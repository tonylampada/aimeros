// Notification sounds: short tones synthesized with WebAudio, played while the page is open.
// Events: an agent finished its turn (reply), is waiting on the user (blocked), stopped on an error (error),
// an `aimeros say` arrived (say), a schedule ran (run) or failed (fail). Settings are global with a per-space
// override, like themes: GET /api/settings → sounds, and spaces[].sounds in the state. Tests swap AM.sounds.player.
// Every sound that plays also shows a notice naming where it came from (features/notices.js), unless `toast` is off.
// A worker (`convs[].worker`: an agent started it and is still there to hear from it) plays nothing for its
// status; a `say` from it still does, the agent meant that one.
import { audioContext, primeAudio } from './speech.js';

export const SOUNDS = ['ding', 'ping', 'pop', 'chime', 'knock', 'soft'];
export const EVENTS = [
  ['reply', 'Reply arrived'],
  ['blocked', 'Waiting for you'],
  ['error', 'Agent error'],
  ['say', 'Highlighted message'],
  ['run', 'Schedule done'],
  ['fail', 'Schedule failed'],
];
const DEFAULTS = { on: false, volume: 0.6, toast: true, reply: 'ding', blocked: 'knock', error: 'soft', say: 'chime', run: 'pop', fail: 'soft' };
const GAP = 4000; // at most one sound per event type in this many ms

// One note: an oscillator through its own envelope into `out`.
function note(c, out, { type = 'sine', f, f2, at = 0, attack = 0.005, dur = 0.4, gain = 1 }) {
  const t = c.currentTime + 0.01 + at;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur * 0.6);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const VOICES = {
  ding: [{ f: 1318.5, dur: 0.7 }, { f: 2637, dur: 0.35, gain: 0.15 }],
  ping: [{ type: 'triangle', f: 1760, dur: 0.28, gain: 0.8 }],
  pop: [{ f: 620, f2: 180, dur: 0.14, attack: 0.003 }],
  chime: [{ f: 1046.5, dur: 0.5, gain: 0.7 }, { f: 1318.5, at: 0.12, dur: 0.7, gain: 0.7 }, { f: 1568, at: 0.24, dur: 0.9, gain: 0.5 }],
  knock: [{ type: 'triangle', f: 190, f2: 120, dur: 0.12, attack: 0.002 }, { type: 'triangle', f: 190, f2: 120, at: 0.16, dur: 0.12, attack: 0.002 }],
  soft: [{ f: 523.25, attack: 0.06, dur: 0.6, gain: 0.6 }, { f: 784, at: 0.09, attack: 0.06, dur: 0.7, gain: 0.4 }],
};

// Plays one sound now, through the page's shared AudioContext.
export function synth(name, volume = 0.6) {
  const notes = VOICES[name];
  const c = audioContext();
  if (!notes || !c || volume <= 0) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  const out = c.createGain();
  out.gain.value = 0.35 * volume;
  out.connect(c.destination);
  for (const n of notes) note(c, out, n);
}

export function mount(AM) {
  let global = { ...DEFAULTS };
  const last = {};                     // event → ms of the last sound
  const status = new Map();            // terminal address → last status seen
  const runs = new Map();              // schedule id → last run id seen
  const said = new Set();
  let primed = false;

  const sounds = AM.sounds = {
    player: synth,
    defaults: DEFAULTS,
    get global() { return global; },
    // A space's sounds: the global ones under its override.
    of(space) { return { ...global, ...(space && space.sounds) }; },
    // Plays `event` for the space with this id, unless sounds are off there, it is set to none, or it just played.
    // `note` says what the notice shows: {conv, text?} or {sched} (features/notices.js).
    play(event, spaceId, note) {
      const space = (AM.state.spaces || []).find((s) => s.id === spaceId) || null;
      const s = sounds.of(space);
      const name = s[event];
      if (!s.on || !name || name === 'none') return false;
      const now = Date.now();
      if (now - (last[event] || 0) < GAP) return false;
      last[event] = now;
      sounds.player(name, s.volume, event);
      if (note && s.toast !== false && AM.notices) AM.notices.show({ event, space: spaceId, ...note });
      return true;
    },
  };

  // iOS: the shared context starts only inside a tap. speech.js primes it once it exists; make it exist.
  const prime = () => { if (!primed && global.on) { primed = true; primeAudio(); } };
  for (const ev of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(ev, prime, { capture: true, passive: true });

  const update = (settings) => { if (settings && settings.sounds) global = { ...DEFAULTS, ...settings.sounds }; };
  AM.get('/api/settings').then(update).catch(() => {});
  AM.on('live', (m) => {
    if (m.type === 'settings') update(m.settings);
    else if (m.type === 'say' && m.say && !said.has(m.say.id)) {
      said.add(m.say.id);
      if (Date.now() - Date.parse(m.say.ts) < 60000) sounds.play('say', spaceOf(m.say.to), { conv: m.say.to, text: m.say.text });
    }
  });

  const spaceOf = (address) => (AM.state.spaces || []).find((s) => s.convs.some((c) => c.address === address))?.id || null;
  // The user is looking at this conversation: it is open, the page has focus, and on the phone the chat shows.
  const watching = (address) => address === AM.sel.conv && document.visibilityState === 'visible'
    && document.hasFocus() && document.body.dataset.m !== 'panes';

  let first = true;
  function check() {
    const st = AM.state;
    // A schedule's run tab finishing is not news: its result is (only a failure, unless the schedule says `always`).
    const runTerms = new Set();
    for (const s of st.schedules?.list || []) for (const r of s.runs || []) if (r.terminal) runTerms.add(r.terminal);
    for (const sp of st.spaces || []) {
      for (const c of sp.convs) {
        const was = status.get(c.address);
        status.set(c.address, c.status);
        if (first || was === c.status || c.worker) continue;
        if (c.status === 'blocked') sounds.play('blocked', sp.id, { conv: c.address });
        else if (c.status === 'error') { if (!watching(c.address)) sounds.play('error', sp.id, { conv: c.address }); }
        else if (was === 'working' && (c.status === 'done' || c.status === 'idle') && !watching(c.address) && !runTerms.has(c.address)) sounds.play('reply', sp.id, { conv: c.address });
      }
    }
    for (const s of st.schedules?.list || []) {
      const id = s.last && s.last.id;
      const was = runs.get(s.id);
      runs.set(s.id, id);
      if (first || !id || was === id || s.notify === 'never') continue;
      if (s.last.result === 'ok') { if (s.notify === 'always') sounds.play('run', s.space, { sched: s }); }
      else if (s.last.result === 'fail' || s.last.result === 'timeout') sounds.play('fail', s.space, { sched: s });
    }
    first = false;
  }
  AM.on('state', check);
  check();
}
