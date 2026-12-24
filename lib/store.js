// aimeros's own state: one append-only file of ops, folded in memory.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const COMPACT_AT = 2000;
const RUNS_KEPT = 200; // per schedule
const empty = () => ({ theme: 'aimeros', spaces: {} });
const blank = () => ({ theme: null, panes: [], active: null });

// One space's next value, or the same object when the op changes nothing.
function space(sp, op) {
  const has = (id) => sp.panes.some((p) => p.id === id);
  const edit = (id, fn) => (has(id) ? { ...sp, panes: sp.panes.map((p) => (p.id === id ? fn(p) : p)) } : sp);
  switch (op.op) {
    case 'space.voice': return { ...sp, voice: op.voice };
    case 'space.sounds': return { ...sp, sounds: op.sounds };
    case 'space.push': return { ...sp, push: op.push };
    case 'space.theme': { const theme = op.theme || null; return theme === sp.theme ? sp : { ...sp, theme }; }
    case 'pane.open': {
      const p = op.pane;
      if (!p || !p.id || has(p.id)) return sp;
      const pane = { id: p.id, kind: p.kind, title: p.title, path: p.path || null, url: p.url || null, frameable: null, reason: null, by: p.by || 'user' };
      return { ...sp, panes: [...sp.panes, pane], active: op.background ? sp.active : p.id };
    }
    case 'pane.switch': return has(op.id) && sp.active !== op.id ? { ...sp, active: op.id } : sp;
    case 'pane.close': {
      const i = sp.panes.findIndex((p) => p.id === op.id);
      if (i < 0) return sp;
      const panes = sp.panes.filter((p) => p.id !== op.id);
      const next = panes[i] || panes[i - 1]; // right neighbour, else left
      return { ...sp, panes, active: sp.active === op.id ? (next ? next.id : null) : sp.active };
    }
    case 'pane.rename': return edit(op.id, (p) => ({ ...p, title: String(op.title) }));
    case 'pane.order': {
      const ids = (op.ids || []).filter(has);
      const named = ids.map((id) => sp.panes.find((p) => p.id === id));
      const panes = [...new Set(named), ...sp.panes.filter((p) => !ids.includes(p.id))];
      return panes.every((p, i) => p === sp.panes[i]) ? sp : { ...sp, panes };
    }
    case 'pane.patch': {
      // The framing verdict, and for a pane that goes to another address its kind, url and title
      // (lib/routes/browser.js). `url` on the op: a verdict for an address the pane has since left is dropped.
      const { frameable = null, reason = null, ...rest } = op.patch || {};
      const moved = {};
      for (const k of ['kind', 'url', 'title']) if (typeof rest[k] === 'string' && rest[k]) moved[k] = rest[k];
      return edit(op.id, (p) => (op.url && p.url !== op.url ? p : { ...p, ...moved, frameable, reason }));
    }
    default: return sp;
  }
}

// Schedule runs, by schedule id, oldest first (docs/internals.md, "Schedules").
function runs(state, op) {
  const all = state.runs || {};
  const edit = (sched, fn) => {
    const list = all[sched] || [];
    const next = fn(list);
    return next === list ? state : { ...state, runs: { ...all, [sched]: next } };
  };
  switch (op.op) {
    case 'run.start': {
      const r = op.run;
      if ((all[r.schedule] || []).some((x) => x.id === r.id)) return state;
      return edit(r.schedule, (list) => [...list, { ...r, ended: null, result: r.result || null }].slice(-RUNS_KEPT));
    }
    case 'run.end': return edit(op.schedule, (list) => {
      const i = list.findIndex((x) => x.id === op.id);
      if (i < 0 || list[i].ended) return list;
      const { op: _o, ts: _t, schedule: _s, id: _i, ...end } = op;
      return list.map((x, j) => (j === i ? { ...x, ...end } : x));
    });
    case 'run.ack': {
      const want = Array.isArray(op.ids) ? new Set(op.ids) : null;
      let changed = false;
      const next = {};
      for (const [k, list] of Object.entries(all)) {
        next[k] = list.map((x) => {
          if (x.acked || !['fail', 'timeout'].includes(x.result) || (want && !want.has(x.id))) return x;
          changed = true;
          return { ...x, acked: true };
        });
      }
      return changed ? { ...state, runs: next } : state;
    }
    case 'sched.folder': {
      const folders = state.folders || [];
      return folders.includes(op.folder) ? state : { ...state, folders: [...folders, op.folder] };
    }
    default: return state;
  }
}

function reduce(state, op) {
  if (!op || typeof op.op !== 'string') return state;
  if (/^(run|sched)\./.test(op.op)) return runs(state, op);
  if (op.op === 'settings') return { ...state, settings: op.settings };
  if (op.op === 'plugin.set') {
    // What the user chose for a plugin (lib/plugins.js): on or off, and its settings.
    const all = state.plugins || {}, was = all[op.id] || { on: false, settings: {} };
    const next = { on: op.on === undefined ? was.on : !!op.on, settings: op.settings === undefined ? was.settings : op.settings };
    return JSON.stringify(next) === JSON.stringify(was) && all[op.id] ? state : { ...state, plugins: { ...all, [op.id]: next } };
  }
  if (op.op === 'theme') return op.theme && op.theme !== state.theme ? { ...state, theme: op.theme } : state;
  if (op.op === 'space.drop') {
    if (!state.spaces[op.space]) return state;
    const { [op.space]: _, ...spaces } = state.spaces;
    return { ...state, spaces };
  }
  if (op.op === 'snapshot') return op.state && op.state.spaces ? { ...empty(), ...op.state } : state;
  if (!/^(space|pane)\./.test(op.op) || !op.space) return state;
  const before = state.spaces[op.space] || blank();
  const after = space(before, op);
  return after === before ? state : { ...state, spaces: { ...state.spaces, [op.space]: after } };
}

// What each op must carry. apply() refuses anything else, so the file only ever holds ops reduce understands.
const str = (v) => typeof v === 'string' && v !== '';
const NEEDS = {
  settings: (o) => o.settings?.voice,
  'space.voice': (o) => str(o.space) && (o.voice === null || typeof o.voice === 'object'),
  'space.sounds': (o) => str(o.space) && (o.sounds === null || typeof o.sounds === 'object'),
  'space.push': (o) => str(o.space) && (o.push === null || typeof o.push === 'object'),
  theme: (o) => str(o.theme),
  'plugin.set': (o) => str(o.id) && (o.on === undefined || typeof o.on === 'boolean') && (o.settings === undefined || (!!o.settings && typeof o.settings === 'object' && !Array.isArray(o.settings))),
  'space.drop': (o) => str(o.space),
  'space.theme': (o) => str(o.space) && (o.theme == null || typeof o.theme === 'string'),
  'pane.open': (o) => str(o.space) && o.pane && str(o.pane.id) && str(o.pane.kind),
  'pane.switch': (o) => str(o.space) && str(o.id),
  'pane.close': (o) => str(o.space) && str(o.id),
  'pane.rename': (o) => str(o.space) && str(o.id) && typeof o.title === 'string',
  'pane.order': (o) => str(o.space) && Array.isArray(o.ids),
  'pane.patch': (o) => str(o.space) && str(o.id) && o.patch && typeof o.patch === 'object',
  snapshot: (o) => o.state && typeof o.state.spaces === 'object',
  'run.start': (o) => o.run && str(o.run.id) && str(o.run.schedule) && typeof o.run.started === 'number',
  'run.end': (o) => str(o.schedule) && str(o.id) && typeof o.ended === 'number' && ['ok', 'fail', 'timeout', 'skipped'].includes(o.result),
  'run.ack': (o) => o.ids == null || (Array.isArray(o.ids) && o.ids.every(str)),
  'sched.folder': (o) => str(o.folder),
};

function open(dir) {
  const file = path.join(dir, 'state.jsonl');
  const store = new EventEmitter();
  store.state = empty();
  let lines = 0;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      lines++;
      try { store.state = reduce(store.state, JSON.parse(line)); } catch {} // a torn last line
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (lines > COMPACT_AT) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ts: Date.now(), op: 'snapshot', state: store.state }) + '\n');
    fs.renameSync(tmp, file);
  }
  store.apply = (op) => {
    if (!op || !NEEDS[op.op] || !NEEDS[op.op](op)) throw Object.assign(new Error(`bad op: ${op && op.op}`), { status: 400 });
    const next = reduce(store.state, op);
    if (next === store.state) return next;
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ ts: Date.now(), ...op }) + '\n');
    store.state = next;
    store.emit('change', next);
    return next;
  };
  return store;
}

module.exports = { open, reduce, empty };
