// 서비스 워커 (build.mjs가 만듦, 고치지 말 것). 버전 v26.12.23-1230
// 늘 사이트에서 먼저 받고(머지하면 앱을 다시 열 때 바로 새 버전), 인터넷이 안 될 때만 저장해 둔 것을 쓴다.
// 그래서 업데이트할 때 앱을 지웠다 다시 깔 필요가 없다.
const CACHE = 'raim-v26.12.23-1230';
const PRECACHE = ["./","index.html","marker.html","manifest.webmanifest","assets/PretendardVariable.woff2","assets/car-pbv-ext.png","assets/car-pbv-front.png","assets/car-pbv-int.png","assets/car-taxi-ext.png","assets/car-taxi-front.png","assets/car-taxi-int.png","assets/car-truck-ext.png","assets/car-truck-front.png","assets/car-truck-int.png","assets/date-font.woff2","assets/icon-192.png","assets/icon-512.png","assets/icon-maskable-512.png","assets/museum-logo.png","assets/room.webp"];
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {})))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('raim-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin || new URL(req.url).pathname.startsWith('/api/')) return; // 서버 질의(자랑하기)는 저장 안 함
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
    .then((hit) => hit || Response.error())));
});
