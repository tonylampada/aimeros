// The first page and the first space (features/welcome.js, the New space form in features/sidebar.js), on a
// core nothing has written to: with no space the page says what a space is and offers to make one; New space
// offers the agents found on the machine and a terminal, keeps what this device picked last, says what went
// wrong inside the form, and opens the space on the tab it started. On a phone it is the same, as a bottom sheet.
// `claude` and `codex` here are stand-ins on the scratch core's PATH: no real agent starts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { open, PHONE } = require('./harness');

const SHOTS = process.env.WELCOME_SHOTS;
const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
let t, page, bin;
const text = async (p, sel) => (await p.innerText(sel)).replace(/\s+/g, ' ').trim();
const spaces = async () => (await t.get('/api/state')).spaces;
const options = (p) => p.$$eval('#space-new .topt', (bs) => bs.map((b) => [b.textContent.trim(), b.getAttribute('aria-checked')]));

test.before(async () => {
  bin = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bin-'));
  for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  t = await open({ spaces: [], fresh: true, env: { AIMEROS_AGENTS_PATH: bin } });
  page = t.page;
  page.setDefaultTimeout(10000);
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(bin, { recursive: true, force: true }); });

test('no space yet: the page welcomes, says what a space is, and names the plugins that are off', async () => {
  await page.waitForSelector('#empty .welcome:not([hidden]) #space-first');
  assert.equal(await text(page, '#empty .welcome h3'), 'Welcome to AimerOS');
  assert.match(await text(page, '#empty .welcome'), /A space is a folder you work in: its agents, its terminals and the panes beside them\. Create your first space/);
  const whole = await text(page, '#app');
  for (const old of ['No spaces in herdr yet', 'Pick a terminal', 'No space here']) assert.ok(!whole.includes(old), old);
  assert.ok(await page.isHidden('#right'), 'no pane side: there is no space a pane could belong to');
  await page.waitForSelector('#empty .wplug:not([hidden])');
  const line = await text(page, '#empty .wplug');
  assert.match(line, /^Plugins: .+\. They come built in and start off: turn them on in Settings → Plugins\.$/);
  for (const name of ['GitHub', 'Slack', 'Agent browser', 'Fly']) assert.ok(line.includes(name), name);
  assert.ok(!/hello/i.test(line), 'an example is not one of them');
  await shot(page, 'welcome-desk');
  await page.click('#empty .wplug button');
  await page.waitForSelector('#settings [data-section="plugins"].on');
  await page.keyboard.press('Escape');
  // The line is there only while no plugin is on.
  await t.api('/api/plugin/enable', { id: 'hello' });
  await page.waitForSelector('#empty .wplug', { state: 'hidden' });
  await t.api('/api/plugin/enable', { id: 'hello', on: false });
  await page.waitForSelector('#empty .wplug:not([hidden])');
});

test('the first space: the agents found and a terminal, an error said in the form, and the space opens on what it started', async () => {
  await page.click('#space-first');
  await page.waitForSelector('#space-new');
  assert.deepEqual(await options(page), [['Claude Code', 'true'], ['Codex', 'false'], ['Terminal', 'false']], 'the first of the list, the first time');
  assert.equal(await text(page, '#space-new .thint'), 'Found on this computer: Claude Code, Codex.');
  const box = await page.$eval('#space-new', (e) => { const r = e.getBoundingClientRect(); return (r.left + r.right) / 2 / innerWidth; });
  assert.ok(Math.abs(box - 0.5) < 0.02, 'it stands in the middle');

  // Nothing typed, then a folder that is not there: each is said in the form, which stays.
  await page.click('#space-new .primary');
  assert.equal(await text(page, '#space-new .terr'), 'Give the space a name.');
  await page.fill('#space-new [name=name]', '📦 Export');
  assert.ok(await page.isHidden('#space-new .terr'), 'typing takes the error away');
  const typo = path.join(t.folder, 'exprot');
  await page.fill('#space-new [name=folder]', typo);
  await page.click('#space-new .topt[data-run="codex"]');
  await page.click('#space-new .primary');
  await page.waitForSelector('#space-new .terr:not([hidden])');
  assert.equal(await text(page, '#space-new .terr'), `There is no folder ${typo} on this computer.`);
  assert.equal(await page.locator('.toast').count(), 0, 'in the form, not in a toast');
  assert.deepEqual(await spaces(), []);
  await shot(page, 'newspace-error-desk');

  await page.fill('#space-new [name=folder]', t.folder);
  await page.click('#space-new .primary');
  await page.waitForSelector('#space-new', { state: 'detached' });
  const [sp] = await spaces();
  assert.deepEqual([sp.name, sp.folder, sp.tabs.length], ['📦 Export', t.folder, 1]);
  assert.deepEqual((await t.hc.call('terminal.get', { terminal: sp.tabs[0].terminal })).argv, ['codex'], 'the tab runs what was picked');
  await page.waitForFunction(([s, c]) => window.AM.sel.space === s && window.AM.sel.conv === c && window.AM.sel.mode === 'chat', [sp.id, sp.tabs[0].terminal]);
  await page.waitForSelector('#empty .welcome', { state: 'hidden' });
  assert.ok(await page.isVisible('#right'), 'and the pane side is back');
  assert.deepEqual(t.errors.filter((e) => !/status of 400/.test(e)), [], 'but for the refusal the browser logs');
});

test('New space again: what this device picked last is the one marked', async () => {
  await page.click('#space-add');
  await page.waitForSelector('#space-new');
  assert.deepEqual(await options(page), [['Claude Code', 'false'], ['Codex', 'true'], ['Terminal', 'false']]);
  await shot(page, 'newspace-desk');
  await page.click('#space-new [data-no]');
  await page.waitForSelector('#space-new', { state: 'detached' });
});

test('phone: the same page, and New space is a bottom sheet; a terminal opens in terminal mode', async () => {
  const [sp] = await spaces();
  await t.api('/api/tab/close', { space: sp.id, tab: sp.tabs[0].id });
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  phone.setDefaultTimeout(10000);
  await phone.waitForSelector('#empty .welcome:not([hidden]) #space-first');
  assert.ok(await phone.isHidden('#mseg'), 'no chat/panes switch with no space');
  const fits = await phone.$eval('#empty .welcome', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
  assert.ok(fits, 'inside the phone\'s width');
  await shot(phone, 'welcome-phone');
  await phone.tap('#space-first');
  await phone.waitForSelector('#space-new');
  // It slides up: measured once it has landed.
  const edges = () => phone.$eval('#space-new', (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: innerWidth - r.right, bottom: Math.round(innerHeight - r.bottom) }; });
  await phone.waitForFunction(() => Math.round(innerHeight - document.querySelector('#space-new').getBoundingClientRect().bottom) === 0);
  assert.deepEqual(await edges(), { left: 0, right: 0, bottom: 0 }, 'a sheet from the bottom, edge to edge');
  assert.deepEqual(await options(phone), [['Claude Code', 'true'], ['Codex', 'false'], ['Terminal', 'false']], 'another device: its own last pick, so the first');
  await phone.fill('#space-new [name=name]', '⌨️ Shell');
  await phone.fill('#space-new [name=folder]', t.folder);
  await phone.tap('#space-new .topt[data-run="shell"]');
  await shot(phone, 'newspace-phone');
  await phone.tap('#space-new .primary');
  await phone.waitForSelector('#space-new', { state: 'detached' });
  const made = (await spaces()).find((s) => s.name === '⌨️ Shell');
  assert.match((await t.hc.call('terminal.get', { terminal: made.tabs[0].terminal })).argv.join(' '), /shell$/, 'the core\'s own shell');
  await phone.waitForFunction(([s, c]) => window.AM.sel.space === s && window.AM.sel.conv === c && window.AM.sel.mode === 'term', [made.id, made.tabs[0].terminal]);
  await phone.context().close();
});
