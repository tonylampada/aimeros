// The Settings screen: open and close (×, Esc, back), sections, the phone's push-in, the scope switch,
// and the theme dropdown previewing live. A scratch core; nothing reaches the real one.
const test = require('node:test');
const assert = require('node:assert');
const { open, PHONE } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

const NORD = '#2e3440', DRACULA = '#282a36';
const rootBg = (p = page) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
const gone = (p = page) => p.waitForSelector('#settings', { state: 'detached' });

test('a full screen with a section nav; ×, Esc and back each close it', async () => {
  const before = await page.evaluate(() => history.length);
  await page.click('#menu-btn'); await page.click('#settings-btn');
  const r = await page.evaluate(() => { const b = document.querySelector('#settings').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
  assert.deepEqual(r, [0, 0, 1440, 900], 'it covers the window');
  assert.deepEqual(await page.locator('#settings .snav [data-section]').allTextContents(), ['Appearance', 'Voice', 'Notifications', 'Sounds', 'Extension']);
  assert.equal(await page.getAttribute('#settings .snav [data-section].on', 'data-section'), 'appearance');
  await page.waitForSelector('#settings .tbtn');
  await page.click('#settings [data-section="sounds"]');
  await page.waitForSelector('#settings #sounds [name=on]');
  assert.equal(await page.evaluate(() => history.length), before + 1, 'one history entry, not one per section');
  await page.click('#settings [data-dismiss]');
  await gone();

  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.keyboard.press('Escape');
  await gone();

  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.goBack();
  await gone();
  // the selection's hash survived all of it
  assert.match(await page.evaluate(() => location.hash), /^#\/s\//);
  assert.deepEqual(t.errors, []);
});

test('the scope switch: All spaces or the current space', async () => {
  await page.click(`.sprow[data-space="${t.spaces[0].id}"]`);
  await page.click('#menu-btn'); await page.click('#settings-btn');
  assert.deepEqual(await page.locator('#settings [data-scope]').allTextContents(), ['All spaces', '📦 Export']);
  assert.equal(await page.getAttribute('#settings [data-scope].on', 'data-scope'), 'global');
  assert.equal(await page.locator('#settings .src').count(), 0, 'no inherit lines globally');
  await page.click('#settings [data-scope="space"]');
  await page.waitForSelector('#settings .srow .src');
  assert.match(await page.textContent('#settings .srow .src'), /Inherits All spaces/);
  assert.match(await page.textContent('#settings .sintro'), /📦 Export/);
  // an override shows in the row and as a dot in the nav, and "Use global" drops it
  await t.api('/api/space/theme', { space: t.spaces[0].id, theme: 'nord' });
  await page.waitForSelector('#settings [data-unset="theme"]');
  await page.waitForSelector('#settings [data-section="appearance"] .odot');
  await page.click('#settings [data-section="sounds"]');
  await page.waitForSelector('#sounds [name=silent]');
  assert.equal(await page.locator('#sounds [data-unset]').count(), 0);
  await page.selectOption('#sounds select[name=reply]', 'pop');
  await page.waitForSelector('#sounds [data-unset="reply"]');
  await page.click('#sounds [data-unset="reply"]');
  await page.waitForFunction((id) => !window.AM.state.spaces.find((s) => s.id === id).sounds, t.spaces[0].id);
  await page.click('#settings [data-section="appearance"]');
  await page.click('#settings [data-unset="theme"]');
  await page.waitForFunction((id) => window.AM.state.spaces.find((s) => s.id === id).theme === null, t.spaces[0].id);
  await page.keyboard.press('Escape');
  await gone();
});

test('the space scope shows only what a space can override: theme, voice, language, sounds, push', async () => {
  const id = t.spaces[0].id;
  await page.click(`.sprow[data-space="${id}"]`);
  await page.click('#menu-btn'); await page.click('#settings-btn');
  // All spaces: everything, the servers, engine knobs, auto-read and the devices included.
  await page.click('#settings [data-section="voice"]');
  for (const n of ['stt', 'language', 'tts', 'voice-pt', 'voice-en', 'cfg', 'steps', 'auto']) assert.equal(await page.locator(`#voice [name=${n}]`).count(), 1, n);
  await page.click('#settings [data-section="notify"]');
  await page.waitForSelector('#notify .st');
  assert.equal(await page.locator('#notify [name=gpush]').count(), 1, 'the global push switch');

  await page.click('#settings [data-scope="space"]');
  assert.deepEqual(await page.locator('#settings .snav [data-section]').allTextContents(), ['Appearance', 'Voice', 'Notifications', 'Sounds'], 'no Extension');
  await page.waitForSelector('#notify [name=spush]');
  assert.equal(await page.locator('#notify .st, #notify [data-push]').count(), 0, 'no device list');
  assert.match(await page.textContent('#notify .src'), /Inherits All spaces/);
  await page.uncheck('#notify [name=spush]');
  await page.waitForFunction((sid) => window.AM.state.spaces.find((s) => s.id === sid).push?.on === false, id);
  await page.waitForSelector('#settings [data-section="notify"] .odot');
  assert.equal((await t.api('/api/notify', { body: 'x', space: id })).muted, true);
  await page.click('#notify [data-unset="push"]');
  await page.waitForFunction((sid) => window.AM.state.spaces.find((s) => s.id === sid).push === null, id);
  assert.ok(await page.isChecked('#notify [name=spush]'));

  await page.click('#settings [data-section="voice"]');
  await page.waitForSelector('#voice [name=language]');
  for (const n of ['stt', 'tts', 'cfg', 'steps', 'auto']) assert.equal(await page.locator(`#voice [name=${n}]`).count(), 0, n + ' is global only');
  for (const n of ['voice-pt', 'voice-en']) assert.equal(await page.locator(`#voice [name=${n}]`).count(), 1, n);
  assert.equal(await page.locator('#voice .src').count(), 3, 'language and the two voices, each with its source');
  await page.fill('#voice [name=language]', 'pt');
  await page.click('#voice [type=submit]');
  await page.waitForFunction((sid) => window.AM.state.spaces.find((s) => s.id === sid).voice?.stt?.language === 'pt', id);
  assert.deepEqual(await page.evaluate((sid) => window.AM.state.spaces.find((s) => s.id === sid).voice, id), { stt: { language: 'pt' } });
  await page.click('#voice [data-unset="stt.language"]');
  await page.waitForFunction((sid) => !window.AM.state.spaces.find((s) => s.id === sid).voice, id);

  await page.click('#settings [data-section="sounds"]');
  for (const n of ['silent', 'volume', 'reply']) assert.equal(await page.locator(`#sounds [name=${n}]`).count(), 1, n);
  assert.ok(await page.isEnabled('#sounds [name=volume]'), 'volume can vary by space');
  await page.click('#settings [data-section="appearance"]');
  await page.waitForSelector('#settings .tbtn');

  // Extension open globally, then the space scope: it moves to a section the space has.
  await page.click('#settings [data-scope="global"]');
  await page.click('#settings [data-section="extension"]');
  await page.waitForSelector('#extension');
  assert.equal(await page.locator('#settings [data-section="extension"]').count(), 1);
  await page.keyboard.press('Escape');
  await gone();
  assert.deepEqual(t.errors, []);
});

test('Extension: not detected, then connected with its unlocked domains once the content script answers', async () => {
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="extension"]');
  await page.waitForSelector('#extension .estat');
  assert.match(await page.textContent('#extension .estat'), /Not detected/);
  assert.ok(await page.locator('#settings .sscope').isHidden(), 'device-wide');
  // the server's version, read from extension/manifest.json, names the folder in the steps
  const latest = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'extension', 'manifest.json'), 'utf8')).version;
  assert.equal(await page.getAttribute('#ext-dl', 'href'), '/api/extension.zip');
  await page.waitForFunction((v) => document.querySelector('#extension .esteps').textContent.includes(`aimeros-extension-${v}`), latest);
  const steps = await page.textContent('#extension .esteps');
  for (const s of ['chrome://extensions', 'Developer mode', 'Load unpacked', 'Connect']) assert.ok(steps.includes(s), s);
  assert.equal(await page.locator('#extension .eupd').count(), 0);
  // what extension/content.js posts on this page
  await page.evaluate(() => window.postMessage({ aimeros: 'ext', type: 'state', version: '0.1.0', unlocked: ['example.com', 'docs.example.org'] }, location.origin));
  await page.waitForSelector('#extension .estat.on');
  assert.match(await page.textContent('#extension .estat'), /Connected · v0\.1\.0/);
  // older than the server's: an update notice that keeps the download
  assert.equal(await page.textContent('#extension .eupd'), `Update available: v0.1.0 → v${latest}`);
  assert.ok(await page.locator('#ext-dl').isVisible());
  assert.match(await page.textContent('#extension .esteps'), /click ↻/);
  assert.deepEqual(await page.locator('#extension .sgroup').nth(2).locator('.sn').allTextContents(), ['example.com', 'docs.example.org']);
  // up to date: neither
  await page.evaluate((v) => window.postMessage({ aimeros: 'ext', type: 'state', version: v, unlocked: [] }, location.origin), latest);
  await page.waitForSelector('#extension .eupd', { state: 'detached' });
  assert.equal(await page.locator('#ext-dl').count(), 0);
  await page.keyboard.press('Escape');
  await gone();
});

test('the theme dropdown previews as the pointer and the arrows move, Esc reverts, a click saves', async () => {
  const start = await rootBg();
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings .tbtn');
  await page.hover('#settings .topt[data-theme="nord"]');
  assert.equal(await rootBg(), NORD, 'the whole window shows Nord');
  await page.keyboard.press('ArrowUp'); // dracula sits just above nord
  assert.equal(await rootBg(), DRACULA);
  await page.keyboard.press('Escape');
  assert.equal(await rootBg(), start, 'Esc on the list reverts');
  assert.equal(await page.locator('#settings').count(), 1, 'and leaves settings open');
  assert.equal(await page.evaluate(() => window.AM.state.theme), 'aimeros', 'nothing was saved');
  await page.click('#settings .tbtn');
  await page.click('#settings .topt[data-theme="nord"]');
  await page.waitForFunction(() => window.AM.state.theme === 'nord');
  assert.equal(await rootBg(), NORD);
  await page.keyboard.press('Escape');
  await gone();
  assert.equal(await rootBg(), NORD);
  await t.api('/api/theme', { theme: 'aimeros' });
});

test('on the phone: a list that pushes into a section, back returns, a back swipe closes', async () => {
  const phone = await t.newPage({ viewport: PHONE });
  try {
    await phone.click('#hamb');
    await phone.click('#menu-btn'); await phone.click('#settings-btn');
    await phone.waitForSelector('#settings[data-view="list"]');
    assert.ok(await phone.locator('#settings .spage').isHidden());
    assert.ok(!(await phone.evaluate(() => document.body.classList.contains('drawer'))), 'the drawer closed');
    await phone.click('#settings [data-section="voice"]');
    await phone.waitForSelector('#settings[data-view="section"] #voice');
    assert.equal(await phone.textContent('#settings .stitle'), 'Voice');
    assert.ok(await phone.locator('#settings .snav').isHidden());
    await phone.click('#settings [data-back]');
    await phone.waitForSelector('#settings[data-view="list"]');
    // the browser's back from a section goes to the list, then out
    await phone.click('#settings [data-section="sounds"]');
    await phone.waitForSelector('#settings[data-view="section"] #sounds');
    await phone.goBack();
    await phone.waitForSelector('#settings[data-view="list"]');
    await phone.goBack();
    await gone(phone);
    // × from inside a section closes all of it and leaves no settings entry behind
    await phone.evaluate(() => window.AM.emit('settings.open'));
    await phone.click('#settings [data-section="appearance"]');
    await phone.click('#settings [data-dismiss]');
    await gone(phone);
    await phone.waitForFunction(() => !(history.state && history.state.amSettings));
  } finally { await phone.context().close(); }
  assert.deepEqual(t.errors, []);
});
