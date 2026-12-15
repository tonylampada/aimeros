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
