const CACHE_VERSION = 'agenda-v25';
const PRECACHE_URLS = ['./index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const net = fetch(event.request).then((res) => {
        if (res && res.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || 'Agenda Barbería';
  const reqId = data.data && (data.data.request_id || data.data.requestId);
  const shopId = data.data && data.data.shop_id;
  const url = (data.data && data.data.url) || './#solicitudes';
  const options = {
    body: data.body || 'Nueva solicitud de cita',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: 'agenda-barberia-' + (reqId || shopId || 'cita'),
    data: Object.assign({}, data.data || {}, { url: url })
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './#solicitudes';
  const isClientLink = url.indexOf('cita=') !== -1;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if (isClientLink) {
          if ('navigate' in c) return c.navigate(url).then((cl) => cl.focus());
        } else {
          if ('postMessage' in c) {
            c.postMessage({ type: 'agenda-open-solicitudes' });
            return c.focus();
          }
          if ('navigate' in c) return c.navigate(url).then((cl) => cl.focus());
        }
        if ('focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
