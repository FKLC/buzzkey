self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('push', e => {
  const text = e.data?.text() ?? ''
  let msg
  try { msg = JSON.parse(text) } catch {}
  if (typeof msg !== 'object' || msg === null) msg = { title: text }
  const { title, body, url, tag } = msg
  e.waitUntil(self.registration.showNotification(String(title || 'BuzzKey'), {
    body: body == null ? '' : String(body),
    icon: 'icon-192.png',
    badge: 'badge.png',
    data: { url },
    ...(tag && { tag: String(tag), renotify: true }),
  }))
})

self.addEventListener('notificationclick', e => {
  e.notification.close()
  let target = self.registration.scope
  try {
    const url = new URL(e.notification.data.url)
    if (/^https?:$/.test(url.protocol)) target = url.href
  } catch {}
  e.waitUntil(self.clients.openWindow(target))
})

// The browser replaced the subscription, so the key people saved no longer works. Say so.
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil(self.registration.showNotification('Your BuzzKey expired', {
    body: 'Tap to create a new one, then update your apps.',
    icon: 'icon-192.png',
    badge: 'badge.png',
  }))
})
