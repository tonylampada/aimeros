// The Fly plugin (plugins/fly): its manifest and the permission a view asks for (docs/plugins.md, "Device
// permissions"), the tilt of a phone as steering, Infinitary's music as plain modules (every style composes),
// and what the folder must carry: the three licences, and nothing fetched from outside.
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
test('the manifest holds: one view in the launcher that asks for motion, a verb, three settings', () => {
  const { manifest: m, errors } = plugins.validate(JSON.parse(fs.readFileSync(path.join(DIR, 'plugin.json'), 'utf8')), DIR);
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(m.views.fly, { title: 'Fly', entry: 'fly.html', icon: 'globe', description: 'Fly With Me: a bird over an endless world, with music', file: false, launcher: true, permissions: ['motion'] });
  assert.deepStrictEqual(Object.keys(m.settings), ['tilt', 'tiltInvert', 'renderer']);
  assert.strictEqual(m.settings.tilt.default, true);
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
  for (const wrong of [['camera'], ['motion', 'microphone'], 'motion', { motion: true }, [7]]) {
    const r = withP(wrong);
    assert.match(r.errors.join(' | '), /views\.v\.permissions: a list of "motion"/, JSON.stringify(wrong));
    assert.ok(!r.manifest.views.v, 'a view that asks for what there is not is not a view');
  }
  assert.match(withP(['camera']).errors.join(), /not "camera"/);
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
  for (const f of ['music/player.js', 'music/composer.js', 'music/instruments.js', 'music/notice.js', 'music/styles/kit.js', 'music/styles/space.js', 'music/styles/pirate.js', 'music/styles/nautical.js', 'music/styles/island.js', 'music/styles/piano.js', 'music/styles/catalog.js'])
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
  assert.ok((main.match(/\[aimeros\]/g) || []).length >= 12, 'each change says it is one');
  // The library and the other modules are byte for byte the upstream's: none of them names the host.
  for (const f of walk(path.join(VIEWS, 'fly-with-me')).filter((x) => !x.endsWith('src/main.js'))) assert.ok(!/aimeros|__flyHost/.test(fs.readFileSync(f, 'utf8')), path.relative(VIEWS, f));
});
