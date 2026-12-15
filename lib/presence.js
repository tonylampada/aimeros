// Who is looking (docs/notifications.md, "Presence"): each open page says over /live whether it is visible,
// whether it has focus, and which conversation is open, on every change and as a heartbeat. A page whose
// socket closes, or whose heartbeat stops for `stale` ms, is dropped.
const STALE = 75000;

function create({ now = Date.now, stale = STALE } = {}) {
  const pages = new Map();   // the socket (any key) → {visible, focus, conv, at}
  const fresh = (p) => now() - p.at < stale;
  return {
    // msg: {type: "presence", visible, focus, conv}
    update(key, msg) {
      pages.set(key, { visible: !!msg.visible, focus: !!msg.focus, conv: typeof msg.conv === 'string' && msg.conv ? msg.conv : null, at: now() });
    },
    drop(key) { pages.delete(key); },
    // Someone is looking when any live page is visible: a phone with aimeros in front, a desktop tab in front.
    looking() { for (const p of pages.values()) if (p.visible && fresh(p)) return true; return false; },
    list() { return [...pages.values()].filter(fresh).map(({ visible, focus, conv, at }) => ({ visible, focus, conv, at })); },
  };
}

module.exports = { create, STALE };
