/** Phones only show notifications through a service worker, so one is registered for that and nothing else. */
export function prepareNotices() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* toasts still work */ }); }
export function askToNotify() { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); }
export async function notify(title: string, body: string, tag: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker) await worker.showNotification(title, { body, tag }); else new Notification(title, { body, tag });
  } catch { /* unsupported on some phones */ }
}
