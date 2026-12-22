const CACHE_NAME = 'smartport-pwa-v5';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './guard.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './vendor/tailwind-3.4.17.js',
  './vendor/chart-4.4.1.umd.min.js',
  './vendor/qrcode-generator-1.4.4.min.js',
  './vendor/mqtt-5.10.1.min.js',
  './vendor/inter-latin.woff2',
  './vendor/inter-latin-ext.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Yalnızca bu sitenin kendi dosyaları önbelleğe alınır; başka kaynaklardan gelen (opak) yanıtlar asla saklanmaz.
// Sayfa (HTML) ve app.js için önce ağ: GitHub Pages'e atılan güncellemeler ve güvenlik düzeltmeleri hemen gelsin.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const networkFirst = req.mode === 'navigate' || url.pathname.endsWith('/app.js') || url.pathname.endsWith('/guard.js') || url.pathname.endsWith('/sw.js');
  if (networkFirst) {
    const cacheKey = req.mode === 'navigate' ? './index.html' : req;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, copy));
          }
          return res;
        })
        .catch(() => caches.match(cacheKey).then((cached) => cached || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const own = clients.find((c) => c.url.startsWith(scope));
      if (own) return own.focus();
      return self.clients.openWindow(scope);
    })
  );
});
