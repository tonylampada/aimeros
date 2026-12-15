// Presence (docs/notifications.md): tells the server whether this page is visible, whether it has focus and
// which conversation is open, so automatic pushes go out only when nobody is looking. Sent on every change,
// after a reconnect, and every 25 s as a heartbeat (the server drops a page silent for 75 s).
const BEAT = 25000;

export function mount(AM) {
  const report = () => AM.send({
    type: 'presence',
    visible: document.visibilityState === 'visible',
    focus: document.hasFocus(),
    conv: (AM.sel && AM.sel.conv) || null,
  });
  document.addEventListener('visibilitychange', report);
  addEventListener('focus', report);
  addEventListener('blur', report);
  addEventListener('pagehide', () => AM.send({ type: 'presence', visible: false, focus: false, conv: null }));
  AM.on('select', report);
  AM.on('conn', (up) => { if (up) report(); });
  setInterval(report, BEAT);
  report();
}
