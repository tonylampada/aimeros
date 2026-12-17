// resolve() maps a terminal to its agent's transcript through the terminal's process tree.
// It must work on macOS, where there is no /proc, and never throw: a throw here ends the server.
// This file sets HOME before loading the module, which reads it once: keep it separate from transcript.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'am-home-'));
process.env.HOME = home;
const { resolve } = require('../lib/transcript');

// A shell (the terminal's own pid) with one child (where Claude Code would run), both left sleeping.
function processTree() {
  return new Promise((ok, fail) => {
    const parent = spawn('/bin/sh', ['-c', 'sleep 60 & echo $!; wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
    parent.once('error', fail);
    parent.stdout.once('data', (d) => ok({ parent: parent.pid, child: +String(d).trim(), stop: () => {
      try { process.kill(+String(d).trim()); } catch {}
      parent.kill();
    } }));
  });
}

test('claude: finds the transcript of a process below the terminal, without /proc', async () => {
  const tree = await processTree();
  try {
    fs.mkdirSync(path.join(home, '.claude/sessions'), { recursive: true });
    fs.mkdirSync(path.join(home, '.claude/projects/-work'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude/sessions', `${tree.child}.json`), JSON.stringify({ sessionId: 'sess-1' }));
    const transcript = path.join(home, '.claude/projects/-work/sess-1.jsonl');
    fs.writeFileSync(transcript, '');

    const got = resolve({ address: 't1', pid: tree.parent, cwd: '/work', status: { app: 'claude-code' } });

    assert.strictEqual(got.path, transcript);
    assert.strictEqual(got.exact, true);
  } finally { tree.stop(); }
});

test('claude: a terminal with no pid, or one that is gone, falls back to the newest transcript for its folder', () => {
  const dir = path.join(home, '.claude/projects/-gone');
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, 'old.jsonl');
  fs.writeFileSync(transcript, '');

  for (const pid of [undefined, 2147483000]) {
    const got = resolve({ address: 't2', pid, cwd: '/gone', status: { app: 'claude-code' } });
    assert.strictEqual(got.path, transcript);
    assert.strictEqual(got.exact, false);
  }
});

// A process that holds `file` open when given one, as codex holds its rollout once the first message is in.
function holding(file) {
  return new Promise((ok, fail) => {
    const p = spawn('/bin/sh', ['-c', file ? 'exec 3<"$0"; echo up; exec sleep 60' : 'echo up; exec sleep 60', file || 'sh'], { stdio: ['ignore', 'pipe', 'ignore'] });
    p.once('error', fail);
    p.stdout.once('data', () => ok(p));
  });
}

test('codex: a session with no rollout yet has no transcript; the rollout it opens is its own, never the folder\'s newest', async () => {
  const now = new Date();
  const dir = path.join(fs.realpathSync(home), '.codex/sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const rollout = (name, id) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/work', source: 'cli' } }) + '\n');
    return f;
  };
  const mine = rollout('rollout-mine.jsonl', 'mine');
  const other = rollout('rollout-other.jsonl', 'other');
  fs.utimesSync(other, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  const term = (pid) => ({ address: 't3', pid, cwd: '/work', status: { app: 'codex' } });

  const fresh = await holding(null);
  const busy = await holding(mine);
  try {
    // Another conversation in the same folder is newer: neither terminal may show it.
    const none = resolve(term(fresh.pid));
    assert.strictEqual(none.path, null);
    assert.match(none.how, /no rollout open yet/);
    const got = resolve(term(busy.pid));
    assert.strictEqual(got.path, mine);
    assert.strictEqual(got.exact, true);
  } finally { fresh.kill(); busy.kill(); }

  // Only a terminal whose processes cannot be read falls back to the folder's newest.
  for (const pid of [undefined, 2147483000]) {
    const guess = resolve(term(pid));
    assert.strictEqual(fs.realpathSync(guess.path), other);
    assert.strictEqual(guess.exact, false);
  }
});
