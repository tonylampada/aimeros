// Who may use this AimerOS (docs/internals.md, "Pairing"). A device holds a long random key; the server keeps
// only its hash, a name and two dates. A key is given once, for a pairing code: six digits, good for five
// minutes and for one device, made on this machine (`aimeros pair`) or by a device that is already paired.
// This machine's own programs (the CLI, agents) hold a key of their own, in <state>/local.key.
// A plugin's view, which is a sandboxed frame and so carries no cookie, is opened with a signature in its
// address: HMAC(secret, device + plugin). Nothing is stored for it: it holds while the device is paired.
// AIMEROS_AUTH=off turns all of it off.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const CODE_TTL = 5 * 60 * 1000;
const CODES_MAX = 8;          // codes that may wait at a time
const FREE_FAILS = 5;         // wrong codes before the first wait
const LOCK_FIRST = 30 * 1000; // then 30 s, doubling with each wrong code,
const LOCK_MAX = 15 * 60 * 1000; // up to 15 minutes; a quiet 15 minutes forgets them
const SEEN_EVERY = 60 * 1000;
const NAME_MAX = 60;
const LOCAL = 'local';

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

// "iPhone · Safari", from a User-Agent. What it cannot tell is left out.
function nameFor(ua) {
  ua = String(ua || '');
  const what = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /CrOS/.test(ua) ? 'Chromebook' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux|X11/.test(ua) ? 'Linux' : '';
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari'
    // A web view inside an app (the AimerOS iPhone app) names WebKit and no browser.
    : /AppleWebKit\//.test(ua) && /iPhone|iPad/.test(ua) ? 'App' : '';
  return [what, browser].filter(Boolean).join(' · ') || 'Device';
}

function open(dir, { off = process.env.AIMEROS_AUTH === 'off', now = Date.now, log = (m) => console.log(m) } = {}) {
  const file = path.join(dir, 'auth.json');
  const keyFile = path.join(dir, 'local.key');
  const auth = new EventEmitter();
  let state = { secret: null, devices: [], origin: null };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') log(`auth: ${file} could not be read (${e.message}): starting with no device`); }
  if (!Array.isArray(state.devices)) state.devices = [];
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer); saveTimer = null;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const saveSoon = () => { if (!saveTimer) { saveTimer = setTimeout(save, 5000); saveTimer.unref(); } };
  let dirty = false;
  if (!state.secret) { state.secret = crypto.randomBytes(32).toString('hex'); dirty = true; }

  // This machine's key: made on the first start, and again if its file is gone or is not the one known here.
  let localKey = null;
  try { localKey = fs.readFileSync(keyFile, 'utf8').trim() || null; } catch {}
  let local = state.devices.find((d) => d.id === LOCAL);
  if (!localKey || !local || local.hash !== sha(localKey)) {
    localKey = crypto.randomBytes(32).toString('base64url');
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(keyFile, { force: true }); // a new file, so the mode below is the one it has
    fs.writeFileSync(keyFile, localKey + '\n', { mode: 0o600 });
    state.devices = state.devices.filter((d) => d.id !== LOCAL);
    local = { id: LOCAL, kind: 'local', hash: sha(localKey), name: 'This machine (CLI and agents)', created: now(), seen: null };
    state.devices.unshift(local);
    dirty = true;
  }
  if (dirty) save();
  const byHash = () => new Map(state.devices.map((d) => [d.hash, d]));
  let index = byHash();
  const pub = (d) => ({ id: d.id, name: d.name, kind: d.kind || 'device', created: d.created, seen: d.seen || null });
  const OFF = { id: 'off', name: '', kind: 'off', created: null, seen: null };

  // ---- pairing codes: in memory only, so a restart ends them ----
  const codes = new Map(); // code -> { expires, by }
  const buckets = new Map(); // who is trying ('local' or 'remote') -> { fails, until, last }
  const prune = () => { for (const [c, v] of codes) if (v.expires <= now()) codes.delete(c); };
  auth.newCode = (by = 'someone', { quiet = false } = {}) => {
    prune();
    while (codes.size >= CODES_MAX) codes.delete(codes.keys().next().value);
    let code;
    do { code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); } while (codes.has(code));
    const expires = now() + CODE_TTL;
    codes.set(code, { expires, by });
    if (!quiet) log(`auth: a pairing code was made by ${by}, good for 5 minutes`);
    return { code, expires };
  };
  // → { key, device }. `bucket` says who is trying, so wrong codes from the network cannot lock out this machine.
  auth.claim = (code, { ua = '', name = '', bucket = 'remote' } = {}) => {
    let b = buckets.get(bucket);
    if (!b || now() - b.last > LOCK_MAX) buckets.set(bucket, (b = { fails: 0, until: 0, last: now() }));
    if (now() < b.until) {
      const retry = Math.ceil((b.until - now()) / 1000);
      throw fail(429, `Too many wrong codes. Try again in ${retry < 90 ? retry + ' seconds' : Math.ceil(retry / 60) + ' minutes'}.`, { retry });
    }
    prune();
    const digits = String(code == null ? '' : code).replace(/\D/g, '');
    const hit = digits.length === 6 ? codes.get(digits) : null;
    if (!hit) {
      b.fails++; b.last = now();
      if (b.fails >= FREE_FAILS) b.until = now() + Math.min(LOCK_FIRST * 2 ** (b.fails - FREE_FAILS), LOCK_MAX);
      log(`auth: a wrong pairing code (${bucket}, ${b.fails} in a row${b.until > now() ? `, locked for ${Math.round((b.until - now()) / 1000)} s` : ''})`);
      throw fail(401, 'That code is wrong or has expired.', b.until > now() ? { retry: Math.ceil((b.until - now()) / 1000) } : {});
    }
    codes.delete(digits); // once
    buckets.delete(bucket);
    const key = crypto.randomBytes(32).toString('base64url');
    const device = { id: crypto.randomBytes(8).toString('hex'), kind: 'device', hash: sha(key), name: cleanName(name) || nameFor(ua), created: now(), seen: now() };
    state.devices.push(device);
    index = byHash();
    save();
    log(`auth: paired "${device.name}" (${device.id}), with a code made by ${hit.by}`);
    auth.emit('change');
    return { key, device: pub(device) };
  };

  // ---- devices ----
  auth.off = !!off;
  auth.localKeyFile = keyFile;
  // The device a key belongs to, or null. With pairing off, everybody is the same nobody.
  auth.check = (key) => {
    if (off) return OFF;
    const d = typeof key === 'string' && key ? index.get(sha(key)) : null;
    if (!d) return null;
    if (!d.seen || now() - d.seen > SEEN_EVERY) { d.seen = now(); saveSoon(); }
    return pub(d);
  };
  auth.devices = () => state.devices.map(pub);
  auth.rename = (id, name) => {
    const d = state.devices.find((x) => x.id === id);
    if (!d) throw fail(404, 'no such device');
    const clean = cleanName(name);
    if (!clean) throw fail(400, 'a device needs a name');
    d.name = clean;
    save();
    auth.emit('change');
    return pub(d);
  };
  auth.revoke = (id) => {
    const d = state.devices.find((x) => x.id === id);
    if (!d) throw fail(404, 'no such device');
    if (d.id === LOCAL) throw fail(400, 'this machine\'s own key is not revoked: delete its file and restart AimerOS for a new one');
    state.devices = state.devices.filter((x) => x !== d);
    index = byHash();
    save();
    log(`auth: revoked "${d.name}" (${d.id})`);
    auth.emit('revoke', d.id);
    auth.emit('change');
    return pub(d);
  };

  // ---- a plugin's view: the signature in its address ----
  const mac = (device, plugin) => crypto.createHmac('sha256', state.secret).update(`${device}\n${plugin}`).digest('base64url');
  auth.viewToken = (device, plugin) => (off ? 'open' : `${device}.${mac(device, plugin)}`);
  // The device a view's token was made for, when it is still paired and the token is this plugin's.
  auth.viewCheck = (token, plugin) => {
    if (off) return OFF;
    const at = String(token || '').indexOf('.');
    if (at < 1) return null;
    const id = token.slice(0, at), d = state.devices.find((x) => x.id === id);
    if (!d) return null;
    const got = Buffer.from(token.slice(at + 1)), want = Buffer.from(mac(id, plugin));
    return got.length === want.length && crypto.timingSafeEqual(got, want) ? pub(d) : null;
  };

  // ---- the address a paired browser uses, for the link `aimeros pair` prints ----
  auth.noteOrigin = (origin) => { if (origin && origin !== state.origin) { state.origin = origin; saveSoon(); } };
  auth.origin = () => (process.env.AIMEROS_PUBLIC_URL || state.origin || '').replace(/\/+$/, '') || null;
  auth.flush = () => { if (saveTimer) save(); };
  return auth;
}

module.exports = { open, nameFor, CODE_TTL, LOCAL };
