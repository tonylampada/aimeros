// Which space each transcript belongs to, kept for good (docs/internals.md, "Usage by space"). A terminal's
// transcript is known while the terminal lives (lib/transcript.js resolve()), and a space can close: so every
// time the server resolves one, it writes it down here, with the space's name and theme as they were then.
//
//   ledger = {v, convs: {<transcript path>: conv}, spaces: {<space id>: {name, theme, folder, closed}}}
//   conv   = {space, terminal, title, agent, parent, exact, at}
//
// exact: resolved from the live terminal. Not exact: guessed from hc's finished terminals (guess()) or from
// the folder (byFolder()). A guess
// never replaces an exact entry. Workers count in their lead's space: the caller passes the space of the
// terminal at the top of the parent chain.
const fs = require('fs');
const path = require('path');

function open(file) {
  let data = { v: 1, convs: {}, spaces: {} };
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.v === 1 && j.convs) data = { spaces: {}, ...j }; } catch {}
  let dirty = false;

  // record(path, {space, terminal, title, agent, parent}, {exact})
  function record(conv, info, { exact = true } = {}) {
    if (!conv || !info || !info.space) return false;
    const old = data.convs[conv];
    if (old && old.exact && !exact) return false;
    const next = { space: info.space, terminal: info.terminal || null, title: info.title || (old && old.title) || null,
      agent: info.agent || null, parent: info.parent || null, exact: !!exact, run: (old && old.run) || null };
    if (old && Object.keys(next).every((k) => old[k] === next[k])) return false;
    data.convs[conv] = { ...next, at: Date.now() };
    dirty = true;
    return true;
  }
  // markRun(path, run, {agent}): the transcript belongs to a schedule run, for good (the store keeps only a schedule's
  // last runs). One with no entry yet goes to the run's space.
  function markRun(conv, run, { agent } = {}) {
    if (!conv || !run || !run.id) return false;
    const old = data.convs[conv];
    if (old && old.run && old.run.id === run.id) return false;
    const r = { id: run.id, schedule: run.schedule, name: run.name || null, space: run.space || null, started: run.started || null };
    data.convs[conv] = old ? { ...old, run: r } : { space: run.space || null, terminal: null, title: null, agent: agent || null, parent: null, exact: false, run: r, at: Date.now() };
    dirty = true;
    return true;
  }
  // The spaces open now: their names and themes are the latest; one the ledger knows that is gone is closed,
  // and keeps the name it had.
  function spaces(open) {
    const ids = new Set();
    for (const s of open || []) {
      ids.add(s.id);
      const old = data.spaces[s.id];
      const next = { name: s.name || '', theme: s.theme || null, folder: s.folder || null, closed: false };
      if (!old || old.name !== next.name || old.theme !== next.theme || old.folder !== next.folder || old.closed) { data.spaces[s.id] = next; dirty = true; }
    }
    for (const [id, s] of Object.entries(data.spaces)) if (!ids.has(id) && !s.closed) { s.closed = true; dirty = true; }
  }
  // A space only hc's labels still name (closed before the ledger existed).
  function nameSpace(id, name) {
    if (!id || data.spaces[id]) return;
    data.spaces[id] = { name: name || id, theme: null, closed: true };
    dirty = true;
  }
  function save() {
    if (!dirty || !file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(data));
      fs.renameSync(file + '.tmp', file);
      dirty = false;
    } catch (e) { console.error('ledger save', e.message); }
  }
  return { data, record, markRun, spaces, nameSpace, save, get: (conv) => data.convs[conv] || null };
}

// ---------- the guess, for what was never resolved live ----------
const labelOf = (t, k) => (t && t.labels && t.labels[k]) || null;
const cwdOf = (t) => (t.foreground && t.foreground.cwd) || t.cwd || null;
const words = (t) => [...(t.argv || []), ...((t.foreground && t.foreground.argv) || [])].join(' ');
function kindOf(t) {
  const app = t.status && t.status.app;
  if (app === 'claude-code' || app === 'claude') return 'claude';
  if (app === 'codex') return 'codex';
  const w = words(t);
  if (/(^|[\s/])claude(\s|$)/.test(w)) return 'claude';
  if (/(^|[\s/])codex(\s|$)/.test(w)) return 'codex';
  return null;
}
// The terminal at the top of the parent chain (workers count in their lead's space), and its space from hc's
// labels: herdr.space, and the name from `where` ("<space name> / <tab>").
function spaceOf(t, by) {
  const seen = new Set();
  let top = t;
  while (top.parent && by.has(top.parent) && !seen.has(top.parent)) { seen.add(top.address); top = by.get(top.parent); }
  for (const x of [top, t]) {
    const id = labelOf(x, 'herdr.space');
    if (id) { const w = labelOf(x, 'where'); return { id, name: w ? w.split(' / ')[0] : null }; }
  }
  return null;
}

// guess(file, terminals, now) → {terminal, space, spaceName, parent, how} or null.
// file: an index entry (lib/spend.js): its cwd, its first and last activity, its session or thread id.
// terminals: hc's terminal.list {all: true}, finished ones included, each with created_ms / finished_ms.
// A terminal whose argv names the session wins. Else one in the same folder that was alive while the transcript
// was written: one alive across all of it first, then an agent terminal of the same kind, then the longest
// overlap, then the one started last. (A resumed session can outlive the terminal it started in.)
function guess(file, terminals, now = Date.now()) {
  if (!file || !terminals || !terminals.length) return null;
  const by = new Map(terminals.map((t) => [t.address, t]));
  const kind = file.kind === 'codex' ? 'codex' : 'claude';
  const id = file.session || file.thread;
  const pick = (t, how) => {
    const sp = spaceOf(t, by);
    return sp ? { terminal: t.address, space: sp.id, spaceName: sp.name, parent: t.parent || null, how } : null;
  };
  if (id) {
    const t = terminals.find((x) => words(x).includes(id));
    if (t) return pick(t, 'session id in argv');
  }
  if (!file.cwd || !file.first) return null;
  const SLACK = 60e3;
  const first = file.first, last = file.last || file.first;
  const start = (t) => t.created_ms - SLACK, end = (t) => (t.finished_ms || now) + SLACK;
  const overlap = (t) => Math.min(end(t), last) - Math.max(start(t), first);
  const cands = terminals.filter((t) => cwdOf(t) === file.cwd && t.created_ms && overlap(t) >= 0 && spaceOf(t, by));
  if (!cands.length) return null;
  const across = (t) => start(t) <= first && end(t) >= last;
  cands.sort((a, b) => (across(b) - across(a)) || ((kindOf(b) === kind) - (kindOf(a) === kind)) || (overlap(b) - overlap(a)) || (b.created_ms - a.created_ms));
  return pick(cands[0], across(cands[0]) ? 'cwd and time' : 'cwd and overlapping time');
}

// byFolder(file, {convs, files, spaces}) → {space, how} or null: for a transcript no terminal explains (its
// terminal was removed: an `hc run` worker in a worktree, say), the space its folder points to. First the space
// that holds most of the other transcripts written in the same folder (two thirds of them at least); else the
// one space whose folder is that folder or above it; else the one space whose folder has the same name (a clone
// or worktree elsewhere: "…/treehouse/x/1/aimeros", "devbot.ui" for "devbot").
const base = (p) => path.basename(String(p || '')).split('.')[0].toLowerCase();
function byFolder(file, { convs = {}, files = {}, spaces = {} } = {}) {
  if (!file || !file.cwd) return null;
  const count = new Map();
  let n = 0;
  for (const [p, c] of Object.entries(convs)) {
    const f = files[p];
    if (!f || f.cwd !== file.cwd || !c.space || f === file) continue;
    count.set(c.space, (count.get(c.space) || 0) + 1); n++;
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] * 3 >= n * 2) return { space: top[0], how: 'same folder as its other transcripts' };
  const open = Object.entries(spaces).filter(([, s]) => s.folder);
  const under = open.filter(([, s]) => file.cwd === s.folder || file.cwd.startsWith(s.folder.replace(/\/$/, '') + '/'));
  const folders = new Set(under.map(([, s]) => s.folder));
  if (under.length === 1) return { space: under[0][0], how: 'in its folder' };
  if (under.length || folders.size) return null;
  const named = open.filter(([, s]) => base(s.folder) && base(s.folder) === base(file.cwd));
  return named.length === 1 ? { space: named[0][0], how: 'folder of the same name' } : null;
}

// ---------- schedule runs ----------
// runOf(path, file, conv, runs, now) → the schedule run (lib/runner.js, the store's runs) a transcript belongs to,
// or null. The run's own transcript (a Claude run keeps its path); else one written in the run's terminal while it
// ran; else one started by a program (`claude -p` from a shell run's script: file.entry, lib/spend.js) in the
// run's folder while it ran, the latest started run first.
const SLACK_RUN = 30e3;
function runOf(conv, file, entry, runs, now = Date.now()) {
  if (!file || !runs || !runs.length) return null;
  const exact = runs.find((r) => r.transcript && r.transcript === conv);
  if (exact) return exact;
  if (!file.first) return null;
  const within = (r) => r.started && file.first >= r.started - SLACK_RUN && file.first <= (r.ended || now) + SLACK_RUN;
  // A run whose own time holds the transcript beats one that only holds it in its slack; then the latest started.
  const inside = (r) => +(file.first >= r.started && file.first <= (r.ended || now));
  // Its terminal: a guessed one (the backfill's, by folder and time) only while the run itself ran.
  const term = entry && entry.terminal;
  const inTerm = term && runs.filter((r) => r.terminal === term && within(r) && (entry.exact || inside(r)));
  const best = (xs) => xs.sort((a, b) => (inside(b) - inside(a)) || (b.started - a.started))[0];
  if (inTerm && inTerm.length) return best(inTerm);
  if (!/^(sdk|exec|mcp)/.test(file.entry || '') || !file.cwd || (entry && entry.exact && entry.terminal)) return null;
  const under = (r) => r.folder && (file.cwd === r.folder || file.cwd.startsWith(r.folder.replace(/\/$/, '') + '/'));
  const c = runs.filter((r) => r.terminal && under(r) && within(r));
  return c.length ? best(c) : null;
}

module.exports = { open, guess, byFolder, runOf, spaceOf, kindOf };
