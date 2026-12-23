// resolve() for a codex TUI whose conversation runs in the shared `codex app-server` daemon: the daemon holds every
// rollout, so the terminal's title and the TUI's own log say which thread is whose (lib/transcript.js,
// codexDaemonThread). Everything here is made up: a scratch HOME, stand-in processes, invented threads.
// This file sets HOME before loading the module, which reads it once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'am-codex-')));
process.env.HOME = home;
const { resolve } = require('../lib/transcript');
let sqlite = null;
try { sqlite = require('node:sqlite'); } catch {}
// Which TUI is which process, and the folder's other TUIs, are read from /proc.
const linux = fs.existsSync('/proc/self/cmdline');

const codex = path.join(home, '.codex');
const sessions = path.join(codex, 'sessions/2026/01/02');
fs.mkdirSync(sessions, { recursive: true });
fs.mkdirSync(path.join(codex, 'log/tui'), { recursive: true });
const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function db(name, sql, ...args) {
  const d = new sqlite.DatabaseSync(path.join(codex, name));
  try { return args.length ? d.prepare(sql).run(...args) : d.exec(sql); } finally { d.close(); }
}
function schema() {
  db('state_5.sqlite', `CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL,
    created_at_ms INTEGER, source TEXT NOT NULL, cwd TEXT NOT NULL, name TEXT, archived INTEGER NOT NULL DEFAULT 0, thread_source TEXT)`);
  db('logs_2.sqlite', `CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ts_nanos INTEGER NOT NULL,
    level TEXT NOT NULL, target TEXT NOT NULL, feedback_log_body TEXT, thread_id TEXT, process_uuid TEXT)`);
}

// A thread: its rollout, and its row in the state database unless `row` is false.
function thread(id, { cwd, name = null, created = Date.now(), source = 'cli', row = true }) {
  const f = path.join(sessions, `rollout-${id}.jsonl`);
  fs.writeFileSync(f, JSON.stringify({ timestamp: iso(created), type: 'session_meta', payload: { id, cwd, source, timestamp: iso(created) } }) + '\n');
  if (row && sqlite) {
    db('state_5.sqlite', 'INSERT INTO threads (id, rollout_path, created_at, created_at_ms, source, cwd, name, thread_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, f, Math.floor(created / 1000), created, typeof source === 'string' ? source : JSON.stringify(source), cwd, name, typeof source === 'string' ? 'user' : 'guardian_review');
  }
  return f;
}
const rename = (id, name) => db('state_5.sqlite', 'UPDATE threads SET name = ? WHERE id = ?', name, id);
const reply = (f, text, at = Date.now()) => fs.appendFileSync(f, JSON.stringify({ timestamp: iso(at), type: 'response_item',
  payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } }) + '\n');

const HOLD = "const fs=require('fs');for(const f of process.argv.slice(1))if(f[0]==='/')try{fs.openSync(f,'r')}catch{};console.log('up');setInterval(()=>{},1e6)";
const started = (p) => new Promise((ok, fail) => { p.once('error', fail); p.stdout.once('data', () => ok(p)); });
// The daemon: a process with "codex app-server" in its command line that holds the rollouts open.
const daemon = (...files) => started(spawn(process.execPath, ['-e', HOLD, 'codex', 'app-server', ...files], { stdio: ['ignore', 'pipe', 'ignore'] }));
// A TUI: a process named codex, in the folder, that holds its log open (0.180) or nothing (0.179).
let logs = 0;
async function tui(cwd, { log = true, title = path.basename(cwd) } = {}) {
  const file = log ? path.join(codex, 'log/tui', `tui-${++logs}.1.log`) : null;
  if (file) fs.writeFileSync(file, `${iso(Date.now())} DEBUG connected app-server platform\n`);
  const p = await started(spawn(process.execPath, ['-e', HOLD, ...(file ? [file] : [])], { argv0: 'codex', cwd, stdio: ['ignore', 'pipe', 'ignore'] }));
  return {
    pid: p.pid, log: file, kill: () => p.kill(),
    term: (t = title) => ({ address: 't1', pid: p.pid, cwd, title: t, status: { app: 'codex' }, foreground: { pid: p.pid, cwd, name: 'codex', argv: ['codex'] } }),
  };
}
// What codex logs as a reply streams: one line per delta, the text as Rust's {:?} writes it, then the reply's end.
const rust = (s) => JSON.stringify(s).replace(/[\u0080-\uffff]/g, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
const deltas = (text) => text.match(/\s*\S+|\s+$/g) || [];
function streamed(u, text, at = Date.now()) {
  if (u.log) {
    fs.appendFileSync(u.log, deltas(text).map((d) => `${iso(at).replace('Z', '123Z')} TRACE push_delta: ${rust(d)}\n`).join('')
      + `${iso(at)} DEBUG ConsolidateAgentMessage: replacing cells [2..3] with AgentMarkdownCell\n`);
    return;
  }
  const row = (target, body) => db('logs_2.sqlite', 'INSERT INTO logs (ts, ts_nanos, level, target, feedback_log_body, process_uuid) VALUES (?, ?, ?, ?, ?, ?)',
    Math.floor(at / 1000), (at % 1000) * 1e6, 'TRACE', target, body, `pid:${u.pid}:0b7f6a0e-1111-4222-8333-444455556666`);
  for (const d of deltas(text)) row('codex_tui::markdown_stream', `push_delta: ${rust(d)}`);
  row('codex_tui::app::agent_message_consolidation', 'ConsolidateAgentMessage: replacing cells [2..3] with AgentMarkdownCell');
}
const folder = (name) => { const d = path.join(home, 'work', name); fs.mkdirSync(d, { recursive: true }); return d; };
const base = (r) => r.path && path.basename(r.path);
const needs = { skip: !sqlite && 'this node has no node:sqlite' };
if (sqlite) schema();

test('a TUI that holds its own rollout keeps it, whatever the daemon holds for the folder', needs, async () => {
  const cwd = folder('own');
  const mine = thread('own-mine', { cwd, name: 'Mine' });
  const other = thread('own-other', { cwd, name: 'Other', created: Date.now() + 1000 });
  const d = await daemon(other);
  const p = await started(spawn(process.execPath, ['-e', HOLD, mine], { argv0: 'codex', cwd, stdio: ['ignore', 'pipe', 'ignore'] }));
  try {
    const got = resolve({ address: 't1', pid: p.pid, cwd, title: 'Other | own', status: { app: 'codex' } });
    assert.deepStrictEqual([got.path, got.exact], [mine, true]);
    assert.match(got.how, /main rollout among 1 open/);
  } finally { d.kill(); p.kill(); }
});

test('a TUI with no first message yet has no transcript, though the daemon runs the folder\'s other conversations', needs, async () => {
  const cwd = folder('fresh');
  const before = thread('fresh-before', { cwd, name: 'Old work', created: Date.now() - 60000 });
  const u = await tui(cwd);
  const after = thread('fresh-after', { cwd, name: 'Somebody else', created: Date.now() + 50 });
  const d = await daemon(before, after);
  try {
    for (const title of ['fresh', '⠼ fresh']) {
      const got = resolve(u.term(title));
      assert.deepStrictEqual([got.path, got.exact], [null, false], title);
      assert.match(got.how, /no thread of its own yet/);
    }
  } finally { d.kill(); u.kill(); }
});

test('several sessions in one folder: each TUI gets the thread its title names, never the newest, never a sub-session', needs, async () => {
  const cwd = folder('proj');
  const login = thread('proj-login', { cwd, name: 'Fix the login', created: Date.now() - 5000 });
  const docs = thread('proj-docs', { cwd, name: 'Write the docs', created: Date.now() - 3000 });
  const fix = thread('proj-fix', { cwd, name: 'Fix', created: Date.now() - 2000 });
  const guard = thread('proj-guard', { cwd, name: 'Guardian review', created: Date.now() - 1000, source: { subagent: { other: 'guardian' } } });
  reply(guard, 'approved');
  const d = await daemon(login, docs, fix, guard);
  const a = await tui(cwd), b = await tui(cwd);
  try {
    const one = resolve(a.term('⠧ Fix the login | proj'));
    assert.deepStrictEqual([base(one), one.exact], [path.basename(login), true]);
    const two = resolve(b.term('[ ! ] Action Required | Write the docs | proj'));
    assert.deepStrictEqual([base(two), two.exact], [path.basename(docs), true]);
    // A name is a whole part of the title: "Fix" is not found inside "Fix the login".
    assert.strictEqual(base(resolve(b.term('Fix | proj'))), path.basename(fix));
    assert.strictEqual(resolve(a.term('Guardian review | proj')).path, null, 'a sub-session is nobody\'s conversation');
    // A long name is cut short in the title.
    rename('proj-docs', 'Write the docs for every route of the server and the ones of the extension too');
    assert.strictEqual(base(resolve(b.term('⠙ Write the docs for every route of the server ... | proj'))), path.basename(docs));
  } finally { d.kill(); a.kill(); b.kill(); }
});

test('two threads with one name: the one each TUI streamed its last reply from (its log file, or its rows in the logs database)', needs, async () => {
  const cwd = folder('twins');
  const one = thread('twins-one', { cwd, name: 'Say hi' });
  const two = thread('twins-two', { cwd, name: 'Say hi' });
  const d = await daemon(one, two);
  const a = await tui(cwd), b = await tui(cwd, { log: false });
  try {
    reply(one, 'Hi — "quoted", a\\b\nand a café.');
    streamed(a, 'Hi — "quoted", a\\b\nand a café.');
    reply(two, 'Hello there, second one.');
    streamed(b, 'Hello there, second one.');
    const A = resolve(a.term('Say hi | twins')), B = resolve(b.term('Say hi | twins'));
    assert.deepStrictEqual([base(A), A.exact], [path.basename(one), true]);
    assert.match(A.how, /streamed its last reply/);
    assert.deepStrictEqual([base(B), B.exact], linux ? [path.basename(two), true] : [base(B), B.exact]);
    // The same words in both rollouts at the same time say nothing: the reply before them decides.
    reply(one, 'ok'); reply(two, 'ok'); streamed(a, 'ok');
    assert.strictEqual(base(resolve(a.term('Say hi | twins'))), path.basename(one));
    // A reply still streaming is in no rollout yet.
    streamed(a, 'Working on');
    assert.strictEqual(base(resolve(a.term('⠧ Say hi | twins'))), path.basename(one));
  } finally { d.kill(); a.kill(); b.kill(); }
});

test('/new, /resume and /fork: the title follows at once, and what was streamed before is the other thread\'s', needs, async () => {
  const cwd = folder('moves');
  const u = await tui(cwd);
  const first = thread('moves-first', { cwd, name: 'First task' });
  reply(first, 'Done with the first task.');
  streamed(u, 'Done with the first task.');
  let d = await daemon(first);
  try {
    assert.strictEqual(base(resolve(u.term('First task | moves'))), path.basename(first));
    // /new: the title is the project alone. The new thread has no rollout until its first message.
    assert.strictEqual(resolve(u.term('moves')).path, null);
    // The first message: a rollout with no name yet, and the message as the title.
    const second = thread('moves-second', { cwd });
    d.kill(); d = await daemon(first, second);
    const soon = resolve(u.term('⠧ Do the second thing | moves'));
    assert.deepStrictEqual([base(soon), soon.exact], [path.basename(second), false]);
    rename('moves-second', 'Second task');
    const named = resolve(u.term('⠧ Second task | moves'));
    assert.deepStrictEqual([base(named), named.exact], [path.basename(second), true]);
    // /resume of the first one, with nothing streamed since.
    assert.strictEqual(base(resolve(u.term('First task | moves'))), path.basename(first));
    // /fork from the second: a thread with its name, made after the TUI's last reply. A guess until it replies.
    reply(second, 'Second thing done.');
    streamed(u, 'Second thing done.');
    await sleep(20);
    const fork = thread('moves-fork', { cwd, name: 'Second task' });
    d.kill(); d = await daemon(first, second, fork);
    const f = resolve(u.term('Second task | moves'));
    assert.deepStrictEqual([base(f), f.exact], [path.basename(fork), false]);
    assert.match(f.how, /a fork/);
    reply(fork, 'And one more in the fork.');
    streamed(u, 'And one more in the fork.');
    const g = resolve(u.term('Second task | moves'));
    assert.deepStrictEqual([base(g), g.exact], [path.basename(fork), true]);
    // Titles the user set up (no thread name in them) say nothing: the stream alone decides.
    fs.writeFileSync(path.join(codex, 'config.toml'), '[tui]\nterminal_title = ["project"]\n');
    const custom = resolve(u.term('moves'));
    assert.deepStrictEqual([base(custom), custom.exact], [path.basename(fork), true]);
  } finally { fs.rmSync(path.join(codex, 'config.toml'), { force: true }); d.kill(); u.kill(); }
});

test('nothing but time to go by: each TUI gets a thread made after it started, and none that another TUI is in', { skip: !linux && 'needs /proc' }, async () => {
  const cwd = folder('timed');
  const old = thread('timed-old', { cwd, created: Date.now() - 60000, row: false });
  const a = await tui(cwd);
  await sleep(80);
  const mine = thread('timed-a', { cwd, row: false });
  await sleep(80);
  const b = await tui(cwd);
  const d = await daemon(old, mine);
  try {
    // Titles that name nothing (the first message, before the thread has a name).
    const A = resolve(a.term('⠧ do a thing | timed'));
    assert.deepStrictEqual([base(A), A.exact], [path.basename(mine), false]);
    assert.match(A.how, /^guess:/);
    assert.strictEqual(resolve(b.term('timed')).path, null, 'the later TUI has no thread yet: not the first one\'s');
    await sleep(80);
    const theirs = thread('timed-b', { cwd, row: false });
    const d2 = await daemon(theirs);
    try {
      assert.strictEqual(base(resolve(a.term('⠧ do a thing | timed'))), path.basename(mine));
      assert.strictEqual(base(resolve(b.term('⠧ another | timed'))), path.basename(theirs));
      // The first TUI moves on (/new) after the second started: the newest thread, unless the second streamed from it.
      await sleep(80);
      const next = thread('timed-next', { cwd, row: false });
      const d3 = await daemon(next);
      try {
        reply(theirs, 'B is in this one.');
        streamed(b, 'B is in this one.');
        assert.strictEqual(base(resolve(b.term('timed'))), path.basename(theirs));
        reply(next, 'A moved here.');
        streamed(a, 'A moved here.');
        const moved = resolve(a.term('timed'));
        assert.deepStrictEqual([base(moved), moved.exact], [path.basename(next), true]);
      } finally { d3.kill(); }
    } finally { d2.kill(); }
  } finally { d.kill(); a.kill(); b.kill(); }
});

test('databases, logs and rollouts that are missing or broken give less to go on, never a throw', async () => {
  const cwd = folder('broken');
  const one = thread('broken-one', { cwd, row: false });
  const u = await tui(cwd);
  const d = await daemon(one, path.join(sessions, 'rollout-broken-gone.jsonl'));
  const keep = ['state_5.sqlite', 'logs_2.sqlite'].map((n) => path.join(codex, n));
  try {
    for (const f of keep) { fs.rmSync(f, { force: true }); fs.writeFileSync(f, 'this is not a database'); }
    fs.writeFileSync(path.join(codex, 'state_9.sqlite'), '');
    fs.mkdirSync(path.join(codex, 'state_notanumber.sqlite'), { recursive: true });
    fs.appendFileSync(one, 'not json "role":"assistant"\n{"type":"response_item","payload":{"role":"assistant","content":7}}\n');
    fs.appendFileSync(u.log, 'no timestamp push_delta: "x"\n2026-01-02T03:04:05.000Z TRACE push_delta: "unterminated\n');
    for (const title of ['broken', '', undefined, 'x | y | z ...']) assert.doesNotThrow(() => resolve(u.term(title)));
    // A terminal whose processes are gone still falls back to the folder's newest rollout by date.
    const gone = resolve({ address: 't9', pid: 2147483000, cwd, status: { app: 'codex' } });
    assert.strictEqual(gone.exact, false);
  } finally {
    d.kill(); u.kill();
    for (const f of keep) fs.rmSync(f, { force: true });
    fs.rmSync(path.join(codex, 'state_9.sqlite'), { force: true });
    fs.rmSync(path.join(codex, 'state_notanumber.sqlite'), { recursive: true, force: true });
    if (sqlite) schema();
  }
});
