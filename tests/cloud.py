#!/usr/bin/env python3
"""LabCore 云同步端到端测试：起一个临时服务，用两个"同事"验证同步与可见性。

用法：
  python3 tests/cloud.py                              # 自动起 Node 版服务（server/）
  LC_BASE=http://127.0.0.1:8788 python3 tests/cloud.py # 打已有服务，例如本地 wrangler dev 的 Workers 版
依赖：pip install playwright && playwright install chromium；Node 版还需要 node（>=18）
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app" / "src" / "main" / "assets"
SERVER = ROOT / "server" / "server.js"
CHROME = "/usr/local/bin/chromium"

failures: list[str] = []


def check(cond: bool, msg: str) -> None:
    print(("  PASS  " if cond else "  FAIL  ") + msg)
    if not cond:
        failures.append(msg)


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def wait_health(port: int, timeout: float = 15) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as r:
                if json.load(r).get("ok"):
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def main() -> int:
    if not SERVER.exists():
        print("找不到 server/server.js")
        return 1
    if shutil.which("node") is None:
        print("本机没有 node，跳过云同步测试")
        return 0

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="labcore-cloud-"))
    page_file = tmp / "index.html"
    for item in ASSETS.iterdir():
        if item.is_file():
            shutil.copy(item, tmp / item.name)
    url = page_file.resolve().as_uri()

    ext = os.environ.get("LC_BASE", "").rstrip("/")
    if ext:
        return run_against(ext, tmp, page_file, url, None)

    port = free_port()
    env = {
        **os.environ,
        "DATA_FILE": str(tmp / "data.json"),
        "PORT": str(port),
        "INVITE_CODE": "",
    }
    proc = subprocess.Popen(["node", str(SERVER)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        check(wait_health(port), "服务启动并通过健康检查")
        return run_against(f"http://127.0.0.1:{port}", tmp, page_file, url, proc)
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


def run_against(base, tmp, page_file, url, proc):
    if True:
        launch_args = {"args": ["--no-sandbox"]}
        if pathlib.Path(CHROME).exists():
            launch_args["executable_path"] = CHROME

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_args)

            def new_user(username, name):
                ctx = browser.new_context(viewport={"width": 390, "height": 844},
                                          is_mobile=True, has_touch=True)
                pg = ctx.new_page()
                pg.add_init_script(f"localStorage.setItem('lc_api','{base}')")
                errs: list[str] = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.goto(url)
                pg.wait_for_timeout(400)
                pg.evaluate("go('settings')")
                pg.wait_for_timeout(250)
                pg.fill("#lcUser", username)
                pg.fill("#lcPass", "abc123")
                pg.fill("#lcName", name)
                if pg.locator("#lcInvite").count():
                    pg.fill("#lcInvite", os.environ.get("LC_INVITE", ""))
                pg.click('button:has-text("注册新账号")')
                pg.wait_for_timeout(1800)
                return pg, errs

            a, err_a = new_user("liumaosen", "刘茂森")
            check(a.locator("#lcCloudStatus").count() == 1, "注册后进入已登录状态")

            a.evaluate("go('calc')")
            a.wait_for_timeout(250)
            a.click('button[onclick*="doCalc"]')
            a.wait_for_timeout(300)
            rec = a.evaluate("JSON.parse(localStorage.getItem('lc_history'))[0]")
            check(bool(rec.get("id")), "计算记录自动分配 id")
            check(rec.get("result") == "8.482818701", "计算结果与离线版一致")
            check(rec.get("visibility") == "team", "默认团队可见")

            a.evaluate("go('settings')")
            a.wait_for_timeout(250)
            a.click('button:has-text("立即同步")')
            a.wait_for_timeout(1600)

            b, err_b = new_user("peidongxue", "裴冬雪")
            b.evaluate("go('team')")
            b.wait_for_timeout(1600)
            rows = b.locator("#lcTeamList tbody tr").count()
            check(rows >= 1, f"同事能看到团队记录（{rows} 条）")
            body = b.text_content("#lcTeamList tbody") or ""
            check("刘茂森" in body and "8.482818701" in body, "团队记录带录入人姓名和结果")

            b.evaluate("go('settings')")
            b.wait_for_timeout(300)
            b.select_option(".field select", "private")
            b.evaluate("go('calc')")
            b.wait_for_timeout(250)
            b.click('button[onclick*="doCalc"]')
            b.wait_for_timeout(300)
            b.evaluate("go('settings')")
            b.wait_for_timeout(250)
            b.click('button:has-text("立即同步")')
            b.wait_for_timeout(1600)

            a.evaluate("go('team')")
            a.wait_for_timeout(1600)
            body_a = a.text_content("#lcTeamList tbody") or ""
            check("裴冬雪" not in body_a, "私密记录对同事不可见")

            a.on("dialog", lambda d: d.accept())
            a.evaluate("go('history')")
            a.wait_for_timeout(300)
            a.click('button:has-text("清空记录")')
            a.wait_for_timeout(2200)
            b.evaluate("go('team')")
            b.wait_for_timeout(1200)
            b.click('button:has-text("刷新")')
            b.wait_for_timeout(1400)
            body2 = b.text_content("#lcTeamList tbody") or ""
            check("刘茂森" not in body2, "删除同步到同事侧（同事记录消失）")

            check(not err_a and not err_b, "两个终端均无 JS 报错")
            browser.close()

    print("\n全部通过" if not failures else f"\n{len(failures)} 项失败")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())