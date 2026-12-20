/* 化验室计算器 离线缓存 Service Worker
   - 同源资源联网优先，但最多等 3.5 秒（脚本 6 秒），弱网/断网立即用本地缓存，避免一直卡在黑屏/白屏
   - 缓存版本升级时自动清掉旧缓存，核心 JS 全部预缓存，离线也能完整启动 */
const CACHE = 'labcore-v5';
const ASSETS = [
  './',
  './index.html',
  './cloud.js',
  './config.js',
  './reagents.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(ASSETS); }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { timer = null; reject(new Error('timeout')); }, ms);
    promise.then(function (v) {
      if (timer) { clearTimeout(timer); timer = null; }
      resolve(v);
    }, function (err) {
      if (timer) { clearTimeout(timer); timer = null; }
      reject(err);
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.slice(-6) === '/sw.js') return;
  var isNav = req.mode === 'navigate';

  event.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var netReq;
    try { netReq = new Request(req, { cache: 'no-store' }); } catch (e) { netReq = req; }
    try {
      var res = await withTimeout(fetch(netReq), isNav ? 3500 : 6000);
      if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
        try { await cache.put(req, res.clone()); } catch (e) { /* 缓存写失败不影响本次访问 */ }
        return res;
      }
      var hitOk = await caches.match(req, { ignoreSearch: true });
      if (hitOk) return hitOk;
      return res;
    } catch (err) {
      var hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (isNav) {
        var shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return Response.error();
    }
  })());
});
