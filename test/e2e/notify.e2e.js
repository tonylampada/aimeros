// Push notifications in a real browser: the Notifications section, the service worker, and a tap's routing.
// The browser never subscribes here: that would reach a real push service. test/notify.test.js covers sending.
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

test('the service worker registers at the root and caches nothing', async () => {
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  assert.strictEqual(scope, t.url + '/');
  assert.strictEqual(await page.evaluate(async () => (await caches.keys()).length), 0);
});

test('Settings → Notifications offers Enable on a device that is not subscribed', async () => {
  await page.click('#settings-btn');
  await page.click('#settings [data-section="notify"]');
  await page.waitForSelector('#notify [data-push="on"]');
  assert.match(await page.textContent('#notify .st'), /Off for this device/);
  assert.strictEqual(await page.locator('#settings [data-scope]').count(), 0, 'device-wide: no Global/space switch');
  await page.keyboard.press('Escape');
});

test('a tap on a notification opens its conversation', async () => {
  const sp = t.spaces[1], term = sp.tabs[0].terminal;
  await page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { aimeros: 'open', url } })), `${t.url}/#/s/${encodeURIComponent(sp.id)}/${term}`);
  await page.waitForFunction(([s, c]) => window.AM.sel.space === s && window.AM.sel.conv === c, [sp.id, term]);
});
