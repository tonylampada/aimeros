const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { open, PHONE } = require('./harness');

let t, page, site, siteUrl, S0, S1, T0;
const ids = {}; // name -> pane id

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
  [S0, S1] = t.spaces.map((s) => s.id);
  T0 = t.spaces[0].tabs[0].terminal;
  // A site that refuses framing under /deny and allows it anywhere else.
  site = http.createServer((req, res) => {
    const headers = { 'content-type': 'text/html' };
    if (req.url.startsWith('/deny')) headers['x-frame-options'] = 'DENY';
    res.writeHead(200, headers);
    res.end(`<!doctype html><title>site</title><h1 id="hi">${req.url}</h1>`);
  });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  siteUrl = `http://127.0.0.1:${site.address().port}`;
});
test.after(async () => { if (site) site.close(); if (t) await t.stop(); });

const write = (rel, text) => { const f = path.join(t.folder, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const tab = (id) => `#panestrip .ptab[data-pane="${id}"]`;
const node = (id) => `#view .pane[data-pane="${id}"]`;
const panes = async (space = S0) => (await t.get('/api/state')).spaces.find((s) => s.id === space);
const until = async (fn, what, ms = 4000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const counter = (id) => page.frameLocator(`${node(id)} iframe`).locator('#b');

test('with no panes the view offers a tile per kind of pane', async () => {
  assert.match(await page.locator('#view .pempty').textContent(), /Open a pane/);
  assert.equal(await page.locator('#panestrip .ptab').count(), 0);
  assert.ok(!(await page.locator('#addr').isVisible()));
  await page.waitForSelector('#view .pempty .ptile[data-kind="files"]');
  // And one that makes a file: a new diagram (test/e2e/drawing.e2e.js).
  assert.deepEqual(await page.locator('#view .pempty .ptile').evaluateAll((b) => b.map((x) => x.dataset.kind || 'new ' + x.dataset.new)), ['files', 'git', 'browser', 'schedules', 'new drawing']);
});

test('an md file opened through the API gets a handle and renders; a rewrite on disk shows within 2 s', async () => {
  const file = write('notes.md', '# Hello panes\n\nFirst take.\n');
  ids.notes = (await t.api('/api/pane/open', { space: S0, target: file })).id;
  await page.waitForSelector(`${tab(ids.notes)}.on`);
  assert.equal(await page.locator(`${tab(ids.notes)} .tt`).textContent(), 'notes.md');
  await page.waitForSelector(`${node(ids.notes)}.md.on .doc h1`);
  assert.equal(await page.locator(`${node(ids.notes)} .doc h1`).textContent(), 'Hello panes');
  assert.equal(await page.locator('#addr .src span').first().textContent(), 'work/notes.md');
  assert.equal(await page.locator('#addr [data-popout]').getAttribute('href'), `/pane/${ids.notes}/raw`);

  fs.writeFileSync(file, '# Second take\n\nRewritten.\n');
  await page.waitForFunction((sel) => (document.querySelector(sel) || {}).textContent === 'Second take', `${node(ids.notes)} .doc h1`, { timeout: 2000 });
});

test('an html pane keeps its state across a pane switch and a space switch', async () => {
  const file = write('count.html', '<!doctype html><button id="b">0</button><script>let n = 0; b.onclick = () => { b.textContent = ++n; };</script>');
  ids.count = (await t.api('/api/pane/open', { space: S0, target: file })).id;
  await page.waitForSelector(`${node(ids.count)}.html.on iframe`);
  const frame = page.locator(`${node(ids.count)} iframe`);
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-forms allow-popups');
  // The frame sends no cookie: its address opens with a signature for this device and this pane (docs/internals.md, "Pairing").
  assert.match(await frame.getAttribute('src'), new RegExp(`^/v/[0-9a-f]{16}\\.[\\w-]{43}/pane/${ids.count}/f/count\\.html$`));
  for (let i = 0; i < 3; i++) await counter(ids.count).click();
  assert.equal(await counter(ids.count).textContent(), '3');
  await frame.evaluate((el) => { el.kept = true; });

  await page.click(tab(ids.notes));
  await page.waitForSelector(`${node(ids.notes)}.on`);
  assert.ok(!(await page.locator(node(ids.count)).isVisible()));
  await page.click(tab(ids.count));
  await page.waitForSelector(`${node(ids.count)}.on`);
  assert.equal(await counter(ids.count).textContent(), '3');

  await page.click(`.sprow[data-space="${S1}"]`);
  await page.waitForSelector('#view .pempty:not([hidden])');
  assert.equal(await page.locator('#panestrip .ptab').count(), 0);
  assert.ok(!(await page.locator(node(ids.count)).isVisible()));
  await page.click(`.sprow[data-space="${S0}"]`);
  await page.waitForSelector(`${node(ids.count)}.on`);
  assert.equal(await counter(ids.count).textContent(), '3');
  assert.equal(await frame.evaluate((el) => el.kept), true, 'the same iframe node');
});

test('a page in a pane cannot write: its POST leaves the space theme unchanged', async () => {
  await t.api('/api/space/theme', { space: S0, theme: 'nord' });
  const inner = page.frames().find((f) => f.url().includes(`/pane/${ids.count}/f/`));
  assert.ok(inner, 'the html pane is a frame');
  const tried = await inner.evaluate(async (space) => {
    const body = JSON.stringify({ space, theme: 'dracula' });
    const out = [];
    for (const init of [{ headers: { 'content-type': 'application/json' } }, { mode: 'no-cors' }]) {
      out.push(await fetch('/api/space/theme', { method: 'POST', body, ...init }).then((r) => r.status, () => 'refused'));
    }
    return out;
  }, S0);
  assert.ok(tried.every((r) => r !== 200), `no write went through: ${tried}`);
  assert.equal((await panes()).theme, 'nord');
  await t.api('/api/space/theme', { space: S0, theme: null });
  assert.equal(await counter(ids.count).textContent(), '3');
});

const tray = () => page.locator('#atts .att.ref').evaluateAll((els) => els.map((e) => e.title));

test('the target puts what you point at in an md pane into the chat tray, and send carries it as a <pane-ref>', async () => {
  await page.click(tab(ids.notes));
  await page.waitForSelector(`${node(ids.notes)}.on .doc p`);
  await page.click('#addr [data-target]');
  assert.ok(await page.evaluate(() => document.body.classList.contains('picking')));
  await page.click(`${node(ids.notes)} .doc p`);
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('picking'))), 'one pick and the mode ends');
  assert.deepEqual(await tray(), ['notes.md › Second take › paragraph\nRewritten.']);
  assert.equal(await page.evaluate(() => window.AM.sel.mode), 'chat');
  await page.fill('#input', 'echo look');
  await page.click('#send');
  for (let i = 0; ; i++) {
    const { text } = await t.hc.call('terminal.read', { terminal: T0 });
    if (/<pane-ref pane="notes.md" src="[^"]*notes.md" at="Second take" kind="paragraph">Rewritten.<\/pane-ref>/.test(text || '')) break;
    assert.ok(i < 80, 'the reference reached the terminal');
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await page.locator('#atts .att').count(), 0);
});

test('in an html pane the page itself answers the target, and the click does not reach the page', async () => {
  await page.click(tab(ids.count));
  await page.waitForSelector(`${node(ids.count)}.on iframe`);
  await page.click('#addr [data-target]');
  await counter(ids.count).click();
  await until(async () => (await tray()).length === 1, 'a reference from the page');
  assert.deepEqual(await tray(), ['count.html › button\n3']);
  assert.equal(await counter(ids.count).textContent(), '3', 'the button did not count the pick');
  await page.click('#atts .att.ref [data-unatt]');
  await page.click('#addr [data-target]');
  await page.keyboard.press('Escape');
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('picking'))), 'Escape ends it');
});

test('a site that refuses framing gets the fallback card; one that allows it gets an iframe', async () => {
  ids.deny = (await t.api('/api/pane/open', { space: S0, target: `${siteUrl}/deny` })).id;
  await page.waitForSelector(`${node(ids.deny)}.card.on .bcard`);
  assert.equal(await page.locator(`${node(ids.deny)} iframe`).count(), 0);
  assert.match(await page.locator(`${node(ids.deny)} .why`).textContent(), /won't open here/);
  assert.equal(await page.locator(`${node(ids.deny)} .reason`).textContent(), 'x-frame-options: deny');
  const link = page.locator(`${node(ids.deny)} .acts a`);
  assert.equal(await link.getAttribute('href'), `${siteUrl}/deny`);
  const [popup] = await Promise.all([t.context.waitForEvent('page'), link.click()]);
  await popup.waitForLoadState();
  assert.equal(popup.url(), `${siteUrl}/deny`);
  assert.equal(await popup.locator('#hi').textContent(), '/deny');
  await popup.close();

  ids.ok = (await t.api('/api/pane/open', { space: S0, target: `${siteUrl}/ok` })).id;
  await until(async () => (await panes()).panes.find((p) => p.id === ids.ok).frameable === true, 'the framing check');
  await page.waitForSelector(`${node(ids.ok)}.frame.on iframe`);
  assert.equal(await page.locator(`${node(ids.ok)} iframe`).getAttribute('referrerpolicy'), 'no-referrer');
  assert.equal(await page.locator(`${node(ids.ok)} .bcard`).count(), 0);
  assert.equal(await page.frameLocator(`${node(ids.ok)} iframe`).locator('#hi').textContent(), '/ok');
  assert.equal(await page.inputValue('#addr input[data-nav]'), `${siteUrl}/ok`); // editable: features/browser.js
});

test('an open posted with a terminal shows a toast naming that conversation', async () => {
  const who = (await panes()).convs.find((c) => c.address === T0).title;
  ids.agent = (await t.api('/api/pane/open', { terminal: T0, target: write('agent.md', '# From an agent\n') })).id;
  await page.locator('.toast', { hasText: `${who} opened agent.md` }).waitFor({ timeout: 2000 });
  await page.waitForSelector(`${tab(ids.agent)}.on`);
  await t.api('/api/pane/switch', { terminal: T0, pane: ids.notes });
  await page.locator('.toast', { hasText: `${who} switched to notes.md` }).waitFor({ timeout: 2000 });
  // your own change is not announced
  await t.api('/api/pane/switch', { space: S0, pane: ids.agent });
  await page.waitForSelector(`${tab(ids.agent)}.on`);
  assert.equal(await page.locator('.toast', { hasText: 'switched to agent.md' }).count(), 0);
});

test('the + offers the kinds of pane, and a file opened by path shows', async () => {
  write('docs/plan.md', '# The plan\n');
  await page.click('#panestrip [data-add]');
  await page.waitForSelector('#adder .ptile[data-kind="files"]');
  for (const k of ['files', 'git', 'browser', 'schedules']) assert.equal(await page.locator(`#adder .ptile[data-kind="${k}"]`).count(), 1, k);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#adder', { state: 'detached' });
  const { id } = await t.api('/api/pane/open', { space: S0, target: path.join(t.folder, 'docs/plan.md') });
  ids.plan = id;
  await page.waitForSelector(`${tab(ids.plan)}.on`);
  await page.waitForSelector(`${node(ids.plan)}.on .doc h1`);
  assert.equal(await page.locator(`${node(ids.plan)} .doc h1`).textContent(), 'The plan');

  // a URL typed into the field opens on Enter
  await page.click('#panestrip [data-add]');
  await page.fill('#addurl', `${siteUrl}/typed`);
  await page.press('#addurl', 'Enter');
  const typed = await until(async () => (await panes()).panes.find((p) => p.url === `${siteUrl}/typed`), 'the url pane in the state');
  ids.typed = typed.id;
  await page.waitForSelector(`${tab(ids.typed)}.on`);
});

test('a rename by double-click reaches the state', async () => {
  await page.dblclick(`${tab(ids.plan)} .tt`);
  await page.waitForSelector(`${tab(ids.plan)} .tt.editing`);
  await page.keyboard.type('The plan ✅');
  await page.keyboard.press('Enter');
  await until(async () => (await panes()).panes.find((p) => p.id === ids.plan).title === 'The plan ✅', 'the new title in the state');
  await page.locator('.toast', { hasText: 'Saved in AimerOS' }).waitFor({ timeout: 2000 });
  await page.waitForFunction((sel) => document.querySelector(sel).textContent === 'The plan ✅', `${tab(ids.plan)} .tt`);
});

test('a reorder by drag reaches the state, and moves no pane node', async () => {
  const before = (await panes()).panes.map((p) => p.id);
  // the first handle is dragged past the third
  await page.locator(tab(before[0])).scrollIntoViewIfNeeded();
  const first = await page.locator(tab(before[0])).boundingBox();
  const third = await page.locator(tab(before[2])).boundingBox();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width - 4, third.y + third.height / 2, { steps: 12 });
  await page.mouse.up();
  const want = [before[1], before[2], before[0], ...before.slice(3)];
  await until(async () => (await panes()).panes.map((p) => p.id).join() === want.join(), 'the new order in the state');
  await page.waitForFunction((order) => [...document.querySelectorAll('#panestrip .ptab')].map((e) => e.dataset.pane).join() === order, want.join());
  await page.locator('.toast', { hasText: 'Saved in AimerOS' }).waitFor({ timeout: 2000 });
  // the html pane was never rebuilt or moved: its page still holds the count
  await page.waitForTimeout(200); // the click that ends a drag is swallowed for 150 ms
  await page.click(tab(ids.count));
  await page.waitForSelector(`${node(ids.count)}.on`);
  assert.equal(await counter(ids.count).textContent(), '3');
  assert.equal(await page.locator(node(ids.count)).evaluate((el) => el.style.order), String(want.indexOf(ids.count) + 1));
});

test('closing a pane takes its handle away at once, and its node when the state confirms', async () => {
  await page.click(tab(ids.typed));
  await page.click(`${tab(ids.typed)} [data-close]`);
  await page.waitForSelector(tab(ids.typed), { state: 'detached', timeout: 1000 });
  await until(async () => !(await panes()).panes.some((p) => p.id === ids.typed), 'the close in the state');
  await page.waitForSelector(node(ids.typed), { state: 'detached' });
});

test('phone: an agent\'s pane leaves you in the chat, one you pick takes you to the panes', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  try {
    assert.equal(await phone.evaluate(() => [window.AM.sel.space, document.body.dataset.m].join()), `${S0},chat`);
    const made = await t.api('/api/pane/open', { terminal: T0, target: write('phone-agent.md', '# Agent on the phone\n') });
    await phone.waitForFunction((id) => window.AM.space().active === id, made.id);
    assert.equal(await phone.evaluate(() => document.body.dataset.m), 'chat');
    assert.ok(!(await phone.locator('#panestrip').isVisible()));

    await phone.evaluate(() => window.AM.emit('panes.add'));
    await phone.tap('#adder .ptile[data-kind="schedules"]');
    await phone.waitForFunction(() => document.body.dataset.m === 'panes');
    await phone.waitForSelector('#view .pane.schedules.on .sched-pane');
    // the strip is the chip row
    assert.ok(await phone.locator('#panestrip .ptab.on').isVisible());
    assert.equal(await phone.locator('#panestrip .ptab.on').evaluate((e) => getComputedStyle(e).borderTopLeftRadius), '99px');
  } finally {
    await phone.context().close();
  }
});

test('no page threw', () => {
  // A refused frame and the pane page's refused POST are logged by the browser. Anything else is ours.
  const ours = t.errors.filter((e) => !/Refused to display|Failed to load resource|X-Frame-Options|blocked by CORS|net::ERR/i.test(e));
  assert.deepEqual(ours, []);
});
