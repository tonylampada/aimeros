// The Fly plugin's host: what stands between Fly With Me's engine (fly-with-me/src/main.js, Kun Chen's) and
// the AimerOS pane it runs in. The engine is loaded by this file, after it has read what the page remembers.
//
//   memory     the engine's two records (settings, where the flight was) live in A.store: a view has no
//              localStorage of its own;
//   keys       the arrows and W A S D steer for as long as they are held;
//   tilt       a phone's lean steers too, from a neutral hold taken at Begin (./tilt.js);
//   the pane   a pane behind another stops the flight and fades the music;
//   music      Infinitary's ambient music (./music/), with a small control in the theme's colours.
//
// For the tests, and for a look from the console: window.__flyHost.debug().
import { createTilt } from './tilt.js';
import { createMusic, STYLE_GROUPS, STYLE_WORDS, DEFAULT_STYLE, DEFAULT_VOLUME, styleIn } from './music/ambient.js';

const A = window.aimeros;
const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const info = await (A ? A.ready : Promise.reject(new Error('no bridge'))).catch(() => null); // null: opened outside a pane
const settings = () => (info && A.settings) || {};

// ---------- memory ----------
const ENGINE_KEYS = ['fly-with-me-settings', 'fly-with-me-resume'];
const MUSIC_KEY = 'fly-music',
  TILT_KEY = 'fly-tilt';
const mem = {};
if (info)
  await Promise.all(
    [...ENGINE_KEYS, MUSIC_KEY, TILT_KEY].map(async (k) => {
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

// ---------- music ----------
// How busy the music is follows the flight. Over the cloud sea and at night it is the quiet version: the pad
// and the main instrument alone. Skimming the ground, in a flock, or while the captain steers, the style's
// whole rhythm and tune come in. Otherwise the middle. It is asked once a bar and eased, so one close hill does
// not flip the band on and off.
let eased = 1,
  steeredAt = -Infinity;
function musicLevel() {
  let raw = 1;
  if (fly) {
    const busy = fly.clearance < 75 || fly.flight.low || fly.moments.flockOn || performance.now() - steeredAt < 6000;
    raw = fly.state.y > fly.deck + 40 || fly.night ? (busy ? 1 : 0) : busy ? 2 : 1;
  }
  eased += (raw - eased) * 0.45;
  return Math.round(eased);
}
const storedMusic = kept(MUSIC_KEY);
const music = createMusic({
  level: musicLevel,
  on: storedMusic.on !== false, // on unless it was turned off here
  style: styleIn(storedMusic.style ?? DEFAULT_STYLE),
  volume: typeof storedMusic.volume === 'number' ? storedMusic.volume : DEFAULT_VOLUME,
  changed: (s) => {
    drawMusic(s);
    const saved = kept(MUSIC_KEY);
    if (saved.on !== s.on || saved.style !== s.style || saved.volume !== s.volume) keep(MUSIC_KEY, { on: s.on, style: s.style, volume: s.volume });
    // The page's own wind, water and wing beats play on under the music, lower; its chimes rest.
    if (fly) fly.withMusic(s.on);
  },
});
function syncMusic() {
  if (playback.disposed) return music.dispose();
  music.hold(!playback.running || playback.paused || playback.hidden);
}

const musicBtn = $('musicBtn'),
  panel = $('musicPanel'),
  hud = $('hud'),
  canvas = $('c');
const styleButtons = new Map();
{
  const list = $('musicStyles');
  for (const [group, ids] of STYLE_GROUPS) {
    const box = document.createElement('div');
    box.className = 'mgroup';
    const label = document.createElement('span');
    label.className = 'mgl';
    label.textContent = group;
    const chips = document.createElement('div');
    chips.className = 'mchips';
    box.append(label, chips);
    for (const id of ids) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mstyle';
      b.setAttribute('role', 'radio');
      b.dataset.style = id;
      b.textContent = STYLE_WORDS[id].name;
      b.title = STYLE_WORDS[id].description;
      b.addEventListener('click', () => music.setStyle(id));
      const show = () => ($('musicLine').textContent = STYLE_WORDS[id].description);
      b.addEventListener('pointerenter', show);
      b.addEventListener('focus', show);
      styleButtons.set(id, b);
      chips.append(b);
    }
    list.append(box);
  }
  list.addEventListener('pointerleave', () => drawMusic(music.state()));
}
function drawMusic(s) {
  musicBtn.textContent = s.on ? `music: ${s.name.toLowerCase()}` : 'music off';
  musicBtn.dataset.status = s.status;
  $('musicOn').checked = s.on;
  if (document.activeElement !== $('musicVolume')) $('musicVolume').value = String(s.volume);
  for (const [id, b] of styleButtons) {
    b.setAttribute('aria-checked', String(id === s.style));
    b.tabIndex = id === s.style ? 0 : -1;
  }
  $('musicLine').textContent = STYLE_WORDS[s.style].description;
  panel.classList.toggle('off', !s.on);
}
$('musicOn').addEventListener('change', (e) => music.setOn(e.target.checked));
$('musicVolume').addEventListener('input', (e) => music.setVolume(e.target.value));
const placePanel = () => (panel.style.bottom = `${Math.round(window.innerHeight - hud.getBoundingClientRect().top + 8)}px`);
function openPanel() {
  placePanel();
  panel.classList.add('open');
  panel.inert = false;
  musicBtn.setAttribute('aria-expanded', 'true');
}
function closePanel(refocus) {
  if (!panel.classList.contains('open')) return;
  panel.classList.remove('open');
  panel.inert = true;
  musicBtn.setAttribute('aria-expanded', 'false');
  if (refocus) canvas.focus({ preventScroll: true });
}
musicBtn.addEventListener('click', () => (panel.classList.contains('open') ? closePanel(true) : openPanel()));
document.addEventListener('pointerdown', (e) => {
  if (!panel.contains(e.target) && !musicBtn.contains(e.target)) closePanel(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && panel.classList.contains('open')) closePanel(true);
});
window.addEventListener('resize', () => panel.classList.contains('open') && placePanel());
drawMusic(music.state());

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
  if (b && b !== musicBtn && e.detail > 0 && !canvas.inert) canvas.focus({ preventScroll: true });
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
  level: Math.round(eased),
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
  fly.withMusic(music.state().on);
  if (info) {
    // The pane, not the page, is what goes out of sight.
    fly.setHostHidden(A.visible === false);
    A.on('visible', (v) => fly.setHostHidden(!v));
  }
  window.addEventListener('pagehide', () => music.dispose());
}
