/** Phones only show notifications through a service worker, so one is registered for that and nothing else. */
export function prepareNotices() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* toasts still work */ }); }
export function askToNotify() { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); }
export async function notify(title: string, body: string, tag: string, onClick?: () => void, stay = false) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    // One with the same tag replaces the last. Without `renotify` it does so silently.
    const o = { body, tag, renotify: true, requireInteraction: stay } as NotificationOptions;
    if (worker) await worker.showNotification(title, o);
    else { const n = new Notification(title, o); n.onclick = () => { window.focus(); n.close(); onClick?.(); }; }
  } catch { /* unsupported on some phones */ }
}
/** Takes a notification away once its alert has been dealt with in the app. */
export async function unnotify(tag: string) {
  try { (await (await navigator.serviceWorker?.getRegistration())?.getNotifications({ tag }))?.forEach((n) => n.close()); } catch { /* nothing to clear */ }
}
