// Push notifications: the Web Push encryption and VAPID header, the subscription store, the routes on a real
// server with a fake push service, and `aimeros notify`.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const webpush = require('../lib/webpush');
const subsStore = require('../lib/push-subs');
const { parse, format } = require('../lib/cli');
const { boot } = require('./helpers/core');

const BIN = path.join(__dirname, '..', 'bin', 'aimeros');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'am-push-'));

// A browser's side of a subscription: its key pair and auth secret, and RFC 8291 decryption.
function device(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  function decrypt(body) {
    const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen), sealed = body.subarray(21 + idlen);
    assert.equal(rs, 4096);
    const secret = ecdh.computeSecret(asPublic);
    const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    d.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
    assert.equal(plain[plain.length - 1], 2, 'last record delimiter');
    return JSON.parse(plain.subarray(0, -1).toString());
  }
  return { sub, decrypt };
}

// Checks the VAPID header against the server's public key and returns the JWT claims.
function checkVapid(header, publicKey) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.ok(m, header);
  assert.equal(m[2], publicKey);
  const [h, c, s] = m[1].split('.');
  const pub = Buffer.from(publicKey, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), 'signature');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  return JSON.parse(Buffer.from(c, 'base64url'));
}

// ---- lib/webpush ----
test('webpush: the keys are made once and kept; a message decrypts on the device', () => {
  const dir = tmp();
  try {
    const keys = webpush.vapid(dir);
    assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65);
    assert.equal(webpush.vapid(dir).publicKey, keys.publicKey);
    assert.equal(fs.statSync(path.join(dir, 'vapid.json')).mode & 0o777, 0o600);
    const d = device('https://push.example.com/abc');
    assert.deepEqual(d.decrypt(webpush.encrypt(JSON.stringify({ title: 'Olá', body: 'é 🚀' }), d.sub.keys)), { title: 'Olá', body: 'é 🚀' });
    const claims = checkVapid(webpush.authorization(keys, 'https://push.example.com/abc/def'), keys.publicKey);
    assert.equal(claims.aud, 'https://push.example.com');
    assert.equal(claims.sub, webpush.SUBJECT);
    assert.ok(!/@/.test(claims.sub), 'no personal email');
    assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('webpush: bad subscription keys are a 400', () => {
  assert.throws(() => webpush.encrypt('x', { p256dh: 'AAAA', auth: 'AAAA' }), { status: 400 });
});

// ---- lib/push-subs ----
test('push-subs: one entry per device and per endpoint, kept on disk', () => {
  const dir = tmp();
  try {
    const s = subsStore.open(dir);
    const keys = { p256dh: 'p', auth: 'a' };
    assert.equal(s.add({ endpoint: 'https://a/1', keys }, { device: 'phone' }), 1);
    assert.equal(s.add({ endpoint: 'https://a/2', keys }, { device: 'phone' }), 1, 'same device replaces');
    assert.equal(s.add({ endpoint: 'https://a/2', keys }, { device: 'other' }), 1, 'same endpoint replaces');
    assert.equal(s.add({ endpoint: 'https://a/3', keys }, { device: 'laptop' }), 2);
    assert.deepEqual(subsStore.open(dir).list().map((x) => x.endpoint), ['https://a/2', 'https://a/3']);
    assert.equal(s.remove('https://a/2'), 1);
    assert.equal(s.remove('https://a/2'), 0);
    assert.deepEqual(subsStore.open(dir).list().map((x) => x.endpoint), ['https://a/3']);
    assert.throws(() => s.add({ endpoint: 'nope', keys }), { status: 400 });
    assert.throws(() => s.add({ endpoint: 'https://a/4' }), { status: 400 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- CLI grammar ----
test('cli: notify defaults to the caller terminal; --title and --space', () => {
  assert.deepEqual(parse(['notify', 'build', 'done'], { HC_TERMINAL_ID: 't7' }), { verb: 'notify', method: 'POST', path: '/api/notify', body: { body: 'build done', terminal: 't7' } });
  assert.deepEqual(parse(['notify', 'x', '--title', 'CI', '--space', 'Export'], { HC_TERMINAL_ID: 't7' }).body, { body: 'x', title: 'CI', space: 'Export', terminal: 't7' });
  assert.deepEqual(parse(['notify', 'x'], {}).body, { body: 'x' });
  assert.ok(parse(['notify'], {}).usage);
  assert.deepEqual(format('notify', { sent: 2, failed: 0, removed: 1, devices: 2 }), { out: ['sent to 2 devices, 1 expired and removed'] });
  assert.equal(format('notify', { sent: 0, failed: 0, removed: 0, devices: 0 }).out.length, 0);
});

// ---- routes, on a real server, with a fake push service ----
test('routes: subscribe, notify, a gone device is dropped, foreign origins refused', async (t) => {
  const got = [];
  let gone = new Set();
  const svc = http.createServer((req, res) => {
    const b = []; req.on('data', (d) => b.push(d));
    req.on('end', () => {
      got.push({ url: req.url, headers: req.headers, body: Buffer.concat(b) });
      res.writeHead(gone.has(req.url) ? 410 : 201); res.end();
    });
  });
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${svc.address().port}`;
  const s = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  t.after(async () => { await s.stop(); svc.close(); });
  const sp = s.spaces[0], term = sp.tabs[0].terminal;

  const sw = await fetch(s.url + '/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);
  assert.match(sw.headers.get('cache-control'), /no-cache/);
  const src = await sw.text();
  assert.match(src, /'push'/);
  assert.doesNotMatch(src, /addEventListener\('fetch'|caches\./, 'the worker caches nothing');

  const { key, devices } = await s.get('/api/push/key');
  assert.equal(devices, 0);
  assert.equal(Buffer.from(key, 'base64url').length, 65);

  // An empty list: nothing sent, still a 200.
  assert.deepEqual((({ sent, devices }) => ({ sent, devices }))(await s.api('/api/notify', { body: 'hi' })), { sent: 0, devices: 0 });

  const phone = device(base + '/phone'), laptop = device(base + '/laptop');
  assert.deepEqual(await s.api('/api/push/subscribe', { subscription: phone.sub, device: 'p' }), { devices: 1 });
  assert.deepEqual(await s.api('/api/push/subscribe', { subscription: laptop.sub, device: 'l' }), { devices: 2 });
  await assert.rejects(s.api('/api/push/subscribe', { subscription: { endpoint: 'x' } }), { status: 400 });

  // A foreign page may not subscribe or notify.
  for (const p of ['/api/push/subscribe', '/api/notify', '/api/push/unsubscribe']) {
    const r = await fetch(s.url + p, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ body: 'x' }) });
    assert.equal(r.status, 403, p);
  }
  await assert.rejects(s.api('/api/notify', {}), { status: 400 });

  const r = await s.api('/api/notify', { body: 'Build   done', terminal: term });
  assert.equal(r.sent, 2);
  assert.equal(r.url, `/#/s/${encodeURIComponent(sp.id)}/${term}`);
  assert.equal(got.length, 2);
  const msg = got.find((g) => g.url === '/phone');
  assert.equal(msg.headers['content-encoding'], 'aes128gcm');
  assert.ok(Number(msg.headers.ttl) > 0);
  assert.equal(checkVapid(msg.headers.authorization, key).aud, base);
  const payload = phone.decrypt(msg.body);
  assert.equal(payload.body, 'Build done');
  assert.equal(payload.url, r.url);
  assert.equal(payload.space, sp.id);
  assert.equal(payload.terminal, term);
  assert.match(payload.title, /Export/);

  // --title, a named space, and one device only (Settings' test button).
  got.length = 0;
  const one = await s.api('/api/notify', { body: 'x', title: 'CI', space: 'Export', endpoint: laptop.sub.endpoint });
  assert.equal(one.sent, 1);
  assert.equal(got.length, 1);
  assert.deepEqual((({ title, url }) => ({ title, url }))(laptop.decrypt(got[0].body)), { title: 'CI', url: `/#/s/${encodeURIComponent(sp.id)}` });
  await assert.rejects(s.api('/api/notify', { body: 'x', space: 'Nope' }), { status: 404 });
  await assert.rejects(s.api('/api/notify', { body: 'x', endpoint: base + '/unknown' }), { status: 404 });

  // A push service that answers 410 has dropped the device: so do we.
  gone = new Set(['/laptop']);
  const r2 = await s.api('/api/notify', { body: 'again' });
  assert.deepEqual((({ sent, removed, devices }) => ({ sent, removed, devices }))(r2), { sent: 1, removed: 1, devices: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.stateDir, 'push.json'))).map((x) => x.endpoint), [phone.sub.endpoint]);

  // The CLI: the caller's own terminal and space by default.
  got.length = 0;
  const out = await new Promise((ok) => execFile(BIN, ['notify', 'from', 'the', 'cli', '--title', 'T'], { env: { ...s.env, HC_TERMINAL_ID: term } }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.stdout.trim(), 'sent to 1 device');
  assert.deepEqual((({ title, body, terminal }) => ({ title, body, terminal }))(phone.decrypt(got[0].body)), { title: 'T', body: 'from the cli', terminal: term });

  assert.deepEqual(await s.api('/api/push/unsubscribe', { endpoint: phone.sub.endpoint }), { removed: 1, devices: 0 });
});

test('a muted space sends no push and says so; a notify with no space, and Settings\' test, still go', async (t) => {
  const got = [];
  const svc = http.createServer((req, res) => { req.resume(); req.on('end', () => { got.push(req.url); res.writeHead(201); res.end(); }); });
  await new Promise((r) => svc.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${svc.address().port}`;
  const s = await boot({ spaces: [{ name: 'Quiet', tabs: 1 }, { name: 'Loud', tabs: 1 }] });
  t.after(async () => { await s.stop(); svc.close(); });
  const [quiet, loud] = s.spaces;
  const term = quiet.tabs[0].terminal;
  const phone = device(base + '/phone');
  await s.api('/api/push/subscribe', { subscription: phone.sub, device: 'p' });
  const patch = (p, body) => fetch(s.url + p, { method: 'PATCH', body: JSON.stringify(body) }).then((r) => r.json());

  assert.deepEqual(await patch('/api/space/push', { space: quiet.id, push: { on: false } }), { space: quiet.id, push: { on: false } });
  assert.equal((await s.get('/api/settings?space=' + quiet.id)).push.on, false);
  assert.deepEqual((await s.get('/api/settings')).push, { on: true, blocked: true, long: true, schedule: true, usage: true, longMin: 2 });
  assert.equal((await patch('/api/space/push', { space: quiet.id, push: { long: false } })).error, 'unknown setting push.long', 'a space overrides only on');
  assert.deepEqual((await s.get('/api/state')).spaces.find((x) => x.id === quiet.id).push, { on: false });

  const muted = await s.api('/api/notify', { body: 'x', terminal: term });
  assert.deepEqual((({ sent, muted }) => ({ sent, muted }))(muted), { sent: 0, muted: true });
  assert.equal((await s.api('/api/notify', { body: 'x', space: 'Quiet' })).muted, true);
  assert.equal(got.length, 0);
  assert.equal((await s.api('/api/notify', { body: 'x' })).sent, 1, 'no space: not affected');
  assert.equal((await s.api('/api/notify', { body: 'x', space: loud.id })).sent, 1);
  assert.equal((await s.api('/api/notify', { body: 'x', space: quiet.id, endpoint: phone.sub.endpoint })).sent, 1, 'the test button');

  // The CLI from the muted space: nothing on stdout, why on stderr.
  const run = (...args) => new Promise((ok) => execFile(BIN, args, { env: { ...s.env, HC_TERMINAL_ID: term } }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));
  got.length = 0;
  const out = await run('notify', 'done');
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.stdout, '');
  assert.match(out.stderr, /muted for this space/);
  assert.equal(got.length, 0);

  // The global switch off: spaces that inherit it are muted, a space turned on keeps sending.
  assert.equal((await run('settings', 'set', '--global', 'push.on', 'false')).code, 0);
  assert.equal((await s.api('/api/notify', { body: 'x', space: loud.id })).muted, true);
  assert.equal((await s.api('/api/notify', { body: 'x' })).sent, 1);
  assert.equal((await run('settings', 'set', 'push.on', 'true')).code, 0);
  assert.equal((await s.api('/api/notify', { body: 'x', terminal: term })).sent, 1);
  assert.equal((await run('settings', 'set', 'push.on', 'null')).code, 0);
  assert.equal((await s.get('/api/state')).spaces.find((x) => x.id === quiet.id).push, null);
  assert.equal((await s.api('/api/notify', { body: 'x', terminal: term })).muted, true);
  assert.equal((await fetch(s.url + '/api/space/push', { method: 'PATCH', body: JSON.stringify({ space: quiet.id, push: { on: 'no' } }) })).status, 400);
});

test('cli: push.on per space and globally', () => {
  const env = { HC_TERMINAL_ID: 't1' };
  assert.deepEqual((({ path, body }) => ({ path, body }))(parse(['settings', 'set', 'push.on', 'false'], env)), { path: '/api/space/push', body: { terminal: 't1', push: { on: false } } });
  assert.deepEqual(parse(['settings', 'set', 'push.on', 'null'], env).body.push, { on: null });
  assert.deepEqual(parse(['settings', 'set', '--space', 'X', 'push', 'null'], env).body, { space: 'X', push: null });
  assert.deepEqual(parse(['settings', 'set', '--global', 'push.on', 'off'], env).body, { push: { on: false } });
  assert.ok(parse(['settings', 'set', 'push.on', 'false', 'sounds.on', 'true'], env).usage);
  assert.deepEqual(format('notify', { sent: 0, muted: true, devices: 1 }).out, []);
});
