// The browser extension's settings on the server (lib/extension-settings.js, lib/routes/extension.js and
// lib/routes/settings.js): the sites on or off and the unlocked domains, global, the same for every connected
// browser; and what a browser brings up once from before they lived here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { open } = require('../lib/store');
const ext = require('../lib/extension-settings');

const ROOT = path.join(__dirname, '..');
const ALL_ON = { slack: true, whatsapp: true, github: true };

// The two route files on a scratch store: call(method, path, body) → the reply; `messages` are the broadcasts.
function mount(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-extset-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const messages = [];
  function boot() {
    const routes = {};
    const store = open(dir);
    const ctx = { store, ROOT, route: (method, url, fn) => { routes[method + url] = fn; }, broadcast: (m) => messages.push(m) };
    require('../lib/routes/settings')(ctx);
    require('../lib/routes/extension')(ctx);
    return { store, call: (method, url, body = {}) => routes[method + url]({ body, url: new URL('http://x' + url) }) };
  }
  return { ...boot(), boot, messages };
}

test('nothing set: every site on, nothing unlocked, and `set` says so', (t) => {
  const { call, store } = mount(t);
  assert.deepEqual(call('GET', '/api/extension').settings, { sites: ALL_ON, unlocked: [], set: false });
  assert.deepEqual(call('GET', '/api/settings').extension, { sites: ALL_ON, unlocked: [], set: false });
  assert.equal(store.state.settings.extension, undefined);
  assert.match(call('GET', '/api/extension').version, /^\d+\.\d+\.\d+$/);
});

test('PATCH /api/settings: a site off changes that site only; the unlocked list is replaced, cleaned and sorted', (t) => {
  const { call, messages, boot } = mount(t);
  call('PATCH', '/api/settings', { extension: { sites: { slack: false } } });
  assert.deepEqual(call('GET', '/api/extension').settings, { sites: { ...ALL_ON, slack: false }, unlocked: [], set: true });
  call('PATCH', '/api/settings', { extension: { unlocked: ['https://www.Example.org/x', 'docs.example.com', 'example.org'] } });
  assert.deepEqual(call('GET', '/api/extension').settings.unlocked, ['docs.example.com', 'example.org']);
  assert.equal(call('GET', '/api/extension').settings.sites.slack, false, 'the sites are as they were');
  // every write is told to the open pages, with the voice settings untouched
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1].settings.extension, { sites: { ...ALL_ON, slack: false }, unlocked: ['docs.example.com', 'example.org'] });
  assert.ok(messages[1].settings.voice);
  // other settings saved later keep it, and so does a restart
  call('PATCH', '/api/settings', { sounds: { on: true } });
  assert.deepEqual(boot().call('GET', '/api/extension').settings, { sites: { ...ALL_ON, slack: false }, unlocked: ['docs.example.com', 'example.org'], set: true });
});

test('PATCH /api/settings refuses what it does not know', (t) => {
  const { call, store } = mount(t);
  const bad = (extension, re) => assert.throws(() => call('PATCH', '/api/settings', { extension }), (e) => e.status === 400 && re.test(e.message));
  bad({ sites: { telegram: false } }, /unknown setting extension\.sites\.telegram/);
  bad({ sites: { slack: 'no' } }, /invalid extension\.sites\.slack/);
  bad({ sites: [] }, /expected object/);
  bad({ unlocked: 'example.com' }, /list of domains/);
  bad({ unlocked: ['example.com', 'not a domain'] }, /not a domain: not a domain/);
  bad({ theme: 'x' }, /unknown setting extension\.theme/);
  bad([], /expected object for extension/);
  assert.equal(store.state.settings.extension, undefined, 'nothing was saved');
});

test('unlock and lock: one domain at a time, cleaned; a repeat changes nothing', (t) => {
  const { call, messages } = mount(t);
  assert.deepEqual(call('POST', '/api/extension/unlock', { domain: 'https://www.example.com/page' }), { domain: 'example.com', sites: ALL_ON, unlocked: ['example.com'], set: true });
  call('POST', '/api/extension/unlock', { domain: 'apps.example.net' });
  assert.equal(messages.length, 2);
  assert.deepEqual(call('POST', '/api/extension/unlock', { domain: 'EXAMPLE.com' }).unlocked, ['apps.example.net', 'example.com']);
  assert.equal(messages.length, 2, 'already there: no write');
  assert.deepEqual(call('POST', '/api/extension/lock', { domain: 'example.com' }).unlocked, ['apps.example.net']);
  assert.deepEqual(call('POST', '/api/extension/lock', { domain: 'example.com' }).unlocked, ['apps.example.net']);
  assert.equal(messages.length, 3);
  for (const domain of ['', 'a b', undefined, 7]) {
    assert.throws(() => call('POST', '/api/extension/unlock', { domain }), (e) => e.status === 400 && /not a domain/.test(e.message));
    assert.throws(() => call('POST', '/api/extension/lock', { domain }), (e) => e.status === 400);
  }
});

test('migrate: while nothing is set, a browser\'s own settings are taken whole', (t) => {
  const { call, messages } = mount(t);
  // as a browser kept them before 1.2.0: only what was turned off, and its domains
  const r = call('POST', '/api/extension/migrate', { sites: { slack: false }, unlocked: ['example.com', 'apps.example.net'] });
  assert.deepEqual(r, { sites: { ...ALL_ON, slack: false }, unlocked: ['apps.example.net', 'example.com'], set: true });
  assert.deepEqual(messages.at(-1).settings.extension, { sites: { ...ALL_ON, slack: false }, unlocked: ['apps.example.net', 'example.com'] });
});

test('migrate: once something is set the server\'s settings stay; a browser only adds its unlocked domains', (t) => {
  const { call, messages } = mount(t);
  call('PATCH', '/api/settings', { extension: { sites: { github: false }, unlocked: ['example.com'] } });
  const r = call('POST', '/api/extension/migrate', { sites: { slack: false, github: true }, unlocked: ['example.com', 'docs.example.org'] });
  assert.deepEqual(r, { sites: { ...ALL_ON, github: false }, unlocked: ['docs.example.org', 'example.com'], set: true });
  // nothing new: nothing written
  const n = messages.length;
  assert.deepEqual(call('POST', '/api/extension/migrate', { sites: { whatsapp: false }, unlocked: ['example.com'] }), r);
  assert.equal(messages.length, n);
});

test('migrate: an odd entry in an old profile is left out, not refused', (t) => {
  const { call } = mount(t);
  const r = call('POST', '/api/extension/migrate', { sites: { slack: 'off', telegram: false, whatsapp: false }, unlocked: ['example.com', 'not a domain', 7, null, 'Example.com'] });
  assert.deepEqual(r, { sites: { ...ALL_ON, whatsapp: false }, unlocked: ['example.com'], set: true });
  assert.deepEqual(ext.fromLocal(), { sites: ALL_ON, unlocked: [] });
  assert.deepEqual(ext.fromLocal({ sites: null, unlocked: 'x' }), { sites: ALL_ON, unlocked: [] });
});

test('the CLI: extension.* are global keys; a space cannot set them', () => {
  const { parse } = require('../lib/cli');
  const env = { HC_TERMINAL_ID: 't1' };
  const set = (...words) => parse(['settings', 'set', ...words], env);
  assert.deepEqual((({ method, path, body }) => ({ method, path, body }))(set('--global', 'extension.sites.slack', 'off', 'extension.sites.github', 'true', 'extension.unlocked', 'example.com, docs.example.org')),
    { method: 'PATCH', path: '/api/settings', body: { extension: { sites: { slack: false, github: true }, unlocked: ['example.com', 'docs.example.org'] } } });
  assert.deepEqual(set('--global', 'extension.unlocked', '').body, { extension: { unlocked: [] } });
  assert.deepEqual(parse(['settings', 'set', 'extension.sites.whatsapp', 'false'], {}).body, { extension: { sites: { whatsapp: false } } }, 'outside a space it is global');
  assert.match(set('extension.sites.slack', 'false').usage, /extension\.sites\.slack is global only/);
  assert.match(set('--space', 'Lab', 'extension.unlocked', 'example.com').usage, /global only/);
  assert.match(set('--global', 'extension.sites.telegram', 'false').usage, /unknown setting/);
  assert.equal(parse(['settings', 'get', '--global', 'extension'], env).key, 'extension');
});
