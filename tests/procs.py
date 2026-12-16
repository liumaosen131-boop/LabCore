#!/usr/bin/env python3
"""我的规程：分类、步骤、每步「为什么这么做」、返回、去计算入口。

用法：python3 tests/procs.py
依赖：pip install playwright && playwright install chromium
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGE = (ROOT / "app" / "src" / "main" / "assets" / "index.html").resolve().as_uri()
CHROME = "/usr/local/bin/chromium"

failures: list[str] = []


def check(cond: bool, msg: str) -> None:
    print(("  PASS  " if cond else "  FAIL  ") + msg)
    if not cond:
        failures.append(msg)


def main() -> int:
    launch = {"args": ["--no-sandbox"]}
    if pathlib.Path(CHROME).exists():
        launch["executable_path"] = CHROME
    with sync_playwright() as p:
        b = p.chromium.launch(**launch)
        ctx = b.new_context(viewport={"width": 360, "height": 760})
        pg = ctx.new_page()
        errs: list[str] = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script(
            "localStorage.setItem('lc_token','test-token');"
            "localStorage.setItem('lc_user',JSON.stringify({id:'u1',name:'刘茂森',role:'admin'}));")
        pg.route("**/api/**", lambda r: r.fulfill(
            status=200, headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
            body='{"messages":[],"now":1}'))
        pg.goto(PAGE)
        pg.wait_for_timeout(700)

        check(pg.locator('.mobilebar [data-page="procs"]').count() == 1, "底部导航有「规程」")
        pg.click('.mobilebar [data-page="procs"]')
        pg.wait_for_timeout(400)
        txt = pg.inner_text("#app")
        check("高钛渣" in txt and "钛精矿" in txt and "常规检测" in txt, "列表按矿种分了类")
        check(pg.locator(".pcard").count() == 8, "八条规程都在（含新增 7.10.2 / FeCl₂ / 钛精矿全铁）")
        check("氧化亚铁 FeO" in txt and "方法 7.10" in txt, "规程标题显示正确")
        check("盐酸含量" in txt and "游离酸" in txt, "新增的盐酸和游离酸规程在列表里")

        # 分类筛选
        pg.click('.tabs .tab:has-text("高钛渣")')
        pg.wait_for_timeout(250)
        check(pg.locator(".pcard").count() == 2, "点「高钛渣」只剩 2 条")
        check("全铁" in pg.inner_text("#app"), "筛出来的是全铁")
        pg.click('.tabs .tab:has-text("全部")')
        pg.wait_for_timeout(250)

        # 进入详情
        pg.click('.pcard:has-text("氯化亚锡-三氯化钛还原")')
        pg.wait_for_timeout(300)
        d = pg.inner_text("#app")
        check(pg.locator(".pstep").count() == 5, "高钛渣全铁 5 个步骤")
        check(pg.locator(".pstep .why").count() == 5, "每一步都带「为什么这么做」")
        check("过氧化钠" in d and "Fe³⁺" in d, "步骤正文完整")
        check("为什么这么做" in d, "原理标注可见")
        check("w(Fe)" in d, "带计算公式")
        check(pg.locator('.pstep').first.locator(".why").inner_text().strip() != "", "第 1 步原理不是空的")

        # 去计算
        pg.click('button:has-text("去算高钛渣全铁")')
        pg.wait_for_timeout(400)
        check(pg.evaluate("page") == "calc", "点「去算」跳到计算页")
        check(pg.evaluate("current") == "slag-fe", "自动选好「高钛渣全铁」公式")

        # 返回再进另一条
        pg.evaluate("go('procs')")
        pg.wait_for_timeout(300)
        pg.click('.pcard:has-text("氧化亚铁")')
        pg.wait_for_timeout(300)
        d2 = pg.inner_text("#app")
        check(pg.locator(".pstep").count() == 4, "氧化亚铁 4 个步骤")
        check("Fe₂O₃" in d2 and "空白" in d2, "氧化亚铁带 Fe2O3 换算与空白说明")
        pg.click('.ptop .back')
        pg.wait_for_timeout(300)
        check(pg.locator(".pcard").count() == 8, "返回后回到列表")

        # 方法 7.10 二氧化钛：已补全
        pg.click('.pcard:has-text("方法 7.10 · 二氧化钛")')
        pg.wait_for_timeout(300)
        d3 = pg.inner_text("#app")
        check("待补" not in d3 and "还没拍" not in d3, "方法 7.10 不再是「待补充」")
        check(pg.locator(".pstep").count() == 7, "方法 7.10 完整 7 个步骤")
        check(pg.locator(".pstep .why").count() == 7, "方法 7.10 每一步都带「为什么这么做」")
        check("硫氰酸铵" in d3 and "硫酸高铁铵" in d3 and "滴定至" in d3, "方法 7.10 带全滴定步骤")
        check("Ti³⁺" in d3 and "Fe³⁺" in d3 and "液封" in d3, "方法 7.10 带还原与终点原理")
        check("w(TiO₂)" in d3 and "79.866" in d3 and "V₀" in d3, "方法 7.10 带二氧化钛计算公式与空白校正")

        # 盐酸含量
        pg.click('.ptop .back')
        pg.wait_for_timeout(250)
        pg.click('.pcard:has-text("盐酸含量")')
        pg.wait_for_timeout(300)
        d4 = pg.inner_text("#app")
        check(pg.locator(".pstep").count() == 3, "盐酸含量 3 个步骤")
        check("溴甲酚绿" in d4 and "NaOH" in d4 and "蓝绿" in d4, "盐酸含量写了指示剂与终点")
        check("w(HCl)" in d4 and "36.461" in d4, "盐酸含量带计算公式")
        check(pg.locator('button:has-text("去算盐酸")').count() == 1, "盐酸含量可跳到计算页")
        pg.click('button:has-text("去算盐酸")')
        pg.wait_for_timeout(350)
        check(pg.evaluate("page") == "calc" and pg.evaluate("current") == "hcl", "点「去算盐酸」选好 hcl 公式")

        # 游离酸
        pg.evaluate("go('procs')")
        pg.wait_for_timeout(300)
        pg.click('.pcard:has-text("游离酸")')
        pg.wait_for_timeout(300)
        d5 = pg.inner_text("#app")
        check(pg.locator(".pstep").count() == 3, "游离酸 3 个步骤")
        check("氟化钾" in d5 and "络合" in d5 and "掩蔽" in d5, "游离酸讲清了 KF 掩蔽金属离子")
        check("酚酞" in d5 and "微红" in d5, "游离酸写了酚酞终点")
        check("w(游离酸" in d5 and "V₀" in d5, "游离酸带计算公式与空白说明")

        # 首页有入口
        pg.evaluate("go('home')")
        pg.wait_for_timeout(300)
        check(pg.locator('.quickcard:has-text("我的规程")').count() == 1, "首页有「我的规程」快捷入口")

        check(not errs, "无 JS 报错")
        if errs:
            print("   errors:", errs[:3])
        b.close()
    print("规程 " + ("全部通过" if not failures else f"失败 {len(failures)} 项"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())