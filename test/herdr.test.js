const test = require('node:test');
const assert = require('node:assert');
const { core } = require('./helpers/core');

const NAME = 'herdr-app';
const seed = () => ({
  spaces: [{
    id: 'spA', name: '📦 Export', folder: '/w', color: 'teal',
    tabs: [{ id: 'tb1', name: '', root: { id: 'tb1', type: 'row', children: [
      { id: 'p1', type: 'block', content: { terminal: 't1' }, size: { weight: 0.57 } },
      { id: 'p2', type: 'block', content: { mod: 'markdown-viewer', props: { file: '/w/plan.md', on: 'box' } } },
    ] } }],
  }],
  sidebar: { width: 240 },
});

let c, herdr;
const read = () => c.hc.call('doc.get', { name: NAME });
const write = async (value) => c.hc.call('doc.set', { name: NAME, value, version: (await read()).version });

test.before(async () => {
  c = await core();
  herdr = require('../lib/herdr').create({ hc: c.hc });
  await herdr.ready;
});
test.after(async () => {
  herdr.close();
  await c.stop();
});

test('a core with no doc yet reads as no spaces, and the first write makes the doc', async () => {
  assert.equal((await read()).value, null, 'a fresh core has no herdr-app doc');
  assert.deepEqual(herdr.doc, { spaces: [] });
  const out = await herdr.mutate((d) => { d.spaces.push({ id: 'sp1', name: 'First', folder: '/w', tabs: [] }); return 'made'; });
  assert.equal(out, 'made');
  assert.deepEqual((await read()).value, { spaces: [{ id: 'sp1', name: 'First', folder: '/w', tabs: [] }] });
  assert.deepEqual(herdr.doc.spaces.map((s) => s.name), ['First']);
});

test('a doc with no spaces array throws 409', async () => {
  await write({ tabs: [] });
  await assert.rejects(herdr.mutate(() => {}), (e) => e.status === 409);
  assert.deepEqual((await read()).value, { tabs: [] }, 'and leaves it alone');
});

test('mutate writes, bumps the version, and resolves to what the edit returned', async () => {
  await write(seed());
  const before = (await read()).version;
  let changes = 0;
  herdr.on('change', () => changes++);
  const out = await herdr.mutate((d) => { d.spaces[0].name = '📦 Renamed'; return 'done'; });
  assert.equal(out, 'done');
  const after = await read();
  assert.equal(after.version, before + 1);
  assert.equal(after.value.spaces[0].name, '📦 Renamed');
  assert.equal(herdr.version, after.version);
  assert.equal(herdr.doc.spaces[0].name, '📦 Renamed');
  assert.ok(changes >= 1);
});

test('a field it does not know comes back untouched', async () => {
  await write(seed());
  await herdr.mutate((d) => { d.spaces[0].tabs[0].name = 'lead'; });
  const want = seed();
  want.spaces[0].tabs[0].name = 'lead';
  assert.deepEqual((await read()).value, want);
});

test('a write that lands between its read and its set makes it retry, and both edits survive', async () => {
  await write(seed());
  let runs = 0;
  await herdr.mutate(async (d) => {
    if (++runs === 1) {
      const theirs = seed();
      theirs.spaces.push({ id: 'spB', name: 'Theirs', folder: '/b', tabs: [] });
      await write(theirs);
    }
    d.spaces[0].name = 'Ours';
  });
  assert.equal(runs, 2);
  const { value } = await read();
  assert.deepEqual(value.spaces.map((s) => s.name), ['Ours', 'Theirs']);
});

test('a write from outside reaches herdr.doc through the subscription', async () => {
  const changed = new Promise((r) => herdr.once('change', r));
  const theirs = seed();
  theirs.spaces[0].name = 'From the Herdr app';
  await write(theirs);
  await changed;
  assert.equal(herdr.doc.spaces[0].name, 'From the Herdr app');
});

test('newTab is a tab the Herdr app accepts', () => {
  const t = herdr.newTab('t9');
  assert.match(t.id, /^am-[0-9a-f-]{36}$/);
  assert.deepEqual({ ...t, root: { ...t.root, children: t.root.children.map((b) => ({ ...b, id: 'p' })) } },
    { id: t.id, name: '', root: { id: t.id, type: 'row', children: [{ id: 'p', type: 'block', content: { terminal: 't9' } }] } });
  assert.match(t.root.children[0].id, /^p[0-9a-f]{32}$/);
});
