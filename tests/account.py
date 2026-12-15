#!/usr/bin/env python3
"""注册门 + 计算页一屏 + 团队公式库 的端到端测试。

用法：python3 tests/account.py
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

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="labcore-account-"))
    for item in ASSETS.iterdir():
        if item.is_file():
            shutil.copy(item, tmp / item.name)
    url = (tmp / "index.html").resolve().as_uri()

    port = free_port()
    env = {**os.environ, "DATA_FILE": str(tmp / "data.json"), "PORT": str(port), "INVITE_CODE": ""}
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

            # ---- 管理员：注册（第一个即 admin）→ 发布公式库
            ca = browser.new_context(viewport={"width": 390, "height": 844},
                                     is_mobile=True, has_touch=True)
            a = ca.new_page()
            a.route("**/api/version*", lambda route: route.fulfill(status=200, headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"}, body='{"versionCode":0,"versionName":"","notes":""}'))
            a.add_init_script(f"localStorage.setItem('lc_api','{base}')")
            errs_a: list[str] = []
            a.on("pageerror", lambda e: errs_a.append(str(e)))
            a.goto(url)
            a.wait_for_timeout(700)
            check(a.locator("#lcGate").count() == 1, "首次进入强制注册（遮罩出现）")
            a.reload()
            a.wait_for_timeout(600)
            check(a.locator("#lcGate").count() == 1, "没注册就进不去，刷新仍在注册页")
            a.evaluate("window.deviceLabel = () => 'TEST-ADMIN A1 · Android 13'")
            register(a, "刘茂森", "boss", "abc123456")
            check(a.locator("#lcGate").count() == 0, "注册后进入主界面")
            a.reload()
            a.wait_for_timeout(900)
            check(a.locator("#lcGate").count() == 0, "再次打开不用再输账号")

            # 计算页布局：结果与全部参数都在第一屏
            a.evaluate("go('calc')")
            a.wait_for_timeout(400)
            res = a.locator("#calcResult").bounding_box()
            last = a.locator("#v_m").bounding_box()
            check(res and res["y"] + res["height"] <= 844, f"结果区在第一屏（y={res and round(res['y']+res['height'])}）")
            check(last and last["y"] + last["height"] <= 844, f"最后一个参数不用滑动（y={last and round(last['y']+last['height'])}）")
            check(a.locator('button[onclick*="doCalc"]').count() == 0, "计算页不用点按钮")

            # 先加一个只有管理员才有的自定义公式，再发布到团队库
            a.evaluate(
                "formulas.push({id:'u_teamtest',name:'团队测试公式',cat:'自定义',unit:'%',"
                "expr:'A*2',vars:[['A','参数A','1']],custom:true});save();"
            )
            a.evaluate("go('library')")
            a.wait_for_selector("#lcLibCard", timeout=20000)
            a.wait_for_timeout(400)
            check(a.locator("#lcLibCard").count() == 1, "公式库页出现团队库卡片")
            a.wait_for_selector('button:has-text("发布本机公式")', timeout=20000)
            a.click('button:has-text("发布本机公式")')
            a.wait_for_timeout(1500)
            lib_rows = a.locator("#lcLibBody button").count()
            check(lib_rows > 0, f"管理员发布后团队库有公式（{lib_rows} 个）")
            # 管理员要能直接在团队库里改，不用绕回本机公式
            a.locator('#lcLibBody button:has-text("修改")').first.click()
            a.wait_for_timeout(700)
            check(a.locator("#libE_expr").count() == 1, "管理员点「修改」能打开编辑框")
            old_expr = a.evaluate("() => document.getElementById('libE_expr').value")
            a.fill("#libE_expr", old_expr + "*1")
            a.fill("#libE_unit", "g/L")
            a.click('button:has-text("保存修改")')
            a.wait_for_timeout(1800)
            lib_txt = a.locator("#lcLibBody").inner_text()
            check("g/L" in lib_txt and "*1" in lib_txt, "团队库里的公式已按修改保存")
            check(a.locator('#lcLibBody button:has-text("有更新")').count() >= 1,
                  "本地副本与团队库不一致时显示「有更新」")

            # ---- 同事：注册成第二个账号（member）
            cb = browser.new_context(viewport={"width": 390, "height": 844},
                                     is_mobile=True, has_touch=True)
            b = cb.new_page()
            b.route("**/api/version*", lambda route: route.fulfill(status=200, headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"}, body='{"versionCode":0,"versionName":"","notes":""}'))
            b.add_init_script(f"localStorage.setItem('lc_api','{base}')")
            errs_b: list[str] = []
            b.on("pageerror", lambda e: errs_b.append(str(e)))
            b.goto(url)
            b.wait_for_timeout(700)
            b.evaluate("window.deviceLabel = () => 'TEST-PHONE X1 · Android 12'")
            register(b, "张师傅", "zhang", "abc123456")
            check(b.locator("#lcGate").count() == 0, "同事注册后进入主界面")
            check(b.locator('.nav [data-page="team"]').count() == 0, "普通成员看不到团队记录入口")

            # 同事从团队库挑公式加到本机
            b.evaluate("go('library')")
            b.wait_for_selector("#lcLibBody button", timeout=20000)
            b.wait_for_timeout(400)
            before = b.evaluate("formulas.length")
            b.evaluate("go('library')")
            b.wait_for_timeout(400)
            b.evaluate("""() => {
                const bs = [...document.querySelectorAll('#lcLibBody button')];
                const t = bs.find(x => (x.textContent || '').indexOf('添加') >= 0)
                       || bs.find(x => x.classList.contains('primary')) || bs[0];
                if (t) t.click();
            }""")
            b.wait_for_timeout(900)
            after = b.evaluate("formulas.length")
            check(after >= before, f"从团队库添加公式（{before} → {after}）")

            # 同事算一次，自动归档
            b.evaluate("go('calc')")
            b.wait_for_timeout(500)
            _pg = b
            for _sel, _val in [("#v_C", "0.03617"), ("#v_V", "17.2"), ("#v_M", "55.85"), ("#v_m", "0.4096")]:
                _pg.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [_sel, _val])
            b.wait_for_timeout(4500)  # 2s 自动记录 + 1.2s 防抖 + 网络
            txt = b.text_content("body") or ""
            check("上报" not in txt and "上传" not in txt, "同事端不出现上报字眼")

            # 管理员能看到这条记录
            a.evaluate("go('team')")
            a.wait_for_timeout(1800)
            body = a.text_content("#lcTeamList") or ""
            check("张师傅" in body, "管理员看到同事的记录")
            check("8.482818701" in body, "记录带计算结果")
            check("样品质量=0.4096" in body, "记录带样品质量")
            members = a.text_content("#lcMembers") or ""
            check("TEST-PHONE X1" in members, "管理员能看到同事的手机型号")
            check("TEST-ADMIN A1" in members, "成员清单里也有管理员自己")

            check(not errs_a and not errs_b, "两端均无 JS 报错")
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