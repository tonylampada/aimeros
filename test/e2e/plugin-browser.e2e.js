// The Browser plugin in a real browser, twice over (plugins/browser): the plugin starts a headless Chrome of its
// own, an "agent" drives it through its debugging port (Playwright over CDP), and the pane shows that Chrome's
// page live and takes the user's mouse, keys and touches. The pages are served by this test; no real site is
// opened. The profiles the "Profile" setting lists are stand-ins in a temporary folder: the user's own are
// never read (AIMEROS_BROWSER_PROFILES, and no profile is looked for at all under a test without it).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');
const { chromium } = require('playwright-core');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-browser-'));
// A stand-in for a person's Chrome: its `Local State` names two profiles, and each folder has something to copy.
const FAKE = path.join(tmp, 'google-chrome');
for (const [folder, mark] of [['Default', 'first'], ['Profile 1', 'second']]) {
  fs.mkdirSync(path.join(FAKE, folder, 'Cache'), { recursive: true });
  fs.writeFileSync(path.join(FAKE, folder, 'Preferences'), '{}');
  fs.writeFileSync(path.join(FAKE, folder, 'marker.txt'), mark);
  fs.writeFileSync(path.join(FAKE, folder, 'Cache', 'big.bin'), 'not worth copying');
}
fs.writeFileSync(path.join(FAKE, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Ana', user_name: 'ana@example.com' }, 'Profile 1': { name: 'Work', user_name: '' } } } }));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

const { open, pointerIn, PHONE } = require('./harness');
const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const SHOTS = process.env.BROWSER_SHOTS;
const W = 1280, H = 800;
let t, page, S, T0, PORT, site, base, agent, apage, measured = {};
// What is pasted with the pane's paste button, as a password would be: made up, and looked for everywhere after.
const CLIP = 'zx-Clipboard-41!pw', BOX = 'qv-Box-92#pw';
const said = []; // every line the pages wrote to their consoles, of any kind
const hear = (p) => p.on('console', (m) => said.push(m.text()));

const PAGE_A = `<!doctype html><title>Alpha page</title><body style="margin:0;font:16px sans-serif;background:#fff">
<div id="red" style="position:absolute;left:0;top:0;width:200px;height:120px;background:rgb(220,0,0)"></div>
<button id="go" aria-label="Go now" style="position:absolute;left:300px;top:40px;width:200px;height:80px;font-size:20px" onclick="window.clicked=(window.clicked||0)+1;document.getElementById('red').style.background='rgb(0,150,0)'">go</button>
<input id="name" style="position:absolute;left:300px;top:200px;width:300px;height:40px;font-size:20px">
<p id="para" style="position:absolute;left:300px;top:300px;margin:0;width:400px">A paragraph of the alpha page.</p>
<input id="pw" type="password" autocomplete="off" style="position:absolute;left:300px;top:400px;width:300px;height:40px;font-size:20px">
<div id="drag" style="position:absolute;left:700px;top:40px;width:200px;height:200px;background:#dde" onmousedown="window.drag=[event.clientX]" onmousemove="if(window.drag&&event.buttons)window.drag[1]=event.clientX" onmouseup="if(window.drag)window.drag[2]=event.clientX"></div>
<div style="height:4000px"></div></body>`;
const PAGE_B = '<!doctype html><title>Beta page</title><body style="margin:0;background:rgb(0,0,200)"><h1 style="color:#fff;margin:40px">Beta</h1></body>';

const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: T0 }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 40)); }
  assert.fail(`never: ${what}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FRAME = '#view .pane.on.plugin iframe';
const frame = (p = page) => p.frameLocator(FRAME);
const inner = (p = page) => p.frames().find((f) => /\/plugins\/browser\/live\.html/.test(f.url()));
const live = (fn, arg, p = page) => inner(p).evaluate(fn, arg);
const state = () => t.get('/api/plugins/browser/state');
// A point of the page (in its own pixels) → where it is on this window's screen.
async function on(x, y, p = page) {
  const b = await frame(p).locator('#screen').boundingBox();
  return { x: b.x + (x / W) * b.width, y: b.y + (y / H) * b.height };
}
// The colour the pane shows at a point of the page.
const colour = (x, y, p = page) => live(([px, py]) => { const c = document.getElementById('screen'), k = c.width / window.__live.page.w; return [...c.getContext('2d').getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data].slice(0, 3); }, [x, y], p);
const near = (c, want) => c.every((v, i) => Math.abs(v - want[i]) < 40);
const shot = async (name, p = page) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
const plugin = async () => (await t.get('/api/plugins?health=1')).plugins.find((x) => x.id === 'browser');
const set = (settings) => fetch(t.url + '/api/plugin/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'browser', settings }) }).then((r) => r.json());
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const kept = () => JSON.parse(fs.readFileSync(path.join(t.stateDir, 'plugins', 'browser', 'chrome.json'), 'utf8'));

test.before(async () => {
  PORT = await freePort();
  Object.assign(process.env, { AIMEROS_BROWSER_PORT: String(PORT), AIMEROS_BROWSER_PROFILES: `chrome=${FAKE}` });
  // Playwright's own Chromium when it is here, else whatever Chrome the plugin finds.
  try { const exe = chromium.executablePath(); if (exe && fs.existsSync(exe)) process.env.AIMEROS_BROWSER_BIN = exe; } catch {}
  site = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(req.url.startsWith('/b') ? PAGE_B : PAGE_A); });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${site.address().port}`;
  t = await open({ spaces: [{ name: '🌐 Web', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id; T0 = t.spaces[0].tabs[0].terminal;
  hear(page);
});
test.after(async () => {
  try { if (agent) await agent.close(); } catch {}
  if (t) await t.stop();
  if (site) site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('off, nothing runs; turned on, the plugin starts a Chrome of its own on 127.0.0.1', async () => {
  assert.strictEqual(await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false), false);
  await t.api('/api/plugin/enable', { id: 'browser' });
  await until(async () => (await state()).chrome === 'up', 'Chrome is up', 40000);
  const s = await state();
  assert.strictEqual(s.endpoint, `http://127.0.0.1:${PORT}`);
  assert.strictEqual(s.profile, 'AimerOS');
  assert.ok(alive(kept().pid));
  const p = await plugin();
  assert.ok(p.health.ok, p.health.text);
  assert.match(p.health.text, new RegExp(`on 127\\.0\\.0\\.1:${PORT} · 1 tab · profile: AimerOS`));
  // Its profile is the plugin's own folder, under the server's state: never the user's.
  assert.ok(fs.existsSync(path.join(t.stateDir, 'plugins', 'browser', 'profile')));
  // Not reachable from another machine: only the loopback address answers.
  const out = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (out) assert.strictEqual(await fetch(`http://${out.address}:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false), false);
});

test('an agent connects to the endpoint the command prints, and drives it', async () => {
  const endpoint = await cli('browser', 'endpoint');
  assert.strictEqual(endpoint, `http://127.0.0.1:${PORT}`);
  agent = await chromium.connectOverCDP(endpoint);
  apage = agent.contexts()[0].pages()[0];
  await apage.goto(base + '/a');
  assert.strictEqual(await apage.title(), 'Alpha page');
  // A page gets the size the setting says, whatever the browser keeps for itself above it.
  assert.deepStrictEqual(await apage.evaluate(() => [innerWidth, innerHeight]), [W, H]);
});

test('the pane shows that page, live', async () => {
  const id = await cli('browser', 'open');
  await page.waitForSelector(`#view .pane.on.plugin[data-pane="${id.split('\n').pop()}"] iframe`);
  await until(() => inner() && live(() => window.__live && window.__live.stats.frames > 0), 'a picture arrived');
  await until(async () => near(await colour(100, 60), [220, 0, 0]), 'the red block is on the screen');
  assert.deepStrictEqual(await live(() => [window.__live.page.w, window.__live.page.h]), [W, H]);
  await until(async () => (await frame().locator('#tabt').textContent()) === 'Alpha page', 'the tab is named');
  assert.strictEqual(await frame().locator('#url').inputValue(), base + '/a');
  assert.strictEqual(await frame().locator('#who').textContent(), 'Agent driving');
  // The pane's handle says the page.
  await until(async () => (await t.get('/api/state')).spaces[0].panes.some((p) => p.title === 'Alpha page'), 'the pane is titled after the page');
  await shot('01-pane-desktop');
});

test('a click in the pane reaches the page, and the pane shows what it did', async () => {
  const at = await on(400, 80);
  await pointerIn(page, frame().locator('#bar')); // the first press in a view that has only just loaded
  const t0 = Date.now();
  await page.mouse.click(at.x, at.y);
  await until(async () => near(await colour(100, 60), [0, 150, 0]), 'the block turned green in the pane', 5000);
  measured.click = Date.now() - t0;
  assert.strictEqual(await apage.evaluate(() => window.clicked), 1);
  assert.strictEqual(await frame().locator('#who').textContent(), "You're driving");
  await shot('02-clicked-you-driving');
});

test('typing in the pane types in the page: text, Backspace, Tab and Enter, a shortcut, a paste', async () => {
  const at = await on(450, 220);
  await page.mouse.click(at.x, at.y);
  await until(() => apage.evaluate(() => document.activeElement && document.activeElement.id === 'name'), 'the field has the focus');
  await page.keyboard.type('hello world');
  await until(async () => (await apage.inputValue('#name')) === 'hello world', 'the text arrived');
  await page.keyboard.press('Backspace');
  await until(async () => (await apage.inputValue('#name')) === 'hello worl', 'Backspace');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('X');
  await until(async () => (await apage.inputValue('#name')) === 'X', 'select all, then a letter');
  await apage.evaluate(() => { document.getElementById('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') window.entered = true; }); });
  await page.keyboard.press('Enter');
  await until(() => apage.evaluate(() => window.entered === true), 'Enter');
  // A paste is this device's clipboard, typed whole.
  await live(() => { const d = new DataTransfer(); d.setData('text/plain', ' pasted ✓'); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await until(async () => (await apage.inputValue('#name')) === 'X pasted ✓', 'the paste');
  await page.keyboard.press('Tab');
  await until(() => apage.evaluate(() => document.activeElement && document.activeElement.id !== 'name'), 'Tab left the field');
});

test('the paste button: the text on this device\'s clipboard goes into the page\'s field, in one press', async () => {
  await t.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: t.url });
  await page.evaluate((s) => navigator.clipboard.writeText(s), CLIP);
  const at = await on(450, 420);
  await page.mouse.click(at.x, at.y);
  await until(() => apage.evaluate(() => document.activeElement && document.activeElement.id === 'pw'), 'the password field has the focus');
  await frame().locator('#paste').click();
  await until(async () => (await apage.inputValue('#pw')) === CLIP, 'the clipboard is in the field');
  // The app's page read it for the view (a sandboxed frame is given no clipboard): no box was needed.
  assert.ok(await frame().locator('#pastebox').isHidden());
  assert.strictEqual(await frame().locator('#who').textContent(), "You're driving");
  await shot('11-pasted-desktop');
});

test('the wheel scrolls the page, and a drag is a drag', async () => {
  const at = await on(400, 500);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 600);
  await until(async () => (await apage.evaluate(() => scrollY)) > 300, 'the page scrolled');
  await page.mouse.wheel(0, -2000);
  await until(async () => (await apage.evaluate(() => scrollY)) === 0, 'and back');
  const a = await on(720, 100), b = await on(860, 180);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  const d = await until(() => apage.evaluate(() => (window.drag && window.drag.length === 3 ? window.drag : null)), 'the drag ended in the page');
  assert.ok(Math.abs(d[0] - 720) < 4 && Math.abs(d[2] - 860) < 4 && d[1] > 720, JSON.stringify(d));
});

test('pictures come fast enough to follow, and soon after the page changes', async () => {
  // The page moves by itself for a second: how many pictures the pane drew, and how old they were.
  await apage.evaluate(() => { const r = document.getElementById('red'); let n = 0; window.spin = setInterval(() => { r.style.width = `${200 + (n++ % 30) * 4}px`; }, 16); });
  await sleep(400);
  const before = await live(() => window.__live.stats.frames);
  const lags = [];
  for (let i = 0; i < 10; i++) { await sleep(100); lags.push(await live(() => window.__live.stats.lag)); }
  const fps = (await live(() => window.__live.stats.frames)) - before;
  await apage.evaluate(() => clearInterval(window.spin));
  measured.fps = fps;
  measured.lag = Math.round(lags.sort((a, b) => a - b)[Math.floor(lags.length / 2)]);
  assert.ok(fps >= 8 && fps <= 20, `${fps} pictures in a second (the setting is 15 at most)`);
  assert.ok(measured.lag < 400, `a picture is ${measured.lag} ms old when drawn`);
  // A page that stands still sends nothing.
  await sleep(500);
  const still = await live(() => window.__live.stats.frames);
  await sleep(700);
  assert.ok((await live(() => window.__live.stats.frames)) - still <= 1);
});

test('tabs: the pane follows the agent to a new tab, the user switches back, opens one and closes one', async () => {
  const second = await agent.contexts()[0].newPage();
  await second.goto(base + '/b');
  await until(async () => (await frame().locator('#tabt').textContent()) === 'Beta page', 'the pane followed the agent');
  await until(async () => near(await colour(600, 400), [0, 0, 200]), 'and shows the new tab');
  assert.strictEqual(await frame().locator('#tabn').textContent(), '2');
  await shot('03-followed-agent');
  // The list, and a tab chosen by hand: the pane stays on it, and Follow says so.
  await frame().locator('#tabsbtn').click();
  assert.deepStrictEqual(await frame().locator('#tablist .go b').allTextContents(), ['Alpha page', 'Beta page']);
  await shot('04-tabs');
  await frame().locator('#tablist .go', { hasText: 'Alpha page' }).click();
  await until(async () => (await frame().locator('#tabt').textContent()) === 'Alpha page', 'back on the first tab');
  assert.strictEqual(await frame().locator('#follow').getAttribute('aria-pressed'), 'false');
  await second.goto(base + '/b?again');
  await sleep(400);
  assert.strictEqual(await frame().locator('#tabt').textContent(), 'Alpha page', 'not following: it stays');
  await frame().locator('#follow').click();
  await until(async () => (await frame().locator('#tabt').textContent()) === 'Beta page', 'Follow goes where the agent is');
  // The address field goes somewhere; back and forward.
  await frame().locator('#url').fill(base.replace('http://', '') + '/a?typed');
  await frame().locator('#url').press('Enter');
  await until(() => second.url() === base + '/a?typed', 'the address was opened');
  await until(async () => !(await frame().locator('#back').isDisabled()), 'there is a way back');
  await frame().locator('#back').click();
  await until(() => second.url() === base + '/b?again', 'back');
  await frame().locator('#fwd').click();
  await until(() => second.url() === base + '/a?typed', 'forward');
  // A new tab from the pane, then closed from the pane.
  await frame().locator('#tabsbtn').click();
  await frame().locator('#newtab').click();
  await until(async () => (await state()).tabs.length === 3, 'a third tab');
  await until(async () => (await frame().locator('#tabt').textContent()) === 'New tab', 'the pane is on it');
  await frame().locator('#tabsbtn').click();
  await frame().locator('#tablist .tab[aria-current="true"] [data-close]').click();
  await until(async () => (await state()).tabs.length === 2, 'closed');
  await frame().locator('#tabs').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await second.close();
  await until(async () => (await frame().locator('#tabt').textContent()) === 'Alpha page' && (await state()).tabs.length === 1, 'one tab left, and shown');
});

test('the target: pointing at the picture names the element under the point', async () => {
  await page.evaluate(() => { window.__refs = []; AM.on('pane.ref', (r) => window.__refs.push(r)); });
  await until(async () => near(await colour(100, 60), [0, 150, 0]), 'the first tab is drawn');
  await page.click('#addr [data-target]');
  const at = await on(400, 80);
  await page.mouse.move(at.x - 30, at.y);
  await page.mouse.move(at.x, at.y, { steps: 3 });
  await until(async () => (await frame().locator('.pickel').getAttribute('data-what')) === 'button "Go now"', 'the button is found');
  // The outline is on the button, where the picture has it.
  const want = await on(300, 40), far = await on(500, 120);
  await until(async () => { const b = await frame().locator('[data-pickbox]').boundingBox(); return Math.abs(b.x + 2 - want.x) < 4 && Math.abs(b.y + 2 - want.y) < 4 && Math.abs(b.x + b.width - 2 - far.x) < 4 && Math.abs(b.y + b.height - 2 - far.y) < 4; }, 'the outline is on the button');
  await shot('05-pick');
  await page.mouse.click(at.x, at.y);
  const ref = await until(() => page.evaluate(() => window.__refs[0]), 'a reference');
  assert.strictEqual(ref.label, 'Agent browser · Alpha page · button "Go now"');
  assert.strictEqual(ref.kind, 'element');
  assert.match(ref.text, /selector: #go/);
  assert.strictEqual(ref.url, base + '/a');
  assert.match(ref.src, /^plugin:browser\/live/);
  // Pointing did not click the page.
  assert.strictEqual(await apage.evaluate(() => window.clicked), 1);
  // A paragraph: its text, and a selector.
  await page.click('#addr [data-target]');
  const p = await on(350, 308);
  await page.mouse.move(p.x - 20, p.y);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  await until(async () => /paragraph|^p/.test(await frame().locator('.pickel').getAttribute('data-what')), 'the paragraph is found');
  await page.mouse.click(p.x, p.y);
  const r2 = await until(() => page.evaluate(() => window.__refs[1]), 'a second reference');
  assert.match(r2.text, /A paragraph of the alpha page\. · selector: #para/);
});

test('only the pane watches and types: a command or a script is refused', async () => {
  for (const [route, body] of [['watch', {}], ['input', { events: [] }], ['pick', { x: 1, y: 1 }], ['nav', { action: 'reload' }], ['tabs/new', {}]]) {
    const r = await fetch(`${t.url}/api/plugins/browser/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.strictEqual(r.status, 403, route);
  }
  // And a page of another site cannot ask at all.
  const r = await fetch(`${t.url}/api/plugins/browser/watch`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.strictEqual(r.status, 403);
});

test('a hidden pane lets go: Chrome sends it no pictures until it shows again', async () => {
  assert.strictEqual((await state()).viewers.length, 1);
  await t.api('/api/pane/open', { space: S, target: 'files' });
  await until(async () => (await state()).viewers.length === 0, 'nobody is watching');
  assert.strictEqual(await live(() => window.__live.watching), false);
  const n = await live(() => window.__live.stats.frames);
  await apage.evaluate(() => { document.getElementById('red').style.background = 'rgb(0,0,220)'; });
  await sleep(500);
  assert.strictEqual(await live(() => window.__live.stats.frames), n, 'no picture while hidden');
  await cli('browser', 'open');
  await until(async () => (await state()).viewers.length === 1, 'watching again');
  await until(async () => near(await colour(100, 60), [0, 0, 220]), 'and it shows what changed meanwhile');
});

test('a phone: a tap is a click, a drag scrolls, two fingers zoom the picture, the keyboard types', async () => {
  const p = await t.newPage({ viewport: PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await p.waitForSelector(FRAME);
  await until(() => inner(p) && live(() => window.__live && window.__live.stats.frames > 0, null, p), 'a picture on the phone');
  await pointerIn(p, frame(p).locator('#bar')); // a view that has only just loaded: a touch now would land on the app around it
  // The whole page fits the width of the phone.
  const b = await frame(p).locator('#screen').boundingBox();
  assert.ok(b.width <= PHONE.width && b.width > PHONE.width - 4, `the picture is ${b.width} wide`);
  await shot('06-phone', p);
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
  // A tap on the button.
  const before = await apage.evaluate(() => window.clicked);
  const at = await on(400, 80, p);
  const loads = await apage.evaluate(() => performance.timeOrigin);
  await touch('touchStart', [[at.x, at.y]]); await touch('touchEnd', []);
  await until(async () => (await apage.evaluate(() => window.clicked)) === before + 1, 'the tap clicked');
  // The tap is the page's alone: the click a browser makes of a touch does not also press something of the pane's.
  await sleep(300);
  assert.strictEqual(await apage.evaluate(() => performance.timeOrigin), loads, 'the page was not loaded again');
  assert.strictEqual(await apage.evaluate(() => window.clicked), before + 1, 'one tap, one click');
  // A drag upwards scrolls the page down.
  const from = await on(400, 600, p), to = await on(400, 200, p);
  await touch('touchStart', [[from.x, from.y]]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[from.x, from.y + (to.y - from.y) * i / 6]]); await sleep(20); }
  await sleep(120);
  await touch('touchEnd', []);
  await until(async () => (await apage.evaluate(() => scrollY)) > 200, 'the drag scrolled the page');
  await apage.evaluate(() => scrollTo(0, 0));
  // The target under a finger: the dot above it aims at the button, the bar names it, and Use sends it.
  await p.evaluate(() => { window.__refs = []; AM.on('pane.ref', (r) => window.__refs.push(r)); });
  await p.click('#addr [data-target]');
  const clicks = await apage.evaluate(() => window.clicked), AIM = 56;
  const bt = await on(400, 80, p);
  await touch('touchStart', [[bt.x, bt.y + AIM + 80]]);
  for (let i = 1; i <= 4; i++) { await touch('touchMove', [[bt.x, bt.y + AIM + 80 - 20 * i]]); await sleep(30); }
  await until(async () => (await frame(p).locator('.pickel').getAttribute('data-what')) === 'button "Go now"', 'the button under the dot');
  await until(async () => /^Agent browser · Alpha page · button "Go now"/.test(await frame(p).locator('[data-picktag]').textContent()), 'the tag names it');
  await shot('10-phone-pick', p);
  await touch('touchEnd', []);
  await p.waitForSelector('.pickbar');
  assert.strictEqual(await p.locator('.pickbar small').textContent(), 'Agent browser · Alpha page · button "Go now"');
  await p.tap('.pickbar [data-use]');
  const ref = await until(() => p.evaluate(() => window.__refs[0]), 'the reference from the phone');
  assert.match(ref.text, /selector: #go/);
  assert.strictEqual(await apage.evaluate(() => window.clicked), clicks, 'aiming did not click the page');
  // (Use leads to the chat, on a phone: back to the pane.)
  await p.evaluate(() => window.AM.phone('panes'));
  await until(() => live(() => window.__live.watching && window.__live.stats.frames > 0, null, p), 'watching again on the phone');
  await pointerIn(p, frame(p).locator('#bar')); // shown again, as when it loaded
  // Two fingers apart: the picture is larger, here only; Fit puts it back.
  // (Last of the touches on the app itself: after two emulated fingers this Chrome sends every later touch into the frame.)
  const m = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  // (The fingers land and lift one at a time, as fingers do.)
  await touch('touchStart', [[m.x - 30, m.y]]);
  await touch('touchStart', [[m.x - 30, m.y], [m.x + 30, m.y]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[m.x - 30 - i * 15, m.y], [m.x + 30 + i * 15, m.y]]);
  await touch('touchEnd', [[m.x - 105, m.y]]);
  await touch('touchEnd', []);
  await until(async () => (await frame(p).locator('#screen').boundingBox()).width > b.width * 2, 'zoomed');
  await shot('07-phone-zoomed', p);
  await frame(p).locator('#unzoom').click();
  await until(async () => Math.abs((await frame(p).locator('#screen').boundingBox()).width - b.width) < 2, 'fitted again');
  // The keyboard: the field in the page is tapped, then typed into from the phone's keyboard.
  const f = await on(450, 220, p);
  await apage.evaluate(() => { document.getElementById('name').value = ''; });
  await touch('touchStart', [[f.x, f.y]]); await touch('touchEnd', []);
  await until(() => apage.evaluate(() => document.activeElement && document.activeElement.id === 'name'), 'the field has the focus');
  await frame(p).locator('#kbd').click();
  assert.ok(await frame(p).locator('#typing').isVisible());
  await until(() => live(() => document.activeElement && document.activeElement.id === 'ime', null, p), 'the keyboard has a field');
  await p.keyboard.type('oi tudo');
  await until(async () => (await apage.inputValue('#name')) === 'oi tudo', 'typed from the phone');
  await p.keyboard.press('Backspace');
  await until(async () => (await apage.inputValue('#name')) === 'oi tud', 'a backspace from the phone');
  await shot('08-phone-keyboard', p);
  await frame(p).locator('#kdone').click();
  await p.close();
});

test('a phone that gives a page no clipboard: the paste button opens a box to paste into by hand, shown as dots, emptied as it is sent', async () => {
  const p = await t.newPage({ viewport: PHONE });
  hear(p);
  await p.evaluate(() => window.AM.phone('panes'));
  await p.waitForSelector(FRAME);
  await until(() => inner(p) && live(() => window.__live && window.__live.stats.frames > 0, null, p), 'a picture on the phone');
  // This browser says no, as an iPhone's does to a page that asks from outside the press.
  // (Or, while __hang is set, asks a question nobody answers: the read never ends.)
  await p.evaluate(() => { window.__asked = 0; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: () => { window.__asked++; return window.__hang ? new Promise((ok) => { window.__late = ok; }) : Promise.reject(new DOMException('no', 'NotAllowedError')); } } }); });
  // A view cannot read the clipboard by itself, at a time of its choosing: with nothing just pressed, the app
  // does not even ask the browser. (Said by a stand-in: a test's own call counts as a press.)
  await p.evaluate(() => Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: false } }));
  assert.match(await live(() => window.aimeros.clipboard.read().then(() => 'read', (e) => `${e.status}: ${e.message}`), null, p), /^403: the clipboard is read only when the user has just pressed something/);
  assert.strictEqual(await p.evaluate(() => window.__asked), 0);
  await p.evaluate(() => { delete navigator.userActivation; });
  await pointerIn(p, frame(p).locator('#bar'));
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
  await apage.evaluate(() => { document.getElementById('pw').value = ''; document.activeElement.blur(); scrollTo(0, 0); });
  const f = await on(450, 420, p);
  await touch('touchStart', [[f.x, f.y]]); await touch('touchEnd', []);
  await until(() => apage.evaluate(() => document.activeElement && document.activeElement.id === 'pw'), 'the password field has the focus');
  const box = frame(p).locator('#pastebox'), field = frame(p).locator('#pastet'), go = frame(p).locator('#pastego');
  const dots = () => field.evaluate((el) => getComputedStyle(el).webkitTextSecurity);
  assert.ok(await box.isHidden());
  // A question left unanswered: the second press gives the read up for the box, and what the read brings
  // afterwards goes nowhere.
  await p.evaluate(() => { window.__hang = true; });
  await frame(p).locator('#paste').click();
  await until(() => p.evaluate(() => typeof window.__late === 'function'), 'the read is waiting for an answer');
  assert.ok(await box.isHidden());
  await frame(p).locator('#paste').click();
  await until(() => box.isVisible(), 'the second press opens the box');
  await p.evaluate(() => { window.__late('late-Clip-55'); window.__hang = false; window.__asked = 0; });
  await sleep(300);
  assert.strictEqual(await apage.inputValue('#pw'), '', 'a read that was given up types nothing');
  await frame(p).locator('#pasteno').click();
  assert.ok(await box.isHidden());
  // A plain no.
  await frame(p).locator('#paste').click();
  await until(() => box.isVisible(), 'the box to paste into');
  assert.strictEqual(await p.evaluate(() => window.__asked), 1, 'the clipboard was asked for first, once');
  await until(() => live(() => document.activeElement && document.activeElement.id === 'pastet', null, p), 'the box has the cursor');
  assert.ok(await go.isDisabled(), 'nothing to send yet');
  // The system's own paste: the text arrives whole. It shows as dots, and as itself only while Show is on.
  await p.keyboard.insertText(BOX);
  assert.strictEqual(await field.inputValue(), BOX);
  assert.strictEqual(await dots(), 'disc');
  await shot('12-phone-paste-box', p);
  await frame(p).locator('#pasteshow').click();
  assert.strictEqual(await dots(), 'none');
  assert.strictEqual(await frame(p).locator('#pasteshow').textContent(), 'Hide');
  await frame(p).locator('#pasteshow').click();
  assert.strictEqual(await dots(), 'disc');
  // Cancel: nothing goes to the page and nothing stays in the box.
  await frame(p).locator('#pasteno').click();
  assert.ok(await box.isHidden());
  assert.strictEqual(await field.inputValue(), '');
  await sleep(300);
  assert.strictEqual(await apage.inputValue('#pw'), '');
  // Again, and sent: the page's field has it, the box is gone and empty, and dots again for the next time.
  await frame(p).locator('#paste').click();
  await until(() => live(() => document.activeElement && document.activeElement.id === 'pastet', null, p), 'the box again');
  await p.keyboard.insertText(BOX);
  await frame(p).locator('#pasteshow').click();
  await go.click();
  await until(async () => (await apage.inputValue('#pw')) === BOX, 'what was pasted by hand is in the field');
  assert.ok(await box.isHidden());
  assert.strictEqual(await field.inputValue(), '');
  assert.strictEqual(await dots(), 'disc');
  assert.strictEqual(await frame(p).locator('#who').textContent(), "You're driving");
  await shot('13-phone-pasted', p);
  // With a keyboard, Enter sends.
  await frame(p).locator('#paste').click();
  await until(() => live(() => document.activeElement && document.activeElement.id === 'pastet', null, p), 'the box a third time');
  await p.keyboard.insertText('+more');
  await p.keyboard.press('Enter');
  await until(async () => (await apage.inputValue('#pw')) === BOX + '+more', 'Enter sent it');
  assert.ok(await box.isHidden());
  assert.strictEqual(await field.inputValue(), '');
  // The pane's target reads the text of a field it is pointed at, for the conversation: the box is closed
  // and emptied before it starts.
  await frame(p).locator('#paste').click();
  await until(() => live(() => document.activeElement && document.activeElement.id === 'pastet', null, p), 'the box a fourth time');
  await p.keyboard.insertText(BOX);
  await p.click('#addr [data-target]');
  await until(() => box.isHidden(), 'the target closed the box');
  assert.strictEqual(await field.inputValue(), '');
  assert.strictEqual(await apage.inputValue('#pw'), BOX + '+more', 'and nothing more went to the page');
  await p.close();
});

test('what was pasted is nowhere an agent can read it, and nowhere it is kept', async () => {
  const clean = (what, text) => { for (const s of [CLIP, BOX]) assert.ok(!String(text).includes(s), `${what} holds what was pasted`); };
  // The page has it, and only the page: that is where it was pasted.
  assert.strictEqual(await apage.inputValue('#pw'), BOX + '+more');
  clean('the server log', t.log());
  clean('the state every browser is sent', JSON.stringify(await t.get('/api/state')));
  clean("the plugin's state", JSON.stringify(await state()));
  clean('the list of plugins', JSON.stringify(await t.get('/api/plugins?health=1')));
  clean('aimeros browser status', await cli('browser', 'status'));
  clean("the agent's terminal", (await t.hc.call('terminal.read', { terminal: T0 })).text || '');
  clean('a console', said.join('\n'));
  // The pane that pasted keeps none of it: not in its box, not in what it holds, not in the plugin's store.
  clean('the pane', await live(() => JSON.stringify([document.getElementById('pastet').value, window.__live.stats, window.__live.tabs, window.aimeros.params, document.body.innerText])));
  clean("the browser's storage", await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])));
  // And no file under the server's state has it: the plugin's own, and the profile Chrome keeps there.
  // (Chrome makes and removes files as it runs: one that is gone by the time it is read is passed over.)
  let files = 0;
  const walk = (dir) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
    for (const e of list) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) { walk(at); continue; }
      if (!e.isFile()) continue;
      let b;
      try { b = fs.readFileSync(at); } catch { continue; }
      files++;
      for (const s of [CLIP, BOX]) assert.ok(!b.includes(s), `${path.relative(t.stateDir, at)} holds what was pasted`);
    }
  };
  walk(t.stateDir);
  assert.ok(files > 0, 'the state folder was read');
});

test('the Profile setting lists the profiles of this machine (stand-ins here), copies one, and makes new ones', async () => {
  const p = await plugin();
  const options = p.settings.profile.options;
  assert.deepStrictEqual(options.map((o) => o.label), ['AimerOS (new, dedicated)', 'Copy of Chrome · Ana (ana@example.com)', 'Copy of Chrome · Work']);
  // In place is not offered: this Chrome is past the version that refuses it.
  assert.ok(!options.some((o) => o.value.startsWith('live:')));
  assert.strictEqual(p.values.profile, 'aimeros');
  const first = kept().pid;
  // A copy: the browser starts again on a folder of the plugin's, with what the profile had and not its cache.
  await set({ profile: 'copy:chrome/Profile 1' });
  await until(async () => { const s = await state(); return s.chrome === 'up' && /^copy of Chrome · Work/.test(s.profile || ''); }, 'restarted on the copy', 40000);
  assert.ok(!alive(first), 'the browser of the other profile is gone');
  const copy = path.join(t.stateDir, 'plugins', 'browser', 'copies', 'chrome-Profile-1');
  assert.strictEqual(fs.readFileSync(path.join(copy, 'Profile 1', 'marker.txt'), 'utf8'), 'second');
  assert.ok(fs.existsSync(path.join(copy, 'Local State')));
  assert.ok(!fs.existsSync(path.join(copy, 'Profile 1', 'Cache', 'big.bin')), 'a cache is not worth copying');
  // The profile it came from is as it was: nothing written, nothing locked.
  assert.deepStrictEqual(fs.readdirSync(FAKE).sort(), ['Default', 'Local State', 'Profile 1']);
  assert.deepStrictEqual(fs.readdirSync(path.join(FAKE, 'Profile 1')).sort(), ['Cache', 'Preferences', 'marker.txt']);
  assert.match((await plugin()).settings.profile.options.find((o) => o.value === 'copy:chrome/Profile 1').label, /copied \d{4}-\d\d-\d\d$/);
  // A profile used in place is refused by this Chrome, in words that say what to choose.
  await set({ profile: 'live:chrome/Default' });
  await until(async () => (await state()).chrome === 'failed', 'in place is refused', 20000);
  assert.match((await state()).error, /refuses remote debugging in its own profile folder .* choose "Copy of Chrome · Ana/);
  assert.strictEqual((await plugin()).health.ok, false);
  // A new one, by name.
  await set({ profile: 'Client work' });
  await until(async () => { const s = await state(); return s.chrome === 'up' && s.profile === 'Client work'; }, 'restarted on the new profile', 40000);
  assert.ok(fs.existsSync(path.join(t.stateDir, 'plugins', 'browser', 'profiles', 'Client-work')));
  assert.ok((await plugin()).settings.profile.options.some((o) => o.value === 'Client work' && o.label === 'Client work (dedicated)'));
  // The pane that was open followed the browser through each restart.
  await until(() => live(() => window.__live.state === 'up' && window.__live.tabs.length === 1), 'the pane is on the new browser');
});

test('Settings → Plugins → Browser: the profile is a choice, with "New profile…"', async () => {
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.locator('#settings [data-plugin-open="browser"]').click();
  const sel = page.locator('#settings select[data-plugin-set="browser"][data-key="profile"]');
  await sel.waitFor();
  assert.deepStrictEqual(await sel.locator('option').allTextContents(), ['AimerOS (new, dedicated)', 'Client work (dedicated)', 'Copy of Chrome · Ana (ana@example.com)', (await sel.locator('option').nth(3).textContent()), 'New profile…']);
  assert.match(await page.locator('#settings .pset', { has: page.locator('select[data-key="profile"]') }).textContent(), /it is a copy.*Chrome locks a profile while your browser is open.*since version 136 it refuses remote debugging.*restarts this browser/s);
  await shot('09-settings-profile');
  page.once('dialog', (d) => d.accept('Second one'));
  await sel.selectOption({ label: 'New profile…' });
  await until(async () => { const s = await state(); return s.chrome === 'up' && s.profile === 'Second one'; }, 'the typed name is the profile', 40000);
  await until(async () => (await sel.inputValue()) === 'Second one', 'and the select shows it');
  await page.locator('#settings [data-dismiss]').first().click();
});

test('Chrome that dies is started again', async () => {
  const pid = kept().pid;
  process.kill(pid, 'SIGKILL');
  await until(async () => { const s = await state(); return s.chrome === 'up' && kept().pid !== pid && alive(kept().pid); }, 'a new Chrome is up', 40000);
  await until(() => live(() => window.__live.state === 'up' && window.__live.stats.frames > 0 && document.getElementById('veil').hidden), 'and the pane shows it');
});

test('turned off, its Chrome stops', async () => {
  const pid = kept().pid;
  await t.api('/api/plugin/enable', { id: 'browser', on: false });
  await until(() => !alive(pid), 'the process is gone');
  assert.strictEqual(await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false), false);
  assert.strictEqual((await fetch(`${t.url}/api/plugins/browser/state`)).status, 404);
});

test('nothing a page showed or the user typed is in the server log, and the console stayed clean', () => {
  const log = t.log();
  for (const secret of ['hello', 'pasted', 'oi tudo', 'Alpha page', 'A paragraph', CLIP, BOX]) assert.ok(!log.includes(secret), `"${secret}" is in the log`);
  assert.deepStrictEqual(t.errors.filter((e) => !/Failed to load resource/.test(e)), []);
  if (process.env.BROWSER_MEASURES) fs.writeFileSync(process.env.BROWSER_MEASURES, JSON.stringify(measured));
});
