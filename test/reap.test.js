const test = require('node:test');
const assert = require('node:assert');
const { deadTabs } = require('../lib/reap');

const block = (content) => ({ id: `p${Math.random()}`, type: 'block', content });
const tab = (id, ...contents) => ({ id, name: '', root: { id, type: 'row', children: contents.map(block) } });
const doc = (...spaces) => ({ spaces: spaces.map(([id, ...tabs]) => ({ id, name: id, tabs })) });
const live = (address, labels = {}) => ({ address, state: 'live', labels });
const done = (address, labels = {}) => ({ address, state: 'finished', labels });
const other = live('t99'); // the list is never empty in these cases unless the test says so

test('a tab whose only terminal finished is dead; a live one is not', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' }), tab('b', { terminal: 't2' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [done('t1'), live('t2')] }), [{ space: 'sp1', tab: 'a' }]);
  assert.deepEqual(deadTabs({ doc: d, list: [live('t1'), live('t2')] }), []);
});

test('the last tab of a space is dead too: closing it closes the space', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' })], ['sp2', tab('b', { terminal: 't2' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [done('t1'), live('t2')] }), [{ space: 'sp1', tab: 'a' }]);
});

test('a tab is dead only when every one of its terminals ended', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' }, { terminal: 't2' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [done('t1'), live('t2')] }), []);
  assert.deepEqual(deadTabs({ doc: d, list: [done('t1'), done('t2')] }), [{ space: 'sp1', tab: 'a' }]);
});

test('a tab with no terminal (only a mod) is never dead, nor one whose mod sits beside a live terminal', () => {
  const d = doc(['sp1', tab('m', { mod: 'markdown-viewer', props: { file: '/x.md' } }), tab('e'), tab('x', { terminal: 't1' }, { mod: 'markdown-viewer' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [live('t1')] }), []);
  assert.deepEqual(deadTabs({ doc: d, list: [done('t1')] }), [{ space: 'sp1', tab: 'x' }], 'a mod beside a finished terminal does not keep it');
});

test('a failed or empty list closes nothing', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' })]);
  const seen = new Set(['t1']);
  for (const list of [null, undefined, [], { error: 'x' }]) assert.deepEqual(deadTabs({ doc: d, list, seen }), []);
  assert.deepEqual(deadTabs({ doc: null, list: [done('t1')] }), []);
});

test('a terminal gone from the list counts as ended once it was seen', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [other], seen: new Set(['t1']) }), [{ space: 'sp1', tab: 'a' }]);
});

test('a terminal never seen gets a grace before it counts as gone (a brand-new tab)', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' })]);
  const missing = new Map();
  assert.deepEqual(deadTabs({ doc: d, list: [other], missing, now: 1000, grace: 5000 }), []);
  assert.deepEqual(deadTabs({ doc: d, list: [other], missing, now: 5999, grace: 5000 }), []);
  assert.deepEqual(deadTabs({ doc: d, list: [other], missing, now: 6000, grace: 5000 }), [{ space: 'sp1', tab: 'a' }]);
});

test('a terminal that shows up within the grace is live, and its grace starts over if it goes missing again', () => {
  const d = doc(['sp1', tab('a', { terminal: 't1' })]);
  const missing = new Map();
  deadTabs({ doc: d, list: [other], missing, now: 0, grace: 5000 });
  assert.deepEqual(deadTabs({ doc: d, list: [live('t1')], missing, now: 3000, grace: 5000 }), []);
  assert.equal(missing.has('t1'), false);
  assert.deepEqual(deadTabs({ doc: d, list: [other], missing, now: 7000, grace: 5000 }), []);
});

test('schedule runs are left to the runner: their tabs and finished run terminals', () => {
  const d = doc(['sp1', tab('run', { terminal: 't1' }), tab('labelled', { terminal: 't2' }), tab('a', { terminal: 't3' })]);
  const list = [done('t1'), done('t2', { 'aimeros.run': 'r1' }), live('t3')];
  assert.deepEqual(deadTabs({ doc: d, list, runTabs: new Set(['run']) }), []);
  assert.deepEqual(deadTabs({ doc: d, list: [other], seen: new Set(['t1', 't2', 't3']), runTabs: new Set(['run', 'labelled']) }), [{ space: 'sp1', tab: 'a' }]);
});

test('a terminal on another machine is never taken as gone', () => {
  const d = doc(['sp1', tab('a', { terminal: 'box/t1' })]);
  assert.deepEqual(deadTabs({ doc: d, list: [other], seen: new Set(['box/t1']), now: 1e12, grace: 0 }), []);
});
