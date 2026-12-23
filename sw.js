const CACHE_NAME = 'lhptchess-v6-3-gh-offline';

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './chess-core.js',
  './fallback-worker.js',
  './app.js',
  './manifest.json'
];

const OPTIONAL_ASSETS = [
  './assets/logo-lhpt.png',
  './assets/hero-knight.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './engine/stockfish-19-lite-single.js',
  './engine/stockfish-19-lite-single.wasm'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(CORE_ASSETS);
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'no-cache' });
            if (response && response.ok) {
              await cache.put(url, response);
            }
          } catch (_) {
            // Bỏ qua file tùy chọn nếu người dùng chưa tải vào thư mục
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Không cache API ngoài (Chess.com)
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) {
        // Cập nhật nền nhẹ cho file tĩnh nhỏ (bỏ qua file .wasm lớn)
        if (!url.pathname.endsWith('.wasm')) {
          fetch(req)
            .then((fresh) => {
              if (fresh && fresh.ok && fresh.status === 200) {
                cache.put(req, fresh.clone());
              }
            })
            .catch(() => {});
        }
        return cached;
      }

      try {
        const networkResponse = await fetch(req);
        if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
          cache.put(req, networkResponse.clone());
        }
        return networkResponse;
      } catch (_) {
        if (req.mode === 'navigate') {
          const fallbackPage = await cache.match('./index.html');
          if (fallbackPage) return fallbackPage;
        }
        return new Response('Ngoại tuyến — chưa có dữ liệu trong bộ nhớ đệm.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })()
  );
});
