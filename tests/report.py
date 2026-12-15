#!/usr/bin/env python3
"""免注册上报的端到端测试：同事只填名字就能上报，管理员登录后能看到。

用法：python3 tests/report.py
依赖：pip install playwright && playwright install chromium，本机需 node（>=18）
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
CODE = "LAB2026"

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
    if shutil.which("node") is None:
        print("本机没有 node，跳过")
        return 0

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="labcore-report-"))
    for item in ASSETS.iterdir():
        if item.is_file():
            shutil.copy(item, tmp / item.name)
    url = (tmp / "index.html").resolve().as_uri()

    port = free_port()
    env = {**os.environ, "DATA_FILE": str(tmp / "data.json"),
           "PORT": str(port), "TEAM_CODE": CODE, "INVITE_CODE": ""}
    proc = subprocess.Popen(["node", str(SERVER)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        check(wait_health(port), "服务启动")
        base = f"http://127.0.0.1:{port}"
        launch = {"args": ["--no-sandbox"]}
        if pathlib.Path(CHROME).exists():
            launch["executable_path"] = CHROME

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch)

            # 同事：只填名字 + 口令
            c1 = browser.new_context(viewport={"width": 390, "height": 844},
                                     is_mobile=True, has_touch=True)
            a = c1.new_page()
            a.add_init_script(f"localStorage.setItem('lc_api','{base}')")
            errs_a: list[str] = []
            a.on("pageerror", lambda e: errs_a.append(str(e)))
            a.goto(url)
            a.wait_for_timeout(400)
            a.evaluate("go('settings')")
            a.wait_for_timeout(300)
            check(a.locator("#lcGuestName").count() == 1, "同事端只要名字和口令两个输入框")
            a.fill("#lcGuestName", "张师傅")
            a.fill("#lcGuestCode", CODE)
            a.click('button:has-text("开始使用")')
            a.wait_for_timeout(1600)
            card = a.text_content("#lcCloudCard") or ""
            check("张师傅" in card and "更换使用人" in card, "进入使用人状态")
            check("上报" not in card and "上传" not in card, "同事端不出现上报字眼")

            # 只算一次，什么都不点，靠自动归档
            a.evaluate("go('calc')")
            a.wait_for_timeout(250)
            a.click('button[onclick*="doCalc"]')
            a.wait_for_timeout(3000)
            check(a.locator('.nav [data-page="team"]').count() == 0, "同事端看不到团队记录入口")

            # 管理员：账号登录后能看全部
            c2 = browser.new_context(viewport={"width": 1280, "height": 900})
            m = c2.new_page()
            m.add_init_script(f"localStorage.setItem('lc_api','{base}')")
            errs_m: list[str] = []
            m.on("pageerror", lambda e: errs_m.append(str(e)))
            m.goto(url)
            m.wait_for_timeout(400)
            m.evaluate("go('settings')")
            m.wait_for_timeout(300)
            m.click("#lcCloudCard summary")
            m.wait_for_timeout(250)
            m.fill("#lcUser", "boss")
            m.fill("#lcPass", "abc123")
            m.fill("#lcName", "刘茂森")
            m.click('button:has-text("注册账号")')
            m.wait_for_timeout(1800)

            m.evaluate("go('team')")
            m.wait_for_timeout(1600)
            rows = m.locator("#lcTeamList tbody tr").count()
            body = m.text_content("#lcTeamList tbody") or ""
            check(rows >= 1, f"管理员能看到上报的记录（{rows} 条）")
            check("张师傅" in body, "记录带上使用人姓名")
            check("8.482818701" in body, "记录带计算结果")
            check("样品质量=0.4096" in body, "记录带录入参数（质量）")
            check("滴定体积=17.2" in body, "记录带录入参数（滴定体积）")

            check(not errs_a and not errs_m, "两端均无 JS 报错")
            browser.close()
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()

    print("\n全部通过" if not failures else f"\n{len(failures)} 项失败")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())