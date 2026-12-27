// Push notifications: the service worker, the devices' subscriptions, and POST /api/notify (docs/notifications.md).
const fs = require('fs');
const path = require('path');
const webpush = require('../webpush');
const subsStore = require('../push-subs');
const push = require('../push');

const fail = (status, message) => Object.assign(new Error(message), { status });
const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

module.exports = (ctx) => {
  let keys = null;
  const vapid = () => (keys ||= webpush.vapid(ctx.STATE));
  const subs = subsStore.open(ctx.STATE);
  const subject = process.env.AIMEROS_VAPID_SUBJECT || webpush.SUBJECT;

  // At the root, so its scope is the whole app. It caches nothing: it only shows pushes and opens them.
  ctx.route('GET', '/sw.js', ({ res }) => {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache', 'service-worker-allowed': '/' });
    res.end(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js')));
  });

  ctx.route('GET', '/api/push/key', () => ({ key: vapid().publicKey, devices: subs.list().length }));
  ctx.route('POST', '/api/push/subscribe', ({ body, req }) => ({ devices: subs.add(body.subscription, { device: body.device, label: body.label, paired: req.device && req.device.kind === 'device' ? req.device.id : '' }) }));
  // A revoked device stops being told things: what it subscribed with is dropped.
  if (ctx.auth) ctx.auth.on('revoke', (id) => subs.revoked(id));
  ctx.route('POST', '/api/push/unsubscribe', ({ body }) => {
    if (typeof body.endpoint !== 'string') throw fail(400, 'unsubscribe needs an endpoint');
    return { removed: subs.remove(body.endpoint), devices: subs.list().length };
  });

  // {title?, body, terminal?, space?, url?, endpoint?}: to every device, or to the one endpoint (Settings' test).
  // Also ctx.notify(body), for the automatic pushes (lib/routes/push-auto.js).
  ctx.notify = notify;
  ctx.route('POST', '/api/notify', ({ body }) => notify(body));
  async function notify(body) {
    const text = line(body.body, 1000);
    if (!text) throw fail(400, 'notify needs a body');
    const terminal = typeof body.terminal === 'string' ? body.terminal : '';
    const space = body.space ? ctx.spaceFor({ space: body.space })
      : terminal ? ctx.model.state().spaces.find((s) => s.id === ctx.model.spaceOf(terminal)) || null : null;
    // The conversation only when it sits in that space; a loose terminal opens as "-".
    const conv = terminal && (space ? space.convs.find((c) => c.address === terminal) : ctx.model.state().loose.find((c) => c.address === terminal));
    const url = typeof body.url === 'string' && body.url ? body.url
      : space || conv ? `/#/s/${space ? encodeURIComponent(space.id) : '-'}${conv ? '/' + encodeURIComponent(conv.address) : ''}` : '/';
    const title = line(body.title, 120) || [space && space.name, conv && conv.title].filter(Boolean).join(' · ') || 'AimerOS';
    // The tag: a new push for the same conversation (or space) replaces the one still showing.
    const payload = { title, body: text, url, space: space ? space.id : null, terminal: conv ? conv.address : null, tag: conv ? conv.address : space ? space.id : null };

    // A space muted in Settings (or by the global switch it inherits) sends nothing; Settings' test still goes through.
    if (space && !body.endpoint && !push.of(ctx.store.state.settings, space).on) {
      return { sent: 0, failed: 0, removed: 0, muted: true, devices: subs.list().length, title, url };
    }
    let targets = subs.list();
    if (body.endpoint) {
      targets = targets.filter((s) => s.endpoint === body.endpoint);
      if (!targets.length) throw fail(404, 'this device is not subscribed');
    }
    const results = await Promise.all(targets.map(async (s) => {
      try {
        const r = await webpush.send(vapid(), s, payload, { subject });
        if (r.status === 404 || r.status === 410) { subs.remove(s.endpoint); return 'gone'; }
        if (r.status >= 200 && r.status < 300) return 'sent';
        console.error('push', new URL(s.endpoint).host, r.status, r.text);
        return 'failed';
      } catch (e) {
        console.error('push', new URL(s.endpoint).host, e.message);
        return 'failed';
      }
    }));
    const count = (k) => results.filter((r) => r === k).length;
    return { sent: count('sent'), failed: count('failed'), removed: count('gone'), devices: subs.list().length, title, url };
  }
};
