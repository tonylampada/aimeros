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

// ---------- the head ----------
// How a transcript began: `entry`, what started it (Claude's `entrypoint`: cli, sdk-cli for `claude -p`; Codex's
// session source: cli, exec), and `prompt`, the first thing the user asked, one line clipped. Read once per file
// from its first 256 KB (`hd`), apart from the usage, so files indexed before this have it too.
const HEAD = 256 << 10;
const NOISE = /^(<local-command|<command-message>[^<]*<\/command-message>\s*$|Caveat:|<system-reminder>|<environment_context>|<user_instructions>|# AGENTS\.md|\[Request interrupted)/;
// "<command-name>/brains</command-name><command-args># Ingest X\n…" → "/brains Ingest X"; else the first line.
function promptLine(text) {
  const t = String(text || '');
  const name = /<command-name>([^<]*)<\/command-name>/.exec(t);
  let body = t, pre = '';
  if (name) {
    const args = /<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(t);
    pre = name[1].trim(); body = args ? args[1] : '';
  } else if (NOISE.test(t.trim())) return '';
  const line = body.split('\n').map((l) => l.replace(/^[#>*\s-]+/, '').trim()).find(Boolean) || '';
  return `${pre} ${line}`.replace(/\s+/g, ' ').trim().slice(0, 160);
}
function headLine(file, line) {
  let o;
  try { o = JSON.parse(line); } catch { return; }
  if (!o) return;
  if (file.kind === 'codex') {
    const p = o.payload || {};
    if (o.type === 'session_meta' && !file.entry) file.entry = p.source || p.originator || null;
    else if (!file.prompt && o.type === 'event_msg' && p.type === 'user_message') file.prompt = promptLine(p.message) || null;
    else if (!file.prompt && o.type === 'response_item' && p.role === 'user' && Array.isArray(p.content)) {
      for (const c of p.content) if (c && c.type === 'input_text' && !NOISE.test(String(c.text || '').trim())) { file.prompt = promptLine(c.text) || null; break; }
    }
    return;
  }
  if (!file.entry && o.entrypoint) file.entry = o.entrypoint;
  if (file.prompt || o.type !== 'user' || o.isMeta || !o.message) return;
  const c = o.message.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((x) => x && x.type === 'text') || {}).text : '';
  const said = text && promptLine(text);
  if (said && !/^\/\S+$/.test(said)) file.prompt = said; // a bare /model or /clear says nothing: the next one
}
async function readHead(p, file) {
  const fh = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(HEAD);
    const { bytesRead } = await fh.read(buf, 0, HEAD, 0);
    const text = buf.toString('utf8', 0, bytesRead);
    const lines = text.split('\n');
    if (bytesRead === HEAD) lines.pop();
    for (const l of lines) { if (l) headLine(file, l); if (file.entry && file.prompt) break; }
  } finally { await fh.close(); }
  file.hd = 1;
}
// Started by a program, not a person at a prompt: `claude -p`, the Agent SDK, `codex exec`.
const headless = (f) => !!f && /^(sdk|exec|mcp)/.test(f.entry || '');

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
      if (rec && !rec.hd) { try { await readHead(f.path, rec); changed = true; } catch {} }
      if (rec && rec.size === s.size && rec.mtime === s.mtimeMs) continue;
      if (!rec) rec = index.files[f.path] = { kind: f.kind, conv: f.conv, size: 0, mtime: 0, off: 0, days: {}, st: null };
      if (!rec.hd) { try { await readHead(f.path, rec); } catch {} }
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
const SCHED = '_sched'; // schedule runs whose schedule has no space
// A prompt without its dates and numbers, so the same script's runs group: "Ingest … Today is 2026-12-07." ×6.
const sameAs = (t) => String(t || '').replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, '…').replace(/\d+/g, '#').toLowerCase();
const clip = (t, n = 70) => { t = String(t || '').replace(/\s*\d{4}-\d{2}-\d{2}\S*/g, '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

// Puts the index and the ledger together, for the `days` days that end today.
//   summarize({files, ledger, days, now, live}) → {days: [YYYY-MM-DD], total, spaces: [...]}
//   summarize({..., space}) → one space: {days, space, byDay, schedByDay, tokens, convs, schedules, other}
// `live` is the set of terminal addresses still running (a conversation whose terminal is gone is "ended"); `runs`
// the store's schedule runs by id (for a run's result). What a schedule run wrote counts as the schedule's, in its
// space (`sched`, `schedByDay`), apart from the conversations.
function summarize({ files, ledger, days = 14, now = Date.now(), live = new Set(), space = null, runs = {} }) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); list.push(dayOf(d.getTime())); }
  const at = new Map(list.map((d, i) => [d, i]));
  const threads = new Map();
  for (const [p, f] of Object.entries(files)) if (f.kind === 'codex' && f.thread && !f.parentThread) threads.set(f.thread, p);
  const convOf = (p, f) => (f.kind === 'codex' && f.parentThread && threads.get(f.parentThread)) || f.conv || p;
  const L = (ledger && ledger.convs) || {};
  const spaceOfConv = (c) => { const e = L[c]; if (!e) return NONE; if (e.run) return e.run.space || e.space || SCHED; return e.space || NONE; };

  const blank = () => ({ usd: 0, claude: 0, codex: 0, tokens: 0, unpriced: 0, sched: 0, byDay: list.map(() => 0), schedByDay: list.map(() => 0) });
  const spaces = new Map();
  const total = blank();
  const tokens = { in: 0, out: 0, w: 0, r: 0 };
  const per = new Map(); // one space: per transcript (conv), its cost
  for (const [p, f] of Object.entries(files)) {
    const conv = convOf(p, f);
    const sp = spaceOfConv(conv);
    if (space && sp !== space) continue;
    const isRun = !!(L[conv] && L[conv].run);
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
          if (isRun) { o.sched += usd; o.schedByDay[i] += usd; }
        }
        if (space) {
          tokens.in += t.in; tokens.out += t.out; tokens.w += t.w5 + t.w1; tokens.r += t.r;
          const c = per.get(conv) || per.set(conv, { key: conv, usd: 0, tokens: 0, unpriced: 0, requests: 0, models: {}, agent, last: 0, first: Infinity }).get(conv);
          c.tokens += tk; c.requests += t.n || 0;
          if (usd == null) c.unpriced += tk; else c.usd += usd;
          c.models[model] = (c.models[model] || 0) + (usd || 0) + tk / 1e12;
          if ((f.last || 0) > c.last) c.last = f.last;
          if (f.first && f.first < c.first) c.first = f.first;
        }
      }
    }
  }
  const named = (id) => {
    if (id === NONE) return { id, name: 'Unassigned', theme: null, closed: false, none: true };
    if (id === SCHED) return { id, name: 'Schedules with no space', theme: null, closed: false };
    const s = (ledger && ledger.spaces && ledger.spaces[id]) || {};
    return { id, name: s.name || id, theme: s.theme || null, closed: !!s.closed };
  };
  if (!space) {
    const out = [...spaces.entries()].filter(([, s]) => s.tokens)
      .map(([id, s]) => ({ ...named(id), ...s }))
      .sort((a, b) => (!!a.none - !!b.none) || (b.usd - a.usd) || (b.tokens - a.tokens));
    return { days: list, total, spaces: out };
  }
  const s = spaces.get(space) || blank();
  return { days: list, space: { ...named(space), ...s }, byDay: s.byDay, schedByDay: s.schedByDay, tokens, ...fold(per, { files, L, live, runs }) };
}

// One space's transcripts, folded: every transcript of one terminal is one conversation (its sessions after /clear
// or a restart, and the headless `claude -p` it ran), workers under their lead; a schedule's runs under the
// schedule; and what no terminal explains in one "other" group, by what it was asked.
const sum = (xs, k = 'usd') => xs.reduce((a, x) => a + (x[k] || 0), 0);
const costliest = (models) => { const m = Object.entries(models).sort((a, b) => b[1] - a[1])[0]; return m ? m[0] : null; };
const byCost = (a, b) => (b.usd - a.usd) || (b.tokens - a.tokens);
function merge(into, c) {
  into.usd += c.usd; into.tokens += c.tokens; into.unpriced += c.unpriced; into.requests += c.requests;
  for (const [m, v] of Object.entries(c.models)) into.models[m] = (into.models[m] || 0) + v;
  if (c.last > into.last) into.last = c.last;
  if (c.first < into.first) into.first = c.first;
}
const acc = (extra) => ({ usd: 0, tokens: 0, unpriced: 0, requests: 0, models: {}, last: 0, first: Infinity, ...extra });
// Headless transcripts grouped by what they were asked (dates and numbers aside), sessions one by one:
// [{title, n, usd, tokens, last, headless}].
function byPrompt(items, files) {
  const g = new Map();
  for (const c of items) {
    const f = files[c.key] || {};
    const k = headless(f) && f.prompt ? `h:${sameAs(f.prompt)}` : c.key; // a script's runs group; a person's sessions don't
    const x = g.get(k) || g.set(k, { title: clip(f.prompt) || null, n: 0, usd: 0, tokens: 0, last: 0, headless: headless(f) }).get(k);
    x.n++; x.usd += c.usd; x.tokens += c.tokens; if (c.last > x.last) x.last = c.last;
  }
  return [...g.values()].sort(byCost);
}
function fold(per, { files, L, live, runs }) {
  const terms = new Map(), scheds = new Map(), other = [];
  for (const c of per.values()) {
    const e = L[c.key] || {};
    const f = files[c.key] || {};
    if (e.run) {
      const id = e.run.schedule || e.run.name || '?';
      const sc = scheds.get(id) || scheds.set(id, acc({ id, name: e.run.name || path.basename(String(id)).replace(/\.[^.]+$/, ''), runs: new Map() })).get(id);
      merge(sc, c);
      const r = sc.runs.get(e.run.id) || sc.runs.set(e.run.id, acc({ id: e.run.id, started: e.run.started || null, n: 0 })).get(e.run.id);
      merge(r, c); r.n++;
      continue;
    }
    if (!e.terminal) { other.push(c); continue; }
    const t = terms.get(e.terminal) || terms.set(e.terminal, acc({ terminal: e.terminal, parent: null, title: null, titleAt: -1, agent: c.agent, items: [], sessions: 0, headless: 0 })).get(e.terminal);
    merge(t, c);
    t.items.push(c);
    if (headless(f)) t.headless++; else t.sessions++;
    if (e.parent) t.parent = e.parent;
    if (e.title && (c.last || 0) > t.titleAt) { t.title = e.title; t.titleAt = c.last || 0; }
  }
  const convs = [...terms.values()].map((t) => {
    const parts = t.items.length > 1 ? byPrompt(t.items, files) : [];
    const firstPrompt = t.items.map((c) => files[c.key] || {}).filter((f) => f.prompt && !headless(f)).sort((a, b) => (a.first || 0) - (b.first || 0))[0];
    return {
      key: `t:${t.terminal}`, terminal: t.terminal, parent: t.parent, title: t.title || clip(firstPrompt && firstPrompt.prompt) || null,
      agent: t.agent, model: costliest(t.models), usd: t.usd, tokens: t.tokens, unpriced: t.unpriced, requests: t.requests,
      sessions: t.sessions, headless: t.headless, ended: !live.has(t.terminal), last: t.last,
      cwd: (files[t.items[0].key] || {}).cwd || null, parts,
    };
  });
  // Workers under their lead.
  const byTerm = new Map(convs.map((r) => [r.terminal, r]));
  const top = [];
  for (const r of convs) {
    const lead = r.parent && byTerm.get(r.parent);
    if (lead && lead !== r) (lead.kids ||= []).push(r); else top.push(r);
  }
  const weight = (r) => r.usd + (r.kids || []).reduce((a, k) => a + weight(k), 0);
  const sortTree = (xs) => { xs.sort((a, b) => (weight(b) - weight(a)) || (b.tokens - a.tokens)); for (const x of xs) if (x.kids) sortTree(x.kids); return xs; };
  const schedules = [...scheds.values()].map((sc) => ({
    id: sc.id, name: sc.name, usd: sc.usd, tokens: sc.tokens, unpriced: sc.unpriced, requests: sc.requests, model: costliest(sc.models), last: sc.last,
    runs: [...sc.runs.values()].map((r) => ({ id: r.id, started: r.started || (r.first < Infinity ? r.first : null), usd: r.usd, tokens: r.tokens, n: r.n,
      result: (runs[r.id] && runs[r.id].result) || null })).sort((a, b) => (b.started || 0) - (a.started || 0)),
  })).sort(byCost);
  const others = other.length ? { usd: sum(other), tokens: sum(other, 'tokens'), unpriced: sum(other, 'unpriced'), n: other.length,
    headless: other.filter((c) => headless(files[c.key])).length, groups: byPrompt(other, files) } : null;
  return { convs: sortTree(top), schedules, other: others };
}

module.exports = { open, summarize, readFile, readHead, promptLine, headless, claudeLine, codexLine, claudeFiles, codexFiles, dayOf, NONE, SCHED, RETAIN_DAYS };
