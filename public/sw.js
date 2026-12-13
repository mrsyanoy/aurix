const CACHE_NAME = 'aurix-v3';

self.addEventListener('install', (event) => {
  const isUpdate = Boolean(self.registration.active);
  event.waitUntil((async () => {
    await self.skipWaiting();
    if (!isUpdate) return;
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((client) => client.postMessage({ type: 'AURIX_APP_UPDATED' }));
    if (self.Notification && self.Notification.permission === 'granted') {
      await self.registration.showNotification('Aurix dikemas kini', {
        body: 'Versi baharu Aurix sudah tersedia.',
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag: 'aurix-app-update',
        renotify: false,
        data: { url: './' },
      });
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// Native W3C Web Push handler (wakes up installed Phone & Desktop PWA in background)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'AURIX',
    body: 'New XAU/USD signal alert',
    url: './',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      vibrate: [200, 100, 200],
      tag: payload.tag || 'xau-signal',
      renotify: true,
      data: { url: payload.url || './' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
