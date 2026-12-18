// Unseen marks (lib/unseen.js) on fake terminals, and the marks as the state carries them (lib/model.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const unseen = require('../lib/unseen');
const { build } = require('../lib/model');
const { empty } = require('../lib/store');

function rig({ data = null } = {}) {
  const terms = new Map();
  const watching = new Set();
  const saved = [];
  const u = unseen.create({ watched: (a) => watching.has(a), load: () => data, save: (d) => saved.push(structuredClone(d)) });
  return {
    u, watching, saved,
    // One terminal changes status, then the whole list is observed, as the server does it.
    // `extra` stays with the terminal: {parent} makes it a child, {state: 'finished'} ends it.
    status(address, st, extra) { terms.set(address, { ...terms.get(address), address, state: 'live', status: st ? { state: st } : null, ...extra }); return u.observe([...terms.values()]); },
    gone(address) { terms.delete(address); return u.observe([...terms.values()]); },
  };
}

test('a turn that ends with nobody watching is marked done; opening it clears the mark', () => {
  const r = rig();
  assert.equal(r.status('t1', 'working'), false, 'first sight marks nothing');
  assert.equal(r.status('t1', 'done'), true);
  assert.equal(r.u.of('t1'), 'done');
  assert.deepEqual(r.u.marks(), { t1: 'done' });
  assert.equal(r.u.seen('t1'), true);
  assert.equal(r.u.of('t1'), null);
  assert.equal(r.u.seen('t1'), false, 'nothing left to clear');
});

test('idle ends a turn like done; blocked and error mark in their own colour', () => {
  const r = rig();
  r.status('t1', 'working'); r.status('t1', 'idle');
  r.status('t2', 'working'); r.status('t2', 'blocked');
  r.status('t3', 'working'); r.status('t3', 'error');
  assert.deepEqual(r.u.marks(), { t1: 'done', t2: 'blocked', t3: 'error' });
});

test('the conversation being watched is never marked', () => {
  const r = rig();
  r.watching.add('t1');
  r.status('t1', 'working');
  assert.equal(r.status('t1', 'blocked'), false);
  r.status('t1', 'working');
  assert.equal(r.status('t1', 'done'), false);
  assert.equal(r.u.of('t1'), null);
  // The user leaves; the next turn ends unseen.
  r.watching.delete('t1');
  r.status('t1', 'working');
  assert.equal(r.status('t1', 'done'), true);
});

test('working again clears nothing; the end of that turn rewrites the mark', () => {
  const r = rig();
  r.status('t1', 'working'); r.status('t1', 'blocked');
  assert.equal(r.status('t1', 'working'), false);
  assert.equal(r.u.of('t1'), 'blocked', 'still unseen while it works');
  assert.equal(r.status('t1', 'done'), true);
  assert.equal(r.u.of('t1'), 'done');
  // Watched at the end of a later turn: the old mark is the user's to clear by opening, not the turn's.
  r.status('t2', 'working'); r.status('t2', 'done');
  r.status('t2', 'working');
  assert.equal(r.u.of('t2'), 'done');
});

test('first sight, a status that did not change, and rest to rest mark nothing', () => {
  const r = rig();
  assert.equal(r.status('t1', 'done'), false);
  assert.equal(r.status('t1', 'done'), false);
  assert.equal(r.status('t1', 'idle'), false, 'done → idle is no new turn');
  assert.equal(r.status('t2', null), false);
  assert.equal(r.status('t2', 'idle'), false, 'an agent that just started');
  assert.deepEqual(r.u.marks(), {});
});

test('a terminal that is gone or finished takes its mark with it', () => {
  const r = rig();
  r.status('t1', 'working'); r.status('t1', 'done');
  r.status('t2', 'working'); r.status('t2', 'done');
  assert.equal(r.gone('t1'), true);
  assert.deepEqual(r.u.marks(), { t2: 'done' });
  assert.equal(r.u.observe([{ address: 't2', state: 'finished', status: { state: 'done' } }]), true);
  assert.deepEqual(r.u.marks(), {});
});

test('a worker is never marked while its parent is live; an orphan is marked again', () => {
  const r = rig();
  r.status('t1', 'idle');
  r.status('t2', 'working', { parent: 't1' });
  assert.equal(r.status('t2', 'blocked'), false);
  assert.equal(r.status('t2', 'error'), false);
  r.status('t2', 'working');
  assert.equal(r.status('t2', 'done'), false);
  assert.deepEqual(r.u.marks(), {});
  // The parent ends: nobody else hears about t2 now.
  r.status('t2', 'working');
  r.status('t1', 'idle', { state: 'finished' });
  assert.equal(r.status('t2', 'done'), true, 'a turn that began under the parent and ended without it');
  assert.equal(r.u.of('t2'), 'done');
  r.gone('t1');
  r.status('t2', 'working');
  assert.equal(r.status('t2', 'blocked'), true);
  // A parent that was never in the list is no parent.
  r.status('t3', 'working', { parent: 'tX' });
  assert.equal(r.status('t3', 'error'), true);
  assert.deepEqual(r.u.marks(), { t2: 'blocked', t3: 'error' });
});

test('a mark kept for a worker from before the rule is dropped', () => {
  const r = rig({ data: { status: { t1: 'idle', t2: 'done' }, marks: { t1: 'done', t2: 'done' } } });
  const live = (address, extra) => ({ address, state: 'live', status: { state: address === 't1' ? 'idle' : 'done' }, ...extra });
  assert.equal(r.u.observe([live('t1'), live('t2', { parent: 't1' })]), true);
  assert.deepEqual(r.u.marks(), { t1: 'done' });
  assert.deepEqual(r.saved.at(-1).marks, { t1: 'done' });
});

test('marks and statuses are saved on change and survive a restart, a turn that ended meanwhile included', () => {
  const r = rig();
  r.status('t1', 'working'); r.status('t1', 'done');
  r.status('t2', 'working');
  const last = r.saved.at(-1);
  assert.deepEqual(last, { status: { t1: 'done', t2: 'working' }, marks: { t1: 'done' } });
  const n = r.saved.length;
  r.status('t1', 'done');
  assert.equal(r.saved.length, n, 'nothing changed, nothing written');

  const again = rig({ data: last });
  assert.equal(again.u.of('t1'), 'done');
  const live = (address) => ({ address, state: 'live', status: { state: 'done' } });
  assert.equal(again.u.observe([live('t1'), live('t2')]), true, 't2 finished while the server was down');
  assert.deepEqual(again.u.marks(), { t1: 'done', t2: 'done' });
  assert.equal(rig({ data: { marks: { t1: 'purple' } } }).u.of('t1'), null, 'a kind nobody knows is dropped');
});

test('open(): the marks live in one file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-unseen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'unseen.json');
  const a = unseen.open(file);
  a.observe([{ address: 't1', state: 'live', status: { state: 'working' } }]);
  a.observe([{ address: 't1', state: 'live', status: { state: 'error' } }]);
  assert.equal(unseen.open(file).of('t1'), 'error');
  fs.writeFileSync(file, '{ torn');
  assert.deepEqual(unseen.open(file).marks(), {}, 'a torn file reads as no marks');
});

test('the state carries the mark on every conversation but a worker', () => {
  const tab = (id, terminal) => ({ id, name: '', root: { id, type: 'row', children: [{ id: `p-${id}`, type: 'block', content: { terminal } }] } });
  const term = (address, extra = {}) => ({ address, name: null, title: '', state: 'live', status: null, parent: null, labels: {}, cwd: '/w', foreground: { name: 'bash', argv: ['bash'], cwd: '/w' }, ...extra });
  const doc = { spaces: [{ id: 'spA', name: 'Export', folder: '/w', tabs: [tab('tb1', 't1')] }] };
  const terminals = [term('t1', { labels: { 'herdr.space': 'spA' } }), term('t2', { parent: 't1' }), term('t3')];
  const s = build({ doc, terminals, state: empty(), unseen: { t1: 'done', t2: 'blocked', t3: 'error' } });
  const by = Object.fromEntries([...s.spaces[0].convs, ...s.loose].map((c) => [c.address, c.unseen]));
  assert.deepEqual(by, { t1: 'done', t2: null, t3: 'error' });
  // The parent finished: its child is a conversation of its own again, wherever the tree draws it.
  const orphaned = build({ doc, terminals: [term('t1', { labels: { 'herdr.space': 'spA' }, state: 'finished' }), terminals[1]], state: empty(), unseen: { t2: 'blocked' } });
  assert.deepEqual(orphaned.spaces[0].convs.map((c) => [c.address, c.depth, c.worker, c.unseen]), [['t1', 0, false, null], ['t2', 1, false, 'blocked']]);
  assert.equal(build({ doc, terminals, state: empty() }).spaces[0].convs[0].unseen, null);
});

test('the server: a turn that ends unwatched is in the state and in unseen.json; /api/reply answers for a terminal', async (t) => {
  const { boot } = require('./helpers/core');
  const app = await boot();
  t.after(app.stop);
  const a = app.spaces[0].tabs[0].terminal;
  await app.api('/api/test/status', { terminal: a, status: 'working' });
  await app.api('/api/test/status', { terminal: a, status: 'blocked' });
  assert.equal((await app.get('/api/state')).spaces[0].convs[0].unseen, 'blocked');
  await app.api('/api/test/status', { terminal: a, status: 'idle' });
  assert.equal((await app.get('/api/state')).spaces[0].convs[0].unseen, 'done');
  const kept = JSON.parse(fs.readFileSync(path.join(app.stateDir, 'unseen.json'), 'utf8'));
  assert.deepEqual([kept.marks[a], kept.status[a]], ['done', 'idle']);
  assert.deepEqual(await app.get(`/api/reply?t=${a}`), { text: '' }, 'a shell has no transcript');
  await assert.rejects(app.get('/api/reply?t=t999zz'), (e) => e.status === 404);
});
