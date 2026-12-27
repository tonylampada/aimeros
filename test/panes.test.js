const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { boot, guard } = require('./helpers/core');

let t, A, B, site, siteUrl;
const file = (name) => path.join(t.folder, name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const space = async (id) => (await t.get('/api/state')).spaces.find((s) => s.id === id);

test.before(async () => {
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }, { name: '⌨️ Review', tabs: 1 }] });
  [A, B] = t.spaces;
  fs.mkdirSync(file('docs'));
  fs.writeFileSync(file('docs/plan.md'), '# plan\n');
  fs.writeFileSync(file('docs/page.html'), '<h1>page</h1><script src="app.js"></script>\n');
  fs.writeFileSync(file('docs/app.js'), 'console.log(1)\n');
  fs.writeFileSync(file('notes.txt'), 'notes\n');
  fs.writeFileSync(file('shot.PNG'), 'not really a png');
  // A site that refuses framing, and one that does not.
  site = http.createServer((req, res) => {
    if (req.url.startsWith('/deny')) res.setHeader('X-Frame-Options', 'DENY');
    res.end('<p>hi</p>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${site.address().port}`;
});
test.after(async () => { site.close(); await t.stop(); });

// fetch() tidies a path before it sends it; this one does not.
const raw = (p, headers = {}) => new Promise((ok, no) => {
  const u = new URL(t.url);
  http.get({ host: u.hostname, port: u.port, path: p, headers: { ...t.auth, ...headers } }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', no);
});

test('open an md file, an html file and a URL: kinds and titles are in the state', async () => {
  const md = await t.api('/api/pane/open', { space: A.id, target: file('docs/plan.md') });
  assert.match(md.id, /^p[0-9a-z]{6}$/);
  assert.equal(md.existed, false);
  const html = await t.api('/api/pane/open', { space: A.id, target: file('docs/page.html') });
  const url = await t.api('/api/pane/open', { space: A.id, target: `${siteUrl}/ok/page?x=1`, title: 'Example' });
  const s = await space(A.id);
  assert.deepEqual(s.panes.map((p) => [p.id, p.kind, p.title, p.path, p.url, p.by]), [
    [md.id, 'md', 'plan.md', file('docs/plan.md'), null, 'user'],
    [html.id, 'html', 'page.html', file('docs/page.html'), null, 'user'],
    [url.id, 'url', 'Example', null, `${siteUrl}/ok/page?x=1`, 'user'],
  ]);
  assert.equal(s.active, url.id);
  // The framing check may land between two reads, so compare what it leaves alone.
  const list = await t.get(`/api/pane/list?space=${A.id}`);
  assert.deepEqual([list.space, list.active, list.panes.map((p) => [p.id, p.title])], [A.id, url.id, s.panes.map((p) => [p.id, p.title])]);
});

test('the rest of open: other kinds, the URL title, and what it refuses', async () => {
  const txt = await t.api('/api/pane/open', { space: B.id, target: file('notes.txt') });
  const img = await t.api('/api/pane/open', { space: B.id, target: file('shot.PNG') });
  const url = await t.api('/api/pane/open', { space: B.id, target: `${siteUrl}/ok/docs` });
  const s = await space(B.id);
  assert.deepEqual(s.panes.map((p) => [p.kind, p.title]), [['text', 'notes.txt'], ['image', 'shot.PNG'], ['url', `127.0.0.1:${site.address().port}/ok/docs`]]);
  for (const target of ['docs/plan.md', file('nope.md'), t.folder, '']) {
    await assert.rejects(t.api('/api/pane/open', { space: B.id, target }), (e) => e.status === 400, target);
  }
  await assert.rejects(t.api('/api/pane/open', { target: file('notes.txt') }), (e) => e.status === 404);
  for (const p of [txt, img, url]) await t.api('/api/pane/close', { space: B.id, pane: p.id });
  assert.deepEqual((await space(B.id)).panes, []);
});

test('the same file twice returns existed, and background leaves active alone', async () => {
  const before = await space(A.id);
  const md = before.panes[0];
  const again = await t.api('/api/pane/open', { space: A.id, target: file('docs/plan.md'), background: true });
  assert.deepEqual(again, { id: md.id, existed: true });
  assert.equal((await space(A.id)).active, before.active, 'in the background it does not switch');
  assert.deepEqual(await t.api('/api/pane/open', { space: A.id, target: file('docs/../docs/plan.md') }), { id: md.id, existed: true });
  let s = await space(A.id);
  assert.equal(s.panes.length, before.panes.length);
  assert.equal(s.active, md.id, 'in the foreground it switches to the one that is open');
  const bg = await t.api('/api/pane/open', { space: A.id, target: file('notes.txt'), background: true });
  s = await space(A.id);
  assert.equal(bg.existed, false);
  assert.equal(s.active, md.id);
  assert.equal(s.panes.at(-1).id, bg.id);
  await t.api('/api/pane/close', { space: A.id, pane: bg.id });
});

test('open with a terminal lands in that terminal\'s space, with by set', async () => {
  const term = B.tabs[0].terminal;
  const r = await t.api('/api/pane/open', { terminal: term, target: file('docs/plan.md') });
  const s = await space(B.id);
  assert.deepEqual(s.panes.map((p) => [p.id, p.by]), [[r.id, term]]);
  assert.equal(r.existed, false, 'the same file in another space is another pane');
  await t.api('/api/pane/close', { terminal: term, pane: 'plan.md' });
  assert.deepEqual((await space(B.id)).panes, []);
});

test('switch, rename, order and close, by id and by title', async () => {
  const [md, html, url] = (await space(A.id)).panes;
  assert.deepEqual(await t.api('/api/pane/switch', { space: A.id, pane: 'page.html' }), { id: html.id });
  assert.equal((await space(A.id)).active, html.id);
  assert.deepEqual(await t.api('/api/pane/rename', { space: A.id, pane: url.id, title: 'Site' }), { id: url.id });
  assert.deepEqual(await t.api('/api/pane/order', { space: A.id, ids: [url.id, md.id] }), { ok: true });
  let s = await space(A.id);
  assert.deepEqual(s.panes.map((p) => [p.id, p.title]), [[url.id, 'Site'], [md.id, 'plan.md'], [html.id, 'page.html']]);
  assert.deepEqual(await t.api('/api/pane/close', { space: A.id, pane: 'Site' }), { id: url.id });
  s = await space(A.id);
  assert.deepEqual(s.panes.map((p) => p.id), [md.id, html.id]);
  assert.equal(s.active, html.id);
  await assert.rejects(t.api('/api/pane/switch', { space: A.id, pane: 'nope' }), (e) => e.status === 404);
  await assert.rejects(t.api('/api/pane/rename', { space: A.id, pane: md.id, title: ' ' }), (e) => e.status === 400);
  await assert.rejects(t.api('/api/pane/order', { space: A.id }), (e) => e.status === 400);
});

test('two panes with one title give 409 and the ids', async () => {
  const [md, html] = (await space(A.id)).panes;
  await t.api('/api/pane/rename', { space: A.id, pane: html.id, title: 'plan.md' });
  await assert.rejects(t.api('/api/pane/switch', { space: A.id, pane: 'plan.md' }), (e) => {
    assert.equal(e.status, 409);
    assert.ok(e.message.includes(md.id) && e.message.includes(html.id), e.message);
    return true;
  });
  assert.deepEqual(await t.api('/api/pane/switch', { space: A.id, pane: md.id }), { id: md.id }, 'the id still works');
  await t.api('/api/pane/rename', { space: A.id, pane: html.id, title: 'page.html' });
});

test('raw and sibling files are served sandboxed, and nothing outside the folder', async () => {
  const [md, html] = (await space(A.id)).panes;
  const sandboxed = (r) => {
    assert.equal(r.headers['content-security-policy'], 'sandbox allow-scripts allow-forms allow-popups');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['cache-control'], 'no-store');
  };
  let r = await raw(`/pane/${md.id}/raw`);
  assert.deepEqual([r.status, r.body, r.headers['content-type']], [200, '# plan\n', 'text/plain; charset=utf-8']);
  sandboxed(r);
  r = await raw(`/pane/${html.id}/raw`);
  assert.deepEqual([r.status, r.headers['content-type']], [200, 'text/html; charset=utf-8']);
  assert.match(r.body, /<h1>page<\/h1>/);
  assert.match(r.body, /<script src="\/assets\/pick-in.js"><\/script>/, 'an html page carries the target picker');
  assert.equal(+r.headers['content-length'], Buffer.byteLength(r.body));
  sandboxed(r);
  r = await raw(`/pane/${html.id}/f/app.js`);
  assert.deepEqual([r.status, r.body, r.headers['content-type']], [200, 'console.log(1)\n', 'text/javascript; charset=utf-8']);
  sandboxed(r);

  fs.symlinkSync('/etc/passwd', file('docs/leak.txt'));
  for (const p of ['../../etc/passwd', '..%2f..%2fetc%2fpasswd', '%2e%2e/notes.txt', '../notes.txt', 'leak.txt']) {
    r = await raw(`/pane/${html.id}/f/${p}`);
    assert.equal(r.status, 403, p);
    assert.doesNotMatch(r.body, /root:|notes/, p);
  }
  // Deeper than the route itself: the URL no longer names a pane, and still serves nothing.
  r = await raw(`/pane/${html.id}/f/../../../etc/passwd`);
  assert.equal(r.status, 404);
  assert.doesNotMatch(r.body, /root:/);

  assert.equal((await raw(`/pane/${html.id}/f/nope.js`)).status, 404);
});

test("a pane's page can fetch its own folder, and only it gets CORS", async () => {
  const html = (await space(A.id)).panes.find((p) => p.title === 'page.html');
  const host = new URL(t.url).host;
  const ours = { origin: 'null' };
  let r = await raw(`/pane/${html.id}/f/app.js`, ours);
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], 'null', 'its sandboxed page reads the file');
  assert.equal(r.headers['content-security-policy'], 'sandbox allow-scripts allow-forms allow-popups', 'still sandboxed');
  for (const h of [{}, { origin: 'https://evil.example' }, { origin: `http://${host}` }]) {
    r = await raw(`/pane/${html.id}/f/app.js`, h);
    assert.equal(r.headers['access-control-allow-origin'], undefined, JSON.stringify(h));
  }
  // /api stays shut to that page: no CORS on a read, 403 on a write.
  r = await raw('/api/state', ours);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  const post = await fetch(`${t.url}/api/pane/switch`, { method: 'POST', headers: { ...ours, 'content-type': 'application/json' }, body: JSON.stringify({ space: A.id, pane: html.id }) });
  assert.equal(post.status, 403);
  assert.equal((await raw(`/pane/${html.id}/f/`)).status, 404);
  assert.equal((await raw('/pane/pzzzzzz/raw')).status, 404);
  assert.equal((await raw('/pane/pzzzzzz/f/app.js')).status, 404);
  assert.equal((await raw(`/pane/${html.id}`)).status, 404);
});

test('a URL that sends X-Frame-Options: DENY ends with frameable false in the state', async () => {
  const no = await t.api('/api/pane/open', { space: B.id, target: `${siteUrl}/deny` });
  const yes = await t.api('/api/pane/open', { space: B.id, target: `${siteUrl}/ok`, background: true });
  let panes;
  for (let i = 0; i < 100; i++) {
    panes = (await space(B.id)).panes;
    if (panes.every((p) => p.frameable !== null)) break;
    await sleep(50);
  }
  assert.deepEqual(panes.map((p) => [p.id, p.frameable, p.reason]), [[no.id, false, 'x-frame-options: deny'], [yes.id, true, null]]);
  for (const p of panes) await t.api('/api/pane/close', { space: B.id, pane: p.id });
});

test('/live: an act for every pane change, and pane.changed when the file is written', async () => {
  const [md] = (await space(A.id)).panes;
  const ws = new WebSocket(t.url.replace('http', 'ws') + '/live', { headers: t.auth });
  const seen = [];
  ws.on('message', (m) => seen.push(JSON.parse(m)));
  const until = async (what, fn, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) { const hit = seen.find(fn); if (hit) return hit; }
    throw new Error(`timed out waiting for ${what}`);
  };
  try {
    await until('the state', (m) => m.type === 'state');
    fs.writeFileSync(file('docs/plan.md'), '# plan\n\nmore\n');
    assert.deepEqual(await until('pane.changed after a write', (m) => m.type === 'pane.changed'), { type: 'pane.changed', space: A.id, id: md.id });
    await sleep(300);
    assert.equal(seen.filter((m) => m.type === 'pane.changed').length, 1, 'one write, one message, and only for the pane on that file');

    const term = A.tabs[0].terminal;
    const opened = await t.api('/api/pane/open', { terminal: term, target: file('notes.txt'), background: true });
    assert.deepEqual((await until('the pane.open act', (m) => m.type === 'act' && m.act.kind === 'pane.open')).act,
      { kind: 'pane.open', space: A.id, by: term, pane: opened.id, title: 'notes.txt', existed: false, background: true });
    // The watch follows the open: notes.txt sits in another folder than plan.md.
    fs.writeFileSync(file('notes.txt'), 'notes, again\n');
    await until('pane.changed for the pane just opened', (m) => m.type === 'pane.changed' && m.id === opened.id);
    await t.api('/api/pane/close', { space: A.id, pane: opened.id });
    assert.deepEqual((await until('the pane.close act', (m) => m.type === 'act' && m.act.kind === 'pane.close')).act,
      { kind: 'pane.close', space: A.id, by: 'user', pane: opened.id, title: 'notes.txt' });
    // And the close: no message for a pane that is gone.
    const n = seen.length;
    fs.writeFileSync(file('notes.txt'), 'notes, once more\n');
    await sleep(400);
    assert.deepEqual(seen.slice(n).filter((m) => m.type === 'pane.changed'), []);
  } finally { ws.close(); }
});

test('the panes survive a server restart on the same state dir', async () => {
  const before = (await t.get('/api/state')).spaces.map((s) => [s.id, s.panes, s.active]);
  assert.ok(before[0][1].length >= 2);
  const port = await new Promise((ok) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); });
  });
  // A second server on the same state dir reads what the first one wrote, as a restarted one would.
  const again = guard(spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...t.env, AIMEROS_PORT: String(port) }, stdio: 'ignore' }));
  try {
    let after = null;
    for (let i = 0; i < 200 && !after; i++) {
      try {
        const s = await fetch(`http://127.0.0.1:${port}/api/state`, { headers: t.auth }).then((r) => r.json());
        if (s.spaces.length === before.length) after = s.spaces.map((sp) => [sp.id, sp.panes, sp.active]);
      } catch {}
      if (!after) await sleep(50);
    }
    assert.deepEqual(after, before);
    // It watches from boot, with no open to start it.
    const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, { headers: t.auth });
    try {
      const got = new Promise((ok) => ws.on('message', (m) => { const msg = JSON.parse(m); if (msg.type === 'pane.changed') ok(msg); }));
      await new Promise((r) => ws.once('open', r));
      fs.writeFileSync(file('docs/plan.md'), '# plan, after the restart\n');
      assert.deepEqual(await Promise.race([got, sleep(5000).then(() => 'timed out waiting for pane.changed after the restart')]), { type: 'pane.changed', space: A.id, id: before[0][1][0].id });
    } finally { ws.close(); }
  } finally {
    const gone = new Promise((r) => again.once('exit', r));
    again.kill();
    await gone;
  }
});

test('raw and sibling media advertise length, serve single ranges and reject unsatisfiable offsets', async () => {
  fs.writeFileSync(file('sample.m4a'), '0123456789');
  const { id } = await t.api('/api/pane/open', { space: A.id, target: file('sample.m4a') });
  for (const suffix of ['raw', 'f/sample.m4a']) {
    for (const [range, status, contentRange, body] of [
      [null, 200, null, '0123456789'], ['bytes=0-1', 206, 'bytes 0-1/10', '01'],
      ['bytes=7-', 206, 'bytes 7-9/10', '789'], ['bytes=-2', 206, 'bytes 8-9/10', '89'],
      ['bytes=9-50', 206, 'bytes 9-9/10', '9'], ['bytes=10-', 416, 'bytes */10', ''],
      ['bytes=4-2', 416, 'bytes */10', ''],
    ]) {
      const r = await fetch(t.url + '/pane/' + id + '/' + suffix, { headers: range ? { range } : {} });
      assert.equal(r.status, status);
      assert.equal(r.headers.get('content-type'), 'audio/mp4');
      assert.equal(r.headers.get('accept-ranges'), 'bytes');
      assert.equal(r.headers.get('content-length'), String(body.length));
      assert.equal(r.headers.get('content-range'), contentRange);
      assert.match(r.headers.get('content-security-policy'), /^sandbox /);
      assert.equal(await r.text(), body);
    }
  }
  fs.unlinkSync(file('sample.m4a'));
  fs.symlinkSync(file('notes.txt'), file('docs/outside.wav'));
  const link = await t.api('/api/pane/open', { space: A.id, target: file('docs/outside.wav') });
  assert.equal((await raw('/pane/' + link.id + '/raw')).status, 403);
});
