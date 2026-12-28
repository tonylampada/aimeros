// The only code that reads or writes the Herdr app's `herdr-app` document.
// The format is undocumented, so every write keeps what it does not understand.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Hc } = require('./hc');

const NAME = 'herdr-app';
const hex = () => crypto.randomBytes(16).toString('hex');

function create({ hc }) {
  const herdr = new EventEmitter();
  herdr.doc = { spaces: [] };
  herdr.version = 0;

  let closed = false;
  let restarted = false;

  // Versions only go up, so a slow read that lands after a newer write is dropped.
  // A core that came back may have started over: then the next read is taken as it is.
  function adopt(value, version) {
    if (restarted ? version === herdr.version : version <= herdr.version) return;
    restarted = false;
    herdr.doc = value && Array.isArray(value.spaces) ? value : { spaces: [] };
    herdr.version = version;
    herdr.emit('change', herdr.doc);
  }
  async function read() {
    const { value, version } = await hc.call('doc.get', { name: NAME });
    adopt(value, version);
  }
  const reread = () => read().catch((e) => console.error('herdr doc', e.message));

  // A subscribed `hc connect` line carries only notifications, so the subscription gets a line of its own.
  // The event has no value in it: any event means "read again".
  const events = new Hc({ onNotify: (method) => { if (method !== 'heartbeat') reread(); } });
  const subscribe = () => events.call('events.subscribe', { docs: [NAME] }).then(reread, () => {});
  events.onRestart = () => { if (!closed) { restarted = true; setTimeout(subscribe, 1500); } };
  subscribe();
  const timer = setInterval(reread, 15000);
  timer.unref();

  herdr.ready = read();
  herdr.ready.catch(() => {});

  herdr.mutate = async (fn) => {
    for (let i = 0; i < 5; i++) {
      const { value, version } = await hc.call('doc.get', { name: NAME });
      // A core that has never had the Herdr app on it has no doc yet: the first write makes it. A doc that is
      // there in a shape this does not know is left alone.
      if (value != null && !Array.isArray(value.spaces)) throw Object.assign(new Error('herdr-app has no spaces array'), { status: 409 });
      const doc = value == null ? { spaces: [] } : structuredClone(value);
      const out = await fn(doc);
      try {
        const r = await hc.call('doc.set', { name: NAME, value: doc, version });
        adopt(doc, r.version);
        return out;
      } catch (e) {
        if (!(e.data && e.data.kind === 'conflict')) throw e;
      }
    }
    throw Object.assign(new Error('herdr-app kept changing: try again'), { status: 409 });
  };

  herdr.newTab = (terminal) => {
    const id = `am-${crypto.randomUUID()}`;
    return { id, name: '', root: { id, type: 'row', children: [{ id: `p${hex()}`, type: 'block', content: { terminal } }] } };
  };

  // Tests end their process by closing this; the server never does.
  herdr.close = () => {
    closed = true;
    clearInterval(timer);
    events.proc.removeAllListeners('exit');
    events.proc.kill();
  };
  return herdr;
}

module.exports = { create };
