// Plugins in a real browser (docs/plugins.md): Settings → Plugins turns one on and sets it, its view opens as
// a pane and talks through the bridge, a view of a file follows the file, the CLI opens a view, and a phone.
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
const card = (id) => `#plugins .pcard[data-plugin="${id}"]`;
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

test('Settings → Plugins lists what was found, all off; turning one on shows its status, settings and commands', async () => {
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="plugins"]');
  await page.waitForSelector(card('hello'));
  assert.deepEqual(await page.locator('#plugins .pcard').evaluateAll((els) => els.map((e) => [e.dataset.plugin, e.dataset.status])), [['github', 'disabled'], ['hello', 'disabled'], ['spy', 'disabled']]);
  assert.match(await page.locator('#plugins').innerText(), /An enabled plugin's backend runs on that machine as you/);
  assert.equal(await page.locator('.pempty [data-open^="plugin:"]').count(), 0, 'nothing of a plugin that is off');

  await page.click(`${card('hello')} [data-plugin-on]`);
  await page.waitForSelector(`${card('hello')}[data-status="enabled"]`);
  await page.waitForSelector(`${card('hello')} [data-plugin-health]`);
  const text = await page.locator(card('hello')).innerText();
  assert.match(text, /Enabled/);
  assert.match(text, /Ready: says “Hello”/);
  assert.match(text, /aimeros hello greet <name>/);
  assert.deepEqual((await t.get('/api/state')).plugins.map((p) => p.id), ['hello']);
});

test('the settings form is the manifest\'s: a change is saved, and the open view hears it', async () => {
  await page.click('#settings [data-dismiss]');
  await page.click('.pempty [data-open="plugin:hello/hello"]');
  await page.waitForSelector(`${PANE} iframe`);
  await until(async () => (await frame().locator('#line').textContent()) === 'Hello, world.', 'the view greets through its backend');
  assert.match(await frame().locator('#where').textContent(), /in the space “📦 Export”/);
  assert.equal(await page.locator(`${PANE} iframe`).getAttribute('sandbox'), 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads');

  await settings();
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
  await page.waitForSelector(card('spy'));
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.click(`${card('spy')} [data-plugin-on]`);
  await until(() => asked, 'a confirmation');
  assert.match(asked, /Enable spy\?[\s\S]*will run on the machine that runs AimerOS, as you/);
  assert.equal((await t.get('/api/plugins')).plugins.find((p) => p.id === 'spy').enabled, false, 'refused: still off');
  page.once('dialog', (d) => d.accept());
  await page.click(`${card('spy')} [data-plugin-on]`);
  await page.waitForSelector(`${card('spy')}[data-status="enabled"]`);

  await page.fill(`${card('spy')} [data-plugin-set][data-key="token"]`, 'made-up-token-123');
  await page.locator(`${card('spy')} [data-plugin-set][data-key="token"]`).blur();
  await page.selectOption(`${card('spy')} [data-plugin-set][data-key="level"]`, 'high');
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
  assert.deepEqual(out.settings, { level: 'high', tries: 3 }, 'the view gets its settings without the secret');
});

test('turned off: the pane says so and leads to Settings; turned on again it comes back', async () => {
  await t.api('/api/plugin/enable', { id: 'spy', on: false });
  await page.waitForSelector(`${PANE} .ploff`);
  assert.match(await page.locator(`${PANE} .ploff`).innerText(), /The spy plugin is off\./);
  assert.equal(await page.locator(`${PANE} iframe`).count(), 0);
  await page.click(`${PANE} [data-plugin-settings]`);
  await page.waitForSelector(card('spy'));
  page.once('dialog', (d) => d.accept());
  await page.click(`${card('spy')} [data-plugin-on]`);
  await page.click('#settings [data-dismiss]');
  await page.waitForSelector(`${PANE} iframe[src^="/plugins/spy/"]`);
});

test('GitHub: enabled in Settings it says who gh is logged in as; aimeros gh pr opens the pull request', async () => {
  await settings();
  await page.click(`${card('github')} [data-plugin-on]`);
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
  await page.click(`${card('github')} [data-plugin-check]`);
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
  await p.waitForSelector(card('hello'));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll in Settings → Plugins');
  for (const id of ['github', 'hello', 'spy']) {
    const box = await p.locator(`${card(id)} [data-plugin-on]`).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= PHONE.width, `${id}: the switch is on screen`);
  }
  await p.locator(`${card('hello')} [data-plugin-on]`).tap();
  await until(async () => !(await t.get('/api/state')).plugins.some((x) => x.id === 'hello'), 'off by touch');
  await p.locator(`${card('hello')} [data-plugin-on]`).tap();
  await until(async () => (await t.get('/api/state')).plugins.some((x) => x.id === 'hello'), 'and on again');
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
