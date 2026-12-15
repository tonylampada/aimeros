// The browser extension (extension/), loaded unpacked in Playwright's Chromium against a scratch aimeros:
// Slack capture on a fixture, send to a new and to a live conversation, read aloud, and unlocking a framed site.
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
const FIXTURE = path.join(__dirname, '../fixtures/extension/slack.html');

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
  await sw.evaluate((base) => chrome.storage.local.set({ base }), t.url);
});
test.after(async () => {
  if (!exe) return;
  await ctx?.close();
  site?.close(); engine?.close();
  await t?.stop();
  for (const d of [fake, tmp]) if (d) fs.rmSync(d, { recursive: true, force: true });
});

const skip = !exe && 'no Playwright Chromium installed';

test('options: the address is saved and the connection checked', { skip }, async () => {
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${extId}/options.html`);
  await page.fill('#base', t.url.replace('http://', '') + '/next/'); // typed loosely: it keeps the origin
  await page.click('#baseForm button');
  await until(async () => /Connected: 1 spaces/.test(await page.textContent('#status')));
  assert.equal(await page.inputValue('#base'), t.url);
  assert.equal((await sw.evaluate(() => chrome.storage.local.get('base'))).base, t.url);
  await page.close();
});

test('Slack: the author and the permalink of the selected message, also when it is grouped under the one above', { skip }, async () => {
  const page = await ctx.newPage();
  await page.goto('about:blank');
  await page.setContent(fs.readFileSync(FIXTURE, 'utf8'));
  await page.addScriptTag({ path: path.join(EXT, 'capture.js') });
  const read = (id) => page.evaluate((id) => AimerosCapture.slack(document, document.getElementById(id).firstChild), id);
  assert.deepEqual(await read('first'), { author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345678000100' });
  assert.deepEqual(await read('second'), { author: 'Ana Souza', link: 'https://example.slack.com/archives/C0123ABCD/p1712345690000200' });
  assert.deepEqual(await read('outside'), {});
  await page.close();
});

async function selectIn(frame, selector) {
  await frame.evaluate((s) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(s)); getSelection().removeAllRanges(); getSelection().addRange(r); }, selector);
}

test('send: the selection of any frame, to a new Claude conversation, then to that live conversation', { skip }, async () => {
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
  await pop.waitForSelector('#dest option', { state: 'attached' });
  assert.equal(await pop.textContent('#quote'), '/inner');
  await pop.selectOption('#dest', `new:${t.spaces[0].id}:claude`);
  await pop.fill('#prompt', 'Look at this');
  const closed = pop.waitForEvent('close');
  await pop.click('#send');
  await closed;
  const argv = await until(() => fs.existsSync(fake + '/argv') && fs.readFileSync(fake + '/argv', 'utf8'));
  assert.equal(argv.split('\0')[0], `Look at this\n\n> /inner\n\nSource:\n- Page: site — ${siteUrl}/inner`);

  // The new conversation is now a live claude one: it is listed, and a send types into it.
  const conv = await until(async () => (await t.get('/api/state')).spaces[0].convs.find((c) => c.agent === 'claude-code' && c.state === 'live'));
  await sw.evaluate(() => chrome.storage.session.set({ pending: { text: 'second', url: 'https://a.io/', title: 'A', at: Date.now() } }));
  const pop2 = await ctx.newPage();
  await pop2.goto(`chrome-extension://${extId}/send.html?window=1`);
  await pop2.waitForSelector(`#dest option[value="t:${conv.address}"]`, { state: 'attached' });
  await pop2.selectOption('#dest', `t:${conv.address}`);
  await pop2.fill('#prompt', 'And this');
  await pop2.press('#prompt', 'Control+Enter');
  const typed = await until(() => fs.existsSync(fake + '/typed') && /A — https:\/\/a\.io\//.test(fs.readFileSync(fake + '/typed', 'utf8')) && fs.readFileSync(fake + '/typed', 'utf8'));
  assert.match(typed, /And this/);
  assert.match(typed, /> second/);
  if (!pop2.isClosed()) await pop2.waitForEvent('close'); // it closes itself once sent
  await page.close();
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

test('unlock: a refused site gets "Unlock", one click frames it; a frame only the browser refused is caught too', { skip }, async () => {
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
  assert.deepEqual((await sw.evaluate(() => chrome.storage.local.get('unlocked'))).unlocked, ['localhost']);

  // Locked again (the options page's ×), a site the server's check let through but the browser refuses gets the card.
  await sw.evaluate(() => chrome.storage.local.set({ unlocked: [] }));
  const sneaky = (await t.api('/api/pane/open', { space: S0, target: `${siteUrl}/sneaky` })).id;
  await page.waitForSelector(`#view .pane[data-pane="${sneaky}"].card.unlockable`);
  await page.close();
});

test('options: the unlocked domains are listed, and × locks one again', { skip }, async () => {
  await sw.evaluate(() => chrome.storage.local.set({ unlocked: ['a.example', 'b.example'] }));
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${extId}/options.html`);
  await page.waitForSelector('#domains li button');
  assert.deepEqual(await page.$$eval('#domains li span', (s) => s.map((x) => x.textContent)), ['a.example', 'b.example']);
  await page.click('#domains li:first-child button');
  await until(async () => (await page.$$('#domains li span')).length === 1);
  const rules = await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
  assert.deepEqual(rules[0].condition.requestDomains, ['b.example']);
  await page.close();
});
