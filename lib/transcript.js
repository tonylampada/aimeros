// Terminal → harness transcript mapping, and transcript → chat items.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const HOME = os.homedir();
const CLAUDE_PROJECTS = path.join(HOME, '.claude/projects');
const CLAUDE_SESSIONS = path.join(HOME, '.claude/sessions');
const CODEX_HOME = path.join(HOME, '.codex');
const CODEX_SESSIONS = path.join(CODEX_HOME, 'sessions');
const AGY_HOME = process.env.AIMEROS_AGY_HOME || path.join(HOME, '.gemini/antigravity-cli');

function agentKind(t) {
  const app = t.status && t.status.app;
  if (app === 'claude-code' || app === 'claude') return 'claude-code';
  if (app === 'codex') return 'codex';
  if (app === 'antigravity') return 'antigravity';
  const fg = t.foreground || {};
  const words = [fg.name, ...(fg.argv || [])].join(' ');
  if (/(^|[\s/])claude(\s|$)/.test(words)) return 'claude-code';
  if (/(^|[\s/])codex(\s|$)/.test(words)) return 'codex';
  // Antigravity CLI: its program is `agy`, and hc names it so until its first status report.
  if (/(^|[\s/])agy(\s|$)/.test(words)) return 'antigravity';
  return app || (fg.name || 'shell');
}

// A terminal's window title, as a conversation's name. Antigravity CLI sets "Antigravity CLI · <conversation>",
// with "⚑ 1 needs you · " before it while it waits: only the conversation's name is a title, and its status
// carries the same name on every state. '' when the title says nothing.
const AGY_TITLE = /^(?:⚑\s*\d+\s+needs?\s+you\s*·\s*)?Antigravity CLI(?:\s*·\s*|$)/;
function windowTitle(t) {
  if (agentKind(t) !== 'antigravity') return t.title || '';
  return ((t.status && t.status.title) || String(t.title || '').replace(AGY_TITLE, '')).trim();
}

// root and every process below it. Linux reads /proc, which costs no process; elsewhere (macOS) `ps` stands in.
// If neither can be read, root stands alone.
function descendants(root) {
  const kids = new Map();
  const add = (pid, ppid) => {
    if (!kids.has(ppid)) kids.set(ppid, []);
    kids.get(ppid).push(pid);
  };
  try {
    if (fs.existsSync('/proc/self/stat')) {
      for (const d of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(d)) continue;
        try {
          const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
          add(+d, +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        } catch {}
      }
    } else {
      const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', maxBuffer: 16 << 20 });
      for (const line of table.split('\n')) {
        const [pid, ppid] = line.trim().split(/\s+/).map(Number);
        if (pid && !Number.isNaN(ppid)) add(pid, ppid);
      }
    }
  } catch {}
  const out = [];
  const q = [root];
  while (q.length) {
    const p = q.shift();
    out.push(p);
    q.push(...(kids.get(p) || []));
  }
  return out;
}

// The files the processes hold open, or null when that cannot be told (so the caller may guess).
// Linux reads /proc; elsewhere (macOS) one `lsof` answers for the whole tree.
function openFiles(pids) {
  if (!pids.length) return null;
  if (fs.existsSync('/proc/self/fd')) {
    let seen = false;
    const out = [];
    for (const pid of pids) {
      try {
        for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
          try { out.push(fs.readlinkSync(`/proc/${pid}/fd/${fd}`)); } catch {}
        }
        seen = true;
      } catch {}
    }
    return seen ? out : null;
  }
  let text = '';
  try {
    text = execFileSync('lsof', ['-nP', '-Fn', '-p', pids.join(',')], {
      encoding: 'utf8', maxBuffer: 16 << 20, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, PATH: `${process.env.PATH || ''}:/usr/sbin:/usr/bin` },
    });
  } catch (e) {
    // lsof exits 1 when one of the pids is gone and still lists the rest.
    text = typeof e.stdout === 'string' ? e.stdout : '';
  }
  // Every process it could read has a `p<pid>` line: none means lsof is missing or saw nothing.
  if (!/^p\d/m.test(text)) return null;
  return text.split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1));
}

// The shared codex app-server daemons, which newer codex TUIs run their conversations in. Linux reads /proc
// (pgrep takes tens of ms on a busy machine, and this is asked on every poll of a chat); elsewhere pgrep.
function codexDaemonPids() {
  try {
    if (fs.existsSync('/proc/self/cmdline')) {
      const out = [];
      for (const d of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(d)) continue;
        try { if (/codex[^ ]* app-server/.test(fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').replace(/\0/g, ' '))) out.push(+d); } catch {}
      }
      return out;
    }
    return execFileSync('pgrep', ['-f', 'codex[^ ]* app-server'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').map(Number).filter(Boolean);
  } catch { return []; }
}

function newest(files) {
  let best = null;
  for (const f of files) {
    try {
      const m = fs.statSync(f).mtimeMs;
      if (!best || m > best.m) best = { f, m };
    } catch {}
  }
  return best && best.f;
}

function findClaudeSessionFile(sessionId) {
  try {
    for (const d of fs.readdirSync(CLAUDE_PROJECTS)) {
      const f = path.join(CLAUDE_PROJECTS, d, sessionId + '.jsonl');
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return null;
}

// The session_meta line that opens a codex rollout. It embeds base_instructions, so it can be long: it is read
// once per file (the line never changes).
const codexMetaCache = new Map();
function codexSessionMeta(f) {
  if (codexMetaCache.has(f)) return codexMetaCache.get(f);
  const m = readCodexSessionMeta(f);
  if (m) { if (codexMetaCache.size > 500) codexMetaCache.clear(); codexMetaCache.set(f, m); }
  return m;
}
function readCodexSessionMeta(f) {
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const parts = [];
    const buf = Buffer.alloc(65536);
    for (let pos = 0, n; pos < 4 << 20 && (n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0; pos += n) {
      const nl = buf.indexOf(10);
      if (nl >= 0 && nl < n) { parts.push(Buffer.from(buf.slice(0, nl))); break; }
      parts.push(Buffer.from(buf.slice(0, n)));
    }
    const o = JSON.parse(Buffer.concat(parts).toString('utf8'));
    return o.type === 'session_meta' ? o.payload : null;
  } catch { return null; } finally { if (fd != null) fs.closeSync(fd); }
}
// A sub-agent / auto-review rollout, not the conversation the user is having.
function isCodexSubSession(m) {
  const src = m.source;
  return !!(m.parent_thread_id || (src && typeof src === 'object' && (src.subagent || src.SubAgent))
    || (m.thread_source && m.thread_source !== 'user') || /auto-review|guardian/i.test(`${m.originator || ''} ${m.model || ''}`));
}
// Main-thread rollout among candidates: sub-sessions out, cwd match preferred, then most recently written.
function pickCodexRollout(files, cwd, requireCwd = false) {
  const mains = files.map((f) => ({ f, m: codexSessionMeta(f) })).filter((x) => x.m && !isCodexSubSession(x.m));
  const here = mains.filter((x) => x.m.cwd === cwd);
  return newest((here.length || requireCwd ? here : mains).map((x) => x.f));
}

// Returns {kind, path, how, exact} or {kind, path:null, how}.
function resolve(t) {
  const kind = agentKind(t);
  const cwd = (t.foreground && t.foreground.cwd) || t.cwd;
  const pids = t.pid ? descendants(t.pid) : [];
  if (kind === 'claude-code') {
    // Claude Code keeps ~/.claude/sessions/<pid>.json with the live sessionId.
    for (const p of pids) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(CLAUDE_SESSIONS, p + '.json'), 'utf8'));
        if (!s.sessionId) continue;
        const f = findClaudeSessionFile(s.sessionId);
        return { kind, path: f, how: f ? `pid ${p} → ~/.claude/sessions/${p}.json → session ${s.sessionId}` : `session ${s.sessionId}: no transcript yet`, exact: true };
      } catch {}
    }
    const held = (openFiles(pids) || []).find((x) => x.startsWith(CLAUDE_PROJECTS) && x.endsWith('.jsonl'));
    if (held) return { kind, path: held, how: `open in pid tree ${t.pid}`, exact: true };
    const dir = path.join(CLAUDE_PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    let files = [];
    try { files = fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).map((x) => path.join(dir, x)); } catch {}
    const f = newest(files);
    return { kind, path: f, how: f ? `guess: newest transcript for cwd ${cwd}` : `no transcript for cwd ${cwd}`, exact: false };
  }
  if (kind === 'codex') {
    // codex holds several rollouts open at once (its auto-review "guardian" runs as a sub-session
    // with its own rollout), and fd order says nothing about which is the main thread.
    const files = openFiles(pids);
    const open = new Set((files || []).filter((x) => /\/rollout-[^/]*\.jsonl$/.test(x)));
    const f = pickCodexRollout([...open], cwd);
    if (f) return { kind, path: f, how: `main rollout among ${open.size} open (pid tree ${t.pid})`, exact: true };
    // Newer codex TUIs hand the conversation to a shared `codex app-server` daemon, which holds the rollouts of
    // every session, so the files say nothing about which TUI is in which thread: codexDaemonThread() asks the
    // terminal's title and the TUI's own log.
    if (files) {
      const daemon = codexDaemonPids();
      if (daemon.length) {
        let d = null;
        try { d = codexDaemonThread(t, pids, files, cwd, daemon); } catch {}
        if (d) return { kind, ...d };
      }
    }
    // Its processes were read and hold no rollout: a codex that has not had its first message yet. It has no
    // transcript, and the newest rollout of its folder belongs to another conversation.
    if (files) return { kind, path: null, how: `no rollout open yet (pid tree ${t.pid})`, exact: true };
    // The processes cannot be read (no pid, or gone): newest main rollout of the last few days whose
    // session_meta cwd matches.
    const cands = [];
    for (let i = 0; i < 4; i++) {
      const d = new Date(Date.now() - i * 864e5);
      const dir = path.join(CODEX_SESSIONS, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
      try {
        for (const x of fs.readdirSync(dir)) if (x.startsWith('rollout-')) cands.push(path.join(dir, x));
      } catch {}
    }
    const g = pickCodexRollout(cands, cwd, true);
    return { kind, path: g, how: g ? `guess: newest codex rollout for cwd ${cwd}` : `no rollout for cwd ${cwd}`, exact: false };
  }
  if (kind === 'antigravity') return resolveAgy(t, pids, cwd);
  return { kind, path: null, how: 'not an agent terminal' };
}

// ---------- Codex threads the shared app-server daemon runs ----------
// Which thread a TUI is in is not written anywhere a reader can get at for good (the daemon's log names the
// connection of a thread/start, but keeps a few minutes). Two things the TUI itself gives say it:
//  - the terminal's title, "<thread name> | <project>" by default, which follows /new, /resume and /fork at once;
//  - the reply text it streams, which codex logs under the TUI's own pid: ~/.codex/log/tui/<uuid>.log, held open
//    (0.180), or rows of logs_*.sqlite with process_uuid "pid:<pid>:…" (0.179). The thread whose rollout has that
//    text at that time is the one the TUI was in when it streamed.
// Thread names and creation times come from state_*.sqlite. All of it is undocumented and read-only here:
// whatever is missing gives less evidence, never a throw.
let sqlite; // node:sqlite, or false when this node has none
function codexDb(prefix) {
  if (sqlite === undefined) { try { sqlite = require('node:sqlite'); } catch { sqlite = false; } }
  if (!sqlite) return null;
  try {
    const n = (x) => +x.slice(prefix.length, -'.sqlite'.length);
    const name = fs.readdirSync(CODEX_HOME).filter((x) => x.startsWith(prefix) && /^\d+\.sqlite$/.test(x.slice(prefix.length))).sort((a, b) => n(b) - n(a))[0];
    return name ? new sqlite.DatabaseSync(path.join(CODEX_HOME, name), { readOnly: true, timeout: 150 }) : null;
  } catch { return null; }
}
function codexQuery(prefix, sql, ...args) {
  const db = codexDb(prefix);
  if (!db) return null;
  try { return db.prepare(sql).all(...args); } catch { return null; } finally { try { db.close(); } catch {} }
}

// The main threads of a folder: the ones whose rollout the daemon holds, and the folder's in the state database
// (which has their names). {id, path, name, created (ms), held}; `named` is false when the database gave nothing.
function codexThreads(cwd, held) {
  const by = new Map();
  for (const f of held) {
    const m = codexSessionMeta(f);
    if (m && m.cwd === cwd) by.set(m.id || f, { id: m.id || f, path: f, name: '', created: Date.parse(m.timestamp) || 0, held: true, sub: isCodexSubSession(m) });
  }
  const rows = codexQuery('state_', 'SELECT * FROM threads WHERE cwd = ? ORDER BY created_at DESC LIMIT 200', cwd);
  for (const r of rows || []) {
    let source = r.source;
    try { source = JSON.parse(r.source); } catch {}
    let c = by.get(r.id);
    if (!c) {
      if (r.archived || !r.rollout_path) continue;
      by.set(r.id, c = { id: r.id, path: r.rollout_path, created: 0, held: false, sub: false });
    }
    c.name = String(r.name || '').trim();
    // Whole seconds, when that is all there is: the latest it can have been.
    c.created = Number(r.created_at_ms) || (Number(r.created_at) ? Number(r.created_at) * 1000 + 999 : c.created);
    c.sub = c.sub || isCodexSubSession({ source, thread_source: r.thread_source });
  }
  return { threads: [...by.values()].filter((c) => !c.sub), named: !!rows };
}

// When a process started, in ms, or null. /proc counts from boot in 1/100 s, and /proc/uptime says when that was
// to the same 10 ms (btime is whole seconds).
function procStartMs(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const ticks = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    const up = parseFloat(fs.readFileSync('/proc/uptime', 'utf8'));
    if (ticks && up) return Math.round(Date.now() - up * 1000 + ticks * 10);
  } catch {}
  try {
    const at = Date.parse(execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (at) return at;
  } catch {}
  return null;
}
const procArgv = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { return null; } };
const isCodexTui = (argv) => !!argv && path.basename(argv[0] || '') === 'codex' && !argv.includes('app-server');
// The other codex TUIs in a folder, [{pid, start}]. Told from /proc alone; where there is none, none are seen.
function codexPeers(cwd, skip) {
  const out = [];
  try {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d) || skip.has(+d) || !isCodexTui(procArgv(d))) continue;
      try { if (fs.readlinkSync(`/proc/${d}/cwd`) === cwd) out.push({ pid: +d, start: procStartMs(+d) || 0 }); } catch {}
    }
  } catch {}
  return out;
}

// codex logs a streamed delta as `push_delta: "<text>"`, the text written as Rust's {:?} writes a string.
const CODEX_DELTA = /push_delta: "(.*)"\s*$/s;
const unrust = (s) => s.replace(/\\(?:u\{([0-9a-fA-F]{1,6})\}|(.))/gs, (m, hex, c) => {
  if (hex) { try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; } }
  return { n: '\n', r: '\r', t: '\t', 0: '\0' }[c] ?? c;
});
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// What a TUI streamed last, newest first: [{text, end (ms)}], one per run of deltas. `files` are its open files.
function codexStream(pids, files, since) {
  let recs = [];
  const log = (files || []).find((x) => /\/log\/tui\/[^/]+\.log$/.test(x));
  if (log) {
    try {
      const size = fs.statSync(log).size, start = Math.max(0, size - (128 << 10));
      const fd = fs.openSync(log, 'r');
      let text = '';
      try { const buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
      for (const line of text.split('\n').slice(start ? 1 : 0)) {
        const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\s+\S+\s+(.*)$/s.exec(line);
        if (m) recs.push({ ms: Date.parse(m[1]), body: m[2] });
      }
    } catch {}
  } else {
    for (const pid of pids) {
      const rows = codexQuery('logs_', `SELECT ts, ts_nanos, feedback_log_body FROM logs
        WHERE process_uuid >= ? AND process_uuid < ? AND thread_id IS NULL AND ts >= ? AND target LIKE 'codex_tui::%'
        ORDER BY ts DESC, ts_nanos DESC, id DESC LIMIT 600`, `pid:${pid}:`, `pid:${pid};`, Math.floor((since || 0) / 1000) - 1);
      for (const r of rows || []) recs.push({ ms: Number(r.ts) * 1000 + Math.floor(Number(r.ts_nanos) / 1e6), body: String(r.feedback_log_body || '') });
      if (recs.length) break;
    }
    recs.reverse();
  }
  const segs = [];
  let cur = null;
  for (const r of recs) {
    const m = CODEX_DELTA.exec(r.body);
    if (!m || (cur && r.ms - cur.end > 3000)) cur = null;
    if (!m) continue;
    if (!cur) segs.push(cur = { text: '', end: r.ms });
    cur.text += unrust(m[1]);
    cur.end = r.ms;
  }
  return segs.reverse().slice(0, 8);
}
// The replies at the end of a rollout, [{ms, text}]. Kept until the file changes: this is asked on every poll.
const codexReplyCache = new Map();
function codexReplies(f) {
  const st = fs.statSync(f);
  const had = codexReplyCache.get(f);
  if (had && had.size === st.size && had.mtime === st.mtimeMs) return had.msgs;
  const start = Math.max(0, st.size - (1 << 20));
  const fd = fs.openSync(f, 'r');
  let text = '';
  try { const buf = Buffer.alloc(st.size - start); fs.readSync(fd, buf, 0, buf.length, start); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
  const msgs = [];
  for (const line of text.split('\n').slice(start ? 1 : 0)) {
    if (!/"role"\s*:\s*"assistant"/.test(line)) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'response_item' && o.payload && o.payload.role === 'assistant') msgs.push({ ms: Date.parse(o.timestamp), text: squash(textOf(o.payload.content)) });
    } catch {}
  }
  if (codexReplyCache.size > 200) codexReplyCache.clear();
  codexReplyCache.set(f, { size: st.size, mtime: st.mtimeMs, msgs });
  return msgs;
}
// The thread a TUI streamed its last reply from: the one whose rollout has that text, written at that time.
// A run that is in no rollout yet (still streaming), or in two, says nothing: the run before it is asked.
function codexStreamThread(segs, threads) {
  for (const s of segs) {
    const needle = squash(s.text).slice(-160);
    if (!needle) continue;
    const hits = threads.filter((c) => {
      try { return fs.statSync(c.path).mtimeMs >= s.end - 5000 && codexReplies(c.path).some((m) => Math.abs(m.ms - s.end) <= 20000 && m.text.includes(needle)); } catch { return false; }
    });
    if (hits.length === 1) return { thread: hits[0], at: s.end };
  }
  return null;
}

// The threads the title names: a whole part of it, as in "⠧ Fix the login | repo" or "[ ! ] Action Required |
// Fix the login | repo", never a piece of a longer name. codex cuts a long name short and ends it with "...":
// then the threads whose name starts so. The longest match wins; several threads can share it.
function codexTitleThreads(title, threads) {
  const cut = title.split(' | ').map((p) => /^(.{12,}?)\s*(?:\.\.\.|…)$/.exec(p.replace(/^[^\p{L}\p{N}]+/u, '').trim())).filter(Boolean).map((m) => m[1]);
  let best = [], len = 0;
  for (const c of threads) {
    if (!c.name) continue;
    let n = 0;
    for (let i = title.indexOf(c.name); i >= 0 && !n; i = title.indexOf(c.name, i + 1)) {
      const before = title.slice(0, i), after = title.slice(i + c.name.length);
      if ((/^[^\p{L}\p{N}]*$/u.test(before) || /\|\s*$/.test(before)) && /^\s*(\||$)/.test(after)) n = c.name.length;
    }
    for (const stem of cut) if (c.name.length > stem.length && c.name.startsWith(stem)) n = Math.max(n, stem.length);
    if (!n || n < len) continue;
    if (n > len) { best = []; len = n; }
    best.push(c);
  }
  return best;
}
// Whether codex writes its own titles: a `terminal_title` in config.toml, or on the command line, changes them.
function codexDefaultTitle(argv) {
  if ((argv || []).some((a) => /terminal_title/.test(a))) return false;
  try { return !/^\s*terminal_title\s*=/m.test(fs.readFileSync(path.join(CODEX_HOME, 'config.toml'), 'utf8')); } catch { return true; }
}

// {path, how, exact} for a TUI whose conversation the daemon runs, or null when the daemon has nothing of this
// folder's.
function codexDaemonThread(t, pids, files, cwd, daemon) {
  const held = [...new Set((openFiles(daemon) || []).filter((x) => /\/rollout-[^/]*\.jsonl$/.test(x)))];
  const { threads, named } = codexThreads(cwd, held);
  if (!threads.length) return null;
  const tuis = pids.filter((p) => isCodexTui(procArgv(p)));
  const pid = tuis[0] || (t.foreground && t.foreground.pid) || t.pid;
  const start = procStartMs(pid) || t.created_ms || 0;
  const SLACK = 20; // ms: a start is known to 10 ms
  const at = (c, how, exact) => (fs.existsSync(c.path) ? { path: c.path, how, exact } : null);
  const title = String(t.title || '');
  const inTitle = codexTitleThreads(title, threads);
  const last = codexStreamThread(codexStream(tuis.length ? tuis : pids, files, start), threads);
  const streamed = last && last.thread;
  const where = `in the codex app-server (pids ${daemon.join(',')})`;

  if (inTitle.length === 1) {
    const c = inTitle[0];
    return at(c, `thread ${c.id}: ${c === streamed ? `named in the terminal's title, and pid ${pid} streamed its last reply` : `the one in ${cwd} with the name in the terminal's title`}, ${where}`, true);
  }
  // Default titles show the thread's name once it has one, and until then the project's name alone or the first
  // message. So a title that names no thread of this folder is a thread with no name yet: a new one, at the start
  // or after /new, and what was streamed before is another thread's.
  const unnamed = named && !inTitle.length && codexDefaultTitle(t.foreground && t.foreground.argv);
  if (streamed && !inTitle.length && !(unnamed && streamed.name)) return at(streamed, `thread ${streamed.id}: pid ${pid} streamed its last reply, ${where}`, true);

  // What is left is told by time, and by what the folder's other TUIs are in: a thread another TUI streamed its
  // last reply from is that one's, and so is the first thread made after a later TUI started, while that TUI
  // has streamed nothing.
  const peers = codexPeers(cwd, new Set([...pids, ...daemon]));
  for (const p of peers) p.thread = (codexStreamThread(codexStream([p.pid], openFiles([p.pid]), p.start), threads) || {}).thread;
  const claimed = new Set(peers.map((p) => p.thread && p.thread.id));
  const later = peers.filter((p) => p.start > start).sort((a, b) => a.start - b.start);
  const first = (p) => threads.filter((x) => !claimed.has(x.id) && x.created >= p.start - SLACK).sort((a, b) => a.created - b.created)[0];
  const theirs = new Set(later.filter((p) => !p.thread).map((p) => (first(p) || {}).id));
  const newest = (list) => list.reduce((a, b) => (a && a.created >= b.created ? a : b), null);
  const none = { path: null, how: `no thread of its own yet ${where} (pid tree ${t.pid})`, exact: false };

  if (inTitle.length) {
    // Several threads of the folder have the title's name: forks keep it. The one this TUI streamed from, unless
    // one was made since (its fork: /fork moves the TUI into it, with the same history).
    const free = inTitle.filter((c) => !claimed.has(c.id) && !theirs.has(c.id));
    if (streamed && free.includes(streamed)) {
      const fork = newest(free.filter((c) => c.created > last.at));
      if (!fork) return at(streamed, `thread ${streamed.id}: named in the terminal's title, and pid ${pid} streamed its last reply, ${where}`, true);
      return at(fork, `guess: thread ${fork.id}, made with the title's name after pid ${pid} streamed its last reply (a fork), ${where}`, false) || none;
    }
    const c = newest(free.filter((x) => x.created >= start - SLACK)) || newest(free);
    return (c && at(c, `guess: thread ${c.id}, one of ${inTitle.length} in ${cwd} with the name in the terminal's title, ${where}`, false)) || none;
  }
  // No name to go by: a thread made after this TUI started (with no name, when titles would show one). One made
  // before the next TUI started first.
  const pool = threads.filter((c) => (!unnamed || !c.name) && c.created >= start - SLACK && !claimed.has(c.id));
  const c = newest(later.length ? pool.filter((x) => x.created < later[0].start) : pool) || newest(pool.filter((x) => !theirs.has(x.id)));
  return (c && at(c, `guess: thread ${c.id}, made after this codex started and no other codex's in ${cwd}, ${where}`, false)) || none;
}

// Antigravity CLI keeps a conversation's steps in <home>/brain/<id>/.system_generated/logs/transcript_full.jsonl,
// and holds <home>/presence/<id>.lock open for the conversation it is in (a new one after /clear). None of this is
// documented: whatever is missing or moved gives no transcript, never a throw.
const AGY_LOCK = /^(.*)\/presence\/([0-9a-f]{8}-[0-9a-f-]{27})\.lock$/i;
const agyLog = (home, id) => path.join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
function resolveAgy(t, pids, cwd) {
  const kind = 'antigravity';
  try {
    const at = (home, id, how, exact) => {
      const f = agyLog(home, id);
      return fs.existsSync(f) ? { kind, path: f, how, exact } : { kind, path: null, how: `conversation ${id}: no transcript yet`, exact };
    };
    const files = openFiles(pids);
    const locks = (files || []).map((x) => AGY_LOCK.exec(x)).filter((m) => m && /antigravity/.test(m[1]));
    if (locks.length) {
      // One lock is the rule. Were there several, the conversation written last is the one on screen.
      const logs = locks.map((m) => agyLog(m[1], m[2]));
      const m = locks[Math.max(0, logs.indexOf(newest(logs)))];
      return at(m[1], m[2], `conversation ${m[2]}: its presence lock is open in pid tree ${t.pid}`, true);
    }
    // Its processes were read and hold no lock: an agy that has not had its first message, or one still asking to
    // trust the folder. The folder's last conversation in the history is another one.
    if (files) return { kind, path: null, how: `no conversation lock open yet (pid tree ${t.pid})`, exact: true };
    // The processes cannot be read: the last conversation the prompt history names for this folder. A guess.
    const id = agyHistoryConversation(path.join(AGY_HOME, 'history.jsonl'), cwd);
    if (id) return at(AGY_HOME, id, `guess: last conversation in history.jsonl for cwd ${cwd}`, false);
    return { kind, path: null, how: `no conversation in history.jsonl for cwd ${cwd}`, exact: false };
  } catch (e) {
    return { kind, path: null, how: `could not read Antigravity's files: ${e.message}`, exact: false };
  }
}
// history.jsonl: one line per prompt, {display, timestamp, workspace, conversationId}. The newest for a folder.
function agyHistoryConversation(file, cwd) {
  let text = '';
  try {
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - (512 << 10));
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
  } catch { return null; }
  const norm = (p) => String(p || '').replace(/\/+$/, '');
  let best = null;
  for (const line of text.split('\n')) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o.conversationId !== 'string' || !/^[\w-]{8,64}$/.test(o.conversationId) || norm(o.workspace) !== norm(cwd)) continue;
    if (!best || (+o.timestamp || 0) >= best.ts) best = { id: o.conversationId, ts: +o.timestamp || 0 };
  }
  return best && best.id;
}

const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + `… (${s.length - n} more chars)` : s);
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? x : x.text || '')).join('\n') : '');

function toolSummary(name, input) {
  if (input == null) return '';
  if (typeof input === 'string') return input.split('\n')[0];
  const v = input.command || input.cmd || input.description || input.file_path || input.path || input.pattern || input.url || input.query || input.prompt;
  return typeof v === 'string' ? v.split('\n')[0] : JSON.stringify(input).slice(0, 200);
}

// Attachments aimeros sent are `hc put` paths in the message text: lift them out of the text.
const PUT_PATH = /(?:^|\s)(\/\S*\/herdr-core\/[^/\s]+\/files\/\S+)/g;
// A reference to something on the right half, as the chat's target picker sends it (public/next/pick-in.js):
// <pane-ref pane="README.md" src="/path/README.md" at="Run it" kind="code block" line="40">curl …</pane-ref>
// A thing in a plugin's view carries what the view said of it: label="PR #7 · src/a.js · line 12 (+)" url="https://…".
const PANE_REF = /<pane-ref\b([^>]*)>([^<]*)<\/pane-ref>\n?/g;
const unent = (s) => s.replace(/&(lt|gt|quot|amp);/g, (m, e) => ({ lt: '<', gt: '>', quot: '"', amp: '&' }[e]));
// Claude Code wraps a long paste in <pasted_content id="…">…</pasted_content id="…">. The text is what was
// sent: drop the wrapper, or the chat shows the tags and the sent bubble never finds its transcript copy.
const PASTE_TAG = /<pasted_content id="[^"]*">\n?|\n?<\/pasted_content id="[^"]*">/g;
function liftFiles(text) {
  const files = [], refs = [];
  let rest = String(text || '').replace(PASTE_TAG, '').replace(PANE_REF, (m, attrs, body) => {
    const r = {};
    for (const [, k, v] of attrs.matchAll(/(\w+)="([^"]*)"/g)) if (['pane', 'src', 'at', 'kind', 'label', 'line', 'page', 'id', 'url'].includes(k)) r[k] = unent(v);
    if (body.trim()) r.text = unent(body);
    refs.push(r);
    return '';
  });
  rest = rest.replace(PUT_PATH, (m, p) => { files.push(p); return m.slice(0, m.length - p.length); }).trim();
  return { text: rest, files, refs };
}

// `hc` wraps notes from other terminals as <hc from="t4b">…</hc>: return the sender and the text.
function unwrapHc(text) {
  const m = /^\s*<hc from="([^"]*)">([\s\S]*?)<\/hc>\s*$/.exec(text || '');
  return m ? { from: m[1], text: m[2].trim() } : { from: null, text };
}

// Context window by model. Claude Code doesn't log it: current Claude models (5.x, not Haiku) run 1M,
// older ones 200k unless launched with the "[1m]" variant.
function contextWindow(model, hint) {
  if (/\[1m\]/i.test(hint || '') || /\[1m\]/i.test(model || '')) return 1e6;
  const m = /^claude-(opus|sonnet|fable|haiku)-(\d+)/.exec(model || hint || '');
  if (m && m[1] !== 'haiku' && +m[2] >= 5) return 1e6;
  return 200000;
}
// Tokens in context after a turn: everything the model read plus what it wrote.
function contextTokens(u) {
  if (!u) return 0;
  return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
}
const contextPct = (tokens, window) => (window ? Math.min(100, Math.round((tokens / window) * 1000) / 10) : null);

// "claude-opus-5-5" → "Opus 5.5"; anything else passes through.
function prettyModel(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id || '');
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
  // Antigravity's Gemini ids: "gemini-4-hydrogen" → "Gemini Hydrogen", as agy's own list names it.
  const g = /^gemini(?:-\d+)*-([a-z]+)$/.exec(id || '');
  return g ? `Gemini ${g[1][0].toUpperCase()}${g[1].slice(1)}` : id || null;
}
// Antigravity folds the effort into the model id ("gemini-4-hydrogen-low") and into its label
// ("Gemini Hydrogen (Low)"): {model, effort} of either, the effort lower-cased, null when there is none.
const AGY_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
function agyModel(s) {
  const text = String(s || '').trim();
  const label = /^(.*\S)\s*\((\w+)\)$/.exec(text);
  if (label && AGY_EFFORTS.includes(label[2].toLowerCase())) return { model: label[1], effort: label[2].toLowerCase() };
  const id = /^(.+)-([a-z]+)$/.exec(text);
  if (id && AGY_EFFORTS.includes(id[2])) return { model: id[1], effort: id[2] };
  return { model: text || null, effort: null };
}
// The model and effort an Antigravity terminal is on: what a switch from here set (meta.switched, until the next
// reply confirms it), else the last reply's, else what agy was started with, else its saved default (a label).
function agyCurrent(meta, argv = [], settings = {}) {
  if (meta.switched) return { model: meta.switched.model || meta.model, effort: meta.switched.effort || meta.effort };
  const said = agyModel(argOf(argv, '--model') || (settings && typeof settings.model === 'string' ? settings.model : ''));
  return { model: meta.model || said.model, effort: meta.effort || (meta.model ? null : argOf(argv, '--effort') || said.effort) };
}
// Antigravity's context windows, which its transcript does not carry: measured on agy 1.6.3. Unknown: no ring.
const AGY_WINDOWS = { 'gemini-4-hydrogen': 512000, 'gemini-helium': 1048576 };
let agySettingsCache = { at: 0, v: {} };
function agySettings() {
  if (Date.now() - agySettingsCache.at > 30000) {
    let v = {};
    try { v = JSON.parse(fs.readFileSync(path.join(AGY_HOME, 'settings.json'), 'utf8')) || {}; } catch {}
    agySettingsCache = { at: Date.now(), v: v && typeof v === 'object' ? v : {} };
  }
  return agySettingsCache.v;
}
function argOf(argv, flag) {
  const i = argv.indexOf(flag);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(flag + '='));
  return eq ? eq.slice(flag.length + 1) : null;
}
let settingsCache = { at: 0, v: {} };
function claudeSettings() {
  if (Date.now() - settingsCache.at > 30000) {
    try { settingsCache = { at: Date.now(), v: JSON.parse(fs.readFileSync(path.join(HOME, '.claude/settings.json'), 'utf8')) }; } catch { settingsCache = { at: Date.now(), v: {} }; }
  }
  return settingsCache.v;
}
// What the composer shows: model chip and context ring, from the transcript plus the launch args.
function chatMeta(meta, kind, argv = [], settings = {}) {
  if (kind === 'antigravity') {
    const { model, effort } = agyCurrent(meta, argv, settings);
    const window = AGY_WINDOWS[model] || null;
    return {
      model: prettyModel(model), kind, effort: effort ? effort[0].toUpperCase() + effort.slice(1) : null,
      tokens: meta.tokens || 0, window, pct: meta.tokens && window ? contextPct(meta.tokens, window) : null, title: meta.title,
    };
  }
  const modelArg = argOf(argv, '--model') || (kind === 'claude-code' ? settings.model : null);
  const effort = meta.effort || argOf(argv, '--effort') || (kind === 'claude-code' ? settings.effortLevel : null);
  const window = meta.window || contextWindow(meta.model, modelArg);
  return {
    model: prettyModel(meta.model || modelArg), kind, effort: effort ? effort[0].toUpperCase() + effort.slice(1) : null,
    tokens: meta.tokens || 0, window, pct: !meta.tokens ? null : kind === 'codex' ? codexContextPct(meta.tokens, window) : contextPct(meta.tokens, window), title: meta.title,
  };
}

// codex sends its context (AGENTS.md, <environment_context>, <user_instructions>…) as user-role
// content. Keep only what the user typed; '' when the whole message was injected.
const CODEX_INJECTED = /^\s*(# AGENTS\.md instructions|<(environment_context|user_instructions|INSTRUCTIONS|permissions instructions|skills_instructions|turn_aborted|user_shell_command)\b)/;
function stripCodexInjected(content) {
  const parts = Array.isArray(content) ? content.map((x) => (typeof x === 'string' ? x : x.text || '')) : [String(content || '')];
  return parts.map((t) => t.replace(/<environment_context>[\s\S]*?<\/environment_context>/g, ''))
    .filter((t) => !CODEX_INJECTED.test(t)).join('\n').trim();
}
// codex runs shell commands through its JS `exec` tool: show the command, not the JS around it.
function codexExecCmd(src) {
  const m = /exec_command\(\s*\{\s*cmd\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/s.exec(src || '');
  if (!m) return null;
  try { return m[1] === '`' ? m[2] : JSON.parse('"' + m[2].replace(/\\'/g, "'").replace(/"/g, '\\"') + '"'); } catch { return m[2]; }
}
const codexViewImage = (src) => { const m = /view_image\(\s*\{\s*path\s*:\s*(['"`])([^'"`]+)\1/.exec(src || ''); return m && m[2]; };
function codexToolName(p, parsed) {
  if (p.name === 'exec' && typeof parsed === 'string' && codexViewImage(parsed)) return 'Read';
  if (p.name === 'exec' && typeof parsed === 'string' && codexExecCmd(parsed)) return 'Bash';
  if (p.name === 'shell' || p.name === 'exec_command' || p.type === 'local_shell_call') return 'Bash';
  if (p.name === 'apply_patch') return 'Edit';
  return p.name || p.type;
}
function codexToolSummary(p, parsed) {
  if (typeof parsed === 'string') return (codexExecCmd(parsed) || codexViewImage(parsed) || parsed).split('\n')[0];
  if (parsed && Array.isArray(parsed.command)) return parsed.command.slice(-1)[0].split('\n')[0];
  return toolSummary(p.name, parsed);
}
// codex's own footer math: a fixed ~12k baseline (system prompt, tools) is not counted as used.
const CODEX_BASELINE = 12000;
function codexContextPct(tokens, window) {
  if (!window || window <= CODEX_BASELINE) return null;
  const used = Math.max(0, tokens - CODEX_BASELINE) / (window - CODEX_BASELINE);
  return Math.min(100, Math.round(used * 1000) / 10);
}

// Antigravity wraps what the user typed in <USER_REQUEST> and adds blocks of its own after it (the time, a
// settings change). Keep only what was typed; '' when there is nothing of the user's.
const AGY_INJECTED = /<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|EPHEMERAL_MESSAGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>/g;
function stripAgyInjected(content) {
  const text = String(content || '');
  // Greedy: the text may itself hold the closing tag, and the real one is the last.
  const m = /<USER_REQUEST>\n?([\s\S]*)<\/USER_REQUEST>/.exec(text);
  return (m ? m[1] : text.replace(AGY_INJECTED, '')).trim();
}
// agy's tools by the names the chat already draws: a command as Bash, files as Read, Write and Edit.
const AGY_TOOLS = { run_command: 'Bash', read_file: 'Read', view_file: 'Read', write_file: 'Write', edit_file: 'Edit', search_web: 'WebSearch', ask_question: 'Question' };
const agyToolName = (name) => AGY_TOOLS[name] || name || 'tool';
function agyToolSummary(name, args) {
  const line = (v) => (typeof v === 'string' ? v.split('\n')[0] : '');
  if (name === 'run_command' && line(args.CommandLine)) return line(args.CommandLine);
  if (name === 'ask_question' && Array.isArray(args.questions)) return args.questions.map((q) => line(q && q.question)).filter(Boolean).join(' · ');
  const v = args.Path || args.AbsolutePath || args.TargetFile || args.File || args.Query || args.Url || args.toolSummary;
  if (line(v)) return line(v);
  const rest = { ...args };
  delete rest.toolSummary;
  return toolSummary(name, rest);
}
// A step's text without the two timing lines agy puts first; an error's own words when it failed.
function agyStepOutput(o) {
  const body = (typeof o.content === 'string' ? o.content : '').replace(/^(?:(?:Created At|Completed At|Duration): [^\n]*\n?)+/, '');
  const run = /^Command exited with code -?\d+\.\n+Command output:\n([\s\S]*)$/.exec(body);
  const text = (run ? run[1] : body).replace(/\r\n/g, '\n').replace(/\s+$/, '');
  if (o.status === 'ERROR' && typeof o.error === 'string' && o.error.trim()) return o.error.trim();
  if (run && Number.isInteger(o.exit_code) && o.exit_code !== 0) return `${text}${text ? '\n' : ''}(exit ${o.exit_code})`;
  return text;
}

// Incrementally parses a transcript file into chat items.
class Transcript {
  constructor(file, kind) {
    this.file = file;
    this.kind = kind;
    this.items = [];
    this.byTool = new Map();
    this.offset = 0;
    this.rev = 0;
    this.floor = 0;
    this.rest = '';
    this.meta = { model: null, effort: null, tokens: 0, window: null, title: null };
    const size = fs.statSync(file).size;
    const MAX = 12 * 1024 * 1024; // huge sessions: only the tail
    if (size > MAX) { this.offset = size - MAX; this.skipFirst = true; }
  }
  // Returns items added or changed since last call.
  poll() {
    let size;
    try { size = fs.statSync(this.file).size; } catch { return []; }
    // The file got shorter: read it again from its start. A copy of the items from before this (a page's kept
    // chat, lib/chat-open.js) may hold some the file no longer has, so revs up to here cannot be resumed from.
    if (size < this.offset) { this.offset = 0; this.rest = ''; this.items = []; this.byTool.clear(); this.waiting = []; this.floor = this.rev + 1; }
    if (size === this.offset) return [];
    const fd = fs.openSync(this.file, 'r');
    const buf = Buffer.alloc(size - this.offset);
    fs.readSync(fd, buf, 0, buf.length, this.offset);
    fs.closeSync(fd);
    this.offset = size;
    let chunk = this.rest + buf.toString('utf8');
    const lines = chunk.split('\n');
    this.rest = lines.pop();
    if (this.skipFirst) { lines.shift(); this.skipFirst = false; }
    const changed = new Map();
    this.touch = (it) => changed.set(it.id, it);
    const add = (it) => { this.items.push(it); changed.set(it.id, it); if (it.role === 'tool' && it.callId) this.byTool.set(it.callId, it); };
    const result = (callId, out, isError) => {
      const it = this.byTool.get(callId);
      if (!it) return;
      it.output = clip(out, 4000);
      it.error = !!isError;
      changed.set(it.id, it);
    };
    for (const line of lines) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (this.kind === 'antigravity') { try { this.agy(o, add); } catch {} } // an odd line is skipped, never thrown
      else if (this.kind === 'codex') this.codex(o, add, result);
      else this.claude(o, add, result);
    }
    if (this.items.length > 2000) this.items = this.items.slice(-1500);
    for (const it of changed.values()) it.rev = ++this.rev;
    return [...changed.values()];
  }
  claude(o, add, result) {
    if (o.isSidechain) return;
    const ts = o.timestamp;
    const id = o.uuid;
    if (o.type === 'ai-title' && o.aiTitle) { this.meta.title = o.aiTitle; return; }
    if (o.type === 'system') {
      if (o.subtype === 'compact_boundary') {
        const m = o.compactMetadata || {};
        this.lastCompact = { id, role: 'event', kind: 'compact', text: 'Conversation compacted', trigger: m.trigger, preTokens: m.preTokens, ts };
        return add(this.lastCompact);
      }
      if (o.subtype === 'informational' || o.subtype === 'away_summary') return add({ id, role: 'event', kind: o.subtype === 'away_summary' ? 'recap' : 'info', text: String(o.content || '').trim(), ts });
      return;
    }
    if (o.type === 'attachment') {
      // A message typed while the agent works is handed over mid-turn: Claude Code records it as a
      // queued_command attachment, never as a user line, so without this the chat never shows it.
      const a = o.attachment || {};
      if (a.type !== 'queued_command' || (a.commandMode && a.commandMode !== 'prompt')) return;
      const p = a.prompt;
      const blocks = Array.isArray(p) ? p : [];
      const images = blocks.filter((b) => b.type === 'image').length;
      const u = unwrapHc(typeof p === 'string' ? p : textOf(blocks.filter((b) => b.type === 'text')));
      const f = liftFiles(u.text.replace(/\[Image #\d+\]\s*/g, ''));
      if (!f.text && !f.files.length && !f.refs.length && !images) return;
      const it = { id, role: 'user', text: f.text, files: f.files.length ? f.files : undefined, refs: f.refs.length ? f.refs : undefined, from: u.from, ts: a.timestamp || ts };
      if (images) it.images = images;
      return add(this.lastUser = it);
    }
    if (o.isMeta) {
      // Claude turns an image path into [Image #n] and records where it came from right after.
      const c = o.message && o.message.content;
      const src = /^\[Image: source: (.+)\]$/.exec(textOf(c).trim());
      if (src && this.lastUser) { const it = this.lastUser; it.files = [...new Set([...(it.files || []), src[1]])]; this.touch(it); }
      return;
    }
    if (o.type === 'user') {
      const c = o.message && o.message.content;
      if (o.isCompactSummary) {
        // The summary belongs to the divider it follows.
        if (this.lastCompact) { this.lastCompact.summary = textOf(c); return this.touch(this.lastCompact); }
        return add({ id, role: 'event', kind: 'compact', text: 'Conversation compacted', summary: textOf(c), ts });
      }
      if (typeof c === 'string') {
        // `/model` and `/effort` confirmations: the switch is in force before the next reply carries it.
        const sm = /^<local-command-stdout>Set model to `?([^`\n]+?)`?(?: and saved| \(|<|$)/.exec(c);
        const se = /^<local-command-stdout>Set effort level to (\w+)/.exec(c);
        if (sm || se) {
          const prev = `${prettyModel(this.meta.model) || ''} ${this.meta.effort || ''}`;
          // "Opus 5.5" → claude-opus-5-5, so the context window and the picker know it.
          const dm = sm && /^(\w+) (\d+)\.(\d+)$/.exec(sm[1]);
          if (sm) this.meta.model = dm ? `claude-${dm[1].toLowerCase()}-${dm[2]}-${dm[3]}` : sm[1];
          if (se) this.meta.effort = se[1];
          const now = `${prettyModel(this.meta.model) || ''} ${this.meta.effort || ''}`;
          return now !== prev ? add({ id, role: 'event', kind: 'info', text: sm ? `Model changed to ${prettyModel(this.meta.model)}` : `Effort set to ${se[1]}`, ts }) : undefined;
        }
        if (/^<(local-command|command-|task-notification|system-reminder)/.test(c)) return add({ id, role: 'meta', text: clip(c, 2000), ts });
        const u = unwrapHc(c);
        const f = liftFiles(u.text);
        return add(this.lastUser = { id, role: 'user', text: f.text, files: f.files.length ? f.files : undefined, refs: f.refs.length ? f.refs : undefined, from: u.from, ts });
      }
      const images = (c || []).filter((b) => b.type === 'image').length;
      let first = null;
      (c || []).forEach((b, i) => {
        if (b.type === 'tool_result') result(b.tool_use_id, textOf(b.content), b.is_error);
        else if (b.type === 'text') {
          const u = unwrapHc(b.text);
          const meta = /^(Base directory for this skill|<system-reminder>)/.test(b.text);
          const f = liftFiles(meta ? u.text : u.text.replace(/\[Image #\d+\]\s*/g, ''));
          const it = { id: `${id}:${i}`, role: meta ? 'meta' : 'user', text: f.text, files: f.files.length ? f.files : undefined, refs: f.refs.length ? f.refs : undefined, from: u.from, ts };
          if (!meta && !first) first = it;
          add(it);
        }
      });
      if (images && !first) add(first = { id: `${id}:img`, role: 'user', text: '', ts });
      if (first) { if (images) first.images = images; this.lastUser = first; }
    } else if (o.type === 'assistant') {
      const msg = o.message || {};
      if (msg.model && msg.model !== '<synthetic>') this.meta.model = msg.model;
      if (msg.usage) this.meta.tokens = contextTokens(msg.usage);
      (msg.content || []).forEach((b, i) => {
        const bid = `${id}:${i}`;
        if (b.type === 'text' && b.text.trim()) add({ id: bid, role: 'assistant', text: b.text, ts });
        else if (b.type === 'thinking' && b.thinking) add({ id: bid, role: 'thinking', text: b.thinking, ts });
        else if (b.type === 'tool_use') add({ id: bid, role: 'tool', name: b.name, summary: toolSummary(b.name, b.input), input: clip(JSON.stringify(b.input, null, 1), 4000), callId: b.id, ts });
      });
    }
  }
  // Antigravity CLI: one step per line, {step_index, source, type, status, created_at, …}, written when the step
  // is final. A reply (PLANNER_RESPONSE) carries its text, its thinking and its tool calls; a call has no id, and
  // each step that follows the reply (GENERIC) is the result of the next call in order.
  agy(o, add) {
    if (!o || typeof o !== 'object' || typeof o.type !== 'string') return;
    const str = (v) => (typeof v === 'string' ? v : '');
    const ts = str(o.created_at) || undefined;
    const id = `s${Number.isInteger(o.step_index) ? o.step_index : `x${(this.agyN = (this.agyN || 0) + 1)}`}`;
    const waiting = this.waiting || (this.waiting = []);
    if (o.type === 'USER_INPUT') {
      waiting.length = 0;
      const u = unwrapHc(stripAgyInjected(str(o.content)));
      const f = liftFiles(u.text);
      if (!f.text && !f.files.length && !f.refs.length) return;
      return add({ id, role: 'user', text: f.text, files: f.files.length ? f.files : undefined, refs: f.refs.length ? f.refs : undefined, from: u.from, ts });
    }
    if (o.type === 'PLANNER_RESPONSE') {
      waiting.length = 0; // a call still without its step will not get one now
      this.meta.switched = null; // a reply says what it ran on
      if (str(o.model)) {
        const now = agyModel(o.model);
        const was = this.meta.model && `${this.meta.model} ${this.meta.effort || ''}`;
        this.meta.model = now.model;
        this.meta.effort = now.effort;
        if (was && was !== `${now.model} ${now.effort || ''}`) add({ id: `${id}:m`, role: 'event', kind: 'info', text: `Model changed to ${prettyModel(now.model)}${now.effort ? ` · ${now.effort}` : ''}`, ts });
      }
      const n = (v) => (Number.isFinite(v) ? v : 0);
      const tokens = n(o.input_tokens) + n(o.cache_read_tokens) + n(o.output_tokens);
      if (tokens) this.meta.tokens = tokens;
      if (str(o.thinking).trim()) add({ id: `${id}:t`, role: 'thinking', text: o.thinking.trim(), ts });
      if (str(o.content).trim()) add({ id, role: 'assistant', text: o.content, ts });
      (Array.isArray(o.tool_calls) ? o.tool_calls : []).forEach((c, i) => {
        if (!c || typeof c !== 'object') return;
        const args = c.args && typeof c.args === 'object' ? c.args : c.args == null ? {} : { input: c.args };
        const it = { id: `${id}:c${i}`, role: 'tool', name: agyToolName(str(c.name)), summary: agyToolSummary(str(c.name), args), input: clip(JSON.stringify(args, null, 1), 4000), ts };
        add(it);
        waiting.push(it);
      });
      return;
    }
    if (o.type === 'ERROR_MESSAGE') {
      const text = str(o.error) || str(o.content);
      return text ? add({ id, role: 'event', kind: 'error', text: clip(text.replace(/\s+/g, ' ').trim(), 300), ts }) : undefined;
    }
    // Any other step of the model's while a call waits is that call's: its output, or why it did not run.
    if (o.type !== 'GENERIC' && o.source !== 'MODEL') return;
    const it = waiting.shift();
    if (!it) return;
    const failed = o.status === 'ERROR' || o.status === 'CANCELED';
    it.output = clip(agyStepOutput(o), 4000);
    it.error = failed;
    this.touch(it);
  }
  codex(o, add, result) {
    const p = o.payload || {};
    const ts = o.timestamp;
    if (o.type === 'session_meta') { this.threadId = p.id; return; }
    // The model and effort in force: turn_context per turn, thread_settings_applied as soon as `/model`
    // is confirmed (before the next turn). Only this thread's own settings, never a sub-session's.
    const settings = o.type === 'turn_context' ? { model: p.model, effort: p.effort }
      : o.type === 'event_msg' && p.type === 'thread_settings_applied' && p.thread_settings && (!this.threadId || p.thread_id === this.threadId)
        ? { model: p.thread_settings.model, effort: p.thread_settings.reasoning_effort } : null;
    if (settings) {
      const prev = this.meta.model && `${this.meta.model} ${this.meta.effort || ''}`.trim();
      this.meta.model = settings.model || this.meta.model;
      this.meta.effort = settings.effort || this.meta.effort;
      const now = `${this.meta.model} ${this.meta.effort || ''}`.trim();
      if (prev && now !== prev) add({ id: `mc${o.ordinal}:${ts}`, role: 'event', kind: 'info', text: `Model changed to ${now}`, ts });
      return;
    }
    if (o.type === 'event_msg' && p.type === 'token_count' && p.info) {
      // last_token_usage is what the latest request held in context; total_token_usage is cumulative.
      const u = p.info.last_token_usage || {};
      this.meta.tokens = u.total_tokens || (u.input_tokens || 0) + (u.output_tokens || 0);
      this.meta.window = p.info.model_context_window || this.meta.window;
      return;
    }
    if (o.type === 'compacted') return add({ id: `c${o.ordinal}:${ts}`, role: 'event', kind: 'compact', text: 'Conversation compacted', summary: p.message || null, ts });
    if (o.type !== 'response_item') return;
    const id = p.id || p.call_id || `${o.ordinal}`;
    if (p.type === 'message') {
      if (p.role === 'assistant') return add({ id, role: 'assistant', text: textOf(p.content), ts });
      if (p.role !== 'user') return; // developer: harness instructions
      const raw = textOf(p.content);
      const text = stripCodexInjected(p.content);
      if (!text) return add({ id, role: 'meta', text: clip(raw, 2000), ts });
      const u = unwrapHc(text);
      const f = liftFiles(u.text);
      add({ id, role: 'user', text: f.text, files: f.files.length ? f.files : undefined, refs: f.refs.length ? f.refs : undefined, from: u.from, ts });
    } else if (p.type === 'reasoning') {
      const text = (p.summary || []).map((s) => s.text).join('\n');
      if (text) add({ id, role: 'thinking', text, ts });
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      const input = p.arguments || p.input || p.action;
      let parsed = input;
      try { parsed = typeof input === 'string' ? JSON.parse(input) : input; } catch {}
      add({ id, role: 'tool', name: codexToolName(p, parsed), summary: codexToolSummary(p, parsed), input: clip(typeof input === 'string' ? input : JSON.stringify(input, null, 1), 4000), callId: p.call_id, ts });
    } else if (/_call_output$/.test(p.type)) {
      result(p.call_id, typeof p.output === 'string' ? p.output : textOf(p.output));
    }
  }
}

module.exports = { codexSessionMeta, windowTitle, stripAgyInjected, agyModel, agyCurrent, agySettings, agyHistoryConversation, liftFiles, pickCodexRollout, codexContextPct, stripCodexInjected, codexExecCmd, resolve, agentKind, Transcript, unwrapHc, chatMeta, claudeSettings, prettyModel, contextWindow, contextTokens, contextPct };
