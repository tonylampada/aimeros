const test = require('node:test');
const assert = require('node:assert');
const { open, PHONE } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const bg = (p, sel) => p.evaluate((s) => getComputedStyle(document.querySelector(s)).getPropertyValue('--bg').trim(), sel);
const row = (i) => `.sprow[data-space="${t.spaces[i].id}"]`;
// Opens a space unless it is open already: a second click on the same row is a double-click, and that renames it.
const pick = async (i) => { if (!/\bcur\b/.test(await page.locator(row(i)).getAttribute('class'))) await page.click(row(i)); };
const SLOTS = ['side', 'tree', 'loose', 'sidefoot', 'left', 'tabstrip', 'lhead', 'lhead-tools', 'lbody', 'divider', 'right', 'panestrip', 'addr', 'view', 'rtools', 'overlays'];

test('every slot from contracts.md is in the page, in layout A order', async () => {
  for (const id of SLOTS) assert.equal(await page.locator(`#${id}`).count(), 1, `#${id}`);
  const order = (ids) => page.evaluate((list) => list.map((id) => document.getElementById(id)).every((el, i, all) => !i || (all[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)), ids);
  assert.ok(await order(['tabstrip', 'lhead', 'lhead-tools', 'lbody']), 'left half order');
  assert.ok(await order(['panestrip', 'rtools', 'addr', 'view']), 'right half order');
  assert.ok(await page.evaluate(() => ['tabstrip', 'lhead', 'lbody'].every((id) => document.getElementById('left').contains(document.getElementById(id)))));
  assert.ok(await page.evaluate(() => ['panestrip', 'rtools', 'addr', 'view'].every((id) => document.getElementById('right').contains(document.getElementById(id)))));
});

const minis = (i) => page.locator(`${row(i)} .mini`).count();

test('both seeded spaces show, each with its tabs as small icons; no tree for tabs without children', async () => {
  assert.deepEqual(await page.locator('.sprow .at').allTextContents(), ['Export', 'Review']);
  assert.match(await page.locator(row(0)).getAttribute('class'), /\bcur\b/);
  assert.equal(await minis(0), t.spaces[0].tabs.length);
  assert.equal(await minis(1), t.spaces[1].tabs.length);
  assert.equal(await page.locator('.crow').count(), 0);
  assert.equal(await page.evaluate(() => location.hash), `#/s/${t.spaces[0].id}/${t.spaces[0].tabs[0].terminal}/term`);
});

test('the sidebar folds to a rail of space tiles, stays folded across a reload, and a tile still selects', async () => {
  await page.click('#side-fold');
  assert.equal(await page.evaluate(() => document.getElementById('side').offsetWidth), 60);
  assert.ok(!(await page.locator(`${row(0)} .at`).isVisible()), 'names hide');
  assert.ok(await page.locator(`${row(0)} .stile`).isVisible(), 'tiles stay');
  await page.reload();
  await page.waitForSelector(row(0));
  assert.equal(await page.evaluate(() => document.getElementById('side').offsetWidth), 60);
  await page.click('#side-fold');
  assert.equal(await page.evaluate(() => document.getElementById('side').offsetWidth), 292);
});

test('clicking the second space selects it, changes the hash, marks its tab; a reload restores it', async () => {
  await page.click(row(1));
  const want = `#/s/${t.spaces[1].id}/${t.spaces[1].tabs[0].terminal}/term`;
  assert.equal(await page.evaluate(() => location.hash), want);
  assert.match(await page.locator(row(1)).getAttribute('class'), /\bcur\b/);
  assert.match(await page.locator(`${row(1)} .mini`).first().getAttribute('class'), /\bon\b/);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  assert.equal(await page.evaluate(() => location.hash), want);
  assert.match(await page.locator(row(1)).getAttribute('class'), /\bcur\b/);
  assert.deepEqual(await page.evaluate(() => [window.AM.sel.space, window.AM.sel.conv]), [t.spaces[1].id, t.spaces[1].tabs[0].terminal]);
});

test('picking a tab selects it and marks its icon; coming back to the space restores it', async () => {
  await pick(0);
  const second = t.spaces[0].tabs[1].terminal;
  await page.locator('#tabstrip .htab').nth(1).click();
  assert.equal(await page.evaluate(() => window.AM.sel.conv), second);
  await page.waitForFunction((s) => document.querySelectorAll(s)[1]?.classList.contains('on'), `${row(0)} .mini`);
  await page.click(row(1));
  await page.click(row(0));
  assert.equal(await page.evaluate(() => window.AM.sel.conv), second);
});

test('a space theme set through the API is on its row, and on :root once selected', async () => {
  await pick(0);
  await t.api('/api/space/theme', { space: t.spaces[1].id, theme: 'dracula' });
  await page.waitForFunction((sel) => getComputedStyle(document.querySelector(sel)).getPropertyValue('--bg').trim() === '#282a36', row(1));
  assert.equal(await bg(page, row(0)), '#111216');
  assert.equal(await bg(page, ':root'), '#111216');
  const seen = page.evaluate(() => new Promise((ok) => window.AM.on('theme', ok)));
  await page.click(row(1));
  assert.equal(await bg(page, ':root'), '#282a36');
  const th = await seen;
  assert.deepEqual([th.key, th.bg, th.name], ['dracula', '#282a36', 'Dracula']);
  await page.click(row(0));
  assert.equal(await bg(page, ':root'), '#111216');
});

test('a child terminal appears indented under its parent within 2 s', async () => {
  await pick(0);
  const parent = t.spaces[0].tabs[0].terminal;
  const kid = await t.hc.call('terminal.run', { argv: ['bash'], cwd: t.folder, parent });
  try {
    const el = page.locator(`.crow[data-conv="${kid.address}"]`);
    await el.waitFor({ timeout: 2000 });
    assert.equal(await el.getAttribute('data-depth'), '1');
    // drawn right after its parent, and further in
    assert.deepEqual((await page.locator('.crow').evaluateAll((els) => els.map((e) => e.dataset.conv))).slice(0, 2), [parent, kid.address]);
    const x = (a) => page.locator(`.crow[data-conv="${a}"]`).evaluate((e) => e.getBoundingClientRect().left);
    assert.ok(await x(kid.address) > await x(parent));
  } finally {
    await t.hc.call('terminal.kill', { terminal: kid.address }).catch(() => {});
  }
});

test('the gesture engine: a registered rename saves through set, and a rejected one puts the old name back', async () => {
  await pick(0);
  await page.evaluate(() => {
    window.saved = [];
    window.AM.ui.rename.register('space', {
      get: (id) => window.AM.state.spaces.find((s) => s.id === id).name,
      set: (id, v) => (v === 'nope' ? Promise.reject(new Error('refused')) : (window.saved.push([id, v]), Promise.resolve())),
      to: 'to herdr',
    });
  });
  const name = page.locator(`${row(1)} .at`);
  await name.dblclick();
  await page.waitForSelector(`${row(1)} .at.editing`);
  assert.equal(await name.textContent(), '⌨️ Review'); // the whole name is edited, emoji included
  await page.keyboard.type('🚀 Ship');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.saved.length === 1);
  assert.deepEqual(await page.evaluate(() => window.saved[0]), [t.spaces[1].id, '🚀 Ship']);
  await page.waitForSelector('.toast');
  assert.equal(await page.locator('.toast').first().textContent(), 'Saved to herdr');
  await page.waitForFunction((sel) => document.querySelector(sel).textContent === 'Review', `${row(1)} .at`, { timeout: 4000 }); // nothing changed server side: the engine redraws

  await name.dblclick();
  await page.waitForSelector(`${row(1)} .at.editing`);
  await page.keyboard.type('nope');
  await page.keyboard.press('Enter');
  await page.waitForFunction((sel) => document.querySelector(sel).textContent === 'Review', `${row(1)} .at`);
  assert.equal(await page.evaluate(() => window.saved.length), 1);
});

test('the Settings button emits settings.open', async () => {
  const seen = page.evaluate(() => new Promise((ok) => window.AM.on('settings.open', () => ok(true))));
  await page.click('#menu-btn'); await page.click('#settings-btn');
  assert.equal(await seen, true);
});

test('phone: the sidebar is off-screen, the header button brings it in, picking a space closes it', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  const left = () => phone.locator('#side').evaluate((e) => e.getBoundingClientRect());
  const settled = () => phone.waitForFunction(() => { const s = document.getElementById('side'); return s.getAnimations().every((a) => a.playState !== 'running'); });
  assert.ok((await left()).right <= 0, 'starts off-screen');
  assert.ok(await phone.locator('#hamb').isVisible());
  assert.ok(await phone.locator('#mseg').isVisible());
  await phone.tap('#hamb');
  await settled();
  assert.equal((await left()).left, 0);
  await phone.tap(row(1));
  await settled();
  assert.ok((await left()).right <= 0, 'closed after the pick');
  assert.equal(await phone.evaluate(() => window.AM.sel.space), t.spaces[1].id);

  // the chat/panes switch
  const seen = phone.evaluate(() => new Promise((ok) => window.AM.on('phone', ok)));
  await phone.tap('#mseg button[data-m="panes"]');
  assert.equal(await seen, 'panes');
  assert.equal(await phone.evaluate(() => document.body.dataset.m), 'panes');
  assert.ok(!(await phone.locator('#lbody').isVisible()));
  await phone.tap('#mseg button[data-m="chat"]');
  assert.equal(await phone.evaluate(() => document.body.dataset.m), 'chat');
  await phone.context().close();
});

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
