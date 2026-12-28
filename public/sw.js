// Lets alerts appear as notifications on phones. It does not cache anything.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => { all.forEach((c) => c.postMessage({ seen: e.notification.tag })); return all[0] ? all[0].focus() : self.clients.openWindow('/'); }));
});
// Dismissing one also stops its alarm.
self.addEventListener('notificationclose', (e) => e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => all.forEach((c) => c.postMessage({ seen: e.notification.tag })))));
