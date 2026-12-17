// Unseen marks and the notice that comes with a sound (lib/unseen.js, features/sidebar.js, tabs.js, notices.js).
// A scratch shell has no agent status, so the server takes one from POST /api/test/status (AIMEROS_TEST).
const test = require('node:test');
const assert = require('node:assert');
const { open, PHONE } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
  page.setDefaultTimeout(5000);
  await t.api('/api/tab/rename', { space: t.spaces[0].id, tab: t.spaces[0].tabs[0].id, name: 'Exporter' });
  await t.api('/api/tab/rename', { space: t.spaces[0].id, tab: t.spaces[0].tabs[1].id, name: 'Packer' });
  await t.api('/api/tab/rename', { space: t.spaces[1].id, tab: t.spaces[1].tabs[0].id, name: 'Reviewer' });
  await page.evaluate(() => { window.played = []; AM.sounds.player = (name, volume, event) => window.played.push(event); });
  await open0(page);
});
test.after(async () => { if (t) await t.stop(); });

const term = (s, i = 0) => t.spaces[s].tabs[i].terminal;
const row = (s) => `.sprow[data-space="${t.spaces[s].id}"]`;
const open0 = async (p) => { await p.evaluate((a) => AM.select({ conv: a }), term(0)); await p.waitForFunction((a) => AM.sel.conv === a, term(0)); };
// The status hc would report, then the state every page gets from it.
const status = (address, st) => t.api('/api/test/status', { terminal: address, status: st });
const has = (address, st, p = page) => p.waitForFunction(([a, v]) => AM.state.spaces.flatMap((s) => s.convs).find((c) => c.address === a).status === v, [address, st]);
// A whole turn. The page has to see `working` before the end, as it would over a real turn's seconds.
const turn = async (address, end = 'done', p = page) => { await status(address, 'working'); await has(address, 'working', p); await status(address, end); };
// Another space, without a second click on a row the last test just clicked (that would be a rename).
const go = async (s, p = page) => { await p.evaluate((id) => AM.select({ space: id }), t.spaces[s].id); await p.waitForFunction((id) => AM.sel.space === id, t.spaces[s].id); };
const unseen = (address, p = page) => p.evaluate((a) => AM.state.spaces.flatMap((s) => s.convs).find((c) => c.address === a).unseen, address);
const marked = (address, kind, p = page) => p.waitForFunction(([a, k]) => AM.state.spaces.flatMap((s) => s.convs).find((c) => c.address === a).unseen === k, [address, kind]);
const patch = (path, body) => page.evaluate(([p, b]) => fetch(p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()), [path, body]);

test('a turn that ends in another space: a ring on its mini icon, a dot on the tile, "1 new" for its status', async () => {
  await turn(term(1));
  await marked(term(1), 'done');
  await page.waitForSelector(`${row(1)} .aicon.mini[data-unseen="done"]`);
  await page.waitForSelector(`${row(1)} .stile .un[data-unseen="done"]`);
  assert.equal(await page.textContent(`${row(1)} .stl.new`), '1 new');
  assert.match(await page.getAttribute(`${row(1)} .aicon.mini`, 'title'), /Reviewer · finished, not seen yet/);
  assert.equal(await page.locator(`${row(0)} .un, ${row(0)} [data-unseen]`).count(), 0, 'the space in front has none');
});

test('working again clears nothing; opening the conversation clears the mark everywhere', async () => {
  await status(term(1), 'working');
  await page.waitForSelector(`${row(1)} .aicon.mini .sd.working`);
  assert.equal(await unseen(term(1)), 'done');
  assert.equal(await page.textContent(`${row(1)} .stl.new`), '1 new');
  await page.click(row(1));
  await marked(term(1), null);
  await page.waitForFunction((sel) => !document.querySelector(sel), `${row(1)} [data-unseen]`);
  assert.equal(await page.textContent(`${row(1)} .stl`), 'working', 'its status is back');
  // It ends while the user has it open: never marked.
  await status(term(1), 'done');
  await has(term(1), 'done');
  assert.equal(await unseen(term(1)), null);
  assert.equal((await t.get('/api/state')).spaces[1].convs[0].unseen, null);
});

test('in the space in front: the ring is on the mini icon and on the tab, amber when blocked, red on an error', async () => {
  await open0(page);
  await turn(term(0, 1), 'blocked');
  await marked(term(0, 1), 'blocked');
  await page.waitForSelector(`${row(0)} .aicon.mini[data-unseen="blocked"]`);
  await page.waitForSelector(`.htab[data-rid="${t.spaces[0].tabs[1].id}"] .aicon[data-unseen="blocked"]`);
  await page.waitForSelector(`${row(0)} .stile .un[data-unseen="blocked"]`);
  assert.equal(await page.textContent(`${row(0)} .stl`), 'blocked', 'the selected space keeps its status');
  assert.equal(await page.locator(`${row(0)} .stl.new`).count(), 0);
  // The most urgent colours the space: an error in the other one beside a finished turn.
  await go(1);
  await turn(term(0), 'error');
  await marked(term(0), 'error');
  await page.waitForSelector(`${row(0)} .stile .un[data-unseen="error"]`);
  assert.equal(await page.textContent(`${row(0)} .stl.new`), '2 new');
  assert.equal(await page.getAttribute(`${row(0)} .stl.new`, 'data-unseen'), 'error');
  // The tab opens the conversation and takes its ring.
  await go(0);
  await page.click(`.htab[data-rid="${t.spaces[0].tabs[1].id}"]`);
  await marked(term(0, 1), null);
  await page.waitForFunction((id) => !document.querySelector(`.htab[data-rid="${id}"] [data-unseen]`), t.spaces[0].tabs[1].id);
});

test('the marks are the server\'s: a phone shows them, and opening one there clears it on the desk', async () => {
  // Left from the last test: Exporter (error), with the desk on Packer.
  if (await unseen(term(0)) !== 'error') { await open0(page); await marked(term(0), null); await page.evaluate((a) => AM.select({ conv: a }), term(0, 1)); await turn(term(0), 'error'); }
  await marked(term(0), 'error');
  const phone = await t.newPage({ viewport: PHONE, path: `/#/s/${t.spaces[1].id}` });
  await marked(term(0), 'error', phone);
  await phone.tap('#hamb');
  await phone.waitForSelector(`${row(0)} .stile .un[data-unseen="error"]`);
  assert.equal(await phone.textContent(`${row(0)} .stl.new`), '1 new');
  await phone.evaluate((a) => AM.select({ conv: a }), term(0));
  await marked(term(0), null, phone);
  await marked(term(0), null);
  await page.waitForFunction((sel) => !document.querySelector(sel), `${row(0)} .un`);
  await phone.context().close();
});

test('a sound comes with a notice: the space, the conversation and what happened; a click opens it', async () => {
  await open0(page);
  await patch('/api/settings', { sounds: { on: true } });
  await page.waitForFunction(() => AM.sounds.global.on === true);
  await page.route('**/api/reply?*', (r) => r.fulfill({ json: { text: 'Reviewed 12 files, two findings.' } }));
  await turn(term(1));
  const reply = page.locator('#notices .notice[data-event="reply"]');
  await reply.waitFor();
  assert.equal((await reply.locator('.n1').innerText()).replace(/\s+/g, ' '), 'Review › Reviewer');
  await page.waitForFunction(() => document.querySelector('#notices .notice[data-event="reply"] .n2').textContent === 'finished · Reviewed 12 files, two findings.');
  assert.equal(await reply.locator('.aicon .sd.done').count(), 1);
  await turn(term(0, 1), 'blocked');
  await page.locator('#notices .notice[data-event="blocked"]').waitFor();
  assert.equal(await page.textContent('#notices .notice[data-event="blocked"] .n2'), 'blocked');
  assert.equal((await page.locator('#notices .notice[data-event="blocked"] .n1').innerText()).replace(/\s+/g, ' '), 'Export › Packer');
  await turn(term(1), 'error');
  await page.locator('#notices .notice[data-event="error"]').waitFor();
  assert.equal(await page.locator('#notices .notice').count(), 3, 'they stack');
  assert.deepEqual(await page.evaluate(() => window.played.splice(0)), ['reply', 'blocked', 'error'], 'one notice per sound');
  // ✕ dismisses one; a click opens the conversation and its notices go.
  await page.click('#notices .notice[data-event="blocked"] .nx');
  assert.equal(await page.locator('#notices .notice').count(), 2);
  assert.equal(await page.evaluate(() => AM.sel.conv), term(0), '✕ opens nothing');
  await reply.click();
  await page.waitForFunction((a) => AM.sel.conv === a, term(1));
  assert.equal(await page.locator('#notices .notice').count(), 0, 'both were about the conversation now open');
  await marked(term(1), null);
});

test('a notice leaves on its own; the conversation in front, a silent space and the switch show none', async () => {
  await open0(page);
  await page.waitForTimeout(4100); // the sounds' burst guard: one per event type every 4 s
  await turn(term(0));
  await turn(term(1));
  await page.locator('#notices .notice[data-event="reply"]').waitFor();
  assert.equal(await page.locator('#notices .notice').count(), 1, 'none for the conversation the user is looking at');
  await page.waitForFunction(() => !document.querySelector('#notices .notice'), null, { timeout: 8000 });
  // A space with its sounds off: no sound, no notice. The mark is still there.
  await patch('/api/space/sounds', { space: t.spaces[1].id, sounds: { on: false } });
  await page.waitForFunction((id) => AM.state.spaces.find((s) => s.id === id).sounds?.on === false, t.spaces[1].id);
  await page.evaluate(() => window.played.splice(0));
  await turn(term(1));
  await has(term(1), 'done');
  assert.equal(await unseen(term(1)), 'done');
  assert.equal(await page.locator('#notices .notice').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.played), []);
  await patch('/api/space/sounds', { space: t.spaces[1].id, sounds: null });
  await page.waitForFunction((id) => !AM.state.spaces.find((s) => s.id === id).sounds, t.spaces[1].id);
  // Settings → Sounds → Show a notice, off: the sound alone.
  await page.evaluate(() => window.played.splice(0));
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="sounds"]');
  await page.click('#settings [data-scope="global"]');
  await page.uncheck('#sounds [name=toast]');
  await page.waitForFunction(() => AM.sounds.global.toast === false);
  await page.keyboard.press('Escape');
  await turn(term(1));
  await page.waitForFunction(() => window.played.length === 1);
  assert.equal(await page.locator('#notices .notice').count(), 0);
  await patch('/api/settings', { sounds: { toast: true } });
  await page.waitForFunction(() => AM.sounds.global.toast === true);
});

test('phone: the notice sits under the header, clear of the composer, and a tap opens the chat', async () => {
  const phone = await t.newPage({ viewport: PHONE, path: `/#/s/${t.spaces[0].id}/${term(0)}/chat` });
  await phone.evaluate(() => { AM.sounds.player = () => {}; });
  await phone.waitForFunction(() => AM.sounds.global.on === true);
  await phone.waitForSelector('#composer');
  await turn(term(0, 1), 'blocked', phone);
  const n = phone.locator('#notices .notice[data-event="blocked"]');
  await n.waitFor();
  const box = await n.boundingBox(), comp = await phone.locator('#composer').boundingBox(), head = await phone.locator('#lrow').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width, JSON.stringify(box));
  assert.ok(box.y >= head.y + head.height, 'under the header');
  assert.ok(box.y + box.height <= comp.y, `above the composer: ${JSON.stringify({ box, comp })}`);
  await phone.tap('#mseg [data-m="panes"]');
  await n.tap();
  await phone.waitForFunction((a) => AM.sel.conv === a && document.body.dataset.m === 'chat', term(0, 1));
  assert.equal(await phone.locator('#notices .notice').count(), 0);
  await phone.context().close();
});

test('no errors in the console', () => assert.deepEqual(t.errors, []));
