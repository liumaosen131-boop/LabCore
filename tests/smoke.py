#!/usr/bin/env python3
"""LabCore 前端冒烟测试：布局不溢出、无脚本报错、导出能下载、计算能出结果。

用法：python3 tests/smoke.py [页面路径]
依赖：pip install playwright && playwright install chromium
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGE = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "app" / "src" / "main" / "assets" / "index.html")
URL = pathlib.Path(PAGE).resolve().as_uri()

PAGES = ["home", "calc", "library", "procs", "reagents", "molar", "history", "chat", "settings"]
WIDTHS = [360, 390]
CHROME = "/usr/local/bin/chromium"

failures: list[str] = []


def check(cond: bool, msg: str) -> None:
    if cond:
        print(f"  PASS  {msg}")
    else:
        print(f"  FAIL  {msg}")
        failures.append(msg)



def kbd_type_loc(page, loc, text: str) -> None:
    """用 App 自带数字键盘录入，模拟真实点击。"""
    loc.click()
    page.wait_for_timeout(260)
    for ch in text:
        page.locator(f'#lcKbd button:text-is("{ch}")').first.click()
        page.wait_for_timeout(45)
    page.locator("#lcKbd button.ok").click()
    page.wait_for_timeout(120)


def kbd_type(page, selector: str, text: str) -> None:
    kbd_type_loc(page, page.locator(selector).first, text)

def main() -> int:
    launch_args = {"args": ["--no-sandbox"]}
    if pathlib.Path(CHROME).exists():
        launch_args["executable_path"] = CHROME

    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_args)

        for width in WIDTHS:
            print(f"\n[{width}px] 布局检查")
            ctx = browser.new_context(
                viewport={"width": width, "height": 800},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
            )
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            # 已注册用户：跳过首次注册门，聚焦布局与计算
            page.add_init_script(
                "localStorage.setItem('lc_token','test-token');"
                "localStorage.setItem('lc_user',JSON.stringify({id:'u1',name:'测试员',role:'admin'}));"
            )
            # 别让「发现新版本」弹窗打断布局测试
            page.route("**/api/version*", lambda route: route.fulfill(
                status=200,
                headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
                body='{"versionCode":0,"versionName":"","notes":""}',
            ))
            page.goto(URL)
            page.wait_for_timeout(400)

            for name in PAGES:
                page.evaluate(f"go('{name}')")
                page.wait_for_timeout(150)
                size = page.evaluate(
                    "() => { const d = document.documentElement;"
                    " return { sw: d.scrollWidth, cw: d.clientWidth }; }"
                )
                check(size["sw"] <= size["cw"], f"{name} 无横向溢出（{size['sw']}/{size['cw']}）")
            check(not errors, f"无 JS 报错（{errors[:2]}）" if errors else "无 JS 报错")
            ctx.close()

        print("\n[功能] 计算与导出")
        ctx = browser.new_context(
            viewport={"width": 390, "height": 800},
            device_scale_factor=2,
            is_mobile=True,
            accept_downloads=True,
        )
        page = ctx.new_page()
        page.add_init_script(
            "localStorage.setItem('lc_token','test-token');"
            "localStorage.setItem('lc_user',JSON.stringify({id:'u1',name:'测试员',role:'admin'}));"
        )
        # 别让「发现新版本」弹窗打断测试
        page.route("**/api/version*", lambda route: route.fulfill(
            status=200,
            headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
            body='{"versionCode":0,"versionName":"","notes":""}',
        ))
        page.goto(URL)
        page.wait_for_timeout(400)

        page.evaluate("go('calc')")
        page.wait_for_timeout(300)
        kbd_type(page, "#v_C", "0.03617")
        check(page.input_value("#v_C") == "0.03617", "自带键盘录入正确（0.03617）")
        kbd_type(page, "#v_V", "17.2")
        kbd_type(page, "#v_M", "55.85")
        kbd_type(page, "#v_m", "0.4096")
        page.wait_for_timeout(400)  # 不点按钮，等自动出结果
        result = page.inner_text("#calcResult")
        check(any(ch.isdigit() for ch in result), "输入完不用点计算，自动出结果")
        check(page.locator('button[onclick*="doCalc"]').count() == 0, "计算页已无「计算」按钮")

        page.evaluate("go('molar')")
        page.wait_for_timeout(300)
        page.fill("#molarIn", "Fe2O3")
        page.wait_for_timeout(200)
        mm = page.inner_text("#molarOut")
        check("159.6" in mm, f"Fe2O3 摩尔质量（{mm.splitlines()[-1][:40] if mm else '空'}）")
        page.fill("#molarIn", "CuSO4·5H2O")
        page.wait_for_timeout(200)
        mm2 = page.inner_text("#molarOut")
        check("249.6" in mm2, "结晶水 CuSO4·5H2O 可解析")

        page.fill("#molarIn", "二氧化钛")
        page.wait_for_timeout(200)
        check("79.86" in page.inner_text("#molarOut"), "中文名「二氧化钛」可查")
        page.fill("#molarIn", "烧碱")
        page.wait_for_timeout(200)
        check("39.99" in page.inner_text("#molarOut"), "俗名「烧碱」可查")
        page.fill("#molarIn", "胆矾")
        page.wait_for_timeout(200)
        check("249.6" in page.inner_text("#molarOut"), "俗名「胆矾」带结晶水")
        page.fill("#molarIn", "钌")
        page.wait_for_timeout(200)
        check("101.07" in page.inner_text("#molarOut"), "任意元素名可查（钌 Ru）")
        page.fill("#molarIn", "EDTA")
        page.wait_for_timeout(200)
        check("292.2" in page.inner_text("#molarOut"), "英文缩写 EDTA 可查")
        page.fill("#molarIn", "保险粉")
        page.wait_for_timeout(200)
        check("174.0" in page.inner_text("#molarOut"), "「粉」结尾的俗名不被截断（保险粉）")

        page.fill("#molarIn", "氯离子")
        page.wait_for_timeout(200)
        check("35.4" in page.inner_text("#molarOut"), "「氯离子」可查（35.45）")
        page.fill("#molarIn", "SO4^2-")
        page.wait_for_timeout(200)
        check("96.05" in page.inner_text("#molarOut"), "SO4^2- 电荷写法可查")
        page.fill("#molarIn", "NH4+")
        page.wait_for_timeout(200)
        check("18.03" in page.inner_text("#molarOut"), "NH4+ 电荷写法可查")

        page.fill("#molarIn", "氧化")
        page.wait_for_timeout(200)
        check(page.locator("#molarOut button").count() >= 3, "模糊输入出候选列表")
        page.locator("#molarOut button").first.click()
        page.wait_for_timeout(200)
        check(any(ch.isdigit() for ch in page.inner_text("#molarOut")), "点候选直接出结果")

        page.evaluate("go('library')")
        page.wait_for_timeout(300)
        check(page.locator(".fl-item button", has_text="修改").count() >= 1, "公式卡片有「修改」入口")
        # 常用变量：新增公式默认带好，点按钮补，已有的不重复
        page.evaluate("openFormula()")
        page.wait_for_timeout(400)
        txt = page.locator("textarea[name=vars]").input_value()
        check("m,样品质量" in txt and "v,滴定数" in txt and "v0,空白" in txt
              and "c,浓度" in txt and "M,摩尔质量" in txt, "新增公式默认带 5 个常用变量")
        n0 = len([x for x in txt.split("\n") if x.strip()])
        page.locator('[data-varadd="滴定数"]').click()
        page.wait_for_timeout(200)
        n1 = len([x for x in page.locator("textarea[name=vars]").input_value().split("\n") if x.strip()])
        check(n1 == n0, "已存在的变量不会重复添加")
        page.evaluate("() => { const t=document.querySelector('textarea[name=vars]'); t.value=t.value.split('\\n').filter(x=>x.indexOf('M,')!==0).join('\\n'); }")
        page.locator('[data-varadd="摩尔质量"]').click()
        page.wait_for_timeout(200)
        check("M,摩尔质量" in page.locator("textarea[name=vars]").input_value(), "点按钮能把缺的变量补回来")
        page.evaluate("closeModal()")

        # 多组：先填三份质量，再逐个填滴定数，自动出结果
        page.evaluate("localStorage.removeItem('lc_multi'); go('multi')")
        page.wait_for_timeout(400)
        kbd_type(page, ".mcom input[data-kbd='1']", "0.03617")
        rows = page.locator(".mtab tbody tr")
        check(rows.count() == 3, f"默认 3 份样品（{rows.count()}）")
        for i, m in enumerate(["0.4096", "0.4102", "0.4091"]):
            kbd_type_loc(page, rows.nth(i).locator("input[data-kbd='1']").first, m)
        page.wait_for_timeout(250)
        mid = page.locator(".mres").all_inner_texts()
        check(all(not any(c.isdigit() for c in x) for x in mid), "只填质量时不出数（还差滴定数）")
        for i, v in enumerate(["17.20", "17.24", "17.18"]):
            kbd_type_loc(page, rows.nth(i).locator("input[data-kbd='1']").nth(1), v)
        page.wait_for_timeout(2600)
        vals = page.locator(".mres").all_inner_texts()
        check(len(vals) == 3 and all(any(c.isdigit() for c in x) for x in vals), f"三份全部出结果（{vals}）")
        stats = page.inner_text("#mStats")
        check("平均值" in stats and "极差" in stats, "底部给出平均值与极差")
        page.wait_for_selector("#mStats", timeout=3000)
        hist = page.evaluate("history.slice(0,3).map(h=>h.name)")
        check(sum(1 for h in hist if "全铁" in h) >= 3, f"自动归档三条独立记录（{hist}）")
        page.click("text=＋ 加一份")
        page.wait_for_timeout(300)
        check(page.locator(".mtab tbody tr").count() == 4, "可加一份")
        page.locator(".mtab tbody tr").nth(3).locator(".mdel2").click()
        page.wait_for_timeout(300)
        check(page.locator(".mtab tbody tr").count() == 3, "可删一份")

        # 键盘遮挡：视口变矮后聚焦靠下的输入框，应自动滚进可见区
        page.set_viewport_size({"width": 390, "height": 470})
        page.wait_for_timeout(250)
        for _ in range(2):
            page.click("text=＋ 加一份")
            page.wait_for_timeout(200)
        rows2 = page.locator(".mtab tbody tr")
        last = rows2.nth(rows2.count() - 1).locator("input").nth(2)
        last.click()
        page.wait_for_timeout(900)
        bb = last.bounding_box()
        check(bool(bb) and bb["y"] >= 0 and bb["y"] + bb["height"] <= 470,
              f"键盘弹出时输入框自动进入可见区（y={bb and round(bb['y'])}）")
        mb = page.locator(".mobilebar")
        mb_box = mb.bounding_box()
        kb_box = page.locator("#lcKbd").bounding_box()
        check(mb.is_visible() and bool(mb_box) and bool(kb_box) and kb_box["y"] + kb_box["height"] <= mb_box["y"] + 1,
              "输入时底栏保持显示，数字键盘在底栏上方不遮挡")
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(250)

        # 小数位设置全局生效
        page.evaluate("setDp('2')")
        page.evaluate("go('calc')")
        page.wait_for_timeout(500)
        txt = page.locator("#calcResult strong").first.inner_text().strip()
        check(len(txt.split(".")[-1]) == 2, f"设置 2 位小数后结果按 2 位显示（{txt}）")
        # 极小值（科学计数法）不能被当成"有变量没填"
        small = page.evaluate("() => { try { return String(calcExpr('A*2',{A:1e-7})); } catch(e) { return 'ERR:'+e.message; } }")
        check(small.startswith("2e-7") or small.startswith("0.0000002"), f"极小值能正常参与计算（{small}）")

        # 三个逐行变量不能被截掉
        pern = page.evaluate("() => mSplit({vars:[['m','样品质量',''],['V','滴定体积',''],['V2','滴定体积2','']],expr:'m+V+V2'}).per.length")
        check(pern == 3, f"多组不会丢掉第三个逐行变量（{pern} 个）")

        # 表达式里出现非法字符要拦住
        bad = page.evaluate("() => { try { calcExpr('A*alert(1)',{A:1}); return 'NO-ERR'; } catch(e) { return e.message; } }")
        check(bad != "NO-ERR", "表达式含非法内容会被拒绝")
        page.evaluate("setDp('')")
        page.evaluate("go('calc')")
        page.wait_for_timeout(400)

        # 输入明显异常时给提醒
        kbd_type(page, "#v_V", "172")
        page.wait_for_timeout(400)
        check("50 mL" in page.locator("#calcResult").inner_text(), "滴定体积明显超量时给出提醒")
        kbd_type(page, "#v_V", "17.2")
        page.wait_for_timeout(300)

        page.evaluate("go('settings')")
        page.wait_for_timeout(200)
        with page.expect_download(timeout=5000) as dl:
            page.click("text=导出备份")
        check(dl.value.suggested_filename == "化验室计算器_数据备份.json", "备份导出文件名正确")

        page.evaluate("go('history')")
        page.wait_for_timeout(200)
        with page.expect_download(timeout=5000) as dl2:
            page.click("text=导出记录")
        check(dl2.value.suggested_filename.endswith(".csv"), "记录导出为 CSV")

        check(page.locator('[data-page="batch"]').count() == 0, "批量计算入口已移除")
        # 滑动屏幕不该误触键盘
        page.evaluate("go('calc')")
        page.wait_for_timeout(500)
        page.evaluate("kbdHide(true)")
        bb = page.locator("#v_m").bounding_box()
        cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
        page.mouse.move(cx, cy)
        page.mouse.down()
        page.mouse.move(cx, cy - 140, steps=12)
        page.mouse.up()
        page.wait_for_timeout(400)
        check(page.evaluate("getComputedStyle(document.getElementById('lcKbd')).display") == "none",
              "手指在屏上滑动不会弹出键盘")

        page.locator("#v_m").click()
        page.wait_for_timeout(400)
        check(page.evaluate("getComputedStyle(document.getElementById('lcKbd')).display") == "block",
              "点一下才弹键盘")

        # 输入要记住
        kbd_type(page, "#v_m", "0.4096")
        page.wait_for_timeout(800)
        page.evaluate("go('home')")
        page.wait_for_timeout(300)
        page.evaluate("go('calc')")
        page.wait_for_timeout(400)
        check(page.input_value("#v_m") == "0.4096", "切走再回来，上次输入还在")

        # 安卓壳里有新版本要直接弹窗
        ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        ctx2.add_init_script("window.LabCoreBridge={versionCode:function(){return 42},versionName:function(){return '2.9.4'}};")
        p2 = ctx2.new_page()
        p2.route("**/api/version*", lambda route: route.fulfill(
            status=200,
            headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
            body='{"versionCode":999,"versionName":"9.9.9","notes":"测试更新内容"}',
        ))
        p2.goto(URL)
        p2.wait_for_timeout(2600)
        mtxt = p2.text_content("#modal") or ""
        check("发现新版本" in mtxt and "9.9.9" in mtxt, "安卓端发现新版本直接弹窗")
        check("立即下载安装" in mtxt, "弹窗里带下载按钮")
        ctx2.close()

        # 苹果/电脑网页版不能被安卓 APK 更新弹窗打断
        ctx3 = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        p3 = ctx3.new_page()
        p3.route("**/api/version*", lambda route: route.fulfill(
            status=200,
            headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
            body='{"versionCode":999,"versionName":"9.9.9","notes":"测试更新内容"}',
        ))
        p3.goto(URL)
        p3.wait_for_timeout(2200)
        shown = p3.evaluate("document.getElementById('modal').classList.contains('show')")
        check(not shown, "网页版不会弹出安卓 APK 更新弹窗")
        # 本地存储写满/禁用时仍能正常渲染（不能白屏黑屏）
        ctx4 = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        errs4: list[str] = []
        ctx4.add_init_script("Object.defineProperty(window,'localStorage',{get:function(){throw new DOMException('blocked','SecurityError')}});")
        p4 = ctx4.new_page()
        p4.on("pageerror", lambda e: errs4.append(str(e)))
        p4.goto(URL)
        p4.wait_for_timeout(800)
        check(p4.evaluate("document.getElementById('app').innerHTML.length > 500"), "本地存储不可用时页面仍能正常打开")
        check(len(errs4) == 0, "本地存储不可用时没有脚本错误")
        ctx4.close()
        ctx3.close()

        ctx.close()
        browser.close()

    print()
    if failures:
        print(f"共 {len(failures)} 项失败：")
        for f in failures:
            print(" -", f)
        return 1
    print("全部通过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
