// Fork conversation in a real browser: the item in a conversation's ⋯ menu opens a new tab on a copy of the
// conversation and selects it; it is disabled, with why, when there is no session to copy, and not there for
// Antigravity or a shell. On the phone the same item is in the menu and on a held tab.
// `claude`, `codex` and `agy` are stand-ins on the scratch core's PATH that only sleep, and the transcripts are
// the test's own (<state>/test-transcripts.json): no real agent starts and nobody's sessions are read.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open, PHONE } = require('./harness');

const SESSION = '0b9d6c1e-3f5a-4a7b-9c2d-1e4f6a8b0c2d';
const ROLLOUT = '7a1c3e5f-2b4d-4f6a-8c0e-9d1b3f5a7c9e';
let t, page, bin, S, lead, fresh, codex, agy, shell;
const line = (o) => JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\n';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await sleep(50);
  }
}
const space = async () => (await t.hc.call('doc.get', { name: 'herdr-app' })).value.spaces.find((s) => s.id === S.id);
const argvOf = async (terminal) => (await t.hc.call('terminal.get', { terminal })).argv;
const sel = (p = page) => p.evaluate(() => ({ ...window.AM.sel }));
const go = (conv, mode, p = page) => p.evaluate(([c, m]) => window.AM.select({ conv: c, mode: m }), [conv, mode]);
const items = (p = page) => p.locator('#menu button').evaluateAll((els) => els.map((e) => e.firstChild && e.textContent.trim()));
const FORK = '#menu button[data-act="fork"]';
// Opens the ⋯ menu of a conversation and waits for the server's word on the fork item.
async function menuOf(conv, mode = 'chat', p = page) {
  await go(conv, mode, p);
  await p.waitForFunction(([c, m]) => window.AM.sel.conv === c && window.AM.sel.mode === m, [conv, mode]);
  if (await p.locator('#menu').isVisible()) await p.click('#more');
  const asked = p.waitForResponse((r) => r.url().includes('/api/conv/fork?')).catch(() => null);
  await p.click('#more');
  await p.locator('#menu').waitFor();
  if (await p.locator(FORK).count()) await asked;
  await p.waitForTimeout(50);
}

test.before(async () => {
  bin = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bin-'));
  for (const name of ['claude', 'codex', 'agy']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nsleep 600\n', { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2, argv: ['claude'] }] });
  page = t.page;
  page.setDefaultTimeout(8000);
  S = t.spaces[0];
  [lead, fresh] = S.tabs.map((x) => x.terminal);
  codex = (await t.api('/api/tab/new', { space: S.id, run: 'codex' })).terminal;
  agy = (await t.api('/api/tab/new', { space: S.id, run: 'agy' })).terminal;
  shell = (await t.api('/api/tab/new', { space: S.id, run: 'shell' })).terminal;
  const chat = path.join(t.folder, `${SESSION}.jsonl`);
  fs.writeFileSync(chat, line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'pack the crates' } })
    + line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Packed 12 crates.' }] } }));
  const rollout = path.join(t.folder, `rollout-2026-03-04T10-11-12-${ROLLOUT}.jsonl`);
  fs.writeFileSync(rollout, line({ type: 'session_meta', payload: { id: ROLLOUT, cwd: t.folder } }));
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({
    [lead]: { path: chat, kind: 'claude-code' },
    [fresh]: { path: null, kind: 'claude-code' }, // started, no first message yet
    [codex]: { path: rollout, kind: 'codex' },
    [agy]: { path: path.join(t.folder, 'agy.jsonl'), kind: 'antigravity' },
  }));
  await t.api('/api/tab/rename', { space: S.id, tab: S.tabs[0].id, name: '🚀 lead' });
  // The stand-ins are agents in the state once the core has seen what runs in them.
  await page.waitForFunction(([a, b, c, d]) => {
    const convs = window.AM.state.spaces[0].convs, agent = (x) => (convs.find((k) => k.address === x) || {}).agent;
    return agent(a) === 'claude-code' && agent(b) === 'claude-code' && agent(c) === 'codex' && agent(d) === 'antigravity';
  }, [lead, fresh, codex, agy], { timeout: 15000 });
});
test.after(async () => { if (t) await t.stop(); if (bin) fs.rmSync(bin, { recursive: true, force: true }); });

test('the ⋯ menu of a Claude Code conversation has Fork conversation, next to what was there', async () => {
  await menuOf(lead);
  assert.deepEqual(await items(), ['Show thinking', 'Fork conversation', 'Details']);
  assert.equal(await page.locator(FORK).isEnabled(), true);
  assert.ok(await page.locator(`${FORK} small`).isHidden());
  await menuOf(lead, 'term');
  assert.deepEqual(await items(), ['Select text', 'Fork conversation', 'Details']);
  await page.keyboard.press('Escape');
  await page.click('#more');
});

test('picking it opens a new tab in the same space, on a copy of the conversation, selected in chat; the original stays', async () => {
  await menuOf(lead);
  const before = (await space()).tabs.map((x) => x.id);
  await page.click(FORK);
  await page.waitForFunction((n) => document.querySelectorAll('.htab').length === n, before.length + 1);
  const tabs = (await space()).tabs;
  assert.deepEqual(tabs.map((x) => x.id).slice(0, -1), before, 'the new tab is the last');
  const made = tabs[tabs.length - 1], terminal = made.root.children[0].content.terminal;
  assert.deepEqual(await argvOf(terminal), ['claude', '--resume', SESSION, '--fork-session']);
  assert.equal((await t.hc.call('terminal.get', { terminal })).cwd, t.folder);
  assert.equal(made.name, '🚀 lead (fork)');
  await page.waitForFunction((a) => window.AM.sel.conv === a, terminal);
  assert.deepEqual(await sel(), { space: S.id, conv: terminal, mode: 'chat' });
  await page.locator('#chat.on').waitFor();
  assert.match(await page.locator(`.htab[data-rid="${made.id}"]`).getAttribute('class'), /\bon\b/);
  assert.equal(await page.locator(`.htab[data-rid="${made.id}"] .tt`).textContent(), '🚀 lead (fork)');
  assert.equal(await page.locator('#ttl').textContent(), '🚀 lead (fork)');
  assert.ok(await page.locator('#menu').isHidden());
  // The original: still its own tab, still running what it ran.
  assert.equal(await page.locator(`.htab[data-rid="${S.tabs[0].id}"] .tt`).textContent(), '🚀 lead');
  assert.deepEqual(await argvOf(lead), ['claude']);
  assert.equal((await t.hc.call('terminal.get', { terminal: lead })).state, 'live');
  await t.api('/api/tab/close', { space: S.id, tab: made.id });
  await page.waitForFunction((n) => document.querySelectorAll('.htab').length === n, before.length);
});

test('a Codex conversation forks with codex fork', async () => {
  await menuOf(codex);
  const n = (await space()).tabs.length;
  await page.click(FORK);
  const made = await until(async () => { const tabs = (await space()).tabs; return tabs.length === n + 1 && tabs[n]; }, 'the fork\'s tab in the doc');
  const terminal = made.root.children[0].content.terminal;
  assert.deepEqual(await argvOf(terminal), ['codex', 'fork', ROLLOUT]);
  await page.waitForFunction((a) => window.AM.sel.conv === a && window.AM.sel.mode === 'chat', terminal);
  await t.api('/api/tab/close', { space: S.id, tab: made.id });
  await page.waitForFunction((k) => document.querySelectorAll('.htab').length === k, n);
});

test('with no session to copy the item is there, disabled, and says why; a press does nothing', async () => {
  await menuOf(fresh);
  assert.equal(await page.locator(FORK).isDisabled(), true);
  assert.equal(await page.locator(`${FORK} small`).textContent(), 'Nothing to fork yet: send a first message.');
  assert.ok(await page.locator(`${FORK} small`).isVisible());
  const n = (await space()).tabs.length;
  await page.locator(FORK).click({ force: true });
  await sleep(300);
  assert.equal((await space()).tabs.length, n);
  assert.ok(await page.locator('#menu').isVisible(), 'the menu stays');
  assert.equal((await sel()).conv, fresh);
  await page.click('#more');
});

test('Antigravity and a shell have no such item', async () => {
  await menuOf(agy);
  assert.deepEqual(await items(), ['Show thinking', 'Details']);
  await menuOf(shell, 'term');
  assert.deepEqual(await items(), ['Select text', 'Details']);
  await page.click('#more');
});

test('an agent\'s own fork (aimeros conv fork) adds the tab, says so, and leaves the selection', async () => {
  await go(fresh, 'chat');
  const n = (await space()).tabs.length;
  const made = await t.api('/api/conv/fork', { terminal: lead, by: lead });
  await page.waitForFunction((k) => document.querySelectorAll('.htab').length === k, n + 1);
  await page.locator('.toast', { hasText: '🚀 lead forked its conversation' }).waitFor();
  assert.equal((await sel()).conv, fresh);
  await t.api('/api/tab/close', { space: S.id, tab: made.tab });
  await page.waitForFunction((k) => document.querySelectorAll('.htab').length === k, n);
});

test('phone: the item is in the ⋯ menu, and a held tab offers Rename and Fork conversation', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true, path: `/#/s/${S.id}/${lead}/chat` });
  phone.setDefaultTimeout(8000);
  try {
    await menuOf(lead, 'chat', phone);
    assert.deepEqual(await items(phone), ['Show thinking', 'Fork conversation', 'Details']);
    assert.equal(await phone.locator(FORK).isEnabled(), true);
    await phone.tap('#more');

    // A finger held on a tab until it lifts, then let go.
    const cdp = await phone.context().newCDPSession(phone);
    const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
    const hold = async (tab) => {
      const h = phone.locator(`.htab[data-rid="${tab}"]`);
      await h.scrollIntoViewIfNeeded();
      const r = await h.boundingBox();
      await finger('touchStart', r.x + r.width / 2, r.y + r.height / 2);
      await phone.waitForSelector('.htab .lift, .htab.lift');
      await finger('touchEnd');
    };
    const ids = (await space()).tabs.map((x) => x.id);
    await hold(ids[0]);
    await phone.locator('#overlays .tmenu').waitFor();
    assert.deepEqual(await phone.locator('.tmenu [data-do]').allTextContents(), ['Rename', 'Fork conversation']);
    assert.equal(await phone.locator('.tmenu .mh').textContent(), '🚀 lead');
    const box = await phone.locator('.tmenu').boundingBox();
    assert.ok(box.y + box.height >= PHONE.height - 1 && box.x <= 1, 'a bottom sheet');
    await sleep(200); // the engine swallows the click that ends a hold
    await phone.tap('.tmenu [data-do="fork"]');
    const made = await until(async () => { const tabs = (await space()).tabs; return tabs.length === ids.length + 1 && tabs[ids.length]; }, 'the fork\'s tab in the doc');
    const terminal = made.root.children[0].content.terminal;
    assert.deepEqual(await argvOf(terminal), ['claude', '--resume', SESSION, '--fork-session']);
    await phone.waitForFunction((a) => window.AM.sel.conv === a && window.AM.sel.mode === 'chat', terminal);
    assert.equal(await phone.locator('#overlays .tmenu').count(), 0);
    await t.api('/api/tab/close', { space: S.id, tab: made.id });
    await phone.waitForFunction((k) => document.querySelectorAll('.htab').length === k, ids.length);

    // Rename, from the same sheet.
    await hold(ids[0]);
    await phone.locator('#overlays .tmenu').waitFor();
    await sleep(200);
    await phone.tap('.tmenu [data-do="rename"]');
    await phone.waitForSelector(`.htab[data-rid="${ids[0]}"] .tt.editing`);
    await phone.keyboard.press('Escape');

    // A tab with no session says why; a shell's tab has nothing to fork, so a hold renames it as before.
    await hold(ids[1]);
    await phone.locator('.tmenu [data-do="fork"]:disabled').waitFor();
    assert.equal(await phone.locator('.tmenu [data-do="fork"] small').textContent(), 'Nothing to fork yet: send a first message.');
    await phone.evaluate(() => window.AM.ui.closeOverlays());
    await hold(ids[4]);
    await phone.waitForSelector(`.htab[data-rid="${ids[4]}"] .tt.editing`);
    assert.equal(await phone.locator('#overlays .tmenu').count(), 0);
    await phone.keyboard.press('Escape');
  } finally { await phone.context().close(); }
});

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });
