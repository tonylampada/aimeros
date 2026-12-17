// Notification sounds: the settings' shape and checks. The page synthesizes and plays them (public/next/features/sounds.js).
const { merge } = require('./voice');

const SOUNDS = ['ding', 'ping', 'pop', 'chime', 'knock', 'soft'];
const EVENTS = ['reply', 'blocked', 'error', 'say', 'run', 'fail'];

// `toast`: each sound also shows a notice that names its conversation (features/notices.js).
const defaults = () => ({ on: false, volume: 0.6, toast: true, reply: 'ding', blocked: 'knock', error: 'soft', say: 'chime', run: 'pop', fail: 'soft' });

const sound = (v) => v === 'none' || SOUNDS.includes(v);
const schema = {
  on: (v) => typeof v === 'boolean',
  volume: (v) => Number.isFinite(v) && v >= 0 && v <= 1,
  toast: (v) => typeof v === 'boolean',
  ...Object.fromEntries(EVENTS.map((e) => [e, sound])),
};

// A partial patch onto base; throws {status: 400} on an unknown key or a bad value.
const mergeSounds = (base, patch) => merge(base || {}, patch, schema, 'sounds');

// The global sounds, older states without them filled with the defaults.
const global = (settings) => ({ ...defaults(), ...settings?.sounds });

module.exports = { SOUNDS, EVENTS, defaults, schema, mergeSounds, global };
