// The Fly plugin's sound, as numbers: what the Sound panel holds, what is kept of it, and what each part plays
// at. Nothing here touches the page or Web Audio, so node can test it (test/plugin-fly.test.js); host.js draws
// it and hands the levels to the music (./music/ambient.js) and to the engine's own sounds (setMix).
//
//   master   one volume and one mute over everything;
//   music    on or off, its style, its volume, and how busy it is (the intensity);
//   wind, water, wings, chimes   Fly With Me's own sounds, each with a volume and a mute.
import { DEFAULT_STYLE, DEFAULT_VOLUME, styleIn } from './music/ambient.js';

/** The record in A.store. `fly-music` ({ on, style, volume }) was the one before it. */
export const SOUND_KEY = 'fly-sound';

/**
 * How busy the music is. Infinitary's player takes a crew level, 0, 1 or 2, from how many of its crew are
 * working; a flight has no crew, so the level is chosen. Calm is Infinitary with nobody working, which is how
 * it sounds most of the time there. Follow the flight is the plugin's own (flightLevel below).
 */
export const INTENSITIES = [
  { id: 'calm', name: 'Calm', level: 0, description: 'The style’s pad, its main instrument and its bass, unhurried, with no drums. Infinitary with nobody working.' },
  { id: 'lively', name: 'Lively', level: 1, description: 'The music warms and the style’s soft drum comes in. Infinitary with one or two working.' },
  { id: 'full', name: 'Full', level: 2, description: 'The rest of the rhythm and the tune come in. Infinitary with three or more working.' },
  { id: 'flight', name: 'Follow the flight', level: null, description: 'Calm over the cloud sea and at night; full while you skim the ground, fly in a flock or steer; lively otherwise.' },
];
export const DEFAULT_INTENSITY = 'calm';
export const intensityIn = (id) => (INTENSITIES.some((i) => i.id === id) ? id : DEFAULT_INTENSITY);

/** Fly With Me's own sounds, in the panel's order: the names of the engine's gains (setMix). */
export const BUSES = [
  { id: 'wind', name: 'Wind', description: 'The air, higher and louder with height and speed.' },
  { id: 'water', name: 'Water', description: 'The sea, near it and low.' },
  { id: 'wings', name: 'Wings', description: 'A soft brush for each wing beat.' },
  { id: 'chimes', name: 'Chimes', description: 'A note or two now and then.' },
];
/** Where the wind, the water and the wings start: the level they had under the music before there were sliders. */
export const UNDER_MUSIC = 0.55;
/** The engine's own volume, which the plugin no longer shows: the page's sound at its own level. */
export const ENGINE_VOLUME = 0.5;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const unit = (v, otherwise) => {
  if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return otherwise;
  const n = Number(v);
  return Number.isFinite(n) ? clamp01(n) : otherwise;
};
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

export function defaults() {
  return {
    master: { volume: 1, muted: false },
    music: { on: true, style: DEFAULT_STYLE, volume: DEFAULT_VOLUME, intensity: DEFAULT_INTENSITY },
    wind: { volume: UNDER_MUSIC, muted: false },
    water: { volume: UNDER_MUSIC, muted: false },
    wings: { volume: UNDER_MUSIC, muted: false },
    // muted null: nobody chose. The chimes then rest while the music plays (they are in C, and each style has a
    // key of its own) and ring while it does not.
    chimes: { volume: 1, muted: null },
    seen: {},
  };
}

/**
 * The sound to start from: what was kept, with anything missing or out of range at its default. With nothing
 * kept, what the earlier records said: `legacy.music` is `fly-music`, `legacy.engine` the engine's own settings
 * (its volume and mute were the page's sound then).
 */
export function soundFrom(stored, legacy = {}) {
  const d = defaults();
  const s = obj(stored);
  if (!s) {
    const m = obj(legacy.music);
    if (m) {
      if (typeof m.on === 'boolean') d.music.on = m.on;
      d.music.style = styleIn(m.style ?? DEFAULT_STYLE);
      d.music.volume = unit(m.volume, DEFAULT_VOLUME);
    }
    const e = obj(legacy.engine);
    if (e) {
      if (e.muted === true) d.master.muted = true;
      const v = unit(e.volume, ENGINE_VOLUME);
      if (v !== ENGINE_VOLUME) for (const name of ['wind', 'water', 'wings']) d[name].volume = clamp01((UNDER_MUSIC * v) / ENGINE_VOLUME);
    }
    return d;
  }
  const part = (name) => obj(s[name]) || {};
  d.master = { volume: unit(part('master').volume, 1), muted: part('master').muted === true };
  const m = part('music');
  d.music = { on: m.on !== false, style: styleIn(m.style ?? DEFAULT_STYLE), volume: unit(m.volume, DEFAULT_VOLUME), intensity: intensityIn(m.intensity) };
  for (const name of ['wind', 'water', 'wings']) d[name] = { volume: unit(part(name).volume, UNDER_MUSIC), muted: part(name).muted === true };
  const c = part('chimes');
  d.chimes = { volume: unit(c.volume, 1), muted: typeof c.muted === 'boolean' ? c.muted : null };
  const seen = obj(s.seen) || {};
  for (const key of Object.keys(MIRRORED)) if (key in seen) d.seen[key] = seen[key];
  return d;
}

/**
 * The plugin's settings that say the same as the panel (Settings → Plugins → Fly): the music's switch, its
 * style and its intensity. A view cannot write a setting, so the two are held together from one side: a
 * setting that changed since this browser last saw it is taken (`seen` is what it saw), and a change in the
 * panel stays the panel's. `first`: nothing was kept here yet, so the settings are where the sound starts.
 */
const MIRRORED = {
  music: (s, v) => (s.music.on = v === true),
  musicStyle: (s, v) => (s.music.style = styleIn(v)),
  musicIntensity: (s, v) => (s.music.intensity = intensityIn(v)),
};
export const MIRRORED_SETTINGS = Object.keys(MIRRORED);
export function takeSettings(sound, settings, first = false) {
  const set = obj(settings) || {};
  let changed = false;
  for (const [key, put] of Object.entries(MIRRORED)) {
    const v = set[key];
    if (v === undefined) continue;
    if (key in sound.seen ? sound.seen[key] !== v : first) {
      put(sound, v);
      changed = true;
    }
    sound.seen[key] = v;
  }
  return changed;
}

/** Whether the chimes are silent: by choice, or resting under the music when nobody chose. */
export const chimesRest = (sound) => (sound.chimes.muted === null ? sound.music.on : sound.chimes.muted);

/**
 * What plays, each 0..1. `all` is the master, which multiplies the music's volume (`music`, what the player is
 * given) and is the engine's `out`; the four others are the engine's gains.
 */
export function levels(sound) {
  const all = sound.master.muted ? 0 : sound.master.volume;
  const of = (b) => (b.muted ? 0 : b.volume);
  return {
    all,
    music: sound.music.on ? sound.music.volume * all : 0,
    wind: of(sound.wind),
    water: of(sound.water),
    wings: of(sound.wings),
    chimes: chimesRest(sound) ? 0 : sound.chimes.volume,
  };
}

/**
 * Follow the flight: over the cloud sea and at night the music is the quiet version; skimming the ground, in a
 * flock, or while the captain steers, the style's whole rhythm and tune come in. Otherwise the middle.
 */
export function flightLevel({ clearance = Infinity, low = false, flock = false, steering = false, above = false, night = false } = {}) {
  const busy = clearance < 75 || low || flock || steering;
  return above || night ? (busy ? 1 : 0) : busy ? 2 : 1;
}

/** The level the player is given: the chosen one, or the flight's. */
export function intensityLevel(id, flight = 1) {
  const fixed = INTENSITIES.find((i) => i.id === intensityIn(id)).level;
  return fixed ?? Math.max(0, Math.min(2, Math.round(Number(flight) || 0)));
}

/** A slider's 0..100 and back. */
export const percent = (v) => Math.round(clamp01(Number(v) || 0) * 100);
export const fromPercent = (p) => clamp01((Number(p) || 0) / 100);
