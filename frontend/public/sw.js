/* Rookery Service Worker — Web Push */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    id: 0,
    title: 'Rookery',
    body: 'New homelab notification',
    severity: 'info',
    status: 'firing',
    channel_slug: 'general',
    channel_name: 'General',
    url: '/',
    tag: 'rookery-alert',
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  const isCritical = payload.severity === 'critical' && payload.status !== 'resolved';
  const isWarn = payload.severity === 'warn' && payload.status !== 'resolved';

  const vibrate = isCritical
    ? [300, 120, 300, 120, 450]
    : isWarn
      ? [200, 100, 200]
      : [120];

  const actions = [];
  if (payload.id > 0 && payload.status === 'firing') {
    actions.push({ action: 'ack', title: 'Acknowledge' });
  }
  actions.push({ action: 'open', title: 'Open' });

  const titlePrefix = payload.status === 'resolved'
    ? '[Resolved] '
    : isCritical
      ? '[Critical] '
      : isWarn
        ? '[Warn] '
        : '';

  event.waitUntil(
    self.registration.showNotification(`${titlePrefix}${payload.title}`, {
      body: `#${payload.channel_name || payload.channel_slug} · ${payload.body}`,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/badge-96x96.png',
      tag: payload.tag || `rookery-alert-${payload.id}`,
      renotify: isCritical,
      requireInteraction: isCritical,
      vibrate,
      data: {
        id: payload.id,
        url: payload.url || `/?channel=${payload.channel_slug || 'all'}`,
        channel_slug: payload.channel_slug || 'all',
      },
      actions,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  event.notification.close();

  if (event.action === 'ack' && data.id > 0) {
    event.waitUntil(
      fetch(`/api/v1/alerts/${data.id}/ack`, {
        method: 'POST',
        credentials: 'include',
      })
        .then((resp) => {
          if (!resp.ok) {
            return self.clients.openWindow(`/?channel=${data.channel_slug || 'all'}`);
          }
          return undefined;
        })
        .catch(() => self.clients.openWindow(`/?channel=${data.channel_slug || 'all'}`))
    );
    return;
  }

  const targetUrl = data.url || `/?channel=${data.channel_slug || 'all'}`;
  const isExternal = /^https?:\/\//i.test(targetUrl) && !targetUrl.startsWith(self.location.origin);

  if (isExternal) {
    event.waitUntil(self.clients.openWindow(targetUrl));
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
