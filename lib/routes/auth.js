// Pairing over HTTP (lib/auth.js, lib/gate.js; docs/internals.md, "Pairing"): a code becomes a device's key,
// a paired device makes a code for another, and the devices are listed, renamed and revoked. server.js has
// already said who is asking (`req.device`); only /api/auth/me and /api/auth/claim answer a stranger.
const gate = require('../gate');
const qr = require('../qr');

const fail = (status, message) => Object.assign(new Error(message), { status });

module.exports = (ctx) => {
  const { auth } = ctx;
  if (!auth) return; // the loader mounted bare (tests): nothing to guard

  const mine = (req) => req.device || null;
  ctx.route('GET', '/api/auth/me', ({ req }) => ({ auth: auth.off ? 'off' : 'on', paired: !!mine(req), device: mine(req) }));

  // { code, name? } → the device, and its key as a cookie. `as: "key"` answers the key instead, for a program
  // that keeps it itself (the browser extension, a script).
  ctx.route('POST', '/api/auth/claim', ({ body, req, res }) => {
    // Wrong codes from the network and wrong codes typed on this machine are counted apart.
    const bucket = gate.loopback(gate.address(req)) && !gate.forwarded(req) ? 'local' : 'remote';
    let got;
    try { got = auth.claim(body.code, { ua: req.headers['user-agent'], name: body.name, bucket }); }
    catch (e) {
      if (!e.status) throw e;
      res.writeHead(e.status, { 'content-type': 'application/json', ...(e.retry ? { 'retry-after': String(e.retry) } : {}) });
      return res.end(JSON.stringify({ error: e.message, retry: e.retry || 0 }));
    }
    if (body.as === 'key') return got;
    res.setHeader('set-cookie', gate.cookie(req, got.key));
    return { device: got.device };
  });

  // A code for one more device, with the link that carries it and that link as a QR code. The link is made
  // with the address given (`base`), else the one this browser uses, else the last one a paired browser used.
  ctx.route('POST', '/api/auth/pair', ({ body, req }) => {
    let base = null;
    if (typeof body.base === 'string' && body.base) {
      try { const u = new URL(body.base); if (!/^https?:$/.test(u.protocol)) throw 0; base = u.origin; } catch { throw fail(400, 'base: an http or https address'); }
    }
    const local = `http://localhost:${ctx.PORT || 7330}`;
    if (!base) base = body.local ? local : (gate.keyOf(req).how === 'cookie' && gate.originOf(req)) || auth.origin() || local;
    const who = mine(req);
    const { code, expires } = auth.newCode(who ? `"${who.name}"` : 'someone');
    const url = `${base}/pair#${code}`;
    return { code, expires, seconds: Math.round((expires - Date.now()) / 1000), url, qr: qr.encode(url).map((row) => row.map((d) => (d ? '1' : '0')).join('')) };
  });

  ctx.route('GET', '/api/auth/devices', ({ req }) => ({ auth: auth.off ? 'off' : 'on', current: mine(req) ? mine(req).id : null, devices: auth.devices() }));
  ctx.route('POST', '/api/auth/rename', ({ body }) => auth.rename(String(body.id || ''), body.name));
  // A revoked device loses what it has under way at once (server.js), this answer included when it revokes
  // itself: then the answer goes out first.
  ctx.route('POST', '/api/auth/revoke', ({ body, req, res }) => {
    const id = String(body.id || ''), d = mine(req);
    if (!d || d.id !== id) return auth.revoke(id);
    const self = auth.devices().find((x) => x.id === id);
    if (!self || self.kind !== 'device') return auth.revoke(id); // refused, with its reason
    res.once('finish', () => { try { auth.revoke(id); } catch {} });
    return self;
  });
  // This device forgets its key, and the server forgets the device.
  ctx.route('POST', '/api/auth/signout', ({ req, res }) => {
    const d = mine(req);
    if (d && d.kind === 'device') res.once('finish', () => { try { auth.revoke(d.id); } catch {} });
    res.setHeader('set-cookie', gate.cookie(req, null));
    return { ok: true };
  });

  // The signature that opens a plugin's view or a pane's page in a sandboxed frame, for the device asking.
  // A request that itself came in by a signature is not given another.
  ctx.route('GET', '/api/auth/view', ({ url, req }) => {
    const scope = url.searchParams.get('scope') || '';
    if (!gate.SCOPE.test(scope)) throw fail(400, 'scope: plugin:<id> or pane:<id>');
    const d = mine(req);
    if (!d || req.view) throw fail(403, 'only a paired device is given a signature');
    return { scope, token: auth.viewToken(d.id, scope) };
  });
};
