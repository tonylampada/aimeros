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
// and that it is remembered; the Sound panel: a master and a slider with a mute for each of the page's own
// sounds, each moving its own gain node, the four intensities, the keys it takes only while open, the
// plugin's settings, and each style rendered and measured against Infinitary's own levels; a pane behind
// another fades it and stops the flight; tilt from made-up `deviceorientation` events, its switch, recenter
// and the plugin's settings; a phone.
// Screenshots go to .git/fly-shots/, the Sound panel's to .git/flysound-shots/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

// The repository's .git, from a worktree too (there `.git` is a file that names it).
const GIT = (() => {
  const g = path.join(__dirname, '..', '..', '.git');
  try { if (fs.statSync(g).isFile()) return path.resolve(path.dirname(g), /gitdir: (.*)/.exec(fs.readFileSync(g, 'utf8'))[1].trim(), '..', '..'); } catch {}
  return g;
})();
const SHOTS = path.join(GIT, 'fly-shots');
const SOUND_SHOTS = path.join(GIT, 'flysound-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 20000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end;) { try { last = await f(); if (last) return last; } catch (e) { last = e; } await sleep(80); }
  assert.fail(`never: ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
};
const PANE = '#view .pane.on.plugin';
const TARGET = 'plugin:fly/fly?seed=42';
let t, page, S0, outside = [];
const shot = async (name, p = page, dir = SHOTS) => { try { fs.mkdirSync(dir, { recursive: true }); await p.screenshot({ path: path.join(dir, name) }); } catch {} };
const soundShot = (name, p = page) => shot(name, p, SOUND_SHOTS);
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
// A slider moved, as a finger or a pointer moves it: its value, then the event the panel listens for.
const slide = (id, value, p = page) => inView(([i, v]) => { const r = document.getElementById(i); r.value = String(v); r.dispatchEvent(new Event('input', { bubbles: true })); }, [id, value], p);
const near = (a, b, eps = 0.012) => Math.abs(a - b) <= eps;
const kept = (p = page) => p.evaluate(() => (JSON.parse(localStorage.getItem('aimeros.plugin.fly') || '{}'))['fly-sound']);
// Wait for the view's reading to hold; when it never does, say what it last was.
const seeing = async (pred, what, p = page) => {
  let seen;
  try { return await until(async () => { seen = await debug(p); return pred(seen) && seen; }, what); }
  catch (e) { e.message += `\n  last: ${JSON.stringify(seen && { master: seen.master, buses: seen.buses, mix: seen.mix, sound: seen.sound, music: { status: seen.music.status, context: seen.music.context, level: seen.music.level, playerGain: seen.music.playerGain, gain: seen.music.gain, style: seen.music.playingStyle, contexts: seen.music.contexts }, audio: seen.playback })}`; throw e; }
};
// A click can be lost on a frame the browser has only just placed (after a space was left and come back to):
// the press is repeated until the panel is open. A lost click never arrives, so it cannot close it again.
const openSound = async (p = page) => {
  const isOpen = () => inView(() => document.getElementById('soundPanel').classList.contains('open') && !document.getElementById('soundPanel').inert, undefined, p);
  for (let i = 0; i < 4 && !(await isOpen()); i++) {
    await press('#soundBtn', p);
    for (const end = Date.now() + 3000; Date.now() < end && !(await isOpen());) await sleep(80);
  }
  assert.ok(await isOpen(), 'the Sound panel opened');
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
    credit: document.querySelector('#soundPanel .mcredit').textContent, birds: window.__fly.birds, biomes: window.__fly.library.biomes.length, plumages: window.__fly.plumages.length,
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
  assert.equal(st.music.sampleRate, 24000, 'at Infinitary\'s rate');
  const eng = await inView(() => ({ audio: window.__fly.audioState, mix: window.__fly.audioMix, focus: document.activeElement.id, hudInert: document.getElementById('hud').inert, sound: document.getElementById('soundBtn').textContent, seed: document.getElementById('shareLink').textContent, own: [document.getElementById('muteBtn').hidden, document.getElementById('volume').hidden], volume: window.__fly.volume, muted: window.__fly.muted }));
  assert.deepEqual(eng, { audio: 'running', mix: { out: 1, wind: 0.55, water: 0.55, wings: 0.55, chimes: 0 }, focus: 'c', hudInert: false, sound: 'music: infinitary', seed: 'seed 42', own: [true, true], volume: 0.5, muted: false }, 'the page\'s own sound runs too, under the music, its chimes at rest; its own mute and volume gave way to the panel');
  const d = await seeing((x) => x.music.bars >= 1, 'bars are being composed');
  assert.deepEqual([d.music.level, d.sound.music.intensity], [0, 'calm'], 'calm: Infinitary with nobody working');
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
  await openSound();
  const shown = await inView(() => [...document.querySelectorAll('#musicStyles .mgroup')].map((g) => [g.querySelector('.mgl').textContent, [...g.querySelectorAll('.mstyle')].map((b) => b.textContent)]));
  assert.deepEqual(shown, [
    ['Space', ['Star cruise', 'Deep drift', 'Infinitary']],
    ['Pirate', ['Quiet cove', 'Tavern embers', 'Moonlit deck']],
    ['Nautical', ['Harbor dawn', 'Fair winds']],
    ['Island', ['Wayfinder night', 'Island morning']],
  ]);
  assert.equal(await el('#musicStyles .mstyle[aria-checked="true"]').textContent(), 'Infinitary');
  await shot('04-music.png');
  // Another style: the old one fades out, the new one starts from its first bar in a context of its own.
  await press('.mstyle[data-style="island-morning"]');
  let d = await until(async () => { const x = await debug(); return x.music.playingStyle === 'island-morning' && x.music.context === 'running' && x.music.contexts.closed === 1 && x; }, 'Island morning plays, and the old context closed');
  assert.deepEqual([d.music.style, d.music.name, d.music.contexts.made], ['island-morning', 'Island morning', 2]);
  assert.equal(await el('#soundBtn').textContent(), 'music: island morning');
  assert.match(await el('#musicLine').textContent(), /marimba/);
  // Volume: it changes the level and never the switch.
  await slide('musicVolume', 70);
  await until(() => debug().then((x) => x.music.volume === 0.7 && near(x.music.playerGain, 0.9 * 0.7)), 'the volume, and the player\'s own gain at 0.9 of it');
  assert.equal(await el('[data-part="music"] .sval').textContent(), '70%');
  // Off: silence, its context closed, and the page's own sound back at full with its chimes.
  await press('#musicOn');
  d = await until(async () => { const x = await debug(); return x.music.status === 'off' && x.music.context === 'none' && x.music.contexts.closed === 2 && x; }, 'off');
  assert.deepEqual(await inView(() => window.__fly.audioMix), { out: 1, wind: 0.55, water: 0.55, wings: 0.55, chimes: 1 }, 'the page\'s sound stays where its sliders are, and its chimes ring again');
  assert.equal(await el('#soundBtn').textContent(), 'sound on');
  assert.equal(await el('#chimesLine').isVisible(), false);
  await slide('musicVolume', 50);
  await until(() => debug().then((x) => x.music.volume === 0.5 && x.music.status === 'off'), 'a volume change does not turn it on');
  // A pick while off turns it on.
  await press('.mstyle[data-style="fair-winds"]');
  d = await until(async () => { const x = await debug(); return x.music.status === 'playing' && x.music.playingStyle === 'fair-winds' && x.music.context === 'running' && x; }, 'a pick turned it on');
  assert.equal(await inView(() => window.__fly.audioMix.chimes), 0, 'and the chimes rest again');
  assert.equal(await el('#chimesLine').isVisible(), true, 'which the panel says');
  assert.equal(await inView(() => document.getElementById('musicOn').checked), true);
  // Kept by the app, for this plugin, in this browser.
  await until(() => kept().then((k) => JSON.stringify(k.music) === JSON.stringify({ on: true, style: 'fair-winds', volume: 0.5, intensity: 'calm' })), 'remembered');
  // Esc closes the control and gives the keyboard back to the flight.
  await page.keyboard.press('Escape');
  await until(() => inView(() => !document.getElementById('soundPanel').classList.contains('open') && document.activeElement.id === 'c'), 'closed');
  assert.deepEqual(t.errors, []);
});

test('the Sound panel: a master, and a slider with a mute for each of the page\'s own sounds, each on its own gain', async () => {
  await go();
  await openSound();
  const rows = await inView(() => [...document.querySelectorAll('#soundPanel .srow')].map((r) => [r.dataset.part, (r.querySelector('.sname, .mswitch span') || {}).textContent, r.querySelector('input[type=range]').value, r.querySelector('.sval').textContent, r.querySelector('.smute') ? r.querySelector('.smute').getAttribute('aria-pressed') : null]));
  assert.deepEqual(rows, [
    ['master', 'All sound', '100', '100%', 'false'],
    ['music', 'Music', '50', '50%', null],
    ['wind', 'Wind', '55', '55%', 'false'],
    ['water', 'Water', '55', '55%', 'false'],
    ['wings', 'Wings', '55', '55%', 'false'],
    ['chimes', 'Chimes', '100', '100%', 'true'],
  ], 'the chimes rest under the music until someone says otherwise');
  assert.deepEqual(await inView(() => [...document.querySelectorAll('#soundPanel input[type=range]')].map((r) => [r.min, r.max, r.step])), Array(6).fill(['0', '100', '1']), '0 to 100%');
  await soundShot('01-panel.png');
  // What the gains stand at before anything is touched: the engine's master at its own 0.5, each bus at its slider.
  let d = await seeing((x) => near(x.master, 0.5) && near(x.buses.wind, 0.55) && near(x.buses.water, 0.55) && near(x.buses.wings, 0.55) && near(x.buses.chimes, 0) && near(x.music.playerGain, 0.9 * 0.5), 'every gain is where its slider is');
  // Each slider moves its own gain node, and no other.
  for (const [part, to] of [['wind', 20], ['water', 90], ['wings', 0]]) {
    const before = (await debug()).buses;
    await slide(`${part}Volume`, to);
    d = await seeing((x) => near(x.buses[part], to / 100), `${part}'s gain went to ${to}%`);
    for (const other of ['wind', 'water', 'wings', 'chimes'].filter((o) => o !== part)) assert.ok(near(d.buses[other], before[other]), `${other} stayed (${d.buses[other]})`);
    assert.ok(near(d.master, 0.5) && near(d.music.playerGain, 0.45), 'and neither the master nor the music moved');
    assert.equal(await el(`[data-part="${part}"] .sval`).textContent(), `${to}%`);
    assert.equal(d.sound[part].volume, to / 100);
  }
  // A mute silences its gain and keeps the slider; again, and it is back.
  await press('#windMute');
  d = await seeing((x) => near(x.buses.wind, 0), 'the wind muted');
  assert.deepEqual([d.sound.wind, await el('#windMute').getAttribute('aria-pressed'), await el('#windVolume').inputValue()], [{ volume: 0.2, muted: true }, 'true', '20']);
  await press('#windMute');
  await until(() => debug().then((x) => near(x.buses.wind, 0.2) && x.sound.wind.muted === false), 'and back at 20%');
  // A slider that is moved lifts its own mute.
  await press('#waterMute');
  await until(() => debug().then((x) => near(x.buses.water, 0)), 'the water muted');
  await slide('waterVolume', 35);
  d = await seeing((x) => near(x.buses.water, 0.35), 'moving it is hearing it');
  assert.equal(d.sound.water.muted, false);
  // The chimes: unmuted by hand they ring with the music, at their slider.
  await press('#chimesMute');
  d = await seeing((x) => near(x.buses.chimes, 1), 'the chimes ring with the music');
  assert.deepEqual([d.sound.chimes.muted, d.music.status, await el('#chimesLine').isVisible()], [false, 'playing', false]);
  await slide('chimesVolume', 50);
  await until(() => debug().then((x) => near(x.buses.chimes, 0.5)), 'at half');
  // The music's slider is the player's own gain: 0.9 at full, as in Infinitary.
  await slide('musicVolume', 100);
  await until(() => debug().then((x) => near(x.music.playerGain, 0.9)), 'the music at full is the player\'s 0.9');
  await slide('musicVolume', 40);
  await until(() => debug().then((x) => near(x.music.playerGain, 0.36)), 'and at 40% its 0.36');
  // The master is over all of it: the engine's own master and the player's gain, and no bus.
  await slide('masterVolume', 50);
  d = await seeing((x) => near(x.master, 0.25) && near(x.music.playerGain, 0.18), 'the master halves the page\'s sound and the music');
  assert.ok(near(d.buses.wind, 0.2) && near(d.buses.water, 0.35) && near(d.buses.chimes, 0.5), 'each sound keeps its own level under it');
  assert.deepEqual([d.music.volume, d.music.gain, d.levels.all], [0.4, 0.5, 0.5], 'the music\'s own volume is still 40%');
  // The master's mute: silence, the music's clock stopped, every slider where it was.
  await press('#masterMute');
  d = await seeing((x) => near(x.master, 0, 0.004) && x.music.status === 'held' && x.music.context === 'suspended', 'all of it is silent');
  assert.deepEqual([d.sound.master, await el('#soundBtn').textContent(), d.music.on], [{ volume: 0.5, muted: true }, 'sound off', true], 'muted is not off');
  assert.equal(await inView(() => window.__fly.running && !window.__fly.paused), true, 'and the flight goes on');
  await soundShot('02-muted.png');
  await press('#masterMute');
  d = await seeing((x) => near(x.master, 0.25) && x.music.status === 'playing' && near(x.music.playerGain, 0.18), 'and back');
  assert.equal(await el('#soundBtn').textContent(), 'music: fair winds');
  // A master slid to nothing is silence too; slid back, it plays.
  await slide('masterVolume', 0);
  await until(() => debug().then((x) => near(x.master, 0, 0.004) && x.music.status === 'held'), 'a master at 0');
  await slide('masterVolume', 80);
  d = await seeing((x) => near(x.master, 0.4) && x.music.status === 'playing' && near(x.music.playerGain, 0.9 * 0.4 * 0.8), 'the master at 80%');
  assert.deepEqual(d.music.contexts, { made: 3, closed: 2 }, 'no slider made or closed an AudioContext');
  // All of it is kept as it was left.
  await until(() => kept().then((k) => JSON.stringify([k.master, k.wind, k.water, k.wings, k.chimes]) === JSON.stringify([{ volume: 0.8, muted: false }, { volume: 0.2, muted: false }, { volume: 0.35, muted: false }, { volume: 0, muted: false }, { volume: 0.5, muted: false }])), 'remembered');
  assert.deepEqual(t.errors, []);
});

test('intensity: Calm, Lively and Full are Infinitary\'s three levels; Follow the flight follows it', async () => {
  await openSound();
  assert.deepEqual(await inView(() => [...document.querySelectorAll('#musicIntensity .mstyle')].map((b) => [b.dataset.intensity, b.textContent, b.getAttribute('aria-checked')])), [['calm', 'Calm', 'true'], ['lively', 'Lively', 'false'], ['full', 'Full', 'false'], ['flight', 'Follow the flight', 'false']]);
  assert.match(await el('#intensityLine').textContent(), /no drums\. Infinitary with nobody working/);
  let d = await seeing((x) => x.music.status === 'playing' && x.music.level === 0, 'calm plays level 0');
  for (const [id, level, says] of [['lively', 1, /soft drum/], ['full', 2, /rhythm and the tune/], ['calm', 0, /no drums/]]) {
    await press(`.mstyle[data-intensity="${id}"]`);
    d = await seeing((x) => x.music.level === level && x.sound.music.intensity === id, `${id} plays level ${level}`);
    assert.equal(await el(`.mstyle[data-intensity="${id}"]`).getAttribute('aria-checked'), 'true');
    assert.match(await el('#intensityLine').textContent(), says);
    assert.deepEqual([d.music.playingStyle, d.music.contexts.made], ['fair-winds', 3], 'the same music goes on: the level changes at the next bar');
    // It stays there whatever the flight does.
    await page.keyboard.down('KeyD');
    await sleep(900);
    await page.keyboard.up('KeyD');
    assert.equal((await debug()).music.level, level, `${id} does not follow the flight`);
  }
  // Follow the flight: steering brings the band in (the whole of it by day under the clouds, the middle above
  // them or at night); left alone, it falls back.
  await press('.mstyle[data-intensity="flight"]');
  await until(() => debug().then((x) => x.sound.music.intensity === 'flight'), 'following the flight');
  await sleep(350); // the chips' colours ease over
  await soundShot('03-intensity.png');
  await page.keyboard.press('Escape'); // the panel is over the picture: closed, the keyboard is the flight's
  await until(() => inView(() => document.getElementById('soundPanel').inert && document.activeElement.id === 'c'), 'the panel closed');
  await go();
  await page.keyboard.down('KeyD');
  const quiet = await inView(() => window.__fly.state.y > window.__fly.deck + 40 || window.__fly.night);
  d = await seeing((x) => x.music.level === (quiet ? 1 : 2), `steering plays level ${quiet ? 1 : 2}`);
  await page.keyboard.up('KeyD');
  // Kept, and a choice in Settings → Plugins → Fly is taken by the view.
  await until(() => kept().then((k) => k.music.intensity === 'flight'), 'remembered');
  await patch({ musicIntensity: 'full' });
  d = await seeing((x) => x.sound.music.intensity === 'full' && x.music.level === 2, 'the setting was taken');
  await openSound();
  assert.equal(await el('.mstyle[data-intensity="full"]').getAttribute('aria-checked'), 'true');
  // The panel's own choice after that stays the panel's, and the same settings arriving again do not undo it.
  await press('.mstyle[data-intensity="lively"]');
  await until(() => debug().then((x) => x.music.level === 1), 'lively by the panel');
  await patch({ tiltInvert: false });
  await sleep(600);
  assert.equal((await debug()).sound.music.intensity, 'lively');
  // The switch and the style, from the settings too.
  await patch({ music: false });
  await until(() => debug().then((x) => x.music.status === 'off' && x.sound.music.on === false), 'music off by the setting');
  await patch({ music: true, musicStyle: 'deep-drift' });
  d = await seeing((x) => x.music.status === 'playing' && x.music.playingStyle === 'deep-drift' && x.music.context === 'running', 'on again, in Deep drift, by the settings');
  await press('.mstyle[data-style="fair-winds"]');
  await until(() => debug().then((x) => x.music.playingStyle === 'fair-winds' && x.music.context === 'running'), 'and back by the panel');
  await patch({ music: true, musicStyle: 'cold-sleep', musicIntensity: 'calm' });
  await until(() => debug().then((x) => x.music.playingStyle === 'cold-sleep' && x.sound.music.intensity === 'calm' && x.music.context === 'running'), 'the settings as they were');
  await press('.mstyle[data-style="fair-winds"]');
  await press('.mstyle[data-intensity="lively"]');
  await until(() => debug().then((x) => x.music.playingStyle === 'fair-winds' && x.music.level === 1 && x.music.context === 'running'), 'fair winds, lively');
  assert.deepEqual(t.errors, []);
});

test('the panel takes the keys only while it is open: closed, they are the flight\'s', async () => {
  await openSound();
  // Open: a slider that has the keyboard moves with the arrows, and the bird does not turn.
  await inView(() => document.getElementById('windVolume').focus());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  let d = await seeing((x) => x.sound.wind.volume === 0.22, 'two arrows are two points of wind');
  assert.deepEqual([d.keys, d.control.turn], [[], 0], 'and no steering');
  await page.keyboard.down('ArrowLeft');
  await sleep(300);
  d = await debug();
  assert.deepEqual([d.keys, d.control.turn, d.sound.wind.volume], [[], 0, 0.21], 'a held arrow is the slider\'s too: a point back');
  await page.keyboard.up('ArrowLeft');
  // Space on a button of the panel presses it, and does not pause the flight.
  await inView(() => document.getElementById('windMute').focus());
  await page.keyboard.press('Space');
  await until(() => debug().then((x) => x.sound.wind.muted === true), 'Space muted the wind');
  assert.equal(await inView(() => window.__fly.paused), false);
  await page.keyboard.press('Space');
  await until(() => debug().then((x) => x.sound.wind.muted === false), 'and unmuted it');
  // Esc: closed, inert, the canvas has the keyboard, and the same keys steer and pause.
  await page.keyboard.press('Escape');
  await until(() => inView(() => { const p = document.getElementById('soundPanel'); return !p.classList.contains('open') && p.inert && document.activeElement.id === 'c'; }), 'closed, and the flight has the keyboard');
  const wind = (await debug()).sound.wind.volume;
  await page.keyboard.down('ArrowRight');
  d = await seeing((x) => x.keys.includes('ArrowRight') && x.control.turn > 0.9, '→ steers');
  await page.keyboard.up('ArrowRight');
  assert.equal(d.sound.wind.volume, wind, 'and moves no slider');
  await page.keyboard.press('Space');
  await until(() => inView(() => window.__fly.paused), 'Space pauses');
  await page.keyboard.press('Space');
  await until(() => inView(() => !window.__fly.paused), 'and resumes');
  // Closed by its own button, or by a press on the picture: the same.
  await openSound();
  await press('#soundBtn');
  await until(() => inView(() => document.getElementById('soundPanel').inert && document.activeElement.id === 'c'), 'closed by the button');
  await openSound();
  await press('#c', page, { position: { x: 540, y: 300 } }); // beside the panel
  await until(() => inView(() => document.getElementById('soundPanel').inert && document.activeElement.id === 'c'), 'closed by a press outside');
  await page.keyboard.down('KeyA');
  await until(() => debug().then((x) => x.control.turn < -0.9), 'A steers');
  await page.keyboard.up('KeyA');
  assert.deepEqual(t.errors, []);
});

test('each style, rendered as Infinitary measures it, plays at the level Infinitary plays it', async () => {
  // Infinitary's own numbers (balance.ts, SHIPPED_LOUDNESS.mix): the median loudness of its ten styles' whole
  // mix at each crew level, each rendered for 30 s at 24 kHz from one seed. The same render here, of the
  // ported player and styles, must land on them: that is the music at Infinitary's levels.
  await hold(); // the renders want the processor the picture is using
  const got = await inView(async () => {
    const at = (rel) => new URL(rel, location.href).href;
    const { measure, SHIPPED_LOUDNESS } = await import(at('./music/balance.js'));
    const { STYLES } = await import(at('./music/styles/catalog.js'));
    const out = {};
    for (const [id, style] of Object.entries(STYLES)) {
      out[id] = [];
      for (const level of [0, 1, 2]) out[id].push(await measure(style, level));
    }
    return { out, shipped: SHIPPED_LOUDNESS.mix };
  });
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const table = Object.entries(got.out).map(([id, m]) => `${id.padEnd(16)} ${m.map((x) => x.lufs.toFixed(1).padStart(6)).join(' ')}   peak ${Math.max(...m.map((x) => x.peak)).toFixed(1)} dB`).join('\n');
  const medians = [0, 1, 2].map((l) => median(Object.values(got.out).map((m) => m[l].lufs)));
  fs.mkdirSync(SOUND_SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SOUND_SHOTS, 'loudness.txt'), `LUFS of each style's whole mix at crew level 0, 1, 2 (30 s at 24 kHz, seed 7), rendered in the plugin's view\n\n${table}\n\nmedian           ${medians.map((x) => x.toFixed(1).padStart(6)).join(' ')}\nInfinitary       ${got.shipped.map((x) => x.toFixed(1).padStart(6)).join(' ')}   (balance.ts, SHIPPED_LOUDNESS.mix)\n`);
  assert.equal(Object.keys(got.out).length, 10);
  for (const l of [0, 1, 2]) assert.ok(Math.abs(medians[l] - got.shipped[l]) <= 0.5, `level ${l}: the ten styles' median is ${medians[l].toFixed(2)} LUFS, Infinitary's is ${got.shipped[l]}\n${table}`);
  for (const [id, m] of Object.entries(got.out)) {
    for (const l of [0, 1, 2]) assert.ok(Math.abs(m[l].lufs - got.shipped[l]) <= 3, `${id} at level ${l}: ${m[l].lufs.toFixed(1)} LUFS, within 3 of ${got.shipped[l]}\n${table}`);
    assert.ok(m.every((x) => x.peak < 0), `${id} never clips\n${table}`);
    assert.ok(m[2].lufs >= m[0].lufs - 0.5, `${id}: a busier level is not quieter\n${table}`);
  }
  await go();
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
  d = await seeing((x) => x.tilt.state === 'active', 'a reading arrived');
  assert.deepEqual([d.tilt.on, d.tilt.want.turn, d.tilt.want.climb], [true, 0, 0]);
  assert.equal(await el('#tiltBtn').textContent(), 'tilt on');
  assert.equal(await el('#tiltCenter').isVisible(), true);
  // A degree or two is a hand, not a wish.
  await lean(54, 6);
  await sleep(300);
  assert.deepEqual((await debug()).control, { turn: 0, climb: 0 }, 'inside the dead zone');
  // Right edge down: a right turn, eased in.
  await lean(52, 44);
  d = await seeing((x) => x.control.turn > 0.85, 'leaning right turns right');
  assert.ok(Math.abs(d.control.climb) < 0.2, `and hardly climbs (${d.control.climb})`);
  const h0 = (await fly(0.05)).heading;
  assert.ok(turned(h0, (await fly(2)).heading) < -0.8, 'the bird turned right');
  await lean(52, -36);
  await until(() => debug().then((x) => x.control.turn < -0.85), 'leaning left turns left');
  // The top away from you climbs; back toward you dives.
  await lean(22, 4);
  d = await seeing((x) => x.control.climb > 0.9 && Math.abs(x.control.turn) < 0.05, 'leaning forward climbs');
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
  d = await seeing((x) => !x.tilt.on && x.control.climb === 0, 'tilt off: the lean steers nothing');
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
  assert.deepEqual([d.music.on, d.music.style, d.music.volume, d.music.status], [true, 'fair-winds', 0.4, 'waiting']);
  assert.equal(await el('#soundBtn').textContent(), 'music: fair winds');
  // The Sound panel as it was left: every slider, every mute, the intensity.
  assert.deepEqual([d.sound.master, d.sound.music, d.sound.wind, d.sound.water, d.sound.wings, d.sound.chimes], [{ volume: 0.8, muted: false }, { on: true, style: 'fair-winds', volume: 0.4, intensity: 'lively' }, { volume: 0.21, muted: false }, { volume: 0.35, muted: false }, { volume: 0, muted: false }, { volume: 0.5, muted: false }]);
  assert.deepEqual(await inView(() => ['master', 'music', 'wind', 'water', 'wings', 'chimes'].map((p) => document.getElementById(`${p}Volume`).value)), ['80', '40', '21', '35', '0', '50']);
  assert.equal(await el('.mstyle[data-intensity="lively"]').getAttribute('aria-checked'), 'true');
  // And it plays that way from the first note: Begin, and each gain goes to its slider.
  await begin();
  const back = await seeing((x) => x.music.status === 'playing' && near(x.master, 0.4) && near(x.buses.wind, 0.21, 0.006) && near(x.buses.water, 0.35) && near(x.buses.wings, 0) && near(x.buses.chimes, 0.5) && near(x.music.playerGain, 0.9 * 0.4 * 0.8) && x.music.level === 1, 'the gains are where they were left');
  assert.deepEqual(back.mix, { out: 0.8, wind: 0.21, water: 0.35, wings: 0, chimes: 0.5 });
  await hold();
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
  // The Sound panel fits a phone, and a finger: it stands over the line, scrolls inside itself, and every
  // slider, mute and choice is a target a thumb can take.
  await openSound(p);
  const panel = await inView(() => {
    const el = document.getElementById('soundPanel'), r = el.getBoundingClientRect(), hud = document.getElementById('hud').getBoundingClientRect();
    const h = (sel) => [...el.querySelectorAll(sel)].map((b) => Math.round(b.getBoundingClientRect().height));
    const range = el.querySelector('#windVolume');
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, hudTop: hud.top, w: innerWidth, scrolls: el.scrollHeight > el.clientHeight, overflowX: el.scrollWidth > el.clientWidth,
      chips: h('.mstyle'), ranges: h('input[type=range]'), widths: [...el.querySelectorAll('input[type=range]')].map((b) => Math.round(b.getBoundingClientRect().width)), mutes: h('.smute'), rows: h('.srow'),
      thumb: getComputedStyle(range).getPropertyValue('--thumb').trim(), touch: getComputedStyle(range).touchAction, coarse: matchMedia('(pointer: coarse)').matches };
  }, undefined, p);
  assert.ok(panel.left >= 0 && panel.right <= panel.w && panel.top >= 0 && panel.bottom <= panel.hudTop && !panel.overflowX, `the panel is on screen, over the line: ${JSON.stringify(panel)}`);
  assert.ok(panel.chips.length === 14 && panel.chips.every((h) => h >= 36), 'ten styles and four intensities, each a finger high');
  assert.ok(panel.ranges.length === 6 && panel.ranges.every((h) => h >= 44) && panel.widths.every((w) => w >= 120), `six sliders, 44px high and long enough to set: ${JSON.stringify(panel)}`);
  assert.ok(panel.mutes.length === 5 && panel.mutes.every((h) => h >= 40) && panel.rows.every((h) => h >= 44));
  if (panel.coarse) assert.equal(panel.thumb, '28px', 'a bigger thumb under a finger');
  assert.equal(panel.touch, 'pan-y', 'a drag along a slider is the slider\'s; across it, the panel scrolls');
  await sleep(600);
  await soundShot('04-phone-panel.png', p);
  // A finger on a slider: a touch that lands on the track sets it, and a drag along it follows.
  const frameBox = await p.locator(`${PANE} iframe`).boundingBox();
  const track = await inView(() => { const r = document.getElementById('masterVolume').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; }, undefined, p);
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(frameBox.x + track.x + x), y: Math.round(frameBox.y + track.y) }] });
  await touch('touchStart', track.w * 0.9);
  for (const f of [0.8, 0.7, 0.6, 0.5, 0.4, 0.3]) { await touch('touchMove', track.w * f); await sleep(30); }
  await touch('touchEnd');
  const dragged = await until(() => debug(p).then((x) => x.sound.master.volume < 0.45 && x.sound.master.volume > 0.15 && x), 'a finger dragged the master down');
  assert.equal(await el('[data-part="master"] .sval', p).textContent(), `${Math.round(dragged.sound.master.volume * 100)}%`);
  assert.equal(dragged.panel, true, 'and the panel stayed open under the finger');
  // The rest of the panel is a scroll away.
  await inView(() => document.getElementById('chimesVolume').scrollIntoView({ block: 'center' }), undefined, p);
  await slide('wingsVolume', 10, p);
  await until(() => debug(p).then((x) => x.sound.wings.volume === 0.1 && x.mix.wings === 0.1), 'the wings on the phone');
  await sleep(300);
  await soundShot('05-phone-panel-foot.png', p);
  assert.deepEqual(t.errors, []);
  await p.close();
});
