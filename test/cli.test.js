const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { parse, format } = require('../lib/cli');
const { boot } = require('./helpers/core');

const BIN = path.join(__dirname, '..', 'bin', 'aimeros');
const T = { HC_TERMINAL_ID: 't7' };
const NO_SPACE = 'aimeros: no space: run inside herdr or pass --space';

// ---- parse: every line of the grammar ----
test('pane open: a URL goes as it is, with title and background', () => {
  assert.deepStrictEqual(parse(['pane', 'open', 'https://example.com/a', '--title', 'Example', '--background'], T, '/w'), {
    verb: 'pane.open', json: false, method: 'POST', path: '/api/pane/open',
    body: { terminal: 't7', target: 'https://example.com/a', title: 'Example', background: true },
  });
});

test('pane open: a relative path is resolved against the cwd, an absolute one is kept', () => {
  assert.strictEqual(parse(['pane', 'open', 'docs/status.html'], T, '/repo/x').body.target, '/repo/x/docs/status.html');
  assert.strictEqual(parse(['pane', 'open', '../y/plan.md'], T, '/repo/x').body.target, '/repo/y/plan.md');
  assert.strictEqual(parse(['pane', 'open', '/abs/plan.md'], T, '/repo/x').body.target, '/abs/plan.md');
  assert.deepStrictEqual(parse(['pane', 'open', 'a.md'], T, '/w').body, { terminal: 't7', target: '/w/a.md' });
});

test('pane list, switch, close', () => {
  assert.deepStrictEqual(parse(['pane', 'list'], T, '/w'), { verb: 'pane.list', json: false, method: 'GET', path: '/api/pane/list?terminal=t7' });
  assert.strictEqual(parse(['pane', 'list', '--json'], T, '/w').json, true);
  assert.deepStrictEqual(parse(['pane', 'switch', 'plan.md'], T, '/w'), {
    verb: 'pane.switch', json: false, method: 'POST', path: '/api/pane/switch', body: { terminal: 't7', pane: 'plan.md' },
  });
  assert.deepStrictEqual(parse(['pane', 'close', 'p3k9x2'], T, '/w'), {
    verb: 'pane.close', json: false, method: 'POST', path: '/api/pane/close', body: { terminal: 't7', pane: 'p3k9x2' },
  });
});

test('space show', () => {
  assert.deepStrictEqual(parse(['space', 'show', '--json'], T, '/w'), { verb: 'space.show', json: true, method: 'GET', path: '/api/space/show?terminal=t7' });
});

test('say: to this terminal, or to --to, with dashes left in the text', () => {
  assert.deepStrictEqual(parse(['say', 'Blocked:', 'which', 'bucket?'], T, '/w'), {
    verb: 'say', method: 'POST', path: '/api/say', body: { to: 't7', text: 'Blocked: which bucket?' },
  });
  assert.deepStrictEqual(parse(['say', '--force is on', '--to', 't9'], T, '/w').body, { to: 't9', text: '--force is on' });
  assert.match(parse(['say', 'hi'], {}, '/w').usage, /no terminal/);
  assert.match(parse(['say'], T, '/w').usage, /usage:/);
});

test('--skill and skill install are local', () => {
  assert.deepStrictEqual(parse(['--skill'], {}, '/w'), { local: 'skill' });
  assert.deepStrictEqual(parse(['skill', 'install'], { HOME: '/home/x' }, '/w'), { local: 'install', dir: '/home/x/.claude/skills' });
  assert.deepStrictEqual(parse(['skill', 'install', '--dir', 'skills'], { HOME: '/home/x' }, '/w'), { local: 'install', dir: '/w/skills' });
});

test('--space beats $AIMEROS_SPACE, which beats $HC_TERMINAL_ID', () => {
  const env = { HC_TERMINAL_ID: 't7', AIMEROS_SPACE: 'Review' };
  assert.deepStrictEqual(parse(['pane', 'close', 'x', '--space', 'Export'], env, '/w').body, { space: 'Export', pane: 'x' });
  assert.deepStrictEqual(parse(['pane', 'close', 'x'], env, '/w').body, { space: 'Review', pane: 'x' });
  assert.strictEqual(parse(['pane', 'list', '--space', '📦 Export'], env, '/w').path, `/api/pane/list?space=${encodeURIComponent('📦').replace(/%20/g, '+')}+Export`);
  assert.strictEqual(parse(['space', 'show'], env, '/w').path, '/api/space/show?space=Review');
});

test('no space: every space-scoped line is a usage error outside herdr', () => {
  for (const argv of [['pane', 'open', 'a.md'], ['pane', 'list'], ['pane', 'switch', 'a'], ['pane', 'close', 'a'],
    ['space', 'show']]) {
    assert.deepStrictEqual(parse(argv, {}, '/w'), { usage: NO_SPACE }, argv.join(' '));
  }
});

test('anything outside the grammar is a usage error', () => {
  for (const argv of [['pane'], ['pane', 'open'], ['pane', 'open', 'a', 'b'], ['pane', 'list', 'x'], ['space', 'aim'], ['space', 'aim', 'set', 'x'],
    ['space', 'frob'], ['Frob'], ['--frob'], ['pane', 'list', '--frob'], ['pane', 'open', 'a.md', '--title']]) {
    assert.match(parse(argv, T, '/w').usage || '', /usage:/, argv.join(' '));
  }
  // A first word that is no command of aimeros may be a plugin's: the server says (test/plugins.test.js), and
  // when no plugin owns it the command ends as a usage error all the same.
  assert.strictEqual(parse(['frob'], T, '/w').verb, 'plugin.cli');
});

test('format: pane list marks the active pane, space show reads top down', () => {
  const panes = [
    { id: 'p1', kind: 'md', title: 'plan.md', path: '/w/plan.md', url: null },
    { id: 'p2', kind: 'url', title: 'Example', path: null, url: 'https://example.com' },
  ];
  assert.deepStrictEqual(format('pane.list', { active: 'p2', panes }).out, ['  p1  md  plan.md  /w/plan.md', '* p2  url  Example  https://example.com']);
  assert.deepStrictEqual(format('pane.list', { active: null, panes: [] }), { out: [], note: 'no panes open' });
  assert.deepStrictEqual(format('space.show', {
    id: 'sp1', name: '📦 Export', folder: '/w', active: 'p1', panes,
    tabs: [{ id: 'tb1', name: '', terminal: 't1' }, { id: 'tb2', name: 'old', terminal: 't2' }],
    convs: [
      { address: 't1', tab: 'tb1', depth: 0, agent: 'claude-code', status: 'working', title: 'lead' },
      { address: 't4', tab: null, depth: 1, agent: null, status: null, title: 'bench' },
    ],
  }).out, [
    'space: 📦 Export', 'id: sp1', 'folder: /w', 'tabs:',
    '  t1  claude-code  working  lead', '    t4  shell  -  bench', '  t2  -  finished  old',
    'panes:', '  * p1  md  plan.md  /w/plan.md', '    p2  url  Example  https://example.com',
  ]);
});

// ---- bin/aimeros as a child, against a real server on a scratch core ----
let t, A, B, cwd, env;
const run = (args, opts = {}) => new Promise((ok) => {
  execFile(process.execPath, [BIN, ...args], { cwd: opts.cwd || cwd, env: opts.env || env }, (err, stdout, stderr) => {
    ok({ code: err ? err.code : 0, out: stdout.trim(), err: stderr.trim() });
  });
});
const space = async (id) => (await t.get('/api/state')).spaces.find((s) => s.id === id);

test.before(async () => {
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  [A, B] = t.spaces;
  fs.mkdirSync(path.join(t.folder, 'proj', 'docs'), { recursive: true });
  // The real path: it is what the child's process.cwd() answers, and on macOS /tmp is a link to /private/tmp.
  cwd = fs.realpathSync(path.join(t.folder, 'proj'));
  fs.writeFileSync(path.join(cwd, 'docs', 'status.html'), '<h1>status</h1>\n');
  fs.writeFileSync(path.join(cwd, 'plan.md'), '# plan\n');
  env = { ...t.env, HC_TERMINAL_ID: A.tabs[0].terminal };
});
test.after(async () => { await t.stop(); });

test('pane open on a relative path prints an id, and the pane is in the terminal\'s space', async () => {
  const r = await run(['pane', 'open', 'docs/status.html']);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /^p[a-z0-9]{6}$/);
  const sp = await space(A.id);
  assert.deepStrictEqual(sp.panes.map((p) => [p.id, p.kind, p.path, p.by]), [[r.out, 'html', path.join(cwd, 'docs', 'status.html'), A.tabs[0].terminal]]);
  assert.strictEqual(sp.active, r.out);
  assert.deepStrictEqual((await space(B.id)).panes, []);
});

test('pane list marks the active pane; --background leaves it; switch moves it', async () => {
  const first = (await space(A.id)).panes[0].id;
  const bg = await run(['pane', 'open', 'plan.md', '--title', 'The plan', '--background']);
  assert.strictEqual(bg.code, 0, bg.err);
  const list = await run(['pane', 'list']);
  assert.deepStrictEqual(list.out.split('\n'), [
    `* ${first}  html  status.html  ${path.join(cwd, 'docs', 'status.html')}`,
    `  ${bg.out}  md  The plan  ${path.join(cwd, 'plan.md')}`,
  ]);
  const sw = await run(['pane', 'switch', 'The plan']);
  assert.deepStrictEqual([sw.code, sw.out], [0, `switched to ${bg.out}`]);
  assert.strictEqual((await space(A.id)).active, bg.out);
  const json = JSON.parse((await run(['pane', 'list', '--json'])).out);
  assert.deepStrictEqual([json.space, json.active, json.panes.length], [A.id, bg.out, 2]);
});

test('pane close by title removes it; an unknown pane exits 1 with the server\'s reason', async () => {
  const id = (await space(A.id)).panes.find((p) => p.title === 'The plan').id;
  const r = await run(['pane', 'close', 'The plan']);
  assert.deepStrictEqual([r.code, r.out], [0, `closed ${id}`]);
  assert.deepStrictEqual((await space(A.id)).panes.map((p) => p.title), ['status.html']);
  const miss = await run(['pane', 'close', 'The plan']);
  assert.deepStrictEqual([miss.code, miss.out, miss.err], [1, '', 'aimeros: no pane "The plan" in this space']);
});

test('--space and $AIMEROS_SPACE send the pane to the space they name', async () => {
  const r = await run(['pane', 'open', 'plan.md', '--space', 'review']);
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual((await space(B.id)).panes.map((p) => p.id), [r.out]);
  const viaEnv = await run(['pane', 'close', r.out], { env: { ...env, AIMEROS_SPACE: B.id } });
  assert.strictEqual(viaEnv.code, 0, viaEnv.err);
  assert.deepStrictEqual((await space(B.id)).panes, []);
});

test('space show prints the space', async () => {
  const show = (await run(['space', 'show'])).out.split('\n');
  assert.deepStrictEqual(show.slice(0, 4), ['space: 📦 Export', `id: ${A.id}`, `folder: ${t.folder}`, 'tabs:']);
  assert.ok(show[4].startsWith(`  ${A.tabs[0].terminal}  shell  `), show[4]);
  assert.match(show[show.length - 1], /^ {2}\* p[a-z0-9]{6} {2}html {2}status\.html {2}/);
  assert.strictEqual(JSON.parse((await run(['space', 'show', '--json'])).out).id, A.id);
});

test('say still posts', async () => {
  const r = await run(['say', 'T5', 'says hi']);
  assert.deepStrictEqual([r.code, r.out], [0, `said to ${A.tabs[0].terminal}`]);
  const says = fs.readFileSync(path.join(t.stateDir, 'say.jsonl'), 'utf8');
  assert.match(says, /T5 says hi/);
});

test('outside herdr with no --space: exit 2 and the no-space line', async () => {
  const bare = { ...t.env };
  for (const k of Object.keys(bare)) if (k.startsWith('HC_TERMINAL') || k === 'AIMEROS_SPACE') delete bare[k];
  const r = await run(['pane', 'list'], { env: bare });
  assert.deepStrictEqual([r.code, r.out, r.err], [2, '', 'aimeros: no space: run inside herdr or pass --space']);
});

test('--skill prints the manual, and the manual covers every verb', async () => {
  const r = await run(['--skill'], { env: {} });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out, fs.readFileSync(path.join(__dirname, '..', 'docs', 'agents.md'), 'utf8').trim());
  for (const verb of ['pane open', 'pane list', 'pane switch', 'pane close', 'space show',
    'aimeros say', 'skill install', '--background', '--title', '--space', '--json', '--to', '--dir']) {
    assert.ok(r.out.includes(verb), `the manual does not mention ${verb}`);
  }
});

test('skill install --dir writes <dir>/aimeros/SKILL.md', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-skill-'));
  try {
    // No server answers (a closed port, never the user's own AimerOS): only the core skill is written.
    const r = await run(['skill', 'install', '--dir', dir], { env: { AIMEROS_URL: 'http://127.0.0.1:9' } });
    const to = path.join(dir, 'aimeros', 'SKILL.md');
    assert.deepStrictEqual([r.code, r.out], [0, to]);
    assert.deepStrictEqual(fs.readdirSync(dir), ['aimeros']);
    const text = fs.readFileSync(to, 'utf8');
    assert.match(text, /^---\nname: aimeros\ndescription: .+\n---\n/);
    assert.match(text, /aimeros --skill/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a server with no pane routes: exit 1 and "does not know panes yet"; one that is down: exit 1', async () => {
  // The old server's answer to a path it has no route for.
  const old = http.createServer((req, res) => { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not found"}'); });
  await new Promise((r) => old.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${old.address().port}`;
  try {
    for (const args of [['pane', 'list'], ['pane', 'open', 'plan.md'], ['space', 'show']]) {
      const r = await run(args, { env: { ...env, AIMEROS_URL: url } });
      assert.deepStrictEqual([r.code, r.out, r.err], [1, '', `aimeros: this server does not know panes yet (${url})`], args.join(' '));
    }
  } finally {
    await new Promise((r) => old.close(r));
  }
  const down = await run(['pane', 'list'], { env: { ...env, AIMEROS_URL: url } });
  assert.strictEqual(down.code, 1);
  assert.match(down.err, new RegExp(`^aimeros: cannot reach ${url}: `));
});

test('schedule: ls is global; run, pause, resume and runs name a schedule, with the space as a tie-break', () => {
  assert.deepStrictEqual(parse(['schedule', 'ls'], {}, '/w'), { verb: 'schedule.ls', json: false, method: 'GET', path: '/api/schedules' });
  assert.deepStrictEqual(parse(['schedule', 'run', 'backup'], T, '/w'), { verb: 'schedule.run', json: false, method: 'POST', path: '/api/schedule/run', body: { terminal: 't7', schedule: 'backup' } });
  assert.deepStrictEqual(parse(['schedule', 'pause', 'backup', '--space', 'Export'], {}, '/w').body, { space: 'Export', schedule: 'backup' });
  assert.deepStrictEqual(parse(['schedule', 'resume', 'backup'], {}, '/w').body, { schedule: 'backup' }, 'no space needed');
  assert.strictEqual(parse(['schedule', 'runs', 'backup', '--json'], T, '/w').path, '/api/schedule/runs?terminal=t7&schedule=backup');
  for (const argv of [['schedule'], ['schedule', 'run'], ['schedule', 'ls', 'x'], ['schedule', 'nuke', 'x'], ['run'], ['run', 'ok']]) {
    assert.match(parse(argv, T, '/w').usage || '', /usage:/, argv.join(' '));
  }
});

test('run fail: the reason as it comes, from the caller\'s terminal', () => {
  assert.deepStrictEqual(parse(['run', 'fail', 'token', '--expired'], T, '/w'), { verb: 'run.fail', method: 'POST', path: '/api/run/fail', body: { terminal: 't7', reason: 'token --expired' } });
  assert.match(parse(['run', 'fail', 'x'], {}, '/w').usage, /no terminal/);
  assert.deepStrictEqual(format('run.fail', { run: 'r1' }), { out: ['marked r1 failed'] });
  assert.deepStrictEqual(format('schedule.ls', { list: [] }), { out: [], note: 'no schedules' });
});

test('pane open schedules: the built-in pane goes as the bare word, not a path', () => {
  assert.deepStrictEqual(parse(['pane', 'open', 'schedules'], T, '/w').body, { terminal: 't7', target: 'schedules' });
  assert.strictEqual(parse(['pane', 'open', './schedules'], T, '/w').body.target, '/w/schedules');
});
