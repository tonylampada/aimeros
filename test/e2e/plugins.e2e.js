// Plugins in a real browser (docs/plugins.md): Settings → Plugins lists them and turns one on, a plugin's page
// sets it, its view opens as a pane and talks through the bridge, a view of a file follows the file, the CLI
// opens a view, and a phone.
// The plugins are the example (plugins/examples/hello), one made up here, and GitHub on a stand-in for gh.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const MODE = path.join(require('os').tmpdir(), `am-gh-mode-${process.pid}`);
Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_OUT: MODE }); // read by the server the harness starts
const { open, PHONE } = require('./harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
let t, page;
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const settings = (p = page) => p.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
// Settings → Plugins is a list, one line a plugin, and a page for one plugin.
const line = (id) => `#plugins .prow[data-plugin="${id}"]`;
const card = (id) => `#plugins .pcard[data-plugin="${id}"]`;
const into = async (id, p = page) => { await p.click(`${line(id)} .pgo`); await p.waitForSelector(card(id)); };
const lines = (p = page) => p.locator('#plugins .prow').evaluateAll((els) => els.map((e) => [e.dataset.plugin, e.dataset.status, e.querySelector('.pstat').textContent]));
const focused = (sel, p = page) => p.evaluate((q) => !!document.activeElement && document.activeElement === document.querySelector(q), sel);
const top = (p = page) => p.evaluate(() => document.querySelector('#settings .spage').scrollTop);
const mk = (id, manifest) => { fs.mkdirSync(path.join(t.pluginsDir, id), { recursive: true }); fs.writeFileSync(path.join(t.pluginsDir, id, 'plugin.json'), JSON.stringify(manifest)); };
// Settings draws the section anew, so the folders are read again.
const again = async (p = page) => { await p.click('#settings [data-dismiss]'); await settings(p); };
const PANE = '#view .pane.on.plugin';
const frame = (p = page) => p.frameLocator(`${PANE} iframe`);
const until = async (f, what, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return; await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};

// A plugin of the user's, with a backend and a secret: what asks before it is enabled, and what is never shown.
const SPY = {
  'plugin.json': JSON.stringify({
    id: 'spy', name: 'Spy', version: '0.0.1', description: 'Tries what a view must not do.',
    settings: { token: { type: 'string', label: 'Token', secret: true }, level: { type: 'select', label: 'Level', options: ['low', 'high'], default: 'low' }, tries: { type: 'number', label: 'Tries', default: 3 } },
    contributes: { views: { probe: { title: 'Probe' }, sheet: { title: 'Sheet', entry: 'probe.html', file: true } }, backend: 'backend.js' },
  }),
  'backend.js': "exports.routes = (r, ctx) => { r.get('/whoami', () => ({ level: ctx.settings().level, hasToken: !!ctx.settings().token })); };",
  'views/probe.html': `<!doctype html><title>probe</title><script src="/assets/aimeros-plugin.js"></script><pre id="out">…</pre><script>
    (async () => {
      const A = window.aimeros, out = {};
      await A.ready;
      const attempt = async (name, f) => { try { out[name] = await f(); } catch (e) { out[name] = 'refused: ' + e.message; } };
      await attempt('parentDom', () => parent.document.title);
      await attempt('storage', () => localStorage.length);
      await attempt('cookie', () => document.cookie);
      await attempt('appApi', () => fetch('/api/state').then((r) => r.status));
      await attempt('otherPlugin', () => A.fetch('/../hello/greet').then((r) => r.status));
      await attempt('absolute', () => A.fetch('https://example.com/').then((r) => r.status));
      await attempt('anyFile', () => A.openPane('sheet', { file: '/etc/hostname' }));
      await attempt('readFile', () => A.file.read());
      await attempt('own', () => A.get('/whoami'));
      out.settings = A.settings; out.origin = self.origin;
      document.getElementById('out').textContent = JSON.stringify(out);
    })();
  </script>`,
};

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  page = t.page;
  for (const [name, body] of Object.entries(SPY)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, 'spy', name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, 'spy', name), body);
  }
});
test.after(async () => { if (t) await t.stop(); });

test('Settings → Plugins is a list: all off at first; a switch on its line turns one on, and it goes to the top', async () => {
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="plugins"]');
  await page.waitForSelector(line('hello'));
  assert.deepEqual(await lines(), [['browser', 'disabled', 'Off'], ['fly', 'disabled', 'Off'], ['github', 'disabled', 'Off'], ['gps', 'disabled', 'Off'], ['hello', 'disabled', 'Off'], ['slack', 'disabled', 'Off'], ['spy', 'disabled', 'Off']], 'by name, all off');
  assert.match(await page.locator('#plugins').innerText(), /An enabled plugin's backend runs on that machine as you/);
  assert.equal(await page.locator('.pempty [data-open^="plugin:"]').count(), 0, 'nothing of a plugin that is off');
  // A line is the icon, the name, one line of what it does, On or Off, the switch and a way in. No settings here.
  assert.match(await page.locator(line('hello')).innerText(), /^Hello\s+The example plugin of docs\/plugins\.md[^\n]*\s+Off$/);
  assert.equal(await page.locator(`${line('hello')} .pdesc`).evaluate((n) => n.getBoundingClientRect().height < 22), true, 'the description keeps to one line');
  assert.equal(await page.locator('#plugins :is([data-plugin-set], [data-plugin-reload], [data-plugin-search])').count(), 0, 'no fields in the list, and no search for three plugins');
  assert.equal(await page.locator(`${line('hello')} .pgo`).evaluate((n) => getComputedStyle(n).opacity), '0.55', 'one that is off is dimmed');

  await page.click(`${line('hello')} [data-plugin-on]`);
  await page.waitForSelector(`${line('hello')}[data-status="enabled"]`);
  assert.deepEqual(await lines(), [['hello', 'enabled', 'On'], ['browser', 'disabled', 'Off'], ['fly', 'disabled', 'Off'], ['github', 'disabled', 'Off'], ['gps', 'disabled', 'Off'], ['slack', 'disabled', 'Off'], ['spy', 'disabled', 'Off']], 'the ones that are on come first');
  assert.equal(await page.locator(`${line('hello')} .pgo`).evaluate((n) => getComputedStyle(n).opacity), '1');
  assert.equal(await page.isChecked(`${line('hello')} [data-plugin-on]`), true);
  assert.equal(await focused(`${line('hello')} [data-plugin-on]`), true, 'the switch kept the focus');
  assert.equal(await page.locator('#plugins .pcard').count(), 0, 'the switch does not open the page');
  assert.deepEqual((await t.get('/api/state')).plugins.map((p) => p.id), ['hello']);
});

test('a line opens the plugin\'s page: status, settings, commands, views and folder; back is the list where it was', async () => {
  // A window short enough that the list scrolls.
  await page.setViewportSize({ width: 1440, height: 300 });
  await page.evaluate(() => { document.querySelector('#settings .spage').scrollTop = 70; });
  const was = await top();
  assert.ok(was > 0, 'the list is scrolled');
  await into('hello');
  assert.equal(await page.locator('#plugins .prow').count(), 0, 'the page takes the place of the list');
  assert.equal(await top(), 0, 'from its top');
  await page.waitForSelector(`${card('hello')} [data-plugin-health]`);
  const text = await page.locator(card('hello')).innerText();
  assert.match(text, /Hello[\s\S]*On[\s\S]*Ready: says “Hello”/);
  assert.match(text, /SETTINGS[\s\S]*Greeting[\s\S]*Shout/i);
  assert.match(text, /COMMANDS[\s\S]*aimeros hello greet <name>/i);
  assert.match(text, /VIEWS[\s\S]*Hello[\s\S]*In the \+ of the panes[\s\S]*Counter[\s\S]*Opens a file/i);
  assert.match(text, /ABOUT[\s\S]*Version\s+v1\.0\.0[\s\S]*From\s+Example[\s\S]*Folder[\s\S]*examples\/hello/i);
  assert.equal(await page.locator(`${card('hello')} [data-plugin-set]:enabled`).count(), 2, 'its fields can be set');
  assert.equal(await page.locator(`${card('hello')} [data-plugin-offhint]`).count(), 0);
  assert.equal(await page.locator(`${card('hello')} [data-plugin-reload]`).count(), 1);
  // Back, by the page's own way and by the browser's.
  await page.click('#plugins [data-plugin-back]');
  await page.waitForSelector(line('hello'));
  assert.equal(await page.locator('#plugins .pcard').count(), 0);
  assert.equal(await top(), was, 'the list is where it was');
  assert.equal(await focused(`${line('hello')} .pgo`), true, 'on the line that was opened');
  await into('spy');
  await page.goBack();
  await page.waitForSelector(line('spy'));
  assert.equal(await page.locator('#settings').count(), 1, 'a step back leaves the page, not Settings');
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('the page of a plugin that is off: its settings are there, dimmed, and wait for the switch', async () => {
  await into('spy');
  const fields = `${card('spy')} [data-plugin-set]`;
  assert.equal(await page.locator(`${card('spy')} .pstat`).textContent(), 'Off');
  assert.match(await page.locator(`${card('spy')} [data-plugin-offhint]`).innerText(), /Turn it on to configure/);
  assert.equal(await page.locator(fields).count(), 3);
  assert.equal(await page.locator(`${fields}:enabled`).count(), 0, 'no field takes a change while it is off');
  assert.equal(await page.locator(`${card('spy')} [data-part="settings"] .sgroup`).evaluate((n) => getComputedStyle(n).opacity), '0.5', 'and they are dimmed');
  assert.equal(await page.locator(`${card('spy')} :is([data-plugin-reload], [data-plugin-health])`).count(), 0);
  assert.match(await page.locator(card('spy')).innerText(), /VIEWS[\s\S]*Probe[\s\S]*ABOUT[\s\S]*From\s+Yours[\s\S]*Folder/i);
  // Asked for Settings → Plugins from elsewhere (a pane of a plugin that is off): that is the list.
  await settings();
  await page.waitForSelector(line('spy'));
  assert.equal(await page.locator('#plugins .pcard').count(), 0);
  // The switch on the page, off and on again: the fields follow where they stand, and the page stays.
  await into('hello');
  const hello = `${card('hello')} [data-plugin-set]`;
  await page.click(`${card('hello')} [data-plugin-on]`);
  await page.waitForSelector(`${card('hello')}[data-status="disabled"]`);
  assert.equal(await page.locator(`${hello}:enabled`).count(), 0, 'off: nothing to set');
  assert.equal(await page.locator(`${card('hello')} [data-plugin-offhint]`).count(), 1);
  assert.equal(await page.locator(`${card('hello')} :is([data-plugin-reload], [data-plugin-health])`).count(), 0);
  assert.equal(await focused(`${card('hello')} [data-plugin-on]`), true, 'the switch kept the focus');
  await until(async () => !(await t.get('/api/state')).plugins.length, 'it is off on the server');
  await page.click(`${card('hello')} [data-plugin-on]`);
  await page.waitForSelector(`${card('hello')}[data-status="enabled"]`);
  assert.equal(await page.locator(`${hello}:enabled`).count(), 2, 'on again: the fields are back');
  assert.equal(await page.locator(`${card('hello')} [data-plugin-offhint]`).count(), 0);
  await until(async () => (await t.get('/api/state')).plugins.some((p) => p.id === 'hello'), 'it is on on the server');
  await page.click('#plugins [data-plugin-back]');
  await page.waitForSelector(line('hello'));
});

test('a plugin whose manifest does not hold says why on its line, and cannot be turned on', async () => {
  mk('bent', { id: 'bent', name: 'Bent', description: 'Never shown.', settings: { x: { type: 'colour', label: 'X' } } });
  await again();
  await page.waitForSelector(`${line('bent')} .pdesc.bad`);
  assert.match(await page.locator(line('bent')).innerText(), /^Bent\s+settings\.x\.type[^\n]*\s+Error$/);
  assert.equal(await page.locator(`${line('bent')} [data-plugin-on]`).isDisabled(), true);
  await into('bent');
  assert.match(await page.locator(card('bent')).innerText(), /Problem\s+settings\.x\.type/);
  assert.equal(await page.locator(`${card('bent')} [data-plugin-set]`).count(), 0);
  // Its folder goes while its page is open, and the list is asked again (a switch thrown elsewhere): the page
  // gives way to the list.
  fs.rmSync(path.join(t.pluginsDir, 'bent'), { recursive: true });
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await page.waitForSelector(`${line('github')}[data-status="enabled"]`);
  assert.equal(await page.locator('#plugins .pcard').count(), 0);
  assert.equal(await page.locator(line('bent')).count(), 0);
  await t.api('/api/plugin/enable', { id: 'github', on: false });
  await page.waitForSelector(`${line('github')}[data-status="disabled"]`);
  await page.goBack();
  assert.equal(await page.locator('#settings').count(), 0, 'and one step back leaves Settings: the page left no entry behind');
  await settings();
  await page.waitForSelector(line('hello'));
});

test('more than eight plugins: a field on top finds one, and keeps what was typed when the list is drawn again', async () => {
  const more = ['Atlas', 'Beacon', 'Compass', 'Dial', 'Ember', 'Fathom'];
  for (const n of more) mk(n.toLowerCase(), { id: n.toLowerCase(), name: n, version: '1.0.0', description: `${n}, made up for the list.` });
  await again();
  await page.waitForSelector(line('fathom'));
  assert.equal(await page.locator('#plugins [data-plugin-search]').count(), 1, 'thirteen plugins: the field is there');
  assert.deepEqual((await lines()).map((l) => l[0]), ['hello', 'browser', 'atlas', 'beacon', 'compass', 'dial', 'ember', 'fathom', 'fly', 'github', 'gps', 'slack', 'spy']);
  await page.fill('#plugins [data-plugin-search]', 'bea');
  assert.deepEqual(await page.locator('#plugins .prow:visible').evaluateAll((els) => els.map((e) => e.dataset.plugin)), ['beacon']);
  // The list is drawn again under the user's hands (a switch thrown elsewhere): the field and its narrowing stay.
  await t.api('/api/plugin/enable', { id: 'beacon', on: true });
  await page.waitForSelector(`${line('beacon')}[data-status="enabled"]`);
  assert.equal(await page.inputValue('#plugins [data-plugin-search]'), 'bea');
  assert.equal(await focused('#plugins [data-plugin-search]'), true);
  assert.deepEqual(await page.locator('#plugins .prow:visible').evaluateAll((els) => els.map((e) => e.dataset.plugin)), ['beacon']);
  await page.fill('#plugins [data-plugin-search]', 'nothing like it');
  assert.equal(await page.locator('#plugins .pnone').isVisible(), true);
  await t.api('/api/plugin/enable', { id: 'beacon', on: false });
  for (const n of more) fs.rmSync(path.join(t.pluginsDir, n.toLowerCase()), { recursive: true });
  await again();
  await page.waitForSelector(line('hello'));
  await until(async () => (await page.locator('#plugins .prow').count()) === 7, 'the made-up ones are gone');
  assert.equal(await page.locator('#plugins [data-plugin-search]').count(), 0, 'seven plugins: no field');
  assert.equal(await page.locator('#plugins .prow:visible').count(), 7, 'and nothing stays hidden');
});

test('the settings form is the manifest\'s: a change is saved, and the open view hears it', async () => {
  await page.click('#settings [data-dismiss]');
  await page.click('.pempty [data-open="plugin:hello/hello"]');
  await page.waitForSelector(`${PANE} iframe`);
  await until(async () => (await frame().locator('#line').textContent()) === 'Hello, world.', 'the view greets through its backend');
  assert.match(await frame().locator('#where').textContent(), /in the space “📦 Export”/);
  assert.equal(await page.locator(`${PANE} iframe`).getAttribute('sandbox'), 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads');

  await settings();
  await into('hello');
  const greeting = `${card('hello')} [data-plugin-set][data-key="greeting"]`, shout = `${card('hello')} [data-plugin-set][data-key="shout"]`;
  await page.waitForSelector(greeting);
  await page.fill(greeting, 'Olá');
  // The list is drawn again under the user's hands (another device flips a switch): what they typed stays.
  await fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'hello', settings: { shout: true } }) });
  await until(() => page.isChecked(shout), 'the section took the change from elsewhere');
  assert.deepEqual(await page.evaluate((sel) => { const i = document.querySelector(sel); return [i.value, document.activeElement === i]; }, greeting), ['Olá', true], 'the field kept its text and the caret');
  assert.equal((await t.get('/api/state')).plugins[0].settings.greeting, 'Hello', 'not saved before the user leaves the field');
  await page.locator(greeting).blur();
  await until(async () => { const s = (await t.get('/api/state')).plugins[0].settings; return s.greeting === 'Olá' && s.shout === true; }, 'the settings are saved');
  await page.click('#settings [data-dismiss]');
  await until(async () => (await frame().locator('#line').textContent()) === 'OLÁ, WORLD!', 'the open view takes the new settings');
});

test('the view talks through the bridge: its own backend, another pane, the app\'s colours', async () => {
  await frame().locator('#name').fill('Ann');
  await frame().locator('#greet').click();
  await until(async () => (await frame().locator('#line').textContent()) === 'OLÁ, ANN!', 'a greeting by name');
  // The view's colours are the app's, and follow a change of theme.
  const bg = () => frame().locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
  const app = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  const was = await bg();
  await t.api('/api/theme', { theme: 'nord' });
  await until(async () => (await bg()) === 'rgb(46, 52, 64)', 'the view is Nord like the app');
  assert.equal(await frame().locator(':root').evaluate((r) => getComputedStyle(r).getPropertyValue('--acc').trim()), '#88c0d0');
  await t.api('/api/theme', { theme: 'aimeros' });
  await until(async () => (await bg()) === was, 'and back');

  await frame().locator('#other').click();
  await until(async () => (await t.get(`/api/pane/list?space=${t.spaces[0].id}`)).panes.some((p) => p.url === 'plugin:hello/hello?name=Ann'), 'the view opened a second pane');
  await until(async () => (await frame().locator('#line').textContent().catch(() => '')) === 'OLÁ, ANN!', 'which greets Ann from its params');
  assert.match(await page.locator('#addr').innerText(), /hello\/hello/);
});

test('a reload brings the panes back as they were', async () => {
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForSelector(`${PANE} iframe`);
  await until(async () => (await frame().locator('#line').textContent().catch(() => '')) === 'OLÁ, ANN!', 'the active plugin pane after a reload');
  assert.equal(await page.locator('#view .pane.plugin').count() >= 1, true);
});

test('aimeros hello counter <file>: a view of a file, changed from the pane and from the disk', async () => {
  const file = path.join(t.folder, 'count.json');
  const id = await cli('hello', 'counter', 'count.json');
  assert.match(id, /^p\w+$/);
  await page.waitForSelector(`${PANE}[data-pane="${id}"] iframe`);
  await until(async () => (await frame().locator('#count').textContent().catch(() => '')) === '0', 'an empty file counts 0');
  await frame().locator('#plus').click();
  await frame().locator('#plus').click();
  await until(() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).count === 2; } catch { return false; } }, 'the pane wrote the file');
  // An agent edits the file: the open view follows.
  fs.writeFileSync(file, '{ "count": 40 }\n');
  await until(async () => (await frame().locator('#count').textContent()) === '40', 'the view took the file from the disk');
  await frame().locator('#plus').click();
  await until(() => JSON.parse(fs.readFileSync(file, 'utf8')).count === 41, 'and writes on top of it');
  // "Tell the agent" puts words in the composer, unsent.
  await frame().locator('#tell').click();
  await until(async () => /The counter in .*count\.json is at 41\./.test(await page.evaluate(() => (document.querySelector('#composer textarea, #input, textarea') || {}).value || '')), 'the words are in the composer');
});

test('aimeros hello greet opens the view for the caller\'s space; aimeros plugins lists it', async () => {
  const id = await cli('hello', 'greet', 'Bob');
  await page.waitForSelector(`${PANE}[data-pane="${id.split('\n').pop()}"] iframe`);
  await until(async () => (await frame().locator('#line').textContent().catch(() => '')) === 'OLÁ, BOB!', 'the view the CLI opened');
  assert.match(await cli('plugins'), /^hello {2}enabled {2}Hello 1\.0\.0/m);
});

test('a plugin of the user\'s with a backend asks first; its view is boxed in, and its secret stays on the server', async () => {
  await settings();
  await page.waitForSelector(line('spy'));
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.click(`${line('spy')} [data-plugin-on]`);
  await until(() => asked, 'a confirmation');
  assert.match(asked, /Enable spy\?[\s\S]*will run on the machine that runs AimerOS, as you/);
  assert.equal((await t.get('/api/plugins')).plugins.find((p) => p.id === 'spy').enabled, false, 'refused: still off');
  page.once('dialog', (d) => d.accept());
  await page.click(`${line('spy')} [data-plugin-on]`);
  await page.waitForSelector(`${line('spy')}[data-status="enabled"]`);
  await into('spy');

  await page.fill(`${card('spy')} [data-plugin-set][data-key="token"]`, 'made-up-token-123');
  await page.locator(`${card('spy')} [data-plugin-set][data-key="token"]`).blur();
  // A select that is open (a phone's picker is up) is not drawn anew under the user: the choice would be lost.
  const level = `${card('spy')} [data-plugin-set][data-key="level"]`, tries = `${card('spy')} [data-plugin-set][data-key="tries"]`;
  await page.focus(level);
  await page.evaluate((sel) => { document.querySelector(sel).dataset.mark = 'open'; }, level);
  await fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'spy', settings: { tries: 5 } }) });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.evaluate((sel) => document.querySelector(sel).dataset.mark, level), 'open', 'the open select stayed the same');
  await page.selectOption(level, 'high');
  await until(async () => (await t.get('/api/plugins')).plugins.find((p) => p.id === 'spy').values.level === 'high', 'the choice is saved');
  await page.locator(level).blur();
  await until(async () => (await page.inputValue(tries)) === '5', 'drawn again once the select let go');
  await page.waitForSelector(`${card('spy')} [data-plugin-clear]`);
  assert.equal(await page.inputValue(`${card('spy')} [data-plugin-set][data-key="token"]`), '', 'the secret is not put back in the form');
  assert.ok(!(await page.content()).includes('made-up-token-123'));
  assert.ok(!JSON.stringify(await page.evaluate(() => AM.state)).includes('made-up-token-123'));

  await page.click('#settings [data-dismiss]');
  await t.api('/api/pane/open', { space: t.spaces[0].id, target: 'plugin:spy/probe' });
  await page.waitForSelector(`${PANE} iframe[src^="/plugins/spy/"]`);
  let out;
  await until(async () => { try { out = JSON.parse(await frame().locator('#out').textContent()); return true; } catch { return false; } }, 'the probe finished');
  assert.match(out.parentDom, /^refused: /, 'the app\'s page is out of reach');
  assert.match(out.storage, /^refused: /);
  assert.match(String(out.cookie), /^refused: /);
  assert.equal(out.origin, 'null');
  assert.match(String(out.appApi), /^refused: /, 'no call to the app\'s own API');
  assert.match(String(out.otherPlugin), /^refused: /, 'nor to another plugin\'s routes');
  assert.equal(out.absolute, 404, 'an absolute address is only a path of its own routes, where nothing answers');
  assert.match(String(out.anyFile), /^refused: a view of a file is opened by the user/, 'a view cannot bind itself to a file of its choosing');
  assert.match(String(out.readFile), /^refused: this view is not bound to a file/);
  assert.ok(!(await t.get(`/api/pane/list?space=${t.spaces[0].id}`)).panes.some((p) => p.path === '/etc/hostname'));
  assert.deepEqual(out.own, { level: 'high', hasToken: true });
  assert.deepEqual(out.settings, { level: 'high', tries: 5 }, 'the view gets its settings without the secret');
});

test('turned off: the pane says so and leads to Settings; turned on again it comes back', async () => {
  await t.api('/api/plugin/enable', { id: 'spy', on: false });
  await page.waitForSelector(`${PANE} .ploff`);
  assert.match(await page.locator(`${PANE} .ploff`).innerText(), /The spy plugin is off\./);
  assert.equal(await page.locator(`${PANE} iframe`).count(), 0);
  await page.click(`${PANE} [data-plugin-settings]`);
  await page.waitForSelector(line('spy'));
  page.once('dialog', (d) => d.accept());
  await page.click(`${line('spy')} [data-plugin-on]`);
  await page.click('#settings [data-dismiss]');
  await page.waitForSelector(`${PANE} iframe[src^="/plugins/spy/"]`);
});

test('GitHub: enabled in Settings it says who gh is logged in as; aimeros gh pr opens the pull request', async () => {
  await settings();
  await page.click(`${line('github')} [data-plugin-on]`);
  await page.waitForSelector(`${line('github')}[data-status="enabled"]`);
  await into('github');
  await page.waitForSelector(`${card('github')} [data-plugin-health]`);
  assert.match(await page.locator(card('github')).innerText(), /From the gh CLI on this machine · github\.com[\s\S]*Connected as octo-tester[\s\S]*Check again/);
  assert.strictEqual(await page.locator(`${card('github')} [data-plugin-set="github"][data-key="confirm"]`).isDisabled(), true, 'Ask before submitting a review: always on');
  assert.strictEqual(await page.locator(`${card('github')} [data-plugin-set="github"][data-key="links"]`).isChecked(), true, 'Open GitHub links here: on unless turned off');
  assert.match(await page.locator(card('github')).innerText(), /aimeros gh pr <url \| owner\/repo#n \| n>/);
  await page.click('#settings [data-dismiss]');
  const id = await cli('gh', 'pr', 'acme/rocket#12');
  await page.waitForSelector(`${PANE}[data-pane="${id}"] iframe`);
  await until(async () => /Double the thrust and document the nozzle/.test(await frame().locator('.ph h1').innerText().catch(() => '')), 'the pull request from the backend');
  await until(() => page.evaluate(() => AM.space().panes.some((p) => p.title === 'PR #12')), 'the view named its pane');
});

test('GitHub with gh logged out: Settings says what is wrong, the command to run, and checks again', async () => {
  fs.writeFileSync(MODE, 'logged-out');
  await settings();
  // Its line in the list says so, without going in.
  await page.waitForSelector(`${line('github')} .pdesc.warn`);
  assert.match(await page.locator(line('github')).innerText(), /^GitHub\s+gh is not logged in on this machine\s+On$/);
  await into('github');
  const warn = page.locator(`${card('github')} .pwarn`);
  await warn.waitFor();
  assert.match(await warn.innerText(), /gh is not logged in on this machine[\s\S]*Nothing is stored in AimerOS[\s\S]*\$\s*gh auth login[\s\S]*Copy[\s\S]*Check again[\s\S]*Open a terminal/);
  fs.writeFileSync(MODE, '');
  await page.click(`${card('github')} [data-plugin-check]`);
  await warn.waitFor({ state: 'detached' });
  assert.match(await page.locator(card('github')).innerText(), /Connected as octo-tester/);
  // "Open a terminal" gives a place to run the command: a new tab in the space, with Settings out of the way.
  fs.writeFileSync(MODE, 'logged-out');
  await page.click(`${card('github')} [data-plugin-check]`);
  await warn.waitFor();
  const tabs = await page.evaluate(() => AM.space().convs.length);
  await warn.locator('[data-plugin-term]').click();
  await until(() => page.evaluate((n) => AM.space().convs.length === n + 1 && AM.sel.mode === 'term' && !document.querySelector('#settings'), tabs), 'a terminal tab is open and shown');
  fs.writeFileSync(MODE, '');
});

test('on a phone: the section fits, a plugin is turned on by touch, the view fills the pane', async () => {
  const p = await t.newPage({ viewport: PHONE });
  await settings(p);
  await p.waitForSelector(line('hello'));
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fits(), 'no sideways scroll in Settings → Plugins');
  for (const id of ['github', 'hello', 'spy']) {
    const box = await p.locator(`${line(id)} [data-plugin-on]`).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= PHONE.width, `${id}: the switch is on screen`);
    assert.ok(box.height <= 26, `${id}: and is a switch, not a block`);
  }
  await p.locator(`${line('hello')} [data-plugin-on]`).tap();
  await until(async () => !(await t.get('/api/state')).plugins.some((x) => x.id === 'hello'), 'off by touch');
  await p.waitForSelector(`${line('hello')}[data-status="disabled"]`);
  assert.deepEqual(await lines(p), [['github', 'enabled', 'On'], ['spy', 'enabled', 'On'], ['browser', 'disabled', 'Off'], ['fly', 'disabled', 'Off'], ['gps', 'disabled', 'Off'], ['hello', 'disabled', 'Off'], ['slack', 'disabled', 'Off']], 'off: after the ones that are on');
  assert.equal(await p.locator('#plugins .pcard').count(), 0, 'a touch on the switch does not open the page');
  // A touch on the line opens the page; the header names it, and its back is the way to the list.
  await p.locator(`${line('hello')} .pgo`).tap();
  await p.waitForSelector(card('hello'));
  assert.equal(await p.locator('#settings .stitle').textContent(), 'Hello');
  assert.equal(await p.locator('#plugins [data-plugin-back]').isVisible(), false, 'the header has the back');
  assert.ok(await fits(), 'the page fits');
  assert.equal(await p.locator(`${card('hello')} [data-plugin-set]:enabled`).count(), 0, 'off: nothing to set');
  assert.match(await p.locator(`${card('hello')} [data-plugin-offhint]`).innerText(), /Turn it on to configure/);
  await p.locator(`${card('hello')} [data-plugin-on]`).tap();
  await until(async () => (await t.get('/api/state')).plugins.some((x) => x.id === 'hello'), 'and on again');
  await p.waitForSelector(`${card('hello')} [data-plugin-set][data-key="greeting"]:enabled`);
  assert.equal((await p.locator(`${card('hello')} [data-plugin-on]`).boundingBox()).height <= 26, true);
  assert.ok(await fits(), 'on, with its fields, it still fits');
  await p.locator('#settings [data-back]').tap();
  await p.waitForSelector(line('hello'));
  assert.equal(await p.locator('#settings .stitle').textContent(), 'Plugins');
  assert.equal(await p.locator('#settings').getAttribute('data-view'), 'section', 'back to the list of plugins, not out of the section');
  await p.click('#settings [data-dismiss]');
  await p.evaluate(() => window.AM.phone('panes'));
  await cli('hello', 'greet', 'Phone');
  await p.waitForSelector(`${PANE} iframe`);
  const fr = frame(p);
  await until(async () => (await fr.locator('#line').textContent().catch(() => '')) === 'OLÁ, PHONE!', 'the view on the phone');
  const box = await p.locator(`${PANE} iframe`).boundingBox();
  assert.ok(box.width >= PHONE.width - 2 && box.height > 400, 'the view fills the pane');
  assert.ok(await fr.locator('body').evaluate((b) => b.scrollWidth <= innerWidth), 'and does not scroll sideways');
  assert.equal(await fr.locator('#greet').evaluate((b) => b.getBoundingClientRect().height >= 36), true, 'buttons a finger can hit');
  await p.close();
});

test('the console stayed clean', () => {
  // The probe's refused calls are the browser doing its job, and it says so in the console.
  const real = t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|Failed to read|net::ERR|CORS|Access to fetch/i.test(e));
  assert.deepEqual(real, []);
});
