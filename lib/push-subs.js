// The devices that get push notifications: <AIMEROS_STATE>/push.json, one entry per device.
// A device is the id the page keeps in localStorage, so a new subscription from it replaces its old one.
const fs = require('fs');
const path = require('path');

const fail = (status, message) => Object.assign(new Error(message), { status });

function open(dir) {
  const file = path.join(dir, 'push.json');
  let subs = [];
  try { subs = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(subs)) subs = [];
  const save = () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(subs, null, 1), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  };
  return {
    list: () => subs,
    // sub is PushSubscription.toJSON(): { endpoint, keys: { p256dh, auth } }.
    // `paired` is the paired device that subscribed (lib/auth.js): revoking it ends its notifications too.
    add(sub, { device = '', label = '', paired = '' } = {}) {
      const { endpoint, keys } = sub || {};
      if (typeof endpoint !== 'string' || !/^https?:\/\//.test(endpoint)) throw fail(400, 'subscription needs an endpoint');
      if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') throw fail(400, 'subscription needs keys.p256dh and keys.auth');
      device = String(device).slice(0, 64);
      subs = subs.filter((s) => s.endpoint !== endpoint && !(device && s.device === device));
      subs.push({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, device, label: String(label).slice(0, 80), added: Date.now(), ...(paired ? { paired: String(paired) } : {}) });
      save();
      return subs.length;
    },
    revoked(paired) {
      const n = subs.length;
      subs = subs.filter((s) => !(s.paired && s.paired === paired));
      if (subs.length !== n) save();
      return n - subs.length;
    },
    remove(endpoint) {
      const n = subs.length;
      subs = subs.filter((s) => s.endpoint !== endpoint);
      if (subs.length !== n) save();
      return n - subs.length;
    },
  };
}

module.exports = { open };
