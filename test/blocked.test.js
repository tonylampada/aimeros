// The blocked card: the screen reader and the transcript readers on real-shaped captures (made-up content), and
// the routes on a scratch core, where a stand-in TUI (fixtures/blocked/fake-tui.js) takes the keys a tap sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../lib/blocked');
const { boot } = require('./helpers/core');

const F = path.join(__dirname, 'fixtures', 'blocked');
const screen = (n) => fs.readFileSync(path.join(F, n + '.txt'), 'utf8');
const pending = (n, kind) => B.pendingOf({ path: path.join(F, n + '.jsonl'), kind });
const card = (s, agent, tr, extra) => B.describe({ screen: screen(s), agent, cwd: '/home/dev/repos/devbot', pending: tr ? pending(tr, agent) : null, ...extra });
const labels = (c) => c.options.map((o) => o.label);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Claude permission to run a command: the transcript names it, the screen gives the four options', () => {
  const c = card('claude-bash', 'claude-code', 'claude-bash');
  assert.equal(c.title, 'Permission to run a command');
  assert.equal(c.cmd, 'git log --oneline -3 && touch made.txt');
  assert.equal(c.where, '/home/dev/repos/devbot');
  assert.deepEqual(labels(c), ['Yes', 'Yes, and always allow access to /home/dev/repos/devbot from this project', 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No']);
  assert.deepEqual(c.options.map((o) => o.free), [false, false, false, true], '"No" takes words: tab to amend');
  assert.equal(c.options.find((o) => o.primary).label, 'Yes');
});

test('Claude permission to edit: the file and the change', () => {
  const c = card('claude-edit', 'claude-code', 'claude-edit');
  assert.equal(c.title, 'Permission to edit a file');
  assert.equal(c.where, 'a.txt');
  assert.equal(c.cmd, '- hi\n+ hello');
  assert.equal(c.options.length, 3);
  // Once amended, the highlighted row is "No, and tell Claude…": still the same option id would not match.
  const amended = card('claude-edit-amend', 'claude-code', 'claude-edit');
  assert.equal(amended.options[2].label, 'No, and tell Claude what to do differently');
  assert.ok(amended.options[2].primary);
});

test('AskUserQuestion: the question, the descriptions, the recommended one, and the free-text row', () => {
  const c = card('claude-ask', 'claude-code', 'claude-ask');
  assert.equal(c.kind, 'question');
  assert.equal(c.title, 'Should the metrics page be grouped by team or by repo?');
  assert.deepEqual(labels(c), ['By team', 'By repo', 'Type something else']);
  assert.equal(c.options[0].tag, 'Recommended');
  assert.ok(c.options[0].primary);
  assert.match(c.options[1].sub, /^Group metrics under each repository/);
  assert.deepEqual(c.options.map((o) => o.free), [false, false, true]);
});

test('plan approval: the plan comes collapsed, "Tell Claude what to change" takes words', () => {
  const c = card('claude-plan', 'claude-code', 'claude-plan');
  assert.equal(c.title, 'Approve the plan');
  assert.equal(c.details.label, 'Plan: add one-line README.md');
  assert.match(c.details.text, /## Steps/);
  assert.deepEqual(labels(c), ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']);
  assert.equal(c.options[2].free, true);
});

test('limit menu: a title with the model and the reset time, from the screen alone', () => {
  const c = card('claude-limit', 'claude-code');
  assert.equal(c.title, 'Hit the Fable limit');
  assert.equal(c.body, 'Resets Dec 21, 4am. Pick one to go on:');
  assert.deepEqual(labels(c), ['Stop and wait for limit to reset', 'Wait here, continue automatically at Dec 21, 4am', 'Add funds to continue with usage credits']);
});

test('folder trust: Claude (no numbers, arrows) and Codex', () => {
  const c = card('claude-trust', 'claude-code');
  assert.equal(c.title, 'Trust this folder?');
  assert.equal(c.where, '/home/dev/repos/devbot');
  assert.deepEqual(labels(c), ['No, exit', 'Yes, I trust this folder']);
  assert.ok(c.options[0].primary, 'the highlighted row is what Enter picks');
  const x = card('codex-trust', 'codex');
  assert.equal(x.title, 'Trust this folder?');
  assert.deepEqual(labels(x), ['Trust and continue', 'Back to Agent Command Center']);
});

test('Codex approvals: a command with its reason, an edit with its files; key hints dropped from labels', () => {
  const c = card('codex-exec', 'codex', 'codex-exec');
  assert.equal(c.title, 'Permission to run a command');
  assert.equal(c.cmd, 'touch third.txt');
  assert.match(c.note, /^The sandbox is read-only/);
  assert.deepEqual(labels(c), ['Yes, proceed', "Yes, and don't ask again for commands that start with `touch third.txt`", 'No, and tell Codex what to do differently']);
  assert.equal(c.options[2].free, true);
  const p = card('codex-patch', 'codex', 'codex-patch');
  assert.equal(p.title, 'Permission to edit a file');
  assert.equal(p.cmd, 'a.txt');
  assert.deepEqual(B.codexPending(B.readTail(path.join(F, 'codex-shell.jsonl'))), { name: 'exec', cmd: 'npm publish', reason: 'Publish the package?' });
});

test('an unknown screen: the last lines, no options', () => {
  const c = card('unknown', null);
  assert.equal(c.title, 'Waiting for you');
  assert.deepEqual(c.options, []);
  assert.match(c.screen, /Apply them now\? \[y\/N\]$/);
});

test('a transcript that does not match the screen, or fails, leaves the screen\'s own card', () => {
  // A pending Bash call while the screen asks about an edit: the transcript is not trusted.
  const c = card('claude-edit', 'claude-code', 'claude-bash');
  assert.equal(c.title, 'Do you want to make this edit to a.txt?');
  assert.equal(c.options.length, 3);
  assert.equal(B.pendingOf({ path: path.join(F, 'missing.jsonl'), kind: 'claude-code' }), null);
  assert.equal(pending('claude-done', 'claude-code'), null, 'a sidechain call and answered calls are not pending');
  assert.equal(pending('claude-bash', 'claude-code').name, 'Bash', 'an api-request-blob result does not answer it');
});

test('a numbered list in the scrollback is not a menu', () => {
  const s = '● Here is the plan:\n  1. Add the route\n  2. Add the test\n\n────\n❯ \n────\n  Opus 5.5';
  assert.equal(B.parseMenu(s), null);
  assert.equal(B.parseMenu('❯ Try "refactor <filepath>"\n────\n  ⏸ manual mode on'), null, "Claude's input line is not a menu");
});

test('routes: the card of a blocked terminal, a tap that moves and picks, words through tab, and a stale option', { timeout: 60000 }, async (t) => {
  const s = await boot({ spaces: [{ name: 'Blk', tabs: 1 }] });
  t.after(() => s.stop());
  const term = s.spaces[0].tabs[0].terminal;
  const read = async () => (await s.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await sleep(100); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const start = async () => {
    await s.hc.call('terminal.send', { terminal: term, text: `clear; node ${path.join(F, 'fake-tui.js')}`, force: true });
    await until(/❯ 1\. Yes/);
  };
  const post = (body) => fetch(s.url + '/api/blocked/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // Not blocked: no card, and an answer is refused without a key.
  assert.equal((await s.get(`/api/blocked?t=${term}`)).card, null);
  assert.equal((await post({ t: term, option: '1. Yes' })).status, 409);

  await start();
  await s.api('/api/test/status', { terminal: term, status: 'blocked' });
  const c = (await s.get(`/api/blocked?t=${term}`)).card;
  assert.equal(c.title, 'Do you want to proceed?');
  assert.deepEqual(c.options.map((o) => o.id), ['1. Yes', "2. Yes, and don't ask again for npm test", '3. No']);

  // A tap on 2: down once, seen to land, then enter.
  let r = await post({ t: term, option: c.options[1].id });
  assert.equal(r.status, 200, await r.text());
  await until(/picked: 2\. Yes, and don't ask again for npm test/);
  await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+c'] });

  // "No" with words: down twice, tab, then the words and enter.
  await start();
  r = await post({ t: term, option: '3. No' });
  assert.equal(r.status, 400, 'a free-text option needs words');
  r = await post({ t: term, option: '3. No', text: 'run only the unit tests' });
  assert.equal(r.status, 200, await r.text());
  await until(/told: run only the unit tests/);
  await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+c'] });

  // The question changed under the card: the old option is refused, and no key went.
  await start();
  await s.hc.call('terminal.keys', { terminal: term, keys: ['x'] });
  await until(/make this edit to notes\.md/);
  r = await post({ t: term, option: "2. Yes, and don't ask again for npm test" });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).reason, 'stale');
  const now = await read();
  assert.match(now, /❯ 1\. Yes/, 'the highlight did not move');
  assert.equal((await s.get(`/api/blocked?t=${term}`)).card.title, 'Do you want to make this edit to notes.md?');
  await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+c'] });
  await s.api('/api/test/status', { terminal: term, status: null });
});
