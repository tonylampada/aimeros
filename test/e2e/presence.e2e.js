// Presence: the page tells the server whether it is visible, which conversation is open, and the server
// forgets a page that closed (features/presence.js, lib/presence.js, GET /api/presence).
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const presence = () => t.get('/api/presence');
async function until(fn, what) {
  for (let i = 0; i < 50; i++) { const v = await presence(); if (fn(v)) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`presence never got to: ${what}; last ${JSON.stringify(await presence())}`);
}
// Headless Chrome is always "visible": the test plays the browser hiding and showing the page.
const setVisible = (v) => page.evaluate((visible) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
}, v);

test('an open page is looking, with its conversation', async () => {
  const conv = await page.evaluate(() => AM.sel.conv);
  const p = await until((v) => v.looking && v.pages.length === 1 && v.pages[0].conv === conv, 'looking at the open conversation');
  assert.equal(p.pages[0].visible, true);
});

test('another conversation reaches the server', async () => {
  const other = t.spaces[0].tabs[1].terminal;
  await page.evaluate((a) => AM.select({ conv: a }), other);
  await until((v) => v.pages[0] && v.pages[0].conv === other, 'the new conversation');
});

test('hiding the page stops looking; showing it again looks again', async () => {
  await setVisible(false);
  await until((v) => !v.looking && v.pages.length === 1 && !v.pages[0].visible, 'hidden');
  await setVisible(true);
  await until((v) => v.looking, 'visible again');
});

test('a second page counts; closing it drops it', async () => {
  await setVisible(false);
  const phone = await t.newPage({ viewport: { width: 390, height: 844 } });
  await until((v) => v.looking && v.pages.length === 2, 'the phone looking');
  await phone.context().close();
  await until((v) => !v.looking && v.pages.length === 1, 'the phone gone');
  await setVisible(true);
});
