#!/usr/bin/env python3
"""1.8.6 回归：科学计数法、记录页分批、连续微调只留一条记录。"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "app" / "src" / "main" / "assets" / "index.html").resolve().as_uri()
CHROME = "/usr/local/bin/chromium"
fail = []


def check(c, m):
    print(("  PASS  " if c else "  FAIL  ") + m)
    if not c:
        fail.append(m)


def main():
    args = {"args": ["--no-sandbox"]}
    if pathlib.Path(CHROME).exists():
        args["executable_path"] = CHROME
    with sync_playwright() as p:
        b = p.chromium.launch(**args)
        pg = b.new_page(viewport={"width": 390, "height": 844})
        pg.route("**/api/version*", lambda r: r.fulfill(status=200, content_type="application/json", body='{"versionCode":0}'))
        pg.route("**/api/**", lambda r: r.fulfill(status=200, content_type="application/json", body='{"ok":true}'))
        pg.goto(URL)
        pg.wait_for_timeout(500)
        pg.evaluate("() => { try{ localStorage.clear() }catch(e){} }")
        pg.reload()
        pg.wait_for_timeout(600)

        # 1 科学计数法
        v = pg.evaluate("() => { try { return calcExpr('1e-3*m',{m:2}) } catch(e) { return 'ERR:'+e.message } }")
        check(v == 0.002, f"公式里写 1e-3 能正常算（{v}）")
        v2 = pg.evaluate("() => { try { return calcExpr('2E-2*m',{m:50}) } catch(e) { return 'ERR' } }")
        check(v2 == 1, f"公式里写 2E-2 能正常算（{v2}）")

        # 2 记录页分批
        pg.evaluate("""() => {
          const arr=[]; for(let i=0;i<500;i++){arr.push({name:'全铁',result:'8.48',unit:'%',time:'2026/1/1 08:00',fid:'fe-total',params:[]})}
          localStorage.setItem('lc_history', JSON.stringify(arr));
        }""")
        pg.reload()
        pg.wait_for_timeout(600)
        pg.evaluate("() => go('history')")
        pg.wait_for_timeout(300)
        rows = pg.evaluate("() => document.querySelectorAll('#app tbody tr').length")
        btn = pg.evaluate("() => { const b=[...document.querySelectorAll('#app button')].find(x=>/显示更多/.test(x.textContent)); return b?b.textContent:'' }")
        check(rows == 200, f"500 条记录首屏只渲染 200 行（{rows}）")
        check("300" in btn, f"底部有「显示更多（还有 300 条）」（{btn}）")
        pg.evaluate("() => moreHistory()")
        pg.wait_for_timeout(200)
        rows2 = pg.evaluate("() => document.querySelectorAll('#app tbody tr').length")
        check(rows2 == 400, f"点一次显示更多变 400 行（{rows2}）")

        # 3 连续微调只留一条
        pg.evaluate("() => { localStorage.setItem('lc_history','[]'); localStorage.setItem('lc_last','{}'); }")
        pg.reload()
        pg.wait_for_timeout(600)
        pg.evaluate("() => go('calc')")
        pg.wait_for_timeout(300)
        for val in ["0.03617", "0.0362"]:
            for sel, v in [("#v_C", val), ("#v_V", "17.2"), ("#v_M", "55.85"), ("#v_m", "0.4096")]:
                pg.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}", [sel, v])
            pg.wait_for_timeout(400)
        pg.evaluate("() => flushRec()")
        pg.wait_for_timeout(300)
        n = pg.evaluate("() => history.length")
        check(n == 1, f"连续改同一个数只记一条（{n} 条）")

        # 4 清空输入后不留待记录
        pg.evaluate("() => { clearCalcInput('fe-total') }")
        pg.wait_for_timeout(200)
        pend = pg.evaluate("() => pendingRec===null")
        check(pend, "清空输入后待记录已作废")
        b.close()
    print(f"\n回归 {'全部通过' if not fail else str(len(fail))+' 项失败'}")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
