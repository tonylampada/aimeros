// Web Push with VAPID, no dependency: RFC 8291 (aes128gcm message encryption) and RFC 8292 (VAPID).
// The keys are made on first use and kept in <AIMEROS_STATE>/vapid.json; they never leave this machine.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const SUBJECT = 'https://github.com/tonylampada/aimeros';

// The VAPID key pair: { publicKey: the 65-byte point as base64url (what the browser's applicationServerKey takes), key: KeyObject }.
function vapid(dir) {
  const file = path.join(dir, 'vapid.json');
  let jwk;
  try { jwk = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!jwk || !jwk.d) {
    jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  return { key, publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])) };
}

// The Authorization header for one push service (its origin is the JWT's audience).
function authorization(keys, endpoint, subject = SUBJECT, now = Date.now()) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: keys.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

// RFC 8291: one aes128gcm record for the subscription's keys ({p256dh, auth}, base64url).
function encrypt(payload, { p256dh, auth }, { salt = crypto.randomBytes(16), ecdh } = {}) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw Object.assign(new Error('bad subscription keys'), { status: 400 });
  if (!ecdh) { ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); }
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(authSecret, secret), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const gcm = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([gcm.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), gcm.final(), gcm.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, sealed]);
}

// Sends one message. Resolves to the push service's status (201 is delivered; 404 and 410 mean the subscription is gone).
async function send(keys, sub, payload, { ttl = 24 * 3600, urgency = 'high', subject, timeout = 10000 } = {}) {
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      authorization: authorization(keys, sub.endpoint, subject),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(ttl),
      urgency,
    },
    body: encrypt(JSON.stringify(payload), sub.keys),
    signal: AbortSignal.timeout(timeout),
  });
  const text = res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200);
  return { status: res.status, text };
}

module.exports = { vapid, authorization, encrypt, send, SUBJECT };
