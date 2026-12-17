# -*- coding: utf-8 -*-
"""
给 Cocos Creator web-mobile 构建产物 index.html 打补丁（Android WebView file:// 兜底用）：
1) 把 src/import-map.json 内联进 index.html，避免 SystemJS 用 fetch() 拉本地 json（file:// 下会被 CORS 拦）；
2) 注入 file:// 专用的 fetch 兼容层（用 XMLHttpRequest 读本地文件），覆盖引擎里其它 fetch 调用。
虚拟 https 域名（shouldInterceptRequest）正常时这段逻辑不会触发，属于双保险。
"""
import io
import os
import sys

FETCH_PATCH = """<script>
(function(){
  try {
    if (location.protocol !== 'file:' || !window.fetch) return;
    var orig = window.fetch;
    window.fetch = function(input, init){
      try {
        var url = typeof input === 'string' ? input : ((input && input.url) || '');
        if (/^file:/i.test(url)) {
          return new Promise(function(resolve, reject){
            var x = new XMLHttpRequest();
            x.open('GET', url, true);
            var wantBuf = /\\.wasm(\\?|$)/i.test(url) || (init && init.responseType === 'arraybuffer');
            x.onload = function(){
              var body = x.response;
              var st = x.status || 0;
              var ok = (st >= 200 && st < 300) || (st === 0 && body != null);
              var resp = {
                ok: ok, status: ok ? 200 : 404, statusText: ok ? 'OK' : 'Not Found', url: url,
                headers: { get: function(){ return null; } },
                text: function(){ return Promise.resolve(body == null ? '' : String(body)); },
                json: function(){ return Promise.resolve(JSON.parse(String(body))); },
                arrayBuffer: function(){
                  if (body instanceof ArrayBuffer) return Promise.resolve(body);
                  var s = String(body == null ? '' : body);
                  if (window.TextEncoder) return Promise.resolve(new TextEncoder().encode(s).buffer);
                  var buf = new Uint8Array(s.length);
                  for (var i = 0; i < s.length; i++) buf[i] = s.charCodeAt(i) & 0xff;
                  return Promise.resolve(buf.buffer);
                },
                clone: function(){ return resp; }
              };
              resolve(resp);
            };
            x.onerror = function(){ reject(new TypeError('Failed to fetch')); };
            try { x.responseType = wantBuf ? 'arraybuffer' : 'text'; } catch(e) {}
            x.send();
          });
        }
      } catch (e) {}
      return orig.apply(this, arguments);
    };
  } catch (e) {}
})();
</script>
"""


def main():
    path = sys.argv[1]
    with io.open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    if 'lc-file-fetch-patch' in html:
        print('already patched')
        return
    base = os.path.dirname(path)
    map_path = os.path.join(base, 'src', 'import-map.json')
    import_map = ''
    if os.path.exists(map_path):
        with io.open(map_path, 'r', encoding='utf-8') as f:
            import_map = f.read().strip()
    if import_map:
        # 外链 import-map 是相对 src/ 解析的（"./../cocos-js/cc.js"）；内联后相对 index.html 解析，要把 ../ 去掉
        try:
            import json
            data = json.loads(import_map)
            imports = data.get('imports', {})
            for k in list(imports.keys()):
                v = imports[k]
                if isinstance(v, str):
                    while v.startswith('./../'):
                        v = './' + v[5:]
                    imports[k] = v
            import_map = json.dumps(data, separators=(',', ':'))
        except Exception as e:
            import_map = import_map.replace('./../', './')
    # 1) 内联 import map
    if import_map:
        old_tag_candidates = [
            '<script src="src/import-map.json" type="systemjs-importmap" charset="utf-8"> </script>',
            '<script src="src/import-map.json" type="systemjs-importmap" charset="utf-8"></script>',
        ]
        inline = '<!-- lc-file-fetch-patch -->\n<script type="systemjs-importmap">' + import_map + '</script>'
        done = False
        for old in old_tag_candidates:
            if old in html:
                html = html.replace(old, inline)
                done = True
                break
        if not done and 'systemjs-importmap' in html and 'src="src/import-map.json"' in html:
            import re
            html = re.sub(r'<script[^>]*src="src/import-map\.json"[^>]*>\s*</script>', inline, html, count=1)
    # 2) 在 <head> 最前面注入 file:// fetch 兼容层
    marker = '<!-- lc-file-fetch-patch -->'
    if marker in html:
        html = html.replace(marker, marker + '\n' + FETCH_PATCH, 1)
    else:
        idx = html.find('<head>')
        if idx >= 0:
            html = html[:idx + len('<head>')] + '\n' + marker + '\n' + FETCH_PATCH + html[idx + len('<head>'):]
    with io.open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    print('patched', path)


if __name__ == '__main__':
    main()