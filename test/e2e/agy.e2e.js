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

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
