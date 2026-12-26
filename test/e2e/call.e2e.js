// A call held by a native app (public/next/features/call.js, docs/native-shell.md). The app is a stand-in that
// keeps what the page posts and answers with states.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

const SHOTS = process.env.CALL_SHOTS; // a folder to keep screenshots in, when asked
let t, page, conv;

test.before(async () => {
  t = await open({ spaces: [{ name: '📞 Call', tabs: 1 }], viewport: PHONE });
  page = t.page;
  page.setDefaultTimeout(6000);
  conv = t.spaces[0].tabs[0].terminal;
  const file = path.join(t.folder, 'notes.md');
  fs.writeFileSync(file, '# Field notes\n\nThe red skiff leaks a little.\n');
  await t.api('/api/pane/open', { space: t.spaces[0].id, target: file });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});
test.after(async () => { if (t) await t.stop(); });

const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const shows = (sel) => page.locator(sel).first().isVisible();
const posted = () => page.evaluate(() => window.posted.splice(0));
const state = (s = {}) => page.evaluate((s) => window.aimerosShell.receive({ type: 'call', active: true, phase: 'ready', hands: false, refs: [], message: null, ...s }), { terminal: conv, title: 'Selma', ...s });
const tap = (name) => page.tap(`#call [data-call="${name}"]`);

test('in a browser there is no call', async () => {
  assert.equal(await page.locator('#callbtn, #call').count(), 0);
});

test('with the app: the button calls the conversation on screen', async () => {
  await page.addInitScript(() => { window.posted = []; window.aimerosShell = { call: true, post: (m) => window.posted.push(m) }; });
  await page.reload();
  await page.waitForSelector('body[data-ready]');
  assert.deepEqual(await posted(), [{ type: 'ready' }]);
  assert(!await shows('#callbtn'), 'a shell is not an agent');
  await page.evaluate((conv) => {
    const was = AM.conv;
    AM.conv = () => { const c = was(); return c && { ...c, agent: 'claude-code' }; };
    AM.select({ conv, mode: 'chat' });
  }, conv);
  await page.tap('#callbtn');
  const [m] = await posted();
  assert.equal(m.type, 'call.start');
  assert.equal(m.terminal, conv);
  assert(m.title);
});

test('the panel stands where the composer was, and typing brings it back', async () => {
  await state();
  assert.equal(await page.getAttribute('#call', 'data-face'), 'panel');
  assert(await shows('#msgs') || await page.locator('#scroller').isVisible(), 'the chat stays');
  assert(!await shows('#dock'));
  await shot('panel');
  await tap('talk'); await tap('repeat'); await tap('hands'); await tap('end');
  assert.deepEqual(await posted(), [{ type: 'call.press', count: 1 }, { type: 'call.press', count: 2 }, { type: 'call.hands', on: true }, { type: 'call.end' }]);
  await state({ phase: 'recording', hands: true });
  assert.equal(await page.getAttribute('#call [data-call="talk"]', 'aria-label'), 'Send');
  assert.equal(await page.getAttribute('#call [data-call="hands"]', 'aria-pressed'), 'true');
  await shot('panel-recording');
  await tap('type');
  assert.equal(await page.getAttribute('#call', 'data-face'), 'bar');
  assert(await shows('#input'));
  assert(!await shows('#composer #mic'), 'the app has the microphone');
  await shot('bar');
  await tap('type');
  assert(!await shows('#dock'));
});

test('over a pane it is an island, and what is pointed at goes to the app', async () => {
  await state();
  await page.evaluate(() => AM.phone('panes'));
  await page.waitForSelector('#view .pane.on .doc p');
  assert.equal(await page.getAttribute('#call', 'data-face'), 'island');
  assert(!await shows('#island-tab'), 'one island at a time');
  for (const button of ['#call [data-call="aim"]', '#addr [data-target]']) {
    await posted();
    await page.tap(button);
    assert(await page.evaluate(() => document.body.classList.contains('picking')), button);
    assert.equal(await page.getAttribute('#call [data-call="aim"]', 'aria-pressed'), 'true');
    await page.tap(button);
    assert(!await page.evaluate(() => document.body.classList.contains('picking')), 'a second tap gives up');
  }
  await tap('aim');
  const at = await page.locator('#view .pane.on .doc p').first().boundingBox();
  await page.touchscreen.tap(at.x + 40, at.y + at.height / 2 + 56); // a finger aims above itself (pick-in.js)
  const bar = await page.locator('.pickbar').boundingBox(), isl = await page.locator('#call').boundingBox();
  assert(bar.y + bar.height < isl.y, 'the island does not cover Use');
  await page.locator('.pickbar button', { hasText: /use/i }).first().tap();
  const [ref] = await posted();
  assert.equal(ref.type, 'call.ref');
  assert.match(ref.line, /^<pane-ref pane="[^"]+" src="[^"]+notes\.md"[^>]*>[\s\S]+<\/pane-ref>$/);
  assert(await page.evaluate(() => document.body.dataset.m) === 'panes', 'still on the pane');
  await state({ refs: [ref.label] });
  assert(await shows('#call .call-refs'));
  await shot('island');
  await tap('unref');
  assert.deepEqual(await posted(), [{ type: 'call.unref' }]);
});

test('the page keeps quiet during the call, and all is as before after it', async () => {
  let asked = 0;
  await page.route('**/api/tts/speech*', (r) => { asked++; return r.abort(); });
  await page.evaluate(async () => { const { speech } = await import('/assets/features/voice.js'); speech.enqueue('a:1', 'hello'); });
  await page.waitForTimeout(100);
  assert.equal(asked, 0);
  await page.evaluate(() => AM.phone('chat'));
  await state({ active: false, message: 'The call dropped' });
  assert(await shows('#dock'));
  assert(await shows('#call .call-msg'));
  await page.tap('#call .call-msg');
  assert.deepEqual(await posted(), [{ type: 'call.read' }]);
  await state({ active: false });
  assert(!await shows('#call'));
});
