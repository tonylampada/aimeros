// Usage limits (docs/internals.md, "Usage limits"): how much of the 5-hour and the weekly window Claude and Codex
// have used, read on the machine that runs aimeros, and the push when one passes 90%.
//
//   usage = {claude, codex}; each is null or {at, five, week}; a window is null or {pct, resets}
//   at: when the figure was true (ms); pct: 0-100; resets: when the window ends (ms), or null when unknown
//
// Codex writes its limits into its own session files. Claude Code keeps them to itself, so Claude's come from
// the endpoint its /usage screen reads, with the token Claude Code keeps on this machine.
const fs = require('fs');
const os = require('os');
const path = require('path');

const AGENTS = { claude: 'Claude', codex: 'Codex' };
const WINDOWS = { five: { label: '5-hour', ms: 5 * 3600e3 }, week: { label: 'weekly', ms: 7 * 86400e3 } };
const LIMIT = 90;
// The token goes to this host and no other. It is never logged and never leaves this module.
const CLAUDE_URL = 'https://api.anthropic.com/api/oauth/usage';
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v) => Math.max(0, Math.min(100, v));

// ---------- Codex ----------
// A `token_count` event carries `rate_limits: {primary, secondary}`, each {used_percent, window_minutes, resets_at}.
// Which of the two is the 5-hour one varies by plan, so the window's length says it: 300 minutes, or 10080.
function codexWindow(w, at) {
  if (!w || !num(w.used_percent)) return null;
  const which = w.window_minutes === 300 ? 'five' : w.window_minutes === 10080 ? 'week' : null;
  if (!which) return null;
  // `resets_at` is epoch seconds; older Codex wrote `resets_in_seconds`, counted from the event.
  const resets = num(w.resets_at) ? w.resets_at * 1000 : num(w.resets_in_seconds) ? at + w.resets_in_seconds * 1000 : null;
  return [which, { pct: clamp(w.used_percent), resets }];
}

// The last reading in a piece of a session file (its tail: the first line may be cut, and is skipped).
// `fallbackAt` dates an event that has no timestamp of its own.
function parseCodex(text, fallbackAt = 0) {
  const lines = String(text || '').split('\n');
  let other = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    let ev;
    try { ev = JSON.parse(lines[i]); } catch { continue; }
    const rl = ev && ev.payload && ev.payload.rate_limits;
    if (!rl || typeof rl !== 'object') continue;
    const at = Date.parse(ev.timestamp) || fallbackAt;
    const out = { at, five: null, week: null };
    for (const w of [rl.primary, rl.secondary]) { const hit = codexWindow(w, at); if (hit) out[hit[0]] = hit[1]; }
    if (!out.five && !out.week) continue;
    // The plan's own limit wins over a model's side limit.
    if (!rl.limit_id || rl.limit_id === 'codex') return out;
    other ||= out;
  }
  return other;
}

const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
function tail(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, n = Math.min(size, bytes);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    return buf.toString('utf8');
  } catch { return ''; } finally { if (fd != null) fs.closeSync(fd); }
}

// The newest reading under <home>/sessions/YYYY/MM/DD/*.jsonl. Cheap: the last `days` day folders, the tail of
// the `files` most recently written files in them.
function readCodex(home, { days = 7, files = 3, bytes = 128 * 1024 } = {}) {
  if (!home) return null;
  const root = path.join(home, 'sessions');
  const desc = (dir) => list(dir).filter((n) => /^\d+$/.test(n)).sort().reverse();
  const found = [];
  let seen = 0;
  walk: for (const y of desc(root)) for (const m of desc(path.join(root, y))) for (const d of desc(path.join(root, y, m))) {
    const dir = path.join(root, y, m, d);
    for (const f of list(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      try { found.push({ file: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }); } catch {}
    }
    if (++seen >= days) break walk;
  }
  let best = null;
  for (const { file, mtime } of found.sort((a, b) => b.mtime - a.mtime).slice(0, files)) {
    const r = parseCodex(tail(file, bytes), mtime);
    if (r && (!best || r.at > best.at)) best = r;
  }
  return best;
}

// ---------- Claude ----------
// The reply of GET /api/oauth/usage: `five_hour` and `seven_day`, each null or {utilization, resets_at}.
function parseClaude(body, at) {
  if (!body || typeof body !== 'object') return null;
  const win = (w) => (w && num(w.utilization) ? { pct: clamp(w.utilization), resets: Date.parse(w.resets_at) || null } : null);
  const out = { at, five: win(body.five_hour), week: win(body.seven_day) };
  return out.five || out.week ? out : null;
}

// Null when there is nothing to show: no login on this machine (on macOS Claude Code keeps it in the Keychain),
// a token that expired (Claude Code renews it when it next runs; aimeros never does), or a refusal.
async function fetchClaude(home, { fetch = globalThis.fetch, now = Date.now, timeout = 10000 } = {}) {
  if (!home) return null;
  let token = null;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(home, '.credentials.json'), 'utf8')).claudeAiOauth;
    if (o && typeof o.accessToken === 'string' && o.accessToken && !(num(o.expiresAt) && o.expiresAt <= now())) token = o.accessToken;
  } catch {}
  if (!token) return null;
  try {
    const r = await fetch(CLAUDE_URL, {
      headers: { authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!r.ok) return null;
    return parseClaude(await r.json(), now());
  } catch { return null; }
}

// ---------- what is still true ----------
// A window whose reset time has passed says nothing any more: it is dropped, and an agent with none left is null.
function current(usage, now) {
  const out = {};
  for (const agent of Object.keys(AGENTS)) {
    const a = usage && usage[agent];
    const win = (w) => (w && num(w.pct) && !(w.resets && w.resets <= now) ? { pct: w.pct, resets: w.resets || null } : null);
    const five = a ? win(a.five) : null, week = a ? win(a.week) : null;
    out[agent] = five || week ? { at: a.at || now, five, week } : null;
  }
  return out;
}

// ---------- the push ----------
// Every window at `limit` percent or more that has not been told yet. `sent` remembers each one until its window
// resets ({"claude.five": untilMs}), so a window is told once however long it stays up there.
function crossed(usage, sent, { now, limit = LIMIT }) {
  for (const k of Object.keys(sent)) if (!(sent[k] > now)) delete sent[k];
  const out = [];
  for (const agent of Object.keys(AGENTS)) for (const window of Object.keys(WINDOWS)) {
    const w = usage && usage[agent] && usage[agent][window];
    const key = `${agent}.${window}`;
    if (!w || !(w.pct >= limit) || sent[key]) continue;
    sent[key] = w.resets && w.resets > now ? w.resets : now + WINDOWS[window].ms;
    out.push({ agent, window, pct: w.pct, resets: w.resets || null });
  }
  return out;
}

const span = (ms) => {
  const m = Math.max(1, Math.round(ms / 60e3)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
const pushText = (c, now) => `${AGENTS[c.agent]}: ${WINDOWS[c.window].label} limit at ${Math.floor(c.pct)}%`
  + (c.resets && c.resets > now ? `, resets in ${span(c.resets - now)}` : '');

// ---------- the service ----------
// create({codexHome, claudeHome, file, notify, enabled, changed, fetch, now, claudeEvery, claudeMin, codexMin})
//   file       where `sent` is kept, so a restart does not push the same window again
//   notify(text, crossing)   one push; enabled() false sends none and remembers none
//   changed(usage)           the figures changed
// poll({fresh}) reads Codex (at most every codexMin ms) and asks Claude (every claudeEvery ms; `fresh`, the menu
// opening, brings that down to claudeMin). A failed ask keeps the last reading: the menu shows its age.
function create({ codexHome, claudeHome, file, notify = () => {}, enabled = () => true, changed = () => {},
  fetch = globalThis.fetch, now = Date.now, claudeEvery = 5 * 60e3, claudeMin = 60e3, codexMin = 5000 } = {}) {
  let raw = { claude: null, codex: null };
  let sent = {};
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')).sent; if (s && typeof s === 'object') sent = s; } catch {}
  let claudeAt = -Infinity, codexAt = -Infinity, asking = null;

  const get = () => current(raw, now());
  let last = JSON.stringify(get());
  function settle() {
    const usage = get();
    if (enabled()) {
      const hits = crossed(usage, sent, { now: now() });
      if (hits.length && file) { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ sent })); } catch (e) { console.error('usage', e.message); } }
      for (const c of hits) Promise.resolve().then(() => notify(pushText(c, now()), c)).catch((e) => console.error('usage push', e.message));
    }
    const s = JSON.stringify(usage);
    if (s !== last) { last = s; changed(usage); }
    return usage;
  }
  async function poll({ fresh = false } = {}) {
    if (codexHome && now() - codexAt >= codexMin) { codexAt = now(); raw.codex = readCodex(codexHome) || raw.codex; }
    if (claudeHome && now() - claudeAt >= (fresh ? claudeMin : claudeEvery)) {
      claudeAt = now();
      asking ||= fetchClaude(claudeHome, { fetch, now }).then((r) => { raw.claude = r || raw.claude; }).finally(() => { asking = null; });
    }
    if (asking) await asking;
    return settle();
  }
  // Tests: the figures, as if read.
  function set(usage) { raw = { claude: (usage && usage.claude) || null, codex: (usage && usage.codex) || null }; return settle(); }

  return { get, poll, set, _sent: sent };
}

// Where each agent keeps its own files: an override for aimeros, else the agent's own variable, else its default.
const homes = (env = process.env, home = os.homedir()) => ({
  codexHome: env.AIMEROS_CODEX_HOME || env.CODEX_HOME || path.join(home, '.codex'),
  claudeHome: env.AIMEROS_CLAUDE_HOME || env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
});

module.exports = { parseCodex, readCodex, parseClaude, fetchClaude, current, crossed, pushText, create, homes, LIMIT, CLAUDE_URL };
