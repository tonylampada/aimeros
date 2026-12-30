// The position inside the native app (docs/native-shell.md "The position", docs/plugins.md "Device
// permissions"): the app reads it, not the page, so it goes on behind the screen. The page tells the app when a
// view wants it, with the plugins that asked, and when none does any more; a fix the app hands the page reaches
// the views that asked, only while their pane shows. The app here is a stand-in: an object that keeps what it
// was told. The places are made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open } = require('./harness');

let t, page, S;
const FRAME = '#view .pane.on.plugin iframe';
const frame = () => page.frameLocator(FRAME);
const inView = (f, arg) => frame().locator('body').evaluate(f, arg);
const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const posted = () => page.evaluate(() => window.posted.splice(0).filter((m) => m.type.startsWith('position')));
const app = (msg) => page.evaluate((m) => window.aimerosShell.receive(m), msg);
const seen = () => inView(() => window.__pos);
const view = async (id, name) => { await t.api('/api/pane/open', { space: S, target: `plugin:${id}/${name}` }); await until(async () => (await frame().locator('#out').textContent()) === `${id}/${name}`, `the ${name} view of ${id} is up`); };
const FIX = { lat: -0.0123, lon: 0.0456, accuracy: 6, heading: 181, speed: 5.2, altitude: 30, at: 1700000000000 };

const PAGE = (id, name) => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>${id}</title><p id="out">…</p>
  <script src="/assets/aimeros-plugin.js"></script><script>
  (async () => {
    const A = window.aimeros, P = window.__pos = { fixes: [], errors: [] };
    A.on('position', (f) => P.fixes.push(f));
    A.on('positionError', (e) => P.errors.push(e));
    window.start = async (o) => { try { return await A.position.start(o); } catch (e) { return 'refused ' + e.status + ': ' + e.message; } };
    window.stop = () => A.position.stop();
    await A.ready;
    document.getElementById('out').textContent = '${id}/${name}';
  })();
  </script>`;
const plugin = (id) => ({
  'plugin.json': JSON.stringify({ id, name: id, version: '0.0.1', contributes: { views: { map: { title: `${id} map`, permissions: ['geolocation'] }, plain: { title: `${id} plain` } } } }),
  'views/map.html': PAGE(id, 'map'),
  'views/plain.html': PAGE(id, 'plain'),
});

test.before(async () => {
  t = await open({ spaces: [{ name: '🧭 Trail', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id;
  for (const id of ['trail', 'atlas']) for (const [name, body] of Object.entries(plugin(id))) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, id, name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, id, name), body);
  }
  for (const id of ['trail', 'atlas']) await t.api('/api/plugin/enable', { id });
  // The app around the page: it says it reads the position, and keeps what the page tells it. The browser's
  // own geolocation is counted, to see it is never asked.
  await page.addInitScript(() => {
    window.posted = [];
    window.aimerosShell = { position: true, post: (m) => window.posted.push(m) };
    window.__watched = 0;
    if (navigator.geolocation) navigator.geolocation.watchPosition = () => { window.__watched++; return 1; };
  });
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
});
test.after(async () => { if (t) await t.stop(); });

test('a view that did not ask for the position is refused, and the app is told nothing', async () => {
  await view('trail', 'plain');
  assert.strictEqual(await inView(() => window.start()), 'refused 0: this view did not ask for "geolocation" (views.plain.permissions in plugin.json)');
  assert.deepStrictEqual(await posted(), []);
});

test('a view that asked: the app is told to start, for that plugin, and the browser is never asked', async () => {
  await view('trail', 'map');
  assert.deepStrictEqual(await posted(), [], 'nothing before the view asks');
  assert.strictEqual(await inView(() => window.start()), true);
  assert.deepStrictEqual(await posted(), [{ type: 'position.start', high: true, for: ['trail'] }]);
  assert.strictEqual(await inView(() => window.start()), true);
  assert.deepStrictEqual(await posted(), [], 'asked twice, told once');
  assert.strictEqual(await page.evaluate(() => window.__watched), 0);
});

test('a fix the app hands the page reaches the view, as the device said it', async () => {
  await app({ type: 'position', fix: FIX });
  await until(async () => (await seen()).fixes.length === 1, 'the fix arrives');
  assert.deepStrictEqual((await seen()).fixes[0], FIX);
  await app({ type: 'position', fix: { lat: 0.5, lon: -0.25, heading: -1, speed: 'fast' } });
  await until(async () => (await seen()).fixes.length === 2, 'the next one arrives');
  const f = (await seen()).fixes[1];
  assert.deepStrictEqual([f.lat, f.lon, f.accuracy, f.heading, f.speed, f.altitude], [0.5, -0.25, null, -1, null, null]);
  for (const junk of [{ type: 'position' }, { type: 'position', fix: { lat: 'x', lon: 1 } }, { type: 'position', fix: null }, null, 'position']) await app(junk);
  await pause(300);
  assert.strictEqual((await seen()).fixes.length, 2, 'a fix with no place is none');
});

test('behind another pane the view hears no fix, and the app is not told to stop', async () => {
  await view('trail', 'plain');
  await app({ type: 'position', fix: { ...FIX, lat: 0.1 } });
  await pause(300);
  assert.deepStrictEqual(await posted(), [], 'the app goes on reading: that is what it is for');
  await view('trail', 'map');
  assert.strictEqual((await seen()).fixes.length, 2, 'what came while it was hidden is not kept for it');
  await app({ type: 'position', fix: { ...FIX, lat: 0.2 } });
  await until(async () => (await seen()).fixes.length === 3, 'in front again, it hears the next');
  assert.strictEqual((await seen()).fixes[2].lat, 0.2);
});

test('the page hidden and back in front: not stopped, and told to start once more', async () => {
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await pause(200);
  assert.deepStrictEqual(await posted(), [], 'a locked screen stops nothing');
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  assert.deepStrictEqual(await posted(), [{ type: 'position.start', high: true, for: ['trail'] }], 'the app may have stopped by itself meanwhile');
});

test('a second plugin that asks is named too, and one that stops is named no more', async () => {
  await view('atlas', 'map');
  assert.strictEqual(await inView(() => window.start({ highAccuracy: false })), true);
  assert.deepStrictEqual(await posted(), [{ type: 'position.start', high: true, for: ['atlas', 'trail'] }]);
  await app({ type: 'position', fix: { ...FIX, lat: 0.3 } });
  await until(async () => (await seen()).fixes.length === 1, 'the view in front hears it');
  assert.strictEqual(await inView(() => window.stop()), true);
  assert.deepStrictEqual(await posted(), [{ type: 'position.start', high: true, for: ['trail'] }]);
  await app({ type: 'position', fix: { ...FIX, lat: 0.4 } });
  await pause(300);
  assert.strictEqual((await seen()).fixes.length, 1, 'a view that stopped hears no more');
});

test('what the app could not do is told as the browser would tell it', async () => {
  await view('trail', 'map');
  await app({ type: 'position.error', code: 'denied', message: 'Location is off for AimerOS' });
  await app({ type: 'position.error', code: 'weather' });
  await until(async () => (await seen()).errors.length === 2, 'the errors arrive');
  assert.deepStrictEqual((await seen()).errors, [{ code: 'denied', message: 'Location is off for AimerOS' }, { code: 'unavailable', message: '' }]);
});

test('the pane closed: the app is told to stop', async () => {
  const id = await page.locator('#view .pane.on.plugin').getAttribute('data-pane');
  await t.api('/api/pane/close', { space: S, pane: id });
  await until(async () => { const p = await posted(); return p.length && p; }, 'the app is told').then((p) => assert.deepStrictEqual(p, [{ type: 'position.stop' }]));
  assert.strictEqual(await page.evaluate(() => window.__watched), 0);
  assert.deepStrictEqual(t.errors, []);
});

test('a page loaded again with no view that asks: an app still reading is told to stop', async () => {
  await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...a) => real(fn, ms === 20000 ? 300 : ms, ...a); });
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await until(async () => { const p = await posted(); return p.length && p; }, 'the app is told').then((p) => assert.deepStrictEqual(p, [{ type: 'position.stop' }]));
});
