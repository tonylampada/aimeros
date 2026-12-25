// The text size (Settings → Appearance → Text): a slider, this device's own. Everything that is read follows it
// as it moves: the chat, a markdown pane, the terminal (xterm, fitted again) and a plugin's view (the GitHub
// plugin, over the bridge). It holds across a reload, is there before the app starts, stays out of another
// device, and at its largest on a small phone nothing runs off the side.
// GitHub is the stand-in for gh (test/fixtures/github/fake-gh.js); a scratch core, nothing reaches the real one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ts-'));
Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: path.join(tmp, 'state.json'), FAKE_GH_OUT: path.join(tmp, 'mode') }); // read by the server the harness starts
const { open } = require('./harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const KEY = 'aimeros.textScale';
let t, page, S, A;
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: A }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const until = async (f, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { if (await f()) return; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const select = (to, p = page) => p.evaluate((x) => window.AM.select(x), to);
const px = (sel, p = page) => p.evaluate((q) => parseFloat(getComputedStyle(document.querySelector(q)).fontSize), sel);
const rootScale = (p = page) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ts').trim());
const stored = (p = page) => p.evaluate((k) => localStorage.getItem(k), KEY);
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.05, `${what}: ${a}, expected ${b}`);
const frame = (p = page) => p.frameLocator('#view .pane.plugin iframe');
const inFrame = (p = page) => frame(p).locator('.ph h1').evaluate((h) => ({ h1: parseFloat(getComputedStyle(h).fontSize), ts: getComputedStyle(document.documentElement).getPropertyValue('--ts').trim(), api: window.aimeros.textScale }));
const termRows = (p = page) => p.locator('#xterm .xterm-rows > div').count();
const appearance = async (p = page) => { await p.evaluate(() => AM.emit('settings.open', { section: 'appearance' })); await p.locator('#textsize').waitFor(); };
const clean = () => assert.deepStrictEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), [], 'the console stayed clean');

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Courier', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id; A = t.spaces[0].tabs[0].terminal;
  await t.api('/api/plugin/enable', { id: 'github', on: true });
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('the slider resizes the chat, a markdown pane, the terminal and a plugin view as it moves; Default puts them back', async () => {
  // what is read, at the default size: a message, a markdown file, a pull request, and then the terminal
  await select({ conv: A, mode: 'chat' });
  await t.api('/api/say', { to: A, text: 'The export is **done**.' });
  await page.locator('#msgs .said .a').waitFor();
  const md = await t.api('/api/pane/open', { space: S, target: path.join(__dirname, '..', 'fixtures', 'panes', 'flight.md') });
  await page.locator(`#view .pane[data-pane="${md.id}"] .doc h1`).waitFor();
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await frame().locator('.ph h1').waitFor();
  await select({ conv: A, mode: 'term' });
  await page.locator('#xterm .xterm-rows > div').first().waitFor();
  const DOC = `#view .pane[data-pane="${md.id}"] .doc`;
  near(await px('#msgs .said .a'), 16, 'the chat');
  near(await px(DOC), 15.5, 'the markdown pane');
  near(await px('#xterm .xterm-rows'), 14, 'the terminal');
  assert.deepEqual(await inFrame(), { h1: 19, ts: '1', api: 1 }, 'the plugin view');
  const rows = await termRows();

  await appearance();
  assert.equal(await page.inputValue('#textsize'), '100');
  assert.equal(await page.textContent('#settings .tsval'), '100%');
  assert.equal(await page.isDisabled('#settings [data-ts-reset]'), true, 'nothing to put back yet');
  assert.match(await page.locator('#settings .sbox').innerText(), /On this device/);
  assert.deepEqual(await page.locator('#textsize').evaluate((r) => [r.min, r.max, r.step]), ['80', '160', '5']);
  near(await px('#settings .tsample'), 16, 'the sample line');

  // as it moves: no reload, nothing saved on the server
  await page.locator('#textsize').fill('140');
  assert.equal(await page.textContent('#settings .tsval'), '140%');
  assert.equal(await rootScale(), '1.4');
  near(await px('#settings .tsample'), 22.4, 'the sample line');
  near(await px('#settings .sn'), 14 * 1.4, "Settings' own rows");
  near(await px('#msgs .said .a'), 22.4, 'the chat');
  near(await px(DOC), 15.5 * 1.4, 'the markdown pane');
  near(await px('#tree .sprow .at'), 14.5 * 1.4, 'the list of spaces');
  await until(async () => (await px('#xterm .xterm-rows')) === 19.5, 'the terminal takes 14 × 1.4, to the half pixel');
  await until(async () => (await termRows()) < rows, 'the terminal was fitted again: fewer rows in the same room');
  await until(async () => (await inFrame()).ts === '1.4', 'the plugin view was told');
  const f = await inFrame();
  near(f.h1, 19 * 1.4, "the pull request's title");
  assert.equal(f.api, 1.4, 'A.textScale');
  assert.equal(await stored(), '1.4');
  assert.equal(await page.isDisabled('#settings [data-ts-reset]'), false);

  // the keyboard moves it a step
  await page.locator('#textsize').press('ArrowLeft');
  assert.equal(await page.textContent('#settings .tsval'), '135%');
  assert.equal(await rootScale(), '1.35');

  await page.click('#settings [data-ts-reset]');
  assert.equal(await page.inputValue('#textsize'), '100');
  assert.equal(await rootScale(), '1');
  assert.equal(await stored(), null, 'the default is no entry at all');
  near(await px('#msgs .said .a'), 16, 'the chat');
  await until(async () => (await px('#xterm .xterm-rows')) === 14 && (await termRows()) === rows, 'the terminal is back');
  await until(async () => (await inFrame()).h1 === 19, 'the plugin view is back');
  await page.keyboard.press('Escape');
  clean();
});

test('a file in the editor: its text follows, and the line numbers stay beside their lines', async () => {
  const log = await t.api('/api/pane/open', { space: S, target: path.join(__dirname, '..', 'fixtures', 'panes', 'flight.log') });
  const ED = `#view .pane.on[data-pane="${log.id}"]`;
  await page.locator(`${ED} .cm-line`).first().waitFor();
  near(await px(`${ED} .cm-scroller`), 12.5, 'the editor');
  // the first numbers and the first lines, by their tops
  const tops = () => page.evaluate((ed) => {
    const top = (e) => Math.round(e.getBoundingClientRect().top);
    return [[...document.querySelectorAll(`${ed} .cm-lineNumbers .cm-gutterElement`)].filter((e) => e.textContent.trim() && e.getBoundingClientRect().height).slice(0, 6).map(top), [...document.querySelectorAll(`${ed} .cm-line`)].slice(0, 6).map(top)];
  }, ED);
  const step = async () => { const [, l] = await tops(); return l[1] - l[0]; };
  const before = await step();
  await page.evaluate(() => AM.ui.setTextScale(1.6));
  near(await px(`${ED} .cm-scroller`), 20, 'the editor at 160%');
  await until(async () => { const [g, l] = await tops(); return l[1] - l[0] > before && JSON.stringify(g) === JSON.stringify(l); }, 'the numbers moved with their lines');
  await page.evaluate(() => AM.ui.setTextScale(1));
  await until(async () => { const [g, l] = await tops(); return l[1] - l[0] === before && JSON.stringify(g) === JSON.stringify(l); }, 'and back');
  clean();
});

test('it holds across a reload, and is on the page before the app starts', async () => {
  await appearance();
  await page.locator('#textsize').fill('125');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  assert.equal(await rootScale(), '1.25');
  await select({ conv: A, mode: 'chat' });
  await page.locator('#msgs .said .a').waitFor();
  near(await px('#msgs .said .a'), 20, 'the chat after a reload');
  await appearance();
  assert.equal(await page.inputValue('#textsize'), '125');
  assert.equal(await page.textContent('#settings .tsval'), '125%');
  await page.keyboard.press('Escape');

  // No flash: with the app's modules held back, the size is already there (index.html sets it in the head).
  const bare = await t.context.newPage();
  await bare.route('**/assets/main.js', (r) => r.abort());
  await bare.goto(t.url);
  await bare.waitForLoadState('domcontentloaded');
  assert.equal(await bare.evaluate(() => !!window.AM), false, 'the app did not start');
  assert.equal(await rootScale(bare), '1.25');
  near(await bare.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize)), 15 * 1.25, 'the page, before the app');
  await bare.close();
});

test('per device: another browser keeps its own size, a second tab of this one follows', async () => {
  const phone = await t.newPage({ viewport: { width: 390, height: 844 } }); // its own context: another device
  assert.equal(await rootScale(phone), '1', 'the desk set 125%; the phone did not hear of it');
  assert.equal(await stored(phone), null);
  await phone.evaluate(() => AM.ui.setTextScale(1.6));
  assert.equal(await rootScale(phone), '1.6');
  assert.equal(await rootScale(), '1.25', 'and the desk kept its own');
  const st = await t.get('/api/state'), se = await t.get('/api/settings');
  assert.doesNotMatch(JSON.stringify([st.settings, se]), /textScale/i, 'nothing of it on the server');
  await phone.close();

  const tab = await t.context.newPage(); // same browser, same storage
  await tab.goto(t.url);
  await tab.waitForSelector('body[data-ready="1"]');
  assert.equal(await rootScale(tab), '1.25');
  await page.evaluate(() => AM.ui.setTextScale(0.8));
  await until(async () => (await rootScale(tab)) === '0.8', 'the other tab follows');
  await tab.close();
  await page.evaluate(() => AM.ui.setTextScale(1));
});

test('160% on a 360px phone: the chat, the panes and every Settings section keep to the width', async () => {
  await t.api('/api/say', { to: A, text: 'A long line with `s3://exports/2026/orders-<n>.parquet` and averyveryverylongunbrokenidentifier_that_keeps_going_and_going_and_going.\n\n| step | status |\n|---|---|\n| read | done |\n\n```js\nconst rows = await db.query("select * from orders where id > $1 limit 500", [cursor]);\n```' });
  const phone = await t.newPage({ viewport: { width: 360, height: 740 } });
  // What may not happen: the page scrolling sideways, or one of these boxes holding something wider than itself.
  // (An inline code chip may lean a few px into the column's own gutter; the scroller is what must hold.)
  const fits = (what, sels) => phone.evaluate(async ({ what, sels }) => {
    await Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))); // a section slides in
    const bad = [];
    if (document.documentElement.scrollWidth > innerWidth) bad.push(`${what}: the page is ${document.documentElement.scrollWidth}px wide`);
    for (const s of sels) for (const e of document.querySelectorAll(s)) if (e.getClientRects().length && e.scrollWidth > e.clientWidth + 1) bad.push(`${what}: ${s} holds ${e.scrollWidth}px in ${e.clientWidth}px`);
    return bad;
  }, { what, sels });
  await select({ conv: A, mode: 'chat' }, phone);
  await phone.locator('#msgs .said').last().waitFor();

  // through the slider, with a finger's page
  await appearance(phone);
  await phone.locator('#textsize').fill('160');
  assert.equal(await rootScale(phone), '1.6');
  const bad = [];
  for (const sec of ['appearance', 'voice', 'notify', 'sounds', 'keyboard', 'plugins', 'extension']) {
    await phone.evaluate((x) => AM.emit('settings.open', { section: x }), sec);
    await phone.waitForSelector(`#settings .sinner[data-sec="${sec}"]`);
    bad.push(...await fits(`Settings → ${sec}`, ['#settings', '#settings .shead', '#settings .spage', '#settings .sgroup', '#settings .srow']));
  }
  await phone.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await phone.click('#plugins .prow[data-plugin="github"] .pgo');
  await phone.waitForSelector('#plugins .pcard[data-plugin="github"]');
  bad.push(...await fits('Settings → Plugins → GitHub', ['#settings .spage', '#settings .sgroup', '#settings .srow']));
  await phone.evaluate(() => document.querySelector('#settings [data-dismiss]').click());
  await phone.waitForSelector('#settings', { state: 'detached' });

  near(await px('#msgs .said .a', phone), 25.6, 'the chat on the phone');
  bad.push(...await fits('chat', ['#left', '#lrow', '#tabstrip', '#lbody', '#scroller', '#dock']));
  await phone.evaluate(() => document.body.classList.add('drawer'));
  bad.push(...await fits('the list of spaces', ['#side', '#tree']));
  await phone.evaluate(() => document.body.classList.remove('drawer'));
  await select({ conv: A, mode: 'term' }, phone);
  await phone.locator('#xterm .xterm-rows > div').first().waitFor();
  assert.equal(await px('#xterm .xterm-rows', phone), 20, 'the terminal on the phone: 12.5 × 1.6');
  bad.push(...await fits('the terminal', ['#term', '#xterm']));
  await phone.evaluate(() => AM.phone('panes'));
  await phone.locator('#view .pane.on').waitFor();
  bad.push(...await fits('the panes', ['#right', '#rstrip', '#addr', '#view']));
  // inside the plugin's frame too
  const pr = await phone.evaluate(() => AM.space().panes.find((x) => /^plugin:/.test(x.url)).id);
  await phone.click(`#panestrip .ptab[data-pane="${pr}"]`);
  await frame(phone).locator('.ph h1').waitFor();
  near(await frame(phone).locator('.ph h1').evaluate((h) => parseFloat(getComputedStyle(h).fontSize)), 18 * 1.6, "the pull request's title on the phone");
  bad.push(...await fits('the pull request in its pane', ['#right', '#rstrip', '#addr', '#view']));
  const wide = await frame(phone).locator('body').evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(wide[0] <= wide[1], `the pull request is ${wide[0]}px wide in ${wide[1]}px`);
  assert.deepEqual(bad, []);

  // and the smallest
  await phone.evaluate(() => AM.ui.setTextScale(0.8));
  await phone.evaluate(() => AM.phone('chat'));
  await select({ conv: A, mode: 'chat' }, phone);
  near(await px('#msgs .said .a', phone), 12.8, 'the chat at 80%');
  assert.ok((await px('#input', phone)) >= 16, 'the composer never goes under 16px on a phone: iOS would zoom into it');
  assert.deepEqual(await fits('chat at 80%', ['#left', '#lrow', '#scroller', '#dock']), []);
  await phone.close();
  clean();
});
