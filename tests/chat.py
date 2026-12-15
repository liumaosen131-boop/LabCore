#!/usr/bin/env python3
"""公共大厅聊天：能发、对方能收到、昵称时间对、离开停轮询。

用法：python3 tests/chat.py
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


def register(page, nick: str, user: str, pwd: str) -> None:
    page.fill("#lcgName", nick)
    page.fill("#lcgUser", user)
    page.fill("#lcgPass", pwd)
    page.click('button:has-text("注册并开始使用")')
    page.wait_for_timeout(1800)


def main() -> int:
    if shutil.which("node") is None:
        print("本机没有 node，跳过")
        return 0

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="labcore-chat-"))
    for item in ASSETS.iterdir():
        if item.is_file():
            shutil.copy(item, tmp / item.name)
    url = (tmp / "index.html").resolve().as_uri()

    port = free_port()
    env = {**os.environ, "DATA_FILE": str(tmp / "data.json"), "PORT": str(port)}
    proc = subprocess.Popen(["node", str(SERVER)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    try:
        check(wait_health(port), "服务启动")
        launch = {"args": ["--no-sandbox"]}
        if pathlib.Path(CHROME).exists():
            launch["executable_path"] = CHROME

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch)

            def new_member(viewport=(390, 844)):
                ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]},
                                          is_mobile=True, has_touch=True)
                page = ctx.new_page()
                page.route("**/api/version*", lambda route: route.fulfill(
                    status=200, headers={"Content-Type": "application/json",
                                         "Access-Control-Allow-Origin": "*"},
                    body='{"versionCode":0,"versionName":"","notes":""}'))
                page.add_init_script(f"localStorage.setItem('lc_api','{base}')")
                page.goto(url)
                page.wait_for_timeout(600)
                return ctx, page

            # ---- 管理员先注册、发第一条
            ca, a = new_member()
            errs_a: list[str] = []
            a.on("pageerror", lambda e: errs_a.append(str(e)))
            register(a, "刘茂森", "boss", "abc123456")
            check(a.locator('.mobilebar [data-page="chat"]').count() == 1, "底部导航有「大厅」")
            a.click('.mobilebar [data-page="chat"]')
            a.wait_for_timeout(1200)
            check(a.inner_text("#chatList").strip() != "", "进大厅有内容（空态或列表）")
            check("还没人说话" in a.inner_text("#chatList"), "首次进来是空态文案")
            a.fill("#chatInput", "今天下午三点开个短会")
            a.click("#chatSendBtn")
            a.wait_for_timeout(1400)
            txt = a.inner_text("#chatList")
            check("今天下午三点开个短会" in txt, "自己发的消息上屏")
            check("刘茂森" in txt, "消息带昵称")
            check(a.eval_on_selector_all(".cmsg.own", "x=>x.length") >= 1, "自己的消息靠右")
            check(a.input_value("#chatInput") == "", "发完输入框清空")
            check(a.evaluate("()=>{const b=document.getElementById('chatList');return b.scrollTop+b.clientHeight>=b.scrollHeight-6;}"),
                  "自动滚到最新一条")

            # ---- 同事用另一台手机，能看到同一条
            cb, b = new_member()
            errs_b: list[str] = []
            b.on("pageerror", lambda e: errs_b.append(str(e)))
            register(b, "王强", "wang", "abc123456")
            b.click('.mobilebar [data-page="chat"]')
            b.wait_for_timeout(1400)
            check("今天下午三点开个短会" in b.inner_text("#chatList"), "同事能看到别人发的消息")
            check(b.eval_on_selector_all(".cmsg.own", "x=>x.length") == 0, "同事的消息不靠右")
            b.fill("#chatInput", "收到，我提前把仪器预热")
            b.click("#chatSendBtn")
            b.wait_for_timeout(1400)
            check("收到，我提前把仪器预热" in b.inner_text("#chatList"), "同事回复成功")

            # ---- 管理员点刷新拿到回复
            a.click('button:has-text("刷新")')
            a.wait_for_timeout(1400)
            check("收到，我提前把仪器预热" in a.inner_text("#chatList"), "管理员刷新后收到回复")

            # ---- 换页停轮询
            a.evaluate("go('home')")
            a.wait_for_timeout(300)
            check(a.evaluate("CHAT.timer===null"), "离开大厅就停掉轮询")

            # ---- 刷新重进，历史还在
            a.reload()
            a.wait_for_timeout(900)
            a.click('.mobilebar [data-page="chat"]')
            a.wait_for_timeout(1400)
            check("收到，我提前把仪器预热" in a.inner_text("#chatList"), "重开 App 历史还在")

            # ---- 接口层：空内容、未登录
            def post(path, body, token=None):
                h = {"Content-Type": "application/json"}
                if token:
                    h["Authorization"] = "Bearer " + token
                req = urllib.request.Request(base + path, data=json.dumps(body).encode(), headers=h)
                try:
                    with urllib.request.urlopen(req) as r:
                        return r.status, json.load(r)
                except urllib.error.HTTPError as e:
                    return e.code, json.load(e)

            code, _ = post("/api/chat", {"text": "   "}, a.evaluate("localStorage.getItem('lc_token')"))
            check(code == 400, "空白内容被拒绝（400）")
            code, _ = post("/api/chat", {"text": "x"})
            check(code == 401, "没登录不能发（401）")
            long_text = "啊" * 700
            code, data = post("/api/chat", {"text": long_text}, a.evaluate("localStorage.getItem('lc_token')"))
            check(code == 200 and len(data["messages"][-1]["text"]) == 500, "超长内容截到 500 字")

            check(not errs_a, "管理员端无 JS 报错")
            check(not errs_b, "同事端无 JS 报错")
            if errs_a:
                print("   A errors:", errs_a[:3])
            if errs_b:
                print("   B errors:", errs_b[:3])
            ca.close()
            cb.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    print("聊天 " + ("全部通过" if not failures else f"失败 {len(failures)} 项"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
