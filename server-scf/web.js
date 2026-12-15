/**
 * Web 函数入口：腾讯云「Web 函数」要求自己起一个 HTTP 服务监听 9000 端口，
 * 由 scf_bootstrap 拉起本文件。这里只做协议翻译：原生 req/res <-> 事件对象，
 * 真正的路由仍在 index.js 的 main_handler 里，事件函数模式也能直接用。
 */
'use strict';

const http = require('node:http');
const handlerMod = require('./index.js');

const PORT = Number(process.env.PORT || 9000);

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => {
    chunks.push(c);
    if (Buffer.concat(chunks).length > 9 * 1024 * 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: '请求体过大' }));
      req.destroy();
    }
  });
  req.on('end', async () => {
    const raw = Buffer.concat(chunks);
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch {
      url = new URL('/', 'http://127.0.0.1');
    }
    const query = Object.fromEntries(url.searchParams.entries());
    const event = {
      httpMethod: req.method,
      path: url.pathname,
      headers: req.headers,
      queryString: query,
      queryStringParameters: query,
      body: raw.length ? raw.toString('utf8') : '',
      isBase64Encoded: false,
      requestContext: {
        httpMethod: req.method,
        path: url.pathname,
        identity: { sourceIp: req.socket.remoteAddress },
      },
    };
    try {
      const out = await handlerMod.main_handler(event, {});
      const headers = { ...(out.headers || {}) };
      res.writeHead(out.statusCode || 200, headers);
      // 安装包这类二进制结果用 base64 传输，这里还原成字节再发，否则会被当成 utf8 文本
      if (out.isBase64Encoded) {
        res.end(Buffer.from(out.body || '', 'base64'));
      } else {
        res.end(out.body || '');
      }
    } catch (e) {
      console.error('handler error', e);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: '服务内部错误' }));
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`labcore-sync listening on ${PORT}`);
});