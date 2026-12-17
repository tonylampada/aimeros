// Push settings (docs/notifications.md): whether a space may push (global, with a per-space override, default on),
// and the automatic triggers (global only, default on): a conversation waiting for the user, a long turn that
// ended (`longMin` minutes or more), a schedule that failed, a usage limit past 90% (lib/usage.js).
const { merge: mergeIn } = require('./voice');

const bool = (v) => typeof v === 'boolean';
const schema = { on: bool, blocked: bool, long: bool, schedule: bool, usage: bool, longMin: (v) => Number.isInteger(v) && v >= 1 && v <= 120 };
const spaceSchema = { on: bool };
const defaults = () => ({ on: true, blocked: true, long: true, schedule: true, usage: true, longMin: 2 });
const merge = (base, patch) => mergeIn(base || {}, patch, schema, 'push');
// A space overrides only `on`.
const mergeSpace = (base, patch) => mergeIn(base || {}, patch, spaceSchema, 'push');
const global = (settings) => ({ ...defaults(), ...settings?.push });
// A space's effective settings: its override over the global ones; `space` null is the global switch.
const of = (settings, space) => ({ ...global(settings), ...(space && space.push && typeof space.push.on === 'boolean' && { on: space.push.on }) });

module.exports = { schema, defaults, merge, mergeSpace, global, of };
