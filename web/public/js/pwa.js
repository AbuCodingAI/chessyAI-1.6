// Installable and usable offline: registers the service worker (sw.js) and says so when the connection goes.
export function initPwa() {
  const banner = document.getElementById('offline');
  const update = () => { if (banner) banner.hidden = navigator.onLine; };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* the site works without it */ });
  }
}
