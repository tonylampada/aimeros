// The Fly plugin's host: what stands between Fly With Me's engine (fly-with-me/src/main.js, Kun Chen's) and
// the AimerOS pane it runs in. The engine is loaded by this file, after it has read what the page remembers.
//
//   memory     the engine's two records (settings, where the flight was) live in A.store: a view has no
//              localStorage of its own;
//   keys       the arrows and W A S D steer for as long as they are held;
//   tilt       a phone's lean steers too, from a neutral hold taken at Begin (./tilt.js);
//   the pane   a pane behind another stops the flight and fades the music;
//   sound      Infinitary's ambient music (./music/) and the page's own wind, water, wings and chimes, each with
//              its level, under one master: the Sound panel, in the theme's colours (./sound.js has the numbers).
//
// For the tests, and for a look from the console: window.__flyHost.debug().
import { createTilt } from './tilt.js';
import { createMusic, STYLE_GROUPS, STYLE_WORDS } from './music/ambient.js';
import { SOUND_KEY, BUSES, INTENSITIES, soundFrom, takeSettings, levels, chimesRest, flightLevel, intensityLevel, percent, fromPercent } from './sound.js';

const A = window.aimeros;
const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const info = await (A ? A.ready : Promise.reject(new Error('no bridge'))).catch(() => null); // null: opened outside a pane
const settings = () => (info && A.settings) || {};

// ---------- memory ----------
const ENGINE_KEYS = ['fly-with-me-settings', 'fly-with-me-resume'];
const MUSIC_KEY = 'fly-music', // the music's record before there was a Sound panel: read once, to carry it over
  TILT_KEY = 'fly-tilt';
const mem = {};
if (info)
  await Promise.all(
    [...ENGINE_KEYS, MUSIC_KEY, TILT_KEY, SOUND_KEY].map(async (k) => {
      try {
        mem[k] = await A.store.get(k);
      } catch {
        mem[k] = null;
      }
    }),
  );
const keep = (k, v) => {
  mem[k] = v;
  if (info) A.store.set(k, v).catch(() => {});
};
const kept = (k) => (mem[k] && typeof mem[k] === 'object' ? mem[k] : {});

// ---------- the engine's side of the bargain ----------
let fly = null,
  playback = { running: false, paused: false, hidden: false, disposed: false };
const host = (window.__flyHost = {
  // With no bridge the engine keeps its own localStorage, as on its own site.
  store: info ? { read: (k) => mem[k] ?? null, write: keep } : null,
  forceWebGL: settings().renderer === 'webgl2',
  playback(p) {
    playback = p;
    syncMusic();
  },
  engine(f) {
    fly = f;
  },
  failed() {
    music.dispose();
  },
});

// ---------- sound ----------
// One record, `sound` (./sound.js): a master, the music, and a level for each of the page's own sounds. The
// panel changes it; it is kept at every change; the music and the engine are told what to play at.
const hadSound = !!(mem[SOUND_KEY] && typeof mem[SOUND_KEY] === 'object');
const sound = soundFrom(mem[SOUND_KEY], { music: mem[MUSIC_KEY], engine: mem[ENGINE_KEYS[0]] });
takeSettings(sound, settings(), !hadSound && !mem[MUSIC_KEY]);
const saveSound = () => keep(SOUND_KEY, JSON.parse(JSON.stringify(sound)));
if (!hadSound) saveSound(); // what the earlier records said is carried over once

// How busy the music is: the chosen intensity, or the flight's own (asked four times a second and eased, so
// one close hill does not flip the band on and off).
let eased = 1,
  steeredAt = -Infinity;
function musicLevel() {
  if (sound.music.intensity !== 'flight') return intensityLevel(sound.music.intensity);
  const raw = fly
    ? flightLevel({ clearance: fly.clearance, low: fly.flight.low, flock: fly.moments.flockOn, steering: performance.now() - steeredAt < 6000, above: fly.state.y > fly.deck + 40, night: fly.night })
    : 1;
  eased += (raw - eased) * 0.45;
  return intensityLevel('flight', eased);
}
const music = createMusic({
  level: musicLevel,
  on: sound.music.on,
  style: sound.music.style,
  volume: sound.music.volume,
  gain: levels(sound).all,
  changed: (s) => {
    // A pick while off turns it on: the music says what it is, and the record follows.
    if (sound.music.on !== s.on || sound.music.style !== s.style || sound.music.volume !== s.volume) {
      Object.assign(sound.music, { on: s.on, style: s.style, volume: s.volume });
      saveSound();
      mixEngine(1.2); // the chimes rest under the music, and ring again without it
    }
    drawSound(s);
  },
});
// The page's own sounds: the master over all of them, and each one's level.
function mixEngine(seconds) {
  if (!fly) return;
  const l = levels(sound);
  fly.setMix({ out: l.all, wind: l.wind, water: l.water, wings: l.wings, chimes: l.chimes }, seconds);
}
function syncMusic() {
  if (playback.disposed) return music.dispose();
  // A master at nothing holds the music as a pause does: faded, then its clock stopped.
  music.hold(!playback.running || playback.paused || playback.hidden || levels(sound).all <= 0);
}
// A change from the panel or the settings: kept, played, drawn.
function soundChanged(seconds = 0.08) {
  saveSound();
  const want = { ...sound.music }; // the music answers each call through `changed`, which writes the record
  music.setGain(levels(sound).all);
  music.setVolume(want.volume);
  if (music.state().style !== want.style) music.setStyle(want.style); // a pick turns it on,
  music.setOn(want.on); // and this says whether it should be
  syncMusic();
  mixEngine(seconds);
  drawSound(music.state());
}

const soundBtn = $('soundBtn'),
  panel = $('soundPanel'),
  hud = $('hud'),
  canvas = $('c');
const SPEAKER =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor" stroke="none"/>' +
  '<path class="son" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/><path class="soff" d="M15.5 9.5l5 5M20.5 9.5l-5 5"/></svg>';
const chip = (box, { id, name, description }, attr, pick, line, rest) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mstyle';
  b.setAttribute('role', 'radio');
  b.dataset[attr] = id;
  b.textContent = name;
  b.title = description;
  b.addEventListener('click', () => pick(id));
  const show = () => (line.textContent = description);
  b.addEventListener('pointerenter', show);
  b.addEventListener('focus', show);
  b.addEventListener('pointerleave', rest);
  b.addEventListener('blur', rest);
  box.append(b);
  return b;
};
const restLines = () => drawSound(music.state());

// The intensity: four choices in one row.
const intensityButtons = new Map();
for (const i of INTENSITIES)
  intensityButtons.set(
    i.id,
    chip($('musicIntensity'), i, 'intensity', (id) => {
      sound.music.intensity = id;
      soundChanged();
    }, $('intensityLine'), restLines),
  );

// The styles, under Infinitary's groups.
const styleButtons = new Map();
for (const [group, ids] of STYLE_GROUPS) {
  const box = document.createElement('div');
  box.className = 'mgroup';
  const label = document.createElement('span');
  label.className = 'mgl';
  label.textContent = group;
  const chips = document.createElement('div');
  chips.className = 'mchips';
  box.append(label, chips);
  for (const id of ids) styleButtons.set(id, chip(chips, { id, ...STYLE_WORDS[id] }, 'style', (pick) => music.setStyle(pick), $('musicLine'), restLines));
  $('musicStyles').append(box);
}

// A volume with its mute: the master's row is in the page, the page's own sounds get one each here.
const rows = new Map(); // part → { mute, range, value }
const muted = (part) => (part === 'chimes' ? chimesRest(sound) : sound[part].muted === true);
function wire(part, mute, range, value) {
  rows.set(part, { mute, range, value });
  mute.innerHTML = SPEAKER;
  mute.addEventListener('click', () => {
    sound[part].muted = !muted(part);
    soundChanged(0.3);
  });
  // A slider that is moved is heard: it lifts its own mute.
  range.addEventListener('input', () => {
    sound[part].volume = fromPercent(range.value);
    sound[part].muted = false;
    soundChanged();
  });
}
wire('master', $('masterMute'), $('masterVolume'), panel.querySelector('[data-part="master"] .sval'));
for (const { id, name, description } of BUSES) {
  const row = document.createElement('div');
  row.className = 'srow';
  row.dataset.part = id;
  row.title = description;
  const mute = document.createElement('button');
  mute.type = 'button';
  mute.className = 'smute';
  mute.id = `${id}Mute`;
  const label = document.createElement('label');
  label.className = 'sname';
  label.htmlFor = `${id}Volume`;
  label.textContent = name;
  const range = document.createElement('input');
  Object.assign(range, { type: 'range', id: `${id}Volume`, min: '0', max: '100', step: '1' });
  const value = document.createElement('output');
  value.className = 'sval';
  value.htmlFor = range.id;
  row.append(mute, label, range, value);
  $('flightSounds').append(row);
  wire(id, mute, range, value);
}
$('musicOn').addEventListener('change', (e) => music.setOn(e.target.checked));
$('musicVolume').addEventListener('input', (e) => {
  sound.music.volume = fromPercent(e.target.value);
  soundChanged();
});

function drawSound(s) {
  const all = levels(sound).all;
  soundBtn.textContent = all <= 0 ? 'sound off' : s.on ? `music: ${s.name.toLowerCase()}` : 'sound on';
  soundBtn.dataset.status = s.status;
  $('musicOn').checked = s.on;
  const put = (range, value, v) => {
    if (document.activeElement !== range) range.value = String(percent(v));
    range.style.setProperty('--p', `${percent(v)}%`); // the track's fill (fly.css)
    value.textContent = `${percent(v)}%`;
  };
  put($('musicVolume'), panel.querySelector('[data-part="music"] .sval'), s.volume);
  for (const [part, { mute, range, value }] of rows) {
    const off = muted(part),
      name = part === 'master' ? 'all sound' : part;
    put(range, value, sound[part].volume);
    mute.setAttribute('aria-pressed', String(off));
    mute.title = off ? `Unmute ${name}` : `Mute ${name}`;
    mute.setAttribute('aria-label', mute.title);
    mute.closest('.srow').classList.toggle('muted', off);
  }
  for (const [id, b] of styleButtons) {
    b.setAttribute('aria-checked', String(id === s.style));
    b.tabIndex = id === s.style ? 0 : -1;
  }
  for (const [id, b] of intensityButtons) {
    b.setAttribute('aria-checked', String(id === sound.music.intensity));
    b.tabIndex = id === sound.music.intensity ? 0 : -1;
  }
  $('musicLine').textContent = STYLE_WORDS[s.style].description;
  $('intensityLine').textContent = INTENSITIES.find((i) => i.id === sound.music.intensity).description;
  $('chimesLine').hidden = !(sound.chimes.muted === null && sound.music.on);
  panel.classList.toggle('off', !s.on);
  panel.classList.toggle('silent', all <= 0);
}
// The panel stands just above the line, however many rows that wraps to, and scrolls inside what is left.
const placePanel = () => {
  const top = hud.getBoundingClientRect().top;
  panel.style.bottom = `${Math.round(window.innerHeight - top + 8)}px`;
  panel.style.maxHeight = `${Math.max(160, Math.round(top - 20))}px`;
};
function openPanel() {
  placePanel();
  panel.classList.add('open');
  panel.inert = false;
  soundBtn.setAttribute('aria-expanded', 'true');
}
// Closed, the panel is inert: nothing in it can hold the keyboard, so the keys are the flight's.
function closePanel(refocus) {
  if (!panel.classList.contains('open')) return;
  panel.classList.remove('open');
  panel.inert = true;
  soundBtn.setAttribute('aria-expanded', 'false');
  if (refocus || panel.contains(document.activeElement) || document.activeElement === document.body) canvas.focus({ preventScroll: true });
}
soundBtn.addEventListener('click', () => (panel.classList.contains('open') ? closePanel(true) : openPanel()));
document.addEventListener('pointerdown', (e) => {
  if (!panel.contains(e.target) && !soundBtn.contains(e.target)) closePanel(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && panel.classList.contains('open')) closePanel(true);
});
window.addEventListener('resize', () => panel.classList.contains('open') && placePanel());
// Settings → Plugins → Fly says the music's switch, style and intensity too: a change there is taken here.
if (info)
  A.on('settings', () => {
    if (takeSettings(sound, settings())) soundChanged(0.3);
    else saveSound();
  });
drawSound(music.state());

// ---------- keys ----------
// A key steers for as long as it is down. Left and right turn, up and down aim the nose. The engine reads
// `control` every frame; here the keys are eased into it so a tap is a small correction, not a jolt.
const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' };
const down = new Set();
const key = { turn: 0, climb: 0 };
const typing = (el) => !!(el && el.closest && el.closest('input, select, textarea, [contenteditable]'));
window.addEventListener(
  'keydown',
  (e) => {
    const dir = KEYS[e.code];
    if (!dir || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (!playback.running) return;
    e.preventDefault();
    down.add(e.code);
  },
  true,
);
window.addEventListener('keyup', (e) => down.delete(e.code), true);
const letGo = () => down.clear();
window.addEventListener('blur', letGo);
document.addEventListener('visibilitychange', () => document.hidden && letGo());
const held = (dir) => [...down].some((code) => KEYS[code] === dir);
// A click on the flight gives it the keyboard.
canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }));
// A press on one of the line's buttons would leave Space pressing that button again: hand the keyboard back.
hud.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && b !== soundBtn && e.detail > 0 && !canvas.inert) canvas.focus({ preventScroll: true });
});

// ---------- tilt ----------
const tilt = createTilt({ invert: settings().tiltInvert === true });
const tiltBtn = $('tiltBtn'),
  tiltCenter = $('tiltCenter');
const motion = {
  there: typeof DeviceOrientationEvent !== 'undefined',
  wanted: kept(TILT_KEY).on !== false, // the view's own switch, on until turned off here
  state: 'idle', // idle, asking, listening (allowed, waiting for a reading), active, denied
  events: 0,
};
const tiltAllowed = () => settings().tilt !== false && motion.there;
const tiltOn = () => tiltAllowed() && motion.wanted && motion.state === 'active';
const screenAngle = () => {
  const a = window.screen && window.screen.orientation && typeof window.screen.orientation.angle === 'number' ? window.screen.orientation.angle : window.orientation;
  return Number.isFinite(a) ? ((a % 360) + 360) % 360 : 0;
};
function onOrientation(e) {
  if (!tilt.feed(e.beta, e.gamma, screenAngle())) return; // a desktop says null
  motion.events += 1;
  if (motion.state !== 'active') {
    motion.state = 'active';
    drawTilt();
  }
}
// Called from a click: iOS asks the person once, and only inside one.
async function startTilt() {
  if (!tiltAllowed() || !motion.wanted || motion.state === 'listening' || motion.state === 'active' || motion.state === 'asking') return;
  motion.state = 'asking';
  let granted = true;
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') granted = (await DeviceOrientationEvent.requestPermission()) === 'granted';
  } catch {
    granted = false;
  }
  if (!granted) {
    motion.state = 'denied';
    if (info) A.toast('Tilt was not allowed here. Drag to steer.').catch(() => {});
    return drawTilt();
  }
  motion.state = 'listening';
  tilt.release();
  window.addEventListener('deviceorientation', onOrientation);
  drawTilt();
}
function stopTilt() {
  window.removeEventListener('deviceorientation', onOrientation);
  tilt.release();
  if (motion.state !== 'denied') motion.state = 'idle';
  drawTilt();
}
function drawTilt() {
  // Offered where there is something to tilt: a touch device, or anywhere a reading arrived.
  const offer = tiltAllowed() && (motion.events > 0 || matchMedia('(pointer: coarse)').matches);
  tiltBtn.hidden = !offer;
  tiltCenter.hidden = !tiltOn();
  tiltBtn.disabled = motion.state === 'denied';
  tiltBtn.textContent = motion.state === 'denied' ? 'tilt not allowed' : motion.wanted ? 'tilt on' : 'tilt off';
  tiltBtn.setAttribute('aria-pressed', String(motion.wanted && motion.state !== 'denied'));
}
tiltBtn.addEventListener('click', () => {
  motion.wanted = !motion.wanted;
  keep(TILT_KEY, { on: motion.wanted });
  if (motion.wanted) startTilt();
  else stopTilt();
  drawTilt();
});
tiltCenter.addEventListener('click', () => tilt.recenter());
if (info)
  A.on('settings', () => {
    tilt.setInvert(settings().tiltInvert === true);
    if (!tiltAllowed()) stopTilt();
    drawTilt();
  });
drawTilt();

// ---------- Begin: the one click that unlocks sound and motion ----------
// Registered before the engine's own listener, so both run inside the click.
$('beginBtn').addEventListener('click', () => {
  music.unlock();
  startTilt();
});

// ---------- the seed ----------
// The engine writes the resolved seed into the address; a sandboxed frame may not, so the pane's target is
// what names a world: plugin:fly/fly?seed=<n>.
const seedBtn = $('shareLink');
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      // nothing to copy with
    }
    t.remove();
    return ok;
  }
}
seedBtn.addEventListener('click', async () => {
  if (!fly) return;
  const target = `plugin:fly/fly?seed=${fly.seed}`;
  const ok = await copy(`aimeros pane open "${target}"`);
  if (info) A.toast(ok ? `Copied: aimeros pane open "${target}"` : `This world: ${target}`).catch(() => {});
});

// ---------- every frame: what is held → the engine's control ----------
let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const k = 1 - Math.exp(-dt / 0.09);
  key.turn += ((held('right') ? 1 : 0) - (held('left') ? 1 : 0) - key.turn) * k;
  key.climb += ((held('up') ? 1 : 0) - (held('down') ? 1 : 0) - key.climb) * k;
  if (Math.abs(key.turn) < 1e-3 && !held('left') && !held('right')) key.turn = 0;
  if (Math.abs(key.climb) < 1e-3 && !held('up') && !held('down')) key.climb = 0;
  const t = tilt.step(dt),
    lean = tiltOn();
  if (fly) {
    fly.control.turn = clamp(key.turn + (lean ? t.turn : 0), -1, 1);
    fly.control.climb = clamp(key.climb + (lean ? t.climb : 0), -1, 1);
    if (fly.control.turn || fly.control.climb || fly.state.dragging) steeredAt = now;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

host.debug = () => ({
  loaded: !!fly,
  bridge: !!info,
  playback: { ...playback },
  keys: [...down],
  key: { ...key },
  tilt: { state: motion.state, wanted: motion.wanted, on: tiltOn(), events: motion.events, want: { ...tilt.want }, out: { ...tilt.out }, neutral: tilt.neutral && { ...tilt.neutral }, angle: screenAngle() },
  control: fly ? { ...fly.control } : null,
  music: music.state(),
  sound: JSON.parse(JSON.stringify(sound)),
  levels: levels(sound),
  // what the engine's gains stand at now, and what they were told
  mix: fly ? fly.audioMix : null,
  buses: fly ? fly.audioBuses : null,
  master: fly ? fly.masterGain : 0,
  panel: panel.classList.contains('open'),
});

// ---------- the engine ----------
try {
  await import('./fly-with-me/src/main.js');
} catch (e) {
  console.error(e);
  window.flightFailure?.();
}
if (fly) {
  seedBtn.textContent = `seed ${fly.seed}`;
  mixEngine(0);
  if (info) {
    // The pane, not the page, is what goes out of sight.
    fly.setHostHidden(A.visible === false);
    A.on('visible', (v) => fly.setHostHidden(!v));
  }
  window.addEventListener('pagehide', () => music.dispose());
}
