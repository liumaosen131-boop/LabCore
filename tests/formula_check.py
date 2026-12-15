#!/usr/bin/env python3
"""用 计算公式(3).xlsx 里的原始数据，核对 App 内置公式算出的结果。

每个期望值都来自用户 Excel 表同一行的公式与数值，误差 < 0.01。
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGE = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "app" / "src" / "main" / "assets" / "index.html")
URL = pathlib.Path(PAGE).resolve().as_uri()
CHROME = "/usr/local/bin/chromium"

EXPECT = {
    "fe-total": 8.4828,
    "tio2": 4.85,
    "feo": 23.2961,
    "fecl2": 5.3092,
    "chloride": 8.5922,
    "slag-tio2": 49.8908,
    "slag-fe": 33.4309,
    "ti-ratio": 18.7,
    "c-ratio": 81.3,
    "calcium": 24.561,
    "na2o": 20.6969,
    "al2o3": 15.7792,
    "naoh": 22.7504,
    "h2so4": 98.9816,
    "naocl": 0.0199,
    "hcl": 32.2745,
    "silicate-na2o": 4.3482,
    "silicate-sio2": 13.752,
}

fail = []


def main() -> int:
    args = {"args": ["--no-sandbox"]}
    if pathlib.Path(CHROME).exists():
        args["executable_path"] = CHROME
    with sync_playwright() as p:
        b = p.chromium.launch(**args)
        pg = b.new_page(viewport={"width": 390, "height": 844})
        pg.route("**/api/version*", lambda r: r.fulfill(status=200, content_type="application/json", body='{"versionCode":0}'))
        pg.route("**/api/**", lambda r: r.fulfill(status=200, content_type="application/json", body='{"ok":true}'))
        pg.goto(URL)
        pg.wait_for_timeout(600)
        pg.evaluate("() => { try{ localStorage.clear(); }catch(e){} }")
        pg.reload()
        pg.wait_for_timeout(700)

        rows = pg.evaluate("""() => {
          const out=[];
          formulas.forEach(f=>{
            const p={}; (f.vars||[]).forEach(v=>{p[v[0]]=parseFloat(v[2])});
            let r=null; try{ r=calcExpr(f.expr,p) }catch(e){ r='ERR:'+e.message }
            out.push([f.id, f.name, r]);
          });
          return out;
        }""")
        b.close()

    got = {r[0]: r[2] for r in rows}
    for fid, exp in EXPECT.items():
        v = got.get(fid)
        if v is None or isinstance(v, str):
            fail.append(f"{fid} 缺失或计算失败: {v}")
            print(f"  FAIL  {fid}: {v}")
            continue
        ok = abs(float(v) - exp) < 0.01
        print(f"  {'PASS' if ok else 'FAIL'}  {fid}: App={float(v):.4f}  Excel={exp}")
        if not ok:
            fail.append(f"{fid}: App={v} Excel={exp}")

    print(f"\n公式核对：{len(EXPECT)-len(fail)}/{len(EXPECT)} 通过")
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
