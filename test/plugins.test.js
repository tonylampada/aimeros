// Plugins (lib/plugins.js, lib/routes/plugins.js, docs/plugins.md): the manifest, finding plugins, on and off,
// a backend's routes, view files, pane targets and CLI verbs. The plugins here are made up, in temp folders.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const plugins = require('../lib/plugins');
const { parse, format } = require('../lib/cli');
const { boot } = require('./helpers/core');

const BIN = path.join(__dirname, '..', 'bin', 'aimeros');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'am-plug-'));
const made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// A plugin folder: files is { 'plugin.json': {...} | text, 'views/a.html': text, … }.
function write(root, id, files) {
  const dir = path.join(root, id);
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
  return dir;
}
const BACKEND = `
global.__dice = global.__dice || { loads: 0, disposed: 0 };
global.__dice.loads++;
exports.routes = (router, ctx) => {
  router.get('/roll', ({ query }) => ({ sides: ctx.settings().sides, name: query.name || null, key: ctx.settings().key }));
  router.get('/game/:id/moves/*', ({ params }) => params);
  router.post('/echo', ({ body }) => ({ got: body }));
  router.put('/echo', ({ body }) => ({ put: body }));
  router.delete('/echo', () => {});
  router.get('/refuse', () => { throw ctx.fail(418, 'no tea'); });
  router.get('/data', () => ({ dir: ctx.dataDir }));
  router.get('/exec', async () => ctx.exec(process.execPath, ['-e', 'process.stdout.write("out"); process.exit(3)']));
  router.post('/agent', async ({ body }) => ({ agent: await ctx.agent(body.who) }));
  router.post('/tell', ({ body }) => ctx.tell(body.who, body.text));
};
exports.cli = async (verb, { args, cwd, who }, ctx) => {
  if (verb === 'say') return { out: ['said ' + args.join(' '), 'from ' + cwd] };
  if (verb === 'who') return { out: JSON.stringify({ who, agent: await ctx.agent(who) }) };
  if (verb === 'board') return { open: { view: 'board', params: { game: args[0] }, title: 'Game ' + args[0] }, out: 'opening' };
};
exports.status = (ctx) => ({ ok: false, text: 'needs a dealer', hint: 'dice login' });
exports.dispose = () => { global.__dice.disposed++; };
`;
const DICE = {
  'plugin.json': {
    id: 'dice', name: 'Dice', version: '0.3.0', description: 'Rolls.',
    settings: {
      sides: { type: 'number', label: 'Sides', default: 6 },
      loud: { type: 'boolean', label: 'Loud' },
      colour: { type: 'select', label: 'Colour', options: ['red', { value: 'blue', label: 'Blue' }], default: 'blue' },
      key: { type: 'string', label: 'Key', secret: true },
    },
    contributes: {
      views: { board: { title: 'Board', icon: 'shapes', launcher: true }, sheet: { title: 'Sheet', entry: 'sub/sheet.html', file: true } },
      backend: 'backend.js',
      cli: { command: 'dc', verbs: { board: { view: 'board', args: ['game'] }, sheet: { view: 'sheet', args: ['file'], description: 'A score sheet' }, say: {}, who: {} } },
      skill: 'SKILL.md',
    },
  },
  'views/board.html': '<!doctype html><title>board</title><script src="/assets/aimeros-plugin.js"></script><script src="board.js"></script>',
  'views/board.js': 'window.board = 1;',
  'views/sub/sheet.html': '<!doctype html><title>sheet</title>',
  'backend.js': BACKEND,
  'secret.txt': 'not for the browser',
  'SKILL.md': '---\ndescription: "Roll dice with the user. Use when they want a game of dice."\n---\n\n# Dice\n\n`aimeros dc board <game>` opens the board.\n',
};
function storeIn(dir) { return require('../lib/store').open(dir); }
function manager(files = { dice: DICE }) {
  const root = tmp(), state = tmp(), user = tmp();
  made.push(root, state, user);
  fs.mkdirSync(path.join(root, 'plugins', 'examples'), { recursive: true });
  for (const [id, f] of Object.entries(files)) write(user, id, f);
  const store = storeIn(state);
  const opened = [], told = [];
  const P = plugins.create({
    ROOT: root, STATE: state, store, dir: user, log: { log() {}, warn() {}, error() {} },
    hooks: {
      spaceFor: () => ({ id: 'sp1', name: 'Space', folder: '/w', convs: [] }), openPane: (b) => { opened.push(b); return { id: 'p1', existed: false }; },
      agent: (who) => (who.terminal === 't7' ? { terminal: 't7', title: 'Seven', agent: 'codex', status: 'idle' } : null),
      tell: (who, text) => { told.push([who, text]); return { terminal: who.terminal || 't7' }; },
    },
  });
  return { P, store, root, state, user, opened, told };
}
const url = (q = '') => new URL('http://x/' + q);

// ---------- the manifest ----------
test('validate: a full manifest comes back normalized', () => {
  const dir = write(tmp(), 'dice', DICE);
  made.push(path.dirname(dir));
  const { manifest: m, errors } = plugins.validate(DICE['plugin.json'], dir);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(m.id, 'dice');
  assert.deepStrictEqual(m.settings.sides, { type: 'number', label: 'Sides', description: '', default: 6 });
  assert.strictEqual(m.settings.loud.default, false);
  assert.deepStrictEqual(m.settings.colour.options, [{ value: 'red', label: 'red' }, { value: 'blue', label: 'Blue' }]);
  assert.strictEqual(m.settings.key.secret, true);
  assert.deepStrictEqual(m.views.board, { title: 'Board', entry: 'board.html', icon: 'shapes', description: '', file: false, launcher: true });
  assert.deepStrictEqual(m.views.sheet, { title: 'Sheet', entry: 'sub/sheet.html', icon: null, description: '', file: true, launcher: false });
  assert.strictEqual(m.cli.command, 'dc');
  assert.strictEqual(m.cli.verbs.board.usage, 'aimeros dc board <game>');
  assert.strictEqual(m.backend, 'backend.js');
});

test('validate: what is wrong is said, each thing once', () => {
  const dir = write(tmp(), 'dice', DICE);
  made.push(path.dirname(dir));
  const errs = (patch, at = dir) => plugins.validate({ ...DICE['plugin.json'], ...patch }, at).errors.join(' | ');
  assert.match(errs({ id: 'Dice' }), /id: 2 to 32/);
  assert.match(errs({ id: 'cards' }), /must be its folder's name \("dice"\)/);
  assert.match(errs({ settings: { n: { type: 'date' } } }), /settings\.n\.type/);
  assert.match(errs({ settings: { n: { type: 'number', default: 'many' } } }), /settings\.n\.default: not a number/);
  assert.match(errs({ settings: { n: { type: 'select' } } }), /needs its options/);
  assert.match(errs({ settings: { n: { type: 'number', secret: true } } }), /only a string can be a secret/);
  assert.match(errs({ contributes: { views: { board: { entry: '../backend.js' } } } }), /a path inside the plugin's folder/);
  assert.match(errs({ contributes: { views: { gone: {} } } }), /no such file: views\/gone\.html/);
  assert.match(errs({ contributes: { backend: '/etc/passwd' } }), /a path inside the plugin's folder/);
  assert.match(errs({ contributes: { backend: 'nope.js' } }), /no such file: nope\.js/);
  assert.match(errs({ contributes: { views: { board: {} }, cli: { command: 'pane', verbs: { board: { view: 'board' } } } } }), /"pane" is a command of aimeros itself/);
  assert.match(errs({ contributes: { cli: { verbs: { x: { view: 'nope' } } } } }), /there is no view "nope"/);
  assert.match(errs({ contributes: { cli: { verbs: { x: {} } } } }), /needs a view to open, or a backend/);
  assert.deepStrictEqual(plugins.validate([], dir).errors, ['plugin.json must hold an object']);
  // Without a folder only the shape is checked: a manifest can be read before its files exist.
  assert.deepStrictEqual(plugins.validate(DICE['plugin.json']).errors, []);
});

test('coerce: a setting takes its type or nothing', () => {
  assert.strictEqual(plugins.coerce({ type: 'number' }, '12.5'), 12.5);
  assert.strictEqual(plugins.coerce({ type: 'number' }, ''), undefined);
  assert.strictEqual(plugins.coerce({ type: 'boolean' }, 'true'), true);
  assert.strictEqual(plugins.coerce({ type: 'boolean' }, 1), undefined);
  assert.strictEqual(plugins.coerce({ type: 'select', options: [{ value: 'a' }] }, 'b'), undefined);
  assert.strictEqual(plugins.coerce({ type: 'string' }, 7), undefined);
});

// ---------- finding them ----------
test('discover: built-ins first, a broken manifest is listed, a taken id is refused', () => {
  const a = tmp(), b = tmp();
  made.push(a, b);
  write(a, 'dice', DICE);
  write(a, 'notaplugin', { 'readme.md': 'no manifest here' });
  write(a, 'broken', { 'plugin.json': '{ not json' });
  write(b, 'dice', { 'plugin.json': { id: 'dice', name: 'Other dice' } });
  const found = plugins.discover([{ dir: a, source: 'builtin' }, { dir: path.join(a, 'none'), source: 'example' }, { dir: b, source: 'user' }]);
  assert.deepStrictEqual(found.map((e) => [e.id, e.source, !!e.shadowed]), [['broken', 'builtin', false], ['dice', 'builtin', false], ['dice', 'user', true]]);
  assert.match(found[0].errors[0], /^plugin\.json: /);
  assert.match(found[2].errors[0], /already taken by/);
});

test('a pane target: sorted keys, readable slashes, and back', () => {
  assert.strictEqual(plugins.formatTarget('github', 'pr', { repo: 'o/r', n: 123, gone: null, empty: '' }), 'plugin:github/pr?n=123&repo=o/r');
  assert.strictEqual(plugins.formatTarget('hello', 'hello'), 'plugin:hello/hello');
  assert.deepStrictEqual(plugins.parseTarget('plugin:github/pr?repo=o/r&n=123'), { id: 'github', view: 'pr', params: { repo: 'o/r', n: '123' } });
  const odd = { q: 'a b&c=d+e', f: '/tmp/x y.json' };
  assert.deepStrictEqual(plugins.parseTarget(plugins.formatTarget('a1', 'v', odd)).params, odd);
  for (const bad of ['plugin:github', 'plugin:/pr', 'github/pr', 'plugin:Git/pr', '']) assert.strictEqual(plugins.parseTarget(bad), null);
});

test('matchRoute: exact parts, :names, a last * for the rest', () => {
  const list = [];
  const r = plugins.makeRouter(list);
  r.get('/a/:id', () => 1); r.get('/files/*', () => 2); r.post('/a/:id', () => 3); r.get('/', () => 4);
  assert.deepStrictEqual(plugins.matchRoute(list, 'GET', 'a/7').params, { id: '7' });
  assert.deepStrictEqual(plugins.matchRoute(list, 'GET', 'files/x/y%20z.txt').params, { '*': 'x/y z.txt' });
  assert.strictEqual(plugins.matchRoute(list, 'GET', '').handler(), 4);
  assert.strictEqual(plugins.matchRoute(list, 'POST', 'a/7').handler(), 3);
  assert.strictEqual(plugins.matchRoute(list, 'GET', 'a'), null);
  assert.strictEqual(plugins.matchRoute(list, 'GET', 'a/7/more'), null);
  assert.strictEqual(plugins.matchRoute(list, 'GET', 'a/%E0%A4%A'), null);
  assert.throws(() => r.get('/x'), /router\.get\(path, handler\)/);
});

test('store: plugin.set keeps on and settings apart from what browsers get, and survives a snapshot', () => {
  const { reduce, empty } = require('../lib/store');
  let s = reduce(empty(), { op: 'plugin.set', id: 'dice', on: true });
  assert.deepStrictEqual(s.plugins, { dice: { on: true, settings: {} } });
  s = reduce(s, { op: 'plugin.set', id: 'dice', settings: { key: 'hunter2' } });
  assert.deepStrictEqual(s.plugins.dice, { on: true, settings: { key: 'hunter2' } });
  assert.strictEqual(reduce(s, { op: 'plugin.set', id: 'dice', on: true }), s, 'no change, no new state');
  assert.ok(!JSON.stringify(s.settings || {}).includes('hunter2'));
  assert.deepStrictEqual(reduce(empty(), { op: 'snapshot', state: s }).plugins, s.plugins);
});

// ---------- on and off ----------
test('off until enabled: nothing is loaded, routed or served; on loads it, off lets it go', async () => {
  global.__dice = { loads: 0, disposed: 0 };
  const { P, store } = manager();
  assert.deepStrictEqual(P.list().map((p) => [p.id, p.status, p.enabled]), [['dice', 'disabled', false]]);
  assert.strictEqual(global.__dice.loads, 0, 'the backend is not even read while off');
  assert.deepStrictEqual(P.enabled(), []);
  await assert.rejects(() => P.handle('dice', 'GET', 'roll', { url: url() }), { status: 404, message: /not enabled: the user turns it on in Settings/ });
  assert.throws(() => P.viewFile('dice', 'board.html'), { status: 404 });
  assert.throws(() => P.paneFor('plugin:dice/board'), { status: 404, message: /not enabled/ });
  await assert.rejects(() => P.cli({ command: 'dc', verb: 'board', args: [] }), { status: 409, message: /not enabled/ });
  await assert.rejects(() => P.handle('nope', 'GET', 'x', { url: url() }), { status: 404, message: 'no plugin "nope"' });

  let changes = 0;
  P.on('change', () => changes++);
  assert.strictEqual(P.enable('dice', true).status, 'enabled');
  assert.strictEqual(global.__dice.loads, 1);
  assert.strictEqual(changes, 1);
  assert.strictEqual(store.state.plugins.dice.on, true);
  assert.deepStrictEqual(await P.handle('dice', 'GET', 'roll', { url: url('?name=Ann') }), { sides: 6, name: 'Ann', key: '' });
  assert.deepStrictEqual(await P.handle('dice', 'GET', 'game/7/moves/a/b', { url: url() }), { id: '7', '*': 'a/b' });
  await assert.rejects(() => P.handle('dice', 'GET', 'refuse', { url: url() }), { status: 418, message: 'no tea' });
  await assert.rejects(() => P.handle('dice', 'GET', 'nothing', { url: url() }), { status: 404, message: 'the dice plugin has no route GET /nothing' });
  assert.deepStrictEqual(await P.handle('dice', 'GET', 'exec', { url: url() }), { code: 3, stdout: 'out', stderr: '' });
  assert.deepStrictEqual(await P.health('dice'), { ok: false, text: 'needs a dealer', hint: 'dice login' });

  assert.strictEqual(P.enable('dice', false).status, 'disabled');
  assert.strictEqual(global.__dice.disposed, 1);
  assert.strictEqual(changes, 2);
  await assert.rejects(() => P.handle('dice', 'GET', 'roll', { url: url() }), { status: 404 });
  assert.throws(() => P.enable('nope', true), { status: 404 });
});

test('what is on stays on across a restart, and a plugin whose folder went is let go', () => {
  global.__dice = { loads: 0, disposed: 0 };
  const m = manager();
  m.P.enable('dice', true);
  const again = plugins.create({ ROOT: m.root, STATE: m.state, store: storeIn(m.state), dir: m.user, log: { log() {}, warn() {}, error() {} } });
  assert.deepStrictEqual(again.enabled().map((p) => p.id), ['dice']);
  fs.rmSync(path.join(m.user, 'dice'), { recursive: true });
  again.scan();
  assert.deepStrictEqual(again.enabled(), []);
  assert.deepStrictEqual(again.list(), []);
});

test('reload reads the backend again; a changed plugin.json reloads by itself', async () => {
  global.__dice = { loads: 0, disposed: 0 };
  const { P, user } = manager();
  P.enable('dice', true);
  fs.writeFileSync(path.join(user, 'dice', 'backend.js'), "exports.routes = (r) => r.get('/roll', () => ({ v: 2 }));");
  assert.strictEqual((await P.handle('dice', 'GET', 'roll', { url: url() })).sides, 6, 'still the code that was loaded');
  P.reload('dice');
  assert.deepStrictEqual(await P.handle('dice', 'GET', 'roll', { url: url() }), { v: 2 });
  assert.strictEqual(global.__dice.disposed, 1);
  const pj = { ...DICE['plugin.json'], version: '0.4.0' };
  fs.writeFileSync(path.join(user, 'dice', 'plugin.json'), JSON.stringify(pj));
  P.scan();
  assert.strictEqual(P.enabled()[0].version, '0.4.0');
});

test('a backend that throws, and a manifest that breaks: the plugin shows its error and runs nothing', async () => {
  const { P, user } = manager({ dice: { ...DICE, 'backend.js': 'throw new Error("boom")' } });
  const p = P.enable('dice', true);
  assert.deepStrictEqual([p.status, p.enabled, p.error], ['error', true, 'backend: boom']);
  await assert.rejects(() => P.handle('dice', 'GET', 'roll', { url: url() }), { status: 503, message: /did not load: backend: boom/ });
  assert.strictEqual(P.enabled()[0].error, 'backend: boom');
  fs.writeFileSync(path.join(user, 'dice', 'backend.js'), 'exports.nothing = 1;');
  assert.match(P.reload('dice').error, /exports neither routes/);
  fs.writeFileSync(path.join(user, 'dice', 'plugin.json'), '{');
  P.scan();
  assert.strictEqual(P.list()[0].status, 'error');
  assert.deepStrictEqual(P.enabled(), [], 'a broken manifest is unloaded');
  assert.strictEqual(P.enable('dice', false).enabled, false, 'and can still be turned off');
  assert.throws(() => P.enable('dice', true), { status: 400, message: /cannot be enabled/ });
});

test('settings: coerced, defaults for what is not set, and a secret never leaves the server', async () => {
  const { P, store } = manager();
  P.enable('dice', true);
  let p = P.setSettings('dice', { sides: '20', loud: true, colour: 'red', key: 'hunter2' });
  assert.deepStrictEqual(p.values, { sides: 20, loud: true, colour: 'red' });
  assert.deepStrictEqual(p.secrets, { key: true });
  assert.ok(!JSON.stringify(p).includes('hunter2'));
  assert.ok(!JSON.stringify(P.enabled()).includes('hunter2'));
  assert.deepStrictEqual(P.enabled()[0].settings, { sides: 20, loud: true, colour: 'red' });
  assert.strictEqual((await P.handle('dice', 'GET', 'roll', { url: url() })).key, 'hunter2', 'the backend does read it');
  assert.strictEqual(store.state.plugins.dice.settings.key, 'hunter2');
  p = P.setSettings('dice', { sides: null, key: '' });
  assert.strictEqual(p.values.sides, 6);
  assert.deepStrictEqual(p.secrets, { key: false });
  assert.throws(() => P.setSettings('dice', { sides: 'many' }), { status: 400, message: 'sides: not a number' });
  assert.throws(() => P.setSettings('dice', { colour: 'green' }), { status: 400, message: 'colour: not a select of red, blue' });
  assert.throws(() => P.setSettings('dice', { nope: 1 }), { status: 400, message: /no setting "nope"/ });
  assert.throws(() => P.setSettings('dice', 'x'), { status: 400 });
});

// ---------- links: a web address that is one of a plugin's views ----------
test('linkPattern: names, a narrowed name, the rest, a setting; and what it will not read', () => {
  const re = (m, set) => { const p = plugins.linkPattern(m, set); return p && new RegExp(p.re, 'i'); };
  const pr = re('https://{settings.host}/:owner/:repo/pull/:n(\\d+)/*', { host: ' github.com ' });
  assert.deepStrictEqual({ ...pr.exec('https://github.com/acme/rocket/pull/12').groups }, { owner: 'acme', repo: 'rocket', n: '12', rest: '' });
  assert.strictEqual(pr.exec('https://www.GitHub.com/acme/rocket/pull/12/files?w=1#diff-abcR3').groups.rest, '/files', 'www, capitals, a query and a fragment do not count');
  for (const no of ['https://github.com/acme/rocket/pull/new/x', 'https://github.com/acme/rocket/pulls', 'http://github.com/acme/rocket/pull/12', 'https://github.com.evil.example/acme/rocket/pull/12', 'https://evil.example/https://github.com/acme/rocket/pull/12', 'https://github.com/acme/pull/12'])
    assert.strictEqual(pr.test(no), false, no);
  const exact = re('https://dice.example/games');
  assert.deepStrictEqual(['https://dice.example/games', 'https://dice.example/games/', 'https://dice.example/games?x=1', 'https://dice.example/games/7', 'https://dice.example/gamesx'].map((u) => exact.test(u)), [true, true, true, false, false]);
  assert.ok(re('http://localhost:8080/g/:id').test('http://localhost:8080/g/7'));
  for (const bad of ['dice.example/g', 'ftp://dice.example/g', 'https://dice.example/g/:a/:a', 'https://dice.example/g/:rest', 'https://dice.example/*/x', 'https://dice.example/g/:n((a|b))', 'https://dice.example/g/x:y', 'https://{settings.host}/g', 'https://a b/g', ''])
    assert.strictEqual(plugins.linkPattern(bad, {}), null, bad);
  assert.strictEqual(plugins.linkPattern('https://{settings.host}/g', { host: 'evil.example/x' }), null, 'a setting cannot widen the host into a path');
});

test('linkPattern: a host that opens with "*." is any host under it, and only under it', () => {
  const p = plugins.linkPattern('https://*.chat.example/archives/:room/:at(p\\d+)', {}), re = new RegExp(p.re, 'i');
  assert.deepStrictEqual({ ...re.exec('https://acme.chat.example/archives/R1/p12?thread=1#x').groups }, { room: 'R1', at: 'p12' });
  assert.ok(re.test('https://a.b.Chat.Example/archives/R1/p12'));
  for (const no of ['https://chat.example/archives/R1/p12', 'https://evilchat.example/archives/R1/p12', 'https://acme.chat.example.evil.io/archives/R1/p12', 'https://evil.io/acme.chat.example/archives/R1/p12', 'https://acme.chat.example/archives/R1', 'http://acme.chat.example/archives/R1/p12', 'https://a_b.chat.example/archives/R1/p12'])
    assert.strictEqual(re.test(no), false, no);
  for (const bad of ['https://*.example/g', 'https://*/g', 'https://a.*.example/g', 'https://**.a.example/g', 'https://*.{settings.host}/g'])
    assert.strictEqual(plugins.linkPattern(bad, {}), null, bad);
  assert.strictEqual(plugins.linkPattern('https://{settings.host}/g', { host: '*.dice.example' }), null, 'a setting cannot widen a host: only the manifest says "any host under"');
});

test('help: setup notes in Markdown, named by the manifest, read on or off, and only from the plugin\'s folder', () => {
  const HELP = { ...DICE, 'plugin.json': { ...DICE['plugin.json'], help: 'SETUP.md' }, 'SETUP.md': '# Setting up\n\n1. Find a dealer.\n' };
  const { P, user } = manager({ dice: HELP, plain: { 'plugin.json': { id: 'plain', name: 'Plain' } } });
  assert.deepStrictEqual(P.list().map((x) => [x.id, x.help]), [['dice', true], ['plain', false]]);
  assert.strictEqual(P.help('dice'), '# Setting up\n\n1. Find a dealer.\n', 'before it is turned on: it is what says how');
  P.enable('dice', true);
  assert.strictEqual(P.help('dice'), '# Setting up\n\n1. Find a dealer.\n');
  assert.throws(() => P.help('plain'), { status: 404, message: 'the plain plugin has no setup notes' });
  assert.throws(() => P.help('nope'), { status: 404 });
  const dir = path.join(user, 'dice'), check = (help) => plugins.validate({ ...HELP['plugin.json'], help }, dir).errors;
  assert.deepStrictEqual(check('SETUP.md'), []);
  assert.deepStrictEqual(check('backend.js'), ['help: a Markdown file (.md)']);
  assert.match(check('NOPE.md').join(), /help: no such file/);
  assert.match(check('../../etc/passwd.md').join(), /help: /);
  assert.strictEqual(plugins.validate(DICE['plugin.json'], dir).manifest.help, null);
  P.close();
});

const LINKED = () => {
  const m = structuredClone(DICE['plugin.json']);
  m.settings.host = { type: 'string', label: 'Host', default: 'dice.example' };
  m.settings.here = { type: 'boolean', label: 'Open links here', default: true };
  m.contributes.links = [
    { match: 'https://{settings.host}/games/:game/*', view: 'board', params: { game: ':game', from: 'link-:game' }, when: 'here' },
    { match: 'https://{settings.host}/u/:who', view: 'board' },
  ];
  return { ...DICE, 'plugin.json': m };
};
test('validate: contributes.links, and each thing wrong with one', () => {
  const ok = plugins.validate(LINKED()['plugin.json']);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.manifest.links, [
    { match: 'https://{settings.host}/games/:game/*', view: 'board', params: { game: ':game', from: 'link-:game' }, when: 'here' },
    { match: 'https://{settings.host}/u/:who', view: 'board', params: null, when: null }]);
  const wrong = (links) => { const m = LINKED()['plugin.json']; m.contributes.links = links; return plugins.validate(m).errors; };
  assert.deepStrictEqual(wrong('x'), ['contributes.links: a list of {match, view, params?, when?}']);
  assert.deepStrictEqual(wrong([{ view: 'board' }, { match: 'games/:id', view: 'board' }, { match: 'https://dice.example/g', view: 'nope' }, { match: 'https://dice.example/g', view: 'sheet' },
    { match: 'https://dice.example/g', view: 'board', params: { a: 1 } }, { match: 'https://dice.example/g', view: 'board', when: 'sides' }, { match: 'https://dice.example/g', view: 'board', when: 'gone' }]), [
    'links[0]: {match: "https://host/path/:name", view}', 'links[1].match: not an address pattern: "games/:id"', 'links[2].view: there is no view "nope"', 'links[3].view: a view of a file cannot take a link',
    'links[4].params: {name: "text with :names"}', 'links[5].when: there is no boolean setting "sides"', 'links[6].when: there is no boolean setting "gone"']);
});
test('links: what is on says which addresses it takes; a setting moves them, a switch drops them, off takes none', () => {
  const { P } = manager({ dice: LINKED() });
  assert.strictEqual(plugins.matchLink(P.enabled(), 'https://dice.example/games/7'), null, 'off: nothing is taken');
  P.enable('dice', true);
  const on = () => P.enabled();
  assert.deepStrictEqual(on()[0].links.map((l) => [l.view, l.params]), [['board', { game: ':game', from: 'link-:game' }], ['board', null]]);
  assert.deepStrictEqual(plugins.matchLink(on(), 'https://dice.example/games/7/moves?x=1#m3'), { id: 'dice', view: 'board', params: { game: '7', from: 'link-7' } });
  assert.deepStrictEqual(plugins.matchLink(on(), 'https://dice.example/u/ana%20b'), { id: 'dice', view: 'board', params: { who: 'ana b' } }, 'no params: the names, decoded');
  assert.strictEqual(plugins.matchLink(on(), 'https://dice.example/rules'), null);
  assert.strictEqual(plugins.matchLink(on(), 'https://other.example/games/7'), null);
  assert.ok(!JSON.stringify(on()).includes('settings.host'), 'the page gets expressions, never the pattern or a setting it did not have');
  P.setSettings('dice', { host: 'play.dice.example' });
  assert.strictEqual(plugins.matchLink(on(), 'https://dice.example/games/7'), null);
  assert.strictEqual(plugins.matchLink(on(), 'https://play.dice.example/games/7').params.game, '7');
  P.setSettings('dice', { here: false });
  assert.strictEqual(plugins.matchLink(on(), 'https://play.dice.example/games/7'), null, 'the link with `when` is off');
  assert.strictEqual(plugins.matchLink(on(), 'https://play.dice.example/u/ana').view, 'board', 'the one without stays');
  P.setSettings('dice', { host: 'not a host' });
  assert.deepStrictEqual(on()[0].links, [], 'a host that is none takes nothing');
  assert.strictEqual(plugins.matchLink([{ id: 'x', links: [{ re: '(', view: 'v' }] }], 'https://a.example/'), null, 'an expression that does not compile matches nothing');
});
test('the page\'s own copy (public/next/links.js): the same match, and the addresses in a line of text', async () => {
  const L = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../public/next/links.js'), 'utf8')));
  const { P } = manager({ dice: LINKED() });
  P.enable('dice', true);
  for (const u of ['https://dice.example/games/7/moves#m3', 'https://dice.example/u/ana%20b', 'https://dice.example/rules', 'not an address'])
    assert.deepStrictEqual(L.matchLink(P.enabled(), u), plugins.matchLink(P.enabled(), u), u);
  assert.strictEqual(L.matchLink([{ id: 'dice', error: 'broken', links: P.enabled()[0].links }], 'https://dice.example/u/ana'), null, 'a plugin with an error takes nothing');
  const text = 'see https://dice.example/games/7. Then (https://x.example/a_(b)), "https://y.example/p?q=1#f", [https://z.example/x] and http://a.example/b│';
  const found = L.urlsIn(text);
  assert.deepStrictEqual(found.map((u) => u.url), ['https://dice.example/games/7', 'https://x.example/a_(b)', 'https://y.example/p?q=1#f', 'https://z.example/x', 'http://a.example/b']);
  for (const u of found) assert.strictEqual(text.slice(u.start, u.end), u.url);
  assert.deepStrictEqual(L.urlsIn('https:// nothing, ftp://x.example, example.com'), []);
});

test('a select the backend fills (dynamic), a value the user types (custom), and the backend told of a change', () => {
  const root = tmp(), state = tmp(); made.push(root, state);
  write(root, 'garage', {
    'plugin.json': { id: 'garage', name: 'Garage', settings: {
      car: { type: 'select', dynamic: true, custom: 'New car…', customPrompt: 'A name for the car', options: [{ value: 'none', label: 'No car' }], default: 'none' },
      colour: { type: 'select', options: ['red', 'blue'] },
    }, contributes: { backend: 'backend.js' } },
    'backend.js': `global.__garage = { told: 0 };
      exports.routes = () => {};
      exports.options = (key, ctx) => (key === 'car' ? [{ value: 'none', label: 'No car' }, { value: 'mini', label: 'Mini (' + ctx.settings().colour + ')' }, 'van'] : null);
      exports.configured = (ctx) => { global.__garage.told++; global.__garage.car = ctx.settings().car; };`,
  });
  const store = storeIn(state);
  const P = plugins.create({ ROOT: path.join(root, 'none'), STATE: state, store, dir: root, log: { log() {}, warn() {}, error() {} } });
  // Off: the manifest's own choices, and nothing asked of a backend that is not loaded.
  assert.deepStrictEqual(P.get('garage').settings.car.options, [{ value: 'none', label: 'No car' }]);
  assert.strictEqual(P.get('garage').settings.car.custom, 'New car…');
  P.enable('garage', true);
  assert.deepStrictEqual(P.get('garage').settings.car.options, [{ value: 'none', label: 'No car' }, { value: 'mini', label: 'Mini (red)' }, { value: 'van', label: 'van' }]);
  // A value that is in no list is the user's own: kept, shown among the choices, and the backend is told.
  P.setSettings('garage', { car: 'Beetle 1972' });
  assert.strictEqual(P.get('garage').values.car, 'Beetle 1972');
  assert.deepStrictEqual(P.get('garage').settings.car.options.pop(), { value: 'Beetle 1972', label: 'Beetle 1972' });
  assert.deepStrictEqual(global.__garage, { told: 1, car: 'Beetle 1972' });
  // An ordinary select still takes only its own.
  assert.throws(() => P.setSettings('garage', { colour: 'green' }), /colour: not a select of red, blue/);
  assert.throws(() => P.setSettings('garage', { car: 'a\nb' }), /car: not a select/);
  P.close();
  // A select with no choices of its own must say the backend gives them.
  assert.match(plugins.validate({ id: 'x1', settings: { a: { type: 'select' } } }).errors.join(), /a select needs its options/);
  assert.deepStrictEqual(plugins.validate({ id: 'x1', settings: { a: { type: 'select', dynamic: true } } }).errors, []);
});

test('ctx.stream: a route answers as a stream of messages, and hears when the browser let go', async () => {
  const { EventEmitter } = require('events');
  const root = tmp(), state = tmp(); made.push(root, state);
  write(root, 'ticker', { 'plugin.json': { id: 'ticker', name: 'Ticker', contributes: { backend: 'backend.js' } }, 'backend.js': `exports.routes = (router, ctx) => { router.post('/ticks', ({ res }) => { const s = ctx.stream(res); global.__ticker = s; s.onClose(() => { global.__tickerClosed = true; }); s.send({ n: 1 }); s.send('two'); }); };` });
  const store = storeIn(state);
  store.apply({ op: 'plugin.set', id: 'ticker', on: true });
  const P = plugins.create({ ROOT: path.join(root, 'none'), STATE: state, store, dir: root, log: { log() {}, warn() {}, error() {} } });
  const res = Object.assign(new EventEmitter(), { wrote: [], writableLength: 7, writeHead(code, headers) { this.code = code; this.headers = headers; }, write(x) { this.wrote.push(x); return true; }, end() { this.ended = true; } });
  const out = await P.handle('ticker', 'POST', 'ticks', { body: {}, url: new URL('http://x/'), req: {}, res });
  assert.strictEqual(out, undefined);
  assert.strictEqual(res.code, 200);
  assert.match(res.headers['content-type'], /^text\/event-stream/);
  assert.deepStrictEqual(res.wrote, [': open\n\n', 'data: {"n":1}\n\n', 'data: "two"\n\n']);
  const s = global.__ticker;
  assert.strictEqual(s.pending, 7);
  assert.strictEqual(s.closed, false);
  res.emit('close'); // the browser went away
  assert.strictEqual(global.__tickerClosed, true);
  assert.strictEqual(s.send({ n: 3 }), false);
  assert.strictEqual(res.wrote.length, 3);
  P.close();
});

test('a readonly setting is shown and never changed', () => {
  const m = structuredClone(DICE['plugin.json']);
  m.settings.fair = { type: 'boolean', label: 'Fair dice', default: true, readonly: true };
  assert.strictEqual(plugins.validate(m).manifest.settings.fair.readonly, true);
  const { P } = manager({ dice: { ...DICE, 'plugin.json': m } });
  P.enable('dice', true);
  assert.throws(() => P.setSettings('dice', { fair: false }), { status: 400, message: 'fair cannot be changed' });
  assert.strictEqual(P.enabled()[0].settings.fair, true);
});

test('view files: only views/, whatever the path tries', () => {
  const { P, user } = manager();
  P.enable('dice', true);
  assert.strictEqual(P.viewFile('dice', 'board.html'), fs.realpathSync(path.join(user, 'dice', 'views', 'board.html')));
  assert.ok(P.viewFile('dice', 'sub/sheet.html').endsWith('sheet.html'));
  assert.throws(() => P.viewFile('dice', '../backend.js'), { status: 403 });
  assert.throws(() => P.viewFile('dice', '../secret.txt'), { status: 403 });
  assert.throws(() => P.viewFile('dice', 'sub'), { status: 404 });
  assert.throws(() => P.viewFile('dice', 'nope.html'), { status: 404 });
  fs.symlinkSync(path.join(user, 'dice', 'secret.txt'), path.join(user, 'dice', 'views', 'link.txt'));
  assert.throws(() => P.viewFile('dice', 'link.txt'), { status: 403 }, 'a link that leads out is refused');
});

test('paneFor: a view becomes a pane; a view of a file is bound to it and makes it when missing', () => {
  const { P } = manager();
  P.enable('dice', true);
  assert.deepStrictEqual(P.paneFor('plugin:dice/board?game=7'), { kind: 'plugin', title: 'Board', path: null, url: 'plugin:dice/board?game=7' });
  assert.throws(() => P.paneFor('plugin:dice/nope'), { status: 404, message: /no view "nope"; it has: board, sheet/ });
  assert.throws(() => P.paneFor('dice/board'), { status: 400 });
  assert.throws(() => P.paneFor('plugin:dice/sheet'), { status: 400, message: /shows a file/ });
  assert.throws(() => P.paneFor('plugin:dice/sheet?file=a.json'), { status: 400, message: /not an absolute path/ });
  const dir = tmp();
  made.push(dir);
  const pane = P.paneFor('plugin:dice/sheet?file=scores.json', { cwd: dir });
  assert.deepStrictEqual(pane, { kind: 'plugin', title: 'scores.json', path: path.join(dir, 'scores.json'), url: `plugin:dice/sheet?file=${dir}/scores.json` });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'scores.json'), 'utf8'), '');
  fs.writeFileSync(path.join(dir, 'scores.json'), '{"a":1}');
  P.paneFor(pane.url);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'scores.json'), 'utf8'), '{"a":1}', 'never written over');
  assert.throws(() => P.paneFor(`plugin:dice/sheet?file=${dir}/none/x.json`), { status: 400, message: /no such folder/ });
});

test('cli: the backend decides, the manifest is the default, and a word nobody owns is unknown', async () => {
  const { P } = manager();
  P.enable('dice', true);
  assert.deepStrictEqual(await P.cli({ command: 'dc', verb: 'board', args: ['7'] }), { id: 'dice', open: { view: 'board', params: { game: '7' }, title: 'Game 7' }, out: ['opening'] });
  assert.deepStrictEqual(await P.cli({ command: 'dc', verb: 'say', args: ['a', 'b'], cwd: '/w' }), { id: 'dice', open: null, out: ['said a b', 'from /w'] });
  // The backend returns nothing for `sheet`: its words become the params the verb names.
  assert.deepStrictEqual(await P.cli({ command: 'dc', verb: 'sheet', args: ['s.json'] }), { id: 'dice', open: { view: 'sheet', params: { file: 's.json' }, title: null }, out: [] });
  await assert.rejects(() => P.cli({ command: 'dc', verb: 'sheet', args: ['a', 'b'] }), { status: 400, message: /too many words\n {2}aimeros dc sheet <file>/ });
  await assert.rejects(() => P.cli({ command: 'dc', verb: 'fly', args: [] }), { status: 400, message: /dc fly: no such verb\n {2}aimeros dc board <game>/ });
  await assert.rejects(() => P.cli({ command: 'dc', verb: '', args: [] }), { status: 400, message: /dc needs a verb/ });
  await assert.rejects(() => P.cli({ command: 'dice', verb: 'board' }), { status: 404, unknown: true, message: 'unknown command dice' });
  assert.match(P.skill('dice'), /^# Dice/);
});

test('a skill\'s front matter: the description is when to use the plugin; without one the manifest\'s stands in', () => {
  assert.deepStrictEqual(plugins.skillOf('---\nname: x\ndescription: Play dice.  Use when asked.\n---\n\n# Dice\n'), { description: 'Play dice. Use when asked.', text: '# Dice\n' });
  assert.deepStrictEqual(plugins.skillOf('# Dice\n---\nnot front matter\n'), { description: '', text: '# Dice\n---\nnot front matter\n' });
  const { P } = manager({ dice: { ...DICE, 'SKILL.md': '# Dice\n' } });
  assert.deepStrictEqual(P.skills(), []);
  P.enable('dice', true);
  assert.deepStrictEqual(P.skills(), [{ id: 'dice', name: 'Dice', description: 'Rolls.', text: '# Dice\n' }]);
  const made = require('../lib/cli').pluginSkill({ id: 'dice', name: 'Dice', description: 'Says "hi":\n  twice', text: '# Dice\n\n' });
  assert.strictEqual(made.folder, 'aimeros-dice');
  assert.match(made.text, /^---\nname: aimeros-dice\ndescription: "Says \\"hi\\": twice"\n---\n\n# Dice\n\nThis is the Dice plugin of AimerOS\./);
});

test('ctx.agent and ctx.tell: asked of the server in the plugin\'s own name', async () => {
  const { P, told } = manager();
  P.enable('dice', true);
  const post = (rest, body) => P.handle('dice', 'POST', rest, { body, url: url() });
  assert.deepStrictEqual(await post('agent', { who: { terminal: 't7' } }), { agent: { terminal: 't7', title: 'Seven', agent: 'codex', status: 'idle' } });
  assert.deepStrictEqual(await post('agent', { who: { pane: 'p1' } }), { agent: null });
  assert.deepStrictEqual(await post('tell', { who: { pane: 'p1', plugin: 'github' }, text: 'your move' }), { terminal: 't7' });
  assert.deepStrictEqual(told, [[{ pane: 'p1', plugin: 'dice' }, 'your move']], 'a backend cannot speak as another plugin');
  // cli() gets the caller as `who`, and can ask who that is.
  assert.deepStrictEqual(JSON.parse((await P.cli({ command: 'dc', verb: 'who', who: { terminal: 't7' } })).out[0]), { who: { terminal: 't7' }, agent: { terminal: 't7', title: 'Seven', agent: 'codex', status: 'idle' } });
});

test('ctx.notify: a notification to the user\'s devices, with only what a notification has', async () => {
  const root = tmp(), state = tmp(), user = tmp(), sent = [];
  made.push(root, state, user);
  fs.mkdirSync(path.join(root, 'plugins', 'examples'), { recursive: true });
  write(user, 'bell', { 'plugin.json': { id: 'bell', name: 'Bell', contributes: { backend: 'backend.js' } }, 'backend.js': 'exports.routes = (router, ctx) => { router.post("/ring", ({ body }) => ctx.notify(body)); };' });
  const P = plugins.create({ ROOT: root, STATE: state, store: storeIn(state), dir: user, log: { log() {}, warn() {}, error() {} }, hooks: { notify: async (b) => { sent.push(b); return { sent: 2 }; } } });
  P.enable('bell', true);
  assert.deepStrictEqual(await P.handle('bell', 'POST', 'ring', { url: url(), body: { title: 'Bell', body: 'ding', space: 'sp1', url: '/x', terminal: 't1', icon: 'x' } }), { sent: 2 });
  assert.deepStrictEqual(sent, [{ title: 'Bell', body: 'ding', space: 'sp1', url: '/x' }]);
  P.close();
});

// ---------- the CLI's grammar ----------
test('cli parse: a word that is no command of aimeros goes to the plugins, with its words as they came', () => {
  assert.deepStrictEqual(parse(['gh', 'pr', '123', '--space', 'Review', '--draft', '--background', '--title=PR'], { HC_TERMINAL_ID: 't7' }, '/w'), {
    verb: 'plugin.cli', method: 'POST', path: '/api/plugin/cli',
    body: { command: 'gh', verb: 'pr', args: ['123', '--draft'], cwd: '/w', space: 'Review', background: true, title: 'PR', terminal: 't7' },
  });
  assert.deepStrictEqual(parse(['dc'], { HC_TERMINAL_ID: 't7' }, '/w').body, { command: 'dc', verb: '', args: [], cwd: '/w', terminal: 't7' });
  assert.strictEqual(parse(['gh', 'pr', '1'], { AIMEROS_SPACE: 'Export', HC_TERMINAL_ID: 't7' }, '/w').body.space, 'Export');
  assert.deepStrictEqual(parse(['gh', 'pr', '--', '--space'], {}, '/w').body.args, ['--space']);
  assert.match(parse(['gh', 'pr', '--space'], {}, '/w').usage, /--space needs a value/);
  // aimeros's own stay its own.
  assert.strictEqual(parse(['pane', 'list'], { HC_TERMINAL_ID: 't7' }, '/w').verb, 'pane.list');
  assert.deepStrictEqual(parse(['plugins', '--json'], {}, '/w'), { verb: 'plugins.list', json: true, method: 'GET', path: '/api/plugins' });
  assert.deepStrictEqual(parse(['plugins', 'skill', 'github'], {}, '/w'), { verb: 'plugins.skill', json: false, method: 'GET', path: '/api/plugin/skill?id=github' });
  assert.deepStrictEqual(parse(['plugins', 'reload', 'dice'], {}, '/w'), { verb: 'plugins.reload', json: false, method: 'POST', path: '/api/plugin/reload', body: { id: 'dice' } });
  assert.match(parse(['plugins', 'enable', 'dice'], {}, '/w').usage, /plugins enable: wrong arguments/);
  assert.deepStrictEqual(parse(['--skill', 'plugins'], {}, '/w'), { local: 'skill', topic: 'plugins' });
});

test('cli format: the list names the commands of what is on; a verb prints what it said, then the pane', () => {
  const list = format('plugins.list', { plugins: [
    { id: 'dice', status: 'enabled', name: 'Dice', version: '0.3.0', description: 'Rolls.', skill: true, cli: { verbs: { board: { usage: 'aimeros dc board <game>', description: 'The board' } } }, views: { board: { title: 'Board' }, sheet: { title: 'Sheet', file: true } } },
    { id: 'hello', status: 'disabled', name: 'Hello', version: '1.0.0', description: '', cli: { verbs: { greet: { usage: 'aimeros hello greet <name>' } } }, views: {} },
    { id: 'bad', status: 'error', name: 'bad', version: '', description: '', error: 'plugin.json: nope', views: {} },
  ] });
  assert.deepStrictEqual(list.out, [
    'dice  enabled  Dice 0.3.0  — Rolls.', '  aimeros dc board <game>   The board', '  view  plugin:dice/board   Board', '  view  plugin:dice/sheet?file=<path>   Sheet', '  more: aimeros plugins skill dice',
    'hello  disabled  Hello 1.0.0', 'bad  error  bad', '  error: plugin.json: nope',
  ]);
  assert.match(list.note, /turned on by the user, in Settings → Plugins/);
  assert.deepStrictEqual(format('plugin.cli', { out: ['opening'], pane: 'p3k9x2' }).out, ['opening', 'p3k9x2']);
  assert.deepStrictEqual(format('plugin.cli', { out: ['just words'] }).out, ['just words']);
  assert.deepStrictEqual(format('plugins.list', { plugins: [] }), { out: [], note: 'no plugins found' });
});

// ---------- over HTTP, on a real server ----------
let t;
const run = (args, env = {}) => new Promise((ok) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal, ...env }, cwd: t.folder }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr }));
});
const raw = (p, opts) => fetch(t.url + p, opts);
test('http', async (h) => {
  t = await boot({ spaces: [{ name: '🎲 Games', tabs: 1 }] });
  h.after(() => t.stop());
  const space = t.spaces[0].id;
  write(t.pluginsDir, 'dice', DICE);

  await h.test('the list: built-ins and the folder of the user, everything off', async () => {
    const { dir, plugins: list } = await t.get('/api/plugins');
    assert.strictEqual(dir, t.pluginsDir);
    assert.deepStrictEqual(list.map((p) => [p.id, p.source, p.status]), [['browser', 'builtin', 'disabled'], ['fly', 'builtin', 'disabled'], ['github', 'builtin', 'disabled'], ['gps', 'builtin', 'disabled'], ['slack', 'builtin', 'disabled'], ['hello', 'example', 'disabled'], ['dice', 'user', 'disabled']]);
    assert.deepStrictEqual((await t.get('/api/state')).plugins, []);
    assert.strictEqual((await raw('/api/plugins/dice/roll')).status, 404);
    assert.strictEqual((await raw('/plugins/dice/board.html')).status, 404);
    await assert.rejects(() => t.api('/api/pane/open', { space, target: 'plugin:dice/board' }), { status: 404, message: /not enabled/ });
  });

  await h.test('enabled: its routes answer, its settings and status show, the state carries it without the secret', async () => {
    const p = await t.api('/api/plugin/enable', { id: 'dice' });
    assert.deepStrictEqual([p.status, p.health], ['enabled', { ok: false, text: 'needs a dealer', hint: 'dice login' }]);
    assert.deepStrictEqual(await t.get('/api/plugins/dice/roll?name=Ann'), { sides: 6, name: 'Ann', key: '' });
    assert.deepStrictEqual(await t.api('/api/plugins/dice/echo', { a: 1 }), { got: { a: 1 } });
    const put = await raw('/api/plugins/dice/echo', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"b":2}' });
    assert.deepStrictEqual(await put.json(), { put: { b: 2 } });
    assert.deepStrictEqual(await (await raw('/api/plugins/dice/echo', { method: 'DELETE' })).json(), { ok: true });
    const refused = await raw('/api/plugins/dice/refuse');
    assert.deepStrictEqual([refused.status, await refused.json()], [418, { error: 'no tea' }]);
    assert.strictEqual((await t.get('/api/plugins/dice/data')).dir, path.join(t.stateDir, 'plugins', 'dice'));
    // A foreign site cannot write through a plugin's route either.
    const foreign = await raw('/api/plugins/dice/echo', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    assert.strictEqual(foreign.status, 403);

    const res = await raw('/api/plugin/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'dice', settings: { sides: 12, key: 'hunter2' } }) });
    assert.deepStrictEqual((await res.json()).values, { sides: 12, loud: false, colour: 'blue' });
    const state = await t.get('/api/state');
    assert.deepStrictEqual(state.plugins.map((x) => [x.id, x.name, x.settings]), [['dice', 'Dice', { sides: 12, loud: false, colour: 'blue' }]]);
    assert.strictEqual(state.plugins[0].views.board.entry, 'board.html');
    for (const p2 of ['/api/state', '/api/plugins?health=1', '/api/settings']) assert.ok(!(await (await raw(p2)).text()).includes('hunter2'), `${p2} must not carry the secret`);
    assert.strictEqual((await t.get('/api/plugins/dice/roll')).key, 'hunter2');
    assert.deepStrictEqual(await t.get('/api/plugin/skill?id=dice'), { id: 'dice', text: '# Dice\n\n`aimeros dc board <game>` opens the board.\n' });
    // Setup notes: a plugin that has none says so; one that has them gives them, on or off.
    assert.strictEqual((await raw('/api/plugin/help?id=dice')).status, 404);
    assert.strictEqual((await raw('/api/plugin/help?id=nope')).status, 404);
    assert.match((await t.get('/api/plugin/help?id=slack')).text, /### 1\. Create the app/);
  });

  await h.test('view files: served sandboxed from views/ and from nowhere else', async () => {
    const page = await raw('/plugins/dice/board.html?game=7');
    assert.strictEqual(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html/);
    assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts /);
    assert.ok(!/allow-same-origin/.test(page.headers.get('content-security-policy')));
    assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(page.headers.get('access-control-allow-origin'), null);
    // A view carries the target picker's eye, as an html pane's page does; a script of the view's does not.
    const html = await page.text();
    assert.strictEqual(html.split('<script src="/assets/pick-in.js"></script>').length, 2);
    assert.strictEqual(Number(page.headers.get('content-length')), Buffer.byteLength(html));
    const js = await raw('/plugins/dice/board.js', { headers: { origin: 'null' } });
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.strictEqual(js.headers.get('access-control-allow-origin'), 'null', 'the sandboxed page may load its own module');
    assert.strictEqual((await raw('/plugins/dice/sub/sheet.html')).status, 200);
    for (const p of ['/plugins/dice/backend.js', '/plugins/dice/plugin.json', '/plugins/dice/secret.txt', '/plugins/dice/nope.html']) assert.strictEqual((await raw(p)).status, 404, p);
    for (const p of ['/plugins/dice/%2e%2e/secret.txt', '/plugins/dice/..%2fsecret.txt', '/plugins/dice/sub/..%2f..%2fbackend.js']) assert.ok([403, 404].includes((await raw(p)).status), p);
    // The bridge and the base stylesheet are the app's own files; a sandboxed page may take its font from here.
    assert.strictEqual((await raw('/assets/aimeros-plugin.js')).status, 200);
    assert.strictEqual((await raw('/assets/aimeros-plugin.css')).status, 200);
    assert.strictEqual((await raw('/inter.woff2', { headers: { origin: 'null' } })).headers.get('access-control-allow-origin'), 'null');
  });

  await h.test('a view opens as a pane by its target, once; a view of a file is bound, read and saved like a file pane', async () => {
    const a = await t.api('/api/pane/open', { space, target: 'plugin:dice/board?game=7' });
    assert.strictEqual(a.existed, false);
    assert.deepStrictEqual(await t.api('/api/pane/open', { space, target: 'plugin:dice/board?game=7' }), { id: a.id, existed: true });
    const file = path.join(t.folder, 'scores.json');
    const b = await t.api('/api/pane/open', { space, target: `plugin:dice/sheet?file=${file}` });
    const plain = await t.api('/api/pane/open', { space, target: file, background: true });
    assert.notStrictEqual(plain.id, b.id, "the file's ordinary pane is another pane");
    const { panes } = await t.get(`/api/pane/list?space=${space}`);
    assert.deepStrictEqual(panes.filter((p) => p.kind === 'plugin').map((p) => [p.title, p.path, p.url]), [['Board', null, 'plugin:dice/board?game=7'], ['scores.json', file, `plugin:dice/sheet?file=${file}`]]);
    const src = await t.get(`/api/pane/source?pane=${b.id}`);
    assert.strictEqual(src.text, '');
    const saved = await t.api('/api/pane/save', { pane: b.id, text: '{"a":1}\n', version: src.version });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":1}\n');
    await assert.rejects(() => t.api('/api/pane/save', { pane: b.id, text: 'late', version: src.version }), { status: 409 });
    assert.ok(saved.version);
    await assert.rejects(() => t.api('/api/pane/open', { space, target: 'plugin:dice/nope' }), { status: 404 });
  });

  await h.test('aimeros <command> <verb>: opens the view in the caller\'s space and prints the pane', async () => {
    const r = await run(['dc', 'board', '9']);
    assert.deepStrictEqual([r.code, r.stderr], [0, '']);
    const [said, id] = r.stdout.trim().split('\n');
    assert.strictEqual(said, 'opening');
    const { panes, active } = await t.get(`/api/pane/list?space=${space}`);
    const pane = panes.find((p) => p.id === id);
    assert.deepStrictEqual([pane.kind, pane.title, pane.url, pane.by, active], ['plugin', 'Game 9', 'plugin:dice/board?game=9', t.spaces[0].tabs[0].terminal, id]);
    // A relative file is the caller's: resolved against where the command ran.
    const sheet = await run(['dc', 'sheet', 'again.json', '--background', '--title', 'Again']);
    assert.strictEqual(sheet.code, 0, sheet.stderr);
    const after = await t.get(`/api/pane/list?space=${space}`);
    const s = after.panes.find((p) => p.id === sheet.stdout.trim());
    assert.deepStrictEqual([s.title, s.path, after.active], ['Again', path.join(t.folder, 'again.json'), id]);
    assert.deepStrictEqual((await run(['dc', 'say', 'hi', 'there'])).stdout, `said hi there\nfrom ${t.folder}\n`);
    const none = await run(['dc', 'fly']);
    assert.deepStrictEqual([none.code, none.stdout], [1, '']);
    assert.match(none.stderr, /aimeros: dc fly: no such verb\n {2}aimeros dc board <game>/);
    const unknown = await run(['nonsense', 'x']);
    assert.strictEqual(unknown.code, 2);
    assert.match(unknown.stderr, /^aimeros: unknown command nonsense\nusage:/);
    const off = await run(['hello', 'greet', 'Ann']);
    assert.strictEqual(off.code, 1);
    assert.match(off.stderr, /the hello plugin is not enabled: the user turns it on in Settings → Plugins/);
  });

  await h.test('aimeros plugins: what is there, and what the enabled ones can do', async () => {
    const r = await run(['plugins']);
    assert.strictEqual(r.code, 0);
    assert.match(r.stdout, /^github {2}disabled {2}GitHub /m);
    assert.match(r.stdout, /^dice {2}enabled {2}Dice 0\.3\.0 {2}— Rolls\.\n {2}aimeros dc board <game>\n {2}aimeros dc sheet <file> {3}A score sheet\n {2}aimeros dc say\n {2}aimeros dc who\n {2}view {2}plugin:dice\/board {3}Board/m);
    assert.match(r.stderr, /Settings → Plugins/);
    assert.strictEqual((await run(['plugins', 'skill', 'dice'])).stdout, '# Dice\n\n`aimeros dc board <game>` opens the board.\n', 'without its front matter');
    assert.match((await run(['plugins', 'skill', 'hello'])).stderr, /not enabled/);
    assert.match((await run(['--skill', 'plugins'])).stdout, /plugin/i);
  });

  await h.test('aimeros skill install: each enabled plugin\'s notes become a skill of the agent\'s own, and go when it is off', async () => {
    const dir = tmp();
    made.push(dir);
    fs.mkdirSync(path.join(dir, 'aimeros-mine'));       // not this command's: never touched
    fs.writeFileSync(path.join(dir, 'aimeros-mine', 'SKILL.md'), 'mine');
    const r = await run(['skill', 'install', '--dir', dir]);
    assert.deepStrictEqual([r.code, r.stdout, r.stderr], [0, `${dir}/aimeros/SKILL.md\n${dir}/aimeros-dice/SKILL.md\n`, '']);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'aimeros-dice', 'SKILL.md'), 'utf8'),
      '---\nname: aimeros-dice\ndescription: "Roll dice with the user. Use when they want a game of dice."\n---\n\n# Dice\n\n`aimeros dc board <game>` opens the board.\n\n'
      + 'This is the Dice plugin of AimerOS. It works inside AimerOS, in a terminal of a space. `aimeros plugins` lists every plugin and its commands.\n');
    assert.deepStrictEqual((await t.get('/api/plugin/skills')).skills.map((s) => [s.id, s.name, s.description]), [['dice', 'Dice', 'Roll dice with the user. Use when they want a game of dice.']]);
    // Off: the folder this command made goes; with no server to ask, nothing is removed.
    await t.api('/api/plugin/enable', { id: 'dice', on: false });
    const down = await run(['skill', 'install', '--dir', dir], { AIMEROS_URL: 'http://127.0.0.1:9' });
    assert.strictEqual(down.code, 0);
    assert.match(down.stderr, /the skills of the enabled plugins were left as they are: cannot ask http:\/\/127\.0\.0\.1:9/);
    assert.ok(fs.existsSync(path.join(dir, 'aimeros-dice', 'SKILL.md')));
    const off = await run(['skill', 'install', '--dir', dir]);
    assert.match(off.stderr, /removed .*aimeros-dice: that plugin is not enabled/);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['aimeros', 'aimeros-mine']);
    await t.api('/api/plugin/enable', { id: 'dice' });
  });

  await h.test('the example plugin works as the guide says', async () => {
    await t.api('/api/plugin/enable', { id: 'hello' });
    assert.deepStrictEqual(await t.get('/api/plugins/hello/greet?name=Ann'), { line: 'Hello, Ann.' });
    await raw('/api/plugin/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'hello', settings: { greeting: 'Olá', shout: true } }) });
    assert.deepStrictEqual(await t.get('/api/plugins/hello/greet?name=Ann'), { line: 'OLÁ, ANN!' });
    const r = await run(['hello', 'greet', 'Ann', 'Lee']);
    assert.strictEqual(r.code, 0, r.stderr);
    assert.match(r.stdout, /^greeting Ann Lee\np\w+\n$/);
    const c = await run(['hello', 'counter', 'count.json']);
    assert.strictEqual(c.code, 0, c.stderr);
    assert.ok(fs.existsSync(path.join(t.folder, 'count.json')));
    assert.strictEqual((await raw('/plugins/hello/counter.html')).status, 200);
  });

  await h.test('off again: its panes stay, its routes and files are gone; a restart keeps the choice', async () => {
    await t.api('/api/plugin/enable', { id: 'dice', on: false });
    assert.strictEqual((await raw('/api/plugins/dice/roll')).status, 404);
    assert.strictEqual((await raw('/plugins/dice/board.html')).status, 404);
    assert.deepStrictEqual((await t.get('/api/state')).plugins.map((p) => p.id), ['hello']);
    assert.ok((await t.get(`/api/pane/list?space=${space}`)).panes.some((p) => p.url === 'plugin:dice/board?game=7'));
    await t.restart();
    assert.deepStrictEqual((await t.get('/api/state')).plugins.map((p) => p.id), ['hello']);
    assert.deepStrictEqual(await t.get('/api/plugins/hello/greet'), { line: 'OLÁ, WORLD!' });
  });
});

// ---------- ctx.tell, on a real core: a line typed into the agent's terminal ----------
test('ctx.tell: types into the agent that called the verb or opened the pane, and into nobody else', async (h) => {
  const heard = path.join(os.tmpdir(), `am-told-${process.pid}.txt`);
  made.push(heard);
  const standin = path.join(__dirname, 'fixtures', 'plugins', 'claude');
  t = await boot({ spaces: [{ name: '🤖 Agent', tabs: 1, argv: [process.execPath, standin, heard] }, { name: '🐚 Shell', tabs: 1 }] });
  h.after(() => t.stop());
  const [agent, shell] = t.spaces.map((s) => s.tabs[0].terminal);
  write(t.pluginsDir, 'dice', DICE);
  write(t.pluginsDir, 'other', { 'plugin.json': { id: 'other', contributes: { views: { v: {} } } }, 'views/v.html': '<!doctype html>' });
  await t.api('/api/plugin/enable', { id: 'dice' });
  await t.api('/api/plugin/enable', { id: 'other' });
  const post = (rest, body) => t.api(`/api/plugins/dice/${rest}`, body);
  const lines = () => { try { return fs.readFileSync(heard, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  const until = async (f, what) => { for (const end = Date.now() + 8000; Date.now() < end;) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`never: ${what}`); };
  await until(async () => (await post('agent', { who: { terminal: agent } })).agent, 'the stand-in is seen as an agent');

  await h.test('by terminal: the agent is described, and the line arrives typed and sent', async () => {
    const a = (await post('agent', { who: { terminal: agent } })).agent;
    assert.deepStrictEqual([a.terminal, a.agent, a.name, typeof a.title, a.status], [agent, 'claude-code', 'Claude Code', 'string', null]);
    assert.deepStrictEqual(await post('tell', { who: { terminal: agent }, text: '  ♟ Ann played e4. Your move: aimeros dc move e5\n' }), a);
    await until(() => lines().includes('♟ Ann played e4. Your move: aimeros dc move e5'), 'the stand-in read the line');
  });

  await h.test('by pane: the agent that opened it with the plugin\'s verb; the verb\'s `who` names it, whatever space it asked for', async () => {
    const env = { HC_TERMINAL_ID: agent };
    const r = await run(['dc', 'board', '3', '--space', t.spaces[1].id], env);
    assert.strictEqual(r.code, 0, r.stderr);
    const pane = r.stdout.trim().split('\n').pop();
    const mine = (await t.get(`/api/pane/list?space=${t.spaces[1].id}`)).panes.find((p) => p.id === pane);
    assert.strictEqual(mine.by, agent, 'opened in another space, and still the agent\'s');
    assert.strictEqual((await post('agent', { who: { pane } })).agent.terminal, agent);
    assert.strictEqual((await post('tell', { who: { pane }, text: 'from the pane' })).terminal, agent);
    await until(() => lines().includes('from the pane'), 'told through the pane');
    const who = JSON.parse((await run(['dc', 'who', '--space', t.spaces[1].id], env)).stdout);
    assert.deepStrictEqual([who.who, who.agent.terminal], [{ space: t.spaces[1].id, terminal: agent }, agent]);
  });

  await h.test('refused: a shell, a pane the user opened, another plugin\'s pane, nothing to say, a dialog on screen', async () => {
    assert.deepStrictEqual(await post('agent', { who: { terminal: shell } }), { agent: null });
    await assert.rejects(() => post('tell', { who: { terminal: shell }, text: 'rm -rf x' }), { status: 409, message: /no agent is running in that terminal/ });
    await assert.rejects(() => post('tell', { who: { terminal: 't-none' }, text: 'x' }), { status: 409 });
    const byUser = (await t.api('/api/pane/open', { space: t.spaces[0].id, target: 'plugin:dice/board?game=8' })).id;
    assert.deepStrictEqual(await post('agent', { who: { pane: byUser } }), { agent: null });
    await assert.rejects(() => post('tell', { who: { pane: byUser }, text: 'x' }), { status: 409, message: /no agent opened this pane/ });
    const foreign = (await t.api('/api/pane/open', { space: t.spaces[0].id, terminal: agent, target: 'plugin:other/v' })).id;
    await assert.rejects(() => post('tell', { who: { pane: foreign }, text: 'x' }), { status: 404, message: /no pane ".*" of the dice plugin/ });
    await assert.rejects(() => post('tell', { who: {}, text: 'x' }), { status: 400, message: /who: \{ terminal \}/ });
    await assert.rejects(() => post('tell', { who: { terminal: agent }, text: '  ' }), { status: 400, message: /tell needs a text/ });
    await assert.rejects(() => post('tell', { who: { terminal: agent }, text: 'x'.repeat(4001) }), { status: 400, message: /4000 characters/ });
    await t.api('/api/test/status', { terminal: agent, status: 'blocked' });
    await assert.rejects(() => post('tell', { who: { terminal: agent }, text: 'over a dialog' }), { status: 409, message: /is showing a dialog or a menu/ });
    await t.api('/api/test/status', { terminal: agent, status: null });
    await new Promise((r) => setTimeout(r, 300));
    assert.deepStrictEqual(lines(), ['♟ Ann played e4. Your move: aimeros dc move e5', 'from the pane'], 'nothing else was typed');
    assert.ok(!(await t.hc.call('terminal.read', { terminal: shell })).text.includes('rm -rf x'), 'and nothing into the shell');
  });
});
