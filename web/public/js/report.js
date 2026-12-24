// Sends script errors back to the server log (message, file, line and page only). A plain script, not a module,
// so it still runs when a module fails to load.
(function () {
  var sent = 0;
  function send(message, source, line) {
    if (sent++ >= 5 || !navigator.sendBeacon) return; // a few a visit is enough to see a problem
    try {
      navigator.sendBeacon('/api/error', JSON.stringify({ message: message, source: source, line: line, page: location.pathname + location.hash.split('/')[0] }));
    } catch (e) { /* reporting must never cause an error */ }
  }
  addEventListener('error', function (e) { send(e.message, e.filename, e.lineno); });
  addEventListener('unhandledrejection', function (e) { send('Unhandled: ' + (e.reason && e.reason.message || e.reason), '', 0); });
})();
