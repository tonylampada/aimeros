// Pairing in a real browser (docs/internals.md "Pairing"): a browser nobody paired gets the pairing page and a
// code lets it in; Settings → Devices pairs another, renames, revokes and signs out; a plugin's view and an html
// page in a pane open by the signature in their address; a link on another site still lands in the app.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { open } = require('./harness');

let t, page;
const SHOTS = process.env.PAIR_SHOTS;
const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
const code = async () => (await t.api('/api/auth/pair', {})).code;
const devices = async () => (await t.get('/api/auth/devices')).devices.filter((d) => d.kind === 'device');
const key = async (p) => (await p.context().cookies(t.url)).find((c) => c.name === 'aimeros_key');
const ready = (p) => p.waitForSelector('body[data-ready="1"]', { timeout: 15000 });
const openDevices = async (p) => { await p.evaluate(() => AM.emit('settings.open', { section: 'devices' })); await p.waitForSelector('#settings .devs .devrow'); };
const rowOf = (p, name) => p.locator('#settings .devrow', { hasText: name });

test.before(async () => {
  t = await open({ spaces: [{ name: '🔐 Door', tabs: 1 }] });
  page = t.page;
  page.setDefaultTimeout(8000);
});
test.after(() => t?.stop());

test('a browser nobody paired: the page says what to do, a wrong code is refused, the right one opens the app', async () => {
  const p = await t.newPage({ paired: false });
  p.setDefaultTimeout(8000);
  await p.waitForSelector('#pair:not([hidden])');
  assert.equal(await p.title(), 'AimerOS · Pair this device');
  assert.equal(await p.textContent('h1'), 'Pair this device');
  // Exactly what to do: the command, to copy; the paired device's way; and the phone with nothing else at hand.
  const text = (await p.innerText('#pair')).replace(/\s+/g, ' ');
  assert.match(text, /On the computer where AimerOS runs, run this in a terminal and type the code it prints here: aimeros pair Copy If it answers command not found, AimerOS is not on that terminal's PATH: go to the AimerOS folder and run bin\/aimeros pair\. An agent working on that computer can run it for you/);
  assert.match(text, /Or on a device that is already paired: Settings → Devices → Pair new\./);
  assert.equal(await p.locator('.stuck ul').isVisible(), false, 'the long case is folded');
  await p.click('.stuck summary');
  assert.match((await p.innerText('.stuck')).replace(/\s+/g, ' '), /over ssh, from this device or any other; at the computer itself.*through an agent you can talk to outside AimerOS/);
  await p.click('#copy');
  await p.locator('#copy', { hasText: 'Copied' }).waitFor();
  assert.equal(await p.locator('script[src*="main.js"], #app, #side').count(), 0, 'nothing of the app is here');
  assert.equal(await key(p), undefined);
  await shot(p, 'pair');

  await p.fill('#code', '12345');
  await p.click('#go');
  assert.equal(await p.textContent('#said'), 'The code has six digits.');
  const good = await code();
  await p.fill('#code', good === '000000' ? '111111' : '000000'); // the sixth digit sends it
  await p.waitForFunction(() => /wrong or has expired/.test(document.querySelector('#said').textContent));
  assert.equal(await key(p), undefined);

  await p.fill('#code', `${good.slice(0, 3)} ${good.slice(3)}`);
  await ready(p);
  assert.equal(new URL(p.url()).pathname + new URL(p.url()).search, '/', 'the app, at the address it asked for');
  const c = await key(p);
  assert.deepEqual([c.httpOnly, c.sameSite, c.secure, c.path], [true, 'Strict', false, '/']);
  assert.equal(await p.evaluate(() => document.cookie.includes('aimeros_key')), false, 'no script reads it');
  assert.ok(c.expires - Date.now() / 1000 > 390 * 86400, 'it lasts');
  // It stays paired: a reload is the app.
  await p.reload();
  await ready(p);
  assert.ok((await devices()).some((d) => /Chrome$/.test(d.name)), 'named from its browser');
  await p.context().close();
});

test('a link with the code pairs with no typing, and the page asked for is the one that opens', async () => {
  const p = await t.newPage({ paired: false, path: `/pair#${await code()}` });
  await ready(p);
  assert.equal(new URL(p.url()).pathname + new URL(p.url()).hash.replace(/^#\/.*/, ''), '/', 'the code is not left in the address');
  await p.context().close();

  // Asked for with nothing: the pairing page stands at that address, and the app opens there once paired.
  const q = await t.newPage({ paired: false, path: '/?settings=devices' });
  await q.waitForSelector('#pair:not([hidden])');
  await q.fill('#code', await code());
  await ready(q);
  await q.waitForSelector('#settings [data-section="devices"].on');
  await q.waitForSelector('#settings .devs .devme');
  assert.equal(new URL(q.url()).search, '', 'what the pairing page added to the address is gone');
  await q.context().close();

  // A paired browser that opens /pair is sent to the app.
  await page.goto(t.url + '/pair');
  await ready(page);
  assert.equal(new URL(page.url()).pathname, '/');
});

test('Settings → Devices: this device is marked, Pair new gives a code another browser uses, a device is renamed', async () => {
  for (const d of await devices()) if (d.name !== 'Test browser') await t.api('/api/auth/revoke', { id: d.id });
  await openDevices(page);
  const nav = await page.locator('#settings .snav [data-section]').allTextContents();
  assert.equal(nav[nav.indexOf('Plugins') + 1], 'Devices', `Devices has its place in the nav: ${nav}`);
  assert.equal(await page.locator('#settings .devrow').count(), 2, 'this browser, and the computer\'s own key');
  assert.match(await rowOf(page, 'Test browser').innerText(), /Test browser\s*this device[\s\S]*Paired [\s\S]*seen [\s\S]*Rename\s*Sign out this device/);
  const local = rowOf(page, 'This machine');
  assert.match(await local.innerText(), /The CLI, agents and programs on the computer AimerOS runs on/);
  assert.equal(await local.locator('[data-revoke], [data-signout]').count(), 0, 'the computer\'s own key is not revoked here');

  await page.click('#settings [data-pair]');
  await page.waitForSelector('#settings .devpair .devqr');
  const shown = (await page.textContent('#settings .devcode')).trim();
  assert.match(shown, /^\d{3} \d{3}$/);
  const link = (await page.textContent('#settings .devlink')).trim();
  assert.equal(link, `${t.url}/pair#${shown.replace(' ', '')}`, 'the link is this browser\'s own address');
  assert.match(await page.textContent('#settings [data-left]'), /^[45]:\d\d$/);
  const qr = await page.locator('#settings .devqr').evaluate((n) => { const b = n.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), n.querySelectorAll('path, rect').length > 1]; });
  assert.ok(qr[0] >= 150 && qr[0] === qr[1] && qr[2], `a QR code big enough to scan: ${qr}`);
  await shot(page, 'devices-pair');

  // The other device opens the link (as its camera would after the QR code): paired, and listed here at once.
  const other = await t.newPage({ paired: false, path: link.slice(t.url.length) });
  await ready(other);
  await page.waitForSelector('#settings .devrow >> nth=2');
  assert.equal(await page.locator('#settings .devpair').count(), 0, 'the code is gone: it was used');
  await page.locator('.toast', { hasText: /^Paired .*Chrome$/ }).waitFor();
  const fresh = (await devices()).find((d) => d.name !== 'Test browser');

  await page.click(`#settings [data-rename-device="${fresh.id}"]`);
  await page.fill('#settings .devname input', 'Kitchen tablet');
  await page.keyboard.press('Enter');
  await rowOf(page, 'Kitchen tablet').waitFor();
  assert.equal((await devices()).find((d) => d.id === fresh.id).name, 'Kitchen tablet');
  await shot(page, 'devices');

  // Revoke asks once more, then the other browser is on the pairing page with no reload of its own.
  const revoke = page.locator(`#settings [data-revoke="${fresh.id}"]`);
  await revoke.click();
  assert.equal(await revoke.textContent(), 'Revoke?');
  assert.equal((await devices()).length, 2, 'not yet');
  await revoke.click();
  await rowOf(page, 'Kitchen tablet').waitFor({ state: 'detached' });
  await other.waitForSelector('#pair:not([hidden])', { timeout: 15000 });
  assert.equal((await other.request.get(t.url + '/api/state')).status(), 401);
  await other.context().close();
  await page.click('#settings [data-dismiss]');
});

test('sign out this device: it is back on the pairing page, and gone from the list', async () => {
  const p = await t.newPage();
  const before = (await devices()).length;
  await openDevices(p);
  const out = p.locator('#settings [data-signout]');
  await out.click();
  assert.equal(await out.textContent(), 'Sign out?');
  await out.click();
  await p.waitForSelector('#pair:not([hidden])', { timeout: 15000 });
  assert.equal(await key(p), undefined, 'the cookie is gone');
  assert.equal((await devices()).length, before - 1);
  await p.context().close();
});

test('a plugin\'s view and an html page in a pane load by the signature in their address', async () => {
  const space = t.spaces[0].id;
  await t.api('/api/plugin/enable', { id: 'hello' });
  await t.api('/api/pane/open', { space, target: 'plugin:hello/hello?name=Ada' });
  const frame = page.frameLocator('#view .pane.on.plugin iframe');
  await frame.locator('#line', { hasText: 'Ada' }).waitFor();
  const src = await page.getAttribute('#view .pane.on.plugin iframe', 'src');
  assert.match(src, /^\/v\/[0-9a-f]{16}\.[\w-]{43}\/plugins\/hello\/hello\.html/);
  // What the frame asks for by itself: its own route by A.url() answers; the plain address and the app's do not.
  const asked = await frame.locator('body').evaluate(async () => {
    const A = window.aimeros, get = async (u) => { try { return (await fetch(u)).status; } catch { return 'blocked'; } };
    return { url: A.url('/greet?name=Bo'), own: await get(A.url('/greet?name=Bo')), line: (await (await fetch(A.url('/greet?name=Bo'))).json()).line,
      plain: await get('/api/plugins/hello/greet?name=Bo'), app: await get(A.url('/greet').replace(/\/api\/plugins\/hello\/greet$/, '/api/state')), state: await get('/api/state') };
  });
  assert.equal(asked.url, src.replace(/\/plugins\/hello\/.*$/, '/api/plugins/hello/greet?name=Bo'));
  assert.equal(asked.own, 200);
  assert.match(asked.line, /Bo/);
  assert.notEqual(asked.plain, 200, 'the plain address has no key');
  assert.notEqual(asked.state, 200);
  assert.notEqual(asked.app, 200, 'the signature opens nothing of the app');

  // An html page in a pane: sandboxed too, and the picture beside it loads.
  fs.mkdirSync(path.join(t.folder, 'site'), { recursive: true });
  fs.writeFileSync(path.join(t.folder, 'site', 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#c33"/></svg>');
  fs.writeFileSync(path.join(t.folder, 'site', 'page.html'), '<!DOCTYPE html><h1>Report</h1><img id="pic" src="pic.svg">');
  await t.api('/api/pane/open', { space, target: path.join(t.folder, 'site', 'page.html') });
  const html = page.frameLocator('#view .pane.on iframe');
  await html.locator('h1', { hasText: 'Report' }).waitFor();
  await page.waitForFunction(() => /^\/v\/[^/]+\/pane\//.test(document.querySelector('#view .pane.on iframe').getAttribute('src')));
  assert.equal(await html.locator('#pic').evaluate(async (img) => { await img.decode().catch(() => {}); return img.naturalWidth; }), 40, 'the picture beside the page loaded');
  assert.deepEqual(t.errors.filter((e) => !/Failed to load resource|blocked|CORS|ERR_FAILED/.test(e)), []);
});

test('a link on another site: the cookie does not come with it, and the app opens all the same', async () => {
  // Another site (localhost is not 127.0.0.1) with a link to AimerOS.
  const site = http.createServer((_q, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!DOCTYPE html><a id="go" href="${t.url}/?settings=devices">AimerOS</a>`); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const p = await t.newPage();
  try {
    const first = [];
    p.on('response', (r) => { if (r.url().startsWith(t.url + '/?settings=devices')) first.push(r.status()); });
    await p.goto(`http://localhost:${site.address().port}/`);
    await p.click('#go');
    await ready(p);
    assert.deepEqual(first, [401, 200], 'refused with no cookie, then the pairing page sent it on with one');
    await p.waitForSelector('#settings .devs .devme');
    assert.equal(new URL(p.url()).search, '');
  } finally { await p.context().close(); await new Promise((r) => site.close(r)); }
});
