// The Fly plugin (plugins/fly) in a real browser: Fly With Me in a plugin's sandboxed frame, on WebGL2 (a
// headless Chrome has no WebGPU adapter, which is the fallback the page must survive). What a software
// renderer cannot show quickly is stepped instead: the engine's own `__fly.step(dt)` advances the flight
// without drawing, so steering is checked on the simulation and not on the clock. And a pointer takes many
// seconds to reach a frame that is busy drawing two million triangles on a CPU, so a test holds the flight
// (its own pause) around each click; the keyboard needs no such help.
//
// Covered: the view loads from the server alone and its frame gets the motion permission, and no other
// plugin's does; Begin; arrows and WASD steer while held; Space pauses; AimerOS's shortcuts stay quiet while
// the flight has the keyboard and work again after; the music's switch, style and volume, its AudioContext,
// and that it is remembered; a pane behind another fades it and stops the flight; tilt from made-up
// `deviceorientation` events, its switch, recenter and the plugin's settings; a phone.
// Screenshots go to .git/fly-shots/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

const SHOTS = path.join(__dirname, '..', '..', '.git', 'fly-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 20000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end;) { try { last = await f(); if (last) return last; } catch (e) { last = e; } await sleep(80); }
  assert.fail(`never: ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
};
const PANE = '#view .pane.on.plugin';
const TARGET = 'plugin:fly/fly?seed=42';
let t, page, S0, outside = [];
const shot = async (name, p = page) => { try { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name) }); } catch {} };
// The view's own window: Playwright reaches into the sandboxed frame, as the app cannot.
const view = (p = page) => p.frames().find((f) => f.url().includes('/plugins/fly/fly.html'));
const inView = (fn, arg, p = page) => view(p).evaluate(fn, arg);
const debug = (p = page) => inView(() => window.__flyHost.debug(), undefined, p);
const el = (sel, p = page) => p.frameLocator(`${PANE} iframe`).locator(sel);
const patch = (settings) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'fly', settings }) });
const lean = (beta, gamma, p = page) => inView(([b, g]) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: b, gamma: g })), [beta, gamma], p);
// The veil lifts once the first frame is on screen; a software renderer takes its time.
const awake = (p = page) => until(() => inView(() => !!window.__fly && window.__fly.ready && !window.flightFailed, undefined, p), 'the world woke', 90000);
const begin = async (p = page) => {
  await el('#beginBtn', p).click();
  await until(() => inView(() => window.__fly.running, undefined, p), 'the flight began');
};
// Seconds of flight, without drawing. Returns where the bird is after.
const fly = (seconds, p = page) => inView((s) => {
  const f = window.__fly;
  for (let i = 0; i < Math.round(s / 0.05); i++) f.step(0.05);
  return { heading: f.state.heading, y: f.state.y, vy: f.state.vy, aim: f.state.aim, aimHold: f.state.aimHold };
}, seconds, p);
const turned = (from, to) => { const d = to - from; return d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI; }; // + is left
// Hold the flight (the page's own pause: nothing is drawn) and let it go.
const hold = (p = page) => inView(() => { if (window.__fly.running && !window.__fly.paused) window.__fly.togglePause(); }, undefined, p);
const go = async (p = page) => { await inView(() => { if (window.__fly.running && window.__fly.paused) window.__fly.togglePause(); }, undefined, p); await until(() => inView(() => !window.__fly.paused && window.__fly.audioState === 'running', undefined, p), 'the flight goes on'); };
// A click in the view, with the flight held while the pointer travels; it goes on after if it was going.
const press = async (sel, p = page, opts = {}) => {
  const was = await inView(() => window.__fly.running && !window.__fly.paused, undefined, p);
  await hold(p);
  await el(sel, p).click(opts);
  if (was && !opts.stay) await go(p);
};
const focusFlight = async (p = page) => { await press('#c', p, { position: { x: 200, y: 200 }, stay: true }); await until(() => inView(() => document.activeElement && document.activeElement.id === 'c', undefined, p), 'the flight has the keyboard'); };

test.before(async () => {
  t = await open({ spaces: [{ name: 'Sky', tabs: 1 }, { name: 'Ground', tabs: 1 }] });
  page = t.page;
  page.setDefaultTimeout(15000);
  S0 = t.spaces[0].id;
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(t.url) && !/^(data|blob|about):/.test(u)) outside.push(u); });
  // A plugin of the user's that asks for nothing: its frame must get nothing.
  const plain = path.join(t.pluginsDir, 'plain');
  fs.mkdirSync(path.join(plain, 'views'), { recursive: true });
  fs.writeFileSync(path.join(plain, 'plugin.json'), JSON.stringify({ id: 'plain', name: 'Plain', contributes: { views: { card: { title: 'Plain' } } } }));
  fs.writeFileSync(path.join(plain, 'views', 'card.html'), '<!doctype html><title>plain</title><p id="p">plain</p><script src="/assets/aimeros-plugin.js"></script>');
  await t.api('/api/plugin/enable', { id: 'plain', on: true });
});
test.after(async () => { if (t) await t.stop(); });

test('off until turned on: no view file is served, and the launcher has no Fly', async () => {
  assert.equal((await fetch(`${t.url}/plugins/fly/fly.html`)).status, 404);
  assert.equal((await fetch(`${t.url}/plugins/fly/vendor/three/three.webgpu.min.js`)).status, 404);
  const list = await page.evaluate(() => AM.plugins.launchers().map((l) => l.target));
  assert.ok(!list.includes('plugin:fly/fly'));
});

test('the view loads in the sandbox, from this server alone, and stands still behind Begin', async () => {
  const on = await t.api('/api/plugin/enable', { id: 'fly', on: true });
  assert.equal(on.status, 'enabled');
  assert.equal(on.error, null);
  await until(() => page.evaluate(() => AM.plugins.launchers().some((l) => l.target === 'plugin:fly/fly' && l.title === 'Fly')), 'Fly is among the new-pane choices');
  await t.api('/api/pane/open', { space: S0, target: TARGET });
  await page.waitForSelector(`${PANE} iframe`);
  const frame = page.locator(`${PANE} iframe`);
  assert.match(await frame.getAttribute('sandbox'), /^allow-scripts /);
  assert.ok(!/allow-same-origin/.test(await frame.getAttribute('sandbox')), 'the sandbox stays: an origin of its own');
  await awake();
  const st = await inView(() => ({
    backend: window.__fly.backend, label: document.getElementById('backendLabel').textContent, running: window.__fly.running, seed: window.__fly.seed,
    veil: document.getElementById('loading').classList.contains('gone'), begin: !document.getElementById('beginBtn').disabled, hudInert: document.getElementById('hud').inert,
    origin: window.origin, title: document.getElementById('titleName').textContent, presents: document.getElementById('titlePresents').textContent,
    credit: document.querySelector('#musicPanel .mcredit').textContent, birds: window.__fly.birds, biomes: window.__fly.library.biomes.length, plumages: window.__fly.plumages.length,
    library: window.__fly.library.validate(), canvas: [document.getElementById('c').width, document.getElementById('c').height],
  }));
  assert.equal(st.origin, 'null', 'an opaque origin');
  assert.equal(st.backend, 'webgl2', 'no WebGPU here: the page fell back to WebGL2 and went on');
  assert.equal(st.label, 'webgl2');
  assert.equal(st.seed, 42, 'the seed is the pane\'s');
  assert.deepEqual([st.running, st.veil, st.begin, st.hudInert], [false, true, true, true], 'still, unveiled, Begin ready, the line asleep');
  assert.deepEqual([st.presents, st.title], ['Kun Chen Presents', 'Fly With Me'], 'the title card is the author\'s');
  assert.match(st.credit, /Fly With Me and Infinitary.s ambient music by Kun Chen \(MIT\)/);
  assert.deepEqual(st.birds, ['gull', 'eagle', 'swallow', 'crane', 'owl']);
  assert.equal(st.biomes, 10);
  assert.equal(st.plumages, 16);
  assert.deepEqual(st.library, [], 'the scenery library holds to its own contract');
  assert.ok(st.canvas[0] > 300 && st.canvas[1] > 300, 'a picture the size of the pane');
  assert.deepEqual(outside, [], 'nothing was asked of another server');
  assert.deepEqual(t.errors, []);
  const d = await debug();
  assert.deepEqual([d.loaded, d.bridge, d.music.status, d.music.context], [true, true, 'waiting', 'none'], 'no sound before Begin');
  await shot('01-begin.png');
});

test('the motion permission is this view\'s alone', async () => {
  assert.equal(await page.locator(`${PANE} iframe`).getAttribute('allow'), 'accelerometer *; gyroscope *; magnetometer *');
  const pol = await inView(() => (document.featurePolicy ? ['accelerometer', 'gyroscope', 'magnetometer', 'camera', 'microphone', 'geolocation'].map((f) => document.featurePolicy.allowsFeature(f)) : null));
  if (pol) assert.deepEqual(pol, [true, true, true, false, false, false], 'the sensors of a tilt, and nothing else');
  // Another plugin's view, which asked for nothing.
  await t.api('/api/pane/open', { space: S0, target: 'plugin:plain/card' });
  await until(() => page.frameLocator(`${PANE} iframe`).locator('#p').textContent().then((x) => x === 'plain'), 'the other plugin\'s view');
  assert.equal(await page.locator(`${PANE} iframe`).getAttribute('allow'), null, 'no allow at all');
  const other = page.frames().find((f) => f.url().includes('/plugins/plain/'));
  const none = await other.evaluate(() => (document.featurePolicy ? ['accelerometer', 'gyroscope', 'magnetometer'].map((f) => document.featurePolicy.allowsFeature(f)) : null));
  if (none) assert.deepEqual(none, [false, false, false]);
  // Settings → Plugins says what the view may read.
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.click('#plugins .prow[data-plugin="fly"] .pgo');
  await page.waitForSelector('#plugins .pcard[data-plugin="fly"]');
  assert.match(await page.locator('#plugins .pcard[data-plugin="fly"] .pview .pkind').textContent(), /In the \+ of the panes · Reads the device's tilt/);
  await shot('02-settings.png');
  await page.click('#settings [data-dismiss]');
  await t.api('/api/pane/open', { space: S0, target: TARGET });
  await until(() => page.locator(`${PANE} iframe`).getAttribute('src').then((s) => /\/plugins\/fly\//.test(s)), 'back on the flight');
});

test('Begin: the flight runs, the canvas has the keyboard, the sound and the music start', async () => {
  await begin();
  const st = await until(async () => { const d = await debug(); return d.music.status === 'playing' && d.music.context === 'running' && d; }, 'the music plays');
  assert.deepEqual([st.music.on, st.music.style, st.music.name, st.music.volume], [true, 'cold-sleep', 'Infinitary', 0.4], 'on, in Infinitary, at 40%');
  assert.deepEqual(st.music.contexts, { made: 1, closed: 0 }, 'one AudioContext for the music');
  const eng = await inView(() => ({ audio: window.__fly.audioState, duck: window.__fly.audioDuck, focus: document.activeElement.id, hudInert: document.getElementById('hud').inert, music: document.getElementById('musicBtn').textContent, seed: document.getElementById('shareLink').textContent }));
  assert.deepEqual(eng, { audio: 'running', duck: 0.55, focus: 'c', hudInert: false, music: 'music: infinitary', seed: 'seed 42' }, 'the page\'s own sound runs too, under the music');
  await until(() => debug().then((d) => d.music.bars >= 1), 'bars are being composed');
  await shot('03-flying.png');
});

test('arrows and WASD steer for as long as they are held, and let go when released', async () => {
  await focusFlight();
  for (const [key, sign] of [['ArrowLeft', 1], ['KeyD', -1], ['KeyA', 1], ['ArrowRight', -1]]) {
    const before = (await fly(0.05)).heading;
    await page.keyboard.down(key);
    await until(() => debug().then((d) => Math.abs(d.control.turn) > 0.97 && d.keys.includes(key)), `${key} is held`);
    const after = (await fly(2)).heading;
    await page.keyboard.up(key);
    const d = turned(before, after) * sign;
    // 0.75 rad/s for two seconds, less the flight's own slow wander.
    assert.ok(d > 0.9 && d < 2.2, `${key}: the bird turned ${sign > 0 ? 'left' : 'right'} (${d.toFixed(2)} rad in 2 s)`);
    await until(() => debug().then((x) => x.control.turn === 0 && x.keys.length === 0), `${key} let go`);
  }
  // Not a nudge: with nothing held the heading barely moves.
  const still = turned((await fly(0.05)).heading, (await fly(2)).heading);
  assert.ok(Math.abs(still) < 0.5, `left alone it only wanders (${still.toFixed(2)})`);

  // Up and down aim the nose, inside the bird's own envelope.
  const aim = await inView(() => window.__fly.aim);
  await page.keyboard.down('KeyW');
  await until(() => debug().then((d) => d.control.climb > 0.97), 'W is held');
  const up = await fly(3);
  assert.ok(up.aim > 0.2 && up.aim <= aim.up + 1e-9 && up.vy > 3 && up.aimHold === 1, `climbing: ${JSON.stringify(up)}`);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowDown');
  await until(() => debug().then((d) => d.control.climb < -0.97), '↓ is held');
  const down = await fly(3);
  assert.ok(down.aim < -0.2 && down.aim >= -aim.down - 1e-9 && down.vy < -3, `diving: ${JSON.stringify(down)}`);
  await page.keyboard.up('ArrowDown');
  await page.keyboard.down('ArrowUp');
  await until(() => debug().then((d) => d.control.climb > 0.97), '↑ is held');
  assert.ok((await fly(3)).vy > 3, '↑ climbs as W does');
  await page.keyboard.up('ArrowUp');
  await until(() => debug().then((d) => d.control.climb === 0), 'released');
  const freed = await fly(4);
  assert.equal(freed.aimHold, 0, 'the flight has the altitude back a moment after');

  // Two at once, and a key with Alt is not steering.
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyW');
  await until(() => debug().then((d) => d.control.turn < -0.97 && d.control.climb > 0.97), 'a climbing turn');
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyW');
  await page.keyboard.down('Alt');
  await page.keyboard.down('ArrowLeft');
  await sleep(300);
  assert.deepEqual((await debug()).keys, [], 'Alt+← is not the flight\'s');
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('Alt');
  // Losing the focus lets every key go.
  await page.keyboard.down('KeyD');
  await until(() => debug().then((d) => d.keys.includes('KeyD')), 'D held');
  await inView(() => window.dispatchEvent(new Event('blur')));
  await until(() => debug().then((d) => d.keys.length === 0 && d.control.turn === 0), 'a lost focus releases the keys');
  await page.keyboard.up('KeyD');
});

test('Space pauses the flight and the music, and resumes them', async () => {
  await focusFlight();
  await go();
  await until(() => debug().then((d) => d.music.status === 'playing'), 'flying, with music');
  await page.keyboard.press('Space');
  await until(() => inView(() => window.__fly.paused), 'paused');
  await until(() => debug().then((d) => d.music.status === 'held' && d.music.context === 'suspended'), 'the music faded and its clock stopped');
  assert.equal(await inView(() => window.__fly.audioState), 'suspended');
  assert.equal(await el('#pauseBtn').textContent(), 'resume');
  const at = await inView(() => window.__fly.state.t);
  await sleep(500);
  assert.equal(await inView(() => window.__fly.state.t), at, 'nothing moves while paused');
  await page.keyboard.press('Space');
  await until(() => inView(() => !window.__fly.paused && window.__fly.audioState === 'running'), 'resumed');
  await until(() => debug().then((d) => d.music.status === 'playing' && d.music.context === 'running'), 'the music is back');
  assert.deepEqual((await debug()).music.contexts, { made: 1, closed: 0 }, 'the same AudioContext went on');
  // The line's own button does the same, and hands the keyboard back so Space goes on pausing.
  await page.keyboard.press('Space');
  await until(() => inView(() => window.__fly.paused), 'paused again');
  await el('#pauseBtn').click();
  await until(() => inView(() => !window.__fly.paused), 'resumed by the button');
  assert.equal(await inView(() => document.activeElement.id), 'c', 'the keyboard is the flight\'s again');
  await page.keyboard.press('Space');
  await until(() => inView(() => window.__fly.paused), 'and Space pauses');
  await page.keyboard.press('Space');
  await until(() => inView(() => !window.__fly.paused), 'and resumes');
});

test('AimerOS shortcuts stay quiet while the flight has the keyboard, and work again after', async () => {
  await focusFlight();
  await go();
  const before = await page.evaluate(() => ({ ...AM.sel }));
  await page.keyboard.press('Shift+Slash'); // "?": the shortcut list
  await page.keyboard.press('Alt+ArrowDown'); // the next space
  await page.keyboard.press('Alt+KeyK'); // the switcher
  await page.keyboard.press('/'); // the composer
  await sleep(500);
  assert.equal(await page.locator('#keyhelp').count(), 0, 'no shortcut list');
  assert.deepEqual(await page.evaluate(() => ({ ...AM.sel })), before, 'the same space and conversation');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#overlays > *')].filter((n) => n.getClientRects().length).length), 0, 'nothing opened over the app');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'IFRAME', 'the frame kept the focus');
  assert.equal(await inView(() => window.__fly.running && !window.__fly.paused), true, 'and the flight went on');
  // Leaving: the focus goes back to the app's page.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Shift+Slash');
  await page.waitForSelector('#keyhelp');
  await page.keyboard.press('Escape');
  await until(() => page.locator('#keyhelp').count().then((n) => n === 0), 'the list closed');
  await page.keyboard.press('Alt+ArrowDown');
  await until(() => page.evaluate(() => AM.sel.space).then((s) => s !== before.space), 'the next space');
  await page.keyboard.press('Alt+ArrowUp');
  await until(() => page.evaluate(() => AM.sel.space).then((s) => s === before.space), 'and back');
  await page.waitForSelector(`${PANE} iframe`);
});

test('music: the switch, the ten styles under their groups, the volume; remembered', async () => {
  await until(() => view() && inView(() => !!window.__fly && window.__fly.running), 'the flight is there');
  await press('#musicBtn');
  await until(() => inView(() => document.getElementById('musicPanel').classList.contains('open') && !document.getElementById('musicPanel').inert), 'the control opened');
  const shown = await inView(() => [...document.querySelectorAll('#musicStyles .mgroup')].map((g) => [g.querySelector('.mgl').textContent, [...g.querySelectorAll('.mstyle')].map((b) => b.textContent)]));
  assert.deepEqual(shown, [
    ['Space', ['Star cruise', 'Deep drift', 'Infinitary']],
    ['Pirate', ['Quiet cove', 'Tavern embers', 'Moonlit deck']],
    ['Nautical', ['Harbor dawn', 'Fair winds']],
    ['Island', ['Wayfinder night', 'Island morning']],
  ]);
  assert.equal(await el('.mstyle[aria-checked="true"]').textContent(), 'Infinitary');
  await shot('04-music.png');
  // Another style: the old one fades out, the new one starts from its first bar in a context of its own.
  await press('.mstyle[data-style="island-morning"]');
  let d = await until(async () => { const x = await debug(); return x.music.playingStyle === 'island-morning' && x.music.context === 'running' && x.music.contexts.closed === 1 && x; }, 'Island morning plays, and the old context closed');
  assert.deepEqual([d.music.style, d.music.name, d.music.contexts.made], ['island-morning', 'Island morning', 2]);
  assert.equal(await el('#musicBtn').textContent(), 'music: island morning');
  assert.match(await el('#musicLine').textContent(), /marimba/);
  // Volume: it changes the level and never the switch.
  await inView(() => { const v = document.getElementById('musicVolume'); v.value = '0.7'; v.dispatchEvent(new Event('input', { bubbles: true })); });
  await until(() => debug().then((x) => x.music.volume === 0.7), 'the volume');
  // Off: silence, its context closed, and the page's own sound back at full with its chimes.
  await press('#musicOn');
  d = await until(async () => { const x = await debug(); return x.music.status === 'off' && x.music.context === 'none' && x.music.contexts.closed === 2 && x; }, 'off');
  assert.equal(await inView(() => window.__fly.audioDuck), 1);
  assert.equal(await el('#musicBtn').textContent(), 'music off');
  await inView(() => { const v = document.getElementById('musicVolume'); v.value = '0.5'; v.dispatchEvent(new Event('input', { bubbles: true })); });
  await until(() => debug().then((x) => x.music.volume === 0.5 && x.music.status === 'off'), 'a volume change does not turn it on');
  // A pick while off turns it on.
  await press('.mstyle[data-style="fair-winds"]');
  d = await until(async () => { const x = await debug(); return x.music.status === 'playing' && x.music.playingStyle === 'fair-winds' && x.music.context === 'running' && x; }, 'a pick turned it on');
  assert.equal(await inView(() => window.__fly.audioDuck), 0.55);
  assert.equal(await inView(() => document.getElementById('musicOn').checked), true);
  // Kept by the app, for this plugin, in this browser.
  await until(() => page.evaluate(() => JSON.stringify((JSON.parse(localStorage.getItem('aimeros.plugin.fly') || '{}'))['fly-music'])).then((s) => s === JSON.stringify({ on: true, style: 'fair-winds', volume: 0.5 })), 'remembered');
  // Esc closes the control and gives the keyboard back to the flight.
  await page.keyboard.press('Escape');
  await until(() => inView(() => !document.getElementById('musicPanel').classList.contains('open') && document.activeElement.id === 'c'), 'closed');
  assert.deepEqual(t.errors, []);
});

test('a pane behind another stops the flight and fades the music; in front again, both go on', async () => {
  const note = path.join(t.folder, 'note.md');
  fs.writeFileSync(note, '# In front\n');
  await t.api('/api/pane/open', { space: S0, target: note });
  await until(() => inView(() => window.__fly.hidden), 'the flight knows it is behind');
  await until(() => debug().then((d) => d.music.status === 'held' && d.music.context === 'suspended' && d.playback.hidden), 'the music faded');
  assert.equal(await inView(() => window.__fly.audioState), 'suspended');
  assert.equal(await inView(() => window.__fly.paused), false, 'hidden is not paused');
  await t.api('/api/pane/open', { space: S0, target: TARGET });
  await until(() => inView(() => !window.__fly.hidden && window.__fly.audioState === 'running'), 'in front again');
  await until(() => debug().then((d) => d.music.status === 'playing' && d.music.context === 'running'), 'the music is back');
});

test('tilt: a made-up phone leans, and the bird follows; recenter, the switch, the settings', async () => {
  await hold(); // the simulation is stepped from here on
  let d = await debug();
  assert.equal(d.tilt.state, 'listening', 'Begin asked for the sensors; a desk has none to read');
  assert.equal(d.tilt.on, false);
  assert.equal(await el('#tiltBtn').isVisible(), false, 'nothing to offer where nothing tilts');
  // The first reading is the neutral hold, however the phone is held.
  await lean(52, 4);
  d = await until(() => debug().then((x) => x.tilt.state === 'active' && x), 'a reading arrived');
  assert.deepEqual([d.tilt.on, d.tilt.want.turn, d.tilt.want.climb], [true, 0, 0]);
  assert.equal(await el('#tiltBtn').textContent(), 'tilt on');
  assert.equal(await el('#tiltCenter').isVisible(), true);
  // A degree or two is a hand, not a wish.
  await lean(54, 6);
  await sleep(300);
  assert.deepEqual((await debug()).control, { turn: 0, climb: 0 }, 'inside the dead zone');
  // Right edge down: a right turn, eased in.
  await lean(52, 44);
  d = await until(() => debug().then((x) => x.control.turn > 0.85 && x), 'leaning right turns right');
  assert.ok(Math.abs(d.control.climb) < 0.2, `and hardly climbs (${d.control.climb})`);
  const h0 = (await fly(0.05)).heading;
  assert.ok(turned(h0, (await fly(2)).heading) < -0.8, 'the bird turned right');
  await lean(52, -36);
  await until(() => debug().then((x) => x.control.turn < -0.85), 'leaning left turns left');
  // The top away from you climbs; back toward you dives.
  await lean(22, 4);
  d = await until(() => debug().then((x) => x.control.climb > 0.9 && Math.abs(x.control.turn) < 0.05 && x), 'leaning forward climbs');
  assert.ok((await fly(3)).vy > 3);
  await lean(82, 4);
  await until(() => debug().then((x) => x.control.climb < -0.9), 'leaning back dives');
  // Recenter: this hold is level now.
  await el('#tiltCenter').click();
  await until(() => debug().then((x) => x.control.climb === 0 || Math.abs(x.control.climb) < 0.02), 'recentred');
  await lean(82, 4);
  await sleep(300);
  assert.ok(Math.abs((await debug()).control.climb) < 0.02, 'the same hold stays level');
  await lean(52, 4);
  await until(() => debug().then((x) => x.control.climb > 0.9), 'and forward is measured from it');
  // Keys and tilt add up, and never past the stick's end.
  await focusFlight();
  await page.keyboard.down('KeyW');
  await sleep(400);
  assert.ok((await debug()).control.climb <= 1);
  await page.keyboard.up('KeyW');
  // The view's own switch.
  await el('#tiltBtn').click();
  d = await until(() => debug().then((x) => !x.tilt.on && x.control.climb === 0 && x), 'tilt off: the lean steers nothing');
  assert.equal(await el('#tiltBtn').textContent(), 'tilt off');
  assert.equal(await el('#tiltCenter').isVisible(), false);
  await lean(22, 40);
  await sleep(300);
  assert.deepEqual((await debug()).control, { turn: 0, climb: 0 });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('aimeros.plugin.fly'))['fly-tilt'].on), false, 'remembered');
  await el('#tiltBtn').click();
  await lean(40, 0);
  await until(() => debug().then((x) => x.tilt.on && x.tilt.want.turn === 0 && x.tilt.want.climb === 0), 'on again, from a new neutral hold');
  // "Lean forward to dive", in Settings → Plugins.
  await patch({ tiltInvert: true });
  await until(async () => { await lean(10, 0); return (await debug()).tilt.want.climb < -0.9; }, 'inverted: forward dives');
  await patch({ tiltInvert: false });
  await until(async () => { await lean(10, 0); return (await debug()).tilt.want.climb > 0.9; }, 'and back');
  // "Tilt to steer" off: the sensors are let go and the buttons leave.
  await patch({ tilt: false });
  await until(() => debug().then((x) => x.tilt.state === 'idle' && !x.tilt.on), 'the setting turns it off');
  assert.equal(await el('#tiltBtn').isVisible(), false);
  await lean(10, 40);
  await sleep(300);
  assert.deepEqual((await debug()).control, { turn: 0, climb: 0 });
  await patch({ tilt: true });
  await go();
  assert.deepEqual(t.errors, []);
});

test('reopened: the same world goes on from where it was, with the music as it was left', async () => {
  await sleep(2300); // the flight is written down every two seconds
  const was = await inView(() => ({ x: window.__fly.state.x, z: window.__fly.state.z, t: window.__fly.state.t }));
  assert.ok(await page.evaluate(() => !!JSON.parse(localStorage.getItem('aimeros.plugin.fly'))['fly-with-me-resume']), 'kept through the bridge');
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForSelector(`${PANE} iframe`);
  await until(() => !!view(), 'the frame is back');
  await awake();
  const st = await inView(() => ({ resumed: window.__fly.resumed, seed: window.__fly.seed, x: window.__fly.state.x, z: window.__fly.state.z, running: window.__fly.running }));
  assert.deepEqual([st.resumed, st.seed, st.running], [true, 42, false], 'resumed, and still behind Begin');
  assert.ok(Math.hypot(st.x - was.x, st.z - was.z) < 400, 'near where it was');
  const d = await debug();
  assert.deepEqual([d.music.on, d.music.style, d.music.volume, d.music.status], [true, 'fair-winds', 0.5, 'waiting']);
  assert.equal(await el('#musicBtn').textContent(), 'music: fair winds');
  // The renderer setting: WebGL2 by the plugin's own word.
  await patch({ renderer: 'webgl2' });
  await until(() => page.evaluate(() => AM.plugins.find('fly').settings.renderer === 'webgl2'), 'the setting arrived');
  await page.click('#addr [data-reload]');
  await until(async () => { const v = view(); return !!v && (await v.evaluate(() => !!window.__flyHost && window.__flyHost.forceWebGL === true)); }, 'the view was told to use WebGL2');
  await awake();
  assert.equal(await inView(() => window.__fly.backend), 'webgl2');
  await patch({ renderer: 'auto' });
});

test('the CLI: `aimeros fly open <seed>` opens that world', async () => {
  const { execFile } = require('child_process');
  const cli = (...args) => new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, '..', '..', 'bin', 'aimeros'), ...args], { env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim()))));
  const id = (await cli('fly', 'open', '7')).split(/\s+/).pop();
  await until(() => page.locator(`${PANE} iframe`).getAttribute('src').then((s) => /\/plugins\/fly\/fly\.html\?seed=7$/.test(s)), 'a pane for seed 7');
  const panes = await page.evaluate(() => AM.state.spaces[0].panes.map((p) => [p.id, p.url]));
  assert.ok(panes.some(([pid, url]) => pid === id && url === 'plugin:fly/fly?seed=7') && panes.some(([, url]) => url === TARGET), 'another world is another pane');
  assert.match(await cli('plugins'), /fly\s/);
  await cli('pane', 'close', id);
  await until(() => page.evaluate(() => AM.state.spaces[0].panes.map((p) => p.url)).then((urls) => !urls.includes('plugin:fly/fly?seed=7')), 'closed');
});

test('a phone: the flight fills the screen, the line fits, tilt is offered, a drag steers', async () => {
  // One flight at a time for the software renderer: the desk's page lets go of its panes.
  await page.goto('about:blank');
  const p = await t.newPage({ viewport: PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await t.api('/api/pane/open', { space: S0, target: TARGET });
  await p.waitForSelector(`${PANE} iframe`);
  await until(() => !!view(p) && view(p).url().includes('seed=42'), 'the frame on the phone');
  await awake(p);
  const box = await p.locator(`${PANE} iframe`).boundingBox();
  assert.ok(box.width >= PHONE.width - 2 && box.height > 500, 'the view fills the pane');
  assert.equal(await p.locator(`${PANE} iframe`).getAttribute('allow'), 'accelerometer *; gyroscope *; magnetometer *');
  assert.equal(await inView(() => getComputedStyle(document.querySelector('#begin .hint .touch')).display, undefined, p), 'block', 'the touch hint');
  assert.match(await el('#begin .hint .touch', p).textContent(), /Tilt or drag to steer/);
  await shot('05-phone-begin.png', p);
  await el('#beginBtn', p).click();
  await until(() => inView(() => window.__fly.running, undefined, p), 'begun on the phone');
  await until(() => debug(p).then((d) => d.music.status === 'playing'), 'with music');
  await hold(p);
  const fits = await inView(() => {
    const hud = document.getElementById('hud').getBoundingClientRect();
    return { left: hud.left, right: hud.right, bottom: hud.bottom, w: innerWidth, h: innerHeight, scroll: document.documentElement.scrollWidth, tilt: !document.getElementById('tiltBtn').hidden, tiltText: document.getElementById('tiltBtn').textContent, targets: [...document.querySelectorAll('#hud button:not([hidden])')].map((b) => Math.round(b.getBoundingClientRect().height)) };
  }, undefined, p);
  assert.ok(fits.left >= 0 && fits.right <= fits.w && fits.bottom <= fits.h && fits.scroll <= fits.w, `the line is on screen: ${JSON.stringify(fits)}`);
  assert.ok(fits.targets.every((h) => h >= 36), 'buttons a finger can hit');
  assert.deepEqual([fits.tilt, fits.tiltText], [true, 'tilt on'], 'tilt is offered on a touch device');
  // The phone leans.
  await lean(45, 0, p);
  await lean(45, 40, p);
  await until(() => debug(p).then((d) => d.tilt.on && d.control.turn > 0.85), 'tilt steers on the phone');
  await lean(45, 0, p);
  await until(() => debug(p).then((d) => Math.abs(d.control.turn) < 0.02), 'level again');
  // Touch-drag still steers, as upstream.
  const h0 = (await fly(0.05, p)).heading;
  await inView(() => {
    const c = document.getElementById('c'), ev = (type, x) => c.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 5, clientX: x, clientY: 300, bubbles: true }));
    ev('pointerdown', 100); ev('pointermove', 180); ev('pointermove', 260);
  }, undefined, p);
  const h1 = (await fly(0.05, p)).heading;
  await inView(() => document.getElementById('c').dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 5, clientX: 260, clientY: 300, bubbles: true })), undefined, p);
  assert.ok(turned(h0, h1) < -0.4, `a drag to the right turned the bird right (${turned(h0, h1).toFixed(2)})`);
  // The music's control fits a phone.
  await press('#musicBtn', p);
  await until(() => inView(() => document.getElementById('musicPanel').classList.contains('open'), undefined, p), 'the control on the phone');
  const panel = await inView(() => { const r = document.getElementById('musicPanel').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, w: innerWidth, styles: [...document.querySelectorAll('.mstyle')].map((b) => Math.round(b.getBoundingClientRect().height)) }; }, undefined, p);
  assert.ok(panel.left >= 0 && panel.right <= panel.w && panel.top >= 0, `the control is on screen: ${JSON.stringify(panel)}`);
  assert.ok(panel.styles.length === 10 && panel.styles.every((h) => h >= 36));
  await sleep(600);
  await shot('06-phone-music.png', p);
  assert.deepEqual(t.errors, []);
  await p.close();
});
