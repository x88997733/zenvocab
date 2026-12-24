// 只快取同網站靜態資源與 App shell；API、Google 與跨網域請求一律不快取，
// 避免單字同步資料或外部內容留在瀏覽器快取裡。
const CACHE = 'zen-vocab-v6';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon.svg'];
const STATIC_EXT = /\.(?:js|css|svg|png|jpg|jpeg|webp|woff2?|webmanifest)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return; // 跨網域（含 Google API）不攔截、不快取
  if (url.pathname.startsWith('/api/')) return;

  const isShell = SHELL.includes(url.pathname);
  const isStatic = url.pathname.startsWith('/assets/') || STATIC_EXT.test(url.pathname);
  if (!isShell && !isStatic) return;

  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))),
  );
});
