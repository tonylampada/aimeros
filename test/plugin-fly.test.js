// The Fly plugin (plugins/fly): its manifest and the permission a view asks for (docs/plugins.md, "Device
// permissions"), the tilt of a phone as steering, Infinitary's music as plain modules (every style composes,
// with the layers' levels Infinitary gave it; its loudness meter reads as the standard does), the Sound panel's
// numbers (what is kept, what each part plays at, the intensities), and what the folder must carry: the three
// licences, and nothing fetched from outside.
// The page itself, in a browser, is test/e2e/plugin-fly.e2e.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const plugins = require('../lib/plugins');

const DIR = path.join(__dirname, '..', 'plugins', 'fly');
const VIEWS = path.join(DIR, 'views');
const load = (rel) => import(path.join(VIEWS, rel)); // the view's modules are ES modules (views/package.json)
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- the manifest, and a view's permissions ----------
test('the manifest holds: one view in the launcher that asks for motion, a verb, six settings', () => {
  const { manifest: m, errors } = plugins.validate(JSON.parse(fs.readFileSync(path.join(DIR, 'plugin.json'), 'utf8')), DIR);
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(m.views.fly, { title: 'Fly', entry: 'fly.html', icon: 'bird', description: 'Fly With Me: a bird over an endless world, with music', file: false, launcher: true, permissions: ['motion'] });
  assert.deepStrictEqual(Object.keys(m.settings), ['tilt', 'tiltInvert', 'music', 'musicStyle', 'musicIntensity', 'renderer']);
  assert.strictEqual(m.settings.tilt.default, true);
  assert.deepStrictEqual([m.settings.music.default, m.settings.musicStyle.default, m.settings.musicIntensity.default], [true, 'cold-sleep', 'calm'], 'the music as Infinitary starts it, with nobody working');
  assert.strictEqual(m.cli.verbs.open.view, 'fly');
  assert.strictEqual(m.cli.verbs.open.usage, 'aimeros fly open [seed]');
  assert.match(m.description, /Based on Fly With Me and Infinitary's ambient music by Kun Chen \(MIT\)/);
  assert.strictEqual(m.backend, null, 'no backend: nothing of it runs in the server');
});

test('views.<name>.permissions: asked by name, only the known ones, and absent unless asked', () => {
  const base = { id: 'p', contributes: { views: { v: { entry: 'v.html' } } } };
  const withP = (permissions) => plugins.validate({ id: 'p', contributes: { views: { v: { entry: 'v.html', permissions } } } });
  assert.ok(!('permissions' in plugins.validate(base).manifest.views.v), 'a view that asks for nothing carries nothing');
  assert.ok(!('permissions' in withP([]).manifest.views.v));
  assert.deepStrictEqual(withP(['motion']).manifest.views.v.permissions, ['motion']);
  assert.deepStrictEqual(withP(['motion', 'motion']).manifest.views.v.permissions, ['motion']);
  for (const wrong of [['bluetooth'], ['motion', 'microphone'], 'motion', { motion: true }, [7]]) {
    const r = withP(wrong);
    assert.match(r.errors.join(' | '), /views\.v\.permissions: a list of "motion"/, JSON.stringify(wrong));
    assert.ok(!r.manifest.views.v, 'a view that asks for what there is not is not a view');
  }
  assert.match(withP(['bluetooth']).errors.join(), /not "bluetooth"/);
  // The camera is a name of its own: asked like the rest, and never given to the frame itself (the page hands on pictures).
  assert.deepStrictEqual(withP(['camera']).manifest.views.v.permissions, ['camera']);
  // So is the clipboard: the page reads it for a view's paste button.
  assert.deepStrictEqual(withP(['clipboard']).manifest.views.v.permissions, ['clipboard']);
  assert.match(withP(['microphone']).errors.join(), /a list of "motion", "geolocation", "wake-lock", "speech", "camera", "clipboard", not "microphone"/);
});

// ---------- tilt ----------
test('tilt: gravity in the screen\'s axes, whichever way the screen is turned', async () => {
  const { gravity, lean } = await load('tilt.js');
  const is = (g, x, y, z) => near(g.x, x, 1e-9) && near(g.y, y, 1e-9) && near(g.z, z, 1e-9);
  const S = Math.SQRT1_2;
  assert.ok(is(gravity(0, 0), 0, 0, -1), 'flat on a table: down is through the back');
  assert.ok(is(gravity(90, 0), 0, -1, 0), 'upright: down is the bottom edge');
  assert.ok(is(gravity(0, 90), 1, 0, 0), 'on its right edge: down is the right edge');
  assert.ok(is(gravity(45, 0), 0, -S, -S), 'held at 45°');
  // Landscape, the top of the phone to the left (angle 90): the same hold reads gamma -45, and is the same gravity.
  assert.ok(is(gravity(0, -45, 90), 0, -S, -S));
  // The other landscape (270), and upside down (180).
  assert.ok(is(gravity(0, 45, 270), 0, -S, -S));
  assert.ok(is(gravity(-45, 0, 180), 0, -S, -S));
  // A lean is read in the neutral hold's own frame, so it is the same lean in every one of them.
  const deg = (l) => ({ roll: (l.roll * 180) / Math.PI, forward: (l.forward * 180) / Math.PI });
  for (const [name, hold, right, away] of [
    ['portrait', gravity(45, 0), gravity(45, 20), gravity(25, 0)],
    ['landscape', gravity(0, -45, 90), gravity(20, -45, 90), gravity(0, -25, 90)],
    ['the other landscape', gravity(0, 45, 270), gravity(-20, 45, 270), gravity(0, 25, 270)],
    ['upside down', gravity(-45, 0, 180), gravity(-45, -20, 180), gravity(-25, 0, 180)],
  ]) {
    assert.ok(near(deg(lean(hold, hold)).roll, 0, 1e-9) && near(deg(lean(hold, hold)).forward, 0, 1e-9), name);
    assert.ok(deg(lean(hold, right)).roll > 10, `${name}: the right edge down is a roll to the right`);
    assert.ok(near(deg(lean(hold, away)).forward, 20, 1e-6) && near(deg(lean(hold, away)).roll, 0, 1e-6), `${name}: the top away is forward, and only that`);
  }
  // A bank the way a plane banks, about the level line ahead: all roll, no pitch, at any hold.
  const g0 = gravity(60, 0), ahead = { x: 0, y: Math.cos(Math.PI / 3), z: -Math.sin(Math.PI / 3) };
  const a = 25 * Math.PI / 180, side = { x: ahead.y * g0.z - ahead.z * g0.y, y: ahead.z * g0.x - ahead.x * g0.z, z: ahead.x * g0.y - ahead.y * g0.x };
  const banked = { x: g0.x * Math.cos(a) + side.x * Math.sin(a), y: g0.y * Math.cos(a) + side.y * Math.sin(a), z: g0.z * Math.cos(a) + side.z * Math.sin(a) };
  assert.ok(near(Math.abs(deg(lean(g0, banked)).roll), 25, 1e-6) && near(deg(lean(g0, banked)).forward, 0, 1e-6));
  // A phone held on its side still has a frame.
  assert.ok(Number.isFinite(lean(gravity(0, 89), gravity(10, 80)).roll));
});

test('tilt: a neutral hold, a dead zone, full deflection, smoothing, recentre, invert', async () => {
  const { createTilt, curve, TILT } = await load('tilt.js');
  const rad = Math.PI / 180;
  assert.ok(TILT.deadClimb > TILT.dead && TILT.full > TILT.fullClimb && TILT.fullClimb > TILT.deadClimb);
  assert.strictEqual(curve(3 * rad, TILT.dead, TILT.full), 0, 'inside the dead zone');
  assert.strictEqual(curve(-3 * rad, TILT.dead, TILT.full), 0);
  assert.ok(near(curve(15 * rad, TILT.dead, TILT.full), 0.5), 'half way between the dead zone and full');
  assert.strictEqual(curve(60 * rad, TILT.dead, TILT.full), 1);
  assert.strictEqual(curve(-60 * rad, TILT.dead, TILT.full), -1);

  const t = createTilt();
  assert.strictEqual(t.feed(null, null, 0), false, 'a desktop\'s empty event is no reading');
  assert.strictEqual(t.neutral, null);
  assert.strictEqual(t.feed(50, 3, 0), true);
  assert.deepStrictEqual(t.want, { turn: 0, climb: 0 }, 'the first reading is the neutral one, however the phone is held');
  t.feed(50, 3 + 40, 0);
  assert.ok(t.want.turn > 0.9 && Math.abs(t.want.climb) < 0.15, 'a turn of the wrist to the right turns right, and barely climbs or dives');
  t.feed(50, 3 - 40, 0);
  assert.ok(t.want.turn < -0.9, 'leaning left turns left');
  t.feed(50 - 30, 3, 0);
  assert.ok(t.want.climb > 0.9 && t.want.turn === 0, 'the top leaning away climbs');
  t.feed(50 + 30, 3, 0);
  assert.ok(t.want.climb < -0.9, 'the top leaning back dives');
  // The output follows the hand, it does not jump.
  assert.deepStrictEqual({ ...t.out }, { turn: 0, climb: 0 });
  const first = { ...t.step(0.016) };
  assert.ok(first.climb < 0 && first.climb > -0.2, 'one frame is a small step');
  for (let i = 0; i < 120; i++) t.step(0.016);
  assert.ok(t.out.climb < -0.9, 'two seconds on, it is there');
  // Recentre: the hold of this moment is level.
  t.recenter();
  assert.deepStrictEqual(t.want, { turn: 0, climb: 0 });
  t.feed(50 + 30, 3, 0);
  assert.deepStrictEqual(t.want, { turn: 0, climb: 0 });
  // The screen rotated: what was neutral no longer is, so the next reading is.
  t.feed(10, -40, 90);
  assert.deepStrictEqual(t.want, { turn: 0, climb: 0 });
  // Inverted: leaning away dives.
  const inv = createTilt({ invert: true });
  inv.feed(50, 0, 0);
  inv.feed(20, 0, 0);
  assert.ok(inv.want.climb < -0.9);
  inv.setInvert(false);
  inv.feed(20, 0, 0);
  assert.ok(inv.want.climb > 0.9);
  // Let go: back to nothing, and a new neutral next time.
  inv.release();
  assert.deepStrictEqual(inv.want, { turn: 0, climb: 0 });
  assert.strictEqual(inv.neutral, null);
});

// ---------- the music ----------
test('music: the ten styles of Infinitary, under its names and groups', async () => {
  const { STYLES } = await load('music/styles/catalog.js');
  const { STYLE_GROUPS, STYLE_WORDS, DEFAULT_STYLE, styleIn } = await load('music/ambient.js');
  const ids = Object.keys(STYLES).sort();
  assert.deepStrictEqual(ids, ['cold-sleep', 'deep-drift', 'fair-winds', 'harbor-dawn', 'island-morning', 'moonlit-deck', 'quiet-cove', 'star-cruise', 'tavern-embers', 'wayfinder-night']);
  assert.deepStrictEqual(STYLE_GROUPS, [
    ['Space', ['star-cruise', 'deep-drift', 'cold-sleep']],
    ['Pirate', ['quiet-cove', 'tavern-embers', 'moonlit-deck']],
    ['Nautical', ['harbor-dawn', 'fair-winds']],
    ['Island', ['wayfinder-night', 'island-morning']],
  ]);
  assert.deepStrictEqual(STYLE_GROUPS.flatMap(([, list]) => list).sort(), ids, 'every style is in the picker, once');
  assert.deepStrictEqual(Object.keys(STYLE_WORDS).sort(), ids);
  assert.strictEqual(STYLE_WORDS['cold-sleep'].name, 'Infinitary');
  assert.strictEqual(DEFAULT_STYLE, 'cold-sleep');
  assert.strictEqual(styleIn('no-such-style'), 'cold-sleep');
  assert.strictEqual(styleIn('toString'), 'cold-sleep', 'a name of Object\'s is not a style');
  assert.strictEqual(styleIn('fair-winds'), 'fair-winds');
});

test('music: every style composes at every level, the same bars from the same seed, with voices it has', async () => {
  const { STYLES } = await load('music/styles/catalog.js');
  const { Composer, LAYERS } = await load('music/composer.js');
  for (const [id, style] of Object.entries(STYLES)) {
    const run = (seed) => {
      const c = new Composer(style, seed), bars = [];
      for (let i = 0; i < 48; i++) bars.push(c.bar(i < 16 ? 0 : i < 32 ? 1 : 2));
      return bars;
    };
    const bars = run(20260412);
    assert.deepStrictEqual(run(20260412), bars, `${id}: one seed, one music`);
    assert.notDeepStrictEqual(run(7).map((b) => b.notes), bars.map((b) => b.notes), `${id}: another seed, another music`);
    let notes = 0;
    for (const bar of bars) {
      assert.ok(bar.pad.length > 0 && bar.pad.every(Number.isFinite), `${id}: a pad chord in every bar`);
      for (const layer of LAYERS) assert.ok(Number.isFinite(bar.layers[layer] ?? 0), `${id}: ${layer}'s loudness`);
      for (const n of bar.notes) {
        notes += 1;
        assert.ok(style.voices[n.voice], `${id}: the voice "${n.voice}" exists`);
        assert.ok(Number.isFinite(n.midi) && n.midi >= 0 && n.midi < 128, `${id}: a note you can play (${n.midi})`); // a drum's is 0
        assert.ok(Number.isFinite(n.beat) && n.beat >= 0 && n.beat < style.beats + 1e-9, `${id}: inside its bar (${n.beat})`);
        assert.ok(Number.isFinite(n.length) && n.length > 0 && Number.isFinite(n.velocity), `${id}: a length and a strike`);
      }
    }
    assert.ok(notes > 100, `${id}: ${notes} notes in 48 bars`);
    // A busier level is never quieter over all.
    const loud = (level) => { const b = new Composer(style, 1).bar(level); return LAYERS.reduce((sum, l) => sum + (b.layers[l] ?? 0), 0); };
    assert.ok(loud(2) >= loud(0), `${id}: level 2 plays at least what level 0 does`);
  }
});

test('music: each style carries the layers\' levels Infinitary set, in dB, and the player is given them', async () => {
  // Infinitary balances a style a person describes by measuring it (balance.ts). Its own ten styles never pass
  // through that: "every style was rendered one layer at a time and each layer's level set in dB", and those
  // levels are data in each style. These are the upstream's numbers @ a42462f2, read from its TypeScript.
  const { STYLES } = await load('music/styles/catalog.js');
  const GAINS = {
    'deep-drift': { pad: 0, bass: 1, lead: 2, star: 1, arp: 7.5 },
    'star-cruise': { pad: 5.5, bass: -2, kick: 0.5, tick: 2.5, lead: 2, star: 3, arp: 10.5 },
    'cold-sleep': { pad: -4.5, keys: 5, arp: 2, lead: 7, bass: -2.5, kick: -3.5, star: 6 },
    'quiet-cove': { pad: 9.5, keys: 5, bass: 1, kick: 3, rim: 8, lead: 2, star: 4.5 },
    'tavern-embers': { pad: 11.5, keys: 7.5, bass: -0.5, kick: 3.5, rim: 10, lead: 10, star: 1.5 },
    'moonlit-deck': { pad: 9.5, keys: 0.5, bass: 3.5, kick: 2, lead: 0.5, star: 2 },
    'harbor-dawn': { pad: 3, keys: -1.5, bass: -1, kick: 5, lead: 3, star: 0.5 },
    'fair-winds': { pad: 11.5, keys: 3, bass: 1.5, kick: 4.5, rim: 9, lead: 2.5, arp: 6.5 },
    'wayfinder-night': { pad: 4.5, keys: 8, bass: 1, kick: 1.5, lead: -0.5, star: 0 },
    'island-morning': { pad: 7.5, keys: 8, bass: 0.5, kick: 1.5, rim: 7.5, tick: 3.5, lead: 2, star: 4, arp: 0.5 },
  };
  assert.deepStrictEqual(Object.keys(STYLES).sort(), Object.keys(GAINS).sort());
  for (const [id, gains] of Object.entries(GAINS)) assert.deepStrictEqual(STYLES[id].gains, gains, id);
  assert.match(fs.readFileSync(path.join(VIEWS, 'music/player.js'), 'utf8'), /10 \*\* \(\(style\.gains\[name\] \?\? 0\) \/ 20\)/, 'the player turns each into its bus\'s gain');
  // What Infinitary measured its ten styles at: the page's render is held against these in the e2e.
  const { SHIPPED_LOUDNESS } = await load('music/balance.js');
  assert.deepStrictEqual(SHIPPED_LOUDNESS.mix, [-18.1, -16.8, -16.0]);
  assert.deepStrictEqual(Object.keys(SHIPPED_LOUDNESS.layers), ['pad', 'keys', 'bass', 'kick', 'rim', 'tick', 'lead', 'star', 'arp']);
});

test('music: the loudness meter reads as the broadcast standard does (Infinitary\'s own checks)', async () => {
  const { loudness } = await load('music/loudness.js');
  const sine = (rate, seconds, amplitude) => {
    const out = new Float32Array(Math.round(rate * seconds));
    for (let i = 0; i < out.length; i += 1) out[i] = amplitude * Math.sin((2 * Math.PI * 997 * i) / rate);
    return out;
  };
  // ITU-R BS.1770-4's calibration: a 997 Hz sine at full scale in one channel reads -3.01 LUFS.
  for (const rate of [48000, 24000]) {
    const tone = sine(rate, 5, 1);
    const read = loudness([tone, new Float32Array(tone.length)], rate);
    assert.ok(near(read.lufs, -3.01, 0.05), `${rate} Hz: ${read.lufs}`);
    assert.ok(near(read.peak, 0, 0.005), `${rate} Hz: peak ${read.peak}`);
  }
  const rate = 24000;
  const loud = loudness([sine(rate, 5, 1)], rate).lufs;
  assert.ok(near(loudness([sine(rate, 5, 0.1)], rate).lufs, loud - 20, 0.05), 'a tenth as loud is 20 dB quieter');
  assert.strictEqual(loudness([new Float32Array(rate * 5)], rate).lufs, -Infinity, 'silence has no loudness');
  // Half silence would read 3 dB quieter if the gates kept it.
  const tone = sine(rate, 20, 0.5);
  const gapped = new Float32Array(tone.length * 2);
  gapped.set(tone);
  assert.ok(Math.abs(loudness([gapped], rate).lufs - loudness([tone], rate).lufs) < 0.2, 'the gates leave the quiet stretch out');
  // From `skip` seconds in: a loud start is not counted.
  const late = new Float32Array(rate * 10);
  late.set(sine(rate, 2, 1));
  late.set(sine(rate, 8, 0.1), rate * 2);
  assert.ok(near(loudness([late], rate, 2).lufs, loud - 20, 0.1));
});

// ---------- the Sound panel's numbers ----------
test('sound: a fresh start is Infinitary with nobody working, the page\'s own sound under it, the chimes at rest', async () => {
  const { defaults, soundFrom, levels, chimesRest, INTENSITIES, DEFAULT_INTENSITY, BUSES, SOUND_KEY } = await load('sound.js');
  assert.strictEqual(SOUND_KEY, 'fly-sound');
  const s = soundFrom(null);
  assert.deepStrictEqual(s, defaults());
  assert.deepStrictEqual(s.master, { volume: 1, muted: false });
  assert.deepStrictEqual(s.music, { on: true, style: 'cold-sleep', volume: 0.4, intensity: 'calm' }, 'on, in Infinitary, at 40%, calm');
  assert.deepStrictEqual([s.wind, s.water, s.wings], Array(3).fill({ volume: 0.55, muted: false }));
  assert.deepStrictEqual(s.chimes, { volume: 1, muted: null }, 'nobody chose yet');
  assert.deepStrictEqual(levels(s), { all: 1, music: 0.4, wind: 0.55, water: 0.55, wings: 0.55, chimes: 0 });
  assert.strictEqual(chimesRest(s), true, 'they rest while the music plays');
  assert.deepStrictEqual(INTENSITIES.map((i) => [i.id, i.name, i.level]), [['calm', 'Calm', 0], ['lively', 'Lively', 1], ['full', 'Full', 2], ['flight', 'Follow the flight', null]]);
  assert.strictEqual(DEFAULT_INTENSITY, 'calm');
  assert.deepStrictEqual(BUSES.map((b) => b.id), ['wind', 'water', 'wings', 'chimes'], 'the engine\'s four gains');
});

test('sound: what plays, from the master down; a mute, the chimes\' rest, the music off', async () => {
  const { soundFrom, levels, chimesRest } = await load('sound.js');
  const s = soundFrom(null);
  s.master.volume = 0.5;
  s.music.volume = 0.8;
  s.wind.volume = 1;
  s.water.muted = true;
  let l = levels(s);
  assert.ok(near(l.music, 0.4), 'the master multiplies the music');
  assert.deepStrictEqual([l.all, l.wind, l.water, l.wings, l.chimes], [0.5, 1, 0, 0.55, 0], 'and is the engine\'s `out`, over each sound\'s own level');
  // The chimes: at rest under the music until someone says otherwise; ringing without it.
  s.music.on = false;
  l = levels(s);
  assert.deepStrictEqual([l.music, l.chimes, chimesRest(s)], [0, 1, false], 'no music: nothing for the player, and the chimes ring');
  s.music.on = true;
  s.chimes.muted = false;
  s.chimes.volume = 0.3;
  assert.deepStrictEqual([levels(s).chimes, chimesRest(s)], [0.3, false], 'unmuted by hand: both play');
  s.music.on = false;
  s.chimes.muted = true;
  assert.strictEqual(levels(s).chimes, 0, 'muted by hand: silent with or without music');
  // The master's mute silences all of it and keeps every level where it was.
  s.music.on = true;
  s.master.muted = true;
  l = levels(s);
  assert.deepStrictEqual([l.all, l.music, l.wind], [0, 0, 1]);
  assert.strictEqual(s.master.volume, 0.5);
});

test('sound: what was kept comes back, whatever shape it is in; the earlier records are carried over once', async () => {
  const { soundFrom, defaults, levels } = await load('sound.js');
  const kept = { master: { volume: 0.7, muted: true }, music: { on: false, style: 'fair-winds', volume: 0.25, intensity: 'full' }, wind: { volume: 0, muted: false }, water: { volume: 1, muted: true }, wings: { volume: 0.33, muted: false }, chimes: { volume: 0.5, muted: false }, seen: { music: true, musicStyle: 'cold-sleep', musicIntensity: 'calm' } };
  assert.deepStrictEqual(soundFrom(JSON.parse(JSON.stringify(kept))), kept, 'a round trip');
  // Out of range, of the wrong kind, missing: each falls to its default alone.
  const odd = soundFrom({ master: { volume: 7, muted: 'yes' }, music: { style: 'toString', volume: 'loud', intensity: 'wild' }, wind: 3, water: { volume: -1 }, chimes: { muted: 0 }, seen: ['x'], more: 1 });
  assert.deepStrictEqual(odd.master, { volume: 1, muted: false });
  assert.deepStrictEqual(odd.music, { on: true, style: 'cold-sleep', volume: 0.4, intensity: 'calm' });
  assert.deepStrictEqual([odd.wind, odd.water, odd.wings, odd.chimes], [{ volume: 0.55, muted: false }, { volume: 0, muted: false }, { volume: 0.55, muted: false }, { volume: 1, muted: null }]);
  assert.deepStrictEqual(odd.seen, {});
  assert.ok(!('more' in odd));
  for (const junk of [undefined, null, 'x', 4, [], true]) assert.deepStrictEqual(soundFrom(junk), defaults(), JSON.stringify(junk));
  // Before the panel: `fly-music`, and the engine's own volume and mute (the page's sound, at 0.5 by default).
  const old = soundFrom(null, { music: { on: false, style: 'island-morning', volume: 0.7 }, engine: { volume: 0.25, muted: true, bird: 'owl' } });
  assert.deepStrictEqual(old.music, { on: false, style: 'island-morning', volume: 0.7, intensity: 'calm' }, 'the music as it was left, and calm');
  assert.strictEqual(old.master.muted, true, 'the page\'s mute is the master\'s now');
  assert.ok(near(old.wind.volume, 0.275) && near(old.water.volume, 0.275) && near(old.wings.volume, 0.275), 'half the page\'s volume is half the wind');
  assert.strictEqual(soundFrom(null, { engine: { volume: 1 } }).wind.volume, 1, 'never past full');
  assert.deepStrictEqual(soundFrom(null, { engine: { volume: 0.5, muted: false }, music: null }), defaults(), 'untouched records change nothing');
  // Once something is kept, the earlier records are not read again.
  assert.deepStrictEqual(levels(soundFrom(defaults(), { music: { on: false }, engine: { muted: true } })), levels(defaults()));
});

test('sound: the intensities, and the flight that the fourth one follows', async () => {
  const { intensityLevel, intensityIn, flightLevel } = await load('sound.js');
  assert.deepStrictEqual(['calm', 'lively', 'full'].map((id) => intensityLevel(id, 2)), [0, 1, 2], 'a chosen level does not look at the flight');
  assert.deepStrictEqual([0, 0.4, 0.6, 1.49, 1.5, 2, 9, -3, NaN].map((f) => intensityLevel('flight', f)), [0, 0, 1, 1, 2, 2, 2, 0, 0], 'the flight\'s level, rounded into 0..2');
  assert.strictEqual(intensityLevel('no-such', 2), 0, 'an unknown intensity is Calm');
  assert.deepStrictEqual([intensityIn('flight'), intensityIn('toString'), intensityIn(undefined)], ['flight', 'calm', 'calm']);
  // The flight: the middle in plain flight, full when busy, quiet over the cloud sea and at night.
  assert.strictEqual(flightLevel({ clearance: 400 }), 1);
  assert.strictEqual(flightLevel(), 1);
  for (const busy of [{ clearance: 60 }, { low: true }, { flock: true }, { steering: true }]) assert.strictEqual(flightLevel({ clearance: 400, ...busy }), 2, JSON.stringify(busy));
  for (const quiet of [{ above: true }, { night: true }]) {
    assert.strictEqual(flightLevel({ clearance: 400, ...quiet }), 0, JSON.stringify(quiet));
    assert.strictEqual(flightLevel({ clearance: 400, steering: true, ...quiet }), 1, 'busy there is the middle');
  }
});

test('sound: the plugin\'s settings and the panel say the same; a setting that changed is taken, once', async () => {
  const { soundFrom, takeSettings, MIRRORED_SETTINGS } = await load('sound.js');
  assert.deepStrictEqual(MIRRORED_SETTINGS, ['music', 'musicStyle', 'musicIntensity']);
  const at = (s) => [s.music.on, s.music.style, s.music.intensity];
  // Nothing kept yet: the settings are where the sound starts.
  let s = soundFrom(null);
  assert.strictEqual(takeSettings(s, { music: false, musicStyle: 'deep-drift', musicIntensity: 'full', tilt: true }, true), true);
  assert.deepStrictEqual(at(s), [false, 'deep-drift', 'full']);
  assert.deepStrictEqual(s.seen, { music: false, musicStyle: 'deep-drift', musicIntensity: 'full' }, 'and what was seen is kept, of these three only');
  // Something kept from before the settings existed: it stays, and the settings are only noted.
  s = soundFrom(null, { music: { on: false, style: 'fair-winds', volume: 0.5 } });
  assert.strictEqual(takeSettings(s, { music: true, musicStyle: 'cold-sleep', musicIntensity: 'calm' }, false), false);
  assert.deepStrictEqual(at(s), [false, 'fair-winds', 'calm']);
  // The panel changes one; the same settings arriving again change nothing back.
  s.music.intensity = 'flight';
  assert.strictEqual(takeSettings(s, { music: true, musicStyle: 'cold-sleep', musicIntensity: 'calm' }), false);
  assert.deepStrictEqual(at(s), [false, 'fair-winds', 'flight']);
  // A setting that changed is taken, and only that one.
  assert.strictEqual(takeSettings(s, { music: true, musicStyle: 'cold-sleep', musicIntensity: 'lively' }), true);
  assert.deepStrictEqual(at(s), [false, 'fair-winds', 'lively']);
  assert.strictEqual(takeSettings(s, { music: true, musicStyle: 'no-such-style', musicIntensity: 'lively' }), true);
  assert.deepStrictEqual(at(s), [false, 'cold-sleep', 'lively'], 'a style nobody knows plays the default');
  // And it survives being kept: the next page sees the same settings and takes nothing.
  const again = soundFrom(JSON.parse(JSON.stringify(s)));
  again.music.on = true;
  assert.strictEqual(takeSettings(again, { music: true, musicStyle: 'no-such-style', musicIntensity: 'lively' }), false);
  assert.strictEqual(again.music.on, true);
  for (const none of [undefined, null, {}, 'x']) assert.strictEqual(takeSettings(again, none), false);
});

// ---------- what the folder carries ----------
test('licences: each upstream\'s MIT notice, its address and the commit taken', () => {
  const lic = (f) => fs.readFileSync(path.join(DIR, 'LICENSES', f), 'utf8');
  assert.match(lic('fly-with-me-LICENSE.txt'), /MIT License[\s\S]*Copyright \(c\) 2026 Kun Chen[\s\S]*Permission is hereby granted/);
  assert.match(lic('infinitary-LICENSE.txt'), /MIT License[\s\S]*Copyright \(c\) 2026 Infinitary Labs, Inc\.[\s\S]*Permission is hereby granted/);
  assert.match(lic('three.js-LICENSE.txt'), /The MIT License[\s\S]*three\.js authors[\s\S]*Permission is hereby granted/);
  const third = fs.readFileSync(path.join(DIR, 'THIRD_PARTY.md'), 'utf8');
  for (const need of ['https://github.com/kunchenguid/fly-with-me', 'aca247b487ffafa5696cce143f108a71a24a7950', 'https://github.com/infinitary-labs/infinitary-apps', 'a42462f2b825eeea3d06fa476a94444758d12c65', 'three@0.185.1']) assert.ok(third.includes(need), need);
  assert.match(fs.readFileSync(path.join(DIR, 'README.md'), 'utf8'), /Based on Fly With Me and Infinitary's ambient music by Kun Chen \(MIT\)/);
  // Every ported or changed file says where it came from.
  for (const f of ['music/player.js', 'music/composer.js', 'music/instruments.js', 'music/notice.js', 'music/loudness.js', 'music/balance.js', 'music/styles/kit.js', 'music/styles/space.js', 'music/styles/pirate.js', 'music/styles/nautical.js', 'music/styles/island.js', 'music/styles/piano.js', 'music/styles/catalog.js'])
    assert.match(fs.readFileSync(path.join(VIEWS, f), 'utf8').slice(0, 400), /Infinitary[\s\S]*MIT[\s\S]*a42462f2/, f);
  assert.match(fs.readFileSync(path.join(VIEWS, 'fly-with-me/src/main.js'), 'utf8').slice(0, 400), /Kun Chen \(MIT\)[\s\S]*aca247b4/);
  assert.match(fs.readFileSync(path.join(VIEWS, 'vendor/three/three.webgpu.min.js'), 'utf8').slice(0, 200), /Copyright 2010-2026 Three\.js Authors[\s\S]*SPDX-License-Identifier: MIT/);
});

test('nothing is fetched from outside: no CDN, no remote import, no sample to download', () => {
  const files = walk(VIEWS);
  assert.ok(files.length > 80, `${files.length} files in views/`);
  for (const f of files) {
    const rel = path.relative(VIEWS, f);
    assert.match(rel, /\.(js|html|css|json)$/, `${rel}: code and pages only, no media`);
    if (rel.startsWith('vendor/')) continue; // three.js names addresses in its comments and warnings, and loads none here
    const text = fs.readFileSync(f, 'utf8');
    const remote = text.match(/(?:from\s*|import\s*\(?\s*|src=|href=|fetch\(\s*|url\(\s*)["'`]https?:\/\/[^"'`]+/g);
    assert.deepStrictEqual(remote, null, `${rel} loads ${remote}`);
  }
  // The import map points every "three" at the vendored copy.
  const page = fs.readFileSync(path.join(VIEWS, 'fly.html'), 'utf8');
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(page)[1]);
  for (const [name, to] of Object.entries(map.imports)) {
    assert.match(to, /^\.\/vendor\/three\//, name);
    if (!to.endsWith('/')) assert.ok(fs.existsSync(path.join(VIEWS, to)), to);
  }
  // What the engine imports from three's addons is there.
  for (const f of ['addons/tsl/display/BloomNode.js', 'addons/tsl/display/FXAANode.js', 'three.core.min.js']) assert.ok(fs.existsSync(path.join(VIEWS, 'vendor/three', f)), f);
});

test('the engine is Kun Chen\'s, changed only where marked', () => {
  const main = fs.readFileSync(path.join(VIEWS, 'fly-with-me/src/main.js'), 'utf8');
  assert.ok((main.match(/\[aimeros\]/g) || []).length >= 18, 'each change says it is one');
  // The page's sounds each pass through a gain of their own, and nothing of them goes round it.
  const audio = main.slice(main.indexOf('const audio = (() => {'), main.indexOf('function saveSettings()'));
  assert.deepStrictEqual(audio.match(/\.connect\((master|bus\.\w+)\)/g).sort(), ['.connect(bus.chimes)', '.connect(bus.chimes)', '.connect(bus.water)', '.connect(bus.wind)', '.connect(bus.wings)', '.connect(master)'], 'wind, water, wings, the chimes and their echo; the buses alone reach the master');
  assert.match(audio, /bus\[name\]\.connect\(master\)/);
  // The library and the other modules are byte for byte the upstream's: none of them names the host.
  for (const f of walk(path.join(VIEWS, 'fly-with-me')).filter((x) => !x.endsWith('src/main.js'))) assert.ok(!/aimeros|__flyHost/.test(fs.readFileSync(f, 'utf8')), path.relative(VIEWS, f));
});
