// The sidebar's foot in a real browser: the Menu button, the usage limits as tiny bars and in full, the menu
// opening upward and closing, and the push switch in Settings. The figures are made up and set through
// POST /api/test/usage: the test server reads nobody's Claude or Codex.
const test = require('node:test');
const assert = require('node:assert');
const { open, PHONE } = require('./harness');

const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const set = (usage) => t.api('/api/test/usage', { usage });
const figures = () => {
  const now = Date.now();
  return {
    claude: { at: now - MIN - 5000, five: { pct: 84, resets: now + 72 * MIN }, week: { pct: 41.6, resets: now + 3 * DAY } },
    codex: { at: now - 6 * MIN - 5000, five: null, week: { pct: 2, resets: now + 5 * DAY } },
  };
};
const bars = (p = page) => p.evaluate(() => [...document.querySelectorAll('#menu-btn .uag')].map((a) => [a.dataset.agent,
  ...[...a.querySelectorAll('.ubar')].map((b) => (b.classList.contains('none') ? null : `${b.firstElementChild.className} ${b.firstElementChild.style.width}`))]));
const lines = (p = page) => p.evaluate(() => [...document.querySelectorAll('#sidemenu .uln')].map((l) => `${l.dataset.agent} ${l.querySelector('.ul').textContent} ${l.querySelector('.up').textContent} ${l.querySelector('.ubig b').className}`));
const isOpen = (p = page) => p.locator('#sidemenu').isVisible();

test('no data: one Menu button with no bars and no badge; the menu has only Schedules, Usage by space and Settings', async () => {
  assert.deepEqual(await page.locator('#sidefoot > button').allTextContents(), ['Menu']);
  assert.equal(await page.locator('#menu-btn .uag').count(), 0);
  assert.ok(await page.locator('#menu-btn .umini').isHidden());
  assert.ok(await page.locator('#menu-btn .badge').isHidden());
  assert.equal(await isOpen(), false);
  await page.click('#menu-btn');
  assert.equal(await isOpen(), true);
  assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'true');
  assert.deepEqual(await page.locator('#sidemenu button').allTextContents(), ['Schedules', 'Usage by space', 'Settings']);
  assert.ok(await page.locator('#sidemenu .usage').isHidden());
  assert.ok(await page.locator('#sidemenu .msep').isHidden());
  // Upward: over the button, inside the sidebar.
  const [m, b, s] = await Promise.all(['#sidemenu', '#menu-btn', '#side'].map((sel) => page.locator(sel).boundingBox()));
  assert.ok(m.y + m.height <= b.y + 4, 'above the button');
  assert.ok(m.x >= s.x && m.x + m.width <= s.x + s.width, 'within the sidebar');
});

test('Esc, a press outside and the button itself close it', async () => {
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(), false);
  assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'false');
  await page.click('#menu-btn');
  assert.equal(await isOpen(), true);
  await page.mouse.click(900, 400);
  assert.equal(await isOpen(), false);
  await page.click('#menu-btn');
  await page.click('#menu-btn');
  assert.equal(await isOpen(), false);
});

test('the bars: per agent the 5 hours over the week, coloured by how full; a window with no data shows no bar', async () => {
  await set(figures());
  await page.waitForSelector('#menu-btn .uag.codex');
  assert.deepEqual(await bars(), [['claude', 'warn 84%', 'ok 41.6%'], ['codex', null, 'ok 2%']]);
  assert.match(await page.getAttribute('#menu-btn .uag.claude', 'title'), /^Claude · 5 h 84% · Week 41%$/);
  // 5 hours on top.
  const [five, week] = await Promise.all(['five', 'week'].map((w) => page.locator(`#menu-btn .uag.claude .ubar[data-win="${w}"]`).boundingBox()));
  assert.ok(five.y < week.y);
  assert.equal(await page.locator('#menu-btn .uag.codex .ubar.none').evaluate((e) => getComputedStyle(e).visibility), 'hidden');
});

test('the menu: each limit in full, with its percentage, when it resets and how old the figure is', async () => {
  await page.click('#menu-btn');
  await page.waitForSelector('#sidemenu .uln');
  assert.deepEqual(await lines(), ['claude 5 h 84% warn', 'claude Week 41% ok', 'codex Week 2% ok'], 'Codex has no 5-hour row');
  assert.deepEqual(await page.locator('#sidemenu .uh').evaluateAll((all) => all.map((h) => h.textContent)), ['Claudeupdated 1 min ago', 'Codexupdated 6 min ago']);
  assert.match(await page.textContent('#sidemenu .uln[data-agent="claude"][data-win="five"] .ur'), /^resets \d\d:\d\d \(in 1h1[12]\)$/);
  assert.match(await page.textContent('#sidemenu .uln[data-agent="claude"][data-win="week"] .ur'), /^resets (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d \(in (3d 0h|2d 23h)\)$/);
  assert.ok(await page.locator('#sidemenu .msep').isVisible());
  // The limits sit over Schedules and Settings.
  const [u, s] = await Promise.all(['#sidemenu .usage', '#sched-btn'].map((sel) => page.locator(sel).boundingBox()));
  assert.ok(u.y + u.height <= s.y);
});

test('green under 80%, amber from 80, red from 95; new figures redraw the open menu and the bars', async () => {
  const f = figures();
  f.claude.five.pct = 79.9; f.claude.week.pct = 80; f.codex.week.pct = 95;
  await set(f);
  await page.waitForFunction(() => document.querySelector('#sidemenu .uln[data-agent="codex"] .ubig b.bad'));
  assert.deepEqual(await lines(), ['claude 5 h 79% ok', 'claude Week 80% warn', 'codex Week 95% bad']);
  assert.deepEqual(await bars(), [['claude', 'ok 79.9%', 'warn 80%'], ['codex', null, 'bad 95%']]);
  const colour = (sel) => page.locator(sel).evaluate((e) => getComputedStyle(e).backgroundColor);
  const token = (name) => page.evaluate((n) => { const d = document.createElement('i'); d.style.background = `var(${n})`; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }, name);
  assert.equal(await colour('#menu-btn .uag.claude .ubar[data-win="five"] b'), await token('--ok'));
  assert.equal(await colour('#menu-btn .uag.claude .ubar[data-win="week"] b'), await token('--warn'));
  assert.equal(await colour('#menu-btn .uag.codex .ubar[data-win="week"] b'), await token('--bad'));
});

test('an agent with no data is left out; no data at all takes the bars and the section away', async () => {
  const f = figures();
  await set({ claude: null, codex: f.codex });
  await page.waitForFunction(() => !document.querySelector('#menu-btn .uag.claude'));
  assert.deepEqual(await bars(), [['codex', null, 'ok 2%']]);
  assert.deepEqual(await lines(), ['codex Week 2% ok']);
  // A window whose reset time has passed says nothing any more.
  await set({ claude: { at: Date.now(), five: { pct: 99, resets: Date.now() - MIN }, week: null }, codex: null });
  await page.waitForFunction(() => !document.querySelector('#menu-btn .uag'));
  assert.ok(await page.locator('#menu-btn .umini').isHidden());
  assert.ok(await page.locator('#sidemenu .usage').isHidden());
  assert.ok(await page.locator('#sidemenu .msep').isHidden());
  assert.equal(await isOpen(), true, 'the menu itself stays');
  await page.keyboard.press('Escape');
});

test('Schedules and Settings open from the menu, and the menu closes', async () => {
  await page.click('#menu-btn');
  await page.click('#sched-btn');
  await page.waitForSelector('#schedules');
  assert.equal(await isOpen(), false);
  await page.keyboard.press('Escape');
  await page.click('#menu-btn');
  await page.click('#settings-btn');
  await page.waitForSelector('#settings');
  assert.equal(await isOpen(), false);
});

test('Settings → Notifications: the usage push is on by default, and its switch saves', async () => {
  await page.click('#settings [data-section="notify"]');
  await page.waitForSelector('#notify [name=auto-usage]');
  assert.ok(await page.isChecked('#notify [name=auto-usage]'));
  await page.uncheck('#notify [name=auto-usage]');
  for (let i = 0; i < 50 && (await t.get('/api/settings')).push.usage !== false; i++) await page.waitForTimeout(100);
  assert.equal((await t.get('/api/settings')).push.usage, false);
  await page.keyboard.press('Escape');
});

test('a page opened later starts with the figures', async () => {
  await set(figures());
  const other = await t.newPage();
  try {
    await other.waitForSelector('#menu-btn .uag.codex');
    assert.deepEqual(await bars(other), [['claude', 'warn 84%', 'ok 41.6%'], ['codex', null, 'ok 2%']]);
  } finally { await other.context().close(); }
});

test('the folded sidebar: the button is its icon, the bars go, and the menu opens at full width beside the rail', async () => {
  await page.click('#side-fold');
  assert.ok(await page.locator('#menu-btn .umini').isHidden());
  await page.click('#menu-btn');
  const [m, s] = await Promise.all(['#sidemenu', '#side'].map((sel) => page.locator(sel).boundingBox()));
  assert.ok(m.width > 250 && m.x + m.width > s.x + s.width, 'wider than the rail');
  assert.deepEqual(await page.locator('#sidemenu button').allTextContents(), ['Schedules', 'Usage by space', 'Settings']);
  assert.ok((await page.locator('#settings-btn').boundingBox()).width > 200, 'its items keep their labels');
  assert.equal((await lines()).length, 3);
  await page.keyboard.press('Escape');
  await page.click('#side-fold');
  assert.ok(await page.locator('#menu-btn .umini').isVisible());
});

test('the phone: the same foot inside the drawer', async () => {
  const phone = await t.newPage({ viewport: PHONE });
  try {
    await phone.click('#hamb');
    await phone.waitForSelector('#menu-btn .uag.codex');
    assert.deepEqual(await bars(phone), [['claude', 'warn 84%', 'ok 41.6%'], ['codex', null, 'ok 2%']]);
    await phone.click('#menu-btn');
    assert.equal((await lines(phone)).length, 3);
    const [m, s] = await Promise.all(['#sidemenu', '#side'].map((sel) => phone.locator(sel).boundingBox()));
    assert.ok(m.x >= s.x && m.x + m.width <= s.x + s.width && m.y >= 0, 'inside the drawer');
    await phone.click('#settings-btn');
    await phone.waitForSelector('#settings');
    assert.ok(!(await phone.evaluate(() => document.body.classList.contains('drawer'))), 'the drawer closed');
    assert.equal(await isOpen(phone), false);
  } finally { await phone.context().close(); }
});

test('nothing was logged as an error', () => assert.deepEqual(t.errors, []));
