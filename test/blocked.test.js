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

test('an agent on its own setup: the first-run and sign-in screens of Claude and Codex, and no ordinary screen', () => {
  const setup = (s, agent) => B.setup({ screen: screen(s), agent });
  const theme = setup('claude-setup-theme', 'claude-code');
  assert.deepEqual([theme.kind, theme.title, theme.options], ['setup', 'Claude is waiting for you in the terminal', []]);
  assert.match(theme.body, /first-run setup.*text style/);
  assert.match(setup('claude-setup-login', 'claude-code').body, /how you want to sign in/);
  assert.match(setup('claude-setup-signin', 'claude-code').body, /open the link it shows, then paste the code/);
  const codex = setup('codex-setup-signin', 'codex');
  assert.equal(codex.title, 'Codex is waiting for you in the terminal');
  assert.match(codex.body, /how you want to sign in/);
  assert.match(setup('codex-trust', 'codex').body, /trust this folder/, 'Codex asks it before it reports anything');
  // The same words where they are not the screen's own line, an agent at its prompt, a menu of its work, a shell.
  for (const [s, agent] of [['claude-ready', 'claude-code'], ['claude-bash', 'claude-code'], ['claude-ask', 'claude-code'], ['codex-exec', 'codex'], ['unknown', 'claude-code']]) assert.equal(setup(s, agent), null, s);
  assert.equal(setup('claude-setup-theme', 'bash'), null, 'only an agent has a setup');
  // What scrolled by is not what is on screen.
  assert.equal(B.setup({ screen: screen('claude-setup-login') + '\n'.repeat(3) + 'ready\n'.repeat(70), agent: 'claude-code' }), null);
  // Read only while the agent has said nothing: any status ends it.
  assert.deepEqual([B.maySetup('claude-code', null), B.maySetup('codex', undefined), B.maySetup('claude-code', 'idle'), B.maySetup('bash', null)], [true, true, false, false]);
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

// ---------- Antigravity CLI ----------
test('agy permission to run a command: the transcript names it; "No, cancel" takes words through tab', () => {
  const c = card('agy-run', 'antigravity', 'agy-run');
  assert.equal(c.title, 'Permission to run a command');
  assert.equal(c.body, 'Antigravity wants to run, in');
  assert.equal(c.cmd, 'git tag v1.4.0 && touch notes.md');
  assert.equal(c.where, '/home/dev/repos/devbot');
  assert.deepEqual(labels(c), ['Yes, run command', "Yes, and always allow in this conversation for commands that start with 'git tag'", "Yes, and always allow for commands that start with 'git tag' (Persist to settings.json)", 'No, cancel']);
  assert.deepEqual(c.options.map((o) => o.free), [false, false, false, true]);
  assert.equal(c.options.find((o) => o.primary).label, 'Yes, run command');
  const menu = B.parseMenu(screen('agy-run'));
  assert.equal(B.freeMode(menu, menu.rows[3], 'antigravity'), 'amend', 'agy says "tab Amend"');
  // Without a transcript the screen and hc's message still make a card.
  const bare = card('agy-run', 'antigravity', null, { status: { kind: 'permission', msg: 'Approve Bash: git tag v1.4.0 && touch notes.md' } });
  assert.deepEqual([bare.title, bare.body, bare.options.length], ['Run this command?', 'Approve Bash: git tag v1.4.0 && touch notes.md', 4]);
});

test('agy: after tab the row reads "No, and tell Antigravity CLI what…" and is the field itself', () => {
  const menu = B.parseMenu(screen('agy-amend'));
  assert.deepEqual(menu.rows.map((r) => r.sel), [false, false, false, true]);
  assert.equal(menu.rows[3].label, 'No, and tell Antigravity CLI what to do differently');
  assert.equal(B.freeMode(menu, menu.rows[3], 'antigravity'), 'inline');
  assert.equal(B.freeMode(menu, menu.rows[0], 'antigravity'), null);
});

test('agy: two calls in one reply, asked about the second first: the card is the one on screen', () => {
  assert.deepEqual(pending('agy-two', 'antigravity').calls.map((c) => c.args.CommandLine), ['node --version', 'npm --version']);
  const c = card('agy-two', 'antigravity', 'agy-two');
  assert.deepEqual([c.title, c.cmd], ['Permission to run a command', 'npm --version']);
});

test('agy ask_question: the question from the transcript, the rows from the screen, and Write-in in its two states', () => {
  const c = card('agy-ask', 'antigravity', 'agy-ask', { status: { kind: 'question', msg: 'Which colour for the button?' } });
  assert.deepEqual([c.kind, c.title, c.body], ['question', 'Which colour for the button?', null]);
  assert.deepEqual(c.options.map((o) => [o.id, o.free, o.primary]), [['1. Red', false, true], ['2. Blue', false, false], ['3. Write-in...', true, false]]);
  const closed = B.parseMenu(screen('agy-ask'));
  assert.equal(B.freeMode(closed, closed.rows[2], 'antigravity'), 'open', 'Enter on the row opens the field');
  const on = B.parseMenu(screen('agy-ask-writein'));
  assert.equal(B.freeMode(on, on.rows[2], 'antigravity'), 'open');
  const open = B.parseMenu(screen('agy-ask-open'));
  assert.deepEqual(open.rows.map((r) => r.label), ['Red', 'Blue', 'Write-in...']);
  assert.equal(B.freeMode(open, open.rows[2], 'antigravity'), 'inline', 'the field is open: the words go straight in');
  // The screen alone: agy's own prompt line.
  assert.equal(card('agy-ask', 'antigravity').title, 'Question 1/1: Which colour for the button?');
});

test('agy folder trust: an unnumbered menu marked with ">", and its own wording', () => {
  const c = card('agy-trust', 'antigravity', null, { status: { kind: 'permission', msg: 'Trust this folder?' } });
  assert.equal(c.title, 'Trust this folder?');
  assert.equal(c.body, 'Antigravity asks before it works in a folder it has not seen. Folder:');
  assert.equal(c.where, '/home/dev/repos/devbot');
  assert.deepEqual(c.options.map((o) => [o.id, o.primary]), [['1. Yes, I trust this folder', true], ['2. No, exit', false]]);
});

test('agy: what waits in the transcript, and what does not', () => {
  assert.equal(pending('agy-done', 'antigravity'), null, 'the call has its step');
  assert.deepEqual(pending('agy-run', 'antigravity').calls.map((c) => c.name), ['run_command'], 'only the last reply\'s call waits');
  assert.equal(pending('agy-ask', 'antigravity').calls[0].args.questions[0].question, 'Which colour for the button?', 'an API error line is not a step of the call');
  assert.equal(B.pendingOf({ path: path.join(F, 'missing.jsonl'), kind: 'antigravity' }), null);
  assert.equal(B.agyPending([null, 4, 'x', { type: 'PLANNER_RESPONSE', tool_calls: 'odd' }, { type: 'PLANNER_RESPONSE', tool_calls: [null, { name: 7, args: 'ls' }] }]).calls[0].name, '7');
  // A pending command while the screen asks something else: the transcript is not trusted.
  const c = card('agy-ask', 'antigravity', 'agy-run');
  assert.equal(c.title, 'Question 1/1: Which colour for the button?');
  // A quoted line or the prompt box in the scrollback is not a menu.
  assert.equal(B.parseMenu('> Tag the release\n\n  Tagged v1.4.0.\n\n────\n>\n────\n? for shortcuts            Gemini Hydrogen · low'), null);
  assert.equal(B.parseMenu('  Summary:\n> first quoted line\n  second line\n\n────\n>\n────\n? for shortcuts'), null);
});

test('agy routes: a pick, words through tab, a write-in through Enter, and the trust question', { timeout: 60000 }, async (t) => {
  // The stand-in runs under the name `agy`, so the terminal is an Antigravity one to the server.
  const bin = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'am-agy-'));
  const agy = path.join(bin, 'agy');
  fs.copyFileSync(path.join(F, 'fake-agy.js'), agy);
  fs.chmodSync(agy, 0o755);
  const s = await boot({ spaces: [{ name: 'Agy', tabs: 1, argv: [process.execPath, agy] }] });
  t.after(() => s.stop());
  const term = s.spaces[0].tabs[0].terminal;
  const read = async () => (await s.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await sleep(100); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const start = async (n = 0) => {
    await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+r', ...Array(n).fill('x')] });
    await until([/Run this command\?[^]*> 1\. Yes, run command/, /Which colour[^]*> 1\. Red/, /> Yes, I trust this folder/][n]);
  };
  const post = (body) => fetch(s.url + '/api/blocked/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const cardNow = async () => (await s.get(`/api/blocked?t=${term}`)).card;
  fs.writeFileSync(path.join(s.stateDir, 'test-transcripts.json'), JSON.stringify({ [term]: { path: path.join(F, 'agy-ask.jsonl'), kind: 'antigravity' } }));

  await start();
  // hc names a terminal's foreground program a moment after it starts; each status call lists the terminals again.
  let agent = null;
  for (let i = 0; i < 50 && agent !== 'antigravity'; i++) {
    await s.api('/api/test/status', { terminal: term, status: 'blocked' });
    agent = (await s.get('/api/state')).spaces[0].convs[0].agent;
    if (!agent) await sleep(100);
  }
  assert.equal(agent, 'antigravity');
  let c = await cardNow();
  assert.equal(c.title, 'Run this command?');
  assert.deepEqual(c.options.map((o) => [o.n, o.free]), [[1, false], [2, false], [3, true]]);

  // A tap on 2: down once, seen to land, then enter.
  let r = await post({ t: term, option: c.options[1].id });
  assert.equal(r.status, 200, await r.text());
  await until(/picked: Yes, and always allow in this conversation/);

  // "No, cancel" with words: down twice, tab, the field seen open, then the words and enter.
  await start();
  r = await post({ t: term, option: '3. No, cancel' });
  assert.equal(r.status, 400, 'a free-text option needs words');
  r = await post({ t: term, option: '3. No, cancel', text: 'run only the unit tests' });
  assert.equal(r.status, 200, await r.text());
  await until(/told: run only the unit tests/);

  // The question: its title from the transcript; Write-in is Enter, the field seen open, then the words.
  await start(1);
  c = await cardNow();
  assert.deepEqual([c.kind, c.title], ['question', 'Which colour for the button?']);
  assert.deepEqual(c.options.map((o) => o.id), ['1. Red', '2. Blue', '3. Write-in...']);
  r = await post({ t: term, option: '3. Write-in...' });
  assert.equal(r.status, 400);
  r = await post({ t: term, option: '3. Write-in...', text: 'Teal' });
  assert.equal(r.status, 200, await r.text());
  await until(/wrote: Teal/);
  // Left with the field already open, the same row takes the words at once.
  await start(1);
  await s.hc.call('terminal.keys', { terminal: term, keys: ['down', 'down', 'enter'] });
  await until(/Your answer:/);
  r = await post({ t: term, option: '3. Write-in...', text: 'Plum' });
  assert.equal(r.status, 200, await r.text());
  await until(/wrote: Plum/);
  await start(1);
  r = await post({ t: term, option: '2. Blue' });
  assert.equal(r.status, 200, await r.text());
  await until(/picked: Blue/);

  // The folder's trust question: no numbers, and "No, exit" is one down.
  await start(2);
  c = await cardNow();
  assert.deepEqual([c.title, c.where], ['Trust this folder?', '/home/dev/repos/devbot']);
  r = await post({ t: term, option: '2. No, exit' });
  assert.equal(r.status, 200, await r.text());
  await until(/picked: No, exit/);
  await s.api('/api/test/status', { terminal: term, status: null });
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
  // The stand-in is the terminal's program. No shell: nothing waits on a .bashrc, and no command is typed.
  const s = await boot({ spaces: [{ name: 'Blk', tabs: 1, argv: [process.execPath, path.join(F, 'fake-tui.js')] }] });
  t.after(() => s.stop());
  const term = s.spaces[0].tabs[0].terminal;
  const read = async () => (await s.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await sleep(100); } assert.fail(`screen never matched ${re}:\n${x}`); };
  // ctrl+r: the first question again, whatever it shows now.
  const start = async () => {
    await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+r'] });
    await until(/Do you want to proceed\?[^]*❯ 1\. Yes/);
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

  // "No" with words: down twice, tab, then the words and enter.
  await start();
  r = await post({ t: term, option: '3. No' });
  assert.equal(r.status, 400, 'a free-text option needs words');
  r = await post({ t: term, option: '3. No', text: 'run only the unit tests' });
  assert.equal(r.status, 200, await r.text());
  await until(/told: run only the unit tests/);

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
  await s.api('/api/test/status', { terminal: term, status: null });
});

test('routes: an agent on its setup reports no status and still gets a card, on GET and on the live socket, until it leaves the setup or reports', { timeout: 60000 }, async (t) => {
  const WebSocket = require('ws');
  const run = (name, fixture) => [process.execPath, path.join(F, 'fake-setup.js'), name, fixture];
  const s = await boot({ spaces: [{ name: 'Claude', tabs: 1, argv: run('claude', 'claude-setup-login') }, { name: 'Codex', tabs: 1, argv: run('codex', 'codex-setup-signin') }, { name: 'Other', tabs: 1, argv: run('other', 'claude-setup-login') }] });
  t.after(() => s.stop());
  const [claude, codex, other] = s.spaces.map((sp) => sp.tabs[0].terminal);
  const until = async (term, re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = (await s.hc.call('terminal.read', { terminal: term })).text; if (re.test(x)) return x; await sleep(100); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const card = async (term) => (await s.get(`/api/blocked?t=${term}`)).card;
  await until(claude, /Select login method:/);
  await until(codex, /Sign in with ChatGPT/);
  await until(other, /Select login method:/);

  // hc learns what a terminal runs a moment after it starts: until then it is not known to be an agent.
  const soon = async (term) => { for (let i = 0; i < 80; i++) { const c = await card(term); if (c) return c; await sleep(100); } assert.fail(`no card for ${term}`); };
  const c = await soon(claude);
  assert.deepEqual([c.t, c.kind, c.title, c.options], [claude, 'setup', 'Claude is waiting for you in the terminal', []]);
  assert.match(c.body, /how you want to sign in/);
  assert.equal((await soon(codex)).title, 'Codex is waiting for you in the terminal');
  assert.match((await s.hc.call('terminal.get', { terminal: other })).foreground.argv.join(' '), / other /);
  assert.equal(await card(other), null, 'the same screen in a program that is no agent');
  // Nothing is answered from the card: the terminal is not blocked.
  const refused = await fetch(s.url + '/api/blocked/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: claude, option: '1. Claude account with subscription · Individual, Team, or Enterprise' }) });
  assert.equal(refused.status, 409);
  await until(claude, /❯ 1\. Claude account/);

  // A page watching the conversation is told, and told again when the setup is left.
  const ws = new WebSocket(`${s.url.replace('http', 'ws')}/live`, { headers: s.auth });
  t.after(() => ws.close());
  const pushed = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'blocked') pushed.push(m); });
  await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
  ws.send(JSON.stringify({ type: 'watch', t: claude }));
  const last = async (test, what) => { for (let i = 0; i < 80; i++) { const m = pushed[pushed.length - 1]; if (m && test(m)) return m; await sleep(100); } assert.fail(`${what}: ${JSON.stringify(pushed)}`); };
  const first = await last((m) => m.card && m.card.kind === 'setup', 'the setup card is pushed');
  assert.deepEqual([first.t, first.card.title], [claude, 'Claude is waiting for you in the terminal']);
  await s.hc.call('terminal.keys', { terminal: claude, keys: ['enter'] });
  await until(claude, /ready/);
  await last((m) => m.card === null, 'the card goes when the setup is left');
  assert.equal(await card(claude), null);

  // Back on the setup, then the agent reports a status: it is past its setup, whatever the screen still shows.
  await s.hc.call('terminal.keys', { terminal: claude, keys: ['ctrl+r'] });
  await until(claude, /Select login method:/);
  await last((m) => m.card && m.card.kind === 'setup', 'the setup card is pushed again');
  await s.api('/api/test/status', { terminal: claude, status: 'idle' });
  await last((m) => m.card === null, 'a status ends it');
  assert.equal(await card(claude), null);
});
