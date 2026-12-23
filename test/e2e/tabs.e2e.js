const test = require('node:test');
const assert = require('node:assert');
const { open, PHONE } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 3 }, { name: '⌨️ Review', tabs: 1 }, { name: '🌙 Soak', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const doc = async () => (await t.hc.call('doc.get', { name: 'herdr-app' })).value;
const space = async (i) => (await doc()).spaces.find((s) => s.id === t.spaces[i].id);
const live = async () => (await t.hc.call('terminal.list', {})).terminals.map((x) => x.address);
// Polls until `fn` returns something truthy, and returns it.
async function until(fn, what, ms = 5000) {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await sleep(50);
  }
}
const handles = (p = page) => p.locator('.htab').evaluateAll((els) => els.map((e) => e.dataset.rid));
const handle = (id) => `.htab[data-rid="${id}"]`;
const sel = (p = page) => p.evaluate(() => ({ ...window.AM.sel }));
// A mouse drag the gesture engine sees: press on `from`, travel, let go at a point of `to`.
async function drag(from, to, at) {
  const a = await page.locator(from).boundingBox(), b = await page.locator(to).boundingBox();
  const end = at(b);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
  await sleep(200); // the engine swallows clicks for 150 ms after a drag, so the one that ends it is not a pick
}
const tabs = () => t.spaces[0].tabs;
let made; // the tab the `+` test opens

test('the strip shows the seeded tabs in order, the first one active', async () => {
  assert.deepEqual(await handles(), tabs().map((x) => x.id));
  assert.match(await page.locator(handle(tabs()[0].id)).getAttribute('class'), /\bon\b/);
  assert.equal(await page.locator('.htab.on').count(), 1);
  assert.equal(await page.locator('.htab .aicon .sd').count(), 3); // each handle carries its terminal's status dot
});

test('clicking the second handle selects its terminal', async () => {
  await page.click(handle(tabs()[1].id));
  assert.equal((await sel()).conv, tabs()[1].terminal);
  assert.match(await page.locator(handle(tabs()[1].id)).getAttribute('class'), /\bon\b/);
  assert.equal(await page.locator('.htab.on').count(), 1);
});

test('+ then Shell adds a handle, and the doc has the new tab with a live terminal, selected in term mode', async () => {
  await page.click('#tab-add');
  assert.deepEqual(await page.locator('.tmenu [data-run]').allTextContents(), ['Shell', 'Claude', 'Codex', 'Antigravity']);
  await page.click('.tmenu [data-run="shell"]');
  await page.waitForFunction(() => document.querySelectorAll('.htab').length === 4);
  const sp = await space(0);
  assert.equal(sp.tabs.length, 4);
  made = { id: sp.tabs[3].id, terminal: sp.tabs[3].root.children[0].content.terminal };
  assert.match(made.id, /^am-/);
  assert.ok((await live()).includes(made.terminal), 'its terminal is live');
  assert.deepEqual(await handles(), [...tabs().map((x) => x.id), made.id]);
  await page.waitForFunction((a) => window.AM.sel.conv === a, made.terminal);
  assert.equal((await sel()).mode, 'term');
  assert.match(await page.locator(handle(made.id)).getAttribute('class'), /\bon\b/);
  assert.equal(await page.locator('#overlays .tmenu').count(), 0);
});

test('double-click, type, Enter: the doc has that name', async () => {
  const name = page.locator(`${handle(made.id)} .tt`);
  await name.dblclick();
  await page.waitForSelector(`${handle(made.id)} .tt.editing`);
  await page.keyboard.type('🚀 build');
  await page.keyboard.press('Enter');
  await until(async () => (await space(0)).tabs[3].name === '🚀 build', 'the tab name in the doc');
  await page.waitForSelector('.toast');
  assert.equal(await page.locator('.toast').first().textContent(), 'Saved to herdr');
  await page.waitForFunction((s) => document.querySelector(s).textContent === '🚀 build' && !document.querySelector(s).classList.contains('editing'), `${handle(made.id)} .tt`);
  // the sidebar's icon for the same terminal follows
  await page.locator('.sprow.cur .mini[title="🚀 build"]').waitFor();
});

test('dragging the third handle before the first changes the doc order', async () => {
  const [a, b, c] = tabs().map((x) => x.id);
  await drag(handle(c), handle(a), (r) => ({ x: r.x + 4, y: r.y + r.height / 2 }));
  const want = [c, a, b, made.id];
  await until(async () => (await space(0)).tabs.map((x) => x.id).join() === want.join(), 'the tab order in the doc');
  await page.waitForFunction((ids) => [...document.querySelectorAll('.htab')].map((e) => e.dataset.rid).join() === ids, want.join());
  assert.equal((await sel()).conv, made.terminal, 'a drag is not a click');
});

test('close asks first; confirmed, the tab and its terminal are gone and the neighbour is selected', async () => {
  const [, b] = tabs();
  await page.click(`${handle(made.id)} [data-close]`);
  assert.equal(await page.locator('.tconfirm p').textContent(), 'Close this tab? Its terminal ends.');
  await page.click('.tconfirm [data-no]');
  assert.equal(await page.locator('.tconfirm').count(), 0);
  assert.equal((await space(0)).tabs.length, 4);

  await page.click(`${handle(made.id)} [data-close]`);
  await page.click('.tconfirm [data-yes]');
  await until(async () => (await space(0)).tabs.length === 3, 'the tab leaving the doc');
  await until(async () => !(await live()).includes(made.terminal), 'the terminal ending');
  await page.waitForFunction(() => document.querySelectorAll('.htab').length === 3);
  assert.equal((await sel()).conv, b.terminal); // it was last, so the one to its left
  assert.match(await page.locator(handle(b.id)).getAttribute('class'), /\bon\b/);
});

test('selecting a child conversation in the sidebar marks its root tab\'s handle', async () => {
  const root = tabs()[0];
  const kid = await t.hc.call('terminal.run', { argv: ['bash'], cwd: t.folder, parent: root.terminal });
  try {
    await page.click(`.crow[data-conv="${kid.address}"]`);
    assert.equal((await sel()).conv, kid.address);
    assert.deepEqual(await page.locator('.htab.on').evaluateAll((els) => els.map((e) => e.dataset.rid)), [root.id]);
  } finally {
    await t.hc.call('terminal.kill', { terminal: kid.address }).catch(() => {});
  }
});

test('renaming a space in the sidebar changes its name in the doc', async () => {
  const name = page.locator(`.sprow[data-space="${t.spaces[1].id}"] .at`);
  await name.dblclick();
  await page.waitForSelector(`.sprow[data-space="${t.spaces[1].id}"] .at.editing`);
  await page.keyboard.type('🚀 Ship');
  await page.keyboard.press('Enter');
  await until(async () => (await space(1)).name === '🚀 Ship', 'the space name in the doc');
  await page.waitForFunction((id) => document.querySelector(`.sprow[data-space="${id}"] .at`).textContent === 'Ship', t.spaces[1].id);
});

test('renaming a child conversation labels its terminal', async () => {
  await page.click(`.sprow[data-space="${t.spaces[0].id}"]`);
  const kid = await t.hc.call('terminal.run', { argv: ['bash'], cwd: t.folder, parent: tabs()[0].terminal });
  try {
    const name = page.locator(`.crow[data-conv="${kid.address}"] .ct`);
    await name.dblclick();
    await page.waitForSelector(`.crow[data-conv="${kid.address}"] .ct.editing`);
    await page.keyboard.type('fetch worker');
    await page.keyboard.press('Enter');
    await until(async () => (await t.hc.call('terminal.list', {})).terminals.some((x) => x.address === kid.address && x.labels['aimeros.title'] === 'fetch worker'), 'the title label');
    await page.waitForFunction((a) => document.querySelector(`.crow[data-conv="${a}"] .ct`).textContent === 'fetch worker', kid.address);
  } finally {
    await t.hc.call('terminal.kill', { terminal: kid.address }).catch(() => {});
  }
});

test('dragging a space reorders the doc', async () => {
  const [a, b, c] = t.spaces.map((s) => s.id);
  await drag(`.sprow[data-space="${c}"]`, `.sprow[data-space="${a}"]`, (r) => ({ x: r.x + r.width / 2, y: r.y + 3 }));
  const want = [c, a, b];
  await until(async () => (await doc()).spaces.map((s) => s.id).join() === want.join(), 'the space order in the doc');
  await page.waitForFunction((ids) => [...document.querySelectorAll('.spblk')].map((e) => e.dataset.rid).join() === ids, want.join());
});

test('+ in the sidebar head: a name and the current space\'s folder make a space, and it is selected', async () => {
  await page.click(`.sprow[data-space="${t.spaces[0].id}"]`);
  await page.click('#space-add');
  assert.equal(await page.locator('.tform [name=folder]').inputValue(), t.folder);
  await page.keyboard.type('🧪 Lab'); // the name field has the focus
  await page.keyboard.press('Enter');
  const sp = await until(async () => (await doc()).spaces.find((s) => s.name === '🧪 Lab'), 'the new space in the doc');
  assert.equal(sp.folder, t.folder);
  await page.waitForFunction((id) => window.AM.sel.space === id, sp.id);
  assert.equal(await page.locator('.tform').count(), 0);
  assert.match(await page.locator(`.sprow[data-space="${sp.id}"]`).getAttribute('class'), /\bcur\b/);
  assert.deepEqual(await handles(), sp.tabs.map((x) => x.id));
});

test('phone: the tabs are the chip row in chat mode, a tap selects, and the active chip carries the close button', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true, path: `/#/s/${t.spaces[0].id}` });
  const [first, second] = (await space(0)).tabs.map((x) => x.id);
  const term = (id) => phone.evaluate((tab) => window.AM.space().tabs.find((x) => x.id === tab).terminal, id);
  assert.ok(await phone.locator('#tabstrip').isVisible());
  assert.equal((await handles(phone)).length, 3);
  assert.ok(parseFloat(await phone.locator('.htab').first().evaluate((e) => getComputedStyle(e).borderTopLeftRadius)) >= 17, 'a pill');
  await phone.tap(handle(first));
  assert.equal((await sel(phone)).conv, await term(first));
  await phone.tap(handle(second));
  assert.equal((await sel(phone)).conv, await term(second));
  assert.match(await phone.locator(handle(second)).getAttribute('class'), /\bon\b/);
  assert.equal(await phone.locator(`${handle(second)} [data-close]`).count(), 1);
  assert.equal(await phone.locator('.htab [data-close]').count(), 1);
  // in panes mode the row belongs to the panes
  await phone.tap('#mseg button[data-m="panes"]');
  assert.ok(!(await phone.locator('#tabstrip').isVisible()));
  await phone.context().close();
});

test('closing a space\'s last tab closes the space and lands on another one', async () => {
  const gone = t.spaces[2];
  await page.click(`.sprow[data-space="${gone.id}"]`);
  await page.waitForFunction((id) => window.AM.sel.space === id, gone.id);
  await page.click(`${handle(gone.tabs[0].id)} [data-close]`);
  assert.equal(await page.locator('.tconfirm p').textContent(), 'Close the last tab? Its terminal ends and the space closes.');
  await page.click('.tconfirm [data-yes]');
  await until(async () => !(await doc()).spaces.some((s) => s.id === gone.id), 'the space leaving the doc');
  await page.waitForFunction((id) => !document.querySelector(`.sprow[data-space="${id}"]`), gone.id);
  const now = await sel();
  assert.ok(now.space && now.space !== gone.id, 'another space is selected');
});

test('`exit` typed in a tab closes only that tab; typed in the last one, the space\'s card goes', async () => {
  const sp = t.spaces[1];
  const two = await t.api('/api/tab/new', { space: sp.id });
  await page.click(`.sprow[data-space="${sp.id}"]`);
  await page.waitForFunction(([id, n]) => window.AM.sel.space === id && document.querySelectorAll('.htab').length === n, [sp.id, 2]);
  await t.hc.call('terminal.send', { terminal: two.terminal, text: 'exit' });
  await until(async () => (await space(1)).tabs.length === 1, 'the exited tab leaving the doc', 20000);
  assert.deepEqual((await space(1)).tabs.map((x) => x.id), [sp.tabs[0].id], 'the other tab stays');
  await page.waitForFunction((id) => !document.querySelector(`.htab[data-rid="${id}"]`), two.tab);
  assert.ok(await page.locator(`.sprow[data-space="${sp.id}"]`).isVisible(), 'the space stays');

  await t.hc.call('terminal.send', { terminal: sp.tabs[0].terminal, text: 'exit' });
  await until(async () => !(await doc()).spaces.some((s) => s.id === sp.id), 'the space leaving the doc', 20000);
  await page.waitForFunction((id) => !document.querySelector(`.sprow[data-space="${id}"]`), sp.id);
});

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
