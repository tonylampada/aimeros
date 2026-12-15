// Push from a space (docs/notifications.md): one switch, global, with a per-space override. Default on.
const { merge: mergeIn } = require('./voice');

const schema = { on: (v) => typeof v === 'boolean' };
const defaults = () => ({ on: true });
const merge = (base, patch) => mergeIn(base || {}, patch, schema, 'push');
const global = (settings) => ({ ...defaults(), ...settings?.push });
// A space's effective switch: its override over the global one; `space` null is the global switch.
const of = (settings, space) => ({ ...global(settings), ...(space && space.push) });

module.exports = { schema, defaults, merge, global, of };
