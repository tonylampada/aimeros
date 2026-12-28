// Pairing (lib/auth.js, lib/gate.js, lib/routes/auth.js; docs/internals.md "Pairing"): who gets in, by what, and
// what a signature in a view's address opens. The keys, codes and addresses here are all made up by the test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const WebSocket = require('ws');
const { boot } = require('./helpers/core');
const authLib = require('../lib/auth');
const gate = require('../lib/gate');
const qr = require('../lib/qr');
const { parse, format } = require('../lib/cli');

const BIN = path.join(__dirname, '..', 'bin', 'aimeros');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'am-auth-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const status = (fn) => { try { fn(); return 200; } catch (e) { return e.status || 500; } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// ---------- lib/auth.js, with a clock of the test's own ----------
function scratch(opts = {}) {
  const dir = tmp(), log = [];
  let at = 1_800_000_000_000;
  const open = () => authLib.open(dir, { off: false, now: () => at, log: (m) => log.push(m), ...opts });
  return { dir, log, open, auth: open(), tick: (ms) => { at += ms; }, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('this machine\'s key: a file only its user reads, kept across restarts, and only its hash is stored', () => {
  const s = scratch();
  try {
    const file = path.join(s.dir, 'local.key'), key = fs.readFileSync(file, 'utf8').trim();
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.join(s.dir, 'auth.json')).mode & 0o777, 0o600);
    assert.ok(Buffer.from(key, 'base64url').length >= 32, 'at least 256 bits');
    assert.deepStrictEqual([s.auth.check(key).id, s.auth.check(key).kind], ['local', 'local']);
    assert.ok(!fs.readFileSync(path.join(s.dir, 'auth.json'), 'utf8').includes(key), 'the key itself is not in the state');
    assert.strictEqual(fs.readFileSync(file, 'utf8').trim(), key, 'the same key');
    assert.strictEqual(s.open().check(key).id, 'local', 'after a restart too');
    // The file is gone: a new key is made, and the old one opens nothing.
    fs.rmSync(file);
    const again = s.open(), fresh = fs.readFileSync(file, 'utf8').trim();
    assert.notStrictEqual(fresh, key);
    assert.deepStrictEqual([again.check(key), again.check(fresh).id], [null, 'local']);
    assert.strictEqual(status(() => again.revoke('local')), 400, 'it is not revoked like a device');
  } finally { s.done(); }
});

test('a code pairs one device, once, for five minutes; the key is long and only its hash is kept', () => {
  const s = scratch();
  try {
    const { code, expires } = s.auth.newCode('a test');
    assert.match(code, /^\d{6}$/);
    assert.strictEqual(expires - 1_800_000_000_000, 5 * 60 * 1000);
    const { key, device } = s.auth.claim(code, { ua: IPHONE });
    assert.ok(Buffer.from(key, 'base64url').length >= 32);
    assert.deepStrictEqual([device.name, device.kind], ['iPhone · Safari', 'device']);
    assert.strictEqual(s.auth.check(key).id, device.id);
    assert.strictEqual(s.auth.check(key + 'x'), null);
    assert.strictEqual(s.auth.check(''), null);
    const stored = fs.readFileSync(path.join(s.dir, 'auth.json'), 'utf8');
    assert.ok(!stored.includes(key) && !stored.includes(code));
    assert.strictEqual(status(() => s.auth.claim(code)), 401, 'a code is good once');
    assert.strictEqual(s.open().check(key).id, device.id, 'the device stays paired across a restart');

    const late = s.auth.newCode('a test').code;
    s.tick(5 * 60 * 1000 + 1);
    assert.strictEqual(status(() => s.auth.claim(late)), 401, 'and for five minutes');
    const typed = s.auth.newCode('a test').code;
    assert.ok(s.auth.claim(`${typed.slice(0, 3)} ${typed.slice(3)}`, { name: '  Kitchen   tablet ' }).device.name === 'Kitchen tablet', 'typed with its space, and a name of the user\'s');
    // Nothing secret is logged: not a code, not a key.
    assert.ok(s.log.length >= 4 && !s.log.some((l) => l.includes(code) || l.includes(late) || l.includes(typed) || l.includes(key)), s.log.join('\n'));
  } finally { s.done(); }
});

test('wrong codes: five are free, then a wait that doubles; the network\'s wrong codes do not lock this machine out', () => {
  const s = scratch();
  try {
    const good = s.auth.newCode('a test').code;
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) assert.strictEqual(status(() => s.auth.claim(wrong, { bucket: 'remote' })), 401);
    let fifth = null;
    try { s.auth.claim(wrong, { bucket: 'remote' }); } catch (e) { fifth = e; }
    assert.deepStrictEqual([fifth.status, fifth.retry], [401, 30], 'the fifth starts the wait');
    let locked = null;
    try { s.auth.claim(good, { bucket: 'remote' }); } catch (e) { locked = e; }
    assert.deepStrictEqual([locked.status, locked.retry], [429, 30], 'the right code waits too');
    s.tick(30 * 1000);
    assert.strictEqual(status(() => s.auth.claim(wrong, { bucket: 'remote' })), 401);
    let again = null;
    try { s.auth.claim(good, { bucket: 'remote' }); } catch (e) { again = e; }
    assert.deepStrictEqual([again.status, again.retry], [429, 60], 'the next wrong one doubles it');
    // The same code, typed on this machine: not held back by what the network did.
    assert.ok(s.auth.claim(good, { bucket: 'local' }).key);
    // A long quiet forgets the wrong ones.
    s.tick(16 * 60 * 1000);
    const next = s.auth.newCode('a test').code;
    assert.ok(s.auth.claim(next, { bucket: 'remote' }).key);
  } finally { s.done(); }
});

test('a device is named from its browser, renamed, and revoked', () => {
  assert.strictEqual(authLib.nameFor(IPHONE), 'iPhone · Safari');
  assert.strictEqual(authLib.nameFor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'), 'iPhone · App');
  assert.strictEqual(authLib.nameFor('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'), 'Mac · Chrome');
  assert.strictEqual(authLib.nameFor('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'), 'Linux · Firefox');
  assert.strictEqual(authLib.nameFor('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'), 'Android · Chrome');
  assert.strictEqual(authLib.nameFor('node'), 'Device');
  const s = scratch();
  try {
    const seen = [];
    s.auth.on('revoke', (id) => seen.push(id));
    const { key, device } = s.auth.claim(s.auth.newCode('t').code, { ua: IPHONE });
    assert.strictEqual(s.auth.rename(device.id, 'Tony\u0000\'s   phone').name, 'Tony \'s phone');
    assert.strictEqual(status(() => s.auth.rename(device.id, '   ')), 400);
    assert.strictEqual(status(() => s.auth.rename('nobody', 'x')), 404);
    assert.deepStrictEqual(s.auth.devices().map((d) => d.id), ['local', device.id]);
    assert.ok(!('hash' in s.auth.devices()[1]), 'a hash is not handed out');
    s.auth.revoke(device.id);
    assert.deepStrictEqual([s.auth.check(key), seen, s.auth.devices().length], [null, [device.id], 1]);
    assert.strictEqual(status(() => s.auth.revoke(device.id)), 404);
  } finally { s.done(); }
});

test('a view\'s signature: this device and this plugin, nothing stored, gone with the device', () => {
  const s = scratch();
  try {
    const a = s.auth.claim(s.auth.newCode('t').code).device, b = s.auth.claim(s.auth.newCode('t').code).device;
    const tok = s.auth.viewToken(a.id, 'plugin:hello');
    assert.strictEqual(s.auth.viewCheck(tok, 'plugin:hello').id, a.id);
    assert.strictEqual(s.auth.viewCheck(tok, 'plugin:slack'), null, 'another plugin');
    assert.strictEqual(s.auth.viewCheck(tok, 'pane:hello'), null, 'another kind of thing');
    assert.strictEqual(s.auth.viewCheck(tok.replace(a.id, b.id), 'plugin:hello'), null, 'another device');
    assert.strictEqual(s.auth.viewCheck(tok.slice(0, -2) + 'AA', 'plugin:hello'), null, 'forged');
    for (const bad of ['', 'x', '.', a.id, `${a.id}.`, null]) assert.strictEqual(s.auth.viewCheck(bad, 'plugin:hello'), null);
    assert.strictEqual(s.open().viewCheck(tok, 'plugin:hello').id, a.id, 'it holds across a restart');
    const before = fs.readFileSync(path.join(s.dir, 'auth.json'), 'utf8');
    s.auth.viewToken(b.id, 'plugin:hello');
    assert.strictEqual(fs.readFileSync(path.join(s.dir, 'auth.json'), 'utf8'), before, 'nothing is stored for a signature');
    s.auth.revoke(a.id);
    assert.strictEqual(s.auth.viewCheck(tok, 'plugin:hello'), null, 'revoked with its device');
  } finally { s.done(); }
});

// ---------- lib/gate.js: who is asking, over what ----------
const off = { off: false, check: () => null, viewCheck: () => null };
const req = (remoteAddress, headers = {}, url = '/api/state', method = 'GET') => ({ method, url, headers: { host: 'aimeros.test', ...headers }, socket: { remoteAddress } });
const enter = (r) => gate.enter(off, r, new URL(r.url, 'http://x'));

test('plain http: refused from a network that is not private; this machine and Tailscale addresses go on to the key', () => {
  for (const lan of ['192.168.1.20', '10.0.0.7', '::ffff:192.168.1.20', '203.0.113.9', '2001:db8::1', '100.63.255.255', '100.128.0.1']) {
    assert.deepStrictEqual(enter(req(lan)), { deny: 'insecure', status: 403, document: false }, lan);
  }
  assert.strictEqual(enter(req('192.168.1.20', { accept: 'text/html' }, '/')).document, true, 'a page gets the page that says so');
  // It cannot talk its way in: only a proxy on this machine is believed about https.
  assert.strictEqual(enter(req('192.168.1.20', { 'x-forwarded-proto': 'https' })).deny, 'insecure');
  // The few files that page is drawn with are let through; the pairing page and its routes are not.
  assert.strictEqual(enter(req('192.168.1.20', {}, '/assets/css/pair.css')).deny, undefined);
  for (const p of ['/pair', '/api/auth/me', '/api/auth/claim']) assert.strictEqual(enter(req('192.168.1.20', {}, p)).deny, 'insecure', p);
  for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '100.64.0.1', '100.101.102.103', '100.127.255.254', '::ffff:100.101.102.103', 'fd7a:115c:a1e0::1', 'fd7a:115c:a1e0:ab12:4843:cd96:6258:b240']) {
    assert.strictEqual(enter(req(ok)).deny, 'unpaired', `${ok}: private, and still needs a key`);
  }
});

test('the cookie: HttpOnly and Strict always, Secure only over https', () => {
  const local = gate.cookie(req('127.0.0.1'), 'KEY');
  assert.strictEqual(local, 'aimeros_key=KEY; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000');
  // A proxy on this machine (tailscale serve) says the browser came over https.
  const proxied = req('127.0.0.1', { 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.101.102.103', 'x-forwarded-host': 'aimeros.example.test' });
  assert.strictEqual(gate.cookie(proxied, 'KEY'), 'aimeros_key=KEY; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000; Secure');
  assert.strictEqual(gate.scheme(proxied), 'https');
  assert.strictEqual(gate.originOf(proxied), 'https://aimeros.example.test');
  assert.strictEqual(gate.scheme(req('100.101.102.103', { 'x-forwarded-proto': 'https' })), 'http', 'said by anybody else, it is not believed');
  assert.strictEqual(gate.cookie(req('100.101.102.103'), 'KEY').includes('Secure'), false, 'plain http on a Tailscale address');
  assert.strictEqual(gate.cookie(req('127.0.0.1', {}, '/'), null), 'aimeros_key=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0', 'signed out');
  assert.deepStrictEqual(gate.keyOf(req('127.0.0.1', { cookie: 'a=1; aimeros_key=K1; b=2' })), { key: 'K1', how: 'cookie' });
  assert.deepStrictEqual(gate.keyOf(req('127.0.0.1', { authorization: 'Bearer K2', cookie: 'aimeros_key=K1' })), { key: 'K2', how: 'bearer' });
});

test('a signature opens its own plugin or pane and nothing else, however the address is written', () => {
  const auth = { off: false, check: () => null, viewCheck: (token, scope) => (token === `tok-${scope}` ? { id: 'd1' } : null) };
  const go = (url, method = 'GET') => { const r = req('127.0.0.1', {}, url, method); return gate.enter(auth, r, new URL(url, 'http://x')); };
  const T = 'tok-plugin:hello';
  assert.deepStrictEqual(go(`/v/${T}/plugins/hello/hello.html?name=x`), { device: { id: 'd1' }, how: 'view', view: 'plugin:hello', path: '/plugins/hello/hello.html?name=x' });
  assert.strictEqual(go(`/v/${T}/api/plugins/hello/greet?name=x`).path, '/api/plugins/hello/greet?name=x');
  assert.strictEqual(go(`/v/${T}/api/plugins/hello`).view, 'plugin:hello');
  for (const no of [
    `/v/${T}/api/plugins/slack/emoji?name=x`, `/v/${T}/plugins/slack/app.html`, // another plugin's
    `/v/${T}/api/state`, `/v/${T}/`, `/v/${T}/pane/hello/raw`, `/v/${T}/api/plugin/enable`, `/v/${T}/assets/main.js`, // the app's
    `/v/${T}/plugins/hello/../../api/state`, `/v/${T}/plugins/hello/%2e%2e/%2e%2e/api/state`,
    `/v/${T}/api/plugins/hello/../slack/emoji`, `/v/${T}/plugins/slack/../hello/hello.html`, `/v/${T}//api/state`,
    '/v/forged/plugins/hello/hello.html', '/v//plugins/hello/hello.html', `/v/${T}`,
  ]) assert.deepStrictEqual(go(no).deny === 'view' || go(no).deny === 'unpaired' ? 'refused' : go(no), 'refused', no);
  assert.strictEqual(go('/v/tok-pane:p1/pane/p1/f/page.html').view, 'pane:p1');
  assert.strictEqual(go('/v/tok-pane:p1/pane/p2/f/page.html').deny, 'view');
  assert.strictEqual(go('/v/tok-pane:p1/api/plugins/p1/x').deny, 'view');
});

test('a QR code of the pairing link: the right size, the three finders, and a picture for a terminal', () => {
  const m = qr.encode('https://aimeros.example.test:10000/pair#123456');
  assert.strictEqual(m.length, 33, 'version 4: 45 bytes at level M');
  assert.ok(m.every((row) => row.length === m.length));
  const finder = (x, y) => [0, 1, 2, 3, 4, 5, 6].map((i) => (m[y + 3][x + i] ? '1' : '0')).join('');
  assert.deepStrictEqual([finder(0, 0), finder(m.length - 7, 0), finder(0, m.length - 7)], ['1011101', '1011101', '1011101']);
  assert.strictEqual(qr.encode('a').length, 21);
  assert.throws(() => qr.encode('x'.repeat(400)), /too long/);
  const drawn = qr.terminal(m, { ansi: false }).split('\n');
  assert.ok(drawn.length === Math.ceil((33 + 4) / 2) && drawn.every((l) => [...l].length === 37 && /^[ █▀▄]+$/.test(l)));
  assert.match(qr.svg(m), /^<svg [^>]*viewBox="0 0 39 39"/);
});

test('the CLI: pair, open and devices are asked of the server, and a code is printed with its link', () => {
  assert.deepStrictEqual(parse(['pair'], {}, '/w'), { verb: 'pair', json: false, qr: false, method: 'POST', path: '/api/auth/pair', body: {} });
  assert.deepStrictEqual(parse(['pair', '--url', 'aimeros.example.test:10000', '--qr'], {}, '/w').body, { base: 'https://aimeros.example.test:10000' });
  assert.deepStrictEqual(parse(['open'], {}, '/w'), { verb: 'open', json: false, method: 'POST', path: '/api/auth/pair', body: { local: true } });
  assert.deepStrictEqual(parse(['devices', 'revoke', 'abc'], {}, '/w').body, { id: 'abc' });
  assert.deepStrictEqual(parse(['devices', 'rename', 'abc', 'My', 'phone'], {}, '/w').body, { id: 'abc', name: 'My phone' });
  assert.ok(parse(['pair', 'now'], {}, '/w').usage && parse(['devices', 'drop'], {}, '/w').usage);
  const rows = qr.encode('https://aimeros.example.test/pair#042137').map((r) => r.map((d) => (d ? '1' : '0')).join(''));
  const far = format('pair', { code: '042137', seconds: 300, url: 'https://aimeros.example.test/pair#042137', qr: rows }, {});
  assert.deepStrictEqual(far.out.slice(0, 2), ['Pairing code: 042 137   (good for 5 minutes, for one device)', 'Link: https://aimeros.example.test/pair#042137']);
  assert.strictEqual(far.out.length, 3, 'no picture where it is not asked for (an agent reads this)');
  assert.match(far.out[2], /scan the QR code/);
  const shown = format('pair', { code: '042137', seconds: 300, url: 'https://aimeros.example.test/pair#042137', qr: rows }, { qr: true });
  assert.ok(shown.out.some((l) => /[█▀▄]/.test(l)), 'with --qr it is drawn');
  const near = format('pair', { code: '042137', seconds: 300, url: 'http://localhost:7330/pair#042137', qr: rows }, {});
  assert.match(near.out[2], /only on this computer.*aimeros pair --url/);
});

// ---------- a real server ----------
let t;
const raw = (p, init) => t.raw(t.url + p, init);
const post = (p, body, headers = {}) => raw(p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
const newCode = async () => (await t.api('/api/auth/pair', {})).code;
// A browser's device: the code is claimed and the cookie kept, as a browser would.
async function device(name) {
  const r = await post('/api/auth/claim', { code: await newCode(), name });
  assert.strictEqual(r.status, 200);
  return { cookie: r.headers.get('set-cookie').split(';')[0], set: r.headers.get('set-cookie'), ...(await r.json()).device };
}
const opens = (p, headers) => new Promise((ok) => {
  const ws = new WebSocket(t.url.replace('http', 'ws') + p, { headers });
  ws.on('open', () => ok(ws));
  ws.on('unexpected-response', (_q, res) => ok(res.statusCode));
  ws.on('error', () => ok(0));
});
const run = (args, env = {}) => new Promise((ok) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, ...env }, cwd: t.folder }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, out: stdout.trim(), err: stderr.trim() }));
});

test.before(async () => { t = await boot({ spaces: [{ name: '🔐 Door', tabs: 1 }] }); });
test.after(async () => { if (t) await t.stop(); });

test('nobody paired: the API says 401, a page is the pairing page, a socket does not open; this machine\'s address is no exception', async () => {
  for (const p of ['/api/state', '/api/terminals', '/api/plugins', '/api/auth/devices', '/api/push/key', '/api/file?p=/etc/passwd', '/pane/x/raw', '/plugins/hello/hello.html', '/api/plugins/hello/greet', '/assets/main.js', '/assets/core.js', '/xterm.js', '/sw.js', '/api/extension.zip']) {
    const r = await raw(p);
    assert.deepStrictEqual([r.status, await r.json()], [401, { error: 'this device is not paired', pair: '/pair' }], p);
  }
  for (const [p, init] of [['/api/send', { method: 'POST', body: '{"t":"t1","text":"ls"}' }], ['/api/settings', { method: 'PATCH', body: '{}' }], ['/api/auth/pair', { method: 'POST', body: '{}' }], ['/api/auth/revoke', { method: 'POST', body: '{"id":"local"}' }], ['/api/plugins/hello/x', { method: 'POST', body: '{}', headers: { accept: 'text/event-stream' } }]]) {
    assert.strictEqual((await raw(p, init)).status, 401, p);
  }
  for (const p of ['/', '/?settings=devices', '/anything']) {
    const page = await raw(p, { headers: { accept: 'text/html,application/xhtml+xml' } });
    const html = await page.text();
    assert.deepStrictEqual([page.status, page.headers.get('content-type'), page.headers.get('cache-control')], [401, 'text/html; charset=utf-8', 'no-store'], p);
    // It says exactly what to do, with the command to copy.
    assert.match(html, /<h1>Pair this device<\/h1>/);
    assert.match(html, /<code id="cmd">aimeros pair<\/code><button type="button" id="copy"/);
    assert.match(html, /command not found.*<code>bin\/aimeros pair<\/code>/, 'and the one that works from a fresh clone');
    assert.match(html, /Settings → Devices → Pair new/);
    assert.match(html, /over <b>ssh<\/b>/);
    assert.ok(!html.includes('/assets/main.js'), 'nothing of the app is in it');
  }
  assert.strictEqual((await raw('/pair')).status, 200);
  // What the pairing page, a home screen and a plugin's frame load with no cookie.
  for (const p of [...gate.OPEN].filter((x) => !x.startsWith('/api/') && x !== '/pair')) assert.strictEqual((await raw(p)).status, 200, p);
  assert.deepStrictEqual(await (await raw('/api/auth/me')).json(), { auth: 'on', paired: false, device: null });
  assert.strictEqual(await opens('/live'), 401);
  assert.strictEqual(await opens(`/pty?t=${t.spaces[0].tabs[0].terminal}`), 401);
  assert.strictEqual(await opens('/live', { authorization: 'Bearer wrong' }), 401);
  assert.strictEqual(await opens('/live', { cookie: 'aimeros_key=wrong' }), 401);
});

test('a code pairs a browser: the key comes as a cookie no script reads, and then everything opens', async () => {
  const made = await t.api('/api/auth/pair', {});
  assert.match(made.code, /^\d{6}$/);
  assert.strictEqual(made.url, `http://localhost:${new URL(t.url).port}/pair#${made.code}`, 'no paired browser yet: the link is this computer\'s');
  assert.ok(Array.isArray(made.qr) && made.qr.every((row) => /^[01]+$/.test(row) && row.length === made.qr.length));
  const r = await post('/api/auth/claim', { code: made.code }, { 'user-agent': IPHONE });
  const body = await r.json(), set = r.headers.get('set-cookie');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(Object.keys(body), ['device'], 'the key is not in the answer');
  assert.strictEqual(body.device.name, 'iPhone · Safari');
  assert.match(set, /^aimeros_key=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=34560000$/, 'http on this machine: no Secure');
  const cookie = set.split(';')[0];
  assert.deepStrictEqual(await (await raw('/api/auth/me', { headers: { cookie } })).json(), { auth: 'on', paired: true, device: body.device });
  assert.strictEqual((await raw('/api/state', { headers: { cookie } })).status, 200);
  const page = await raw('/', { headers: { cookie, accept: 'text/html' } });
  assert.strictEqual(page.status, 200);
  assert.match(await page.text(), /\/assets\/main\.js/);
  assert.strictEqual(page.headers.get('set-cookie'), set, 'the app\'s page keeps the cookie from running out');
  const ws = await opens('/live', { cookie });
  assert.ok(ws instanceof WebSocket);
  ws.close();
  // Once: the same code again is a wrong code.
  const again = await post('/api/auth/claim', { code: made.code });
  assert.deepStrictEqual([again.status, (await again.json()).error, again.headers.get('set-cookie')], [401, 'That code is wrong or has expired.', null]);
  // A program that keeps the key itself asks for it (the browser extension).
  const kept = await (await post('/api/auth/claim', { code: await newCode(), as: 'key', name: 'A script' })).json();
  assert.strictEqual((await raw('/api/state', { headers: { authorization: `Bearer ${kept.key}` } })).status, 200);
});

test('over https behind a proxy on this machine the cookie is Secure, and the link a paired browser is given is its own address', async () => {
  const via = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.101.102.103', 'x-forwarded-host': 'aimeros.example.test:10000' };
  const r = await post('/api/auth/claim', { code: await newCode() }, via);
  const set = r.headers.get('set-cookie');
  assert.match(set, /; HttpOnly; SameSite=Strict; Max-Age=34560000; Secure$/);
  const cookie = set.split(';')[0];
  const made = await (await post('/api/auth/pair', {}, { ...via, cookie })).json();
  assert.strictEqual(made.url, `https://aimeros.example.test:10000/pair#${made.code}`);
  // The CLI has no address of its own: it gives the one a paired browser last used.
  await raw('/api/state', { headers: { ...via, cookie } });
  const cli = await t.api('/api/auth/pair', {});
  assert.strictEqual(cli.url, `https://aimeros.example.test:10000/pair#${cli.code}`);
  assert.match((await t.api('/api/auth/pair', { base: 'https://other.example.test/x?y' })).url, /^https:\/\/other\.example\.test\/pair#\d{6}$/);
  await assert.rejects(() => t.api('/api/auth/pair', { base: 'javascript:alert(1)' }), { status: 400 });
});

test('wrong codes over the network are held back with Retry-After, and this machine can still pair', async () => {
  const far = { 'x-forwarded-for': '100.101.102.103' };
  const good = await newCode();
  const wrong = good === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i++) assert.strictEqual((await post('/api/auth/claim', { code: wrong }, far)).status, 401);
  const held = await post('/api/auth/claim', { code: good }, far);
  const said = await held.json();
  assert.deepStrictEqual([held.status, held.headers.get('retry-after'), said.retry], [429, '30', 30]);
  assert.match(said.error, /^Too many wrong codes\. Try again in 30 seconds\.$/);
  assert.strictEqual((await post('/api/auth/claim', { code: good })).status, 200, 'typed on this machine, it pairs');
  assert.ok(!/\b\d{6}\b/.test(t.log().replace(/\(\w{16}\)/g, '')) && /a wrong pairing code \(remote, 5 in a row, locked for 30 s\)/.test(t.log()), 'logged, with no code in the log');
});

test('the CLI on this machine reads the key file and works as before; without the key it says why', async () => {
  const space = t.spaces[0].id;
  assert.deepStrictEqual(await run(['pane', 'list', '--space', space]), { code: 0, out: '', err: 'no panes open' });
  const plugins = await run(['plugins']);
  assert.strictEqual(plugins.code, 0);
  assert.match(plugins.out, /^browser {2}disabled/);
  // As an agent's child does: the terminal named in its environment, nothing else said.
  const said = await run(['say', 'hello'], { HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal });
  assert.deepStrictEqual([said.code, said.out], [0, `said to ${t.spaces[0].tabs[0].terminal}`]);
  const pair = await run(['pair', '--json']);
  assert.strictEqual(pair.code, 0);
  assert.strictEqual((await post('/api/auth/claim', { code: JSON.parse(pair.out).code, name: 'From the CLI' })).status, 200);
  const printed = await run(['pair', '--url', 'https://aimeros.example.test']);
  assert.match(printed.out, /^Pairing code: \d{3} \d{3} {3}\(good for 5 minutes, for one device\)\nLink: https:\/\/aimeros\.example\.test\/pair#\d{6}\nOn the device: open the link or scan the QR code/);
  const devices = await run(['devices']);
  assert.match(devices.out, /^\* local {2}this machine {2}This machine \(CLI and agents\)/m);
  assert.match(devices.out, /^ {2}[0-9a-f]{16} {2}device {2}From the CLI {2}paired /m);

  // No key: an empty state folder, or a key that is not this server's.
  const empty = tmp();
  try {
    const none = await run(['pane', 'list', '--space', space], { AIMEROS_STATE: empty });
    assert.deepStrictEqual([none.code, none.out], [1, '']);
    assert.match(none.err, /wants a paired device's key and none was found/);
    const bad = await run(['pane', 'list', '--space', space], { AIMEROS_KEY: 'not-the-key' });
    assert.match(bad.err, /wants a paired device's key and refused this one/);
    // The file is for a server on this machine only: it is not sent to another host.
    const seen = [];
    const http = require('http');
    const other = http.createServer((q, res) => { seen.push(q.headers.authorization || null); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"panes":[],"active":null}'); });
    await new Promise((r) => other.listen(0, '127.0.0.1', r));
    try {
      const port = other.address().port;
      await run(['pane', 'list', '--space', space], { AIMEROS_URL: `http://127.0.0.1:${port}` });
      await run(['pane', 'list', '--space', space], { AIMEROS_URL: `http://127.0.0.1.nip.invalid:${port}` });
      await run(['pane', 'list', '--space', space], { AIMEROS_URL: `http://127.0.0.1.nip.invalid:${port}`, AIMEROS_KEY: 'given' });
      assert.deepStrictEqual(seen, [`Bearer ${t.key()}`], 'only the server on this machine was reached, with the key');
    } finally { await new Promise((r) => other.close(r)); }
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});

test('aimeros open: this computer\'s browser is handed a link that pairs it with no typing', async () => {
  const dir = tmp(), out = path.join(dir, 'opened'), opener = path.join(dir, 'opener');
  fs.writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > "${out}"\n`, { mode: 0o755 });
  try {
    const r = await run(['open'], { AIMEROS_OPENER: opener });
    assert.deepStrictEqual([r.code, r.out], [0, 'opened AimerOS in the browser']);
    for (let i = 0; i < 50 && !fs.existsSync(out); i++) await sleep(40);
    const m = /^http:\/\/localhost:(\d+)\/pair#(\d{6})$/.exec(fs.readFileSync(out, 'utf8'));
    assert.ok(m && m[1] === new URL(t.url).port);
    assert.strictEqual((await post('/api/auth/claim', { code: m[2] })).status, 200);
    // No program to open it with: the link is printed.
    const none = await run(['open'], { AIMEROS_OPENER: path.join(dir, 'missing') });
    assert.match(none.out, /^Open this in a browser on this computer, within 5 minutes:\nhttp:\/\/localhost:\d+\/pair#\d{6}$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a plugin\'s view by its signature: its own files and routes, and nothing else', async () => {
  const d = await device('View device');
  // Two plugins of the test's own: a view and a route each, and one route that keeps talking.
  for (const id of ['alpha', 'beta']) {
    const dir = path.join(t.pluginsDir, id);
    fs.mkdirSync(path.join(dir, 'views'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, contributes: { views: { main: { title: id } }, backend: 'backend.js' } }));
    fs.writeFileSync(path.join(dir, 'views', 'main.html'), `<!DOCTYPE html><title>${id}</title><img src="pic.svg"><script src="/assets/aimeros-plugin.js"></script>`);
    fs.writeFileSync(path.join(dir, 'views', 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    fs.writeFileSync(path.join(dir, 'backend.js'), `exports.routes = (router, ctx) => { router.get('/who', () => ({ plugin: '${id}' })); router.post('/echo', ({ body }) => ({ got: body })); router.post('/ticks', ({ res }) => { const s = ctx.stream(res); s.send({ n: 1 }); }); };`);
    await t.api('/api/plugin/enable', { id });
  }
  const sign = async (scope, headers = { cookie: d.cookie }) => raw(`/api/auth/view?scope=${encodeURIComponent(scope)}`, { headers });
  const tok = (await (await sign('plugin:alpha')).json()).token;
  assert.match(tok, new RegExp(`^${d.id}\\.[\\w-]{43}$`), 'the device and the signature, no key');
  const v = (p, init) => raw(`/v/${tok}${p}`, init);

  // With no cookie at all: the page, the file beside it (a relative address inherits the signature), its route.
  const page = await v('/plugins/alpha/main.html');
  assert.deepStrictEqual([page.status, page.headers.get('referrer-policy')], [200, 'no-referrer']);
  assert.match(page.headers.get('content-security-policy'), /^sandbox /);
  assert.strictEqual((await v('/plugins/alpha/pic.svg')).status, 200);
  assert.deepStrictEqual(await (await v('/api/plugins/alpha/who')).json(), { plugin: 'alpha' });
  // What the frame fetches itself comes from an opaque origin: it may read the answer, and may post.
  const cors = await v('/api/plugins/alpha/who', { headers: { origin: 'null' } });
  assert.deepStrictEqual([cors.status, cors.headers.get('access-control-allow-origin')], [200, 'null']);
  const posted = await v('/api/plugins/alpha/echo', { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{"a":1}' });
  assert.deepStrictEqual([posted.status, await posted.json()], [200, { got: { a: 1 } }]);
  const pre = await v('/api/plugins/alpha/echo', { method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-method': 'POST' } });
  assert.deepStrictEqual([pre.status, pre.headers.get('access-control-allow-origin')], [204, 'null']);
  // Without the signature the same request from an opaque origin is a foreign site's.
  assert.strictEqual((await raw('/api/plugins/alpha/echo', { method: 'POST', headers: { origin: 'null', cookie: d.cookie }, body: '{}' })).status, 403);

  for (const p of [
    '/api/plugins/beta/who', '/plugins/beta/main.html', // the other plugin
    '/api/state', '/api/terminals', '/api/auth/devices', '/api/auth/view?scope=plugin:beta', '/api/plugin/enable', '/', '/assets/main.js', '/pane/x/raw', // the app
    '/plugins/alpha/../beta/main.html', '/plugins/alpha/../../api/state', '/api/plugins/alpha/../beta/who', '/plugins/alpha/%2e%2e/%2e%2e/api/state',
  ]) assert.strictEqual((await v(p)).status, 403, p);
  // An escaped slash is no path step: the address stays the plugin's, and its own file route refuses it.
  assert.ok([400, 403, 404].includes((await v('/plugins/alpha/..%2f..%2fbackend.js')).status));
  assert.strictEqual((await raw(`/v/${tok.slice(0, -3)}AAA/plugins/alpha/main.html`)).status, 403, 'forged');
  assert.strictEqual((await raw(`/v/${tok.replace(d.id, 'local')}/plugins/alpha/main.html`)).status, 403, 'another device\'s');
  assert.strictEqual(await opens(`/v/${tok}/live`), 401, 'a signature opens no socket');
  // A signature is given to a paired device, for a scope that is one.
  assert.strictEqual((await sign('plugin:alpha', {})).status, 401);
  assert.strictEqual((await sign('everything')).status, 400);
  assert.strictEqual((await sign('plugin:../x')).status, 400);

  // The key still opens the plain addresses (the CLI, a test).
  assert.deepStrictEqual(await t.get('/api/plugins/beta/who'), { plugin: 'beta' });

  // Revoked: its signature, its socket and what it was being sent all end.
  const ws = await opens('/live', { cookie: d.cookie });
  const closed = new Promise((ok) => ws.on('close', (code) => ok(code)));
  const stream = await raw('/api/plugins/alpha/ticks', { method: 'POST', headers: { cookie: d.cookie, accept: 'text/event-stream', 'content-type': 'application/json' }, body: '{}' });
  const reader = stream.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /"n":1/);
  const ended = (async () => { try { for (;;) { const { done } = await reader.read(); if (done) return 'ended'; } } catch { return 'cut'; } })();
  assert.deepStrictEqual(await t.api('/api/auth/revoke', { id: d.id }).then((r) => r.id), d.id);
  assert.strictEqual(await closed, 4401);
  assert.ok(['ended', 'cut'].includes(await Promise.race([ended, sleep(3000).then(() => 'still open')])), 'the stream was cut');
  assert.strictEqual((await raw('/api/state', { headers: { cookie: d.cookie } })).status, 401);
  assert.strictEqual((await v('/plugins/alpha/main.html')).status, 403);
  assert.strictEqual((await v('/api/plugins/alpha/who')).status, 403);
  assert.strictEqual(await opens('/live', { cookie: d.cookie }), 401);
  assert.ok(!(await t.get('/api/auth/devices')).devices.some((x) => x.id === d.id));
});

test('an html page in a pane by its signature: the page and the files beside it, and no other pane', async () => {
  const d = await device('Pane device'), space = t.spaces[0].id;
  fs.mkdirSync(path.join(t.folder, 'site'), { recursive: true });
  fs.writeFileSync(path.join(t.folder, 'site', 'page.html'), '<!DOCTYPE html><img src="pic.svg">');
  fs.writeFileSync(path.join(t.folder, 'site', 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(t.folder, 'other.md'), '# other\n');
  const page = await t.api('/api/pane/open', { space, target: path.join(t.folder, 'site', 'page.html') });
  const other = await t.api('/api/pane/open', { space, target: path.join(t.folder, 'other.md') });
  const tok = (await (await raw(`/api/auth/view?scope=pane:${page.id}`, { headers: { cookie: d.cookie } })).json()).token;
  assert.strictEqual((await raw(`/v/${tok}/pane/${page.id}/f/page.html`)).status, 200);
  assert.strictEqual((await raw(`/v/${tok}/pane/${page.id}/f/pic.svg`)).status, 200);
  assert.strictEqual((await raw(`/v/${tok}/pane/${other.id}/raw`)).status, 403);
  assert.strictEqual((await raw(`/v/${tok}/pane/${page.id}/f/../../other.md`)).status, 403);
  assert.strictEqual((await raw(`/v/${tok}/api/pane/list?space=${space}`)).status, 403);
  assert.strictEqual((await raw(`/pane/${page.id}/f/page.html`)).status, 401, 'with nothing, nothing');
});

test('devices: listed with this one marked, renamed, signed out', async () => {
  const d = await device('Desk');
  const list = await (await raw('/api/auth/devices', { headers: { cookie: d.cookie } })).json();
  assert.strictEqual(list.current, d.id);
  assert.deepStrictEqual(list.devices.find((x) => x.id === d.id), { id: d.id, name: 'Desk', kind: 'device', created: d.created, seen: d.seen });
  assert.ok(list.devices.every((x) => !('hash' in x) && !('key' in x)));
  assert.strictEqual((await t.api('/api/auth/rename', { id: d.id, name: 'Desk, the old one' })).name, 'Desk, the old one');
  await assert.rejects(() => t.api('/api/auth/revoke', { id: 'local' }), { status: 400 });
  const out = await post('/api/auth/signout', {}, { cookie: d.cookie });
  assert.deepStrictEqual([out.status, await out.json(), out.headers.get('set-cookie')], [200, { ok: true }, 'aimeros_key=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0']);
  assert.strictEqual((await raw('/api/state', { headers: { cookie: d.cookie } })).status, 401);
  // A device that revokes itself hears that it did.
  const self = await device('Leaving');
  const left = await post('/api/auth/revoke', { id: self.id }, { cookie: self.cookie });
  assert.deepStrictEqual([left.status, (await left.json()).id], [200, self.id]);
  assert.strictEqual((await raw('/api/state', { headers: { cookie: self.cookie } })).status, 401);
  // What a device subscribed for notifications with goes with it; another device's stays.
  const a = await device('Phone A'), b = await device('Phone B');
  const sub = (n) => ({ endpoint: `https://push.example.test/${n}`, keys: { p256dh: 'p', auth: 'a' } });
  for (const [d, n] of [[a, 'a'], [b, 'b']]) assert.strictEqual((await post('/api/push/subscribe', { subscription: sub(n), device: n }, { cookie: d.cookie })).status, 200);
  const subsFile = () => JSON.parse(fs.readFileSync(path.join(t.env.AIMEROS_STATE, 'push.json'), 'utf8')).map((s) => s.endpoint.split('/').pop());
  assert.deepStrictEqual(subsFile(), ['a', 'b']);
  await t.api('/api/auth/revoke', { id: a.id });
  assert.deepStrictEqual(subsFile(), ['b']);
  // Signing out with this machine's key leaves the key alone.
  await t.api('/api/auth/signout', {});
  assert.strictEqual((await t.get('/api/auth/devices')).current, 'local');
});

test('a device stays paired across a restart; codes do not', async () => {
  const d = await device('Stays');
  const code = await newCode();
  await t.restart();
  assert.strictEqual((await raw('/api/state', { headers: { cookie: d.cookie } })).status, 200);
  assert.strictEqual((await post('/api/auth/claim', { code })).status, 401);
  assert.strictEqual((await run(['pane', 'list', '--space', t.spaces[0].id])).code, 0, 'and the CLI\'s key is the same one');
});

test('a first start in a terminal prints a link that pairs this computer\'s browser; a log is told the command, and no code', async () => {
  const f = await boot({ spaces: [{ name: 'First', tabs: 1 }] });
  let term = null;
  try {
    // Its output goes to a pipe here, as a service's goes to a log.
    assert.match(f.log(), /^No browser is paired yet\. From the AimerOS folder: bin\/aimeros open \(this computer\), bin\/aimeros pair/m);
    assert.ok(!/\/pair#|\b\d{6}\b/.test(f.log()), f.log());
    // The same start in a terminal: a second server on the same core, with a state folder of its own.
    const port = await new Promise((ok) => { const s = require('net').createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
    const url = `http://127.0.0.1:${port}`;
    const start = () => new Promise((ok, no) => {
      let out = '';
      term = require('node-pty').spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...f.env, AIMEROS_PORT: String(port), AIMEROS_URL: url, AIMEROS_STATE: path.join(f.stateDir, 'tty') } });
      const timer = setTimeout(() => no(new Error(`it never said where it is:\n${out}`)), 15000);
      term.onData((d) => { out += d; if (/AimerOS on http:[^\n]*\n/.test(out)) { clearTimeout(timer); setTimeout(() => ok(out.replace(/\r/g, '')), 300); } });
    });
    const stop = () => new Promise((ok) => { term.onExit(ok); term.kill(); });
    const said = await start();
    const link = /\nNo browser is paired yet\. Open this one in the next 5 minutes:\n\n  (http:\/\/localhost:(\d+)\/pair#(\d{6}))\n\nLater: bin\/aimeros open \(this computer\), bin\/aimeros pair/.exec(said);
    assert.ok(link, said);
    assert.strictEqual(link[2], String(port));
    assert.ok(!/auth: a pairing code/.test(said), 'said once');
    const claim = await f.raw(`${url}/api/auth/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: link[3] }) });
    assert.strictEqual(claim.status, 200);
    assert.match(claim.headers.get('set-cookie'), /^aimeros_key=/);
    assert.strictEqual((await f.raw(`${url}/api/state`, { headers: { cookie: claim.headers.get('set-cookie').split(';')[0] } })).status, 200);
    await stop();
    assert.ok(!/paired yet/.test(await start()), 'a browser is paired: nothing more to say');
    await stop();
    term = null;
  } finally {
    if (term) try { term.kill(); } catch {}
    await f.stop();
  }
});

test('AIMEROS_AUTH=off: nothing is asked of anybody', async () => {
  const o = await boot({ spaces: [{ name: 'Open', tabs: 1 }], env: { AIMEROS_AUTH: 'off' } });
  try {
    const get = (p, init) => o.raw(o.url + p, init);
    assert.strictEqual((await get('/api/state')).status, 200);
    const page = await get('/', { headers: { accept: 'text/html' } });
    assert.strictEqual(page.status, 200);
    assert.match(await page.text(), /\/assets\/main\.js/);
    assert.deepStrictEqual(await (await get('/api/auth/me')).json(), { auth: 'off', paired: true, device: { id: 'off', name: '', kind: 'off', created: null, seen: null } });
    assert.ok(!/\/pair#/.test(o.log()), 'and no pairing link at its start');
    assert.deepStrictEqual(await (await get('/api/auth/view?scope=plugin:hello')).json(), { scope: 'plugin:hello', token: 'open' });
    await o.api('/api/plugin/enable', { id: 'hello' });
    assert.strictEqual((await get('/v/open/plugins/hello/hello.html')).status, 200);
    assert.strictEqual((await get('/v/open/api/state')).status, 403, 'a view\'s address is still only a view\'s');
    const ws = await new Promise((ok) => { const w = new WebSocket(o.url.replace('http', 'ws') + '/live'); w.on('open', () => ok(w)); w.on('error', () => ok(null)); });
    assert.ok(ws);
    ws.close();
    assert.strictEqual((await new Promise((ok) => execFile(process.execPath, [BIN, 'pane', 'list', '--space', o.spaces[0].id], { env: { ...o.env, AIMEROS_STATE: tmp() } }, (err) => ok(err ? err.code : 0)))), 0, 'the CLI with no key at all');
  } finally { await o.stop(); }
});
