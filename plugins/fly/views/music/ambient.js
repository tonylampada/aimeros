// The Fly plugin's music: Infinitary's ambient player (./player.js, ./composer.js, ./instruments.js, ./styles/),
// run in a plugin's view. This file stands where Infinitary's ambient.ts does, and is the plugin's own: there
// the music follows an app's stores and its crew; here it follows a flight. It keeps Infinitary's numbers
// (a 24 kHz context, a look-ahead of one second, a tick every 250 ms, a 0.6 s fade out) and its style list
// (the same ids, names, lines and groups as its Settings → Appearance picker).
import { AmbientPlayer } from './player.js';
import { STYLES } from './styles/catalog.js';

const TICK_MS = 250;
const LOOKAHEAD_SECONDS = 1;
const FADE_OUT_SECONDS = 0.6;
const SAMPLE_RATE = 24000;

export const DEFAULT_STYLE = 'cold-sleep';
export const DEFAULT_VOLUME = 0.4;

/** Each style's name and line, as Infinitary's picker says them. */
export const STYLE_WORDS = {
  'star-cruise': { name: 'Star cruise', description: 'A soft repeating pattern that echoes left and right over a slow, low pulse.' },
  'deep-drift': { name: 'Deep drift', description: 'No drums: slow, wide chords and a few high pings with long echoes.' },
  'cold-sleep': { name: 'Infinitary', description: 'Mostly piano: a soft felt piano in a vast, cold room over a low drone, a slow heartbeat and soft wind.' },
  'quiet-cove': { name: 'Quiet cove', description: 'A slow rocking rhythm with a concertina and a plucked lute over soft waves.' },
  'tavern-embers': { name: 'Tavern embers', description: 'A quiet minor-key waltz with plucked strings and an accordion over soft rain and waves.' },
  'moonlit-deck': { name: 'Moonlit deck', description: 'Sparse and a little mysterious: a low drone, a music box and a slow harp over soft waves and a night wind.' },
  'harbor-dawn': { name: 'Harbor dawn', description: 'Slow and stately: soft brass, a harp and a ship’s bell over soft waves.' },
  'fair-winds': { name: 'Fair winds', description: 'An easy shanty rhythm on guitar, with a whistle and a concertina over soft waves.' },
  'wayfinder-night': { name: 'Wayfinder night', description: 'Humming voices, a thumb piano and a slow drum over soft waves.' },
  'island-morning': { name: 'Island morning', description: 'The brightest one: a marimba, a lilting bass and a flute over soft waves.' },
};
/** The picker's groups, in its order. */
export const STYLE_GROUPS = [
  ['Space', ['star-cruise', 'deep-drift', 'cold-sleep']],
  ['Pirate', ['quiet-cove', 'tavern-embers', 'moonlit-deck']],
  ['Nautical', ['harbor-dawn', 'fair-winds']],
  ['Island', ['wayfinder-night', 'island-morning']],
];
export const styleIn = (id) => (Object.hasOwn(STYLES, id) ? id : DEFAULT_STYLE);

// The player's hush holds a ramp where it stands; a browser without that call drops the ramp instead.
if (typeof AudioParam !== 'undefined' && !AudioParam.prototype.cancelAndHoldAtTime)
  AudioParam.prototype.cancelAndHoldAtTime = function (at) {
    return this.cancelScheduledValues(at);
  };

/**
 * The music of one view. `level()` is asked each bar for how busy the music is, 0, 1 or 2 (Infinitary's crew
 * level: the pad and the main instrument alone; then its soft drum; then the rest of its rhythm and its tune).
 * `changed(state)` hears every change, to draw and to remember.
 *
 * It sounds only when three things hold: it is on, the page was allowed to make sound (`unlock`, called from a
 * click), and the flight is not held (paused, hidden, not begun).
 */
export function createMusic({ level = () => 1, changed = () => {}, on = true, style = DEFAULT_STYLE, volume = DEFAULT_VOLUME } = {}) {
  const want = { on: !!on, style: styleIn(style), volume: Math.max(0, Math.min(1, Number(volume))) };
  if (!Number.isFinite(want.volume)) want.volume = DEFAULT_VOLUME;
  let unlocked = false,
    held = true,
    ended = false,
    playing = null, // { ctx, player, timer, style, bars }
    holdTimer = 0;
  const contexts = { made: 0, closed: 0 };

  const state = () => ({
    ...want,
    name: STYLE_WORDS[want.style].name,
    unlocked,
    held,
    // off, waiting (on, but nothing to play into yet), held (faded out under a pause or a hidden pane), playing
    status: !want.on || ended ? 'off' : !playing ? 'waiting' : held ? 'held' : 'playing',
    context: playing ? playing.ctx.state : 'none',
    playingStyle: playing ? playing.style : null,
    bars: playing ? playing.bars : 0,
    contexts: { ...contexts },
  });
  const tell = () => {
    try {
      changed(state());
    } catch (e) {
      console.error(e);
    }
  };

  function start() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    let ctx;
    try {
      ctx = new Ctx({ latencyHint: 'playback', sampleRate: SAMPLE_RATE });
    } catch {
      try {
        ctx = new Ctx(); // a browser that will not run at half rate plays at its own
      } catch {
        return;
      }
    }
    contexts.made += 1;
    const player = new AmbientPlayer(ctx, STYLES[want.style], Math.floor(Math.random() * 2 ** 31), { volume: want.volume });
    const mine = { ctx, player, style: want.style, bars: 0, timer: 0 };
    const tick = () => {
      if (ctx.state !== 'running' || playing !== mine) return;
      let l = 1;
      try {
        l = Math.max(0, Math.min(2, Math.round(Number(level()) || 0)));
      } catch {
        // a flight that cannot say plays the middle
      }
      mine.bars += player.scheduleUntil(ctx.currentTime + LOOKAHEAD_SECONDS, l).length;
    };
    mine.timer = setInterval(tick, TICK_MS);
    mine.tick = tick;
    playing = mine;
    ctx.addEventListener('statechange', tell);
    ctx.resume().then(tick, () => {});
  }

  function end() {
    clearTimeout(holdTimer);
    if (!playing) return;
    const { ctx, player, timer } = playing;
    playing = null;
    clearInterval(timer);
    ctx.removeEventListener('statechange', tell);
    try {
      player.setVolume(0);
    } catch {
      // a context already closed
    }
    setTimeout(() => {
      try {
        player.stop();
      } catch {
        // nothing left to stop
      }
      ctx.close().then(
        () => {
          contexts.closed += 1;
        },
        () => {},
      );
    }, FADE_OUT_SECONDS * 1000);
  }

  // Brings what sounds in line with what is wanted.
  function follow() {
    clearTimeout(holdTimer);
    if (ended || !want.on || !unlocked) {
      end();
      return tell();
    }
    if (held) {
      // Fade, then stop the clock: a suspended context costs nothing, and the bars wait where they were.
      if (playing) {
        const mine = playing;
        mine.player.setVolume(0);
        holdTimer = setTimeout(() => {
          if (playing === mine && held) mine.ctx.suspend().catch(() => {});
        }, FADE_OUT_SECONDS * 1000);
      }
      return tell();
    }
    if (!playing) start();
    else {
      const mine = playing;
      mine.ctx.resume().then(() => {
        if (playing !== mine || held) return;
        mine.player.setVolume(want.volume);
        mine.tick();
      }, () => {});
    }
    tell();
  }

  return {
    state,
    /** The page may make sound now: call from a click. */
    unlock() {
      unlocked = true;
      follow();
    },
    /** The flight stopped (a pause, a hidden pane) or goes on. */
    hold(on) {
      if (held === !!on) return;
      held = !!on;
      follow();
    },
    setOn(on) {
      if (want.on === !!on) return;
      want.on = !!on;
      follow();
    },
    /** Another style fades this one out and starts the new one from its first bar; a pick while off turns it on. */
    setStyle(id) {
      const next = styleIn(id);
      const same = next === want.style;
      want.style = next;
      if (!want.on) want.on = true;
      else if (same) return tell();
      end();
      follow();
    },
    /** A volume change never turns it on. */
    setVolume(v) {
      const n = Math.max(0, Math.min(1, Number(v)));
      if (!Number.isFinite(n)) return;
      want.volume = n;
      if (playing && !held) playing.player.setVolume(n);
      tell();
    },
    /** The view is going away. */
    dispose() {
      ended = true;
      end();
      tell();
    },
  };
}
