/* 离线缓存（网络优先：在线时总是先取最新页面，断网才用缓存）
   版本号变化会清掉旧缓存 */
const CACHE = 'ou-web-v3';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // 页面导航：网络优先（最多等 3 秒），失败再回缓存
  if (req.mode === 'navigate' || (req.destination === 'document')) {
    e.respondWith(
      Promise.race([
        fetch(req).then(res => { const c = res.clone(); caches.open(CACHE).then(cc => cc.put(req, c)).catch(() => {}); return res; }),
        new Promise(r => setTimeout(() => r(null), 3000))
      ]).then(res => res || caches.match(req, { ignoreSearch: true }).then(h => h || caches.match('./index.html')))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  // 其他静态资源：网络优先，失败用缓存
  e.respondWith(
    fetch(req).then(res => {
      const c = res.clone();
      caches.open(CACHE).then(cc => cc.put(req, c)).catch(() => {});
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
