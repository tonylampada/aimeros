// The blocked card on a phone: it takes the composer's place while the conversation is blocked, a tap sends the
// keys that pick the option (a stand-in TUI, test/fixtures/blocked/fake-tui.js, prints what it got), the
// composer comes back once the status leaves blocked, and a stale option makes the card show the new question.
// The stand-in is the tab's own program, not a command typed into a shell: nothing here waits on a .bashrc.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { open, PHONE } = require('./harness');

const TUI = path.join(__dirname, '..', 'fixtures', 'blocked', 'fake-tui.js');
let t, page, term, space;
let hold = false, held = 0; // while hold, the card's pushes on the live socket do not reach the page; held counts them
const read = async () => (await t.hc.call('terminal.read', { terminal: term })).text;
async function until(re, ms = 8000) {
  const end = Date.now() + ms;
  let x;
  while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`screen never matched ${re}:\n${x}`);
}
// ctrl+r: the first question again, whatever the stand-in shows now.
async function startTui() {
  await t.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+r'] });
  await until(/Do you want to proceed\?[^]*❯ 1\. Yes/);
}

test.before(async () => {
  t = await open({ spaces: [{ name: 'Blk', tabs: 1, argv: [process.execPath, TUI] }], viewport: PHONE });
  page = t.page;
  space = t.spaces[0].id;
  term = t.spaces[0].tabs[0].terminal;
  // The live socket goes through here from the next load on, so a test can hold the card's pushes back.
  await t.context.routeWebSocket(/\/live$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => {
      if (hold && typeof m === 'string' && m.startsWith('{"type":"blocked"')) held++;
      else ws.send(m);
    });
  });
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(([s, c]) => window.AM.select({ space: s, conv: c, mode: 'chat' }), [space, term]);
  await page.waitForSelector('#dock', { state: 'visible' });
});
test.after(async () => { if (t) await t.stop(); });

test('blocked: the card replaces the composer; a tap picks; the composer comes back', async () => {
  await startTui();
  await t.api('/api/test/status', { terminal: term, status: 'blocked' });
  await page.waitForSelector('#blocked:not([hidden]) .bo[data-opt]');
  assert.ok(await page.isHidden('#dock'), 'the composer is gone');
  assert.match(await page.textContent('#blocked .bt'), /Do you want to proceed\?/);
  assert.match(await page.textContent('#blocked .pill'), /Blocked/i);
  const opts = await page.$$eval('#blocked .bo[data-opt]', (bs) => bs.map((b) => b.dataset.opt));
  assert.deepStrictEqual(opts, ['1. Yes', "2. Yes, and don't ask again for npm test"]);
  assert.strictEqual(await page.getAttribute('#blocked form.bf', 'data-opt'), '3. No', '"No" takes words');
  // Inside the phone's width, nothing sticks out.
  const box = await page.$eval('#blocked', (e) => { const r = e.getBoundingClientRect(); return { right: r.right, w: e.scrollWidth, cw: e.clientWidth }; });
  assert.ok(box.right <= PHONE.width + 0.5 && box.w <= box.cw + 1, JSON.stringify(box));

  await page.tap(`#blocked .bo[data-opt="2. Yes, and don't ask again for npm test"]`);
  await until(/picked: 2\. Yes, and don't ask again for npm test/);
  // The agent leaves blocked (here the test says so): the card goes, the composer is back.
  await t.api('/api/test/status', { terminal: term, status: 'working' });
  await page.waitForSelector('#blocked', { state: 'hidden' });
  await page.waitForSelector('#dock', { state: 'visible' });
});

test('blocked: words for "No" go through its field', async () => {
  await startTui();
  await t.api('/api/test/status', { terminal: term, status: 'blocked' });
  await page.waitForSelector('#blocked:not([hidden]) form.bf textarea');
  await page.fill('#blocked form.bf textarea', 'run only the unit tests');
  await page.tap('#blocked form.bf .bs');
  await until(/told: run only the unit tests/);
  await t.api('/api/test/status', { terminal: term, status: 'idle' });
  await page.waitForSelector('#blocked', { state: 'hidden' });
});

test('blocked: a stale option is refused and the card shows what it asks now', async () => {
  await startTui();
  await t.api('/api/test/status', { terminal: term, status: 'blocked' });
  await page.waitForSelector('#blocked:not([hidden]) .bo[data-opt="1. Yes"]');
  // Hold the live pushes back, so the card on screen is the old one when the question changes.
  hold = true;
  held = 0;
  await t.hc.call('terminal.keys', { terminal: term, keys: ['x'] });
  await until(/make this edit to notes\.md/);
  // The server has seen the new question and pushed it; the page did not get it.
  for (const end = Date.now() + 8000; !held && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  assert.ok(held, 'the push with the new question was held back');
  assert.match(await page.textContent('#blocked .bt'), /Do you want to proceed\?/, 'the card is the old one');
  await page.tap(`#blocked .bo[data-opt="2. Yes, and don't ask again for npm test"]`);
  await page.waitForFunction(() => /notes\.md/.test(document.querySelector('#blocked .bt').textContent));
  assert.match(await read(), /❯ 1\. Yes/, 'no key went');
  hold = false;
  await t.api('/api/test/status', { terminal: term, status: null });
  await page.waitForSelector('#blocked', { state: 'hidden' });
  // The 409 itself is what the browser logs for the refused answer; nothing else.
  assert.deepStrictEqual(t.errors.filter((e) => !/status of 409/.test(e)), []);
});
