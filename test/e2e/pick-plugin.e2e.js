// The target picker inside a plugin's view (docs/plugins.md, "What the user points at"): the view is pointed
// at like an html pane, with a mouse and with a finger, and what it says of its own things is the reference.
// A made-up plugin for the contract (an attribute, a function, and neither), then the GitHub plugin on the
// stand-in for gh telling the courier story (test/fixtures/github).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-pickpl-'));
Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: path.join(tmp, 'state.json'), FAKE_GH_OUT: path.join(tmp, 'mode'), FAKE_GH_LOG: path.join(tmp, 'calls.log') });
const { open, PHONE } = require('./harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const SHOTS = process.env.PICK_SHOTS;
const AIM = 56;
let t, page, S, T0;

const HARBOUR = {
  'plugin.json': JSON.stringify({ id: 'harbour', name: 'Harbour', version: '0.0.1', description: 'Boats and their berths.', contributes: { views: { boats: { title: 'Boats' } } } }),
  'views/boats.html': `<!doctype html><title>Boats</title><body style="margin:0;font:16px sans-serif;color:#ddd;background:#111">
    <script src="/assets/aimeros-plugin.js"></script>
    <h1 style="margin:16px">Boats</h1>
    <ul style="margin:16px">
      <li id="skiff" style="padding:10px 0" data-aimeros-ref='{"kind":"boat","label":"Harbour · berth 4 · Skiff","text":"The red skiff leaks a little","url":"https://harbour.example/boats/skiff"}'><b>Skiff</b> <span>berth 4</span></li>
      <li id="ketch" style="padding:10px 0" data-aimeros-ref="Harbour · berth 9 · Ketch"><b>Ketch</b>, the fast one</li>
      <li id="barge" style="padding:10px 0">The <b>barge</b> never moves</li>
    </ul>
    <p id="tide" class="tide" style="margin:16px">Tide: <b>high</b> at 14:10</p>
    <button id="b" style="margin:16px;padding:14px 30px" onclick="this.textContent=+this.textContent+1">0</button>
    <script>window.aimeros.refFor = (el) => { const x = el.closest('.tide'); return x ? { el: x, kind: 'tide', label: 'Harbour · tide', text: 'high at 14:10', url: 'javascript:alert(1)' } : null; };</script>
  </body>`,
};

const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: T0 }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const until = async (f, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const FRAME = '#view .pane.on.plugin iframe';
const frame = (p = page) => p.frameLocator(FRAME);
const count = (sel, p = page) => frame(p).locator(sel).count();
const picking = (p = page) => p.evaluate(() => document.body.classList.contains('picking'));
// The references the picker hands to the chat, as they were emitted.
const watch = (p = page) => p.evaluate(() => { window.__refs = []; AM.on('pane.ref', (r) => window.__refs.push(r)); });
const refs = (p = page) => p.evaluate(() => window.__refs);
const last = async (p = page) => (await refs(p)).pop();
const tray = (p = page) => p.locator('#atts .att.ref').evaluateAll((els) => els.map((e) => e.title));
const untray = async (p = page) => { while (await p.locator('#atts .att.ref [data-unatt]').count()) await p.locator('#atts .att.ref [data-unatt]').first().click(); };
const rect = (loc) => loc.first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
const shot = async (name, p = page) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const startPick = async (p = page) => { await p.click('#addr [data-target]'); assert.ok(await picking(p)); };
// One pick with the mouse: over the thing (the outline is on `box`, when given), then the click.
async function point(sel, { box, p = page } = {}) {
  const n = (await refs(p)).length;
  await startPick(p);
  await frame(p).locator(sel).first().hover();
  if (box) {
    const want = await rect(frame(p).locator(box));
    await until(async () => { const b = await rect(frame(p).locator('[data-pickbox]')); return Math.abs(b.y + 2 - want.y) <= 3 && Math.abs(b.h - want.h) <= 9; }, `the outline on ${box}`);
  }
  await frame(p).locator(sel).first().click();
  await until(async () => (await refs(p)).length === n + 1, `a reference from ${sel}`);
  assert.ok(!(await picking(p)), 'one pick and the mode ends');
  return last(p);
}

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Courier', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id; T0 = t.spaces[0].tabs[0].terminal;
  for (const [name, body] of Object.entries(HARBOUR)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, 'harbour', name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, 'harbour', name), body);
  }
  await t.api('/api/plugin/enable', { id: 'harbour', on: true });
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await page.evaluate((x) => AM.select(x), { conv: T0, mode: 'chat' });
  await watch();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a plugin\'s view has the target, and a marked element is the reference: its kind, label, text and url', async () => {
  await t.api('/api/pane/open', { space: S, target: 'plugin:harbour/boats' });
  await frame().locator('#skiff').waitFor();
  await until(() => frame().locator('html').evaluate(() => !!window.aimerosPick), 'the eye, added by the server');
  assert.equal(await page.locator('#addr [data-target]').count(), 1);
  const r = await point('#skiff b', { box: '#skiff' });
  assert.deepEqual(r, { pane: 'Boats', src: 'plugin:harbour/boats', kind: 'boat', label: 'Harbour · berth 4 · Skiff', text: 'The red skiff leaks a little', url: 'https://harbour.example/boats/skiff' });
  assert.equal(await page.locator('.pickveil').count(), 0, 'no one-button veil');
  assert.deepEqual(await tray(), ['Boats › Harbour · berth 4 · Skiff\nThe red skiff leaks a little']);
  await shot('1-contract-chip');
  // And it goes to the agent as one line that says it all.
  await page.fill('#input', 'echo look');
  await page.click('#send');
  await until(async () => /<pane-ref pane="Boats" src="plugin:harbour\/boats" kind="boat" label="Harbour · berth 4 · Skiff" url="https:\/\/harbour.example\/boats\/skiff">The red skiff leaks a little<\/pane-ref>/.test((await t.hc.call('terminal.read', { terminal: T0 })).text || ''), 'the reference in the terminal');
  await until(async () => (await page.locator('#lbody .u .th-ref').count()) === 1, 'the sent message shows it');
  assert.match(await page.locator('#lbody .u .th-ref').getAttribute('title'), /Boats › Harbour · berth 4 · Skiff\nThe red skiff leaks a little/);
});

test('a label alone, a function of the view, and neither: the text of the thing, what the function says, the block', async () => {
  assert.deepEqual(await point('#ketch b', { box: '#ketch' }), { pane: 'Boats', src: 'plugin:harbour/boats', kind: 'item', label: 'Harbour · berth 9 · Ketch', text: 'Ketch, the fast one' });
  // aimeros.refFor: the paragraph, though a word in bold was under the pointer; an address that is no web address is dropped.
  assert.deepEqual(await point('#tide b', { box: '#tide' }), { pane: 'Boats', src: 'plugin:harbour/boats', kind: 'tide', label: 'Harbour · tide', text: 'high at 14:10' });
  // Unmarked: the block, as in any html pane.
  assert.deepEqual(await point('#barge b', { box: '#barge' }), { pane: 'Boats', src: 'plugin:harbour/boats', kind: 'list item', at: 'Boats', text: 'The barge never moves', id: 'barge' });
  // The click was the pick's, not the page's; Escape ends the mode.
  await untray();
  await startPick();
  await frame().locator('#b').click();
  await until(async () => !(await picking()), 'the pick');
  assert.equal(await frame().locator('#b').textContent(), '0');
  await startPick();
  await page.keyboard.press('Escape');
  assert.ok(!(await picking()));
  await untray();
});

test('GitHub: a line of the diff says the pull request, the file, the line and its sign, and links to it', async () => {
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await frame().locator('.ph h1').waitFor();
  await frame().locator('.tab[data-t=files]').click();
  await frame().locator('.fr[data-f="0"]').click();
  await frame().locator('.df[data-file="0"] .ln.add').first().waitFor();
  const add = await point('.df[data-file="0"] .ln.add .cd', { box: '.df[data-file="0"] .ln.add' });
  assert.equal(add.kind, 'diff line');
  assert.equal(add.label, 'PR #482 · src/queue/retry.ts · line 2 (+)');
  assert.equal(add.text, 'import { backoffDelay, type BackoffPolicy } from "./backoff";');
  assert.match(add.url, /^https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482\/files#diff-[0-9a-f]{64}R2$/);
  assert.equal(add.pane, 'PR #482');
  assert.match(add.src, /^plugin:github\/pr\?/);
  assert.deepEqual(await tray(), ['PR #482 › PR #482 · src/queue/retry.ts · line 2 (+)\nimport { backoffDelay, type BackoffPolicy } from "./backoff";']);
  await shot('2-github-diff-line-chip');
  const del = await point('.df[data-file="0"] .ln.del .cd');
  assert.equal(del.label, 'PR #482 · src/queue/retry.ts · line 2 (-)');
  assert.match(del.url, /#diff-[0-9a-f]{64}L2$/);
  const same = await point('.df[data-file="0"] .ln:not(.add):not(.del) .cd');
  assert.equal(same.label, 'PR #482 · src/queue/retry.ts · line 1');
  // The file's header: the file.
  const file = await point('.df[data-file="0"] .dfh .fn');
  assert.deepEqual([file.kind, file.label, file.text], ['file', 'PR #482 · src/queue/retry.ts', 'changed, +33 −9']);
  await untray();
});

test('GitHub: a comment of a thread says who, what and where; a check says its name and where its log is', async () => {
  await frame().locator('.th .tc').first().waitFor();
  const th = await point('.th .tc .md', { box: '.th .tc' });
  assert.equal(th.kind, 'review comment');
  assert.match(th.label, /^PR #482 · src\/queue\/retry\.ts:\d+ · [\w-]+/);
  assert.ok(th.text.length > 10, 'the comment itself');
  assert.match(th.url, /^https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482#discussion_r\d+$/);
  await shot('3-github-thread-chip');

  await frame().locator('.tab[data-t=checks]').click();
  await frame().locator('.ck.fail .ckr').waitFor();
  const ck = await point('.ck.fail .ckr .nm');
  assert.equal(ck.kind, 'check');
  assert.equal(ck.label, 'PR #482 · check CI / unit (sqlite store) · failing');
  assert.match(ck.text, /^Step 4 of 6 failed: pnpm test --store sqlite \(exit code 1\)$/);
  assert.match(ck.url, /^https:\/\/github\.com\/.+/);
  const ok = await point('.ck:not(.fail) .ckr .nm');
  assert.match(ok.label, /^PR #482 · check .+ · (passed|running)$/);

  // The conversation: a comment, a commit, the description, the title.
  await frame().locator('.tab[data-t=conv]').click();
  await frame().locator('.ti[data-cid] .card').first().waitFor();
  const cm = await point('.ti[data-cid] .card .md');
  assert.match(cm.label, /^PR #482 · (comment|review( \([a-z ]+\))?) by [\w-]+/);
  const commit = await point('.cm span');
  assert.match(commit.label, /^PR #482 · commit [0-9a-f]{7}$/);
  const desc = await point('.card.desc .md');
  assert.equal(desc.label, 'PR #482 · description by maya-okafor');
  const title = await point('.ph h1');
  assert.deepEqual([title.kind, title.label, title.url], ['pull request', 'kestrel-labs/courier#482 · Retry with jittered backoff, and stop retrying poison jobs', 'https://github.com/kestrel-labs/courier/pull/482']);
  // A tile of the header says nothing of its own: the block, as anywhere.
  const tile = await point('.tiles .tile .tl1');
  assert.ok(!tile.label && tile.text, 'the generic description');
  await untray();
});

test('GitHub: a pull request in the list and a comment on an issue', async () => {
  await cli('gh', 'prs', 'kestrel-labs/courier');
  await frame().locator('[data-a=lseg][data-v=here]').click();
  await frame().locator('[data-a=open-pr][data-n="482"]').first().waitFor();
  const row = await point('[data-a=open-pr][data-n="482"] .t', { box: '[data-a=open-pr][data-n="482"]' });
  assert.deepEqual([row.kind, row.label, row.url, row.text], ['pull request', 'kestrel-labs/courier#482 · Retry with jittered backoff, and stop retrying poison jobs', 'https://github.com/kestrel-labs/courier/pull/482', undefined]);
  assert.equal((await page.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.filter((x) => /github\/pr\?/.test(x.url)).length, S)), 1, 'the row was pointed at, not opened again');
  assert.deepEqual(await tray(), ['Pull requests › kestrel-labs/courier#482 · Retry with jittered backoff, and stop retrying poison jobs']);
  await shot('4-github-list-chip');
  await untray();

  await cli('gh', 'issue', 'kestrel-labs/courier#467');
  await until(async () => /#467/.test(await frame().locator('.ph h1').innerText()), 'the issue is shown');
  await frame().locator('.ti[data-cid] .card').first().waitFor();
  const c = await point('.ti[data-cid] .card .md');
  assert.match(c.label, /^Issue #467 · comment by [\w-]+$/);
  assert.match(c.url, /^https:\/\/github\.com\/kestrel-labs\/courier\/issues\/467#issuecomment-\d+$/);
  const linked = await point('.card.linked .grow');
  assert.deepEqual([linked.kind, linked.label], ['pull request', 'kestrel-labs/courier#482 · Retry with jittered backoff, and stop retrying poison jobs']);
  const head = await point('.ph h1');
  assert.equal(head.kind, 'issue');
  assert.match(head.label, /^kestrel-labs\/courier#467 · /);
  await untray();
});

test('a phone: a finger aims at a line of the diff, the bar names it, and Use sends it', async () => {
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  try {
    const cdp = await phone.context().newCDPSession(phone), F = frame(phone);
    const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
    await watch(phone);
    await phone.evaluate(() => AM.phone('panes'));
    await cli('gh', 'pr', 'kestrel-labs/courier#482');
    await F.locator('body.phone .ph h1').waitFor();
    await until(async () => /\+172\s*−25/.test(await F.locator('.ph').innerText()), 'the diff is in');
    await until(async () => { await F.locator('.tab[data-t=files]').click(); return (await count('.tab.on[data-t=files]', phone)) === 1; }, 'the Files tab');
    await F.locator('.fr[data-f="0"]').click();
    await F.locator('.pbody .ln.add').first().waitFor();
    await phone.tap('#addr [data-target]');
    assert.ok(await picking(phone));
    assert.equal(await phone.locator('.pickhint').count(), 1);
    const off = await rect(phone.locator(FRAME)), ln = await rect(F.locator('.pbody .ln.add')), far = await rect(F.locator('.pbody .ln').nth(8));
    await finger('touchStart', off.x + 200, off.y + far.cy + AIM);
    for (let i = 1; i <= 5; i++) await finger('touchMove', off.x + 200, off.y + far.cy + AIM + (ln.cy - far.cy) * i / 5);
    await until(async () => (await F.locator('[data-picktag]').textContent()).startsWith('PR #482 · src/queue/retry.ts · line 2 (+)'), 'the tag on the line');
    await until(async () => Math.abs((await rect(F.locator('[data-pickbox]'))).y + 2 - ln.y) <= 3, 'the outline on the line');
    assert.deepEqual(await refs(phone), []);
    await shot('5-github-phone-drag', phone);
    await finger('touchEnd');
    await phone.waitForSelector('.pickbar');
    assert.equal(await phone.locator('.pickbar small').textContent(), 'PR #482 · src/queue/retry.ts · line 2 (+)');
    assert.equal(await phone.locator('.pickbar span').textContent(), 'import { backoffDelay, type BackoffPolicy } from "./backoff";');
    assert.deepEqual(await refs(phone), [], 'nothing before Use');
    await shot('6-github-phone-bar', phone);
    await phone.tap('.pickbar [data-use]');
    const r = await last(phone);
    assert.deepEqual([r.kind, r.label], ['diff line', 'PR #482 · src/queue/retry.ts · line 2 (+)']);
    assert.match(r.url, /#diff-[0-9a-f]{64}R2$/);
    assert.equal(await phone.evaluate(() => document.body.dataset.m), 'chat');
    await shot('7-github-phone-composer', phone);
    // The made-up plugin under a finger: the marked boat, by a tap.
    await phone.evaluate(() => AM.phone('panes'));
    await t.api('/api/pane/open', { space: S, target: 'plugin:harbour/boats' });
    await F.locator('#skiff').waitFor();
    await until(() => F.locator('html').evaluate(() => !!window.aimerosPick), 'the eye');
    await phone.tap('#addr [data-target]');
    const o2 = await rect(phone.locator(FRAME)), sk = await rect(F.locator('#skiff'));
    await finger('touchStart', o2.x + sk.x + 40, o2.y + sk.cy + AIM);
    await finger('touchEnd');
    await until(async () => (await phone.locator('.pickbar small').textContent()) === 'Harbour · berth 4 · Skiff', 'the boat in the bar');
    await phone.tap('.pickbar [data-use]');
    assert.equal((await last(phone)).url, 'https://harbour.example/boats/skiff');
  } finally {
    await phone.context().close();
  }
});

test('a view loaded without the eye falls back to the one button, which references the page and its address', async () => {
  // The view as an older server handed it over: the frame's page replaced by one that never answers.
  await cli('gh', 'pr', 'kestrel-labs/courier#482');
  await until(async () => /#482/.test(await frame().locator('.ph h1').innerText()), 'the pull request');
  await page.locator(FRAME).evaluate((f) => { f.srcdoc = '<p>an old view</p>'; });
  await new Promise((r) => setTimeout(r, 300));
  const n = (await refs()).length;
  await startPick();
  await page.waitForSelector('.pickveil');
  await page.click('.pickveil');
  await until(async () => (await refs()).length === n + 1, 'the page referenced');
  const r = await last();
  assert.deepEqual([r.kind, r.pane, r.url], ['page', 'PR #482', 'https://github.com/kestrel-labs/courier/pull/482']);
});

test('no page threw', () => {
  assert.deepEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), []);
});
