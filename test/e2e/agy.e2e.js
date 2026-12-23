// Antigravity CLI (`agy`) in the page (docs/internals.md, "Antigravity CLI"). No real agy runs here: a stand-in
// program of that name is first on the scratch core's PATH.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open } = require('./harness');

let t, page, made;
test.before(async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bin-'));
  fs.writeFileSync(path.join(bin, 'agy'), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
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

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
