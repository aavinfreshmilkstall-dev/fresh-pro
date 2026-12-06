const CACHE_NAME = 'aavin-pro-v2-cache-1';
const ASSETS = ['./', './index.html', './order.html', './style.css', './db.js', './drive.js', './app.js', './manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
