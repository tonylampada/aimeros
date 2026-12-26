// The GPS plugin in a real browser (docs/plugins.md, "The GPS plugin"): the pane shows where the device is and
// follows it, an agent sets a route with the plugin's verbs and is told the turn, the new route and the
// arrival, places are held, searched, pinned and pointed at, and the same pane works on a phone.
//
// Nothing here is real: the device's position is Chrome's stand-in for one (Playwright's geolocation), the
// town is made up and stands in the open sea (test/fixtures/gps/fake-osm.js), and the tile, geocoding,
// routing and places servers are that fixture. No test reaches a public server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { open, pointerIn, PHONE } = require('./harness');
const fake = require('../fixtures/gps/fake-osm.js');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const HEARD = path.join(os.tmpdir(), `am-gps-e2e-${process.pid}.txt`);
const STANDIN = path.join(__dirname, '..', 'fixtures', 'plugins', 'claude');
const SHOTS = process.env.GPS_SHOTS;
let t, page, agent, osm, S;
const asked = []; // what the browser itself asked of the stand-in servers: nothing, ever
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: agent }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const FRAME = '#view .pane.on.plugin iframe';
const frame = (p = page) => p.frameLocator(FRAME);
const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const heard = () => { try { return fs.readFileSync(HEARD, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const st = (p = page) => frame(p).locator('body').evaluate(() => window.__gps.state());
const xy = (lat, lon, p = page) => frame(p).locator('body').evaluate((_, a) => window.__gps.xyOf(a[0], a[1]), [lat, lon]);
const placeAt = (x, y, p = page) => frame(p).locator('body').evaluate((_, a) => window.__gps.placeAt(a[0], a[1]), [x, y]);
const text = (sel, p = page) => frame(p).locator(sel).textContent();
const shown = (sel, p = page) => frame(p).locator(sel).isVisible();
const top = (sel, p = page) => frame(p).locator(sel).first().evaluate((e) => e.getBoundingClientRect().top);
const near = (a, b, tol = 1e-5) => Math.abs(a - b) <= tol;
const backend = async () => (await fetch(`${t.url}/api/plugins/gps/state`)).json();
const settings = (s) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'gps', settings: s }) });
const shot = async (name, p = page) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
// The device moves: the pane has the new place, and so has the backend (the pane posts one fix a second).
async function moveTo(lat, lon, p = page) {
  await p.context().setGeolocation({ latitude: lat, longitude: lon, accuracy: 8 });
  await until(async () => { const s = await st(p); return s.fix && near(s.fix.lat, lat) && near(s.fix.lon, lon); }, `the pane at ${lat}, ${lon}`);
  await until(async () => { const f = (await backend()).fix; return f && near(f.lat, lat) && near(f.lon, lon); }, `the backend at ${lat}, ${lon}`);
}
// A point of the pane, in the page's own measures.
const inPage = async (x, y, p = page) => { const b = await p.locator(FRAME).boundingBox(); return [b.x + x, b.y + y]; };
const refs = () => page.evaluate(() => window.__refs);
const picking = () => page.evaluate(() => document.body.classList.contains('picking'));

// A plugin of the user's with two views: one asked for nothing, one for the voice.
const PROBE = {
  'plugin.json': JSON.stringify({ id: 'probe', name: 'Probe', version: '0.0.1', description: 'Asks the bridge for the device.', contributes: { views: { plain: { title: 'Plain' }, voiced: { title: 'Voiced', permissions: ['speech'] } } } }),
  'views/plain.html': `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>probe</title><p id="out">…</p>
    <script src="/assets/aimeros-plugin.js"></script><script>
    (async () => {
      const A = window.aimeros; await A.ready;
      const out = [];
      for (const [name, ask] of [['position', () => A.position.start()], ['wakeLock', () => A.wakeLock.request()], ['say', () => A.say('hello')]]) {
        try { out.push(name + ': ' + JSON.stringify(await ask())); } catch (e) { out.push(name + ': ' + e.message); }
      }
      document.getElementById('out').textContent = out.join('\\n');
    })();
    </script>`,
  'views/voiced.html': `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>probe</title><p id="out">…</p>
    <script src="/assets/aimeros-plugin.js"></script><script>
    (async () => { const A = window.aimeros; await A.ready; document.getElementById('out').textContent = 'say: ' + JSON.stringify(await A.say('In 300 metres, turn left.')); })();
    </script>`,
};

test.before(async () => {
  fs.rmSync(HEARD, { force: true });
  osm = await fake.start();
  // Read by the plugin's backend when the server loads it: no pause between calls to the stand-in servers, and
  // a new route as soon as three readings in a row are off the old one.
  Object.assign(process.env, { AIMEROS_GPS_PACE_MS: '0', AIMEROS_GPS_OFF_MS: '1', AIMEROS_GPS_REROUTE_MS: '1', AIMEROS_GPS_TELL_MS: '0' });
  t = await open({ spaces: [{ name: '🚗 Drive', tabs: 1, argv: [process.execPath, STANDIN, HEARD] }] });
  page = t.page; S = t.spaces[0].id;
  agent = t.spaces[0].tabs[0].terminal;
  page.on('request', (r) => { if (r.url().startsWith(osm.url)) asked.push(r.url()); });
  for (const [name, body] of Object.entries(PROBE)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, 'probe', name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, 'probe', name), body);
  }
  await t.api('/api/plugin/enable', { id: 'probe' });
  await t.api('/api/plugin/enable', { id: 'gps' });
  assert.strictEqual((await settings(osm.settings)).status, 200);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 0.004, longitude: 0.004, accuracy: 8 });
  // Headless Chrome refuses the screen lock, so the page gets a stand-in that keeps what was asked of it; and
  // the watch on the position is counted when it is dropped.
  await page.evaluate(() => {
    window.__wl = [];
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async (kind) => {
      window.__wl.push(`request ${kind}`);
      const lock = new EventTarget();
      lock.released = false;
      lock.release = async () => { if (lock.released) return; lock.released = true; window.__wl.push('release'); lock.dispatchEvent(new Event('release')); };
      return lock;
    } } });
    window.__cleared = 0;
    const clear = navigator.geolocation.clearWatch.bind(navigator.geolocation);
    navigator.geolocation.clearWatch = (id) => { window.__cleared++; return clear(id); };
    window.__refs = [];
    AM.on('pane.ref', (r) => window.__refs.push(r));
  });
  await page.evaluate((x) => AM.select(x), { conv: agent, mode: 'chat' });
  await until(async () => {
    const fg = ((await t.hc.call('terminal.get', { terminal: agent })) || {}).foreground || {};
    return /(^|[\s/])claude(\s|$)/.test([fg.name, ...(fg.argv || [])].join(' '));
  }, 'hc sees the stand-in agent', 20000);
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});
test.after(async () => { if (t) await t.stop(); if (osm) await osm.stop(); fs.rmSync(HEARD, { force: true }); });

test('the pane shows where the device is: asked of the app, drawn on tiles that come through the backend', async () => {
  await t.api('/api/pane/open', { space: S, target: 'plugin:gps/map' });
  await page.waitForSelector(FRAME);
  assert.strictEqual(await page.locator(FRAME).getAttribute('allow'), 'geolocation *; screen-wake-lock *', 'what the view declared, and no more');
  assert.strictEqual(await page.locator(FRAME).getAttribute('referrerpolicy'), 'no-referrer');
  await until(async () => (await st()).geo === 'ok', 'the position reaches the view');
  const s = await st();
  assert.ok(near(s.fix.lat, 0.004) && near(s.fix.lon, 0.004) && s.fix.accuracy === 8 && !s.remote, JSON.stringify(s.fix));
  assert.ok(near(s.center[0], 0.004, 1e-4) && near(s.center[1], 0.004, 1e-4), 'the map is where the device is');
  assert.deepStrictEqual([s.zoom, s.follow, s.route, s.banner, s.status, s.night], [16, true, null, null, null, true]);
  assert.ok(await shown('[data-me] > *'), 'the mark of the device');
  assert.strictEqual(await text('#attr'), '© OpenStreetMap contributors');
  assert.strictEqual(await text('#findt'), 'Where to?');
  // Tiles: asked of the plugin's backend, which asks the tile server under its own name.
  await until(async () => (await st()).tiles >= 6, 'tiles are drawn');
  const src = await frame().locator('img.leaflet-tile-loaded').first().getAttribute('src');
  assert.match(src, /^\/api\/plugins\/gps\/tile\/16\/\d+\/\d+\.png$/);
  assert.ok(osm.of('tiles').length >= 6 && osm.of('tiles').every((c) => /^AimerOS-GPS\/\d+\.\d+\.\d+ \(a self-hosted AimerOS plugin\)$/.test(c.ua)), 'the tile server is asked by the backend');
  // The backend has the fix, in memory; the screen is kept on while the map follows.
  await until(async () => { const f = (await backend()).fix; return f && near(f.lat, 0.004); }, 'the backend has the position');
  await until(async () => (await st()).held === true, 'the screen is held on');
  assert.deepStrictEqual(await page.evaluate(() => window.__wl), ['request screen']);
  await shot('desk-1-position');
});

test('it follows and turns with the way the device goes; a drag lets go, the button takes it back', async () => {
  await moveTo(0.004, 0.00412); // 13 m east
  await until(async () => { const s = await st(); return s.turned && Math.abs(s.heading - 90) < 2 && Math.abs(s.rot - 90) < 2 && near(s.center[1], 0.00412, 1e-4); }, 'heading east: the map turns east up and follows');
  assert.ok(await shown('#speed'), 'the speed, read from the move');
  assert.strictEqual(await frame().locator('#follow').getAttribute('aria-pressed'), 'true');
  // A drag: the map is the user's now.
  await pointerIn(page, frame().locator('#stage'));
  const [x, y] = await inPage(300, 420);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 20, y + i * 10);
  await page.mouse.up();
  await until(async () => (await st()).follow === false, 'the drag ends the following');
  assert.strictEqual(await frame().locator('#follow').getAttribute('aria-pressed'), 'false');
  await until(async () => (await st()).rot === 0, 'north is up again');
  const moved = (await st()).center;
  await moveTo(0.004, 0.0098);
  assert.deepStrictEqual((await st()).center, moved, 'the map stays where the user left it');
  await frame().locator('#follow').click();
  await until(async () => { const s = await st(); return s.follow && near(s.center[1], 0.0098, 1e-4) && near(s.center[0], 0.004, 1e-4); }, 'back on the device');
});

test('a place held under the pointer gets its name and a card; a search finds places; one is pinned', async () => {
  const at = await xy(0.0052, 0.0098);
  const [x, y] = await inPage(at.x, at.y);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await until(() => shown('#card'), 'the card of the place held');
  await page.mouse.up();
  await until(async () => /Porto Nulo$/.test(await text('#cname')), 'its address, asked of the backend');
  const card = (await st()).card;
  assert.ok(near(card.lat, 0.0052, 3e-5) && near(card.lon, 0.0098, 3e-5), `the place under the pointer, on a turned map: ${card.lat}, ${card.lon}`);
  assert.match(await text('#csub'), /^150 m · 0\.005\d\d, 0\.009\d\d$/);
  assert.strictEqual(await frame().locator('[data-held]').count(), 1, 'and its mark on the map');
  await shot('desk-2-held');
  await frame().locator('#cx').click();
  await until(async () => !(await shown('#card')) && !(await frame().locator('[data-held]').count()), 'the card closes');
  // The search.
  await frame().locator('#find').click();
  await frame().locator('#sq').fill('mercado girassol');
  await frame().locator('#sq').press('Enter');
  await until(async () => (await frame().locator('#slist li').count()) === 2, 'two places found');
  assert.deepStrictEqual(await frame().locator('#slist li b').allTextContents(), ['Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo', 'Mercado Girassol Norte, Avenida do Recife 7, Porto Nulo']);
  assert.strictEqual(osm.of('nominatim').filter((c) => c.path.endsWith('/search')).at(-1).query.q, 'mercado girassol');
  await shot('desk-3-search');
  await frame().locator('#slist li').first().click();
  await until(async () => (await text('#cname')) === 'Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo', 'its card');
  assert.strictEqual((await st()).follow, false, 'the map went to the place');
  await frame().locator('#cpin').click();
  await until(async () => (await frame().locator('[data-pin]').count()) === 1, 'the pin on the map');
  assert.deepStrictEqual((await backend()).trip.pins.map((p) => [p.label, p.lat, p.lon, p.kind]), [['Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo', 0.006, 0.022, 'pin']]);
  await frame().locator('#follow').click();
  await until(async () => (await st()).follow, 'following again');
});

test('the agent asks where the user is, and sets a route: the line, the next turn, the time, the list of turns', async () => {
  const where = await cli('gps', 'where');
  assert.match(where, /^Position: 0\.00400, 0\.00980 \(±8 m\), fix (now|\d+ s ago)\nNear: Avenida Atlântica \d+, Porto Nulo\n/);
  assert.match(where, /\nRoute: none\nPins: 1\) Mercado Girassol, /);
  const out = await cli('gps', 'route', 'Padaria', 'Aurora');
  assert.match(out, /^Destination: Padaria Aurora, Avenida das Marés 120, Porto Nulo \(0\.01200, 0\.01800\)\nRoute: to Padaria Aurora, Avenida das Marés 120, Porto Nulo · 1\.8 km, 3 min left · ETA \d\d:\d\d · by car\nNext: in 450 m, turn left onto Rua Oito\nThen: in 1\.4 km, turn right onto Avenida das Marés/);
  await until(async () => { const s = await st(); return s.route && s.banner && s.banner.kind === 'turn'; }, 'the route reaches the pane');
  const s = await st();
  assert.deepStrictEqual([s.route.steps, s.route.dest.name, s.follow], [4, 'Padaria Aurora, Avenida das Marés 120, Porto Nulo', true]);
  assert.deepStrictEqual(s.banner, { kind: 'turn', dist: '450 m', text: 'Turn left onto Rua Oito', then: 'then turn right onto Avenida das Marés · 900 m' });
  assert.match(await frame().locator('#map path.gps-line').getAttribute('d'), /^M[-\d. ]+(L[-\d. ]+){3,}/, 'the line of the route');
  assert.ok(await shown('[data-dest] .up b'), 'the destination has its mark');
  assert.match(await text('#teta'), /^\d\d:\d\d$/);
  assert.strictEqual(await text('#tleft'), '3 min · 1.8 km');
  await shot('desk-4-route');
  // The turns, one under the other.
  await frame().locator('#trip').click();
  await until(async () => (await frame().locator('#slist li[data-step]').count()) === 4, 'the list of turns');
  assert.deepStrictEqual(await frame().locator('#slist li b').allTextContents(), ['Head east on Avenida Atlântica', 'Turn left onto Rua Oito', 'Turn right onto Avenida das Marés', 'Arrive at Padaria Aurora, Avenida das Marés 120, Porto Nulo']);
  assert.strictEqual(await frame().locator('#slist li[data-on] b').textContent(), 'Turn left onto Rua Oito');
  await shot('desk-5-turns');
  await frame().locator('#sx').click();
  await until(async () => !(await shown('#sheet')), 'the list closes');
});

test('◎ in the pane: a place of the map, the next turn and the device\'s mark become references', async () => {
  // A place: the target is on, the pointer is over the map, the click is the pick.
  await page.click('#addr [data-target]');
  assert.ok(await picking());
  const want = await placeAt(260, 330);
  const [x, y] = await inPage(260, 330);
  await page.mouse.move(x - 4, y - 4);
  await page.mouse.move(x, y);
  await until(async () => (await frame().locator('.pickel').count()) === 1 && (await frame().locator('[data-pickbox]').count()) === 1, 'the place under the pointer is marked');
  await shot('desk-6-pick');
  await page.mouse.click(x, y);
  await until(async () => (await refs()).length === 1, 'a reference to the place');
  const place = (await refs())[0];
  assert.deepStrictEqual([place.pane, place.src, place.kind], ['GPS', 'plugin:gps/map', 'map point']);
  const m = /^GPS · (-?\d+\.\d{5}), (-?\d+\.\d{5})$/.exec(place.label);
  assert.ok(m && near(Number(m[1]), want[0], 2e-5) && near(Number(m[2]), want[1], 2e-5), `${place.label} is the place under the pointer (${want})`);
  assert.match(place.text, /^\d+ m (north|northeast|east|southeast|south|southwest|west|northwest) of the position/);
  assert.ok(!(await picking()), 'one pick and the mode ends');
  assert.strictEqual(await frame().locator('.pickel').count(), 0, 'and the mark is gone');
  // The next turn, by its banner.
  await page.click('#addr [data-target]');
  await frame().locator('#binstr').hover();
  await until(async () => Math.abs((await top('[data-pickbox]')) + 2 - (await top('#banner'))) <= 4, 'the outline on the banner');
  await frame().locator('#binstr').click();
  await until(async () => (await refs()).length === 2, 'a reference to the turn');
  const turn = (await refs())[1];
  assert.deepStrictEqual([turn.kind, turn.label], ['maneuver', 'GPS · turn 2 of 4 · Turn left onto Rua Oito']);
  assert.match(turn.text, /^in 450 m; 1\.8 km and 3 min left to Padaria Aurora, Avenida das Marés 120, Porto Nulo$/);
  assert.strictEqual((await st()).sheet, null, 'the click was the pick\'s, not the banner\'s');
  // The device's own mark.
  await page.click('#addr [data-target]');
  await frame().locator('[data-me] svg').hover();
  await until(async () => Math.abs((await top('[data-pickbox]')) + 2 - (await top('[data-me] svg'))) <= 6, 'the outline on the device\'s mark');
  await frame().locator('[data-me] svg').click();
  await until(async () => (await refs()).length === 3, 'a reference to the position');
  const me = (await refs())[2];
  assert.deepStrictEqual([me.kind, me.label], ['position', 'GPS · your position · 0.00400, 0.00980']);
  assert.strictEqual((await st()).card, null, 'the click was the pick\'s: no card opened');
  assert.deepStrictEqual(await page.locator('#atts .att.ref').evaluateAll((els) => els.map((e) => e.title.split('\n')[0])), [`GPS › ${place.label}`, 'GPS › GPS · turn 2 of 4 · Turn left onto Rua Oito', 'GPS › GPS · your position · 0.00400, 0.00980']);
  while (await page.locator('#atts .att.ref [data-unatt]').count()) await page.locator('#atts .att.ref [data-unatt]').first().click();
});

test('the agent is told the turn ahead, once, in one short line', async () => {
  await moveTo(0.004, 0.0118);
  const line = await until(() => heard().find((l) => l.startsWith('🧭 GPS: In ')), 'the turn is told to the agent');
  assert.match(line, /^🧭 GPS: In 250 m, turn left onto Rua Oito\. 1\.\d km and \d min to go, ETA \d\d:\d\d\. \(A turn cue from the GPS pane: say it to the user in a few words\. More: aimeros gps where\)$/);
  assert.match((await t.hc.call('terminal.read', { terminal: agent })).text, /told: 🧭 GPS: In 250 m, turn left onto Rua Oito\./, 'typed into the conversation of the agent that set the route');
  assert.deepStrictEqual((await st()).banner.dist, '250 m');
  await moveTo(0.004, 0.0122);
  assert.strictEqual((await st()).banner.dist, '200 m');
  assert.strictEqual(heard().filter((l) => l.includes('turn left onto Rua Oito')).length, 1, 'a turn is told once');
  await shot('desk-7-turn');
});

test('off the route: a new one from where the device is, drawn, and told to the agent', async () => {
  const first = (await st()).route.id;
  await moveTo(0.0034, 0.0122);
  await moveTo(0.0028, 0.0122);
  await moveTo(0.0022, 0.0122);
  await until(async () => { const s = await st(); return s.route && s.route.id !== first && s.banner && s.banner.kind === 'turn'; }, 'a new route in the pane');
  const line = await until(() => heard().find((l) => l.startsWith('🧭 GPS: off the route')), 'the agent is told of the new route');
  assert.match(line, /^🧭 GPS: off the route: a new one to Padaria Aurora, Avenida das Marés 120, Porto Nulo, \d\.\d km and \d min to go, ETA \d\d:\d\d\. Next: in \d+ m, turn left onto Rua \w+\./);
  const r = (await backend()).trip.route;
  assert.deepStrictEqual([r.line[0], r.dest.lat, r.dest.lon], [[0.0022, 0.0122], 0.012, 0.018], 'it starts where the device is');
  assert.strictEqual(heard().filter((l) => l.startsWith('🧭 GPS: off the route')).length, 1);
  await shot('desk-8-rerouted');
});

test('the arrival: said on the map, told to the agent once, and the route ends with a press', async () => {
  await moveTo(0.012, 0.01795);
  await until(async () => (await st()).banner && (await st()).banner.kind === 'arrived', 'the banner says so');
  assert.deepStrictEqual([await text('#bdist'), await text('#binstr')], ['Arrived', 'Padaria Aurora, Avenida das Marés 120, Porto Nulo']);
  await until(() => heard().includes('🧭 GPS: arrived at Padaria Aurora, Avenida das Marés 120, Porto Nulo.'), 'the agent is told');
  assert.match(await cli('gps', 'where'), /\nRoute: arrived at Padaria Aurora, /);
  await shot('desk-9-arrived');
  await frame().locator('#bdone').click();
  await until(async () => { const s = await st(); return !s.dest && !s.route && !s.banner; }, 'the route is gone');
  assert.strictEqual((await backend()).trip.dest, null);
  assert.strictEqual(heard().filter((l) => l.startsWith('🧭 GPS: arrived')).length, 1);
  // Every line the agent got, the whole drive: one turn, one new route (and the turn of it, at most), one arrival.
  assert.ok(heard().length <= 5, `rare and short: ${heard().join(' | ')}`);
});

test('near and pin: the agent\'s finds are numbered pins, a pin of its own has its label, a press on one opens its card', async () => {
  await moveTo(0.0099, 0.0146);
  const out = await cli('gps', 'near', 'fuel');
  assert.strictEqual(out.split('\n').slice(0, 3).join('\n'), '2 found for "fuel" near the position, shown as pins:\n1) Posto Estrela: 50 m away (0.01010, 0.01500)\n2) Posto Cometa: 1.1 km away (0.01800, 0.02020)');
  await until(async () => (await frame().locator('[data-pin][data-kind="poi"]').count()) === 2, 'two numbered pins');
  assert.deepStrictEqual(await frame().locator('[data-pin][data-kind="poi"] em').allTextContents(), ['1', '2']);
  assert.strictEqual((await st()).follow, false, 'the map shows them all');
  for (const [lat, lon] of [[0.0101, 0.015], [0.018, 0.0202]]) { const p = await xy(lat, lon), b = await page.locator(FRAME).boundingBox(); assert.ok(p.x > 0 && p.x < b.width && p.y > 0 && p.y < b.height, `the pin at ${lat}, ${lon} is on screen`); }
  assert.match(await cli('gps', 'pin', '0.0105,0.0152', 'Meet here'), /^Pinned: Meet here \(0\.01050, 0\.01520\)/);
  await until(async () => (await frame().locator('[data-pin]').count()) === 4, 'the pin of the agent');
  await shot('desk-10-pins');
  // ◎ on the pin: a reference with its label.
  const n = (await refs()).length;
  await page.click('#addr [data-target]');
  await frame().locator('[data-pin][data-kind="pin"]', { hasText: 'Meet here' }).locator('.up em').hover();
  await until(async () => (await frame().locator('[data-pickbox]').count()) === 1, 'the outline on the pin');
  await frame().locator('[data-pin][data-kind="pin"]', { hasText: 'Meet here' }).locator('.up em').click();
  await until(async () => (await refs()).length === n + 1, 'a reference to the pin');
  const pin = (await refs())[n];
  assert.deepStrictEqual([pin.pane, pin.kind, pin.label], ['GPS', 'pin', 'GPS · pin · Meet here']);
  assert.match(pin.text, /^0\.01050, 0\.01520; \d+ m \w+ of the position$/);
  assert.ok(!(await picking()) && !(await shown('#card')), 'the click was the pick\'s');
  while (await page.locator('#atts .att.ref [data-unatt]').count()) await page.locator('#atts .att.ref [data-unatt]').first().click();
  const mine = frame().locator('[data-pin][data-kind="pin"]', { hasText: 'Meet here' });
  await mine.locator('.up em').click();
  await until(async () => (await shown('#card')) && (await text('#cname')) === 'Meet here', 'the card of the pin');
  assert.strictEqual(await text('#cpin'), 'Remove');
  await frame().locator('#cpin').click();
  await until(async () => (await frame().locator('[data-pin]').count()) === 3, 'the pin is taken off');
  assert.strictEqual(await cli('gps', 'clear'), 'The route and the pins are gone.');
  await until(async () => (await frame().locator('[data-pin]').count()) === 0, 'the map is clean');
});

test('the position is read only for a view that asked, and only while its pane shows', async () => {
  await frame().locator('#follow').click();
  await until(async () => (await st()).held === true, 'the map follows, so the screen is held');
  // A view that asked for nothing is refused each of the three.
  await t.api('/api/pane/open', { space: S, target: 'plugin:probe/plain' });
  await until(async () => (await text('#out')).split('\n').length === 3, 'the view asked');
  assert.strictEqual(await text('#out'), ['position', 'wakeLock', 'say'].map((n, i) => `${n}: this view did not ask for "${['geolocation', 'wake-lock', 'speech'][i]}" (views.plain.permissions in plugin.json)`).join('\n'));
  assert.strictEqual(await page.locator(FRAME).getAttribute('allow'), null);
  // The GPS pane is behind it now: the watch on the position is dropped, and the screen is let go.
  await until(() => page.evaluate(() => window.__cleared >= 1), 'the watch is dropped');
  await until(() => page.evaluate(() => window.__wl.at(-1) === 'release'), 'the screen lock is released');
  const before = (await backend()).fix.at;
  await page.context().setGeolocation({ latitude: 0.02, longitude: 0.03, accuracy: 8 });
  // A view that asked for the voice: during a call the page is mute, and the view is told so.
  await page.evaluate(() => AM.speech.hold(true));
  await t.api('/api/pane/open', { space: S, target: 'plugin:probe/voiced' });
  await until(async () => (await text('#out')) === 'say: false', 'the voice is held: nothing is said, and the view knows');
  await page.evaluate(() => AM.speech.hold(false));
  assert.strictEqual((await backend()).fix.at, before, 'nothing was read while the pane was hidden');
  // Back on screen: the watch starts again and the place is the new one.
  await t.api('/api/pane/open', { space: S, target: 'plugin:gps/map' });
  await until(async () => { const s = await st(); return s.fix && near(s.fix.lat, 0.02) && near(s.fix.lon, 0.03); }, 'the position is read again');
  await until(() => page.evaluate(() => window.__wl.at(-1) === 'request screen'), 'and the screen is held again');
});

test('the settings reach the open pane: the day map, miles, Portuguese', async () => {
  await moveTo(0.004, 0.004);
  await settings({ night: 'off', units: 'imperial', lang: 'pt' });
  await until(async () => (await st()).night === false, 'the day map');
  await cli('gps', 'route', '0.012,0.018');
  await until(async () => (await st()).banner && (await st()).banner.kind === 'turn', 'a route');
  assert.deepStrictEqual(await st().then((s) => s.banner), { kind: 'turn', dist: '0.6 mi', text: 'Vire à esquerda em Rua Sete', then: 'depois vire à direita em Avenida das Marés · 0.6 mi' });
  await shot('desk-11-day');
  await settings({ night: 'auto', units: 'metric', lang: 'en' });
  await until(async () => (await st()).night === true && (await st()).banner.dist === '900 m', 'and back');
});

test('on a phone: the turn in large type, the buttons a thumb can hit, nothing off the screen', async () => {
  const p = await t.newPage({ viewport: PHONE });
  await p.context().grantPermissions(['geolocation']);
  await p.context().setGeolocation({ latitude: 0.004, longitude: 0.004, accuracy: 8 });
  p.on('request', (r) => { if (r.url().startsWith(osm.url)) asked.push(r.url()); });
  await p.evaluate(() => window.AM.phone('panes'));
  await p.waitForSelector(FRAME);
  await until(async () => { const s = await st(p); return s.geo === 'ok' && s.route && s.banner && s.banner.kind === 'turn' && s.tiles >= 4; }, 'the position and the route on the phone');
  assert.strictEqual(await frame(p).locator('body').getAttribute('data-phone'), '1');
  const m = await frame(p).locator('body').evaluate(() => {
    const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const px = (id) => parseFloat(getComputedStyle(document.getElementById(id)).fontSize);
    return { w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, banner: box('banner'), bdist: px('bdist'), binstr: px('binstr'),
      buttons: ['zin', 'zout', 'follow', 'find', 'trip', 'end'].map((id) => box(id)), side: box('side'), bottom: box('bottom'), me: document.querySelector('[data-me]').getBoundingClientRect().top };
  });
  assert.ok(m.sw <= m.w && m.sh <= m.h, 'the pane does not scroll');
  assert.ok(m.banner.l >= 0 && m.banner.r <= m.w && m.banner.t >= 0, 'the banner is inside the screen');
  assert.ok(m.bdist >= 30 && m.binstr >= 18, `read at a glance: ${m.bdist}px, ${m.binstr}px`);
  for (const b of m.buttons) assert.ok(b.w >= 48 && b.h >= 48 && b.l >= 0 && b.r <= m.w && b.b <= m.h, `a button a thumb can hit, on the screen: ${JSON.stringify(b)}`);
  assert.ok(m.side.r <= m.w - 30, 'clear of the app\'s handle on the right edge');
  assert.ok(m.me > m.banner.b && m.me < m.bottom.t, 'the device\'s mark is between the banner and the buttons');
  assert.ok(m.me > m.h * 0.5, 'and low on the screen, so that the road ahead shows');
  await shot('phone-1-route', p);
  // The turns, by touch.
  await pointerIn(p, frame(p).locator('#trip'));
  await frame(p).locator('#trip').click();
  await until(async () => (await frame(p).locator('#slist li[data-step]').count()) === 4, 'the list of turns on the phone');
  const li = await frame(p).locator('#slist li').first().evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(li >= 48, 'a row a thumb can hit');
  await shot('phone-2-turns', p);
  await frame(p).locator('#sx').click();
  await frame(p).locator('#end').click();
  await until(async () => !(await st(p)).dest, 'the route ends from the phone');
  await until(async () => !(await st()).dest, 'and on the desk, which is told');
  await shot('phone-3-map', p);
  await p.close();
});

test('Settings → Plugins says what the view may use of the device, and how to set the plugin up', async () => {
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.click('#plugins .prow[data-plugin="gps"] .pgo');
  await page.waitForSelector('#plugins .pcard[data-plugin="gps"]');
  assert.strictEqual(await page.locator('#plugins .pcard[data-plugin="gps"] .pview .pkind').textContent(), "In the + of the panes · Reads the device's location · Keeps the screen on · Speaks with AimerOS's voice");
  assert.match(await page.locator('#plugins .pcard[data-plugin="gps"]').textContent(), /How to set this up/);
  assert.match(await page.locator('#plugins .pcard[data-plugin="gps"]').textContent(), /Ready · position /, 'the status says the position is known, not where');
  await shot('desk-12-settings');
  await page.click('#settings [data-dismiss]');
});

test('the browser asked nothing of the map servers, and the console stayed clean', () => {
  assert.deepStrictEqual(asked, [], 'every tile, search and route went through the plugin\'s backend');
  assert.deepStrictEqual(t.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
