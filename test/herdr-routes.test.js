const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { boot } = require('./helpers/core');

const NAME = 'herdr-app';
let t, A, B; // A: two tabs, B: one tab
test.before(async () => {
  // A stand-in `agy` on the scratch core's PATH, so a new Antigravity tab starts no real agent.
  const bin = fs.mkdtempSync(path.join(require('os').tmpdir(), 'am-bin-'));
  fs.writeFileSync(path.join(bin, 'agy'), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
  [A, B] = t.spaces;
});
test.after(async () => { await t.stop(); });

const read = () => t.hc.call('doc.get', { name: NAME });
const doc = async () => (await read()).value;
const docSpace = async (id) => (await doc()).spaces.find((s) => s.id === id);
const space = async (id) => (await t.get('/api/state')).spaces.find((s) => s.id === id);
const term = (terminal) => t.hc.call('terminal.get', { terminal });
const where = async (terminal) => (await term(terminal)).labels.where;
const status = (n) => (e) => e.status === n;

test('space/rename writes the name, emoji and all, and the where labels follow', async () => {
  const name = '🧪 Révision 日本 👩‍🚀';
  assert.deepEqual(await t.api('/api/space/rename', { space: B.id, name: `  ${name}\n` }), { ok: true });
  assert.equal((await docSpace(B.id)).name, name);
  assert.equal((await space(B.id)).name, name);
  assert.equal(await where(B.tabs[0].terminal), `${name} / 1`);
  assert.equal(await where(A.tabs[0].terminal), '📦 Export / 1', 'another space is left alone');

  await assert.rejects(t.api('/api/space/rename', { space: B.id, name: '   ' }), status(400));
  await assert.rejects(t.api('/api/space/rename', { space: B.id, name: 'x'.repeat(81) }), status(400));
  await assert.rejects(t.api('/api/space/rename', { space: 'nowhere', name: 'x' }), status(404));
  assert.equal((await docSpace(B.id)).name, name);
  await t.api('/api/space/rename', { space: B.id, name: '😀'.repeat(80) });
  assert.equal((await space(B.id)).name, '😀'.repeat(80), '80 characters, not 80 bytes');
  await t.api('/api/space/rename', { space: B.id, name: '⌨️ Review' });
});

test('space/order takes exactly the current ids', async () => {
  const ids = (await doc()).spaces.map((s) => s.id);
  const flipped = [...ids].reverse();
  assert.deepEqual(await t.api('/api/space/order', { ids: flipped }), { ok: true });
  assert.deepEqual((await doc()).spaces.map((s) => s.id), flipped);
  assert.deepEqual((await t.get('/api/state')).spaces.map((s) => s.id), flipped);

  for (const bad of [[ids[0]], [...ids, 'spnope'], [ids[0], ids[0]], [ids[0], 'spnope']]) {
    await assert.rejects(t.api('/api/space/order', { ids: bad }), status(409), JSON.stringify(bad));
  }
  await assert.rejects(t.api('/api/space/order', {}), status(400));
  assert.deepEqual((await doc()).spaces.map((s) => s.id), flipped, 'a refused order changes nothing');
  await t.api('/api/space/order', { ids });
});

test('tab/new starts a kept terminal in the space\'s folder and appends its tab', async () => {
  const r = await t.api('/api/tab/new', { space: A.id, run: 'shell' });
  assert.match(r.tab, /^am-[0-9a-f-]{36}$/);
  const tabs = (await docSpace(A.id)).tabs;
  assert.equal(tabs.length, 3);
  const tab = tabs[2];
  assert.deepEqual([tab.id, tab.name, tab.root.id, tab.root.type], [r.tab, '', r.tab, 'row']);
  assert.equal(tab.root.children.length, 1);
  assert.match(tab.root.children[0].id, /^p[0-9a-f]{32}$/);
  assert.deepEqual([tab.root.children[0].type, tab.root.children[0].content], ['block', { terminal: r.terminal }]);

  const got = await term(r.terminal);
  assert.equal(got.state, 'live');
  assert.equal(got.keep, true);
  assert.equal(got.parent, null);
  assert.equal(got.cwd, t.folder);
  assert.deepEqual(got.labels, { 'herdr.space': A.id, 'herdr.tab': r.tab, where: '📦 Export / 3' });

  const s = await space(A.id);
  assert.deepEqual(s.tabs[2], { id: r.tab, name: '', terminal: r.terminal });
  const conv = s.convs.find((c) => c.address === r.terminal);
  assert.deepEqual([conv.tab, conv.depth, conv.state], [r.tab, 0, 'live']);

  await assert.rejects(t.api('/api/tab/new', { space: A.id, run: 'vim' }), status(400));
  await assert.rejects(t.api('/api/tab/new', { space: 'nowhere', run: 'shell' }), status(404));
  assert.equal((await docSpace(A.id)).tabs.length, 3);
});

test('tab/new with run agy starts Antigravity CLI, which the state names as an agent', async () => {
  const before = (await docSpace(B.id)).tabs.length;
  const r = await t.api('/api/tab/new', { space: B.id, run: 'agy' });
  let conv;
  for (let i = 0; i < 100 && !(conv && conv.agent); i++) {
    await new Promise((ok) => setTimeout(ok, 100));
    conv = (await space(B.id)).convs.find((c) => c.address === r.terminal);
  }
  assert.deepEqual([conv.agent, conv.title], ['antigravity', 'Antigravity']);
  await t.api('/api/tab/close', { space: B.id, tab: r.tab });
  assert.equal((await docSpace(B.id)).tabs.length, before);
});

test('a rename and a reorder keep a tab\'s mod block, its size and every other field', async () => {
  const before = await read();
  const seeded = structuredClone(before.value);
  const sp = seeded.spaces.find((s) => s.id === A.id);
  sp.color = 'teal';
  seeded.sidebar = { width: 240 };
  const tab = sp.tabs[0];
  tab.pinned = true;
  tab.root.children[0].size = { weight: 0.57 };
  tab.root.children.push({ id: 'pmod', type: 'block', content: { mod: 'markdown-viewer', props: { file: '/w/plan.md', on: 'box' } } });
  await t.hc.call('doc.set', { name: NAME, value: seeded, version: before.version });
  // A title label from an earlier conv/rename would hide the tab's name: the rename takes it away.
  await t.hc.call('terminal.label', { terminal: A.tabs[0].terminal, labels: { 'aimeros.title': 'stale' } });

  assert.deepEqual(await t.api('/api/tab/rename', { space: A.id, tab: tab.id, name: ' 🚀 lead ' }), { ok: true });
  const ids = sp.tabs.map((x) => x.id);
  const order = [ids[2], ids[0], ids[1]];
  assert.deepEqual(await t.api('/api/tab/order', { space: A.id, ids: order }), { ok: true });

  const want = structuredClone(seeded);
  const wsp = want.spaces.find((s) => s.id === A.id);
  wsp.tabs[0].name = '🚀 lead';
  wsp.tabs = order.map((id) => wsp.tabs.find((x) => x.id === id));
  assert.deepEqual(await doc(), want);

  const s = await space(A.id);
  assert.deepEqual(s.tabs.map((x) => [x.id, x.name]), [[ids[2], ''], [ids[0], '🚀 lead'], [ids[1], '']]);
  assert.equal(s.convs.find((c) => c.address === A.tabs[0].terminal).title, '🚀 lead');
  assert.equal((await term(A.tabs[0].terminal)).labels['aimeros.title'], undefined);
  assert.deepEqual(await Promise.all(s.tabs.map((x) => where(x.terminal))), ['📦 Export / 1', '📦 Export / 2', '📦 Export / 3']);

  await assert.rejects(t.api('/api/tab/rename', { space: A.id, tab: 'tbnope', name: 'x' }), status(404));
  await assert.rejects(t.api('/api/tab/rename', { space: A.id, tab: tab.id, name: 'x'.repeat(81) }), status(400));
});

test('tab/order with a missing id is 409 and changes nothing', async () => {
  const ids = (await docSpace(A.id)).tabs.map((x) => x.id);
  for (const bad of [ids.slice(1), [...ids, 'tbnope'], [ids[0], ids[0], ids[1]]]) {
    await assert.rejects(t.api('/api/tab/order', { space: A.id, ids: bad }), status(409), JSON.stringify(bad));
  }
  assert.deepEqual((await docSpace(A.id)).tabs.map((x) => x.id), ids);
});

test('tab/close finishes the terminal, removes the tab and renumbers the rest', async () => {
  const before = (await space(A.id)).tabs;
  const [gone, ...rest] = before;
  assert.deepEqual(await t.api('/api/tab/close', { space: A.id, tab: gone.id }), { ok: true, space_closed: false });
  assert.equal((await term(gone.terminal)).state, 'finished');
  assert.deepEqual((await docSpace(A.id)).tabs.map((x) => x.id), rest.map((x) => x.id));
  const s = await space(A.id);
  assert.deepEqual(s.tabs, rest);
  assert.equal(s.convs.some((c) => c.address === gone.terminal), false);
  assert.deepEqual(await Promise.all(rest.map((x) => where(x.terminal))), ['📦 Export / 1', '📦 Export / 2']);
  for (const x of rest) assert.equal((await term(x.terminal)).state, 'live');

  // A tab whose terminal already finished closes all the same.
  await t.hc.call('terminal.kill', { terminal: rest[0].terminal });
  await t.api('/api/tab/close', { space: A.id, tab: rest[0].id });
  assert.deepEqual((await docSpace(A.id)).tabs.map((x) => x.id), [rest[1].id]);
  await assert.rejects(t.api('/api/tab/close', { space: A.id, tab: 'tbnope' }), status(404));
});

test('conv/rename: a child gets the label, a tab\'s own terminal gets the tab\'s name', async () => {
  const root = B.tabs[0].terminal;
  const child = (await t.hc.call('terminal.run', { argv: ['bash'], cwd: t.folder, parent: root })).address;
  const conv = async (a) => (await space(B.id)).convs.find((c) => c.address === a);

  assert.deepEqual(await t.api('/api/conv/rename', { terminal: child, title: ' 🔍 fetch ' }), { ok: true });
  assert.equal((await term(child)).labels['aimeros.title'], '🔍 fetch');
  const c = await conv(child);
  assert.deepEqual([c.title, c.parent, c.depth, c.tab], ['🔍 fetch', root, 1, null]);
  assert.equal((await docSpace(B.id)).tabs[0].name, '', 'the tab is not renamed for its child');

  await t.api('/api/conv/rename', { terminal: child, title: '' });
  assert.equal((await term(child)).labels['aimeros.title'], undefined);
  assert.notEqual((await conv(child)).title, '🔍 fetch');

  await t.api('/api/conv/rename', { terminal: root, title: 'lead' });
  assert.equal((await docSpace(B.id)).tabs[0].name, 'lead');
  assert.equal((await term(root)).labels['aimeros.title'], undefined);
  assert.equal((await conv(root)).title, 'lead');

  await assert.rejects(t.api('/api/conv/rename', { terminal: 't999zz', title: 'x' }), status(404));
  await assert.rejects(t.api('/api/conv/rename', { title: 'x' }), status(400));
  await t.hc.call('terminal.kill', { terminal: child });
});

test('space/new makes a space with one shell tab in an existing folder', async () => {
  const folder = path.join(t.folder, 'fresh');
  fs.mkdirSync(folder);
  const r = await t.api('/api/space/new', { name: ' 🌙 Soak ', folder: `${folder}/` });
  assert.match(r.id, /^sp[0-9a-f]{32}$/);
  const spaces = (await doc()).spaces;
  const sp = spaces[spaces.length - 1];
  assert.deepEqual([sp.id, sp.name, sp.folder, sp.tabs.length], [r.id, '🌙 Soak', folder, 1]);
  assert.deepEqual([sp.tabs[0].id, sp.tabs[0].root.children[0].content], [r.tab, { terminal: r.terminal }]);
  const got = await term(r.terminal);
  assert.deepEqual([got.state, got.keep, got.cwd], ['live', true, folder]);
  assert.deepEqual(got.labels, { 'herdr.space': r.id, 'herdr.tab': r.tab, where: '🌙 Soak / 1' });
  const s = await space(r.id);
  assert.deepEqual([s.name, s.folder, s.tabs], ['🌙 Soak', folder, [{ id: r.tab, name: '', terminal: r.terminal }]]);
  assert.deepEqual(s.convs.map((c) => c.address), [r.terminal]);

  const file = path.join(t.folder, 'a-file');
  fs.writeFileSync(file, '');
  // What is refused is said in a sentence, with the folder as it was typed.
  const said = (body) => t.api('/api/space/new', body).then(() => assert.fail('it was made'), (e) => [e.status, e.message]);
  const nope = path.join(t.folder, 'nope');
  assert.deepEqual(await said({ name: 'x', folder: nope }), [400, `There is no folder ${nope} on this computer.`]);
  assert.deepEqual(await said({ name: 'x', folder: '~/no-such-folder-here' }), [400, 'There is no folder ~/no-such-folder-here on this computer.']);
  assert.deepEqual(await said({ name: 'x', folder: file }), [400, `${file} is a file, not a folder.`]);
  assert.deepEqual(await said({ name: 'x', folder: 'relative/dir' }), [400, 'Write the folder from its start, like /home/you/project or ~/project.']);
  assert.deepEqual(await said({ name: 'x', folder: '' }), [400, 'A space needs a folder.']);
  assert.deepEqual(await said({ name: 'x' }), [400, 'A space needs a folder.']);
  assert.deepEqual(await said({ name: '  ', folder }), [400, 'Give the space a name.']);
  assert.deepEqual(await said({ name: 'x', folder, run: 'vim' }), [400, 'run is shell, claude, codex or agy']);
  assert.equal((await doc()).spaces.length, spaces.length, 'a refused space starts nothing');
  const live = (await t.hc.call('terminal.list', {})).terminals.filter((x) => x.labels['herdr.space'] === r.id);
  assert.equal(live.length, 1);
});

test('closing a space\'s last tab closes the space, in herdr and in aimeros', async () => {
  const folder = path.join(t.folder, 'brief');
  fs.mkdirSync(folder);
  const r = await t.api('/api/space/new', { name: 'Brief', folder });
  await t.api('/api/space/theme', { space: r.id, theme: 'nord' });
  assert.deepEqual(await t.api('/api/tab/close', { space: r.id, tab: r.tab }), { ok: true, space_closed: true });
  assert.equal((await doc()).spaces.some((s) => s.id === r.id), false);
  assert.equal((await t.get('/api/state')).spaces.some((s) => s.id === r.id), false);
  assert.notEqual((await term(r.terminal)).state, 'live');
  assert.ok((await docSpace(A.id)) && (await docSpace(B.id)), 'the other spaces stay');
});

test('a tab whose terminal exits on its own closes, and the space with its last tab', async () => {
  const folder = path.join(t.folder, 'exits');
  fs.mkdirSync(folder);
  const r = await t.api('/api/space/new', { name: 'Exits', folder });
  const two = await t.api('/api/tab/new', { space: r.id });
  await t.hc.call('terminal.kill', { terminal: two.terminal }); // as an `exit` typed in it would
  for (let i = 0; (await docSpace(r.id)).tabs.length > 1; i++) {
    assert.ok(i < 250, 'the exited tab closes: ' + (await term(two.terminal)).state + ' ' + JSON.stringify((await docSpace(r.id)).tabs.length));
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.deepEqual((await docSpace(r.id)).tabs.map((x) => x.id), [r.tab]);
  await t.hc.call('terminal.kill', { terminal: r.terminal });
  for (let i = 0; (await doc()).spaces.some((s) => s.id === r.id); i++) {
    assert.ok(i < 250, 'the space closes with its last tab');
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.equal((await t.get('/api/state')).spaces.some((s) => s.id === r.id), false);
});

test('a tab whose terminal was removed closes too; a tab with no terminal (a viewer) stays', async () => {
  const folder = path.join(t.folder, 'removed');
  fs.mkdirSync(folder);
  const r = await t.api('/api/space/new', { name: 'Removed', folder });
  const two = await t.api('/api/tab/new', { space: r.id });
  const viewer = { id: 'tbviewer', name: 'notes', root: { id: 'tbviewer', type: 'row', children: [{ id: 'pv', type: 'block', content: { mod: 'markdown-viewer', props: { file: '/x.md' } } }] } };
  for (;;) {
    const { value, version } = await read();
    value.spaces.find((s) => s.id === r.id).tabs.push(viewer);
    try { await t.hc.call('doc.set', { name: NAME, value, version }); break; } catch (e) { if (!(e.data && e.data.kind === 'conflict')) throw e; }
  }
  await t.hc.call('terminal.kill', { terminal: two.terminal });
  await t.hc.call('terminal.rm', { terminal: two.terminal });
  for (let i = 0; (await docSpace(r.id)).tabs.some((x) => x.id === two.tab); i++) {
    assert.ok(i < 250, 'the removed terminal\'s tab closes');
    await new Promise((ok) => setTimeout(ok, 100));
  }
  await t.api('/api/tab/close', { space: r.id, tab: r.tab });
  await new Promise((ok) => setTimeout(ok, 1000));
  assert.deepEqual((await docSpace(r.id)).tabs.map((x) => x.id), ['tbviewer'], 'the viewer tab and its space stay');
});

test('a write is followed by an act and a state push on /live', async () => {
  const ws = new WebSocket(`${t.url.replace('http', 'ws')}/live`, { headers: t.auth });
  const seen = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'act' || m.type === 'state') seen.push(m); });
  await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
  try {
    await t.api('/api/space/rename', { space: B.id, name: '⌨️ Pushed', terminal: B.tabs[0].terminal });
    const pushed = () => seen.some((m) => m.type === 'state' && m.state.spaces.some((s) => s.id === B.id && s.name === '⌨️ Pushed'));
    for (let i = 0; i < 100 && !pushed(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(pushed(), 'the state push carries the new name');
    assert.deepEqual(seen.find((m) => m.type === 'act').act, { kind: 'space.rename', space: B.id, by: B.tabs[0].terminal, name: '⌨️ Pushed' });
  } finally { ws.close(); }
});

test('the first space on a core with no herdr-app doc yet', async () => {
  const f = await boot({ spaces: [], fresh: true });
  try {
    assert.equal((await f.hc.call('doc.get', { name: NAME })).value, null, 'nothing has written the doc');
    assert.deepEqual((await f.get('/api/state')).spaces, []);
    const made = await f.api('/api/space/new', { name: 'First', folder: f.folder });
    const { value } = await f.hc.call('doc.get', { name: NAME });
    assert.deepEqual(value.spaces.map((s) => [s.id, s.name, s.folder, s.tabs.length]), [[made.id, 'First', f.folder, 1]]);
    const seen = (await f.get('/api/state')).spaces;
    assert.deepEqual(seen.map((s) => s.name), ['First']);
    assert.equal(seen[0].convs[0].address, made.terminal);
  } finally { await f.stop(); }
});

test('agents: only the ones installed are offered, and a new space starts with the one asked for', async () => {
  // `agy` is the stand-in the scratch core finds on its PATH (above); `codex` here is a file that does not run.
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'am-agents-'));
  for (const name of ['claude', 'agy']) fs.writeFileSync(path.join(dir, name), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'codex'), 'not a program\n', { mode: 0o644 });
  const f = await boot({ spaces: [], env: { AIMEROS_AGENTS_PATH: `/nowhere${path.delimiter}${dir}` } });
  try {
    assert.deepEqual(await f.get('/api/agents'), { agents: [{ run: 'claude', name: 'Claude Code' }, { run: 'agy', name: 'Antigravity' }] });
    const made = await f.api('/api/space/new', { name: 'Starts with agy', folder: f.folder, run: 'agy' });
    let conv;
    for (let i = 0; i < 100 && !(conv && conv.agent); i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      conv = (await f.get('/api/state')).spaces.find((s) => s.id === made.id).convs.find((c) => c.address === made.terminal);
    }
    assert.deepEqual([conv.agent, conv.title], ['antigravity', 'Antigravity']);
    assert.deepEqual((await f.hc.call('terminal.get', { terminal: made.terminal })).argv, ['agy']);
  } finally { await f.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
