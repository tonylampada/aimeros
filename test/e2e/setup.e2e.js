// An agent on its own setup (lib/blocked.js): Claude Code's first run opens on a theme picker and reports no
// status, so nothing called it blocked and the chat was an empty page. The chat now shows a card that says the
// agent waits in the terminal, with the way there, in the composer's place. The stand-in
// (test/fixtures/blocked/fake-setup.js) draws the captured screen under the name `claude`; Enter leaves it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./harness');

const F = path.join(__dirname, '..', 'fixtures', 'blocked');
const SHOTS = process.env.SETUP_SHOTS;
let t, page, term, space;
const mode = () => page.evaluate(() => window.AM.sel.mode);
const select = (m) => page.evaluate(([s, c, m]) => window.AM.select({ space: s, conv: c, mode: m }), [space, term, m]);

test.before(async () => {
  t = await open({ spaces: [{ name: 'New here', tabs: 1, argv: [process.execPath, path.join(F, 'fake-setup.js'), 'claude', 'claude-setup-theme'] }] });
  page = t.page;
  page.setDefaultTimeout(15000);
  space = t.spaces[0].id;
  term = t.spaces[0].tabs[0].terminal;
  await select('chat');
});
test.after(async () => { if (t) await t.stop(); });

test('the chat of an agent on its first-run setup says it waits in the terminal, and takes you there', async () => {
  await page.waitForSelector('#blocked:not([hidden]) [data-term].bo');
  assert.equal(await page.textContent('#blocked .bt'), 'Claude is waiting for you in the terminal');
  assert.match(await page.textContent('#blocked .pill'), /Setup/i);
  assert.match(await page.textContent('#blocked .why'), /first-run setup and asks which text style to use/);
  assert.equal(await page.locator('#blocked [data-opt]').count(), 0, 'nothing is answered from the card');
  assert.ok(await page.isHidden('#dock'), 'no composer: a message would be typed into the menu');
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, 'setup-card.png') }); }

  await page.click('#blocked .opts [data-term]');
  await page.waitForSelector('#blocked', { state: 'hidden' });
  assert.equal(await mode(), 'term', 'the button opens the terminal');

  // Back in the chat it is still there; answered in the terminal, it goes and the composer is back.
  await select('chat');
  await page.waitForSelector('#blocked:not([hidden]) .bt');
  await t.hc.call('terminal.keys', { terminal: term, keys: ['enter'] });
  await page.waitForSelector('#blocked', { state: 'hidden' });
  await page.waitForSelector('#dock', { state: 'visible' });
});

test('once the agent reports a status the card is gone, whatever the screen shows', async () => {
  await t.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+r'] });
  await page.waitForSelector('#blocked:not([hidden]) .bt');
  await t.api('/api/test/status', { terminal: term, status: 'idle' });
  await page.waitForSelector('#blocked', { state: 'hidden' });
  await page.waitForSelector('#dock', { state: 'visible' });
});
