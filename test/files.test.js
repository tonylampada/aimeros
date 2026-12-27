// The Files pane's routes (lib/routes/files.js): one folder at a time, the search, the watch, and the fence.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const WebSocket = require('ws');
const { boot } = require('./helpers/core');

let t, A;
const file = (rel) => path.join(t.folder, rel);
const write = (rel, text = 'x') => { fs.mkdirSync(path.dirname(file(rel)), { recursive: true }); fs.writeFileSync(file(rel), text); };
const list = (dir = '', more = '') => t.get(`/api/files/list?space=${A.id}&dir=${encodeURIComponent(dir)}${more}`);
const names = (r) => r.entries.map((e) => (e.dir ? e.name + '/' : e.name));
const find = (q, more = '') => t.get(`/api/files/find?space=${A.id}&q=${encodeURIComponent(q)}${more}`);
const status = (p) => p.then(() => 200, (e) => e.status);

test.before(async () => {
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] });
  [A] = t.spaces;
  for (const f of ['src/app.js', 'src/lib/Util.js', 'src/lib/util2.js', 'README.md', '.env', '.config/x.json', 'build/out.js', 'node_modules/m/index.js', 'b10.txt', 'b9.txt']) write(f);
});
test.after(async () => { await t.stop(); });

test('a folder outside git: folders first, natural order, dot-files only when asked', async () => {
  let r = await list();
  assert.equal(r.folder, t.folder);
  assert.equal(r.dir, '');
  assert.equal(r.git, false);
  assert.deepEqual(names(r), ['build/', 'node_modules/', 'src/', 'b9.txt', 'b10.txt', 'README.md']);
  assert.deepEqual(names(await list('', '&hidden=1')), ['.config/', 'build/', 'node_modules/', 'src/', '.env', 'b9.txt', 'b10.txt', 'README.md']);
  r = await list('src/lib');
  assert.equal(r.dir, 'src/lib');
  assert.deepEqual(names(r), ['Util.js', 'util2.js']);
});

test('the fence: nothing outside the space folder, by .., by absolute path, or by a link', async () => {
  assert.equal(await status(list('..')), 403);
  assert.equal(await status(list('src/../..')), 403);
  assert.equal(await status(list('/etc')), 400);
  assert.equal(await status(list('nope')), 404);
  assert.equal(await status(list('README.md')), 400);
  fs.symlinkSync('/etc', file('out'));
  fs.symlinkSync(file('src'), file('inlink'));
  try {
    const r = await list();
    assert.deepEqual(r.entries.find((e) => e.name === 'out'), { name: 'out', dir: true, link: true });
    assert.equal(await status(list('out')), 403);
    assert.deepEqual(names(await list('inlink')), ['lib/', 'app.js']);
  } finally { fs.unlinkSync(file('out')); fs.unlinkSync(file('inlink')); }
});

test('in a git repo, what git ignores is left out of the folder and of the search', async () => {
  execFileSync('git', ['init', '-q'], { cwd: t.folder });
  write('.gitignore', 'build/\nnode_modules\n*.txt\n');
  await new Promise((r) => setTimeout(r, 2100)); // the repo check is cached for 2 s
  try {
    const r = await list();
    assert.equal(r.git, true);
    assert.deepEqual(names(r), ['src/', 'README.md']);
    assert.deepEqual(names(await list('', '&hidden=1')), ['.config/', 'src/', '.env', '.gitignore', 'README.md']);
    assert.deepEqual((await find('util')).files, ['src/lib/Util.js', 'src/lib/util2.js']);
    assert.deepEqual((await find('lib 2')).files, ['src/lib/util2.js']);
    assert.deepEqual((await find('.js')).files, ['src/app.js', 'src/lib/Util.js', 'src/lib/util2.js']);
    assert.deepEqual((await find('json', '&hidden=1')).files, ['.config/x.json']);
    assert.deepEqual((await find('json')).files, []);
  } finally { fs.rmSync(file('.git'), { recursive: true, force: true }); fs.rmSync(file('.gitignore')); }
});

test('search outside git: a walk that skips node_modules and dot folders', async () => {
  await new Promise((r) => setTimeout(r, 2100)); // the repo check is cached for 2 s
  assert.deepEqual((await find('index')).files, []);
  assert.deepEqual((await find('.js')).files, ['build/out.js', 'src/app.js', 'src/lib/Util.js', 'src/lib/util2.js']);
  assert.deepEqual((await find('')).files, []);
});

test('with a Files pane open, a listed folder tells when names come and go; closed, it stops', async () => {
  const pane = await t.api('/api/pane/open', { space: A.id, target: 'files' });
  const ws = new WebSocket(t.url.replace('http', 'ws') + '/live', { headers: t.auth });
  const seen = [];
  ws.on('message', (m) => seen.push(JSON.parse(m)));
  const until = async (fn, ms = 3000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) { const hit = seen.find(fn); if (hit) return hit; }
    throw new Error('timed out');
  };
  try {
    await until((m) => m.type === 'state');
    await list('src/lib');
    write('src/lib/new.js');
    assert.deepEqual(await until((m) => m.type === 'files.changed'), { type: 'files.changed', space: A.id, dir: 'src/lib' });
    // An edit inside a file is no news to the tree.
    seen.length = 0;
    fs.writeFileSync(file('src/lib/new.js'), 'changed');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(seen.filter((m) => m.type === 'files.changed'), []);
    fs.unlinkSync(file('src/lib/new.js'));
    await until((m) => m.type === 'files.changed' && m.dir === 'src/lib');
    await t.api('/api/pane/close', { space: A.id, pane: pane.id });
    await new Promise((r) => setTimeout(r, 200));
    seen.length = 0;
    write('src/lib/again.js');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(seen.filter((m) => m.type === 'files.changed'), []);
  } finally { ws.close(); }
});
