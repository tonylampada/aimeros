// The blocked card against real agents, on a phone: Claude Code and Codex started in a scratch core's terminal,
// each brought to its own menus, every one answered by a tap on the card. It spends tokens (Haiku for Claude),
// so it runs only with AIMEROS_LIVE_AGENTS=1:
//   AIMEROS_LIVE_AGENTS=1 node --test test/e2e/blocked-live.e2e.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { open, PHONE } = require('./harness');

const LIVE = !!process.env.AIMEROS_LIVE_AGENTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t, page;

async function statusOf(term) { return (await t.hc.call('terminal.get', { terminal: term })).status || {}; }
async function waitStatus(term, ok, ms = 90000) {
  const end = Date.now() + ms;
  let st;
  while (Date.now() < end) { st = await statusOf(term); if (ok(st.state)) return st; await sleep(250); }
  const screen = (await t.hc.call('terminal.read', { terminal: term })).text;
  assert.fail(`status stayed ${JSON.stringify(st)}:\n${screen.split('\n').filter((l) => l.trim()).slice(-25).join('\n')}`);
}
// The card for this blocked spell: its title matches `title`.
async function card(title) {
  await page.waitForFunction((re) => { const e = document.querySelector('#blocked:not([hidden]) .bt'); return e && new RegExp(re, 'i').test(e.textContent); }, title.source, { timeout: 30000 });
  return page.$$eval('#blocked .bo[data-opt], #blocked form.bf', (bs) => bs.map((b) => b.dataset.opt));
}
async function tap(re) {
  const ids = await page.$$eval('#blocked .bo[data-opt]', (bs) => bs.map((b) => b.dataset.opt));
  const id = ids.find((x) => re.test(x));
  assert.ok(id, `no option ${re} in ${JSON.stringify(ids)}`);
  await page.tap(`#blocked .bo[data-opt="${id.replace(/"/g, '\\"')}"]`);
}
async function words(re, text) {
  const ids = await page.$$eval('#blocked form.bf', (fs) => fs.map((f) => f.dataset.opt));
  const id = ids.find((x) => re.test(x));
  assert.ok(id, `no field ${re} in ${JSON.stringify(ids)}`);
  const sel = `#blocked form.bf[data-opt="${id.replace(/"/g, '\\"')}"]`;
  await page.fill(`${sel} textarea`, text);
  await page.tap(`${sel} .bs`);
}
const notBlocked = (s) => s && s !== 'blocked';

test.before(async () => {
  if (!LIVE) return;
  t = await open({ spaces: [{ name: 'Live', tabs: 2 }], viewport: PHONE });
  page = t.page;
});
test.after(async () => { if (t) await t.stop(); });

test('Claude Code: folder trust, a command, an edit refused with words, a question', { skip: !LIVE && 'set AIMEROS_LIVE_AGENTS=1', timeout: 300000 }, async () => {
  const space = t.spaces[0].id, term = t.spaces[0].tabs[0].terminal;
  await page.evaluate(([s, c]) => window.AM.select({ space: s, conv: c, mode: 'chat' }), [space, term]);
  // A fresh git repo: Claude asks to trust a folder like that.
  const dir = path.join(t.folder, 'repo-' + Date.now().toString(36));
  fs.mkdirSync(dir);
  await t.hc.call('terminal.send', { terminal: term, text: `cd ${dir} && git init -q && claude --permission-mode default --model claude-haiku-5-5`, force: true });

  // Claude asks about a folder it has not seen, unless it trusts it already (a parent it was told to trust).
  if ((await waitStatus(term, (s) => s === 'blocked' || s === 'idle')).state === 'blocked') {
    assert.ok((await card(/Trust this folder/)).length >= 2);
    assert.ok(await page.isHidden('#dock'));
    await tap(/trust this folder/i);
    await waitStatus(term, notBlocked, 30000);
    await page.waitForSelector('#dock', { state: 'visible' });
  } else console.log('# Claude did not ask to trust the folder');
  // Claude draws its prompt a moment after the trust question goes; a paste before that is lost.
  await sleep(2500);

  await t.hc.call('terminal.send', { terminal: term, text: 'Run this exact command with the Bash tool, nothing else: echo hi > live.txt' });
  await waitStatus(term, (s) => s === 'blocked');
  await card(/Permission to run a command/);
  assert.match(await page.textContent('#blocked pre.cmd'), /echo hi > live\.txt/, 'the command, read from the transcript');
  await tap(/^1\. Yes$/);
  await waitStatus(term, notBlocked, 30000);
  await waitStatus(term, (s) => s === 'done' || s === 'idle');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'live.txt'), 'utf8').trim(), 'hi');

  await t.hc.call('terminal.send', { terminal: term, text: 'Use the Edit tool to change "hi" to "hello" in live.txt.' });
  await waitStatus(term, (s) => s === 'blocked');
  await card(/Permission to edit a file/);
  await words(/^\d+\. No/, 'Do not change it. Just reply OK.');
  await waitStatus(term, notBlocked, 30000);
  await waitStatus(term, (s) => s === 'done' || s === 'idle');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'live.txt'), 'utf8').trim(), 'hi', 'the edit was refused');

  await t.hc.call('terminal.send', { terminal: term, text: 'Use the AskUserQuestion tool to ask me one question: tabs or spaces? Two options, no descriptions needed.' });
  await waitStatus(term, (s) => s === 'blocked');
  await card(/tabs or spaces/);
  assert.match(await page.textContent('#blocked .pill'), /Question/i);
  await tap(/^2\. /);
  await waitStatus(term, notBlocked, 30000);
  await page.waitForSelector('#blocked', { state: 'hidden' });
  await t.hc.call('terminal.kill', { terminal: term });
});

test('Codex: a command that asks for approval', { skip: !LIVE && 'set AIMEROS_LIVE_AGENTS=1', timeout: 300000 }, async () => {
  const space = t.spaces[0].id, term = t.spaces[0].tabs[1].terminal;
  await page.evaluate(([s, c]) => window.AM.select({ space: s, conv: c, mode: 'chat' }), [space, term]);
  const dir = path.join(t.folder, 'cx-' + Date.now().toString(36));
  fs.mkdirSync(dir);
  await t.hc.call('terminal.send', { terminal: term, text: `cd ${dir} && git init -q && codex -c approvals_reviewer=user -a on-request -s read-only`, force: true });
  // Codex asks to trust a new folder before it reports any status, so hc does not call that blocked and no card
  // shows (nothing to tap): the test answers it in the terminal, as the user would.
  const end = Date.now() + 60000;
  let trusted = false;
  while (Date.now() < end && (await statusOf(term)).state !== 'idle') {
    const screen = (await t.hc.call('terminal.read', { terminal: term })).text;
    if (!trusted && /Trust and continue/.test(screen)) {
      assert.notStrictEqual((await statusOf(term)).state, 'blocked');
      await t.hc.call('terminal.keys', { terminal: term, keys: ['enter'] });
      trusted = true;
    }
    await sleep(300);
  }
  // A send while Codex's first screen still settles is refused (nothing typed): try again.
  const send = async (text) => {
    for (let i = 0; ; i++) {
      try { return await t.hc.call('terminal.send', { terminal: term, text }); } catch (e) { if (i > 20 || !(e.data && e.data.kind === 'unavailable')) throw e; await sleep(500); }
    }
  };
  await send('Run this shell command: touch codex-live.txt (request escalated permissions if the sandbox blocks it)');
  await waitStatus(term, (s) => s === 'blocked');
  await card(/Permission to run a command|Would you like to run/);
  await tap(/^1\. Yes, proceed/);
  await waitStatus(term, notBlocked, 30000);
  await waitStatus(term, (s) => s === 'done' || s === 'idle');
  assert.ok(fs.existsSync(path.join(dir, 'codex-live.txt')));
  await t.hc.call('terminal.kill', { terminal: term });
});
