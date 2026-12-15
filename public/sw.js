// aimeros's service worker: push notifications only. It has no fetch handler and caches nothing,
// so the app always loads from the server and no stale asset can stick.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data.text() }; }
  // One notification per conversation: a new push for it replaces the old one.
  const tag = d.tag || d.terminal || d.space || undefined;
  e.waitUntil(self.registration.showNotification(d.title || 'aimeros', {
    body: d.body || '',
    ...(tag ? { tag, renotify: true } : {}),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: d.url || '/' },
  }));
});

// A tap opens the notification's conversation or space: in a window that is already open, else a new one.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      win.postMessage({ aimeros: 'open', url });
      try { await win.focus(); } catch {}
      return;
    }
    await self.clients.openWindow(url);
  })());
});
