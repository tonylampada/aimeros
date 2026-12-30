// boot() plus a real browser: the installed Chrome, headless, on the scratch server's new UI
// (docs/internals.md, "Tests").
const { chromium } = require('playwright-core');
const { boot } = require('../helpers/core');

const PHONE = { width: 390, height: 844 };

// open({spaces, viewport, hasTouch, path, env, fresh, args}) → everything boot() returns, plus `page`, `browser`, `context`,
// `newPage(opts)` for a second window on the same server (a phone beside the desk), and `errors`: what the
// pages logged as errors, so a test can assert the console stayed clean. `args`: more words for Chrome
// (FAKE_CAMERA: a camera that is a moving test card, given without a question).
const FAKE_CAMERA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
async function open({ spaces, viewport = { width: 1440, height: 900 }, hasTouch, path = '/', env, fresh, args = [] } = {}) {
  const t = await boot({ spaces, env, fresh });
  // pair(context): the browser becomes a paired device, the way a person's does (a code, then a key in a cookie
  // no script reads). Every page of open() and newPage() is; a test that makes a context of its own calls it.
  const pair = async (context, name = 'Test browser') => {
    const { code } = await t.api('/api/auth/pair', { local: true });
    const { key, device } = await t.api('/api/auth/claim', { code, as: 'key', name });
    await context.addCookies([{ name: 'aimeros_key', value: key, url: t.url, httpOnly: true, sameSite: 'Strict' }]);
    return device;
  };
  let browser;
  const errors = [];
  const stop = async () => { try { if (browser) await browser.close(); } finally { await t.stop(); } };
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args });
    // `paired: false`: a browser nobody paired, which gets the pairing page (and is not waited for as the app).
    const newPage = async ({ viewport: vp = viewport, hasTouch: touch, path: at = path, paired = true } = {}) => {
      const phone = vp.width < 900;
      const context = await browser.newContext({ viewport: vp, hasTouch: touch == null ? phone : touch, isMobile: phone });
      if (paired) await pair(context);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(t.url + at);
      if (paired) await page.waitForSelector('body[data-ready="1"]', { timeout: 15000 });
      return page;
    };
    const page = await newPage({ hasTouch });
    return { ...t, browser, context: page.context(), page, newPage, pair, errors, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

// pointerIn(page, locator): resolves once the frame `locator` is in takes the pointer. A plugin's view is a
// sandboxed frame, so it runs in a process of its own, and until that process has drawn its first picture
// Chrome gives a press to the page around it: the click "works" and nothing in the view is pressed. A person
// is never that fast (some 50 ms after the view loads); a test is. The pointer is moved over the element
// until the frame's own document sees it move.
async function pointerIn(page, locator, ms = 8000) {
  await locator.evaluate(() => { window.__pointerIn = false; window.addEventListener('pointermove', () => { window.__pointerIn = true; }, { once: true, capture: true }); });
  for (let i = 0, end = Date.now() + ms; Date.now() < end; i++) {
    const b = await locator.boundingBox();
    if (b) await page.mouse.move(b.x + b.width / 2 + (i % 2), b.y + b.height / 2);
    if (await locator.evaluate(() => window.__pointerIn)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('never: the frame takes the pointer');
}

module.exports = { open, pointerIn, PHONE, FAKE_CAMERA };
