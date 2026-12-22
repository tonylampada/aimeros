// Diagrams: the file's text and the merge (public/next/features/viewers/scene.js, an ES module the server serves
// as-is), and what the server does for them: a new one made on open, a save that is whole or not at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/core');
const { EMPTY_DRAWING, kindOf } = require('../lib/pane-files');

const load = () => import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../public/next/features/viewers/scene.js'), 'utf8')));
const shape = (id, version = 1, more = {}) => ({ id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10, version, isDeleted: false, ...more });
const ids = (els) => els.map((e) => e.id);

// ---------- the file ----------
test('parseScene: a scene, an empty file as an empty canvas, and anything else refused', async () => {
  const { parseScene } = await load();
  const d = parseScene('{"type":"excalidraw","source":"https://example.test","elements":[{"id":"a"},null,3],"appState":{"viewBackgroundColor":"#fff8e1","gridSize":20,"zoom":{"value":3}},"files":{"f1":{"id":"f1"}}}');
  assert.deepEqual(d.elements, [{ id: 'a' }]);
  assert.deepEqual(d.appState, { viewBackgroundColor: '#fff8e1', gridSize: 20 });
  assert.deepEqual(d.files, { f1: { id: 'f1' } });
  assert.equal(d.source, 'https://example.test');
  for (const blank of ['', '  \n', null]) assert.deepEqual(parseScene(blank), { elements: [], files: {}, appState: { viewBackgroundColor: '#ffffff', gridSize: null }, source: '' });
  assert.deepEqual(parseScene('{"elements":[]}').appState, { viewBackgroundColor: '#ffffff', gridSize: null });
  assert.throws(() => parseScene('{"type":"excalidraw"}'), /no list of elements/);
  assert.throws(() => parseScene('[1,2]'), /no list of elements/);
  assert.throws(() => parseScene('{oops'), /not valid JSON/);
});

test('sceneText: Excalidraw\'s own format, without deleted shapes, viewer state or images nothing shows', async () => {
  const { sceneText, parseScene, emptyScene } = await load();
  const els = [shape('a'), shape('gone', 4, { isDeleted: true }), shape('pic', 1, { type: 'image', fileId: 'f1' }), shape('lost', 1, { type: 'image', fileId: 'nope' })];
  const files = { f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' }, old: { id: 'old', dataURL: 'data:image/png;base64,BBBB' } };
  const text = sceneText(els, { viewBackgroundColor: '#000000', gridSize: 20, scrollX: 400, zoom: { value: 2 }, selectedElementIds: { a: true } }, files, 'https://example.test');
  const d = JSON.parse(text);
  assert.deepEqual(Object.keys(d), ['type', 'version', 'source', 'elements', 'appState', 'files']);
  assert.equal(d.type, 'excalidraw');
  assert.equal(d.version, 2);
  assert.equal(d.source, 'https://example.test');
  assert.deepEqual(ids(d.elements), ['a', 'pic', 'lost']);
  assert.deepEqual(d.appState, { gridSize: 20, viewBackgroundColor: '#000000' });
  assert.deepEqual(Object.keys(d.files), ['f1']);
  assert.ok(text.endsWith('}\n'));
  // The same scene is the same bytes, whoever writes it; and it reads back as it was written.
  assert.equal(sceneText(els.slice(), { viewBackgroundColor: '#000000', gridSize: 20, scrollX: -1 }, { ...files }, 'https://example.test'), text);
  assert.deepEqual(ids(parseScene(text).elements), ['a', 'pic', 'lost']);
  // A new diagram: the server writes the very text the canvas would.
  assert.equal(emptyScene(), EMPTY_DRAWING);
  assert.deepEqual(JSON.parse(EMPTY_DRAWING), { type: 'excalidraw', version: 2, source: 'aimeros', elements: [], appState: { gridSize: null, viewBackgroundColor: '#ffffff' }, files: {} });
});

test('sceneKey: shapes and the saved canvas settings count; scroll, zoom and selection do not', async () => {
  const { sceneKey } = await load();
  const els = [shape('a', 3), shape('b', 1)];
  const k = sceneKey(els, { viewBackgroundColor: '#ffffff', gridSize: null, scrollX: 0, zoom: { value: 1 } });
  assert.equal(sceneKey(els, { viewBackgroundColor: '#ffffff', scrollX: 900, zoom: { value: 4 }, selectedElementIds: { a: true } }), k);
  assert.equal(sceneKey(els, null), k);
  assert.notEqual(sceneKey([shape('a', 4), shape('b', 1)], null), k);
  assert.notEqual(sceneKey([shape('a', 3), shape('b', 1, { isDeleted: true })], null), k);
  assert.notEqual(sceneKey([shape('a', 3)], null), k);
  assert.notEqual(sceneKey(els, { viewBackgroundColor: '#000000' }), k);
  assert.notEqual(sceneKey(els, { gridSize: 20 }), k);
});

// ---------- the merge ----------
// The canvas and the disk start the same; then each side changes, and the disk is read again.
async function setup(start) {
  const { baseOf, mergeScene } = await load();
  const base = baseOf(start, start);
  const synced = new Map(start.map((e) => [e.id, e.version]));
  return { merge: (mine, theirs) => mergeScene(mine, theirs, baseOf(theirs, theirs), base, synced) };
}

test('mergeScene: with nothing changed here the canvas becomes the disk, whatever versions the disk carries', async () => {
  const a = shape('a', 7), b = shape('b', 5), c = shape('c', 2);
  const { merge } = await setup([a, b, c]);
  // An agent rewrote the file: a moved (and its version went back to 1), b gone, d new, c untouched.
  const a2 = shape('a', 1, { x: 300 }), d = shape('d', 1);
  const m = merge([a, b, c], [a2, c, d]);
  assert.deepEqual(m.elements, [a2, c, d]);
  assert.equal(m.elements[1], c, 'an unchanged shape stays the canvas\'s own object');
  assert.equal(m.dirty, false);
  assert.deepEqual([...m.synced], [['a', 1], ['c', 2], ['d', 1]]);
});

test('mergeScene: what a hand changed here stays, what the disk changed elsewhere comes in', async () => {
  const a = shape('a', 1), b = shape('b', 1), c = shape('c', 1), gone = shape('gone', 1);
  const { merge } = await setup([a, b, c, gone]);
  const aMine = shape('a', 2, { x: 50 });                // moved here
  const bMine = shape('b', 2, { isDeleted: true });      // deleted here
  const mineNew = shape('mine', 1);                      // drawn here
  const goneMine = shape('gone', 2, { x: 9 });           // changed here, and deleted there
  const cTheirs = shape('c', 1, { x: 70 });              // moved there, same version number
  const theirsNew = shape('theirs', 1);
  const aTheirs = shape('a', 9, { x: 999 });             // and they moved a too: ours is the live hand
  const m = merge([aMine, bMine, c, goneMine, mineNew], [aTheirs, b, cTheirs, theirsNew]);
  assert.deepEqual(m.elements, [aMine, bMine, cTheirs, theirsNew, goneMine, mineNew]);
  assert.equal(m.dirty, true);
  // Only what is now the disk's counts as synced: the rest is still to be saved.
  assert.deepEqual([...m.synced], [['c', 1], ['theirs', 1]]);
});

test('mergeScene: a shape they deleted goes, a tombstone of ours is no reason to write', async () => {
  const a = shape('a', 1), b = shape('b', 1);
  const { merge } = await setup([a, b]);
  const dead = shape('scratch', 2, { isDeleted: true }); // drawn and deleted here, never on disk
  const m = merge([a, b, dead], [a]);
  assert.deepEqual(ids(m.elements), ['a', 'scratch']);
  assert.equal(m.dirty, false);
});

test('mergeScene: shapes the file gave no id are replaced whole, never doubled', async () => {
  const { baseOf, mergeScene } = await load();
  // The file had one shape without an id; the canvas gave it "r1".
  const base = baseOf([{ type: 'rectangle' }], [shape('r1')]);
  assert.deepEqual([...base], [['r1', '']]);
  // Read again, the same shape gets another id.
  const again = [shape('r2')];
  const m = mergeScene([shape('r1')], again, baseOf([{ type: 'rectangle' }], again), base, new Map([['r1', 1]]));
  assert.deepEqual(ids(m.elements), ['r2']);
  assert.equal(m.dirty, false);
});

// ---------- the server ----------
let t, S;
const file = (name) => path.join(t.folder, name);
const refused = async (p, status) => assert.equal((await p.then(() => ({}), (e) => e)).status, status);
test.before(async () => {
  t = await boot({ spaces: [{ name: 'Draw', tabs: 1 }] });
  S = t.spaces[0].id;
});
test.after(async () => { await t.stop(); });

test('opening a .excalidraw that is not there makes an empty one; any other missing file is still refused', async () => {
  assert.equal(kindOf('x/New.EXCALIDRAW'), 'drawing');
  const r = await t.api('/api/pane/open', { space: S, target: file('new.excalidraw') });
  assert.equal(r.created, true);
  assert.equal(fs.readFileSync(file('new.excalidraw'), 'utf8'), EMPTY_DRAWING);
  const { panes } = await t.get('/api/pane/list?space=' + S);
  assert.deepEqual(panes.filter((p) => p.id === r.id).map((p) => [p.kind, p.title]), [['drawing', 'new.excalidraw']]);
  // Opened again it is the same pane, and the file is left alone.
  fs.writeFileSync(file('new.excalidraw'), '{"elements":[{"id":"kept"}]}');
  const again = await t.api('/api/pane/open', { space: S, target: file('new.excalidraw') });
  assert.deepEqual([again.id, again.existed, again.created], [r.id, true, undefined]);
  assert.equal(fs.readFileSync(file('new.excalidraw'), 'utf8'), '{"elements":[{"id":"kept"}]}');
  // An existing drawing that has no pane yet is opened, not made.
  fs.writeFileSync(file('old.excalidraw'), '{"elements":[]}');
  assert.equal((await t.api('/api/pane/open', { space: S, target: file('old.excalidraw') })).created, undefined);
  assert.equal(fs.readFileSync(file('old.excalidraw'), 'utf8'), '{"elements":[]}');
  await refused(t.api('/api/pane/open', { space: S, target: file('nowhere/x.excalidraw') }), 400);
  await refused(t.api('/api/pane/open', { space: S, target: file('missing.md') }), 400);
  assert.equal(fs.existsSync(file('missing.md')), false);
});

test('POST /api/pane/new makes a named diagram in the space folder, the next free name when taken', async () => {
  const a = await t.api('/api/pane/new', { space: S, kind: 'drawing', name: 'map' });
  assert.equal(a.path, file('map.excalidraw'));
  assert.equal(a.created, true);
  fs.writeFileSync(file('map.excalidraw'), '{"elements":[{"id":"mine"}]}');
  const b = await t.api('/api/pane/new', { space: S, name: 'map.excalidraw' });
  assert.equal(b.path, file('map-2.excalidraw'));
  assert.notEqual(b.id, a.id);
  assert.equal(fs.readFileSync(file('map.excalidraw'), 'utf8'), '{"elements":[{"id":"mine"}]}');
  assert.equal((await t.api('/api/pane/new', { space: S })).path, file('diagram.excalidraw'));
  for (const name of ['../out', 'a/b', '.hidden']) await refused(t.api('/api/pane/new', { space: S, name }), 400);
  await refused(t.api('/api/pane/new', { space: S, kind: 'md' }), 400);
});

test('a save is whole: written beside the file and renamed over it, mode and links kept, nothing left behind', async () => {
  fs.writeFileSync(file('real.excalidraw'), EMPTY_DRAWING, { mode: 0o640 });
  fs.chmodSync(file('real.excalidraw'), 0o640);
  fs.symlinkSync(file('real.excalidraw'), file('link.excalidraw'));
  const { id } = await t.api('/api/pane/open', { space: S, target: file('link.excalidraw') });
  const s = await t.get('/api/pane/source?pane=' + id);
  assert.deepEqual(await t.get('/api/pane/source?head=1&pane=' + id), { version: s.version });
  const inode = fs.statSync(file('real.excalidraw')).ino;
  const text = '{"type":"excalidraw","version":2,"elements":[{"id":"a"}]}\n';
  const { version } = await t.api('/api/pane/save', { pane: id, text, version: s.version });
  assert.equal(fs.readFileSync(file('real.excalidraw'), 'utf8'), text);
  assert.notEqual(fs.statSync(file('real.excalidraw')).ino, inode, 'a new file took its place');
  assert.equal(fs.statSync(file('real.excalidraw')).mode & 0o777, 0o640);
  assert.ok(fs.lstatSync(file('link.excalidraw')).isSymbolicLink(), 'the link still is one');
  assert.deepEqual(fs.readdirSync(t.folder).filter((n) => n.endsWith('.tmp')), []);
  assert.deepEqual(await t.get('/api/pane/source?head=1&pane=' + id), { version });
  // A stale version is refused and nothing is written.
  await refused(t.api('/api/pane/save', { pane: id, text: 'x', version: s.version }), 409);
  assert.equal(fs.readFileSync(file('real.excalidraw'), 'utf8'), text);
});

test('a diagram carries its images: it reads and saves past the text limit, up to 20 MiB', async () => {
  const big = JSON.stringify({ type: 'excalidraw', version: 2, elements: [], files: { f: { id: 'f', dataURL: 'data:image/png;base64,' + 'A'.repeat(6 * 1024 * 1024) } } });
  fs.writeFileSync(file('big.excalidraw'), big);
  fs.writeFileSync(file('big.json'), big);
  const { id } = await t.api('/api/pane/open', { space: S, target: file('big.excalidraw') });
  const s = await t.get('/api/pane/source?pane=' + id);
  assert.equal(s.text.length, big.length);
  await t.api('/api/pane/save', { pane: id, text: big + '\n', version: s.version });
  assert.equal(fs.statSync(file('big.excalidraw')).size, big.length + 1);
  await refused(t.api('/api/pane/save', { pane: id, text: 'A'.repeat(21 * 1024 * 1024), version: 'x', force: true }), 413);
  assert.equal(fs.statSync(file('big.excalidraw')).size, big.length + 1);
  // Other text keeps its limit.
  const other = (await t.api('/api/pane/open', { space: S, target: file('big.json') })).id;
  await refused(t.get('/api/pane/source?pane=' + other), 413);
});
