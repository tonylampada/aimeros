// The browser pane on the server: a start page or a web page pane goes to another address (lib/routes/browser.js).
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { address } = require('../lib/routes/browser');
const { parse, format } = require('../lib/cli');
const { boot } = require('./helpers/core');

test('address: what is typed becomes a URL, or null', () => {
  assert.equal(address('example.com'), 'https://example.com/');
  assert.equal(address(' https://example.com/a?b=1 '), 'https://example.com/a?b=1');
  assert.equal(address('localhost:3000/x'), 'http://localhost:3000/x');
  assert.equal(address('127.0.0.1:8080'), 'http://127.0.0.1:8080/');
  for (const bad of ['', 'foo', 'two words.com', 'ftp://example.com', 'javascript:alert(1)', 'file:///etc/passwd']) assert.equal(address(bad), null, bad);
});

test('cli: pane navigate <pane> <url>', () => {
  assert.deepStrictEqual(parse(['pane', 'navigate', 'p1', 'example.com'], { HC_TERMINAL_ID: 't7' }, '/w'), {
    verb: 'pane.navigate', json: false, method: 'POST', path: '/api/pane/navigate', body: { terminal: 't7', pane: 'p1', url: 'example.com' },
  });
  assert.equal(parse(['pane', 'navigate', 'My', 'Page', 'https://x.io'], { HC_TERMINAL_ID: 't7' }, '/w').body.pane, 'My Page');
  assert.ok(parse(['pane', 'navigate', 'p1'], { HC_TERMINAL_ID: 't7' }, '/w').usage);
  assert.deepStrictEqual(format('pane.navigate', { id: 'p1', url: 'https://x.io/' }).out, ['p1 at https://x.io/']);
});

let t, A, site, siteUrl;
const space = async () => (await t.get('/api/state')).spaces.find((s) => s.id === A.id);
const pane = async (id) => (await space()).panes.find((p) => p.id === id);
const until = async (fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timed out'); };

test.before(async () => {
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  [A] = t.spaces;
  site = http.createServer((req, res) => { if (req.url.startsWith('/deny')) res.setHeader('X-Frame-Options', 'DENY'); res.end('<p>hi</p>'); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${site.address().port}`;
});
test.after(async () => { site.close(); await t.stop(); });

test('the start page goes to an address: the same pane becomes a url pane, and the next Web page opens a new start page', async () => {
  const start = await t.api('/api/pane/open', { space: A.id, target: 'browser' });
  const r = await t.api('/api/pane/navigate', { space: A.id, pane: start.id, url: `${siteUrl}/deny/a` });
  assert.deepEqual(r, { id: start.id, url: `${siteUrl}/deny/a` });
  const p = await until(async () => { const x = await pane(start.id); return x.frameable === false && x; });
  assert.deepEqual([p.kind, p.url, p.title, p.path], ['url', `${siteUrl}/deny/a`, `${siteUrl.slice(7)}/deny/a`, null]);
  assert.match(p.reason, /x-frame-options/);
  const again = await t.api('/api/pane/open', { space: A.id, target: 'browser' });
  assert.equal(again.existed, false);
  assert.notEqual(again.id, start.id);
});

test('a url pane goes to another address by title; the framing verdict is checked again', async () => {
  const { id } = await t.api('/api/pane/open', { space: A.id, target: `${siteUrl}/ok/1`, title: 'Site' });
  await until(async () => (await pane(id)).frameable === true);
  await t.api('/api/pane/navigate', { space: A.id, pane: 'Site', url: `${siteUrl}/deny/2` });
  const p = await until(async () => { const x = await pane(id); return x.frameable === false && x; });
  assert.equal(p.url, `${siteUrl}/deny/2`);
  // A late verdict for the address it left changes nothing.
  await t.api('/api/pane/navigate', { space: A.id, pane: id, url: `${siteUrl}/ok/3` });
  await until(async () => (await pane(id)).frameable === true);
  assert.equal((await pane(id)).url, `${siteUrl}/ok/3`);
});

test('recent addresses: newest first, no repeats, per space', async () => {
  const { recent } = await t.get(`/api/browser/recent?space=${A.id}`);
  assert.deepEqual(recent.map((r) => r.url), [`${siteUrl}/ok/3`, `${siteUrl}/deny/2`, `${siteUrl}/deny/a`]);
});

test('refusals: no address, a file pane, an unknown pane', async () => {
  const start = await t.api('/api/pane/open', { space: A.id, target: 'browser' });
  await assert.rejects(t.api('/api/pane/navigate', { space: A.id, pane: start.id, url: 'not an address' }), (e) => e.status === 400);
  await assert.rejects(t.api('/api/pane/navigate', { space: A.id, pane: start.id }), (e) => e.status === 400);
  await assert.rejects(t.api('/api/pane/navigate', { space: A.id, pane: 'nope', url: 'example.com' }), (e) => e.status === 404);
  const sched = await t.api('/api/pane/open', { space: A.id, target: 'schedules' });
  await assert.rejects(t.api('/api/pane/navigate', { space: A.id, pane: sched.id, url: 'example.com' }), (e) => e.status === 400 && /schedules pane/.test(e.message));
});
