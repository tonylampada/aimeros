// The Browser plugin (plugins/browser) without a browser: the view's arithmetic (where a point of the picture
// is on the page, what a key is to the page, how a thing pointed at reads), what an address field takes, and
// the profiles. The profiles here are stand-ins in a temporary folder: the user's own are never read.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../plugins/browser/views/lib.js');
const profiles = require('../plugins/browser/lib/profiles');
const { find, NO_DEBUG_IN_PLACE } = require('../plugins/browser/lib/chrome');
const plugins = require('../lib/plugins');

const made = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'am-lb-')); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

test('the manifest holds, and says the three cautions where the profile is chosen', () => {
  const e = plugins.discover([{ dir: path.join(__dirname, '..', 'plugins'), source: 'builtin' }]).find((x) => x.id === 'browser');
  assert.deepStrictEqual(e.errors, []);
  const p = e.manifest.settings.profile;
  assert.strictEqual(p.default, 'aimeros');
  assert.ok(p.dynamic && p.custom === 'New profile…');
  assert.match(p.description, /it is a copy/);
  assert.match(p.description, /Chrome locks a profile while your browser is open with it/);
  assert.match(p.description, /since version 136 it refuses remote debugging in its own profile folder/);
  assert.match(p.description, /restarts this browser/);
  assert.strictEqual(e.manifest.settings.port.default, 9333);
  assert.deepStrictEqual(Object.keys(e.manifest.cli.verbs), ['open', 'endpoint', 'status']);
  assert.strictEqual(NO_DEBUG_IN_PLACE, 136);
  // The pane asks for the clipboard (its paste button), and for nothing else of the device.
  assert.deepStrictEqual(e.manifest.views.live.permissions, ['clipboard']);
});

test('the paste button: the clipboard is asked of each reader in turn, and a refusal leads to pasting by hand', async () => {
  const asked = [];
  const reader = (name, answer) => () => { asked.push(name); return answer(); };
  const no = () => Promise.reject(Object.assign(new Error('NotAllowedError'), { status: 403 }));
  // The first that has text is the one; those after it are not asked.
  assert.strictEqual(await L.clip([reader('frame', async () => 'from the frame'), reader('app', async () => 'from the app')]), 'from the frame');
  assert.deepStrictEqual(asked.splice(0), ['frame']);
  // A frame that is refused (a sandbox), then the app's page.
  assert.strictEqual(await L.clip([reader('frame', no), reader('app', async () => 'from the app')]), 'from the app');
  assert.deepStrictEqual(asked.splice(0), ['frame', 'app']);
  // No clipboard at all (plain http: navigator.clipboard is undefined, and the call itself throws), a refusal,
  // an empty clipboard, something that is not text: null, and the pane opens its box.
  assert.strictEqual(await L.clip([() => undefined.readText(), no]), null);
  assert.strictEqual(await L.clip([async () => '', async () => null, async () => ({ text: 'x' })]), null);
  assert.strictEqual(await L.clip([]), null);
  // Newlines, spaces and signs are the text's own: nothing is trimmed or changed.
  assert.strictEqual(await L.clip([async () => '  p@ss wörd\n✓ ']), '  p@ss wörd\n✓ ');
});

test('what is pasted is told to nobody: the view writes it to no console, toast, store or pane state', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'browser', 'views', 'live.js'), 'utf8');
  const part = src.slice(src.indexOf('// ---------- the paste button ----------'), src.indexOf('// A finger. One:'));
  assert.ok(part.length > 500, 'the paste button is where it was');
  assert.doesNotMatch(src, /console\./, 'the view logs nothing at all');
  // Its toasts are fixed words, and it keeps nothing: no store, no pane state, no message to the conversation.
  for (const m of part.matchAll(/A\.toast\(([^)]*)\)/g)) assert.match(m[1], /^'[^']*'$/, `a toast that is not fixed words: ${m[0]}`);
  assert.doesNotMatch(part, /A\.(store|setPane|sendToConversation|notifyAgent|openPane|say)\b/);
  // The one way out is the page: the line of input events, as typed text.
  assert.match(part, /put\(\{ k: 'text', text \}\)/);
  // The backend hands it to Chrome and to nothing else, and the bridge answers a refusal in its own words.
  const back = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'browser', 'backend.js'), 'utf8');
  assert.match(back, /case 'text': \{ const text = str\(ev\.text, 20000\); return text \? send\('Input\.insertText', \{ text \}, s\) : undefined; \}/);
  assert.deepStrictEqual([...back.matchAll(/ctx\.log\.\w+\(([^\n]*)/g)].map((m) => m[1]), ['`Chrome did not start: ${e.message}`));']);
});

test('the picture: fitted whole into the pane, and a point of it back on the page', () => {
  assert.deepStrictEqual(L.fit({ w: 640, h: 900 }, { w: 1280, h: 800 }), { w: 640, h: 400, scale: 0.5 });
  assert.deepStrictEqual(L.fit({ w: 2000, h: 400 }, { w: 1280, h: 800 }), { w: 640, h: 400, scale: 0.5 });
  assert.deepStrictEqual(L.fit({ w: 0, h: 0 }, { w: 1280, h: 800 }), { w: 0, h: 0, scale: 1 });
  const rect = { left: 100, top: 50, width: 640, height: 400 }, page = { w: 1280, h: 800 };
  assert.deepStrictEqual(L.toPage(100, 50, rect, page), { x: 0, y: 0, inside: true });
  assert.deepStrictEqual(L.toPage(420, 250, rect, page), { x: 640, y: 400, inside: true });
  // Zoomed by two fingers, the picture's box is larger and the same arithmetic holds.
  assert.deepStrictEqual(L.toPage(420, 250, { left: -540, top: -350, width: 1920, height: 1200 }, page), { x: 640, y: 400, inside: true });
  // Outside the picture: held to its edge, and said.
  assert.deepStrictEqual(L.toPage(10, 900, rect, page), { x: 0, y: 800, inside: false });
  assert.deepStrictEqual(L.toView([300, 40, 200, 80], { w: 640, h: 400 }, page), { left: 150, top: 20, width: 100, height: 40 });
  // A box that runs off the page is cut at its edge.
  assert.deepStrictEqual(L.toView([1200, 700, 400, 400], { w: 640, h: 400 }, page), { left: 600, top: 350, width: 40, height: 50 });
});

test('keys: what types is text, what does not is a raw key, a shortcut types nothing', () => {
  assert.deepStrictEqual(L.keyEvent({ key: 'a', code: 'KeyA', keyCode: 65 }, true), { k: 'key', t: 'down', key: 'a', code: 'KeyA', vk: 65, text: 'a', mod: 0, rep: false, loc: 0 });
  assert.strictEqual(L.keyEvent({ key: 'a', code: 'KeyA', keyCode: 65 }, false).text, '');
  assert.strictEqual(L.keyEvent({ key: 'Enter', code: 'Enter', keyCode: 13 }, true).text, '\r');
  assert.strictEqual(L.keyEvent({ key: 'Backspace', code: 'Backspace' }, true).vk, 8);
  assert.strictEqual(L.keyEvent({ key: 'Tab', code: 'Tab', keyCode: 9 }, true).text, '');
  assert.deepStrictEqual([L.keyEvent({ key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: true }, true).text, L.keyEvent({ key: 'a', keyCode: 65, ctrlKey: true }, true).mod], ['', 2]);
  assert.strictEqual(L.keyEvent({ key: 'é', code: 'KeyE', keyCode: 69, shiftKey: true, altKey: true }, true).mod, 9);
  assert.strictEqual(L.keyText({ key: '😀' }), '😀');
  assert.strictEqual(L.keyText({ key: 'Shift' }), '');
  assert.deepStrictEqual(L.named('Enter', true), { k: 'key', t: 'down', key: 'Enter', code: 'Enter', vk: 13, text: '\r', mod: 0, rep: false, loc: 0 });
});

test('a phone keyboard\'s word, as it is composed: only what changed is taken back and typed', () => {
  assert.deepStrictEqual(L.typed('', 'o'), { back: 0, text: 'o' });
  assert.deepStrictEqual(L.typed('o', 'oi'), { back: 0, text: 'i' });
  assert.deepStrictEqual(L.typed('teh', 'the'), { back: 2, text: 'he' });
  assert.deepStrictEqual(L.typed('voce', 'você'), { back: 1, text: 'ê' });
  assert.deepStrictEqual(L.typed('abc', 'ab'), { back: 1, text: '' });
  assert.deepStrictEqual(L.typed('a😀', 'a😀b'), { back: 0, text: 'b' });
});

test('the wheel counts in pixels, whatever the mouse counts in', () => {
  assert.deepStrictEqual(L.wheel({ deltaX: 0, deltaY: 120, deltaMode: 0 }, { h: 800 }), { dx: 0, dy: 120 });
  assert.deepStrictEqual(L.wheel({ deltaX: 1, deltaY: 3, deltaMode: 1 }, { h: 800 }), { dx: 33, dy: 99 });
  assert.deepStrictEqual(L.wheel({ deltaX: 0, deltaY: 1, deltaMode: 2 }, { h: 800 }), { dx: 0, dy: 800 });
});

test('a thing pointed at: the page, the element as a screen reader names it, its words and a selector', () => {
  const page = { title: 'Checkout · Acme', url: 'https://shop.example/cart' };
  assert.deepStrictEqual(L.refOf({ page, el: { tag: 'button', role: 'button', name: 'Pay now', text: 'Pay now', selector: '#pay', href: '' } }), {
    kind: 'element', label: 'Agent browser · Checkout · Acme · button "Pay now"', text: 'Pay now · selector: #pay', url: 'https://shop.example/cart', what: 'button "Pay now"',
  });
  // No role: the tag. No name: its words. A link says where it leads.
  const a = L.refOf({ page, el: { tag: 'a', role: '', name: '', text: 'Terms of sale', selector: 'footer > a:nth-of-type(2)', href: 'https://shop.example/terms' } });
  assert.strictEqual(a.label, 'Agent browser · Checkout · Acme · a "Terms of sale"');
  assert.strictEqual(a.text, 'Terms of sale · selector: footer > a:nth-of-type(2) · href: https://shop.example/terms');
  // A page with no title is named by its host; nothing under the point is the point itself.
  assert.deepStrictEqual(L.refOf({ page: { title: '', url: 'https://shop.example/cart' }, el: null }, { x: 10, y: 20 }), { kind: 'point', label: 'Agent browser · shop.example · point 10, 20', text: '', url: 'https://shop.example/cart' });
  assert.strictEqual(L.refOf({ page: { title: '', url: '' }, el: null }, null).url, undefined);
  assert.ok(L.refOf({ page: { title: 'x'.repeat(300), url: '' }, el: { tag: 'p', text: 'y'.repeat(900), selector: 'p' } }).label.length <= 200);
});

test('an address field: an address as typed, this machine over http, words as a search', () => {
  const { address } = require('../plugins/browser/backend.js');
  assert.strictEqual(address('example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.strictEqual(address('localhost:3000'), 'http://localhost:3000/');
  assert.strictEqual(address('127.0.0.1:8080/x'), 'http://127.0.0.1:8080/x');
  assert.strictEqual(address('about:blank'), 'about:blank');
  assert.strictEqual(address('how to tie a knot'), 'https://duckduckgo.com/?q=how%20to%20tie%20a%20knot');
  assert.strictEqual(address('knots'), 'https://duckduckgo.com/?q=knots');
  assert.strictEqual(address('file:///etc/passwd'), null);
  assert.strictEqual(address('javascript://x'), null);
  assert.strictEqual(address(''), null);
});

// A stand-in for a person's browsers: nothing here is a real profile.
function standIn() {
  const home = tmp(), chrome = path.join(home, 'chrome'), brave = path.join(home, 'brave');
  for (const f of ['Default', 'Profile 2', 'Profile 10', 'System Profile', 'Guest Profile']) fs.mkdirSync(path.join(chrome, f), { recursive: true });
  fs.writeFileSync(path.join(chrome, 'not a folder'), '');
  fs.writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Ana', user_name: 'ana@example.com' }, 'Profile 2': { name: '  Work\n ', user_name: 'ana@work.example' }, Gone: { name: 'Deleted' } } } }));
  fs.mkdirSync(path.join(brave, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(brave, 'Local State'), 'not json');
  for (const [n, body] of [['Cookies', 'c'], ['Preferences', '{}'], ['Login Data', 'l']]) fs.writeFileSync(path.join(chrome, 'Profile 2', n), body);
  fs.mkdirSync(path.join(chrome, 'Profile 2', 'Cache', 'Cache_Data'), { recursive: true });
  fs.writeFileSync(path.join(chrome, 'Profile 2', 'Cache', 'Cache_Data', 'f_0001'), 'x'.repeat(1000));
  fs.mkdirSync(path.join(chrome, 'Profile 2', 'Local Storage', 'leveldb'), { recursive: true });
  fs.writeFileSync(path.join(chrome, 'Profile 2', 'Local Storage', 'leveldb', '000003.log'), 'ls');
  fs.symlinkSync('elsewhere-99', path.join(chrome, 'Profile 2', 'a link'));
  return { env: { AIMEROS_BROWSER_PROFILES: `chrome=${chrome}${path.delimiter}brave=${brave}${path.delimiter}opera=${path.join(home, 'nowhere')}` }, chrome, brave };
}

test('profiles: under a test none of the user\'s is looked for; named, they are read from Local State and the folders', () => {
  assert.deepStrictEqual(profiles.roots({ AIMEROS_TEST: '1' }), []);
  assert.deepStrictEqual(profiles.existing({ AIMEROS_TEST: '1' }), []);
  const { env, chrome, brave } = standIn();
  assert.deepStrictEqual(profiles.roots(env), [{ key: 'chrome', name: 'Chrome', dir: chrome }, { key: 'brave', name: 'Brave', dir: brave }]);
  assert.deepStrictEqual(profiles.existing(env).map((p) => [p.browser, p.folder, p.name, p.email]), [
    ['chrome', 'Default', 'Ana', 'ana@example.com'], ['chrome', 'Profile 2', 'Work', 'ana@work.example'], ['chrome', 'Profile 10', 'Profile 10', ''], ['brave', 'Default', 'Default', ''],
  ]);
});

test('profiles: the choices, and where each one runs', () => {
  const { env } = standIn(), data = tmp();
  assert.deepStrictEqual(profiles.options(data, { env }).map((o) => [o.value, o.label]), [
    ['aimeros', 'AimerOS (new, dedicated)'],
    ['copy:chrome/Default', 'Copy of Chrome · Ana (ana@example.com)'], ['copy:chrome/Profile 2', 'Copy of Chrome · Work (ana@work.example)'],
    ['copy:chrome/Profile 10', 'Copy of Chrome · Profile 10'], ['copy:brave/Default', 'Copy of Brave · Default'],
  ]);
  // In place is offered only for a browser that still allows it.
  assert.deepStrictEqual(profiles.options(data, { env, inPlace: (b) => b === 'brave' }).filter((o) => o.value.startsWith('live:')), [{ value: 'live:brave/Default', label: 'Brave · Default, in place (with Brave closed)' }]);
  assert.deepStrictEqual(profiles.resolve('', data, env), { kind: 'own', label: 'AimerOS', dir: path.join(data, 'profile') });
  assert.deepStrictEqual(profiles.resolve('aimeros', data, env), { kind: 'own', label: 'AimerOS', dir: path.join(data, 'profile') });
});

test('profiles: a name makes a profile of the plugin\'s own; a copy takes the logins and leaves the caches; the source is never written', async () => {
  const { env, chrome } = standIn(), data = tmp();
  assert.throws(() => profiles.resolve('a/b', data, env), /not a profile/);
  assert.throws(() => profiles.resolve('..', data, env), /not a profile/);
  assert.throws(() => profiles.resolve('copy:chrome/Profile 99', data, env), /no longer on this machine/);
  const own = profiles.resolve('Client work', data, env);
  assert.deepStrictEqual(own, { kind: 'own', label: 'Client work', name: 'Client work', dir: path.join(data, 'profiles', 'Client-work') });
  profiles.prepare(own);
  assert.ok(profiles.options(data, { env }).some((o) => o.value === 'Client work' && o.label === 'Client work (dedicated)'));

  const live = profiles.resolve('live:chrome/Profile 2', data, env);
  assert.deepStrictEqual([live.kind, live.dir, live.folder, live.browser], ['live', chrome, 'Profile 2', 'chrome']);

  const before = fs.readdirSync(path.join(chrome, 'Profile 2')).sort();
  const c = profiles.resolve('copy:chrome/Profile 2', data, env);
  assert.deepStrictEqual([c.kind, c.dir, c.folder, c.label], ['copy', path.join(data, 'copies', 'chrome-Profile-2'), 'Profile 2', 'copy of Chrome · Work (ana@work.example)']);
  assert.strictEqual(await profiles.copy(c), true);
  assert.deepStrictEqual(fs.readdirSync(c.dir).sort(), ['.aimeros-profile.json', 'Local State', 'Profile 2']);
  assert.deepStrictEqual(fs.readdirSync(path.join(c.dir, 'Profile 2')).sort(), ['Cookies', 'Local Storage', 'Login Data', 'Preferences'], 'no cache, no link');
  assert.strictEqual(fs.readFileSync(path.join(c.dir, 'Profile 2', 'Local Storage', 'leveldb', '000003.log'), 'utf8'), 'ls');
  assert.strictEqual(fs.statSync(c.dir).mode & 0o077, 0, 'the copy is the user\'s alone');
  // The profile it came from is as it was.
  assert.deepStrictEqual(fs.readdirSync(path.join(chrome, 'Profile 2')).sort(), before);
  // A copy that is there is kept: what the user did in it is not written over.
  fs.writeFileSync(path.join(c.dir, 'Profile 2', 'Cookies'), 'logged in here since');
  assert.strictEqual(await profiles.copy(c), false);
  assert.strictEqual(fs.readFileSync(path.join(c.dir, 'Profile 2', 'Cookies'), 'utf8'), 'logged in here since');
  assert.match(profiles.options(data, { env }).find((o) => o.value === 'copy:chrome/Profile 2').label, /, copied \d{4}-\d\d-\d\d$/);
});

test('a profile in use is known by the lock Chrome leaves in it', () => {
  const dir = tmp();
  assert.strictEqual(profiles.lockedBy(dir), null);
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(dir, 'SingletonLock'));
  assert.deepStrictEqual(profiles.lockedBy(dir), { pid: process.pid, host: os.hostname() });
  fs.rmSync(path.join(dir, 'SingletonLock'));
  fs.symlinkSync(`${os.hostname()}-2147483646`, path.join(dir, 'SingletonLock')); // a browser that is gone left it behind
  assert.strictEqual(profiles.lockedBy(dir), null);
});

test('the program: the one the user named, or nothing when it is not there', () => {
  assert.deepStrictEqual(find({ override: process.execPath, env: {} }), { bin: process.execPath, brand: 'set' });
  assert.strictEqual(find({ override: '/nowhere/chrome', env: {} }), null);
  assert.deepStrictEqual(find({ env: { AIMEROS_BROWSER_BIN: process.execPath } }), { bin: process.execPath, brand: 'set' });
});
