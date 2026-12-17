// The chats a page has opened stay in it: coming back draws one at once, and the server sends only what changed
// since (features/chat.js "kept", lib/chat-open.js). A scratch shell has no transcript, so the server reads one
// for it from <state>/test-transcripts.json (AIMEROS_TEST).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open } = require('./harness');

let t, page, A, B, fa, fb, n = 0;
const line = (o) => JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\n';
const asked = (text) => line({ type: 'user', uuid: 'u' + ++n, message: { role: 'user', content: text } });
const said = (text) => line({ type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } });

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2 }] });
  page = t.page;
  page.setDefaultTimeout(6000);
  [A, B] = t.spaces[0].tabs.map((x) => x.terminal);
  fa = path.join(t.folder, 'a.jsonl');
  fb = path.join(t.folder, 'b.jsonl');
  fs.writeFileSync(fa, asked('pack the crates') + said('Packed 12 crates.'));
  fs.writeFileSync(fb, asked('wrap the pallets') + said('Wrapped 3 pallets.'));
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [A]: { path: fa, kind: 'claude-code' }, [B]: { path: fb, kind: 'claude-code' } }));
  // What the socket carries, both ways: every chat load the server sent and every watch the page sent.
  await page.evaluate(() => {
    window.got = []; window.sent = [];
    AM.on('live', (m) => { if (m.type === 'chat') window.got.push({ t: m.t, since: m.since == null ? null : m.since, n: m.items.length, boot: m.boot }); });
    const send = AM.send;
    AM.send = (m) => { if (m.type === 'watch') window.sent.push({ ...m }); send(m); };
  });
});
test.after(async () => { if (t) await t.stop(); });

// Selects the conversation and says what the chat showed before the page gave the socket a turn.
const go = (conv) => page.evaluate((c) => { AM.select({ conv: c, mode: 'chat' }); return document.querySelector('#msgs').innerText; }, conv);
const shows = (text) => page.waitForFunction((x) => document.querySelector('#msgs').innerText.includes(x), text);
const got = (conv) => page.evaluate((c) => window.got.filter((m) => m.t === c), conv);
const sent = (conv) => page.evaluate((c) => window.sent.filter((m) => m.t === c), conv);
// The last load of a conversation, once the page has had `count` of them.
const load = async (conv, count) => { await page.waitForFunction(([c, k]) => window.got.filter((m) => m.t === c).length >= k, [conv, count]); const all = await got(conv); assert.equal(all.length, count); return all[count - 1]; };

test('a first open gets the whole chat', async () => {
  assert.equal(await go(A), '');
  await shows('Packed 12 crates.');
  assert.deepEqual((await sent(A)).map((m) => [m.rev, m.boot, m.path]), [[undefined, undefined, undefined]], 'the page holds nothing to resume from');
  const first = await load(A, 1);
  assert.equal(first.since, null);
  assert.equal(first.n, 2);
  assert.equal(await go(B), '');
  await shows('Wrapped 3 pallets.');
  assert.ok(!(await page.locator('#msgs').innerText()).includes('Packed 12 crates.'));
});

test('back to a chat: it is drawn at once, and only the item that came while away is sent', async () => {
  fs.appendFileSync(fa, said('Sealed the lot.'));
  const drawn = await go(A);
  assert.match(drawn, /pack the crates[\s\S]*Packed 12 crates\./, 'drawn from the kept copy, before any reply');
  assert.ok(!drawn.includes('Wrapped 3 pallets.'));
  await shows('Sealed the lot.');
  const watch = (await sent(A)).pop();
  assert.equal(watch.path, fa);
  assert.equal(watch.rev, 2);
  const back = await load(A, 2);
  assert.equal(back.since, 2);
  assert.equal(back.n, 1, 'one item, not the chat again');
  assert.equal(await page.locator('#msgs .a').count(), 2);
});

test('back to a chat nothing happened in: no item is sent', async () => {
  assert.match(await go(B), /Wrapped 3 pallets\./);
  const back = await load(B, 2);
  assert.notEqual(back.since, null, 'not the whole chat');
  assert.equal(back.n, 0);
  assert.equal(await page.locator('#msgs .a').count(), 1);
});

test('an item the kept copy holds that changed while away is updated', async () => {
  await go(A);
  fs.appendFileSync(fa, line({ type: 'assistant', uuid: 'tool1', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls bay-4' } }] } }));
  await page.waitForSelector('#msgs .tl .run'); // still running
  await go(B);
  fs.appendFileSync(fa, line({ type: 'user', uuid: 'res1', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'crate-7' }] } }));
  assert.match(await go(A), /ls bay-4/);
  await page.waitForFunction(() => document.querySelector('#msgs .tl') && !document.querySelector('#msgs .tl .run'));
  const back = (await got(A)).pop();
  assert.notEqual(back.since, null);
  assert.equal(back.n, 1);
  assert.equal(await page.locator('#msgs .tl').count(), 1, 'the same tool line, not a second one');
});

test('an `aimeros say` that came while away shows on coming back, and its badge clears', async () => {
  await go(B);
  await t.api('/api/say', { to: A, text: 'Bay 4 is **full**.' });
  const says = async () => (await t.get('/api/state')).spaces[0].convs.find((c) => c.address === A).says;
  for (let i = 0; i < 40 && (await says()) !== 1; i++) await page.waitForTimeout(50);
  assert.equal(await says(), 1);
  assert.ok(!(await go(A)).includes('Bay 4 is full.'));
  await page.waitForSelector('#msgs .said');
  assert.equal(await page.locator('#msgs .said .a strong').innerText(), 'full');
  for (let i = 0; i < 40 && (await says()) !== 0; i++) await page.waitForTimeout(50);
  assert.equal(await says(), 0);
});

test('a message queued before leaving is still there on coming back, and the transcript settles it', async () => {
  await go(A);
  await t.api('/api/test/status', { terminal: A, status: 'working' });
  await page.waitForFunction((a) => AM.terminals.find((x) => x.address === a).status === 'working', A);
  await page.fill('#input', '# count bay 5 too');
  await page.click('#send');
  await page.waitForSelector('#msgs .u .ust.queued');
  await go(B);
  assert.equal(await page.locator('#msgs .ust.queued').count(), 0);
  assert.match(await go(A), /# count bay 5 too[\s\S]*Queued/);
  fs.appendFileSync(fa, asked('# count bay 5 too'));
  await page.waitForFunction(() => !document.querySelector('#msgs .ust'));
  assert.equal(await page.locator('#msgs .u .bubble', { hasText: '# count bay 5 too' }).count(), 1);
  await t.api('/api/test/status', { terminal: A, status: 'idle' });
});

test('a chat left scrolled up comes back where it was, with the pill for what came while away', async () => {
  let more = '';
  for (let i = 1; i <= 60; i++) more += said(`Crate ${i} weighed, labelled and stacked on the north rack.`);
  fs.appendFileSync(fa, more);
  await shows('Crate 60 weighed');
  const top = await page.evaluate(() => { const sc = document.querySelector('#scroller'); sc.scrollTop = 120; return sc.scrollHeight - sc.clientHeight; });
  assert.ok(top > 600, 'the chat overflows');
  await page.waitForFunction(() => document.querySelector('#scroller').scrollTop === 120);
  await go(B);
  await page.waitForFunction(() => { const sc = document.querySelector('#scroller'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 2; }, null, { timeout: 3000 });
  fs.appendFileSync(fa, said('North rack is done.'));
  await go(A);
  assert.equal(await page.evaluate(() => document.querySelector('#scroller').scrollTop), 120);
  await shows('North rack is done.');
  await page.waitForSelector('#newpill:not([hidden])');
  assert.equal(await page.evaluate(() => document.querySelector('#scroller').scrollTop), 120, 'new items do not move it');
  // Left at the bottom, it comes back at the bottom.
  await page.click('#newpill');
  await page.waitForFunction(() => { const sc = document.querySelector('#scroller'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 2; });
  await go(B);
  await go(A);
  await page.waitForFunction(() => { const sc = document.querySelector('#scroller'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 2; });
});

test('terminal mode and back: the same chat, and no whole chat sent', async () => {
  const before = (await got(A)).length;
  await page.evaluate(() => AM.select({ mode: 'term' }));
  await page.waitForSelector('#term.on');
  await page.evaluate(() => AM.select({ mode: 'chat' }));
  const back = await load(A, before + 1);
  assert.notEqual(back.since, null);
  assert.equal(back.n, 0);
  assert.match(await page.locator('#msgs').innerText(), /North rack is done\./);
});

test('the console stayed clean', () => { assert.deepEqual(t.errors, []); });

test('after a server restart the kept copy cannot be resumed: the whole chat is sent again', async () => {
  const before = await got(A);
  const boot = before[before.length - 1].boot;
  assert.ok(boot);
  await t.restart();
  // The page finds the new server and says its watch again, with the rev of the old run.
  await page.waitForFunction(([a, k]) => window.got.filter((m) => m.t === a).length > k, [A, before.length], { timeout: 15000 });
  const again = (await got(A)).pop();
  assert.equal(again.since, null, 'whole');
  assert.notEqual(again.boot, boot);
  assert.ok(again.n > 60);
  assert.match(await page.locator('#msgs').innerText(), /Packed 12 crates\.[\s\S]*North rack is done\./);
  assert.equal(await page.locator('#msgs .a', { hasText: 'Packed 12 crates.' }).count(), 1, 'nothing twice');
  // B was kept from the old run too.
  const b = (await got(B)).length;
  assert.match(await go(B), /Wrapped 3 pallets\./);
  assert.equal((await load(B, b + 1)).since, null);
  // From here on the new run's revs resume as before.
  fs.appendFileSync(fa, said('Doors closed.'));
  await go(A);
  await shows('Doors closed.');
  const back = (await got(A)).pop();
  assert.notEqual(back.since, null);
  assert.equal(back.n, 1);
});
