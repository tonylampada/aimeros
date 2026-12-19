// Usage by space (docs/internals.md, "Usage by space"): the tokens Claude Code and Codex wrote into their own
// transcripts, by day and model, kept as an incremental index in the state dir. lib/ledger.js says which
// space each transcript belongs to; summarize() puts the two together for GET /api/usage/spaces.
//
//   index = {v, files: {<path>: file}}
//   file  = {kind: 'claude'|'codex', size, mtime, off, conv, cwd, first, last, session?, thread?, parentThread?,
//            st: <parser state>, days: {<YYYY-MM-DD>: {<model>: {in, out, w5, w1, r, n}}}}
//
// `off` is the byte after the last whole line read: a later scan reads only what was appended. `conv` is the
// conversation the file counts for: a Claude sub-agent's file (<session>/subagents/*.jsonl) counts for its
// session's transcript; a Codex sub-session for its parent thread's rollout (resolved in summarize()).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { cost, KINDS } = require('./prices');

const RETAIN_DAYS = 35; // the sheet shows 30 at most
const CHUNK = 8 << 20;
const RECENT = 64; // Claude message ids remembered per file, for the streamed copies of one message

const pad = (n) => String(n).padStart(2, '0');
// The local day of a time: the user's own calendar.
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const zero = () => ({ in: 0, out: 0, w5: 0, w1: 0, r: 0, n: 0 });
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function add(file, ms, model, tok, n = 0) {
  if (!KINDS.some((k) => tok[k]) && !n) return;
  const day = dayOf(ms);
  const d = (file.days[day] ||= {});
  const m = (d[model] ||= zero());
  for (const k of KINDS) m[k] += tok[k] || 0;
  m.n += n;
  if (!file.first || ms < file.first) file.first = ms;
  if (!file.last || ms > file.last) file.last = ms;
}

// ---------- Claude ----------
// An assistant entry carries message.usage. Claude Code writes one entry per content block of a reply, each with
// the same message id and the usage so far: a repeat adds only what grew, so each reply counts once.
function claudeTokens(u) {
  const cc = u.cache_creation;
  const w = num(u.cache_creation_input_tokens);
  const w1 = cc ? Math.min(w, num(cc.ephemeral_1h_input_tokens)) : 0;
  return { in: num(u.input_tokens), out: num(u.output_tokens), w5: w - w1, w1, r: num(u.cache_read_input_tokens) };
}
function claudeLine(file, line) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
  let o;
  try { o = JSON.parse(line); } catch { return; }
  const msg = o && o.type === 'assistant' && o.message;
  if (!msg || !msg.usage || !msg.model || msg.model === '<synthetic>') return;
  const ms = Date.parse(o.timestamp);
  if (!ms) return;
  if (!file.cwd && o.cwd) file.cwd = o.cwd;
  if (!file.session && o.sessionId) file.session = o.sessionId;
  const tok = claudeTokens(msg.usage);
  const id = msg.id || o.requestId;
  const st = (file.st ||= { recent: [] });
  const seen = id && st.recent.find((x) => x.id === id);
  if (seen) {
    const grew = {};
    for (const k of KINDS) { grew[k] = Math.max(0, tok[k] - (seen.t[k] || 0)); seen.t[k] = Math.max(seen.t[k] || 0, tok[k]); }
    add(file, seen.ms, seen.model, grew);
    return;
  }
  add(file, ms, msg.model, tok, 1);
  if (id) { st.recent.push({ id, ms, model: msg.model, t: tok }); if (st.recent.length > RECENT) st.recent.shift(); }
}

// ---------- Codex ----------
// A `token_count` event carries total_token_usage, a running total for the session: what counts is how much it
// grew since the last one (the same total twice adds nothing). A total that went down (a new session in the same
// file) counts its last_token_usage. input_tokens includes the cached and the cache-write tokens.
// The model is the latest turn_context's.
const codexTotal = (u) => u && ({ i: num(u.input_tokens), c: num(u.cached_input_tokens), w: num(u.cache_write_input_tokens), o: num(u.output_tokens) });
function codexLine(file, line) {
  const st = (file.st ||= { tot: null, model: null });
  if (line.includes('"session_meta"') && !file.thread) {
    let o; try { o = JSON.parse(line); } catch { return; }
    const p = o && o.type === 'session_meta' && o.payload;
    if (!p) return;
    file.thread = p.id || p.session_id || null;
    if (p.cwd) file.cwd = p.cwd;
    const m = /"parent_thread_id"\s*:\s*"([^"]+)"/.exec(line);
    if (m && m[1] !== file.thread) file.parentThread = m[1];
    return;
  }
  if (line.includes('"turn_context"')) {
    let o; try { o = JSON.parse(line); } catch { return; }
    const p = o && o.type === 'turn_context' && o.payload;
    if (p && p.model) st.model = p.model;
    if (p && p.cwd && !file.cwd) file.cwd = p.cwd;
    return;
  }
  if (!line.includes('"token_count"')) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  const p = o && o.payload;
  const info = p && p.type === 'token_count' && p.info;
  const tot = info && codexTotal(info.total_token_usage);
  if (!tot) return;
  const prev = st.tot;
  let d;
  if (!prev) d = tot;
  else if (tot.i >= prev.i && tot.c >= prev.c && tot.w >= prev.w && tot.o >= prev.o) d = { i: tot.i - prev.i, c: tot.c - prev.c, w: tot.w - prev.w, o: tot.o - prev.o };
  else d = codexTotal(info.last_token_usage) || { i: 0, c: 0, w: 0, o: 0 };
  st.tot = tot;
  if (!d.i && !d.o && !d.c && !d.w) return;
  const ms = Date.parse(o.timestamp) || file.last || 0;
  if (!ms) return;
  add(file, ms, st.model || 'codex', { in: Math.max(0, d.i - d.c - d.w), out: d.o, w5: d.w, w1: 0, r: d.c }, 1);
}

// ---------- reading ----------
// Reads what was appended since `file.off`, whole lines only, in chunks, giving the event loop a turn between
// chunks. A file that shrank was rewritten: it is read again from the start.
async function readFile(p, file, { stat } = {}) {
  const s = stat || await fsp.stat(p);
  if (s.size < file.off) { Object.assign(file, { off: 0, days: {}, st: null, first: null, last: null }); }
  file.size = s.size; file.mtime = s.mtimeMs;
  if (s.size === file.off) return 0;
  const lineFn = file.kind === 'codex' ? codexLine : claudeLine;
  const fh = await fsp.open(p, 'r');
  let read = 0;
  try {
    let pos = file.off, carry = null;
    while (pos < s.size) {
      const want = Math.min(CHUNK, s.size - pos);
      const buf = Buffer.allocUnsafe(want);
      const { bytesRead } = await fh.read(buf, 0, want, pos);
      if (!bytesRead) break;
      pos += bytesRead; read += bytesRead;
      let data = buf.subarray(0, bytesRead);
      if (carry) { data = Buffer.concat([carry, data]); carry = null; }
      const nl = data.lastIndexOf(10);
      if (nl < 0) { carry = data; continue; }
      const text = data.toString('utf8', 0, nl);
      carry = nl + 1 < data.length ? Buffer.from(data.subarray(nl + 1)) : null;
      for (const line of text.split('\n')) if (line) lineFn(file, line);
      file.off = pos - (carry ? carry.length : 0);
      await new Promise((r) => setImmediate(r));
    }
  } finally { await fh.close(); }
  return read;
}

// ---------- finding the files ----------
const ls = async (dir) => { try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; } };
// <claude home>/projects/<project>/<session>.jsonl, and <project>/<session>/subagents/*.jsonl for that session.
async function claudeFiles(home) {
  const out = [];
  if (!home) return out;
  const root = path.join(home, 'projects');
  for (const p of await ls(root)) {
    if (!p.isDirectory()) continue;
    const dir = path.join(root, p.name);
    for (const e of await ls(dir)) {
      if (e.isFile() && e.name.endsWith('.jsonl')) out.push({ path: path.join(dir, e.name), kind: 'claude', conv: path.join(dir, e.name) });
      else if (e.isDirectory()) {
        const sub = path.join(dir, e.name, 'subagents');
        for (const f of await ls(sub)) if (f.isFile() && f.name.endsWith('.jsonl')) out.push({ path: path.join(sub, f.name), kind: 'claude', conv: path.join(dir, e.name + '.jsonl') });
      }
    }
  }
  return out;
}
// <codex home>/sessions/YYYY/MM/DD/rollout-*.jsonl, the day folders of the last `days` days.
async function codexFiles(home, { now = Date.now(), days = RETAIN_DAYS + 5 } = {}) {
  const out = [];
  if (!home) return out;
  const root = path.join(home, 'sessions');
  const since = dayOf(now - days * 86400e3);
  for (const y of await ls(root)) for (const m of await ls(path.join(root, y.name))) for (const d of await ls(path.join(root, y.name, m.name))) {
    if (`${y.name}-${m.name}-${d.name}` < since) continue;
    const dir = path.join(root, y.name, m.name, d.name);
    for (const f of await ls(dir)) if (f.isFile() && f.name.endsWith('.jsonl')) out.push({ path: path.join(dir, f.name), kind: 'codex', conv: path.join(dir, f.name) });
  }
  return out;
}

// ---------- the index ----------
// open({file, claudeHome, codexHome, now}) → {scan(), files(), stats}. scan() finds the files, reads what is new
// and saves the index when something changed; scans never overlap (a second call waits for the running one).
function open({ file, claudeHome, codexHome, now = Date.now } = {}) {
  let index = { v: 1, files: {} };
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.v === 1 && j.files) index = j; } catch {}
  const stats = { scans: 0, first: null, last: null, running: false };
  let running = null;

  async function scanOnce() {
    const t0 = Date.now();
    const cutoff = now() - RETAIN_DAYS * 86400e3;
    const found = [...await claudeFiles(claudeHome), ...await codexFiles(codexHome, { now: now() })];
    let changed = false, bytes = 0;
    const keep = new Set();
    for (const f of found) {
      let s;
      try { s = await fsp.stat(f.path); } catch { continue; }
      if (s.mtimeMs < cutoff) continue;
      keep.add(f.path);
      let rec = index.files[f.path];
      if (rec && rec.size === s.size && rec.mtime === s.mtimeMs) continue;
      if (!rec) rec = index.files[f.path] = { kind: f.kind, conv: f.conv, size: 0, mtime: 0, off: 0, days: {}, st: null };
      try { bytes += await readFile(f.path, rec, { stat: s }); changed = true; } catch (e) { console.error('spend', f.path, e.message); }
    }
    // Days past the window, and files that went quiet before it, are let go.
    const oldest = dayOf(cutoff - 5 * 86400e3);
    for (const [p, rec] of Object.entries(index.files)) {
      if (!keep.has(p)) { delete index.files[p]; changed = true; continue; }
      for (const d of Object.keys(rec.days)) if (d < oldest) { delete rec.days[d]; changed = true; }
    }
    if (changed && file) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file + '.tmp', JSON.stringify(index));
        fs.renameSync(file + '.tmp', file);
      } catch (e) { console.error('spend save', e.message); }
    }
    const ms = Date.now() - t0;
    stats.scans++;
    stats.last = { at: Date.now(), ms, bytes, files: keep.size };
    if (!stats.first) stats.first = stats.last;
    return changed;
  }
  function scan() {
    if (!running) {
      stats.running = true;
      running = scanOnce().finally(() => { running = null; stats.running = false; });
    }
    return running;
  }
  return { scan, files: () => index.files, stats, _index: () => index };
}

// ---------- the summary ----------
const agentOf = (model, kind) => (kind === 'codex' || /^(gpt|o\d|codex)/i.test(model) ? 'codex' : 'claude');
const NONE = '_none';

// Puts the index and the ledger together, for the `days` days that end today.
//   summarize({files, ledger, days, now, live}) → {days: [YYYY-MM-DD], total, spaces: [...]}
//   summarize({..., space}) → one space: {days, space, byDay, tokens, convs}
// `live` is the set of terminal addresses still running (a conversation whose terminal is gone is "ended").
function summarize({ files, ledger, days = 14, now = Date.now(), live = new Set(), space = null }) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); list.push(dayOf(d.getTime())); }
  const at = new Map(list.map((d, i) => [d, i]));
  const threads = new Map();
  for (const [p, f] of Object.entries(files)) if (f.kind === 'codex' && f.thread && !f.parentThread) threads.set(f.thread, p);
  const convOf = (p, f) => (f.kind === 'codex' && f.parentThread && threads.get(f.parentThread)) || f.conv || p;
  const L = (ledger && ledger.convs) || {};
  const spaceOfConv = (c) => (L[c] && L[c].space) || NONE;

  const blank = () => ({ usd: 0, claude: 0, codex: 0, tokens: 0, unpriced: 0, byDay: list.map(() => 0) });
  const spaces = new Map();
  const convs = new Map();
  const total = blank();
  const tokens = { in: 0, out: 0, w: 0, r: 0 };
  for (const [p, f] of Object.entries(files)) {
    const conv = convOf(p, f);
    const sp = spaceOfConv(conv);
    if (space && sp !== space) continue;
    for (const [day, models] of Object.entries(f.days || {})) {
      const i = at.get(day);
      if (i == null) continue;
      for (const [model, t] of Object.entries(models)) {
        const usd = cost(model, t);
        const tk = t.in + t.out + t.w5 + t.w1 + t.r;
        const agent = agentOf(model, f.kind);
        const s = spaces.get(sp) || spaces.set(sp, blank()).get(sp);
        for (const o of [s, total]) {
          o.tokens += tk;
          if (usd == null) { o.unpriced += tk; continue; }
          o.usd += usd; o[agent] += usd; o.byDay[i] += usd;
        }
        if (space) {
          tokens.in += t.in; tokens.out += t.out; tokens.w += t.w5 + t.w1; tokens.r += t.r;
          const c = convs.get(conv) || convs.set(conv, { key: conv, usd: 0, tokens: 0, unpriced: 0, requests: 0, models: {}, agent, last: 0 }).get(conv);
          c.tokens += tk; c.requests += t.n || 0;
          if (usd == null) c.unpriced += tk; else c.usd += usd;
          c.models[model] = (c.models[model] || 0) + (usd || 0) + tk / 1e12;
          if ((f.last || 0) > c.last) c.last = f.last;
        }
      }
    }
  }
  const named = (id) => {
    if (id === NONE) return { id, name: 'Unassigned', theme: null, closed: false, none: true };
    const s = (ledger && ledger.spaces && ledger.spaces[id]) || {};
    return { id, name: s.name || id, theme: s.theme || null, closed: !!s.closed };
  };
  if (!space) {
    const out = [...spaces.entries()].filter(([, s]) => s.tokens)
      .map(([id, s]) => ({ ...named(id), ...s }))
      .sort((a, b) => (a.none - b.none) || (b.usd - a.usd) || (b.tokens - a.tokens));
    return { days: list, total, spaces: out };
  }
  const s = spaces.get(space) || blank();
  // Workers under their lead: a conversation whose terminal's parent is another conversation's terminal here.
  const rows = [...convs.values()].map((c) => {
    const e = L[c.key] || {};
    const model = Object.entries(c.models).sort((a, b) => b[1] - a[1])[0];
    return {
      key: c.key, title: e.title || null, agent: c.agent, model: model ? model[0] : null, usd: c.usd, tokens: c.tokens,
      unpriced: c.unpriced, requests: c.requests, terminal: e.terminal || null, parent: e.parent || null,
      ended: !e.terminal || !live.has(e.terminal), last: c.last, cwd: null,
    };
  });
  const byTerm = new Map(rows.filter((r) => r.terminal).map((r) => [r.terminal, r]));
  const top = [];
  for (const r of rows) {
    const lead = r.parent && byTerm.get(r.parent);
    if (lead && lead !== r) (lead.kids ||= []).push(r); else top.push(r);
  }
  const weight = (r) => r.usd + (r.kids || []).reduce((a, k) => a + weight(k), 0);
  const order = (a, b) => (weight(b) - weight(a)) || (b.tokens - a.tokens);
  const sortTree = (xs) => { xs.sort(order); for (const x of xs) if (x.kids) sortTree(x.kids); return xs; };
  for (const r of rows) { const f = files[r.key]; r.cwd = (f && f.cwd) || null; }
  return { days: list, space: { ...named(space), ...s }, byDay: s.byDay, tokens, convs: sortTree(top) };
}

module.exports = { open, summarize, readFile, claudeLine, codexLine, claudeFiles, codexFiles, dayOf, NONE, RETAIN_DAYS };
