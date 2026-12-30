// The position the native app sends (lib/routes/position.js, docs/native-shell.md "The position"): a fix goes
// to the backends of the plugins the app names, when they may have it, and nowhere else. The plugins and the
// places here are made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { boot } = require('./helpers/core');

let t;
const post = (body, init = {}) => fetch(`${t.url}/api/device/position`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...init });
const sent = async (body) => { const r = await post(body); return [r.status, await r.json()]; };
const got = (id) => t.get(`/api/plugins/${id}/got`);
const FIX = { lat: -0.0123, lon: 0.0456, accuracy: 8, heading: 90, speed: 4.5, altitude: 12, at: 1700000000000 };

// trail: a view that may ask for the position, and a backend that takes it. blind: a backend that would take
// it, but no view of it may ask. deaf: a view that may ask, and a backend that takes none.
const BACKEND = `
const S = { got: [], keep: undefined, boom: false };
exports.routes = (router) => {
  router.get('/got', () => S.got);
  router.post('/mood', ({ body }) => { Object.assign(S, body); return {}; });
};
exports.position = (fix, ctx) => { S.got.push({ ...fix, plugin: ctx.id }); if (S.boom) throw new Error('boom'); return S.keep; };
`;
const plugin = (id, { permissions, backend = BACKEND }) => ({
  'plugin.json': JSON.stringify({ id, name: id, version: '0.0.1', contributes: { views: { map: { title: 'Map', ...(permissions ? { permissions } : {}) } }, backend: 'backend.js' } }),
  'views/map.html': '<!doctype html><title>map</title>',
  'backend.js': backend,
});
const PLUGINS = {
  trail: plugin('trail', { permissions: ['geolocation'] }),
  blind: plugin('blind', {}),
  deaf: plugin('deaf', { permissions: ['geolocation'], backend: "exports.routes = (router) => { router.get('/got', () => []); };" }),
};

test.before(async () => {
  t = await boot();
  for (const [id, files] of Object.entries(PLUGINS)) for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, id, name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, id, name), body);
  }
  for (const id of Object.keys(PLUGINS)) await t.api('/api/plugin/enable', { id });
});
test.after(async () => { if (t) await t.stop(); });

test('a fix goes to the backend of the plugin whose view asked, with the device that sent it', async () => {
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['trail'] }), [200, { keep: true }]);
  const [f] = await got('trail');
  assert.deepStrictEqual({ ...f, device: null }, { ...FIX, device: null, plugin: 'trail' });
  assert.deepStrictEqual(Object.keys(f.device).sort(), ['id', 'name'], 'who sent it, and nothing more of them');
});

test('what the device did not say, or said wrongly, is null; a fix with no place is refused', async () => {
  await sent({ fix: { lat: 0.5, lon: -0.25, accuracy: -3, heading: 720, speed: 'fast', at: 'now' }, for: ['trail'] });
  const f = (await got('trail')).at(-1);
  assert.deepStrictEqual([f.lat, f.lon, f.accuracy, f.heading, f.speed, f.altitude], [0.5, -0.25, null, null, null, null]);
  assert(Math.abs(f.at - Date.now()) < 5000, 'a fix with no time is of now');
  const before = (await got('trail')).length;
  for (const fix of [undefined, {}, { lat: 91, lon: 0 }, { lat: 0, lon: 181 }, { lat: '0', lon: '0' }, { lat: NaN, lon: 0 }, 'here']) {
    const [status, body] = await sent({ fix, for: ['trail'] });
    assert.strictEqual(status, 400, JSON.stringify(fix));
    assert.match(body.error, /need fix/);
  }
  assert.strictEqual((await got('trail')).length, before, 'and it reaches no backend');
});

test('only the plugins named, and only one that may have it', async () => {
  const count = async () => [(await got('trail')).length, (await got('blind')).length];
  const before = await count();
  assert.deepStrictEqual(await sent({ fix: FIX }), [200, { keep: false }], 'named for nobody: nobody gets it');
  assert.deepStrictEqual(await sent({ fix: FIX, for: 'trail' }), [200, { keep: false }], 'a list, or nothing');
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['blind'] }), [200, { keep: false }], 'no view of it may ask for the position');
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['deaf'] }), [200, { keep: false }], 'its backend takes none');
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['nobody', '../trail', 7, null] }), [200, { keep: false }], 'no such plugin');
  assert.deepStrictEqual(await count(), before);
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['blind', 'trail', 'trail', 'deaf'] }), [200, { keep: true }], 'one of them wants it');
  assert.deepStrictEqual(await count(), [before[0] + 1, before[1]], 'named twice, told once');
});

test('the answer says whether the next fix is still wanted: a backend that returns false wants none', async () => {
  await t.api('/api/plugins/trail/mood', { keep: false });
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['trail'] }), [200, { keep: false }]);
  await t.api('/api/plugins/trail/mood', { keep: true });
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['trail'] }), [200, { keep: true }]);
  await t.api('/api/plugins/trail/mood', { keep: null });
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['trail'] }), [200, { keep: true }], 'only false says no');
});

test('a plugin that is off gets nothing', async () => {
  await t.api('/api/plugin/enable', { id: 'trail', on: false });
  assert.deepStrictEqual(await sent({ fix: FIX, for: ['trail'] }), [200, { keep: false }]);
  await t.api('/api/plugin/enable', { id: 'trail', on: true });
  assert.deepStrictEqual(await got('trail'), [], 'loaded anew, it has seen none');
});

test('only a paired device: no key is refused, and a view\'s signature does not open it', async () => {
  const bare = await t.raw(`${t.url}/api/device/position`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fix: FIX, for: ['trail'] }) });
  assert.strictEqual(bare.status, 401);
  const { token } = await t.get('/api/auth/view?scope=plugin:trail');
  const view = await t.raw(`${t.url}/v/${token}/api/device/position`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fix: FIX, for: ['trail'] }) });
  assert.strictEqual(view.status, 403);
  const site = await post({ fix: FIX, for: ['trail'] }, { headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example' } });
  assert.strictEqual(site.status, 403, 'nor a page of another site');
  assert.deepStrictEqual(await got('trail'), []);
});

test('a position is never written: not to the state folder, not to the log, also when a backend fails on it', async () => {
  const fix = { ...FIX, lat: -0.071234, lon: 0.082345 };
  await t.api('/api/plugins/trail/mood', { boom: true });
  assert.deepStrictEqual(await sent({ fix, for: ['trail'] }), [200, { keep: true }], 'a backend that failed on one fix is given the next');
  await t.api('/api/plugins/trail/mood', { boom: false });
  assert.match(t.log(), /plugin trail: position: boom/);
  const marks = ['0.071234', '0.082345'];
  for (const m of marks) assert(!t.log().includes(m), 'the log has no coordinate');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const file of walk(t.stateDir)) for (const m of marks) assert(!fs.readFileSync(file).includes(m), `${path.relative(t.stateDir, file)} holds a coordinate`);
});
