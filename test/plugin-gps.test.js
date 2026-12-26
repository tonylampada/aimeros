// The GPS plugin (plugins/gps): its manifest and the permissions its view asks for, the arithmetic of a route
// (views/nav.js), what it asks of other servers and how gently (lib/osm.js), and its routes, verbs and what it
// tells the agent, against a stand-in for a tile server, Nominatim, Photon, OSRM and Overpass
// (test/fixtures/gps/fake-osm.js). The town is made up and stands in the open sea: no test reaches a real
// server, and no place is anybody's.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const plugins = require('../lib/plugins');
const N = require('../plugins/gps/views/nav.js');
const osmLib = require('../plugins/gps/lib/osm.js');
const fake = require('./fixtures/gps/fake-osm.js');

const ROOT = path.join(__dirname, '..');
const GPS = path.join(ROOT, 'plugins', 'gps');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return; await sleep(20); } assert.fail(`never: ${what}`); };
const made = [], managers = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'am-gps-')); made.push(d); return d; };
let osm;
test.before(async () => {
  osm = await fake.start();
  // Read by the backend when it loads: no pause between calls, and a new route as soon as the user is off the old one.
  Object.assign(process.env, { AIMEROS_GPS_PACE_MS: '0', AIMEROS_GPS_OFF_MS: '1', AIMEROS_GPS_REROUTE_MS: '1', AIMEROS_GPS_TELL_MS: '0' });
});
test.after(async () => { for (const P of managers) P.close(); await osm.stop(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// ---------- the manifest ----------
test('the manifest holds: one view in the launcher that asks for the position, the screen and the voice; six verbs', () => {
  const { manifest: m, errors } = plugins.validate(JSON.parse(fs.readFileSync(path.join(GPS, 'plugin.json'), 'utf8')), GPS);
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(m.views.map, { title: 'GPS', entry: 'map.html', icon: 'nav', description: 'The map: where you are, the route, the next turn', file: false, launcher: true, permissions: ['geolocation', 'wake-lock', 'speech'] });
  assert.deepStrictEqual(Object.keys(m.cli.verbs), ['open', 'where', 'route', 'near', 'pin', 'clear']);
  assert.strictEqual(m.cli.command, 'gps');
  assert.strictEqual(m.help, 'SETUP.md');
  for (const k of ['tileServer', 'geocodeServer', 'routeServer', 'poiServer', 'profile', 'tell', 'speak', 'keepAwake', 'contact']) assert.ok(m.settings[k], k);
  assert.strictEqual(m.settings.contact.default, '', 'nothing of the user is sent unless they say so');
  assert.strictEqual(m.settings.speak.default, false);
});
test('views.<name>.permissions: geolocation, wake-lock and speech are known names; anything else is still refused', () => {
  const withP = (permissions) => plugins.validate({ id: 'p', contributes: { views: { v: { entry: 'v.html', permissions } } } });
  for (const ok of [['geolocation'], ['wake-lock'], ['speech'], ['motion', 'geolocation', 'wake-lock', 'speech']]) assert.deepStrictEqual(withP(ok).manifest.views.v.permissions, ok);
  for (const wrong of [['location'], ['geolocation', 'camera'], ['wakelock'], ['screen-wake-lock']]) {
    const r = withP(wrong);
    assert.match(r.errors.join(' | '), /views\.v\.permissions: a list of "motion", "geolocation", "wake-lock", "speech", not /, JSON.stringify(wrong));
    assert.ok(!r.manifest.views.v, 'the view is not offered');
  }
});
test('the view asks nothing of another server, and has no link out', () => {
  for (const f of ['map.html', 'map.js', 'map.css', 'nav.js']) {
    const text = fs.readFileSync(path.join(GPS, 'views', f), 'utf8');
    assert.deepStrictEqual(text.match(/(?:from\s*|import\s*\(?\s*|src=|href=|fetch\(\s*|url\(\s*)["'`]https?:\/\/[^"'`]+/g), null, `${f} loads something from outside`);
    assert.ok(!/https?:\/\/(?!x\b)[a-z0-9.-]+\.[a-z]{2,}/i.test(text), `${f} names a server`);
    assert.ok(!/<a\s[^>]*href|window\.open\(|target=["']_blank/.test(text), `${f} has a way out of the map`);
  }
  assert.match(fs.readFileSync(path.join(GPS, 'views', 'vendor', 'leaflet', 'LICENSE'), 'utf8'), /BSD 2-Clause License/);
});

// ---------- the arithmetic ----------
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what || ''} ${a} is not within ${tol} of ${b}`);
test('distances and bearings on the globe', () => {
  near(N.dist([0, 0], [0, 1]), 111195, 5);
  near(N.dist([0, 0], [1, 0]), 111195, 5);
  near(N.dist([60, 0], [60, 1]), 55597, 30, 'a degree of longitude is half as long at 60° N');
  assert.strictEqual(N.dist([0.01, 0.02], [0.01, 0.02]), 0);
  near(N.bearing([0, 0], [1, 0]), 0, 0.01); near(N.bearing([0, 0], [0, 1]), 90, 0.01); near(N.bearing([0, 0], [-1, 0]), 180, 0.01); near(N.bearing([0, 0], [0, -1]), 270, 0.01);
  assert.deepStrictEqual([N.turn(350, 10), N.turn(10, 350), N.turn(0, 180), N.turn(90, 0)], [20, -20, -180, -90]);
  const p = N.move([0, 0], 90, 1000);
  near(p[0], 0, 1e-9); near(N.dist([0, 0], p), 1000, 0.01);
  const s = N.onSegment([0.001, 0.005], [0, 0], [0, 0.01]);
  near(s.t, 0.5, 1e-6); near(s.d, 111.2, 0.2);
  assert.deepStrictEqual([N.onSegment([0, -1], [0, 0], [0, 0.01]).t, N.onSegment([0, 1], [0, 0], [0, 0.01]).t], [0, 1], 'never past the ends');
});
test('words that are coordinates, and words that are not', () => {
  assert.deepStrictEqual(N.parseLatLon('-0.0123, 0.0456'), [-0.0123, 0.0456]);
  assert.deepStrictEqual(N.parseLatLon(' 12.5,-45 '), [12.5, -45]);
  assert.deepStrictEqual(N.parseLatLon('0.01 0.02'), [0.01, 0.02]);
  for (const bad of ['', null, 'Padaria Aurora', '91, 0', '0, 181', '1,2,3', 'Rua Sete 120', '12']) assert.strictEqual(N.parseLatLon(bad), null, String(bad));
  assert.strictEqual(N.fmtLatLon(-0.0123, 0.04567891), '-0.01230, 0.04568');
});
test('a distance, a time and a speed as a driver reads them', () => {
  assert.deepStrictEqual([0, 14, 96, 104, 349, 975, 1000, 1249, 9949, 10400, 123456].map((m) => N.fmtDist(m)), ['0 m', '10 m', '100 m', '100 m', '350 m', '1000 m', '1.0 km', '1.2 km', '9.9 km', '10 km', '123 km']);
  assert.deepStrictEqual([30, 400, 2000, 40000].map((m) => N.fmtDist(m, 'imperial')), ['100 ft', '0.2 mi', '1.2 mi', '25 mi']);
  assert.strictEqual(N.fmtDist(350, 'imperial', 'pt'), '0.2 mi');
  assert.deepStrictEqual([0, 20, 59, 420, 3600, 3900, 7500].map((s) => N.fmtDur(s)), ['1 min', '1 min', '1 min', '7 min', '1 h 00', '1 h 05', '2 h 05']);
  assert.strictEqual(N.sayDist(800, 'metric', 'en'), '800 metres');
  assert.strictEqual(N.sayDist(1200, 'metric', 'pt'), '1.2 quilômetros');
  assert.deepStrictEqual([N.fmtSpeed(10), N.fmtSpeed(10, 'imperial'), N.fmtSpeed(null)], ['36 km/h', '22 mph', '0 km/h']);
  const noon = new Date(2031, 4, 4, 12, 0, 0).getTime();
  assert.deepStrictEqual([N.eta(noon, 0), N.eta(noon, 1920), N.eta(noon, 13 * 3600)], ['12:00', '12:32', '01:00']);
  assert.deepStrictEqual([0, 22, 23, 46, 90, 181, 270, 359, -90, 720].map((b) => N.compass(b)), ['north', 'north', 'northeast', 'northeast', 'east', 'south', 'west', 'north', 'west', 'north']);
  assert.strictEqual(N.compass(135, 'pt'), 'sudeste');
});
test('a manoeuvre in words, in English and in Portuguese', () => {
  const s = (type, modifier, more = {}) => ({ type, modifier, name: 'Rua Sete', ref: '', ...more });
  const en = (x, d) => N.instruction(x, 'en', d), pt = (x, d) => N.instruction(x, 'pt', d);
  assert.strictEqual(en(s('turn', 'left')), 'Turn left onto Rua Sete');
  assert.strictEqual(en(s('turn', 'slight right')), 'Bear right onto Rua Sete');
  assert.strictEqual(en(s('turn', 'sharp left', { name: '' })), 'Turn sharp left');
  assert.strictEqual(en(s('turn', 'uturn', { name: '' })), 'Make a U-turn');
  assert.strictEqual(en(s('depart', '', { bearing: 92 })), 'Head east on Rua Sete');
  assert.strictEqual(en(s('arrive', 'right'), 'Padaria Aurora'), 'Arrive at Padaria Aurora, on the right');
  assert.strictEqual(en(s('arrive', '')), 'Arrive at your destination');
  assert.strictEqual(en(s('new name', 'straight')), 'Continue on Rua Sete');
  assert.strictEqual(en(s('continue', 'left')), 'Turn left on Rua Sete');
  assert.strictEqual(en(s('merge', 'slight left', { name: 'Via Costeira', ref: 'PN-1' })), 'Merge on the left onto Via Costeira (PN-1)');
  assert.strictEqual(en(s('off ramp', 'right', { name: '', exit: '12', dest: 'Porto Nulo' })), 'Take the exit 12 on the right toward Porto Nulo');
  assert.strictEqual(en(s('fork', 'slight left')), 'At the fork, keep left onto Rua Sete');
  assert.strictEqual(en(s('end of road', 'right')), 'At the end of the road, turn right onto Rua Sete');
  assert.strictEqual(en(s('roundabout', 'right', { exit: 2 })), 'At the roundabout, take the 2nd exit onto Rua Sete');
  assert.strictEqual(en(s('rotary', 'left', { exit: 11, name: '' })), 'At the roundabout, take the 11th exit');
  assert.strictEqual(en(s('something new', 'left')), 'Turn left onto Rua Sete', 'a kind the server adds reads as a turn');
  assert.strictEqual(pt(s('turn', 'left')), 'Vire à esquerda em Rua Sete');
  assert.strictEqual(pt(s('roundabout', '', { exit: 3 })), 'Na rotatória, pegue a 3ª saída em Rua Sete');
  assert.strictEqual(pt(s('depart', '', { bearing: 180 })), 'Siga para o sul por Rua Sete');
  assert.strictEqual(pt(s('arrive', 'left'), 'Padaria Aurora'), 'Chegada a Padaria Aurora, à esquerda');
  // What is worth saying aloud.
  assert.deepStrictEqual(['turn', 'fork', 'roundabout', 'off ramp', 'arrive', 'end of road'].map((t) => N.isTurn(s(t, 'left'))), [true, true, true, true, true, true]);
  assert.deepStrictEqual(['depart', 'new name', 'use lane', 'notification', 'exit roundabout'].map((t) => N.isTurn(s(t, 'left'))), [false, false, false, false, false]);
  assert.deepStrictEqual([N.isTurn(s('continue', 'straight')), N.isTurn(s('continue', 'uturn'))], [false, true]);
  assert.deepStrictEqual([s('turn', 'left'), s('turn', 'sharp right'), s('roundabout', 'left'), s('arrive', ''), s('depart', ''), s('fork', 'slight left')].map(N.arrow), ['left', 'sharp-right', 'roundabout', 'arrive', 'straight', 'slight-left']);
});

// A route as the backend makes one from OSRM's answer, on the made-up grid: east on an avenue, north on a
// street, east again.
const FROM = [0.004, 0.004], DEST = { lat: 0.012, lon: 0.018, name: 'Padaria Aurora' };
function ctxFor(settings = {}, dir = tmp()) { return { dataDir: dir, settings: () => ({ ...osm.settings, lang: 'en', units: 'metric', profile: 'car', tileCacheMB: 200, contact: '', ...settings }), log: { info() {}, warn() {}, error() {} }, fail: (s, m) => Object.assign(new Error(m), { status: s }) }; }
const client = (settings, opts = {}, dir) => osmLib.create(ctxFor(settings, dir), { version: '9.9.9', pace: 0, ...opts });

test('where a position is along a route: metres done and left, the next turn, the time; and when it is off', async () => {
  const r = N.measure(await client().route(FROM, DEST));
  assert.deepStrictEqual(r.steps.map((s) => [s.type, s.modifier, s.name]), [['depart', '', 'Avenida Atlântica'], ['turn', 'left', 'Rua Sete'], ['turn', 'right', 'Avenida das Marés'], ['arrive', '', 'Avenida das Marés']]);
  near(r.length, N.dist([0.004, 0.004], [0.004, 0.012]) + N.dist([0.004, 0.012], [0.012, 0.012]) + N.dist([0.012, 0.012], [0.012, 0.018]), 1);
  assert.strictEqual(r.steps[0].at, 0);
  near(r.steps[1].at, 889.6, 1); near(r.steps[2].at, 1779.1, 1); near(r.steps[3].at, r.length, 0.01);
  assert.deepStrictEqual(r.line[r.steps[1].i], [0.004, 0.012], 'a step points at the place of its manoeuvre');
  // At the start, a third of the way down the avenue, just after the first turn.
  let p = N.progress(r, { lat: 0.004, lon: 0.004 });
  assert.deepStrictEqual([p.next, Math.round(p.along), p.arrived], [1, 0, false]);
  near(p.toNext, 889.6, 1); near(p.remaining, r.length, 0.01); near(p.time, r.duration, 0.5);
  p = N.progress(r, { lat: 0.00402, lon: 0.008 }, 0);
  near(p.along, 444.8, 1); near(p.off, 2.2, 0.3); near(p.toNext, 444.8, 1); assert.strictEqual(p.next, 1);
  near(p.time, (r.length - 444.8) / 10, 1, 'the fake drives at 10 m/s');
  assert.strictEqual(N.isOff(p, { accuracy: 10 }), false);
  p = N.progress(r, { lat: 0.0045, lon: 0.012 }, p.seg);
  assert.strictEqual(p.next, 2, 'past the corner the next turn is the one after');
  near(p.toNext, 889.6 - 55.6, 1.5);
  // 150 m south of the avenue: off, unless the reading is known to be that vague.
  p = N.progress(r, { lat: 0.00265, lon: 0.008 }, 5);
  near(p.off, 150, 1);
  assert.deepStrictEqual([N.isOff(p, { accuracy: 10 }), N.isOff(p, { accuracy: 100 }), N.isOff(p, {})], [true, false, true]);
  // At the door.
  p = N.progress(r, { lat: 0.012, lon: 0.01785 }, null);
  assert.deepStrictEqual([p.arrived, p.next], [true, 3]);
  assert.strictEqual(N.progress(r, { lat: 0.012, lon: 0.0165 }, null).arrived, false);
});
test('how far ahead a turn is said: about a minute, between 300 m and the cap', () => {
  assert.deepStrictEqual([null, 0, 3, 10, 14, 30, 50].map((v) => N.ahead(v)), [300, 300, 300, 600, 840, 1000, 1000]);
  assert.deepStrictEqual([N.ahead(30, 2000), N.ahead(50, 2000), N.ahead(1, 500), N.ahead(30, 500), N.ahead(30, 200)], [1800, 2000, 300, 500, 200]);
});
test('a cue: the next turn with its distance, and the one after when it follows at once', async () => {
  const r = N.measure(await client().route(FROM, DEST));
  let p = N.progress(r, { lat: 0.004, lon: 0.0048 });
  assert.strictEqual(N.cue(r, p, { lang: 'en' }), 'In 800 m, turn left onto Rua Sete');
  assert.strictEqual(N.cue(r, p, { lang: 'pt' }), 'Em 800 m, vire à esquerda em Rua Sete');
  assert.strictEqual(N.cue(r, p, { lang: 'en', spoken: true }), 'In 800 metres, turn left onto Rua Sete');
  assert.strictEqual(N.cue(r, p, { lang: 'en', soon: 1000 }), 'In 800 m, turn left onto Rua Sete, then turn right onto Avenida das Marés');
  p = N.progress(r, { lat: 0.004, lon: 0.01185 });
  assert.strictEqual(N.cue(r, p, { lang: 'en' }), 'Turn left onto Rua Sete', 'at the corner there is no distance left to say');
  p = N.progress(r, { lat: 0.012, lon: 0.0162 });
  assert.strictEqual(N.cue(r, p, { lang: 'en' }), 'In 200 m, arrive at Padaria Aurora');
});
test('the turned map: a move on the screen is a move on the map\'s own page, and an angle goes on the short way', () => {
  const r = (v) => v.map((x) => Math.round(x * 1000) / 1000 + 0);
  assert.deepStrictEqual(r(N.unturn(10, -20, 0)), [10, -20], 'north up: nothing turns');
  assert.deepStrictEqual(r(N.unturn(0, -100, 90)), [100, 0], 'heading east, up on the screen is east on the map');
  assert.deepStrictEqual(r(N.unturn(0, -100, 180)), [0, 100]);
  assert.deepStrictEqual(r(N.unturn(...N.unturn(30, 40, 37), -37)), [30, 40], 'and back');
  assert.deepStrictEqual([N.unwrap(350, 10), N.unwrap(370, 350), N.unwrap(10, 350), N.unwrap(-10, 180), N.unwrap(720, 90)], [370, 350, -10, -180, 810]);
});

// ---------- the other servers ----------
test('a tile comes through the backend: asked once, kept on disk, named as the plugin; a bad one is refused', async () => {
  const dir = tmp(), O = client({}, {}, dir);
  const before = osm.of('tiles').length;
  const t = await O.tile(15, 16384, 16383);
  assert.strictEqual(t.type, 'image/png');
  assert.deepStrictEqual([...t.body.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const again = await Promise.all([O.tile(15, 16384, 16383), O.tile('15', '16384', '16383'), O.tile(15, 16385, 16383), O.tile(15, 16385, 16383)]);
  assert.ok(again[0].body.equals(t.body));
  const calls = osm.of('tiles').slice(before);
  assert.deepStrictEqual(calls.map((c) => c.path), ['/tiles/15/16384/16383.png', '/tiles/15/16385/16383.png'], 'the same tile is one call, also when asked for twice at once');
  assert.ok(calls.every((c) => c.ua === 'AimerOS-GPS/9.9.9 (a self-hosted AimerOS plugin)' && c.referer === null), 'it says who asks, and nothing of the user');
  // A new server process finds it on disk; a week later it is asked for again, and an old one stands in when the server is down.
  const O2 = client({}, {}, dir);
  await O2.tile(15, 16384, 16383);
  assert.strictEqual(osm.of('tiles').length, before + 2);
  const late = client({}, { now: () => Date.now() + 8 * 24 * 3600 * 1000 }, dir);
  await late.tile(15, 16384, 16383);
  assert.strictEqual(osm.of('tiles').length, before + 3, 'older than a week: asked for again');
  osm.state.down.add('tiles');
  try {
    const stale = client({}, { now: () => Date.now() + 8 * 24 * 3600 * 1000 }, dir);
    assert.ok((await stale.tile(15, 16384, 16383)).body.equals(t.body), 'an old tile is better than a hole');
    await assert.rejects(() => stale.tile(15, 16390, 16390), { status: 502 });
  } finally { osm.state.down.delete('tiles'); }
  for (const bad of [[23, 0, 0], [3, 8, 0], [3, 0, 8], [-1, 0, 0], ['x', 0, 0], [3, '1.5', 0], [3, '../1', 0]]) await assert.rejects(() => O.tile(...bad), { status: 400 }, JSON.stringify(bad));
  await assert.rejects(() => client({ tileServer: 'https://tiles.example/all.png' }).tile(1, 0, 0), { status: 400, message: /Tile server: an address with \{z\}, \{x\} and \{y\}/ });
  await assert.rejects(() => client({ tileServer: `${osm.url}/nominatim/search?q={z}{x}{y}` }).tile(1, 0, 0), { status: 502, message: /did not send a picture/ });
  // Tiles of the plugin's own, readable by the user alone.
  const kept = fs.readdirSync(path.join(dir, 'tiles'), { recursive: true }).filter((f) => /16383$/.test(f));
  assert.strictEqual(kept.length, 2);
  assert.strictEqual(fs.statSync(path.join(dir, 'tiles', kept[0])).mode & 0o777, 0o600);
});
test('the contact the user gave goes with the name; a line break in it does not', async () => {
  const before = osm.calls.length;
  await client({ contact: 'ops@porto-nulo.example\r\nX-Evil: 1' }).search('farol');
  assert.strictEqual(osm.calls[before].ua, 'AimerOS-GPS/9.9.9 (ops@porto-nulo.example  X-Evil: 1)');
});
test('words become places (Nominatim, Photon), a point becomes an address, and an answer is kept', async () => {
  const O = client();
  const before = osm.of('nominatim').length;
  const found = await O.search('  mercado   girassol ', { near: [0.004, 0.004] });
  assert.deepStrictEqual(found.map((p) => [p.name, p.lat, p.lon, p.kind]), [['Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo', 0.006, 0.022, 'supermarket'], ['Mercado Girassol Norte, Avenida do Recife 7, Porto Nulo', 0.03, 0.008, 'supermarket']]);
  const q = osm.of('nominatim')[before].query;
  assert.deepStrictEqual([q.q, q.format, q.viewbox, q.bounded], ['mercado girassol', 'jsonv2', '-0.596,0.604,0.604,-0.596', undefined], 'it leans toward where the user is, and is not held to it');
  await O.search('mercado girassol', { near: [0.004, 0.004] });
  assert.strictEqual(osm.of('nominatim').length, before + 1, 'the same question is one call');
  assert.deepStrictEqual(await O.search('nowhere at all'), []);
  await assert.rejects(() => O.search('  '), { status: 400 });
  assert.strictEqual(await O.reverse(0.004, 0.0081), 'Avenida Atlântica 140, Porto Nulo');
  assert.strictEqual(await O.reverse(0.012, 0.018), 'Padaria Aurora, Avenida das Marés 120, Porto Nulo');
  assert.strictEqual(await O.reverse(5, 5), null, 'the open sea has no address');
  // Photon speaks GeoJSON.
  const P = client({ geocoder: 'photon', geocodeServer: `${osm.url}/photon` });
  assert.deepStrictEqual((await P.search('padaria', { near: [0.004, 0.004] })).map((p) => [p.name, p.lat, p.lon]), [['Padaria Aurora, Avenida das Marés 120, Porto Nulo', 0.012, 0.018]]);
  assert.deepStrictEqual(osm.of('photon').at(-1).query, { q: 'padaria', limit: '5', lat: '0.004', lon: '0.004' });
  assert.strictEqual(await P.reverse(0.004, 0.008), 'Avenida Atlântica, Porto Nulo');
  await assert.rejects(() => client({ geocodeServer: 'nominatim' }).search('x'), { status: 400, message: /Geocoding server: not a web address/ });
  await assert.rejects(() => client({ geocodeServer: 'ftp://x.example' }).search('x'), { status: 400 });
});
test('a route: OSRM\'s steps become one line and its turns; the profile names the server; no route says so', async () => {
  const O = client();
  const r = await O.route(FROM, DEST);
  assert.strictEqual(osm.of('osrm-car').at(-1).path, '/osrm-car/route/v1/driving/0.004000,0.004000;0.018000,0.012000');
  assert.deepStrictEqual(osm.of('osrm-car').at(-1).query, { overview: 'false', steps: 'true', geometries: 'geojson' });
  assert.deepStrictEqual([r.dest, r.profile, r.steps.length, r.line[0], r.line.at(-1)], [DEST, 'car', 4, [0.004, 0.004], [0.012, 0.018]]);
  assert.ok(!('cum' in r), 'what is worked out again is not sent');
  for (let i = 1; i < r.line.length; i++) assert.ok(N.dist(r.line[i - 1], r.line[i]) > 0.5 && N.dist(r.line[i - 1], r.line[i]) < 60, 'one line, no point twice, no gap');
  assert.deepStrictEqual(r.steps.map((s) => s.i), [0, r.line.findIndex((p) => p[0] === 0.004 && p[1] === 0.012), r.line.findIndex((p) => p[0] === 0.012 && p[1] === 0.012), r.line.length - 1]);
  near(r.duration, r.distance / 10, 0.01);
  const foot = await client({ profile: 'foot' }).route(FROM, DEST);
  assert.match(osm.calls.at(-1).path, /^\/osrm-foot\/route\/v1\/driving\//);
  near(foot.duration, foot.distance / 1.4, 0.01);
  await client({ profile: 'bike', routeServer: `${osm.url}/osrm` }).route(FROM, DEST);
  assert.match(osm.calls.at(-1).path, /^\/osrm\/route\/v1\/cycling\//, 'a server with no {profile} in its address is told in OSRM\'s own word');
  await assert.rejects(() => O.route(FROM, { lat: 5, lon: 5 }), { message: /no route between those two places|answered 400/ });
  await assert.rejects(() => client({ routeServer: '' }).route(FROM, DEST), { status: 400, message: /Routing server/ });
});
test('places of a kind: Overpass near a point and along a line; other words go to the geocoder, inside a box', async () => {
  const O = client();
  assert.deepStrictEqual([O.kindOf('fuel').name, O.kindOf('Posto').name, O.kindOf('gas stations').name, O.kindOf('farmácia').name, O.kindOf('Cafés').name, O.kindOf('padaria aurora')], ['fuel', 'fuel', 'fuel', 'pharmacy', 'café', null]);
  let r = await O.near('fuel', { at: [0.01, 0.0148], radius: 600 });
  assert.deepStrictEqual([r.kind, r.places.map((p) => [p.name, p.lat, p.lon])], ['fuel', [['Posto Estrela', 0.0101, 0.015]]]);
  assert.match(new URLSearchParams(osm.of('overpass').at(-1).body).get('data'), /^\[out:json\]\[timeout:15\];nwr\(around:600,0\.01000,0\.01480\)\["amenity"="fuel"\];out center 40;$/);
  const line = (await O.route(FROM, { lat: 0.02, lon: 0.022, name: 'x' })).line;
  r = await O.near('posto', { at: FROM, line, radius: 400 });
  assert.deepStrictEqual(r.places.map((p) => p.name).sort(), ['Posto Cometa', 'Posto Estrela'], 'a way is placed at its centre');
  assert.ok(new URLSearchParams(osm.of('overpass').at(-1).body).get('data').split(',').length <= 2 * 61 + 2, 'a long line is thinned before it is sent');
  // Words that name no kind: the geocoder, held to a box around the point.
  const before = osm.of('overpass').length;
  r = await O.near('estação', { at: [0.024, 0.0125], radius: 3000 });
  assert.deepStrictEqual([r.kind, r.places.map((p) => p.name)], ['', ['Estação Central, Avenida das Velas, Porto Nulo']]);
  assert.strictEqual(osm.of('nominatim').at(-1).query.bounded, '1');
  assert.strictEqual(osm.of('overpass').length, before);
  // No places server: the geocoder is asked for a kind too.
  r = await client({ poiServer: '' }).near('mercado', { at: [0.006, 0.022], radius: 2000 });
  assert.deepStrictEqual(r.places.map((p) => p.name), ['Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo']);
});
test('one call at a time to a host, with a pause between; tiles do not wait', async () => {
  const O = client({}, { pace: 120 });
  const t0 = Date.now(), before = osm.calls.length;
  await Promise.all([O.search('farol'), O.search('cais'), O.reverse(0.01, 0.01), O.tile(14, 8192, 8191), O.tile(14, 8193, 8191)]);
  const mine = osm.calls.slice(before), paced = mine.filter((c) => c.kind === 'nominatim').map((c) => c.at);
  assert.strictEqual(paced.length, 3);
  assert.ok(paced[1] - paced[0] >= 115 && paced[2] - paced[1] >= 115, `a pause between calls: ${paced.map((t) => t - t0)}`);
  assert.ok(mine.filter((c) => c.kind === 'tiles').every((c) => c.at - t0 < 110), 'a tile is not held behind a search');
});

// ---------- the backend: routes, verbs, what the agent is told ----------
function manager({ settings = {}, agents = { pane1: true } } = {}) {
  const state = tmp(), logs = [], told = [];
  const store = require('../lib/store').open(state);
  const log = (...a) => logs.push(a.join(' '));
  const P = plugins.create({
    ROOT, STATE: state, store, dir: path.join(state, 'none'), log: { log, warn: log, error: log },
    hooks: {
      spaceFor: () => ({ id: 's1', name: 'Drive', folder: state }), openPane: async () => ({ id: 'pane1', existed: false }), agent: async () => null, notify: async () => ({ sent: 0 }),
      // The stand-in for ctx.tell: a pane an agent opened, or a terminal an agent runs in; anything else is refused.
      tell: async (who, text) => { if (!(who.pane ? agents[who.pane] : agents[who.terminal])) throw Object.assign(new Error('no agent'), { status: 409 }); told.push({ to: who.pane || who.terminal, text }); return { name: 'Claude Code' }; },
    },
  });
  managers.push(P);
  P.enable('gps', true);
  P.setSettings('gps', { ...osm.settings, ...settings });
  const url = (rest) => new URL(`http://aimeros.test/api/plugins/gps/${rest}`);
  const call = (method, rest, body, { origin = 'http://aimeros.test' } = {}) => {
    const res = { headersSent: false, writeHead(code, headers) { this.code = code; this.headers = headers; this.headersSent = true; }, end(b) { this.body = b; } };
    return Promise.resolve(P.handle('gps', method, rest.split('?')[0], { body: body || {}, url: url(rest), req: { headers: origin ? { origin } : {} }, res })).then((out) => (out === undefined ? res : out));
  };
  const fix = (lat, lon, more = {}) => call('POST', 'fix', { pane: 'pane1', follow: true, ...more, fix: { lat, lon, accuracy: 8, ...(more.fix || {}) } });
  const cli = (verb, ...args) => P.cli({ command: 'gps', verb, args, cwd: state, who: { terminal: 't7' } });
  const trip = async () => (await call('GET', 'state')).trip;
  return { P, state, logs, told, call, fix, cli, trip };
}
const text = (r) => r.out.join('\n');

test('where: nothing before a position; then the place, the address, the move; and how old the fix is', async () => {
  const { cli, fix, call } = manager();
  assert.match(text(await cli('where')), /^No position yet\. The GPS pane must be open and on screen .*\nRoute: none$/);
  assert.deepStrictEqual(await fix(0.004, 0.0081, { fix: { heading: 91, speed: 12 } }), { rev: 0 });
  assert.strictEqual(text(await cli('where')), 'Position: 0.00400, 0.00810 (±8 m), fix now\nNear: Avenida Atlântica 140, Porto Nulo\nMoving: 43 km/h, heading east (91°)\nRoute: none');
  await fix(0.004, 0.0081);
  assert.match(text(await cli('where')), /\nMoving: no \(standing still, or the device gives no speed\)\n/);
  assert.deepStrictEqual((await call('GET', 'state')).fix.pane, 'pane1');
  const open = await cli('open');
  assert.deepStrictEqual(open.open, { view: 'map', params: {}, title: null });
  assert.match(text(open), /^Position: 0\.00400, 0\.00810, fix /);
});
test('the position is the pane\'s to post: not a script\'s, not a wrong one; it is never written down and never logged', async () => {
  const { call, fix, state, logs, cli } = manager();
  await assert.rejects(() => call('POST', 'fix', { pane: 'pane1', fix: { lat: 0.004, lon: 0.004 } }, { origin: null }), { status: 403 });
  for (const bad of [{}, { lat: 91, lon: 0 }, { lat: 'x', lon: 0 }, { lat: 0, lon: 181 }, { lat: null, lon: 0 }, { lat: '', lon: '' }, { lat: true, lon: 0 }]) await assert.rejects(() => call('POST', 'fix', { pane: 'pane1', fix: bad }), { status: 400 }, JSON.stringify(bad));
  await assert.rejects(() => call('POST', 'watch', { pane: 'pane1' }, { origin: null }), { status: 403 });
  await fix(0.00412345, 0.00467891, { fix: { speed: 9, heading: 88 } });
  await cli('route', 'Padaria Aurora');
  await fix(0.00412399, 0.00567891, { fix: { speed: 9, heading: 88 } });
  await cli('pin', '0.01,0.01', 'Meet here');
  const files = fs.readdirSync(path.join(state, 'plugins', 'gps'), { recursive: true }).filter((f) => !String(f).startsWith('tiles'));
  assert.deepStrictEqual(files, ['trip.json']);
  const kept = fs.readFileSync(path.join(state, 'plugins', 'gps', 'trip.json'), 'utf8');
  assert.deepStrictEqual(Object.keys(JSON.parse(kept)), ['dest', 'pins', 'by'], 'the destination and the pins; no route, which starts where the user was');
  assert.ok(!/0\.0041|0\.0046|0\.0056/.test(kept), 'no position on disk');
  assert.strictEqual(fs.statSync(path.join(state, 'plugins', 'gps', 'trip.json')).mode & 0o777, 0o600);
  assert.ok(!/0\.0041|0\.0046|Padaria|Atlântica/.test(logs.join('\n')), `nothing of it in the log: ${logs.join(' | ')}`);
  assert.ok(!/0\.0041|0\.0046/.test(fs.readFileSync(path.join(state, 'state.jsonl'), 'utf8')), 'nor in the server\'s state');
});
test('route: words are searched near the user, the route is worked out, and the other matches are named', async () => {
  const { cli, fix, trip } = manager();
  await fix(0.004, 0.004);
  const r = await cli('route', 'Mercado', 'Girassol');
  assert.deepStrictEqual(r.open, { view: 'map', params: {}, title: null });
  assert.match(text(r), /^Destination: Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo \(0\.00600, 0\.02200\)\nRoute: to Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo · 2\.2 km, 4 min left · ETA \d\d:\d\d · by car\nNext: in 1\.1 km, turn left onto Rua Oito\nThen: in 1\.3 km, turn right onto Avenida dos Navegantes\nOther matches: Mercado Girassol Norte, Avenida do Recife 7, Porto Nulo \(0\.03000, 0\.00800\)$/);
  const t = await trip();
  assert.deepStrictEqual([t.dest.name, t.route.steps.length, t.arrived, t.routing, t.error, t.rev > 0], ['Mercado Girassol, Avenida dos Navegantes 48, Porto Nulo', 4, false, false, null, true]);
  // Coordinates: no search, and the name of the place is asked for.
  const before = osm.of('nominatim').filter((c) => c.path.endsWith('/search')).length;
  assert.match(text(await cli('route', '0.012,0.018')), /^Destination: Padaria Aurora, Avenida das Marés 120, Porto Nulo \(0\.01200, 0\.01800\)\nRoute: /);
  assert.strictEqual(osm.of('nominatim').filter((c) => c.path.endsWith('/search')).length, before);
  assert.match(text(await cli('where')), /\nRoute: to Padaria Aurora, .* · 2\.4 km, 4 min left · ETA \d\d:\d\d · by car\nNext: in 900 m, turn left onto Rua Sete\nThen: in 1\.8 km, turn right onto Avenida das Marés$/);
  await assert.rejects(() => cli('route'), { status: 400, message: /^aimeros gps route <destination \| lat,lon>/ });
  await assert.rejects(() => cli('route', 'nowhere', 'at', 'all'), { status: 404, message: /nothing found for "nowhere at all"/ });
  await assert.rejects(() => cli('route', '5,5'), { status: 502, message: /^no route to / });
  assert.match((await trip()).error, /no route between|answered 400/);
});
test('route before the first position: the destination waits, and the route is worked out when the fix comes', async () => {
  const { cli, fix, trip } = manager();
  const r = await cli('route', 'Praça do Farol');
  assert.match(text(r), /^Destination: Praça do Farol, Avenida da Âncora, Porto Nulo \(0\.02000, 0\.03000\)\nRoute: waiting for the position\. No position yet\./);
  assert.deepStrictEqual([(await trip()).route, (await trip()).dest.lat], [null, 0.02]);
  assert.match(text(await cli('where')), /\nRoute: to Praça do Farol, .*, waiting for the position$/);
  await fix(0.004, 0.004);
  await until(async () => (await trip()).route, 'the route is worked out from the first fix');
  assert.strictEqual((await trip()).route.steps[0].type, 'depart');
});
test('the pane sets a destination too, from where it says the user is', async () => {
  const { call, trip } = manager();
  const t = await call('POST', 'route', { lat: 0.012, lon: 0.018, name: 'Padaria Aurora', from: [0.004, 0.004] });
  assert.deepStrictEqual([t.dest, t.route.line[0], t.route.dest.name], [{ lat: 0.012, lon: 0.018, name: 'Padaria Aurora' }, [0.004, 0.004], 'Padaria Aurora']);
  await assert.rejects(() => call('POST', 'route', { lat: 'x', lon: 1 }), { status: 400 });
  assert.deepStrictEqual((await call('GET', 'search?q=padaria&lat=0.004&lon=0.004')).places.map((p) => p.name), ['Padaria Aurora, Avenida das Marés 120, Porto Nulo']);
  assert.deepStrictEqual((await call('GET', 'search?q=0.01,%200.02')).places, [{ lat: 0.01, lon: 0.02, name: '0.01000, 0.02000' }]);
  assert.deepStrictEqual(await call('GET', 'reverse?lat=0.004&lon=0.0081'), { name: 'Avenida Atlântica 140, Porto Nulo' });
  assert.deepStrictEqual([(await call('POST', 'clear', { what: 'route' })).dest, (await trip()).route], [null, null]);
});

test('told to the agent: a turn about a minute ahead, once; the next one; then the arrival', async () => {
  const { cli, fix, told, trip } = manager();
  await fix(0.004, 0.004, { fix: { speed: 10 } });
  await cli('route', 'Padaria Aurora');
  // 800 m before the turn at 36 km/h: a minute is 600 m, so not yet.
  await fix(0.004, 0.0048, { fix: { speed: 10 } });
  assert.deepStrictEqual(told, []);
  await fix(0.004, 0.0072, { fix: { speed: 10 } });
  assert.strictEqual(told.length, 1);
  assert.match(told[0].text, /^🧭 GPS: In 550 m, turn left onto Rua Sete\. 2\.1 km and 3 min to go, ETA \d\d:\d\d\. \(A turn cue from the GPS pane: say it to the user in a few words\. More: aimeros gps where\)$/);
  assert.strictEqual(told[0].to, 'pane1', 'the agent that opened the pane the user follows');
  await fix(0.004, 0.0085, { fix: { speed: 10 } });
  await fix(0.004, 0.011, { fix: { speed: 10 } });
  assert.strictEqual(told.length, 1, 'a turn is told once');
  // Up the street; the next turn, with no hint this time.
  await fix(0.0045, 0.012, { fix: { speed: 10 } });
  assert.strictEqual(told.length, 1);
  await fix(0.008, 0.012, { fix: { speed: 10 } });
  assert.strictEqual(told[1].text.replace(/ETA \d\d:\d\d/, 'ETA'), '🧭 GPS: In 450 m, turn right onto Avenida das Marés. 1.1 km and 2 min to go, ETA.');
  // The arrival is not announced ahead: it is told when it happens, once.
  await fix(0.012, 0.016, { fix: { speed: 10 } });
  assert.strictEqual(told.length, 2);
  await fix(0.012, 0.0179, { fix: { speed: 3 } });
  await fix(0.012, 0.018, { fix: { speed: 0 } });
  assert.deepStrictEqual(told.slice(2).map((t) => t.text), ['🧭 GPS: arrived at Padaria Aurora, Avenida das Marés 120, Porto Nulo.']);
  assert.strictEqual((await trip()).arrived, true);
  assert.match(text(await cli('where')), /\nRoute: arrived at Padaria Aurora, /);
});
test('a turn that follows the one before at once is told in the same breath, and not again', async () => {
  const { cli, fix, told } = manager();
  await fix(0.004, 0.004, { fix: { speed: 10 } });
  await cli('route', '0.0056,0.016'); // east 670 m, north 180 m, east: the second turn comes 180 m after the first
  await fix(0.004, 0.0075, { fix: { speed: 10 } });
  assert.match(told[0].text, /^🧭 GPS: In 300 m, turn left onto Rua Seis, then turn right onto Avenida dos Navegantes\. /);
  await fix(0.0046, 0.0102, { fix: { speed: 10 } });
  await fix(0.0052, 0.0102, { fix: { speed: 10 } });
  assert.strictEqual(told.length, 1);
});
test('told only while the map follows, only what the user asked for, and never while the pane speaks itself', async () => {
  const drive = async (m, more) => { await m.fix(0.004, 0.004, { fix: { speed: 10 }, ...more }); await m.cli('route', 'Padaria Aurora'); await m.fix(0.004, 0.0072, { fix: { speed: 10 }, ...more }); await m.fix(0.012, 0.018, { fix: { speed: 0 }, ...more }); };
  let m = manager();
  await drive(m, { follow: false });
  assert.deepStrictEqual(m.told, [], 'a map the user moved away from tells nothing');
  m = manager({ settings: { tell: 'off' } });
  await drive(m);
  assert.deepStrictEqual(m.told, []);
  m = manager({ settings: { tell: 'events' } });
  await drive(m);
  assert.deepStrictEqual(m.told.map((t) => t.text.slice(0, 22)), ['🧭 GPS: arrived at Pad'], 'no turns, the arrival still');
  m = manager();
  await drive(m, { voice: true });
  assert.deepStrictEqual(m.told.map((t) => t.text.slice(0, 22)), ['🧭 GPS: arrived at Pad'], 'the pane said the turn aloud: the agent is not told it too');
  m = manager({ settings: { lang: 'pt', units: 'imperial' } });
  await drive(m);
  assert.match(m.told[0].text, /^🧭 GPS: Em 0\.3 mi, vire à esquerda em Rua Sete\. Faltam 1\.3 mi e 3 min, chegada \d\d:\d\d\. \(Aviso do painel GPS: /);
  assert.match(m.told[1].text, /^🧭 GPS: chegada a Padaria Aurora/);
});
test('who is told: the agent that opened the pane, else the one whose verb set the route, else nobody', async () => {
  // The user opened the pane; an agent (terminal t7) set the route.
  let m = manager({ agents: { t7: true } });
  await m.fix(0.004, 0.004, { fix: { speed: 10 } });
  await m.cli('route', 'Padaria Aurora');
  await m.fix(0.004, 0.0072, { fix: { speed: 10 } });
  assert.deepStrictEqual(m.told.map((t) => t.to), ['t7']);
  // The user did both: nothing is typed anywhere.
  m = manager({ agents: {} });
  await m.fix(0.004, 0.004, { fix: { speed: 10 } });
  await m.call('POST', 'route', { lat: 0.012, lon: 0.018, name: 'Padaria Aurora' });
  await m.fix(0.004, 0.0072, { fix: { speed: 10 } });
  await m.fix(0.012, 0.018);
  assert.deepStrictEqual(m.told, []);
  assert.strictEqual((await m.trip()).arrived, true);
});
test('off the route: three readings in a row, then a new route from where the user is, told once', async () => {
  const { cli, fix, told, trip } = manager({ settings: { tell: 'events' } });
  await fix(0.004, 0.004, { fix: { speed: 10 } });
  await cli('route', 'Padaria Aurora');
  const first = (await trip()).route.id;
  await fix(0.004, 0.006, { fix: { speed: 10 } });
  // South, down a street the route does not take.
  await fix(0.0034, 0.006, { fix: { speed: 10 } });
  await fix(0.0028, 0.006, { fix: { speed: 10 } });
  assert.strictEqual((await trip()).route.id, first, 'two readings are not enough');
  await sleep(5);
  await fix(0.0022, 0.006, { fix: { speed: 10 } });
  await until(async () => (await trip()).route.id !== first, 'a new route');
  const t = await trip();
  assert.deepStrictEqual([t.route.line[0], t.route.dest.lat, t.arrived], [[0.0022, 0.006], 0.012, false]);
  await until(() => told.length === 1, 'the agent is told');
  assert.match(told[0].text, /^🧭 GPS: off the route: a new one to Padaria Aurora, Avenida das Marés 120, Porto Nulo, 2\.4 km and 4 min to go, ETA \d\d:\d\d\. Next: in 650 m, turn left onto Rua Sete\./);
  // Back on a route, a reading that strays alone does not start it again.
  await fix(0.0022, 0.007, { fix: { speed: 10 } });
  await fix(0.0015, 0.008, { fix: { speed: 10 } });
  await fix(0.0022, 0.009, { fix: { speed: 10 } });
  assert.strictEqual((await trip()).route.id, t.route.id);
  assert.strictEqual(told.length, 1);
});

test('near: along the route ahead when there is one, around the position otherwise; numbered pins', async () => {
  const { cli, fix, trip } = manager();
  await assert.rejects(() => cli('near', 'fuel'), { status: 409, message: /^No position yet/ });
  await assert.rejects(() => cli('near'), { status: 400, message: /^aimeros gps near "<what>"/ });
  await fix(0.0099, 0.0146);
  let r = await cli('near', 'fuel');
  assert.strictEqual(text(r), '2 found for "fuel" near the position, shown as pins:\n1) Posto Estrela: 50 m away (0.01010, 0.01500)\n2) Posto Cometa: 1.1 km away (0.01800, 0.02020)\nTo go to one: aimeros gps route <lat,lon>');
  assert.deepStrictEqual((await trip()).pins.map((p) => [p.label, p.kind]), [['Posto Estrela', 'poi'], ['Posto Cometa', 'poi']]);
  assert.match(text(await cli('where')), /\nPins: 1\) Posto Estrela \(0\.01010, 0\.01500\) 50 m away; 2\) Posto Cometa /);
  // With a route: only what is ahead, in the order it comes.
  await fix(0.004, 0.004);
  await cli('route', '0.02,0.022');
  await cli('pin', '0.03,0.03', 'Meet', 'here');
  r = await cli('near', 'posto');
  assert.strictEqual(text(r), '2 found for "posto" along the route, shown as pins:\n1) Posto Estrela: 1.8 km ahead, 100 m off the route (0.01010, 0.01500)\n2) Posto Cometa: 3.6 km ahead, 200 m off the route (0.01800, 0.02020)\nTo go to one: aimeros gps route <lat,lon>');
  assert.deepStrictEqual((await trip()).pins.map((p) => [p.label, p.kind]), [['Meet here', 'pin'], ['Posto Estrela', 'poi'], ['Posto Cometa', 'poi']], 'the pins of the search before are gone; the user\'s own stays');
  assert.strictEqual(text(await cli('near', 'hospital')), 'Nothing found for "hospital" along the next 30 km of the route.');
  assert.deepStrictEqual((await trip()).pins.map((p) => p.label), ['Meet here']);
});
test('pin and clear', async () => {
  const { cli, call, trip } = manager();
  const r = await cli('pin', '0.0123,0.0456', 'Meet', 'here');
  assert.deepStrictEqual([text(r), r.open.view], ['Pinned: Meet here (0.01230, 0.04560)', 'map']);
  assert.strictEqual(text(await cli('pin', '0.02, 0.03')), 'Pinned: 0.02000, 0.03000 (0.02000, 0.03000)');
  await assert.rejects(() => cli('pin', 'here', 'x'), { status: 400, message: /^aimeros gps pin <lat,lon> "<label>"/ });
  const pins = (await trip()).pins;
  assert.deepStrictEqual(pins.map((p) => [p.lat, p.lon, p.label, p.kind]), [[0.0123, 0.0456, 'Meet here', 'pin'], [0.02, 0.03, '0.02000, 0.03000', 'pin']]);
  assert.deepStrictEqual((await call('POST', 'unpin', { id: pins[0].id })).pins.map((p) => p.label), ['0.02000, 0.03000']);
  await call('POST', 'pin', { lat: 0.01, lon: 0.01, label: 'From the pane' });
  await call('POST', 'route', { lat: 0.012, lon: 0.018, name: 'Padaria Aurora', from: [0.004, 0.004] });
  assert.strictEqual(text(await cli('clear', 'pins')), 'The pins are gone.');
  assert.deepStrictEqual([(await trip()).pins, (await trip()).dest.name], [[], 'Padaria Aurora']);
  await cli('pin', '0.01,0.01', 'a');
  assert.strictEqual(text(await cli('clear', 'route')), 'The route is gone.');
  assert.deepStrictEqual([(await trip()).pins.length, (await trip()).dest, (await trip()).route], [1, null, null]);
  await call('POST', 'route', { lat: 0.012, lon: 0.018, from: [0.004, 0.004] });
  assert.strictEqual(text(await cli('clear')), 'The route and the pins are gone.');
  assert.deepStrictEqual([(await trip()).pins, (await trip()).dest], [[], null]);
  await assert.rejects(() => cli('clear', 'everything'), { status: 400 });
});
test('the destination and the pins come back after a restart; the position does not', async () => {
  const m = manager();
  await m.fix(0.004, 0.004);
  await m.cli('route', 'Padaria Aurora');
  await m.cli('pin', '0.01,0.01', 'Meet here');
  m.P.reload('gps');
  const t = await m.trip();
  assert.deepStrictEqual([t.dest.name, t.pins.map((p) => p.label), t.route], ['Padaria Aurora, Avenida das Marés 120, Porto Nulo', ['Meet here'], null]);
  assert.strictEqual((await m.call('GET', 'state')).fix, null);
  assert.match(text(await m.cli('where')), /^No position yet/);
  await m.fix(0.004, 0.004);
  await until(async () => (await m.trip()).route, 'the route is worked out again from the next fix');
});
test('a tile is served as a picture, and the status says what is wrong with a setting', async () => {
  const m = manager();
  const res = await m.call('GET', 'tile/14/8192/8191.png');
  assert.deepStrictEqual([res.code, res.headers['content-type'], res.headers['x-content-type-options'], res.headers['content-security-policy']], [200, 'image/png', 'nosniff', "default-src 'none'; sandbox"]);
  assert.deepStrictEqual([...res.body.slice(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG');
  await assert.rejects(() => m.call('GET', 'tile/14/99999/1.png'), { status: 400 });
  assert.deepStrictEqual(await m.P.health('gps'), { ok: true, text: 'Ready · no position yet', hint: null, detail: 'The position is read by the pane while it is on screen, and kept in memory only.' });
  await m.fix(0.004, 0.004);
  assert.match((await m.P.health('gps')).text, /^Ready · position now$/);
  m.P.setSettings('gps', { routeServer: 'osrm' });
  assert.deepStrictEqual([(await m.P.health('gps')).ok, (await m.P.health('gps')).text], [false, 'Routing server: not a web address (Settings → Plugins → GPS)']);
});
