// The browser extension (extension/), loaded unpacked in Playwright's Chromium against a scratch aimeros:
// Slack, WhatsApp and GitHub capture and buttons on made-up fixtures, the theme, the destination picker, send to a live
// conversation, read aloud, and the settings kept on the server: a browser's own brought up once, a site turned off or
// a domain unlocked in the app reaching open tabs and the rules, unlocking a framed site from its pane, and connecting
// to a page that asks, which takes a click in the extension's own tab.
// Branded Chrome no longer loads unpacked extensions from the command line, so this needs Playwright's Chromium;
// it skips when none is installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright-core');
const { boot } = require('../helpers/core');

const EXT = path.join(__dirname, '../../extension');
const FIX = (name) => fs.readFileSync(path.join(__dirname, '../fixtures/extension', name), 'utf8');
const SHOTS = process.env.EXT_SHOTS; // a folder: the panel and the options page are saved there at their real size

function chromiumPath() {
  const root = path.join(os.homedir(), '.cache/ms-playwright');
  let dirs = [];
  try { dirs = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]); } catch {}
  for (const d of dirs) { const p = path.join(root, d, 'chrome-linux64/chrome'); if (fs.existsSync(p)) return p; }
  return null;
}
const exe = chromiumPath();
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${fn}`); await new Promise((r) => setTimeout(r, 100)); } };

let t, ctx, sw, extId, fake, site, siteUrl, engine, tts = [], tmp;
// The settings as the server has them, and a change made the way the app or the CLI makes one.
const shared = async () => (await t.get('/api/extension')).settings;
const patchShared = (extension) => fetch(t.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ extension }) }).then((r) => r.json());
const kept = () => sw.evaluate(() => chrome.storage.local.get(['sites', 'unlocked', 'migrated', 'base']));
const ruleDomains = async () => { const r = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules()); return r.length ? r[0].condition.requestDomains : []; };
const same = (a, b) => require('util').isDeepStrictEqual(a, b);
// The app in this browser, on Settings → Extension.
async function appSettings() {
  const page = await ctx.newPage();
  await page.goto(t.url + '/?settings=extension');
  await page.waitForSelector('#extension .estat');
  return page;
}
test.before(async () => {
  if (!exe) return;
  // A stand-in `claude`: it writes down its arguments and what is typed into it.
  fake = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fake-'));
  fs.writeFileSync(path.join(fake, 'claude'), `#!/bin/sh\nprintf '%s\\0' "$@" >> ${JSON.stringify(fake + '/argv')}\nwhile IFS= read -r l; do printf '%s\\n' "$l" >> ${JSON.stringify(fake + '/typed')}; done\n`, { mode: 0o755 });
  process.env.PATH = `${fake}:${process.env.PATH}`;
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] });

  // A voice engine: 16-bit PCM in a few chunks; "long" keeps streaming until the client leaves.
  engine = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    if (req.url !== '/v1/audio/speech') return res.end('{}');
    const job = { body: JSON.parse(b), closed: false };
    tts.push(job);
    res.on('close', () => { job.closed = true; });
    res.writeHead(200, { 'content-type': 'audio/pcm', 'x-sample-rate': '8000' });
    const chunk = Buffer.alloc(1601); // odd on purpose: a sample split across chunks
    if (/long/.test(job.body.input)) { const timer = setInterval(() => res.write(chunk), 100); res.on('close', () => clearInterval(timer)); return; }
    res.write(chunk); res.end(chunk);
  });
  await new Promise((r) => engine.listen(0, '127.0.0.1', r));
  await fetch(t.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice: { tts: { url: `http://127.0.0.1:${engine.address().port}` } } }) });

  // A site on another host name ("localhost", aimeros is on 127.0.0.1) that refuses to be framed; /sneaky refuses only browsers.
  site = http.createServer((req, res) => {
    if (req.url.startsWith('/deny') || (req.url.startsWith('/sneaky') && /Chrome/.test(req.headers['user-agent'] || ''))) res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('content-type', 'text/html');
    res.end(`<title>site</title><p id="hi">${req.url}</p>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://localhost:${site.address().port}`;

  // The unpacked extension, as it is in the repo.
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ext-'));
  const dir = EXT;
  ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    executablePath: exe, headless: true, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--autoplay-policy=no-user-gesture-required'],
  });
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  extId = new URL(sw.url()).host;
  // The browser's pages are paired like any browser; the extension holds a key of its own for this address.
  await pairBrowser();
  await sw.evaluate(({ base, key }) => chrome.storage.local.set({ base, keys: { [base]: key } }), { base: t.url, key: t.key() });
});
test.after(async () => {
  if (!exe) return;
  await ctx?.close();
  site?.close(); engine?.close();
  await t?.stop();
  for (const d of [fake, tmp]) if (d) fs.rmSync(d, { recursive: true, force: true });
});

// The browser's own pages become a paired device (a code, then the key in a cookie no script reads).
async function pairBrowser() {
  const claimed = await t.api('/api/auth/claim', { code: (await t.api('/api/auth/pair', {})).code, as: 'key', name: 'Test browser' });
  await ctx.addCookies([{ name: 'aimeros_key', value: claimed.key, url: t.url, httpOnly: true, sameSite: 'Strict' }]);
}

const skip = !exe && 'no Playwright Chromium installed';

test('options: the address is saved and the connection checked', { skip }, async () => {
  const page = await ctx.newPage();
  // An extension nobody paired, in a browser nobody paired (a paired browser's cookie goes with the extension's
  // requests): AimerOS answers that it wants a paired device, and the page asks for a code.
  await ctx.clearCookies();
  await sw.evaluate(() => chrome.storage.local.remove('keys'));
  await page.goto(`chrome-extension://${extId}/options.html`);
  await page.fill('#base', t.url.replace('http://', '') + '/next/'); // typed loosely: it keeps the origin
  await page.click('#baseForm button');
  await until(async () => /Not paired: type a pairing code below/.test(await page.textContent('#status')));
  await page.waitForSelector('#keyBox:not([hidden])');
  assert.match(await page.textContent('#keyBox'), /aimeros pair.*Settings → Devices → Pair new/s);
  await page.fill('#code', '000000');
  await page.click('#keyForm button');
  await until(async () => /That code is wrong or has expired/.test(await page.textContent('#status')));
  const { code } = await t.api('/api/auth/pair', {});
  await page.fill('#code', `${code.slice(0, 3)} ${code.slice(3)}`);
  await page.click('#keyForm button');
  await until(async () => /Connected: 1 spaces/.test(await page.textContent('#status')));
  assert.ok(await page.locator('#keyBox').isHidden());
  const mine = (await sw.evaluate(() => chrome.storage.local.get('keys'))).keys[t.url];
  assert.match(mine, /^[\w-]{43}$/);
  assert.ok((await t.get('/api/auth/devices')).devices.some((d) => d.name === 'Browser extension'), 'it is a device in Settings → Devices');
  await pairBrowser(); // the app's own pages, opened below
  assert.equal(await page.inputValue('#base'), t.url);
  assert.equal((await sw.evaluate(() => chrome.storage.local.get('base'))).base, t.url);
  assert.match(await page.textContent('#version'), /^v\d+\.\d+\.\d+$/);
  // The rest lives in the app: no sites, unlocked domains or shortcuts here, and a link that opens them there.
  assert.equal(await page.locator('#sites, #domains, #shortcuts, #kSend, input.tog').count(), 0);
  assert.ok(await page.locator('#pair').isHidden(), 'nothing asked to connect');
  assert.equal(await page.getAttribute('#more', 'href'), `${t.url}/?settings=extension`);
  const [app] = await Promise.all([ctx.waitForEvent('page'), page.click('#more')]);
  await app.waitForSelector('#settings [data-section="extension"].on');
  await app.waitForSelector('#extension .estat.on');
  assert.equal(await app.evaluate(() => location.search), '', 'the query is gone, so a reload does not open Settings again');
  if (SHOTS) { await page.setViewportSize({ width: 680, height: 520 }); await page.screenshot({ path: path.join(SHOTS, 'options.png') }); }
  await app.close();
  await page.close();
});

test('first connect after the update: the browser\'s own sites and unlocked domains go up once; after that the server wins', { skip }, async () => {
  // The read made when the address was set found nothing on either side: nothing went up, the server has no value.
  await until(async () => (await kept()).migrated === true);
  assert.deepEqual(await shared(), { sites: { slack: true, whatsapp: true, github: true }, unlocked: [], set: false });
  assert.equal((await sw.evaluate(() => chrome.alarms.get('sync'))).periodInMinutes, 1, 'and it reads again every minute');
  // A browser from before 1.2.0: its settings are its own, and it has not brought them up yet.
  await sw.evaluate(async () => { await chrome.storage.local.remove('migrated'); await chrome.storage.local.set({ sites: { whatsapp: false }, unlocked: ['apps.example.net', 'example.com'] }); });
  assert.deepEqual(await sw.evaluate(() => sync()), { ok: true });
  assert.deepEqual(await shared(), { sites: { slack: true, whatsapp: false, github: true }, unlocked: ['apps.example.net', 'example.com'], set: true });
  assert.equal((await kept()).migrated, true);
  assert.deepEqual(await ruleDomains(), ['apps.example.net', 'example.com']);
  // Changed on the server: the next read replaces the browser's copy, its rules included.
  await patchShared({ sites: { whatsapp: true, github: false }, unlocked: ['example.com'] });
  await sw.evaluate(() => sync());
  const now = await kept();
  assert.deepEqual([now.sites, now.unlocked], [{ slack: true, whatsapp: true, github: false }, ['example.com']]);
  assert.deepEqual(await ruleDomains(), ['example.com']);
  // What the browser holds does not go up a second time.
  await sw.evaluate(() => chrome.storage.local.set({ unlocked: ['example.com', 'stale.example'] }));
  await sw.evaluate(() => sync());
  assert.deepEqual((await shared()).unlocked, ['example.com']);
  assert.deepEqual((await kept()).unlocked, ['example.com']);
  // AimerOS away: the copy and the rules stay as they were.
  const { base } = await kept();
  await sw.evaluate(() => chrome.storage.local.set({ base: 'http://127.0.0.1:9' }));
  await until(async () => (await sw.evaluate(() => sync())).ok === false);
  assert.deepEqual((await kept()).unlocked, ['example.com']);
  assert.deepEqual(await ruleDomains(), ['example.com']);
  await sw.evaluate((base) => chrome.storage.local.set({ base }), base);
  await patchShared({ sites: { github: true }, unlocked: [] });
  await until(async () => { await sw.evaluate(() => sync()); return same((await kept()).unlocked, []); });
});

// A fixture served at the real site's address, so the extension's content scripts run on it as they would there.
// The page's own world gets the same scripts too, to call the capture directly.
async function sitePage(url, fixture) {
  await ctx.route(url.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '/**'), (r) => r.fulfill({ contentType: 'text/html', body: FIX(fixture) }));
  const page = await ctx.newPage();
  await page.goto(url);
  for (const f of ['lib/shared.js', 'sites.js', 'capture.js']) await page.addScriptTag({ path: path.join(EXT, f) });
  return page;
}
const selectNodes = (page, from, to) => page.evaluate(([a, b]) => {
  const r = document.createRange(); r.setStartBefore(document.querySelector(a)); r.setEndAfter(document.querySelector(b || a));
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, [from, to]);
const capture = (page) => page.evaluate(() => { const c = AimerosCapture.capture(window); delete c.url; delete c.title; return c; });
// What the button (or a shortcut) leaves for the send panel.
async function watchPending() {
  await sw.evaluate(() => {
    globalThis.lastPending = null;
    if (!globalThis.pendingWatch) globalThis.pendingWatch = chrome.storage.session.onChanged.addListener((c) => { if (c.pending && c.pending.newValue) globalThis.lastPending = c.pending.newValue; });
  });
  return async () => { const p = await until(() => sw.evaluate(() => globalThis.lastPending)); delete p.at; return p; };
}
// The panel a button opened, on that capture; closed once seen. A popup the browser shows is not a page: then
// the capture having been taken is what tells it opened.
async function panelShows(text) {
  const panel = await until(async () => ctx.pages().find((x) => /\/send\.html/.test(x.url()))
    || (!(await sw.evaluate(() => chrome.storage.session.get('pending'))).pending && 'popup'));
  if (panel === 'popup') return;
  await until(async () => (await panel.textContent('#quote').catch(() => null)) === text);
  const src = await panel.textContent('#src');
  await panel.close();
  return src;
}

test('Slack: the author, the permalink and the channel of a selection; the header line it took in is dropped', { skip }, async () => {
  const page = await sitePage('https://app.slack.com/client/T0EXAMPLE/C0123ABCD', 'slack.html');
  const read = (id) => page.evaluate((id) => AimerosCapture.slack(document, document.getElementById(id).firstChild), id);
  assert.deepEqual(await read('first'), { author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345678000100' });
  assert.deepEqual(await read('second'), { author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345690000200' });
  assert.deepEqual(await read('outside'), {});
  // The whole message selected, sender and time included: the quote is the text alone.
  await selectNodes(page, '#m1 [data-qa="message_sender_name"]', '#first');
  assert.deepEqual(await capture(page), { text: 'The export job times out after 30 s on large projects.', site: 'slack', author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345678000100', chat: '#general' });
  // A reply in a thread: its link names the thread.
  await selectNodes(page, '#reply');
  assert.equal((await capture(page)).link, 'https://example.slack.com/archives/C0123ABCD/p1712345700000300?thread_ts=1712345678.000100&cid=C0123ABCD');
  await page.close();
});

test('Slack: the aimeros button joins the hover toolbar once, and sends the whole message', { skip }, async () => {
  const page = await sitePage('https://app.slack.com/client/T0EXAMPLE/C0123ABCD', 'slack.html');
  const pending = await watchPending();
  await page.hover('#m2 #second');
  const btn = await page.waitForSelector('#m2 [data-qa="message-actions"] [data-aimeros]');
  await new Promise((r) => setTimeout(r, 300)); // more mutations: still one
  assert.equal(await page.locator('#m2 [data-aimeros]').count(), 1);
  // Slack's own classes and place: before "more actions", the same size as its neighbours.
  assert.deepEqual(await btn.evaluate((b) => [b.getAttribute('aria-label'), b.title, b.nextElementSibling.dataset.qa, b.classList.contains('c-message_actions__button')]), ['Send to AimerOS', 'Send to AimerOS', 'more_message_actions', true]);
  const [mine, theirs] = await page.evaluate(() => [document.querySelector('[data-aimeros]'), document.querySelector('[data-qa="start_thread"]')].map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
  assert.deepEqual(mine, theirs);
  assert.equal(await btn.evaluate((b) => getComputedStyle(b.querySelector('svg')).color), 'rgb(243, 191, 96)'); // aimeros gold
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'slack-toolbar.png'), clip: { x: 0, y: 0, width: 720, height: 220 } });
  // Away and back: Slack builds a new toolbar, which gets its own one button.
  await page.mouse.move(5, 600);
  await page.hover('#m2 #second');
  await page.waitForSelector('#m2 [data-qa="message-actions"] [data-aimeros]');
  assert.equal(await page.locator('#m2 [data-aimeros]').count(), 1);
  await page.click('#m2 [data-aimeros]');
  const p = await pending();
  assert.equal(p.text, 'Could someone look at the queue settings?');
  assert.deepEqual([p.site, p.author, p.link, p.chat], ['slack', 'Ana Souza', 'https://example.slack.com/archives/C0123ABCD/p1712345690000200', '#general']);
  assert.equal(p.url, 'https://app.slack.com/client/T0EXAMPLE/C0123ABCD');
  // It opens the panel on that message.
  const src = await panelShows(p.text);
  if (src) assert.match(src, /Ana Souza · #general/);
  // In the thread: the reply's link carries thread_ts.
  const pending2 = await watchPending();
  await page.hover('#t2');
  await page.click('#t2 [data-aimeros]');
  const q = await pending2();
  assert.deepEqual([q.text, q.author, q.link], ['Raising the limit to 120 s fixed it here.', 'Rui Prado', 'https://example.slack.com/archives/C0123ABCD/p1712345700000300?thread_ts=1712345678.000100&cid=C0123ABCD']);
  await panelShows(q.text);
  await page.close();
});

test('WhatsApp: the sender, chat and time of a selected message; the button beside a hovered one', { skip }, async () => {
  const page = await sitePage('https://web.whatsapp.com/', 'whatsapp.html');
  await selectNodes(page, '#wa1');
  assert.deepEqual(await capture(page), { text: 'Chapter four is shorter than I thought.', site: 'whatsapp', nolink: true, author: 'Bruno Lima', time: '09:15, 3/14/2026', chat: 'Book club' });
  const pending = await watchPending();
  await page.hover('#wa2');
  const b = await page.waitForSelector('button[data-aimeros]', { state: 'visible' });
  await b.click();
  const p = await pending();
  assert.deepEqual([p.text, p.author, p.chat, p.nolink], ["Let's meet on Thursday then.", 'Carla Dias', 'Book club', true]);
  await panelShows(p.text);
  await page.close();
});

test('GitHub: a comment\'s author and permalink, a diff\'s file and lines, a file view\'s lines; a button per comment', { skip }, async () => {
  const page = await sitePage('https://github.com/acme/widgets/pull/7/files', 'github.html');
  await selectNodes(page, '#c1');
  assert.deepEqual(await capture(page), { text: 'The retry loop never backs off.', site: 'github', author: 'octo-dev', link: 'https://github.com/acme/widgets/issues/7#issuecomment-1001' });
  await selectNodes(page, '#c2');
  assert.deepEqual(await capture(page), { text: 'Agreed, add jitter.', site: 'github', author: 'pat-reviewer', link: 'https://github.com/acme/widgets/issues/7#issuecomment-1002' });
  await selectNodes(page, '#d41', '#d42');
  const sha = 'abc123def4567890abc123def4567890abc12345';
  const d = await capture(page);
  assert.match(d.text, /^const delay = base;\s+await sleep\(delay\);$/);
  assert.deepEqual([d.site, d.code, d.link], ['github', { path: 'lib/retry.js', lines: [41, 42], ref: sha }, `https://github.com/acme/widgets/blob/${sha}/lib/retry.js#L41-L42`]);
  // One button in each comment's header, before its "…" menu; a click sends that comment.
  await page.waitForFunction(() => document.querySelectorAll('[data-aimeros]').length === 2);
  const pending = await watchPending();
  await page.click('[data-testid="comment-header"] [data-aimeros]');
  const p = await pending();
  assert.deepEqual([p.text, p.author, p.link], ['Agreed, add jitter.', 'pat-reviewer', 'https://github.com/acme/widgets/issues/7#issuecomment-1002']);
  await panelShows(p.text);
  await page.close();

  const blob = await sitePage('https://github.com/acme/widgets/blob/main/lib/retry.js', 'github.html');
  await blob.evaluate(() => { const ta = document.querySelector('#read-only-cursor-text-area'); ta.focus(); ta.setSelectionRange(ta.value.indexOf('function'), ta.value.indexOf('}')); });
  const c = await capture(blob);
  assert.deepEqual(c.code, { path: 'lib/retry.js', ref: 'main', lines: [2, 3] });
  assert.equal(c.link, 'https://github.com/acme/widgets/blob/main/lib/retry.js#L2-L3');
  assert.match(c.text, /^function next\(n\) \{\n {2}return base/);
  await blob.close();
});

// The destination picker, by mouse.
async function pick(page, value) {
  await page.click('#dest');
  await page.click(`#list .opt[data-value="${value}"]`);
  assert.equal(await page.getAttribute('#dest', 'data-value'), value);
}

async function selectIn(frame, selector) {
  await frame.evaluate((s) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(s)); getSelection().removeAllRanges(); getSelection().addRange(r); }, selector);
}

test('a site turned off in the app loses its button and its own capture in open tabs, and gets them back when turned on', { skip }, async () => {
  const slackPage = await sitePage('https://app.slack.com/client/T0EXAMPLE/C0123ABCD', 'slack.html');
  const ghPage = await sitePage('https://github.com/acme/widgets/pull/7/files', 'github.html');
  await ghPage.waitForSelector('[data-aimeros]');
  // The extension's own capture (its content scripts), as a shortcut takes it.
  const grab = async (page, sel) => { await selectNodes(page, sel); await page.bringToFront(); return sw.evaluate(async (u) => { const [tab] = await chrome.tabs.query({ url: u }); const c = await captureTab(tab); delete c.url; delete c.title; return c; }, page.url()); };
  assert.equal((await grab(slackPage, '#first')).site, 'slack');

  // AimerOS → Settings → Extension, in this browser: the switch saves on the server, and the page tells the extension.
  const app = await appSettings();
  const tog = (name) => app.locator(`#ext-sites input[data-site="${name}"]`);
  for (const n of ['slack', 'whatsapp', 'github']) assert.ok(await tog(n).isChecked(), n); // all on by default
  await tog('slack').uncheck();
  await until(async () => (await shared()).sites.slack === false);
  await until(async () => (await kept()).sites?.slack === false);
  // Slack: no button on hover, and a selection is just text; GitHub keeps its buttons.
  await slackPage.hover('#m2 #second');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await slackPage.locator('[data-aimeros]').count(), 0);
  assert.deepEqual(await grab(slackPage, '#first'), { text: 'The export job times out after 30 s on large projects.' });
  assert.ok(await ghPage.locator('[data-aimeros]').count() > 0);
  // GitHub off from somewhere else (another browser, the CLI): the buttons go at once, without a reload.
  await patchShared({ sites: { github: false } });
  await until(async () => (await ghPage.locator('[data-aimeros]').count()) === 0);
  await until(async () => !(await tog('github').isChecked()), 5000);
  if (SHOTS) { await app.bringToFront(); await app.screenshot({ path: path.join(SHOTS, 'app-settings-extension.png') }); }
  // Back on: the buttons return on the next hover, and the capture tells the site again.
  await tog('slack').check();
  await tog('github').check();
  await until(async () => same((await kept()).sites, { slack: true, whatsapp: true, github: true }));
  await slackPage.mouse.move(5, 600);
  await slackPage.hover('#m2 #second');
  await slackPage.waitForSelector('#m2 [data-aimeros]');
  assert.equal((await grab(slackPage, '#first')).site, 'slack');
  await until(async () => (await ghPage.locator('[data-aimeros]').count()) > 0);
  // With no AimerOS page open in this browser, the extension's own read brings a change (every minute; here, now).
  await app.close();
  await patchShared({ sites: { github: false } });
  await sw.evaluate(() => sync());
  await until(async () => (await ghPage.locator('[data-aimeros]').count()) === 0);
  await patchShared({ sites: { github: true } });
  await sw.evaluate(() => sync());
  await until(async () => (await ghPage.locator('[data-aimeros]').count()) > 0);
  await Promise.all([slackPage, ghPage].map((p) => p.close()));
});

test('send: the selection of any frame, typed into a live conversation', { skip }, async () => {
  // A live Claude conversation to send to: the picker lists only existing ones.
  await t.api('/api/tab/new', { space: t.spaces[0].id, run: 'claude' });
  const conv = await until(async () => (await t.get('/api/state')).spaces[0].convs.find((c) => c.agent === 'claude-code' && c.state === 'live'));
  const page = await ctx.newPage();
  await page.goto(`${siteUrl}/ok`);
  await page.evaluate((u) => { document.body.insertAdjacentHTML('beforeend', `<iframe src="${u}/inner"></iframe>`); }, siteUrl);
  const inner = await until(() => page.frames().find((f) => f.url().endsWith('/inner')));
  await inner.waitForSelector('#hi');
  await selectIn(inner, '#hi');
  // What a shortcut does: ask every frame, and keep the one with a selection.
  const cap = await sw.evaluate(async () => { const [tab] = await chrome.tabs.query({ url: '*://localhost/*' }); return captureTab(tab); });
  assert.equal(cap.text, '/inner');
  assert.equal(cap.url, `${siteUrl}/inner`);

  await sw.evaluate((c) => chrome.storage.session.set({ pending: { ...c, at: Date.now() } }), cap);
  const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop.waitForSelector('#dest[data-value]');
  assert.equal(await pop.textContent('#quote'), '/inner');
  await pick(pop, `t:${conv.address}`);
  await pop.fill('#prompt', 'Look at this');
  const closed = pop.waitForEvent('close');
  await pop.click('#send');
  await closed;
  const typedOf = (re) => until(() => fs.existsSync(fake + '/typed') && re.test(fs.readFileSync(fake + '/typed', 'utf8')) && fs.readFileSync(fake + '/typed', 'utf8'));
  let typed = await typedOf(/- Page: site — http:\/\/localhost:\d+\/inner/);
  assert.match(typed, /Look at this/);
  assert.match(typed, /> \/inner/);

  // Again, sent with Ctrl+Enter.
  await sw.evaluate(() => chrome.storage.session.set({ pending: { text: 'second', url: 'https://a.io/', title: 'A', at: Date.now() } }));
  const pop2 = await ctx.newPage();
  await pop2.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop2.waitForSelector('#dest[data-value]');
  assert.equal(await pop2.getAttribute('#dest', 'data-value'), `t:${conv.address}`); // the last one, remembered
  await pop2.fill('#prompt', 'And this');
  await pop2.press('#prompt', 'Control+Enter');
  typed = await typedOf(/A — https:\/\/a\.io\//);
  assert.match(typed, /And this/);
  assert.match(typed, /> second/);
  if (!pop2.isClosed()) await pop2.waitForEvent('close'); // it closes itself once sent
  await page.close();
});

test('the panel: aimeros\'s default dark theme before the first connection, then the user\'s, and the destination space\'s', { skip }, async () => {
  const bg = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  const { base } = await sw.evaluate(() => chrome.storage.local.get('base'));
  await sw.evaluate(() => chrome.storage.local.remove(['base', 'themeCache']));
  let pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop.waitForSelector('#need:not([hidden])');
  assert.equal(await bg(pop), '#111216');
  await pop.close();
  await sw.evaluate((base) => chrome.storage.local.set({ base }), base);

  // The user's theme (Nord); a space with its own (Dracula) tints the panel when it is the destination.
  await t.api('/api/theme', { theme: 'nord' });
  const S0 = t.spaces[0].id;
  await t.api('/api/space/theme', { space: S0, theme: 'dracula' });
  await sw.evaluate(() => chrome.storage.local.remove('lastDest'));
  await sw.evaluate(() => chrome.storage.session.set({ pending: { text: 'A line to send.', url: 'https://a.example/', title: 'A page', at: Date.now() } }));
  pop = await ctx.newPage();
  await pop.setViewportSize({ width: 480, height: 600 });
  await pop.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop.waitForSelector('#dest[data-value]');
  assert.equal(await bg(pop), '#282a36'); // the destination's space: Dracula
  const cache = (await sw.evaluate(() => chrome.storage.local.get('themeCache'))).themeCache;
  assert.equal(cache.theme, 'nord');
  assert.equal(cache.spaces[S0], 'dracula');
  assert.equal(Object.keys(cache.themes).length, 16);
  await until(async () => (await pop.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(40, 42, 54)');
  await t.api('/api/space/theme', { space: S0, theme: null });
  await pop.close();
  // Kept: the next panel wears the user's theme (Nord) from its first frame, before the server answers.
  pop = await ctx.newPage();
  await pop.route(`${t.url}/**`, (r) => new Promise((ok) => setTimeout(ok, 800)).then(() => r.continue()));
  await pop.goto(`chrome-extension://${extId}/send.html?window=1`);
  await until(async () => (await bg(pop)) === '#2e3440');
  await pop.close();
  await t.api('/api/theme', { theme: 'aimeros' });
});

test('the picker: top-level conversations by space, a space with one is a single row, one with none is left out; it works with the keyboard', { skip }, async () => {
  const S0 = t.spaces[0].id;
  // Export gets a second conversation; Lab has one; Empty has a shell only.
  await t.api('/api/tab/new', { space: S0, run: 'claude' });
  const lab = await t.api('/api/space/new', { name: '🧪 Lab', folder: fake });
  await t.api('/api/tab/new', { space: lab.id, run: 'claude' });
  await t.api('/api/space/new', { name: 'Empty', folder: fake });
  const live = (sp) => sp.convs.filter((c) => c.agent === 'claude-code' && c.state === 'live').length;
  await until(async () => { const st = await t.get('/api/state'); const by = (id) => st.spaces.find((x) => x.id === id); return live(by(S0)) === 2 && live(by(lab.id)) === 1; });

  await sw.evaluate(() => chrome.storage.session.set({ pending: { text: 'The export job times out after 30 s on large projects.', url: 'https://app.slack.com/client/T0EXAMPLE/C0123ABCD', title: 'general (Channel) - Example - Slack', site: 'slack', chat: '#general', author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345678000100', at: Date.now() } }));
  await sw.evaluate((v) => chrome.storage.local.set({ lastDest: v }), `new:${S0}:claude`); // from before 1.1.1: gone
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 480, height: 600 });
  await pop.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop.waitForSelector('#dest[data-value]');
  if (SHOTS) await pop.screenshot({ path: path.join(SHOTS, 'send-panel.png') });
  await pop.focus('#dest');
  await pop.keyboard.press('ArrowDown');
  await pop.waitForSelector('#pop:not([hidden])');
  assert.equal(await pop.evaluate(() => document.activeElement.id), 'filter');
  // Export: its glyph and name over its two conversations. Lab: one row, the space, its conversation beside it. No Empty, no "New".
  const groups = await pop.$$eval('#list .grp', (gs) => gs.map((g) => [g.getAttribute('aria-label'), g.querySelector('.gh') ? g.querySelector('.gh .nm').textContent : null, [...g.querySelectorAll('.opt')].map((o) => [o.dataset.value.slice(0, 2), o.classList.contains('solo'), o.querySelector('.ct').textContent])]));
  assert.deepEqual(groups.map((g) => g[0]).sort(), ['Export', 'Lab']);
  const exp = groups.find((g) => g[0] === 'Export'), labG = groups.find((g) => g[0] === 'Lab');
  assert.equal(exp[1], 'Export');
  assert.deepEqual(exp[2].map((o) => o.slice(0, 2)), [['t:', false], ['t:', false]]);
  assert.equal(labG[1], null);
  assert.deepEqual(labG[2], [['t:', true, 'Lab']]);
  assert.equal(await pop.textContent('#list .opt.solo .stile'), '🧪');
  assert.ok(await pop.textContent('#list .opt.solo .cs'));
  assert.doesNotMatch(await pop.textContent('#list'), /Empty|New /);
  if (SHOTS) { await new Promise((r) => setTimeout(r, 250)); await pop.screenshot({ path: path.join(SHOTS, 'send-picker.png') }); }
  // The stale "new:" one fell back to the first conversation, which is the active row; ↓ moves on, wraps; Enter takes it.
  const rows = await pop.$$eval('#list .opt', (els) => els.map((e) => e.dataset.value));
  assert.equal(rows.length, 3);
  assert.equal(await pop.getAttribute('#dest', 'data-value'), rows[0]);
  const act = () => pop.$eval('#list .opt.act', (e) => e.dataset.value);
  assert.equal(await act(), rows[0]);
  await pop.keyboard.press('ArrowDown');
  assert.equal(await act(), rows[1]);
  await pop.keyboard.press('ArrowDown');
  await pop.keyboard.press('ArrowDown'); // wraps around
  assert.equal(await act(), rows[0]);
  await pop.keyboard.press('ArrowUp'); // and back
  assert.equal(await act(), rows[2]);
  const solo = await pop.$eval('#list .opt.solo', (e) => e.dataset.value);
  await pop.keyboard.press('End');
  assert.equal(await act(), rows[2]);
  await pop.keyboard.press('Home');
  assert.equal(await act(), rows[0]);
  while ((await act()) !== solo) await pop.keyboard.press('ArrowDown');
  await pop.keyboard.press('Enter');
  await pop.waitForSelector('#pop[hidden]', { state: 'attached' });
  assert.equal(await pop.getAttribute('#dest', 'data-value'), solo);
  assert.equal(await pop.textContent('#dest .t2'), 'Lab');
  assert.equal(await pop.evaluate(() => document.activeElement.id), 'prompt');
  // Type to filter: from the closed field, a letter opens it with that letter; the space's name finds its single row.
  await pop.focus('#dest');
  await pop.keyboard.type('lab');
  assert.equal(await pop.inputValue('#filter'), 'lab');
  assert.deepEqual(await pop.$$eval('#list .opt', (els) => els.map((e) => e.dataset.value)), [solo]);
  await pop.keyboard.type('zzz');
  assert.match(await pop.textContent('#list'), /Nothing matches/);
  // Esc closes the list, not the panel; a second Esc closes the panel.
  await pop.keyboard.press('Escape');
  await pop.waitForSelector('#pop[hidden]', { state: 'attached' });
  assert.equal(await pop.getAttribute('#dest', 'data-value'), solo);
  assert.ok(!pop.isClosed());
  const closed = pop.waitForEvent('close');
  pop.keyboard.press('Escape').catch(() => {}); // the page goes away under the key
  await closed;
});

test('the app shows the shortcuts the extension reports, and how to change them', { skip }, async () => {
  const app = await appSettings();
  await app.waitForSelector('#extension .estat.on');
  const version = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).version;
  assert.equal(await app.textContent('#extension .estat'), `Connected · v${version}`);
  await app.waitForSelector('#ext-keys');
  assert.deepEqual(await app.locator('#ext-keys .sn').allTextContents(), ['Send to AimerOS', 'Read aloud', 'Change them']);
  // The keys as this browser has them (it may leave one unset when another extension holds it).
  const keys = await sw.evaluate(async () => Object.fromEntries((await chrome.commands.getAll()).map((c) => [c.name, c.shortcut])));
  const shown = await app.locator('#ext-keys .srow .sc').allTextContents();
  assert.deepEqual(shown.slice(0, 2), [keys.send || 'not set', keys.read || 'not set']);
  assert.equal(await app.getAttribute('#ext-keys [data-copy-ext]', 'data-copy-ext'), 'chrome://extensions/shortcuts');
  assert.equal(await app.locator('#ext-keys input, #ext-keys select').count(), 0, 'read-only');
  await app.close();
});

test('the menu and the shortcut open the send panel on what they captured', { skip }, async () => {
  const page = await ctx.newPage();
  await page.goto(`${siteUrl}/menu`);
  await page.bringToFront();
  await selectIn(page.mainFrame(), '#hi');
  // What the "Send to aimeros" shortcut runs, from the service worker.
  await sw.evaluate(async () => { const [tab] = await chrome.tabs.query({ url: '*://localhost/*menu' }); await openSend(await captureTab(tab), tab); });
  // The toolbar popup when the browser can show one, else a small window. Either way, a send.html context.
  await until(() => sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP', 'TAB'] })).some((c) => /\/send\.html/.test(c.documentUrl))));
  // It took the capture the shortcut left for it.
  await until(async () => !(await sw.evaluate(() => chrome.storage.session.get('pending'))).pending);
  const panel = ctx.pages().find((p) => /\/send\.html/.test(p.url()));
  if (panel) {
    await until(async () => (await panel.textContent('#quote')) === '/menu');
    await panel.close();
  }
  await page.close();
});

test('read aloud: the voice is asked for, played, and Esc stops a long one', { skip }, async () => {
  const page = await ctx.newPage();
  await page.goto(`${siteUrl}/read`);
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: '*://localhost/*read' }))[0].id);
  await sw.evaluate((id) => speak('Hello there. Second sentence.', id), tabId);
  await until(() => tts.length === 1);
  assert.deepEqual([tts[0].body.input, tts[0].body.stream], ['Hello there. Second sentence.', true]);
  // Played out, then done.
  await until(async () => (await sw.evaluate(() => chrome.storage.session.get('speaking'))).speaking === false);

  await sw.evaluate((id) => speak('A long one.', id), tabId);
  await until(() => tts.length === 2);
  await until(async () => (await sw.evaluate(() => chrome.storage.session.get('speaking'))).speaking === true);
  await new Promise((r) => setTimeout(r, 300));
  await page.keyboard.press('Escape');
  await until(() => tts[1].closed);
  assert.equal((await sw.evaluate(() => chrome.storage.session.get('speaking'))).speaking, false);
  await page.close();
});

test('unlock: a refused site gets "Unlock", one click frames it and the server keeps the domain; a frame only the browser refused is caught too', { skip }, async () => {
  const page = await ctx.newPage();
  await page.goto(t.url + '/');
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForFunction(() => document.documentElement.dataset.aimerosExtension);
  const S0 = t.spaces[0].id;
  const { id } = await t.api('/api/pane/open', { space: S0, target: `${siteUrl}/deny` });
  const node = `#view .pane[data-pane="${id}"]`;
  await page.waitForSelector(`${node}.card.unlockable [data-unlock="localhost"]`);
  assert.match(await page.textContent(`${node} .why`), /localhost won't open here/);
  await page.click(`${node} [data-unlock]`);
  await page.waitForSelector(`${node}.frame iframe`);
  const framed = await until(() => page.frames().find((f) => f.url() === `${siteUrl}/deny`));
  assert.equal(await (await framed.waitForSelector('#hi')).textContent(), '/deny');
  assert.deepEqual((await kept()).unlocked, ['localhost']);
  assert.deepEqual((await shared()).unlocked, ['localhost'], 'on the server, for every browser');

  // Locked again (Settings → Extension's ×), a site the server's check let through but the browser refuses gets the card.
  await t.api('/api/extension/lock', { domain: 'localhost' });
  await until(async () => same((await kept()).unlocked, []));
  assert.deepEqual(await ruleDomains(), []);
  const sneaky = (await t.api('/api/pane/open', { space: S0, target: `${siteUrl}/sneaky` })).id;
  await page.waitForSelector(`#view .pane[data-pane="${sneaky}"].card.unlockable`);
  await page.close();
});

test('a domain unlocked in the app\'s settings has its rule in this browser at once, and × takes it away', { skip }, async () => {
  const app = await appSettings();
  await app.waitForSelector('#extension .estat.on');
  assert.match(await app.textContent('#ext-unlocked'), /None yet/);
  await app.fill('#ext-add [name=domain]', 'https://www.A.example/some/page'); // typed loosely: it keeps the domain
  await app.press('#ext-add [name=domain]', 'Enter');
  await app.waitForSelector('#ext-unlocked [data-lock="a.example"]');
  assert.equal(await app.inputValue('#ext-add [name=domain]'), '');
  await until(async () => same(await ruleDomains(), ['a.example']));
  const [rule] = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  assert.deepEqual([rule.condition.resourceTypes, rule.condition.initiatorDomains], [['sub_frame'], ['127.0.0.1', 'a.example']]);
  await app.fill('#ext-add [name=domain]', 'b.example');
  await app.click('#ext-add button');
  await until(async () => same(await ruleDomains(), ['a.example', 'b.example']));
  assert.deepEqual(await app.locator('#ext-unlocked .edom .sn').allTextContents(), ['a.example', 'b.example']);
  assert.deepEqual((await shared()).unlocked, ['a.example', 'b.example']);
  // not a domain: refused, said, and nothing changes
  await app.fill('#ext-add [name=domain]', 'not a domain');
  await app.click('#ext-add button');
  await app.waitForSelector('.toast');
  assert.deepEqual((await shared()).unlocked, ['a.example', 'b.example']);
  await app.click('#ext-unlocked [data-lock="a.example"]');
  await until(async () => same(await ruleDomains(), ['b.example']));
  assert.deepEqual(await app.locator('#ext-unlocked .edom .sn').allTextContents(), ['b.example']);
  await app.click('#ext-unlocked [data-lock="b.example"]');
  await until(async () => same(await ruleDomains(), []));
  await app.close();
});

test('connect this browser: a page can only ask; the address is set by a click in the extension\'s own tab', { skip }, async () => {
  const base = () => sw.evaluate(async () => (await chrome.storage.local.get('base')).base || null);
  const asked = () => sw.evaluate(async () => (await chrome.storage.session.get('pair')).pair || null);
  const optionsTabs = () => ctx.pages().filter((p) => p.url().startsWith(`chrome-extension://${extId}/options.html`));
  for (const p of optionsTabs()) await p.close(); // the one the extension opened when it was installed
  await sw.evaluate(() => chrome.storage.local.remove('base')); // installed, connected nowhere
  const app = await appSettings();
  // The extension says it is there, and nothing more; the page offers to connect.
  await app.waitForSelector('#ext-connect');
  assert.match(await app.textContent('#extension .estat'), /^Installed · v\d+\.\d+\.\d+ · not connected$/);
  assert.equal(await app.evaluate(() => document.documentElement.dataset.aimerosExtension), undefined);
  assert.equal(await app.locator('#ext-keys, #ext-dl').count(), 0);
  assert.equal(await app.locator('#ext-sites input.tog').count(), 3, 'the server\'s settings show all the same');
  // A request no click made (a page's own script, as it loads) goes nowhere. The page is only watched from the
  // extension's side: anything Playwright evaluates in a page counts there as a user's gesture.
  await ctx.route('http://quiet.example/**', (r) => r.fulfill({ contentType: 'text/html', body: `<title>quiet</title><script>
    let n = 0;
    addEventListener('message', (e) => { if (e.data && e.data.aimeros === 'ext') document.title = e.data.type + ' ' + n; });
    setInterval(() => { n++; for (const type of ['connect', 'hello']) window.postMessage({ aimeros: 'page', type }, location.origin); }, 100);
  </script>` }));
  const quiet = await ctx.newPage();
  await quiet.goto('http://quiet.example/');
  // The extension answers its hello ("present"), and it has asked to connect several times since.
  await until(() => sw.evaluate(async () => { const [tab] = await chrome.tabs.query({ url: 'http://quiet.example/*' }); const m = tab && /^present (\d+)$/.exec(tab.title); return !!m && +m[1] > 6; }));
  assert.equal(await asked(), null);
  assert.equal(optionsTabs().length, 0);
  await quiet.close();

  // The click: the extension opens its own tab with the question. Nothing is connected yet.
  const [opts] = await Promise.all([ctx.waitForEvent('page'), app.click('#ext-connect')]);
  await opts.waitForSelector('#pair:not([hidden])');
  assert.equal(opts.url(), `chrome-extension://${extId}/options.html#connect`);
  assert.equal(await opts.textContent('#pairOrigin'), t.url);
  assert.equal(await base(), null, 'asking sets nothing');
  await app.waitForFunction(() => /Confirm in the tab/.test(document.querySelector('#extension').textContent));
  assert.equal(await app.locator('#extension .estat.on').count(), 0);
  if (SHOTS) { await opts.setViewportSize({ width: 680, height: 620 }); await opts.screenshot({ path: path.join(SHOTS, 'options-connect.png') }); }

  // Any site can ask the same way. The question names the address the request came from, whatever the page claims,
  // in the same tab; "Not now" drops it.
  const other = await ctx.newPage();
  await other.goto(`${siteUrl}/ask`);
  await other.evaluate((claimed) => {
    const b = document.createElement('button'); b.id = 'ask'; b.textContent = 'ask';
    b.onclick = () => window.postMessage({ aimeros: 'page', type: 'connect', origin: claimed, base: claimed }, location.origin);
    document.body.append(b);
  }, t.url);
  await other.click('#ask');
  await until(async () => (await asked())?.origin === siteUrl);
  await until(async () => (await opts.textContent('#pairOrigin')) === siteUrl);
  assert.equal(optionsTabs().length, 1, 'one tab for the question');
  assert.equal(await base(), null);
  await opts.click('#pairNo');
  await opts.waitForSelector('#pair', { state: 'hidden' });
  assert.equal(await asked(), null);
  assert.equal(await base(), null);
  // That site learned only that the extension is installed.
  const heard = await other.evaluate(() => new Promise((ok) => {
    const got = [];
    addEventListener('message', (e) => { if (e.data && e.data.aimeros === 'ext') got.push(e.data); });
    window.postMessage({ aimeros: 'page', type: 'hello' }, location.origin);
    window.postMessage({ aimeros: 'page', type: 'unlock', domain: 'example.com' }, location.origin);
    window.postMessage({ aimeros: 'page', type: 'sync' }, location.origin);
    setTimeout(() => ok(got), 500);
  }));
  assert.deepEqual(heard.map((m) => Object.keys(m).sort()), [['aimeros', 'type', 'version']]);
  assert.equal(heard[0].type, 'present');
  assert.deepEqual((await shared()).unlocked, []);
  await other.close();

  // From the app again, and this time Connect in the extension's tab: now it is connected, the tab goes away,
  // and the app sees it without a reload.
  await app.bringToFront();
  await app.click('#ext-connect');
  await opts.waitForSelector('#pair:not([hidden])');
  assert.equal(await opts.textContent('#pairOrigin'), t.url);
  const closed = opts.waitForEvent('close');
  await opts.click('#pairYes');
  await until(async () => (await base()) === t.url);
  await closed;
  await app.waitForSelector('#extension .estat.on');
  assert.equal(await app.locator('#ext-connect').count(), 0);
  await app.waitForFunction(() => document.documentElement.dataset.aimerosExtension);
  assert.equal(await asked(), null);
  await app.close();
});
