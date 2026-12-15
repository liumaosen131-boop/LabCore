/**
 * 本地跑 SCF 版：把 HTTP 请求掰成 SCF 事件，再交给 index.js 的 main_handler。
 * 用法：LC_FILE_STORE=/tmp/scf.json TEAM_CODE=LAB2026 PORT=8790 node test/serve.js
 */
'use strict';

const http = require('node:http');
const { main_handler: handler } = require('../index.js');

const PORT = Number(process.env.PORT || 8790);

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const url = new URL(req.url, 'http://x');

  const event = {
    httpMethod: req.method,
    path: url.pathname,
    headers: req.headers,
    queryString: Object.fromEntries(url.searchParams.entries()),
    body: chunks.length ? Buffer.concat(chunks).toString('utf8') : '',
    isBase64Encoded: false,
  };

  try {
    const out = await handler(event, {});
    res.writeHead(out.statusCode || 200, Object.assign({ 'Content-Type': 'application/json' }, out.headers || {}));
    res.end(out.body || '');
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(PORT, () => console.log('SCF 本地模拟已启动：http://127.0.0.1:' + PORT));
