// The browser pane in a real browser: the Web page tile's start page, going to an address, the editable address line.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { open, PHONE } = require('./harness');

let t, page, S0, site, siteUrl;
test.before(async () => {
  site = http.createServer((req, res) => {
    if (req.url.startsWith('/deny')) res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('content-type', 'text/html');
    res.end(`<h1>page ${req.url}</h1>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${site.address().port}`;
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  page = t.page;
  S0 = t.spaces[0].id;
});
test.after(async () => { if (t) await t.stop(); site.close(); });

const frameText = () => page.frameLocator('#view .pane.on iframe').locator('h1').textContent();

test('the Web page tile opens a start page; an address turns it into the page', async () => {
  await page.click('.pempty [data-kind="browser"]');
  await page.waitForSelector('#view .pane.on .bstart .bgo input');
  assert.equal(await page.locator('#addr .src').textContent(), 'New page');
  assert.ok(await page.evaluate(() => document.activeElement && document.activeElement.matches('.bgo input')), 'the field has the focus on a desk');
  await page.fill('.bgo input', `${siteUrl}/a`);
  await page.press('.bgo input', 'Enter');
  await page.waitForSelector('#view .pane.on.frame iframe');
  assert.equal(await frameText(), 'page /a');
  assert.equal(await page.inputValue('#addr input[data-nav]'), `${siteUrl}/a`);
  assert.equal(await page.locator('.ptab').count(), 1, 'the same pane, not a new one');
});

test('the address line goes elsewhere in the same pane; a refusing site gets the card', async () => {
  const id = await page.getAttribute('.ptab.on', 'data-pane');
  await page.fill('#addr input[data-nav]', `${siteUrl}/b`);
  await page.press('#addr input[data-nav]', 'Enter');
  await page.waitForFunction(() => document.querySelector('#view .pane.on iframe')?.getAttribute('src')?.endsWith('/b'));
  assert.equal(await frameText(), 'page /b');
  await page.fill('#addr input[data-nav]', `${siteUrl}/deny`);
  await page.press('#addr input[data-nav]', 'Enter');
  await page.waitForSelector('#view .pane.on.card .bcard');
  assert.equal(await page.getAttribute('.ptab.on', 'data-pane'), id);
  // Escape puts the page's address back.
  await page.fill('#addr input[data-nav]', 'somewhere.else');
  await page.press('#addr input[data-nav]', 'Escape');
  assert.equal(await page.inputValue('#addr input[data-nav]'), `${siteUrl}/deny`);
});

test('the next Web page opens a fresh start page that lists recent addresses; one click goes there', async () => {
  await page.click('#panestrip [data-add]');
  await page.click('#adder [data-kind="browser"]');
  await page.waitForSelector('#view .pane.on .brecent .brow');
  assert.equal(await page.locator('.ptab').count(), 2);
  const listed = await page.locator('#view .pane.on .brow').evaluateAll((bs) => bs.map((b) => b.dataset.url));
  assert.deepEqual(listed, [`${siteUrl}/deny`, `${siteUrl}/b`, `${siteUrl}/a`]);
  await page.click(`#view .pane.on .brow[data-url="${siteUrl}/a"]`);
  await page.waitForSelector('#view .pane.on.frame iframe');
  assert.equal(await frameText(), 'page /a');
});

test('an agent moves a pane with the route the CLI uses', async () => {
  const id = await page.getAttribute('.ptab.on', 'data-pane');
  await t.api('/api/pane/navigate', { space: S0, pane: id, url: `${siteUrl}/agent` });
  await page.waitForFunction(() => document.querySelector('#view .pane.on iframe')?.getAttribute('src')?.endsWith('/agent'));
  assert.equal(await page.inputValue('#addr input[data-nav]'), `${siteUrl}/agent`);
});

test('the start page on a phone', async () => {
  const phone = await t.newPage({ viewport: PHONE });
  await t.api('/api/pane/open', { space: S0, target: 'browser' });
  if (await phone.locator('[data-m]').count()) await phone.evaluate(() => window.AM && window.AM.phone && window.AM.phone('panes'));
  await phone.waitForSelector('#view .pane.on .bgo input', { state: 'visible' });
  const box = await phone.locator('#view .pane.on .bgo').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width, 'the field fits the width');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.close();
  assert.deepEqual(t.errors.filter((e) => !/favicon/.test(e)), []);
});
