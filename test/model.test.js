const test = require('node:test');
const assert = require('node:assert');
const { build, spaceOf } = require('../lib/model');
const { empty } = require('../lib/store');

const tab = (id, terminal, name = '') => ({ id, name, root: { id, type: 'row', children: [{ id: `p-${id}`, type: 'block', content: { terminal } }] } });
const term = (address, extra = {}) => ({
  address, name: null, title: '', state: 'live', status: null, status_ms: null, parent: null, labels: {}, cwd: '/w',
  foreground: { name: 'bash', argv: ['bash'], cwd: '/w' }, ...extra,
});
const inSpace = (space, tabId) => ({ 'herdr.space': space, 'herdr.tab': tabId });
const doc = {
  spaces: [
    { id: 'spA', name: '📦 Export', folder: '/w/a', tabs: [tab('tb1', 't1'), tab('tb2', 't2')] },
    { id: 'spB', name: '⌨️ Review', folder: '/w/b', tabs: [tab('tb3', 't3')] },
  ],
};
const terminals = [
  term('t3', { labels: inSpace('spB', 'tb3') }),
  term('t6', { parent: 't4' }),                       // grandchild of t1, listed before its parent
  term('t2', { labels: inSpace('spA', 'tb2') }),
  term('t1', { labels: inSpace('spA', 'tb1') }),
  term('t4', { parent: 't1' }),
  term('t5', { parent: 't2' }),
  term('t7'),                                         // no labels, no parent
  term('t8', { parent: 't7' }),
  term('t9', { labels: inSpace('spGone', 'tbX') }),   // its space left the doc
];

test('a child terminal with no labels lands in its parent\'s space', () => {
  assert.equal(spaceOf('t4', { doc, terminals }), 'spA');
  assert.equal(spaceOf('t6', { doc, terminals }), 'spA');
  const s = build({ doc, terminals, state: empty() });
  assert.ok(s.spaces[0].convs.some((c) => c.address === 't6'));
  assert.ok(!s.spaces[1].convs.some((c) => c.address === 't6'));
});

test('a terminal in no space lands in loose', () => {
  assert.equal(spaceOf('t7', { doc, terminals }), null);
  assert.equal(spaceOf('t9', { doc, terminals }), null);
  assert.equal(spaceOf('nope', { doc, terminals }), null);
  const s = build({ doc, terminals, state: empty() });
  assert.deepEqual(s.loose.map((c) => [c.address, c.depth, c.tab]), [['t7', 0, null], ['t8', 0, null], ['t9', 0, null]]);
});

test('convs is depth-first in tab order', () => {
  const s = build({ doc, terminals, state: empty() });
  assert.deepEqual(s.spaces[0].convs.map((c) => [c.address, c.depth, c.tab, c.parent]), [
    ['t1', 0, 'tb1', null], ['t4', 1, null, 't1'], ['t6', 2, null, 't4'],
    ['t2', 0, 'tb2', null], ['t5', 1, null, 't2'],
  ]);
  assert.deepEqual(s.spaces[1].convs.map((c) => c.address), ['t3']);
  assert.deepEqual(s.spaces[0].tabs, [{ id: 'tb1', name: '', terminal: 't1' }, { id: 'tb2', name: '', terminal: 't2' }]);
});

test('the title fallback order', () => {
  const claude = { status: { app: 'claude-code', state: 'working' }, foreground: { name: 'claude', argv: ['claude'], cwd: '/w' } };
  const title = (t, tabName = '') => {
    const d = { spaces: [{ id: 'spA', name: 'A', folder: '/w', tabs: [tab('tb1', 't1', tabName)] }] };
    return build({ doc: d, terminals: [term('t1', { labels: inSpace('spA', 'tb1'), ...t })], state: empty() }).spaces[0].convs[0].title;
  };
  const all = { ...claude, name: 'lead', title: 'Faster export', labels: { ...inSpace('spA', 'tb1'), 'aimeros.title': 'Labelled' } };
  assert.equal(title(all, 'Tab name'), 'Labelled');
  assert.equal(title({ ...all, labels: inSpace('spA', 'tb1') }, 'Tab name'), 'Tab name');
  assert.equal(title({ ...all, labels: inSpace('spA', 'tb1') }), 'lead');
  assert.equal(title({ ...claude, title: 'Faster export' }), 'Faster export');
  assert.equal(title({ ...claude, title: 'me@box: ~/repos/x' }), 'Claude Code', 'a user@host: title is the shell prompt, not a title');
  assert.equal(title({ status: { app: 'codex' }, foreground: { name: 'codex', argv: ['codex'] } }), 'Codex');
  assert.equal(title({ title: 'me@box: ~' }), 'bash');
  // Antigravity CLI: the window title carries the program's name, and a flag while it waits.
  const agy = { foreground: { name: 'agy', argv: ['agy'], cwd: '/w' } };
  assert.equal(title({ ...agy, title: '' }), 'Antigravity', 'before its first report hc knows only the program');
  assert.equal(title({ ...agy, status: { app: 'antigravity', state: 'idle' }, title: 'Antigravity CLI' }), 'Antigravity');
  assert.equal(title({ ...agy, status: { app: 'antigravity', state: 'working' }, title: 'Antigravity CLI · Faster export' }), 'Faster export');
  assert.equal(title({ ...agy, status: { app: 'antigravity', state: 'blocked' }, title: '⚑ 1 needs you · Antigravity CLI · Faster export' }), 'Faster export');
  assert.equal(title({ ...agy, status: { app: 'antigravity', state: 'done', title: 'Check the model' }, title: '⚑ 2 need you · Antigravity CLI · Old name' }), 'Check the model', 'the status carries the title on every state');
  assert.equal(title({ title: 'Antigravity CLI · notes.txt', foreground: { name: 'vim', argv: ['vim'] } }), 'Antigravity CLI · notes.txt', 'only an agy terminal is cleaned');
  assert.equal(title({ foreground: null }), 't1');
});

test('a conversation carries agent, status, says and cwd; a space carries aimeros\'s own state', () => {
  const ts = [term('t1', { labels: inSpace('spA', 'tb1'), status: { app: 'claude-code', state: 'blocked' }, status_ms: 7, foreground: { name: 'claude', argv: ['/usr/bin/claude'], cwd: '/w/a' } }), term('t2', { labels: inSpace('spA', 'tb2') })];
  const state = { theme: 'nord', spaces: { spA: { theme: 'dracula', panes: [{ id: 'p1' }], active: 'p1' } } };
  const s = build({ doc, terminals: ts, state, says: [{ to: 't1' }, { to: 't1' }, { to: 't1', seen: true }, { to: 't2' }] });
  assert.equal(s.theme, 'nord');
  assert.deepEqual(s.spaces[0].convs[0], {
    address: 't1', tab: 'tb1', parent: null, depth: 0, title: 'Claude Code', agent: 'claude-code',
    state: 'live', status: 'blocked', status_ms: 7, says: 2, cwd: '/w/a', fg: 'claude', worker: false, unseen: null,
  });
  assert.equal(s.spaces[0].convs[1].agent, null);
  const agy = (extra) => build({ doc, terminals: [term('t1', { labels: inSpace('spA', 'tb1'), ...extra })], state: empty() }).spaces[0].convs[0];
  assert.deepEqual([agy({ status: { app: 'antigravity', state: 'idle' } }).agent, agy({ foreground: { name: 'agy', argv: ['/opt/bin/agy', '--model', 'x'] } }).agent], ['antigravity', 'antigravity']);
  assert.equal(agy({ foreground: { name: 'node', argv: ['node', 'agy-tools.js'] } }).agent, null, 'a word that only starts with agy is not it');
  assert.deepEqual([s.spaces[0].theme, s.spaces[0].active, s.spaces[0].panes], ['dracula', 'p1', [{ id: 'p1' }]]);
  assert.deepEqual([s.spaces[1].theme, s.spaces[1].active, s.spaces[1].panes, s.spaces[1].tabs[0].terminal], [null, null, [], 't3']);
});

test('worker: a conversation whose parent is a live terminal, in a space or loose (lib/worker.js)', () => {
  const { workers } = require('../lib/worker');
  assert.deepEqual([...workers(terminals)].sort(), ['t4', 't5', 't6', 't8']);
  const s = build({ doc, terminals, state: empty() });
  const flags = Object.fromEntries([...s.spaces.flatMap((sp) => sp.convs), ...s.loose].map((c) => [c.address, c.worker]));
  assert.deepEqual(flags, { t1: false, t4: true, t6: true, t2: false, t5: true, t3: false, t7: false, t8: true, t9: false });
  // A parent that finished, or is not in the list, leaves an orphan: its own children are still workers.
  const ts = [term('t1', { state: 'finished' }), term('t4', { parent: 't1' }), term('t6', { parent: 't4' }), term('t5', { parent: 'gone' })];
  assert.deepEqual([...workers(ts)], ['t6']);
  assert.deepEqual([...workers(null)], []);
});

test('a tab shows its first terminal block; a tab of mods has none', () => {
  const mod = { id: 'm', type: 'block', content: { mod: 'markdown-viewer', props: {} } };
  const d = { spaces: [{ id: 'spA', name: 'A', folder: '', tabs: [
    { id: 'tb1', name: 'docs', root: { id: 'tb1', type: 'row', children: [mod] } },
    { id: 'tb2', name: '', root: { id: 'tb2', type: 'row', children: [mod, { id: 'c', type: 'col', children: [{ id: 'b', type: 'block', content: { terminal: 't1' } }, { id: 'b2', type: 'block', content: { terminal: 't2' } }] }] } },
  ] }] };
  const s = build({ doc: d, terminals: [term('t1', { labels: inSpace('spA', 'tb2') }), term('t2', { labels: inSpace('spA', 'tb2') })], state: empty() });
  assert.deepEqual(s.spaces[0].tabs.map((t) => t.terminal), [null, 't1']);
  assert.deepEqual(s.spaces[0].convs.map((c) => [c.address, c.tab]), [['t1', 'tb2'], ['t2', null]], 'the second block stays reachable, after the tabs');
  assert.deepEqual(s.loose, []);
});
