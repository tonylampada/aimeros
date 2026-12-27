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
  assert.deepEqual(await page.locator('#settings .snav [data-section]').allTextContents(), ['Appearance', 'Voice', 'Notifications', 'Sounds', 'Keyboard', 'Plugins', 'Devices', 'Extension']);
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
  // All spaces: everything, the servers, engine knobs and the devices included. Auto-read is in the composer, not here.
  await page.click('#settings [data-section="voice"]');
  for (const n of ['stt', 'language', 'tts', 'voice-pt', 'voice-en', 'cfg', 'steps']) assert.equal(await page.locator(`#voice [name=${n}]`).count(), 1, n);
  assert.equal(await page.locator('#voice [name=auto]').count(), 0);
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

test('Extension: the server\'s settings show with or without it; not detected, installed but not connected, connected', async () => {
  const shared = async () => (await t.get('/api/extension')).settings;
  const patch = (extension) => fetch(t.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ extension }) });
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="extension"]');
  await page.waitForSelector('#extension .estat');
  assert.match(await page.textContent('#extension .estat'), /Not detected/);
  assert.ok(await page.locator('#settings .sscope').isHidden(), 'global only');
  // the server's version, read from extension/manifest.json, names the folder in the steps
  const latest = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'extension', 'manifest.json'), 'utf8')).version;
  assert.equal(await page.getAttribute('#ext-dl', 'href'), '/api/extension.zip');
  await page.waitForFunction((v) => document.querySelector('#extension .esteps').textContent.includes(`aimeros-extension-${v}`), latest);
  const steps = await page.textContent('#extension .esteps');
  for (const s of ['chrome://extensions', 'Developer mode', 'Load unpacked', 'Connect this browser', 'Confirm in the tab the extension opens']) assert.ok(steps.includes(s), s);
  assert.ok(!/Options/.test(steps), 'no address to type in the extension\'s options');
  assert.equal(await page.locator('#extension .eupd, #ext-connect, #ext-keys').count(), 0);

  // Sites and unlocked sites are the server's: here without the extension, with a note that says so.
  assert.match(await page.textContent('#extension .enote'), /kept in AimerOS.*not detected in this browser/);
  const tog = (name) => page.locator(`#ext-sites input[data-site="${name}"]`);
  assert.deepEqual(await page.locator('#ext-sites .sn').allTextContents(), ['Slack', 'WhatsApp', 'GitHub']);
  for (const n of ['slack', 'whatsapp', 'github']) assert.ok(await tog(n).isChecked(), n);
  assert.equal((await shared()).set, false);
  await tog('whatsapp').uncheck();
  await page.waitForFunction(() => !document.querySelector('#ext-sites input[data-site="whatsapp"]').checked);
  assert.deepEqual(await shared(), { sites: { slack: true, whatsapp: false, github: true }, unlocked: [], set: true });
  // changed from elsewhere (another browser, the CLI): the switch follows
  await patch({ sites: { github: false, whatsapp: true } });
  await page.waitForFunction(() => !document.querySelector('#ext-sites input[data-site="github"]').checked && document.querySelector('#ext-sites input[data-site="whatsapp"]').checked);
  // unlocked sites: add (typed loosely), listed sorted, × removes
  assert.match(await page.textContent('#ext-unlocked'), /None yet/);
  await page.fill('#ext-add [name=domain]', 'https://www.Example.org/docs');
  await page.press('#ext-add [name=domain]', 'Enter');
  await page.waitForSelector('#ext-unlocked [data-lock="example.org"]');
  await page.fill('#ext-add [name=domain]', 'apps.example.com');
  await page.click('#ext-add button');
  await page.waitForSelector('#ext-unlocked [data-lock="apps.example.com"]');
  assert.deepEqual(await page.locator('#ext-unlocked .edom .sn').allTextContents(), ['apps.example.com', 'example.org']);
  assert.deepEqual((await shared()).unlocked, ['apps.example.com', 'example.org']);
  await page.fill('#ext-add [name=domain]', 'not a domain');
  await page.click('#ext-add button');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((x) => /not a domain/.test(x.textContent)));
  assert.equal(await page.inputValue('#ext-add [name=domain]'), 'not a domain', 'what was typed stays to be fixed');
  assert.deepEqual(t.errors.splice(0), ['Failed to load resource: the server responded with a status of 400 (Bad Request)']);
  await page.click('#ext-unlocked [data-lock="example.org"]');
  await page.waitForSelector('#ext-unlocked [data-lock="example.org"]', { state: 'detached' });
  assert.deepEqual((await shared()).unlocked, ['apps.example.com']);

  // Installed, but this address is not the one it is connected to: what extension/content.js posts on such a page.
  await page.evaluate(() => { window.asked = []; addEventListener('message', (e) => { if (e.source === window && e.data && e.data.aimeros === 'page') window.asked.push(e.data.type); }); });
  await page.evaluate(() => window.postMessage({ aimeros: 'ext', type: 'present', version: '0.1.0' }, location.origin));
  await page.waitForSelector('#ext-connect');
  assert.equal(await page.textContent('#extension .estat'), 'Installed · v0.1.0 · not connected');
  assert.match(await page.textContent('#extension .enote'), /not connected yet/);
  assert.equal(await page.locator('#extension .estat.on, #ext-keys').count(), 0);
  // "Connect this browser" only asks the extension; the extension answers that it opened its question
  await page.click('#ext-connect');
  await page.waitForFunction(() => window.asked.includes('connect'));
  await page.evaluate(() => window.postMessage({ aimeros: 'ext', type: 'connecting', ok: true, asked: true }, location.origin));
  await page.waitForFunction(() => /Confirm in the tab the extension opened/.test(document.querySelector('#extension').textContent));
  assert.equal(await page.locator('#extension .estat.on').count(), 0, 'not connected until the extension says so');

  // Connected: its version and its shortcuts, read-only, with where to change them.
  await page.evaluate(() => window.postMessage({ aimeros: 'ext', type: 'state', version: '0.1.0', unlocked: ['apps.example.com'], shortcuts: [{ name: 'send', shortcut: 'Alt+Shift+S' }, { name: 'read', shortcut: '' }] }, location.origin));
  await page.waitForSelector('#extension .estat.on');
  assert.match(await page.textContent('#extension .estat'), /Connected · v0\.1\.0/);
  assert.equal(await page.locator('#ext-connect, #extension > .enote').count(), 0);
  assert.deepEqual(await page.locator('#ext-keys .srow .sc').allTextContents(), ['Alt+Shift+S', 'not set', '']);
  assert.equal(await page.textContent('#ext-keys kbd'), 'Alt+Shift+S');
  assert.match(await page.textContent('#ext-keys'), /chrome:\/\/extensions\/shortcuts/);
  assert.equal(await page.locator('#ext-keys input, #ext-keys select').count(), 0);
  // older than the server's: an update notice that keeps the download
  assert.equal(await page.textContent('#extension .eupd'), `Update available: v0.1.0 → v${latest}`);
  assert.ok(await page.locator('#ext-dl').isVisible());
  assert.match(await page.textContent('#extension .esteps'), /click ↻/);
  // a change of the server's settings is passed on to the extension at once
  await page.evaluate(() => { window.asked = []; });
  await patch({ sites: { github: true } });
  await page.waitForFunction(() => window.asked.includes('sync'));
  await page.waitForFunction(() => document.querySelector('#ext-sites input[data-site="github"]').checked);
  // up to date: neither
  await page.evaluate((v) => window.postMessage({ aimeros: 'ext', type: 'state', version: v, unlocked: [], shortcuts: [] }, location.origin), latest);
  await page.waitForSelector('#extension .eupd', { state: 'detached' });
  assert.equal(await page.locator('#ext-dl').count(), 0);
  assert.equal(await page.locator('#ext-keys').count(), 0, 'an extension that reports no shortcuts gets no rows');
  await patch({ unlocked: [] });
  await page.keyboard.press('Escape');
  await gone();
  assert.deepEqual(t.errors, []);
});

test('/?settings=extension opens Settings on that section and drops the query', async () => {
  const linked = await t.newPage({ path: '/?settings=extension' });
  try {
    await linked.waitForSelector('#settings [data-section="extension"].on');
    await linked.waitForSelector('#extension .estat');
    assert.equal(await linked.evaluate(() => location.search), '');
    await linked.keyboard.press('Escape');
    await gone(linked);
    await linked.reload();
    await linked.waitForSelector('body[data-ready="1"]');
    assert.equal(await linked.locator('#settings').count(), 0, 'a reload does not open it again');
  } finally { await linked.context().close(); }
  // a section that does not exist opens nothing
  const none = await t.newPage({ path: '/?settings=nope' });
  try {
    await none.waitForSelector('body[data-ready="1"]');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await none.locator('#settings').count(), 0);
    assert.equal(await none.evaluate(() => location.search), '');
  } finally { await none.context().close(); }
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
