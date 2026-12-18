// Unseen marks (docs/internals.md, "Unseen"): a conversation that finished, or turned blocked or error, while
// no visible page had it open carries a mark until one opens it. The server holds them, so the phone, the
// tablet and the desk agree. Pure: the terminal list, who is watching and the file are passed in.
//
// create({watched, load, save}) → {observe, seen, of, marks}
//   watched(address)      true when a visible page has that conversation open (lib/presence.js)
//   load() → {status, marks} | null    what save() last got; save(data) is called on every change
//
// observe(terminals) takes `terminal.list` and returns true when a mark changed.
// seen(address) clears a mark and returns true when there was one.
// A mark is "done", "blocked" or "error": the last thing that happened there unseen. A new turn clears
// nothing: the mark stays through `working` and is rewritten when that turn ends unwatched.
// A worker (lib/worker.js: its `parent` is a live terminal) is never marked: its parent hears about it.
const fs = require('fs');
const { workers } = require('./worker');

const DONE = new Set(['done', 'idle']);
const KINDS = ['done', 'blocked', 'error'];
const stateOf = (t) => (t.status && typeof t.status === 'object' ? t.status.state : t.status) || null;

function create({ watched = () => false, load = () => null, save = () => {} } = {}) {
  const data = load() || {};
  // The statuses are kept with the marks: a turn that ends while the server is down is still caught.
  const status = new Map(Object.entries(data.status || {}));
  const marks = new Map(Object.entries(data.marks || {}).filter(([, k]) => KINDS.includes(k)));
  const persist = () => save({ status: Object.fromEntries(status), marks: Object.fromEntries(marks) });

  function observe(terminals) {
    let changed = false, dirty = false;
    const live = new Set();
    const hired = workers(terminals);
    for (const t of terminals || []) {
      if (!t || !t.address || t.state === 'finished') continue;
      live.add(t.address);
      if (hired.has(t.address) && marks.delete(t.address)) changed = true; // one kept from before this rule
      const st = stateOf(t);
      const known = status.has(t.address), was = status.get(t.address);
      if (known && was === st) continue;
      status.set(t.address, st);
      dirty = true;
      if (!known) continue; // first sight: nothing happened yet
      const kind = st === 'blocked' || st === 'error' ? st
        : DONE.has(st) && (was === 'working' || was === 'blocked') ? 'done' : null;
      if (!kind || hired.has(t.address) || watched(t.address) || marks.get(t.address) === kind) continue;
      marks.set(t.address, kind);
      changed = true;
    }
    for (const a of status.keys()) if (!live.has(a)) { status.delete(a); dirty = true; if (marks.delete(a)) changed = true; }
    if (dirty || changed) persist();
    return changed;
  }

  function seen(address) {
    if (!marks.delete(address)) return false;
    persist();
    return true;
  }

  return { observe, seen, of: (address) => marks.get(address) || null, marks: () => Object.fromEntries(marks) };
}

// The marks kept in one JSON file.
function open(file, deps = {}) {
  return create({
    ...deps,
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } },
    save: (data) => { try { fs.writeFileSync(file, JSON.stringify(data)); } catch (e) { console.error('unseen', e.message); } },
  });
}

module.exports = { create, open, KINDS };
