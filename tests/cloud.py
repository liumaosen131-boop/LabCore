#!/usr/bin/env python3
"""跨设备同步：同一账号在两台“手机”上登录，记录互通。

用法：python3 tests/cloud.py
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
    if shutil.which("node") is None:
        print("本机没有 node，跳过")
        return 0

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="labcore-cloud-"))
    for item in ASSETS.iterdir():
        if item.is_file():
            shutil.copy(item, tmp / item.name)
    url = (tmp / "index.html").resolve().as_uri()

    port = free_port()
    env = {**os.environ, "DATA_FILE": str(tmp / "data.json"), "PORT": str(port), "INVITE_CODE": ""}
    proc = subprocess.Popen(["node", str(SERVER)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        check(wait_health(port), "服务启动并通过健康检查")
        base = f"http://127.0.0.1:{port}"
        launch = {"args": ["--no-sandbox"]}
        if pathlib.Path(CHROME).exists():
            launch["executable_path"] = CHROME

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch)

            def device():
                ctx = browser.new_context(viewport={"width": 390, "height": 844},
                                          is_mobile=True, has_touch=True)
                pg = ctx.new_page()
                pg.add_init_script(f"localStorage.setItem('lc_api','{base}')")
                # 更新弹窗会挡住按钮，这里屏蔽掉
                pg.route("**/api/version*", lambda route: route.fulfill(
                    status=200,
                    headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
                    body='{"versionCode":0,"versionName":"","notes":""}',
                ))
                pg.goto(url)
                pg.wait_for_timeout(600)
                return ctx, pg

            # 设备 A：注册并算一次
            ca, a = device()
            a.fill("#lcgName", "刘茂森")
            a.fill("#lcgUser", "liumsi")
            a.fill("#lcgPass", "abc123456")
            a.click('button:has-text("注册并开始使用")')
            a.wait_for_timeout(1800)
            a.evaluate("go('calc')")
            a.wait_for_timeout(400)
            for _sel, _val in [("#v_C", "0.03617"), ("#v_V", "17.2"), ("#v_M", "55.85"), ("#v_m", "0.4096")]:
                a.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [_sel, _val])
            a.wait_for_timeout(3800)  # 输入完自动出结果 + 2s 自动记录
            a_count = a.evaluate("history.length")
            check(a_count >= 1, f"设备A 本机有记录（{a_count} 条）")

            # 设备 B：同一账号登录，能拉回记录
            cb, b = device()
            b.click('a:has-text("已经有账号")')
            b.wait_for_timeout(300)
            b.fill("#lcgUser", "liumsi")
            b.fill("#lcgPass", "abc123456")
            b.click('button:has-text("登录")')
            b.wait_for_timeout(2600)
            check(b.locator("#lcGate").count() == 0, "登录后就能进主界面")
            b.evaluate("go('history')")
            b.wait_for_timeout(600)
            body = b.text_content("#app") or ""
            check("全铁" in body, "设备B 拉到了 A 的记录")

            # 设备 B 再算一次，A 同步后也能看到
            b.evaluate("go('calc')")
            b.wait_for_timeout(400)
            for _sel, _val in [("#v_C", "0.03617"), ("#v_V", "17.2"), ("#v_M", "55.85"), ("#v_m", "0.4096")]:
                b.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [_sel, _val])
            b.wait_for_timeout(3800)
            a.evaluate("go('settings')")
            a.wait_for_timeout(600)
            a.click('button:has-text("立即同步")')
            a.wait_for_timeout(2200)
            a.evaluate("go('history')")
            a.wait_for_timeout(600)
            a_body = a.text_content("#app") or ""
            check("全铁" in a_body, "设备A 同步后也有自己的记录")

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