// Antigravity CLI (`agy`) in the page (docs/internals.md, "Antigravity CLI"). No real agy runs here: a stand-in
// program of that name is first on the scratch core's PATH (test/fixtures/blocked/fake-agy.js, which draws agy's
// menus and prints what it got).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open } = require('./harness');

let t, page, made;
test.before(async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bin-'));
  fs.copyFileSync(path.join(__dirname, '..', 'fixtures', 'blocked', 'fake-agy.js'), path.join(bin, 'agy'));
  fs.chmodSync(path.join(bin, 'agy'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.AIMEROS_AGY = path.join(bin, 'agy'); // what the server asks for `agy models`
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

test('+ then Antigravity: the tab is an agent with its own icon and name, opened as a chat', async () => {
  await page.click('#tab-add');
  assert.equal(await page.locator('.tmenu [data-run="agy"] .aicon.agy svg path').count(), 2, 'its own glyph, not the shell prompt');
  await page.click('.tmenu [data-run="agy"]');
  await page.waitForFunction(() => document.querySelectorAll('.htab').length === 2);
  const sp = (await t.hc.call('doc.get', { name: 'herdr-app' })).value.spaces[0];
  made = { id: sp.tabs[1].id, terminal: sp.tabs[1].root.children[0].content.terminal };
  const handle = `.htab[data-rid="${made.id}"]`;
  await page.waitForSelector(`${handle} .aicon.agy`);
  assert.match(await page.locator(handle).textContent(), /Antigravity/);
  await page.waitForSelector('.minis .aicon.mini.agy'); // the sidebar draws it too
  // An agent's tab opens as a chat, and the composer names it.
  await page.click(`.htab[data-rid="${t.spaces[0].tabs[0].id}"]`);
  await page.click(handle);
  await page.waitForFunction((a) => window.AM.sel.conv === a && window.AM.sel.mode === 'chat', made.terminal);
  await page.waitForFunction(() => document.querySelector('#input').placeholder === 'Message Antigravity…');
  // The icon is drawn in the agent's own colour, a theme token.
  const colour = await page.locator(`${handle} .aicon.agy`).evaluate((e) => getComputedStyle(e).color);
  const token = await page.evaluate(() => { const d = document.createElement('i'); d.style.color = 'var(--agy)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  assert.equal(colour, token);
});

test('chat: the transcript is drawn as a chat, with tools, an error notice, the model chip, and what comes next', async () => {
  const log = path.join(t.folder, 'agy.jsonl');
  fs.copyFileSync(path.join(__dirname, '..', 'fixtures', 'agy', 'chat.jsonl'), log);
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [made.terminal]: { path: log, kind: 'antigravity' } }));
  await page.evaluate((c) => window.AM.select({ conv: c, mode: 'chat' }), made.terminal);
  const shows = (text) => page.waitForFunction((x) => document.querySelector('#msgs').innerText.includes(x), text);
  await shows('The note says: ship the export on Friday.');
  const text = await page.locator('#msgs').innerText();
  assert.match(text, /Which model are you\?[\s\S]*I am Gemini Helium, at high effort\.[\s\S]*Reply with the single word pong\.[\s\S]*pong/);
  assert.ok(!/USER_REQUEST|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|<hc from/.test(text), 'nothing agy or hc injected is shown');
  assert.equal((await page.locator('#msgs .u.agentmsg .from').first().innerText()).replace(/\s+/g, ' '), 'from t4b lead');
  // Tool calls fold into rows, a failed one marked; an API error and a model change are notices.
  assert.equal(await page.locator('#msgs .notice.error').count(), 1);
  assert.match(await page.locator('#msgs .notice.error').innerText(), /^API error \(attempt 1\)/);
  assert.match(await page.locator('#msgs .notice.info').innerText(), /^Model changed to Gemini Hydrogen · low/);
  assert.match(text, /rm -rf build/);
  // The chip names the model and effort of the last reply, with Antigravity's icon, and the ring its context.
  assert.equal((await page.locator('#chip').innerText()).replace(/\s+/g, ' ').trim(), 'Gemini Hydrogen Low');
  assert.equal(await page.locator('#chip').getAttribute('class'), 'antigravity');
  assert.equal(await page.locator('#chip svg use').getAttribute('href'), '#i-agy');
  assert.equal(await page.locator('#ring').isHidden(), false);
  // A step that lands later shows without a reload.
  fs.appendFileSync(log, JSON.stringify({ step_index: 22, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(), model: 'gemini-helium-high', input_tokens: 900, cache_read_tokens: 100, output_tokens: 5, content: 'Left the build folder alone.' }) + '\n');
  await shows('Left the build folder alone.');
  await page.waitForFunction(() => document.querySelector('#chip').innerText.replace(/\s+/g, ' ').trim() === 'Gemini Helium High');
  // A transcript that is gone or unreadable is no chat, not an error.
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [made.terminal]: { path: path.join(t.folder, 'missing.jsonl'), kind: 'antigravity' } }));
  const r = await t.get('/api/chat?t=' + made.terminal);
  assert.deepEqual([r.items, r.meta], [[], null]);
});

test('blocked: the card says what agy asks, a tap answers, and Write-in takes words', async () => {
  const F = path.join(__dirname, '..', 'fixtures', 'blocked');
  const term = made.terminal;
  const read = async () => (await t.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const ask = async (n, re) => { await t.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+r', ...Array(n).fill('x')] }); await until(re); };
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [term]: { path: path.join(F, 'agy-ask.jsonl'), kind: 'antigravity' } }));
  await page.evaluate((c) => window.AM.select({ conv: c, mode: 'chat' }), term);

  // The folder's trust question: agy's unnumbered menu.
  await ask(2, /> Yes, I trust this folder/);
  await t.api('/api/test/status', { terminal: term, status: 'blocked' });
  await page.waitForSelector('#blocked:not([hidden]) .bo[data-opt]');
  assert.equal(await page.isHidden('#dock'), true, 'the composer is gone');
  assert.match(await page.textContent('#blocked .bt'), /Trust this folder\?/);
  assert.match(await page.textContent('#blocked .why'), /Antigravity asks before it works in a folder it has not seen\. Folder: \/home\/dev\/repos\/devbot/);
  assert.deepEqual(await page.$$eval('#blocked .bo[data-opt]', (bs) => bs.map((b) => b.dataset.opt)), ['1. Yes, I trust this folder', '2. No, exit']);
  await page.click('#blocked .bo[data-opt="1. Yes, I trust this folder"]');
  await until(/picked: Yes, I trust this folder/);

  // A question: its words from the transcript, and "Write-in..." as a field.
  await ask(1, /Which colour[^]*> 1\. Red/);
  await page.waitForFunction(() => /Which colour for the button\?/.test(document.querySelector('#blocked .bt')?.textContent || ''));
  assert.equal(await page.textContent('#blocked .bt'), 'Which colour for the button?');
  assert.match(await page.textContent('#blocked .pill'), /Question/i);
  assert.deepEqual(await page.$$eval('#blocked .bo[data-opt]', (bs) => bs.map((b) => b.dataset.opt)), ['1. Red', '2. Blue']);
  assert.equal(await page.getAttribute('#blocked form.bf', 'data-opt'), '3. Write-in...');
  await page.fill('#blocked form.bf textarea', 'Teal');
  await page.click('#blocked form.bf .bs');
  await until(/wrote: Teal/);

  // A command: "No, cancel" takes words through tab.
  await ask(0, /Run this command\?[^]*> 1\. Yes, run command/);
  await page.waitForFunction(() => /Run this command\?/.test(document.querySelector('#blocked .bt')?.textContent || ''));
  await page.waitForSelector('#blocked form.bf[data-opt="3. No, cancel"] textarea');
  assert.equal(await page.getAttribute('#blocked form.bf textarea', 'placeholder'), 'No, and say what to do instead…');
  await page.fill('#blocked form.bf textarea', 'run only the unit tests');
  await page.click('#blocked form.bf .bs');
  await until(/told: run only the unit tests/);
  // It leaves blocked (here the test says so): the card goes and the composer is back.
  await t.api('/api/test/status', { terminal: term, status: 'working' });
  await page.waitForSelector('#blocked', { state: 'hidden' });
  await page.waitForSelector('#dock', { state: 'visible' });
  await t.api('/api/test/status', { terminal: term, status: null });
});

test('model: the chip opens agy\'s own list, and a switch is typed into its prompt', async () => {
  const term = made.terminal;
  const read = async () => (await t.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const chip = () => page.locator('#chip').innerText().then((x) => x.replace(/\s+/g, ' ').trim());
  await t.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+t'] }); // the stand-in's idle prompt
  await until(/\? for shortcuts/);
  await page.evaluate((c) => window.AM.select({ conv: c, mode: 'chat' }), term);
  await page.waitForSelector('#dock', { state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#chip').innerText.replace(/\s+/g, ' ').trim() === 'Gemini Hydrogen Low');

  await page.click('#chip');
  await page.waitForSelector('#sheetbody [data-model]');
  assert.equal(await page.textContent('#sheetttl'), 'Antigravity model');
  assert.deepEqual(await page.locator('#sheetbody [data-model]').evaluateAll((bs) => bs.map((b) => [b.dataset.model, b.querySelector('span').textContent, !!b.querySelector('small')])),
    [['gemini-helium', 'Gemini Helium', false], ['gemini-4-hydrogen', 'Gemini Hydrogen', true], ['gemini-neon', 'Gemini Neon', false]], 'the list is the one `agy models` printed, the current one marked');
  assert.equal(await page.locator('#sheetbody [data-model] svg use').first().getAttribute('href'), '#i-agy');
  assert.deepEqual(await page.locator('#sheetbody [data-eff]').evaluateAll((bs) => bs.map((b) => [b.dataset.eff, b.classList.contains('on')])), [['low', true], ['medium', false], ['high', false], ['xhigh', false]]);
  assert.equal(await page.isDisabled('#mgo'), true, 'nothing to switch yet');

  await page.click('#sheetbody [data-model="gemini-neon"]');
  await page.click('#sheetbody [data-eff="high"]');
  await page.click('#mgo');
  await until(/Model set to Gemini Neon \(High\)/);
  await page.waitForSelector('#sheet', { state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('#chip').innerText.replace(/\s+/g, ' ').trim() === 'Gemini Neon High');
  assert.equal(await chip(), 'Gemini Neon High');
  assert.equal(await page.locator('#ring').isHidden(), true, 'a model whose window is not known has no ring');

  // Effort alone, from the sheet again.
  await page.click('#chip');
  await page.waitForSelector('#sheetbody [data-model="gemini-neon"].on small');
  await page.click('#sheetbody [data-eff="medium"]');
  await page.click('#mgo');
  await until(/Effort set to medium/);
  await page.waitForFunction(() => document.querySelector('#chip').innerText.replace(/\s+/g, ' ').trim() === 'Gemini Neon Medium');
});

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
