// Fork a conversation: what lib/fork.js says to run for each agent (every id here is made up), the CLI's verb,
// and the routes on a scratch core where `claude` and `codex` are stand-ins that only sleep.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { plan, sessionId, forkName, startFolder } = require('../lib/fork');
const { parse, format } = require('../lib/cli');
const { boot } = require('./helpers/core');

const CLAUDE_ID = '0b9d6c1e-3f5a-4a7b-9c2d-1e4f6a8b0c2d';
const CODEX_ID = '7a1c3e5f-2b4d-4f6a-8c0e-9d1b3f5a7c9e';
const claudeFile = `/home/someone/.claude/projects/-work-shop/${CLAUDE_ID}.jsonl`;
const codexFile = `/home/someone/.codex/sessions/2026/03/04/rollout-2026-03-04T10-11-12-${CODEX_ID}.jsonl`;

// ---- the command, per agent ----
test('Claude Code: --resume <session> --fork-session, the session being the transcript\'s name', () => {
  assert.deepStrictEqual(plan({ kind: 'claude-code', path: claudeFile }), { ok: true, id: CLAUDE_ID, argv: ['claude', '--resume', CLAUDE_ID, '--fork-session'] });
});

test('Claude Code keeps the model and the effort: the transcript\'s, else what the original was started with', () => {
  const run = (o) => plan({ kind: 'claude-code', path: claudeFile, ...o }).argv.slice(4);
  assert.deepStrictEqual(run({ meta: { model: 'claude-opus-5-5', effort: 'high' } }), ['--model', 'claude-opus-5-5', '--effort', 'high']);
  assert.deepStrictEqual(run({ meta: { model: null, effort: null }, argv: ['claude', '--model', 'opus[1m]', '--effort=max'] }), ['--model', 'opus[1m]', '--effort', 'max']);
  assert.deepStrictEqual(run({ meta: { model: 'claude-sonnet-5-5' }, argv: ['claude', '--model', 'opus'] }), ['--model', 'claude-sonnet-5-5'], 'what it is on now wins over what it started with');
  assert.deepStrictEqual(run({ meta: { model: '--dangerously-skip-permissions', effort: 'ludicrous' } }), [], 'nothing that is not a model or an effort');
  assert.deepStrictEqual(run({ argv: ['claude', '--resume', 'x', '--model'] }), [], 'a flag with no value');
});

test('Codex: fork <session>, the session being the rollout\'s own id, else the one in its name', () => {
  assert.deepStrictEqual(plan({ kind: 'codex', path: codexFile }), { ok: true, id: CODEX_ID, argv: ['codex', 'fork', CODEX_ID] });
  const other = 'c0ffee00-1111-4222-8333-444455556666';
  assert.deepStrictEqual(plan({ kind: 'codex', path: codexFile, session: { id: other } }).argv, ['codex', 'fork', other]);
  assert.deepStrictEqual(plan({ kind: 'codex', path: codexFile, session: { id: 'not an id' } }).argv, ['codex', 'fork', CODEX_ID]);
  // The model goes along; Codex has no flag for the effort.
  assert.deepStrictEqual(plan({ kind: 'codex', path: codexFile, meta: { model: 'gpt-9-codex', effort: 'high' } }).argv, ['codex', 'fork', CODEX_ID, '-m', 'gpt-9-codex']);
  assert.deepStrictEqual(plan({ kind: 'codex', path: codexFile, argv: ['codex', '-m', 'gpt-9-mini'] }).argv, ['codex', 'fork', CODEX_ID, '-m', 'gpt-9-mini']);
});

test('Antigravity and a shell never fork: the item is hidden', () => {
  const agy = plan({ kind: 'antigravity', path: '/home/someone/.gemini/antigravity-cli/brain/x/.system_generated/logs/transcript_full.jsonl' });
  assert.deepStrictEqual([agy.ok, agy.hide], [false, true]);
  assert.match(agy.reason, /Antigravity cannot fork/);
  for (const kind of ['bash', 'shell', undefined]) assert.deepStrictEqual([plan({ kind, path: null }).ok, plan({ kind, path: null }).hide], [false, true]);
});

test('no session to copy: refused with a short reason, and not hidden', () => {
  const none = plan({ kind: 'claude-code', path: null });
  assert.deepStrictEqual(none, { ok: false, reason: 'Nothing to fork yet: send a first message.' });
  assert.deepStrictEqual(plan({ kind: 'codex', path: null }), none);
  assert.deepStrictEqual(plan({ kind: 'claude-code', path: '/tmp/notes.jsonl' }), { ok: false, reason: 'Could not tell which Claude Code session this is.' });
  assert.deepStrictEqual(plan({ kind: 'codex', path: '/tmp/rollout.jsonl' }), { ok: false, reason: 'Could not tell which Codex session this is.' });
});

test('sessionId', () => {
  assert.strictEqual(sessionId('claude-code', claudeFile), CLAUDE_ID);
  assert.strictEqual(sessionId('claude-code', '/x/agent-a1b2c3.jsonl'), null);
  assert.strictEqual(sessionId('codex', codexFile), CODEX_ID);
  assert.strictEqual(sessionId('codex', null), null);
  assert.strictEqual(sessionId('antigravity', claudeFile), null);
});

test('the fork\'s name: the original\'s with (fork), at most 80 characters, none when the original has no name of its own', () => {
  assert.strictEqual(forkName('🚀 lead', 'claude-code'), '🚀 lead (fork)');
  assert.strictEqual(forkName('  Fix   the login \n', 'codex'), 'Fix the login (fork)');
  assert.strictEqual(forkName('Claude Code', 'claude-code'), '');
  assert.strictEqual(forkName('Codex', 'codex'), '');
  assert.strictEqual(forkName('', 'codex'), '');
  assert.strictEqual(forkName(null, 'codex'), '');
  const long = forkName('😀'.repeat(80), 'claude-code');
  assert.strictEqual([...long].length, 80);
  assert.ok(long.endsWith('… (fork)'));
  assert.strictEqual(forkName('x'.repeat(73), 'codex'), 'x'.repeat(73) + ' (fork)');
});

test('the folder: Claude Code\'s is the one its transcript\'s folder is named after', () => {
  assert.strictEqual(startFolder('claude-code', claudeFile, ['/work/shop/deep', '/work/shop']), '/work/shop');
  assert.strictEqual(startFolder('claude-code', claudeFile, ['/work/shop', '/elsewhere']), '/work/shop');
  assert.strictEqual(startFolder('claude-code', claudeFile, ['/other', '/elsewhere']), '/other', 'none reads so: the original\'s own');
  assert.strictEqual(startFolder('codex', codexFile, [undefined, '/work/shop']), '/work/shop');
  assert.strictEqual(startFolder('codex', codexFile, []), null);
});

// ---- the CLI ----
test('conv fork: this terminal\'s conversation, or the one named; `by` is who asked', () => {
  assert.deepStrictEqual(parse(['conv', 'fork'], { HC_TERMINAL_ID: 't7' }, '/w'), {
    verb: 'conv.fork', json: false, method: 'POST', path: '/api/conv/fork', body: { terminal: 't7', by: 't7' },
  });
  assert.deepStrictEqual(parse(['conv', 'fork', 't9', '--json'], { HC_TERMINAL_ID: 't7' }, '/w'), {
    verb: 'conv.fork', json: true, method: 'POST', path: '/api/conv/fork', body: { terminal: 't9', by: 't7' },
  });
  assert.deepStrictEqual(parse(['conv', 'fork', 't9'], {}, '/w').body, { terminal: 't9' });
  assert.match(parse(['conv', 'fork'], {}, '/w').usage, /no terminal/);
  assert.match(parse(['conv', 'fork', 'a', 'b'], { HC_TERMINAL_ID: 't7' }, '/w').usage, /takes one terminal/);
  assert.match(parse(['conv'], { HC_TERMINAL_ID: 't7' }, '/w').usage, /conv needs a verb: fork/);
  assert.deepStrictEqual(format('conv.fork', { tab: 'am-1', terminal: 't12', space: 'sp1', from: 't7' }), { out: ['t12'] });
});

// ---- the routes ----
let t, bin, A, B;
const line = (o) => JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\n';
const status = (n) => (e) => e.status === n;
const maps = (m) => fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify(m));
const term = (terminal) => t.hc.call('terminal.get', { terminal });
const docSpace = async (id) => (await t.hc.call('doc.get', { name: 'herdr-app' })).value.spaces.find((s) => s.id === id);

test.before(async () => {
  // Stand-ins on the scratch core's PATH: a fork starts no real agent.
  bin = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bin-'));
  for (const name of ['claude', 'codex', 'agy']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
  [A, B] = t.spaces;
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(bin, { recursive: true, force: true }); });

test('conv/fork opens a tab in the same space and folder, running the agent\'s fork command, named after the original', async () => {
  const from = A.tabs[0].terminal;
  const file = path.join(t.folder, `${CLAUDE_ID}.jsonl`);
  fs.writeFileSync(file, line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'pack the crates' } })
    + line({ type: 'assistant', uuid: 'a1', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Packed 12 crates.' }] } }));
  maps({ [from]: { path: file, kind: 'claude-code' } });
  await t.api('/api/tab/rename', { space: A.id, tab: A.tabs[0].id, name: '🚀 lead' });
  assert.deepStrictEqual(await t.get(`/api/conv/fork?terminal=${from}`), { ok: true });

  const acts = [];
  const ws = new WebSocket(`${t.url.replace('http', 'ws')}/live`, { headers: t.auth });
  ws.on('message', (m) => { const o = JSON.parse(m); if (o.type === 'act') acts.push(o.act); });
  await new Promise((ok) => ws.once('open', ok));
  const before = await term(from);
  const made = await t.api('/api/conv/fork', { terminal: from });
  assert.match(made.tab, /^am-[0-9a-f-]{36}$/);
  assert.deepStrictEqual([made.space, made.from, made.name], [A.id, from, '🚀 lead (fork)']);
  assert.notStrictEqual(made.terminal, from);

  const got = await term(made.terminal);
  assert.deepStrictEqual(got.argv, ['claude', '--resume', CLAUDE_ID, '--fork-session', '--model', 'claude-opus-5-5']);
  assert.deepStrictEqual([got.state, got.cwd, got.parent], ['live', t.folder, null]);
  assert.deepStrictEqual(got.labels, { 'herdr.space': A.id, 'herdr.tab': made.tab, where: '📦 Export / 3' });
  const tabs = (await docSpace(A.id)).tabs;
  assert.deepStrictEqual(tabs.map((x) => x.id), [A.tabs[0].id, A.tabs[1].id, made.tab], 'the new tab goes last');
  assert.deepStrictEqual([tabs[2].name, tabs[2].root.children[0].content], ['🚀 lead (fork)', { terminal: made.terminal }]);
  // The original is as it was.
  const after = await term(from);
  assert.deepStrictEqual([after.state, after.argv, after.labels], [before.state, before.argv, before.labels]);
  assert.strictEqual(tabs[0].name, '🚀 lead');

  for (let i = 0; i < 50 && !acts.some((a) => a.kind === 'conv.fork'); i++) await new Promise((ok) => setTimeout(ok, 50));
  ws.close();
  assert.deepStrictEqual(acts.find((a) => a.kind === 'conv.fork'), { kind: 'conv.fork', space: A.id, by: 'user', from, tab: made.tab, terminal: made.terminal });
  const conv = (await t.get('/api/state')).spaces.find((s) => s.id === A.id).convs.find((c) => c.address === made.terminal);
  assert.deepStrictEqual([conv.tab, conv.title], [made.tab, '🚀 lead (fork)']);
  await t.api('/api/tab/close', { space: A.id, tab: made.tab });
});

test('conv/fork of a Codex conversation runs codex fork with the rollout\'s own id; an unnamed original gives an unnamed tab', async () => {
  const from = B.tabs[0].terminal;
  const file = path.join(t.folder, 'rollout-2026-03-04T10-11-12-c0ffee00-1111-4222-8333-444455556666.jsonl');
  fs.writeFileSync(file, line({ type: 'session_meta', payload: { id: CODEX_ID, cwd: t.folder } }));
  maps({ [from]: { path: file, kind: 'codex' } });
  const made = await t.api('/api/conv/fork', { terminal: from, by: A.tabs[1].terminal });
  assert.strictEqual(made.name, '');
  assert.strictEqual(made.space, B.id);
  assert.deepStrictEqual((await term(made.terminal)).argv, ['codex', 'fork', CODEX_ID]);
  assert.strictEqual((await docSpace(B.id)).tabs.length, 2);
  await t.api('/api/tab/close', { space: B.id, tab: made.tab });
});

test('what cannot be forked is refused with its reason and starts nothing', async () => {
  const [one, two] = A.tabs.map((x) => x.terminal);
  const count = async () => (await t.hc.call('terminal.list', {})).terminals.length;
  const n = await count();
  const refused = async (terminal, reason, hide) => {
    assert.deepStrictEqual(await t.get(`/api/conv/fork?terminal=${terminal}`), { ok: false, reason, ...(hide ? { hide: true } : {}) });
    await assert.rejects(t.api('/api/conv/fork', { terminal }), (e) => e.status === 409 && e.message === reason);
  };
  // A shell: no agent's conversation.
  maps({});
  await refused(two, 'Only an agent\'s conversation can be forked.', true);
  // An agent that has written no transcript yet.
  maps({ [one]: { path: null, kind: 'claude-code' }, [two]: { path: null, kind: 'codex' } });
  await refused(one, 'Nothing to fork yet: send a first message.');
  await refused(two, 'Nothing to fork yet: send a first message.');
  // Antigravity has no fork.
  maps({ [one]: { path: path.join(t.folder, 'agy.jsonl'), kind: 'antigravity' } });
  await refused(one, 'Antigravity cannot fork a conversation.', true);
  // A transcript whose name is no session.
  maps({ [one]: { path: path.join(t.folder, 'notes.jsonl'), kind: 'claude-code' } });
  await refused(one, 'Could not tell which Claude Code session this is.');
  // A conversation in no space has nowhere to put a tab.
  const loose = await t.hc.call('terminal.run', { argv: ['bash', '--norc', '--noprofile'], cwd: t.folder, no_parent: true });
  try {
    for (let i = 0; i < 100 && !(await t.get('/api/state')).loose.some((c) => c.address === loose.address); i++) await new Promise((ok) => setTimeout(ok, 50));
    maps({ [loose.address]: { path: path.join(t.folder, `${CLAUDE_ID}.jsonl`), kind: 'claude-code' } });
    await refused(loose.address, 'This conversation is in no space.');
  } finally { await t.hc.call('terminal.kill', { terminal: loose.address }).catch(() => {}); }

  await assert.rejects(t.api('/api/conv/fork', { terminal: 'tnope' }), status(404));
  await assert.rejects(t.get('/api/conv/fork?terminal=tnope'), status(404));
  await assert.rejects(t.api('/api/conv/fork', {}), status(400));
  assert.strictEqual((await docSpace(A.id)).tabs.length, 2);
  assert.strictEqual(await count(), n - 0, 'no terminal was started');
});
