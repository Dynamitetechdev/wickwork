/** Phones only show notifications through a service worker, so one is registered for that and nothing else. */
export function prepareNotices() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* toasts still work */ }); }
export function askToNotify() { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); }
export async function notify(title: string, body: string, tag: string, onClick?: () => void) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    // One with the same tag replaces the last. Without `renotify` it does so silently.
    const o = { body, tag, renotify: true } as NotificationOptions;
    if (worker) await worker.showNotification(title, o);
    else { const n = new Notification(title, o); n.onclick = () => { window.focus(); n.close(); onClick?.(); }; }
  } catch { /* unsupported on some phones */ }
}
