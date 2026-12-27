const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const WebSocket = require('ws');
const { boot } = require('./helpers/core');

let t;
test.before(async () => { t = await boot({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] }); });
test.after(async () => { await t.stop(); });

// fetch() tidies a path before it sends it; this one does not.
const raw = (path) => new Promise((ok, no) => {
  const u = new URL(t.url);
  http.get({ host: u.hostname, port: u.port, path, headers: t.auth }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', no);
});
const post = (path, body, headers = {}) => fetch(t.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('/api/state lists the seeded spaces and tabs', async () => {
  const s = await t.get('/api/state');
  assert.ok(s.rev >= 1);
  assert.equal(s.theme, 'aimeros');
  assert.deepEqual(s.spaces.map((sp) => [sp.id, sp.name, sp.folder]), t.spaces.map((sp) => [sp.id, sp.name, t.folder]));
  assert.deepEqual(s.spaces.map((sp) => sp.tabs), t.spaces.map((sp) => sp.tabs.map((tab) => ({ id: tab.id, name: '', terminal: tab.terminal }))));
  assert.deepEqual(s.spaces[0].convs.map((c) => [c.address, c.tab, c.depth, c.agent, c.state]),
    t.spaces[0].tabs.map((tab) => [tab.terminal, tab.id, 0, null, 'live']));
  assert.deepEqual([s.spaces[0].theme, s.spaces[0].panes, s.spaces[0].active], [null, [], null]);
  assert.ok(!('aim' in s.spaces[0]));
  assert.deepEqual(s.loose, []);
});

test('a space is found by id, by name, and by name without its emoji', async () => {
  for (const space of [t.spaces[0].id, '📦 Export', 'export']) assert.equal((await t.get(`/api/space/show?space=${encodeURIComponent(space)}`)).id, t.spaces[0].id);
  await assert.rejects(t.get('/api/space/show?space=nowhere'), (e) => e.status === 404 && e.message === 'not in a space: pass --space');
  await assert.rejects(t.api('/api/space/theme', { theme: 'x' }), (e) => e.status === 404);
  assert.equal((await post('/api/space/aim', { space: t.spaces[0].id, aim: 'x' }, { origin: t.url })).status, 404, 'the aim route is gone');
});

test('themes: global and per space', async () => {
  assert.deepEqual(await t.api('/api/theme', { theme: 'dracula' }), { ok: true });
  assert.deepEqual(await t.api('/api/space/theme', { space: 'review', theme: 'nord' }), { ok: true });
  let s = await t.get('/api/state');
  assert.deepEqual([s.theme, s.spaces[0].theme, s.spaces[1].theme], ['dracula', null, 'nord']);
  await t.api('/api/space/theme', { space: 'review', theme: null });
  s = await t.get('/api/state');
  assert.equal(s.spaces[1].theme, null);
  await assert.rejects(t.api('/api/theme', {}), (e) => e.status === 400);
});

test('a POST from another origin gets 403, and changes nothing', async () => {
  const before = (await t.get('/api/state')).spaces[0].theme;
  const r = await post('/api/space/theme', { space: t.spaces[0].id, theme: 'pwned' }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal((await t.get('/api/state')).spaces[0].theme, before);
  const own = await post('/api/space/theme', { space: t.spaces[0].id, theme: before }, { origin: t.url });
  assert.equal(own.status, 200, 'the page\'s own origin is let through');
});

test('only scripts, styles and the diagram frame are served under /assets, with no preview route', async () => {
  for (const [p, type] of [['/assets/main.js', 'text/javascript'], ['/assets/css/shell.css', 'text/css'],
    // The diagram editor's frame and its fonts (features/viewers/drawing.js): the one page, and no other.
    ['/assets/features/viewers/draw-frame.html', 'text/html'], ['/assets/features/viewers/vendor/excalidraw/excalidraw-assets/Virgil.woff2', 'font/woff2']]) {
    const r = await raw(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers['content-type'], type);
  }
  for (const p of ['/next', '/next/', '/next/index.html', '/next/main.js', '/assets/index.html',
    '/assets/../server.js', '/assets/..%2fserver.js', '/assets/%2e%2e/server.js', '/assets/..%2f..%2fpackage.json', '/assets/nope.js']) {
    const r = await raw(p);
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(r.body, /require\(|"dependencies"/, p);
  }
});

test('/ is the new UI, and the first UI\'s routes are where they were', async () => {
  const page = await raw('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /\/assets\/main\.js/);
  assert.equal((await raw('/app.js')).status, 404);
  const terms = await t.get('/api/terminals');
  assert.deepEqual(terms.map((x) => x.address).sort(), t.spaces.flatMap((sp) => sp.tabs.map((tab) => tab.terminal)).sort());
  assert.equal((await raw('/api/nope')).status, 404);
});

test('the /live socket sends the state on connect, and again after a space theme change', async () => {
  const ws = new WebSocket(t.url.replace('http', 'ws') + '/live', { headers: t.auth });
  const seen = [];
  const waiters = [];
  ws.on('message', (m) => {
    const msg = JSON.parse(m);
    seen.push(msg);
    for (const w of waiters.splice(0)) w();
  });
  const until = async (fn) => {
    for (;;) {
      const hit = seen.find(fn);
      if (hit) return hit;
      await new Promise((r) => waiters.push(r));
    }
  };
  try {
    const first = await until((m) => m.type === 'state');
    assert.equal(first.state.spaces.length, 2);
    assert.ok(seen.some((m) => m.type === 'terminals'), 'today\'s terminals message still comes first');
    await t.api('/api/space/theme', { space: t.spaces[0].id, theme: 'solarized' });
    const next = await until((m) => m.type === 'state' && m.state.spaces[0].theme === 'solarized');
    assert.ok(next.state.rev > first.state.rev);
  } finally { ws.close(); }
});
