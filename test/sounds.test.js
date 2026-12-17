const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { open, reduce, empty } = require('../lib/store');
const { parse } = require('../lib/cli');
const settings = require('../lib/routes/settings');
const { boot } = require('./helpers/core');

function routes(dir, spaces = {}) {
  const store = open(dir);
  const r = {};
  const messages = [];
  const spaceFor = ({ space }) => {
    if (!spaces[space]) throw Object.assign(new Error('not in a space: pass --space'), { status: 404 });
    return { id: space, ...store.state.spaces[space] };
  };
  settings({ store, spaceFor, route: (m, u, fn) => { r[m + u] = fn; }, broadcast: (m) => messages.push(m) });
  return { store, r, messages };
}
const url = (q = '') => new URL('http://x/api/settings' + q);

test('sounds are off by default, and a state from before sounds reads the defaults', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sounds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { r } = routes(dir);
  const s = r['GET/api/settings']({ url: url() }).sounds;
  assert.equal(s.on, false);
  assert.equal(s.reply, 'ding');
  assert.equal(typeof s.volume, 'number');
  assert.deepEqual([s.toast, s.error], [true, 'soft'], 'a notice with each sound, and a sound for an agent error');
});

test('global sounds patch only the named fields, persist, broadcast, and refuse bad values', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sounds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { r, messages } = routes(dir);
  const voice = r['GET/api/settings']({ url: url() }).voice;
  const saved = r['PATCH/api/settings']({ body: { sounds: { on: true, reply: 'pop', volume: 0.3 } } });
  assert.deepEqual(saved.voice, voice, 'voice untouched');
  assert.equal(saved.sounds.on, true);
  assert.equal(saved.sounds.reply, 'pop');
  assert.equal(saved.sounds.blocked, 'knock');
  assert.deepEqual(messages.at(-1), { type: 'settings', settings: saved });
  for (const bad of [{ reply: 'boom' }, { volume: 2 }, { on: 'yes' }, { loud: true }]) {
    assert.throws(() => r['PATCH/api/settings']({ body: { sounds: bad } }), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.equal(r['PATCH/api/settings']({ body: { sounds: { say: 'none' } } }).sounds.say, 'none');
  // Folded again from the file.
  const again = routes(dir).r['GET/api/settings']({ url: url() }).sounds;
  assert.deepEqual([again.on, again.reply, again.volume, again.say], [true, 'pop', 0.3, 'none']);
});

test('a space overrides some sounds, can be silent, and null brings the global ones back', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-sounds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { r, store } = routes(dir, { sp1: true });
  r['PATCH/api/settings']({ body: { sounds: { on: true } } });
  r['PATCH/api/space/sounds']({ body: { space: 'sp1', sounds: { blocked: 'ping' } } });
  r['PATCH/api/space/sounds']({ body: { space: 'sp1', sounds: { on: false } } });
  assert.deepEqual(store.state.spaces.sp1.sounds, { blocked: 'ping', on: false });
  const eff = r['GET/api/settings']({ url: url('?space=sp1') }).sounds;
  assert.deepEqual([eff.on, eff.blocked, eff.reply], [false, 'ping', 'ding']);
  assert.equal(r['GET/api/settings']({ url: url() }).sounds.on, true);
  assert.throws(() => r['PATCH/api/space/sounds']({ body: { space: 'sp1', sounds: { reply: 'x' } } }), (e) => e.status === 400);
  r['PATCH/api/space/sounds']({ body: { space: 'sp1', sounds: { on: null } } });
  assert.deepEqual(store.state.spaces.sp1.sounds, { blocked: 'ping' }, 'a null field goes back to the global one');
  r['PATCH/api/space/sounds']({ body: { space: 'sp1', sounds: null } });
  assert.equal(store.state.spaces.sp1.sounds, null);
  assert.equal(r['GET/api/settings']({ url: url('?space=sp1') }).sounds.on, true);
});

test('space.sounds folds into the space and is validated', () => {
  const s = reduce(empty(), { op: 'space.sounds', space: 'a', sounds: { on: false } });
  assert.deepEqual(s.spaces.a.sounds, { on: false });
});

test('the CLI sets sounds globally and per space, one group per space call', () => {
  const env = { HC_TERMINAL_ID: 't1' };
  const g = parse(['settings', 'set', '--global', 'sounds.on', 'true', 'sounds.volume', '0.4', 'sounds.reply', 'pop'], env);
  assert.deepEqual([g.method, g.path, g.body], ['PATCH', '/api/settings', { sounds: { on: true, volume: 0.4, reply: 'pop' } }]);
  const sp = parse(['settings', 'set', 'sounds.on', 'false'], env);
  assert.deepEqual([sp.path, sp.body], ['/api/space/sounds', { terminal: 't1', sounds: { on: false } }]);
  const clear = parse(['settings', 'set', '--space', 'Research', 'sounds', 'null'], env);
  assert.deepEqual([clear.path, clear.body], ['/api/space/sounds', { space: 'Research', sounds: null }]);
  assert.ok(parse(['settings', 'set', 'sounds.on', 'true', 'voice.stt.language', 'pt'], env).usage);
  assert.ok(parse(['settings', 'set', '--global', 'sounds.loud', '1'], env).usage);
  const more = parse(['settings', 'set', '--global', 'sounds.toast', 'false', 'sounds.error', 'ping'], env);
  assert.deepEqual(more.body, { sounds: { toast: false, error: 'ping' } });
  const v = parse(['settings', 'set', 'voice.stt.language', 'pt'], env);
  assert.equal(v.path, '/api/space/voice');
});

test('the CLI round trip: a space silenced over the global sounds', async (t) => {
  const app = await boot();
  t.after(app.stop);
  const env = { ...app.env, HC_TERMINAL_ID: app.spaces[0].tabs[0].terminal };
  const run = async (...args) => { const out = (await execFile('bin/aimeros', args, { env })).stdout.trim(); try { return JSON.parse(out); } catch { return out; } };
  await run('settings', 'set', '--global', 'sounds.on', 'true', 'sounds.reply', 'chime');
  await run('settings', 'set', 'sounds.on', 'false');
  assert.equal(await run('settings', 'get', 'sounds.on'), false);
  assert.equal(await run('settings', 'get', 'sounds.reply'), 'chime');
  assert.equal(await run('settings', 'get', '--global', 'sounds.on'), true);
  const state = await (await fetch(app.url + '/api/state')).json();
  assert.deepEqual(state.spaces.find((s) => s.id === app.spaces[0].id).sounds, { on: false });
});
