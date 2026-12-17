// Settings → Appearance and the theme table, in a real browser on a scratch core.
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const DRACULA = '#282a36', NORD = '#2e3440';
const row = (i) => `.sprow[data-space="${t.spaces[i].id}"]`;
const bg = (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).getPropertyValue('--bg').trim(), sel);
const bgIs = (sel, want) => page.waitForFunction(([s, w]) => getComputedStyle(document.querySelector(s)).getPropertyValue('--bg').trim() === w, [sel, want]);
const reload = async () => { await page.reload(); await page.waitForSelector('body[data-ready="1"]'); };
const settings = async (scope) => {
  if (!(await page.locator('#settings').count())) { await page.click('#menu-btn'); await page.click('#settings-btn'); }
  await page.click('#settings [data-section="appearance"]');
  await page.click(`#settings [data-scope="${scope}"]`);
};
const pick = async (key) => {
  await page.click('#settings .tbtn');
  await page.click(`#settings .topt[data-theme="${key}"]`);
};

test('settings: Dracula globally recolours the window behind the screen', async () => {
  await settings('global');
  await page.click('#settings .tbtn');
  const names = await page.locator('#settings .topt span').allTextContents();
  assert.ok(names.length >= 16, `${names.length} themes`);
  for (const n of ['Catppuccin Latte', 'Rosé Pine', 'Everforest Dark', 'Ayu Dark', 'GitHub Dark']) assert.ok(names.includes(n), n);
  assert.ok(!names.some((n) => n.startsWith('Same as global')), 'global scope has no "Same as global"');
  // each swatch previews its own theme
  assert.equal(await bg('#settings .topt[data-theme="nord"] .sw'), NORD);
  await page.click('#settings .topt[data-theme="dracula"]');
  await bgIs(':root', DRACULA);
  assert.equal(await page.locator('#settings').count(), 1, 'settings stays open');
  await page.waitForFunction(() => window.AM.state.theme === 'dracula');
  assert.match(await page.textContent('#settings .tbtn'), /Dracula/);
  // every row without a theme of its own follows
  await bgIs(row(0), DRACULA);
  assert.equal(await bg(row(1)), DRACULA);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings', { state: 'detached' });
});

test('a space theme: its row takes it, the window takes it once selected, "Use global" returns it', async () => {
  await t.api('/api/space/theme', { space: t.spaces[1].id, theme: 'nord' });
  await bgIs(row(1), NORD);
  assert.equal(await bg(':root'), DRACULA);
  assert.equal(await bg(row(0)), DRACULA);
  await page.click(row(1));
  await bgIs(':root', NORD);

  await settings('space');
  assert.equal(await page.locator('#settings [data-scope="space"]').textContent(), '⌨️ Review');
  assert.match(await page.textContent('#settings .srow .src'), /This space/);
  assert.match(await page.textContent('#settings .tbtn'), /Nord/);
  await page.click('#settings [data-unset="theme"]');
  await bgIs(':root', DRACULA);
  await bgIs(row(1), DRACULA);
  assert.equal((await t.get('/api/state')).spaces[1].theme, null);
  await page.waitForFunction(() => /Inherits All spaces/.test(document.querySelector('#settings .srow .src').textContent));
  assert.match(await page.textContent('#settings .tbtn'), /Same as global · Dracula/);
  // and back to Nord, this time from the dropdown
  await pick('nord');
  await bgIs(':root', NORD);
  await page.waitForFunction((id) => window.AM.state.spaces.find((s) => s.id === id).theme === 'nord', t.spaces[1].id);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings', { state: 'detached' });
});

test('both themes survive a reload', async () => {
  await reload();
  assert.equal(await bg(':root'), NORD);
  assert.equal(await bg(row(1)), NORD);
  assert.equal(await bg(row(0)), DRACULA);
  await page.click(row(0));
  await bgIs(':root', DRACULA);
  const st = await t.get('/api/state');
  assert.deepEqual([st.theme, st.spaces[0].theme, st.spaces[1].theme], ['dracula', null, 'nord']);
});

// The table itself, read from the page: themes.js is an ES module the server serves, not one node can require.
test('every theme has the same keys, 16 terminal colours, and body text that reaches 4.5 on its background', async () => {
  const themes = await page.evaluate(() => window.AM.ui.themes);
  const keys = (th) => Object.keys(th).filter((k) => k !== 'light').sort();
  const HEX = /^#[0-9a-f]{6}$/;
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const all = Object.entries(themes);
  assert.ok(all.length >= 16, `${all.length} themes`);
  const want = keys(themes.aimeros);
  assert.ok(want.includes('ansi'));
  for (const [k, th] of all) {
    assert.deepEqual(keys(th), want, `${k}: keys`);
    for (const c of want.filter((x) => x !== 'name' && x !== 'ansi')) assert.match(th[c], HEX, `${k}.${c}`);
    assert.equal(th.ansi.length, 16, `${k}: ansi`);
    for (const c of th.ansi) assert.match(c, HEX, `${k}.ansi`);
    assert.ok(contrast(th.fg, th.bg) >= 4.5, `${k}: fg on bg is ${contrast(th.fg, th.bg).toFixed(2)}`);
    // a light theme is one whose background is the lighter of the two
    assert.equal(!!th.light, lum(th.bg) > lum(th.fg), `${k}: light`);
  }
  // what the terminal is handed: xterm's own key names, in ansi's order
  const term = await page.evaluate(() => import('/assets/themes.js').then((m) => m.termTheme(window.AM.ui.theme())));
  const d = themes.dracula;
  assert.deepEqual([term.background, term.foreground, term.black, term.red, term.white, term.brightBlack, term.brightWhite], [d.bg, d.fg, d.ansi[0], d.ansi[1], d.ansi[7], d.ansi[8], d.ansi[15]]);
  assert.equal(Object.keys(term).length, 21);
  assert.deepEqual(t.errors, [], 'the console stayed clean');
});
