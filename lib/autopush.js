// Automatic pushes (docs/notifications.md, "Automatic pushes"): what matters, and only when nobody is looking.
// Pure: the clock, the timers, presence, the settings, the mute and the sending are all passed in, so the
// tests run it on a fake clock with fake terminals.
//
// create({now, later, cancel, looking, rules, muted, send, reply, grace}) → {observe, scheduleEnded}
//   now()                 ms
//   later(fn, ms) → h     a timer; cancel(h) drops it
//   looking()             true when any aimeros page is visible
//   rules()               {blocked, long, schedule, longMin}: the global switches (lib/push.js)
//   muted({terminal, space}) true when that space (or the global switch) mutes pushes
//   send({terminal, body, title?, kind})   one push for one conversation; the tag is the conversation
//   reply(address) → str  the start of the agent's last reply, or ''
//
// observe(terminals) takes `terminal.list` (or the view: address, status as a string or {state}, status_ms).
// A worker (lib/worker.js: its `parent` is a live terminal) is followed like any other but pushes nothing.
// scheduleEnded(run) takes the runner's `notify` event: {terminal, space, name, result, summary}.

const { workers } = require('./worker');

const GRACE = 20000;            // a blocked conversation waits this long: the user may be about to answer
const DONE = new Set(['done', 'idle']);
const FAILED = new Set(['fail', 'timeout']);
const stateOf = (t) => (t.status && typeof t.status === 'object' ? t.status.state : t.status) || null;
const clip = (s, n) => { const one = String(s || '').replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n - 1).trimEnd() + '…' : one; };

function create(deps) {
  const { now = Date.now, later = (fn, ms) => setTimeout(fn, ms), cancel = clearTimeout, looking, rules, muted, send, reply = () => '', grace = GRACE } = deps;
  const seen = new Map();   // address → {status, start: when its turn began, timer}

  function quiet(terminal) { return looking() || muted({ terminal }); }
  function fire(msg) {
    Promise.resolve().then(() => send(msg)).catch((e) => console.error('autopush', e.message));
  }

  function observe(terminals) {
    const live = new Set();
    const hired = workers(terminals);
    for (const t of terminals) {
      if (!t || !t.address || t.state === 'finished') continue;
      live.add(t.address);
      const st = stateOf(t);
      const quietly = hired.has(t.address); // its turns are still counted: it may be an orphan by the time one ends
      let s = seen.get(t.address);
      if (!s) {
        // First sight (a restart included): a turn already going counts from hc's own status time.
        seen.set(t.address, { status: st, start: st === 'working' ? (t.status_ms || now()) : null, timer: null });
        if (st === 'blocked' && !quietly) arm(t.address, seen.get(t.address));
        continue;
      }
      if (st === s.status) continue;
      const was = s.status;
      s.status = st;
      if (s.timer) { cancel(s.timer); s.timer = null; }
      // A turn starts at the first `working` after a rest; a stop at `blocked` stays inside the same turn.
      if (st === 'working' && was !== 'working' && was !== 'blocked') s.start = now();
      if (st === 'blocked') { if (s.start == null) s.start = now(); if (!quietly) arm(t.address, s); }
      if (DONE.has(st)) {
        const start = s.start;
        s.start = null;
        if (start != null && !quietly) ended(t.address, now() - start);
      }
      if (st !== 'working' && st !== 'blocked' && !DONE.has(st)) s.start = null;
    }
    for (const [a, s] of seen) if (!live.has(a)) { if (s.timer) cancel(s.timer); seen.delete(a); }
  }

  function arm(address, s) {
    s.timer = later(() => {
      s.timer = null;
      if (s.status !== 'blocked' || !rules().blocked || quiet(address)) return;
      fire({ terminal: address, body: 'Waiting for you', kind: 'blocked' });
    }, grace);
  }

  function ended(address, took) {
    const r = rules();
    if (!r.long || took < r.longMin * 60e3 || quiet(address)) return;
    let body = '';
    try { body = clip(reply(address), 160); } catch {}
    fire({ terminal: address, body: body || 'finished', kind: 'long' });
  }

  function scheduleEnded(run) {
    if (!run || !FAILED.has(run.result) || !rules().schedule) return;
    if (looking() || muted({ terminal: run.terminal || null, space: run.space || null })) return;
    const what = run.result === 'timeout' ? 'timed out' : 'failed';
    const head = `${run.name || 'A schedule'} ${what}`;
    fire({ terminal: run.terminal || null, space: run.space || null, body: clip(run.summary ? `${head}: ${run.summary}` : head, 160), kind: 'schedule' });
  }

  return { observe, scheduleEnded, _seen: seen };
}

module.exports = { create, GRACE, clip };
