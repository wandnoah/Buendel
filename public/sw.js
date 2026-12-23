// Hält die App-Hülle offline verfügbar. /api wird nie zwischengespeichert.
const CACHE = 'buendel-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  const key = request.mode === 'navigate' ? '/' : request;
  const fromNetwork = () =>
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)));
      }
      return response;
    });

  // Dateien unter /assets/ tragen einen Hash im Namen und ändern sich nie.
  event.respondWith(
    url.pathname.startsWith('/assets/')
      ? caches.match(key).then((hit) => hit || fromNetwork())
      : fromNetwork().catch(() => caches.match(key).then((hit) => hit || Response.error())),
  );
});

// Mitteilungen. iOS verlangt, dass zu jedem Push auch wirklich eine erscheint.
self.addEventListener('push', (event) => {
  const { title, body, url, tag, badge } = event.data?.json() ?? { title: 'Neue Nachricht' };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, { body, tag, renotify: !!tag, icon: '/icon-192.png', data: { url: url ?? '/' } }),
      badge && self.navigator.setAppBadge ? self.navigator.setAppBadge(badge).catch(() => {}) : null,
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url } = event.notification.data;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ([client]) => {
      if (!client) return self.clients.openWindow(url);
      client.postMessage({ type: 'open', url });
      return client.focus();
    }),
  );
});
