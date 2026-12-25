// The voice island (public/next/features/island.js): on a phone, with a pane on screen, a tab on the right edge
// that opens a small island to talk to the space's conversation: dictate, point, send, hear the answer.
// The microphone, the dictation engine and the voice are stand-ins, as in voice.e2e.js; touches are sent the way
// a screen sends them, as in pick-touch.e2e.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

const SHOTS = process.env.ISLAND_SHOTS; // a folder to keep screenshots in, when asked
const AIM = 56;                         // a finger aims this far above itself (pick-in.js)
const HEARD = 'does this drop the description before saving';
const REPLY = 'No: line 833 only deletes the description of the class that was renamed, and the save on line 836 writes everything together. '
  + 'But you are right about the test: there is none for the case with descriptions. Shall I write one? '
  + 'It would take the dataset with two classes, rename one of them, and check that the other keeps what it had.';
const MD = `# Field notes

Opening paragraph about the made-up harbour.

- The red skiff leaks a little
- The blue ketch is the fast one
- The barge never moves

${Array.from({ length: 30 }, (_, i) => `Day ${i + 1}: wind from the west, a little rain.`).join('\n\n')}
`;

let t, page, cdp, conv, S0, notes;
// What the stand-ins saw.
const spoken = [], sent = [], interrupted = [];
let heard = 0, voice = 'hold'; // 'hold': the voice never ends by itself; 'short': half a second of it, then the end

async function wire(p) {
  p.setDefaultTimeout(6000);
  await p.route('**/api/stt/transcribe*', (r) => { heard++; return r.fulfill({ json: { text: HEARD } }); });
  await p.route('**/api/tts/speech*', async (r) => {
    spoken.push(r.request().postDataJSON().text);
    if (voice === 'short') return r.fulfill({ status: 200, headers: { 'content-type': 'audio/pcm', 'x-sample-rate': '16000' }, body: Buffer.alloc(16000) });
    await r.request().response(); // pending until Stop cuts it
  });
  p.on('request', (r) => {
    if (r.method() !== 'POST') return;
    if (r.url().endsWith('/api/send')) sent.push(r.postDataJSON());
    if (r.url().endsWith('/api/interrupt')) interrupted.push(r.postDataJSON());
  });
  await p.evaluate(async (conv) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
      tone.connect(dest);
      tone.start();
      return dest.stream;
    };
    // The server's own chat for this shell, an empty one, comes first: later it would replace what a test puts in.
    // (Through the terminal, so that a page that was already on the chat asks for it again and is answered.)
    const loaded = new Promise((ok) => AM.on('live', (m) => { if (m.type === 'chat' && m.t === conv) ok(); }));
    AM.select({ conv, mode: 'term' });
    AM.select({ conv, mode: 'chat' });
    await loaded;
    AM.phone('panes');
  }, conv);
  // The pane is drawn, and the voice settings have arrived (the composer's mic shows).
  await p.waitForFunction(() => window.AM.island && !!document.querySelector('#view .pane.on .doc li') && !document.querySelector('#mic').hidden);
}

test.before(async () => {
  t = await open({ spaces: [{ name: '🎙 Island', tabs: 1 }], viewport: PHONE });
  page = t.page;
  S0 = t.spaces[0].id;
  conv = t.spaces[0].tabs[0].terminal;
  cdp = await page.context().newCDPSession(page);
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: 'http://localhost:8878' }, tts: { url: 'http://localhost:8883' } } }) }));
  const file = path.join(t.folder, 'notes.md');
  fs.writeFileSync(file, MD);
  notes = (await t.api('/api/pane/open', { space: S0, target: file })).id;
  await wire(page);
});
test.after(async () => { if (t) await t.stop(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name, p = page) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const until = async (fn, what, ms = 5000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(40);
  }
};
const finger = (type, x, y, c = cdp) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
async function drag(from, to, c = cdp) {
  await finger('touchStart', from.x, from.y, c);
  for (let i = 1; i <= 6; i++) await finger('touchMove', from.x + (to.x - from.x) * i / 6, from.y + (to.y - from.y) * i / 6, c);
  await finger('touchEnd', 0, 0, c);
}
const tapAt = async (x, y) => { await finger('touchStart', x, y); await finger('touchEnd'); };
const rect = (sel, p = page) => p.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, bottom: r.bottom }; });
const face = (p = page) => p.evaluate(() => window.AM.island.face());
const is = async (f, p = page) => {
  let got;
  for (const end = Date.now() + 5000; ;) {
    if ((got = await face(p)) === f) return;
    if (Date.now() > end) throw new Error(`the island should show "${f}"; it shows "${got}"`);
    await sleep(40);
  }
};
const press = (name, p = page) => p.tap(`#island [data-isl="${name}"]`);
// The buttons on screen, left to right.
const buttons = (p = page) => p.locator('#island [data-isl]').evaluateAll((els) => els.filter((e) => e.getClientRects().length).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((e) => e.dataset.isl));
const status = (s) => t.api('/api/test/status', { terminal: conv, status: s });
const tabSays = (s) => page.waitForSelector(`#island-tab[data-s="${s}"]`);
const reply = (id, text, p = page) => p.evaluate(({ t, id, text }) => window.AM.emit('live', { type: 'items', t, items: [{ role: 'assistant', text, id }] }), { t: conv, id, text });
const call = async (p = page) => { await p.tap('#island-tab'); await is('pill', p); };

test('hidden: a tab on the right edge, its dot the agent\'s status; nothing of it in the chat or on the desk', async () => {
  const tab = page.locator('#island-tab');
  assert.ok(await tab.isVisible());
  assert.ok(!(await page.locator('#island').isVisible()));
  const r = await rect('#island-tab');
  assert.equal(Math.round(r.x + r.w), PHONE.width, 'on the right edge');
  assert.ok(r.w <= 30, 'and small');
  await tabSays('ready');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#island-tab .isl-dot')).animationName), 'none');
  await shot('1-tab-ready');
  await status('working');
  await tabSays('working');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#island-tab .isl-dot')).animationName), 'isl-blink');
  await status('blocked');
  await tabSays('blocked');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#island-tab')).animationName), 'isl-ring', 'it pulses when the agent needs an answer');
  await shot('2-tab-blocked');
  await status(null);
  await tabSays('ready');

  await page.evaluate(() => window.AM.phone('chat'));
  assert.ok(!(await tab.isVisible()), 'the chat has the screen');
  await page.evaluate(() => window.AM.phone('panes'));
  assert.ok(await tab.isVisible());

  const desk = await t.newPage({ viewport: { width: 1440, height: 900 } });
  await wire(desk);
  assert.equal(await desk.locator('#island-tab').isVisible(), false);
  assert.equal(await desk.locator('#island').isVisible(), false);
  await desk.close();
});

test('called: a tap on the tab, or a swipe in from the edge, brings a small pill: hide, the status, the target, the mic', async () => {
  await call();
  assert.ok(!(await page.locator('#island-tab').isVisible()));
  assert.deepEqual(await buttons(), ['hide', 'aim', 'mic']);
  assert.match(await page.locator('#island .isl-label').textContent(), /^.+ · ready$/);
  const r = await rect('#island');
  assert.ok(r.w < 320 && r.h < 70, `a pill, not a sheet (${r.w}×${r.h})`);
  assert.ok(Math.abs(r.cx - PHONE.width / 2) < 2, 'centred');
  await shot('3-called');
  await press('hide');
  await is('hidden');
  assert.ok(await page.locator('#island-tab').isVisible());

  // From the strip beside the tab: over the pane, away from the tab itself.
  await drag({ x: PHONE.width - 3, y: 300 }, { x: PHONE.width - 80, y: 304 });
  await is('pill');
  await press('hide');
  await is('hidden');
});

test('record, ■, edit, point, ↑: the words and the chip go to the conversation as the composer would send them', async () => {
  await call();
  await press('mic');
  await is('rec');
  await page.waitForSelector('#island .dict-live:not(:empty)');
  assert.equal(await page.locator('#island .dict-live').textContent(), HEARD, 'the words appear as they are heard');
  assert.deepEqual(await buttons(), ['discard', 'aim', 'stop', 'send']);
  const big = await rect('#island');
  assert.ok(big.w >= PHONE.width - 24, 'grown into an editor');
  await shot('4-recording');

  await press('stop');
  await is('edit');
  assert.equal(await page.inputValue('#island-input'), HEARD, '■ leaves the text to edit');
  assert.deepEqual(await buttons(), ['discard', 'aim', 'mic', 'send']);
  assert.deepEqual(sent, [], '■ sends nothing');

  // The target: the panes' own picker, aimed with a finger; what it chose becomes a chip here, not in the tray.
  await press('aim');
  await page.waitForFunction(() => document.body.classList.contains('picking'));
  assert.equal(await page.getAttribute('#island [data-isl=aim]', 'aria-pressed'), 'true');
  const li = await rect(`#view .pane[data-pane="${notes}"] .doc li:nth-child(2)`);
  await tapAt(li.cx, li.cy + AIM);
  await page.waitForSelector('.pickbar');
  const bar = await rect('.pickbar'), isl = await rect('#island');
  assert.ok(bar.bottom <= isl.y, 'the choice waits clear of the island');
  await shot('5-aiming');
  await page.tap('.pickbar [data-use]');
  await page.waitForSelector('#island .isl-chip');
  assert.equal(await page.locator('#island .isl-chip > span').textContent(), 'The blue ketch is the fast one');
  assert.equal(await page.evaluate(() => document.body.classList.contains('picking')), false);
  assert.equal(await page.evaluate(() => document.body.dataset.m), 'panes', 'the pane stays on screen');
  assert.equal(await page.locator('#atts .att.ref').count(), 0, 'the composer\'s tray is left alone');

  // A second one, and × takes one away.
  await press('aim');
  const p1 = await rect(`#view .pane[data-pane="${notes}"] .doc h1`);
  await tapAt(p1.cx, p1.cy + AIM);
  await page.tap('.pickbar [data-use]');
  await until(async () => (await page.locator('#island .isl-chip').count()) === 2, 'two chips');
  await page.tap('#island .isl-chip:nth-child(2) [data-unref]');
  assert.equal(await page.locator('#island .isl-chip').count(), 1);

  // The keyboard, then the mic again: it goes on at the end.
  await page.fill('#island-input', HEARD + '?');
  await press('mic');
  await is('rec');
  await page.waitForSelector('#island .dict-live:not(:empty)');
  await press('stop');
  await is('edit');
  assert.equal(await page.inputValue('#island-input'), `${HEARD}? ${HEARD}`);
  await page.fill('#island-input', 'Check this line');
  await shot('6-editing');

  await press('send');
  await is('work');
  await until(() => sent.length === 1, 'the send');
  assert.equal(sent[0].t, conv);
  assert.equal(sent[0].text, 'Check this line\n\n<pane-ref pane="notes.md" src="' + path.join(t.folder, 'notes.md') + '" at="Field notes" kind="list item">The blue ketch is the fast one</pane-ref>');
  assert.equal(await page.inputValue('#island-input'), '');
  assert.equal(await page.locator('#island .isl-chip').count(), 0);
  // The chat shows it as any message of the composer's.
  assert.equal(await page.locator('#msgs .u .bubble').last().textContent(), 'Check this line');
  assert.equal(await page.locator('#msgs .u').last().locator('.th-ref').count(), 1);
});

test('after a send: "working…" and ■, which interrupts as Esc does; the reply is read aloud under a caption', async () => {
  assert.match(await page.locator('#island .isl-label').textContent(), /working…$/);
  assert.deepEqual(await buttons(), ['hide', 'interrupt']);
  const r = await rect('#island');
  assert.ok(r.w < 320, 'shrunk');
  await status('working');
  await page.waitForSelector('#island .isl-st[data-s="working"]');
  await shot('7-working');
  await press('interrupt');
  await until(() => interrupted.length === 1, 'the interrupt');
  assert.deepEqual(interrupted, [{ t: conv }]);
  await page.waitForSelector('.toast:has-text("Interrupted")');

  // The answer comes. Auto-read is off on this device: what the island asked is read all the same.
  assert.notEqual(await page.evaluate(() => localStorage.autoRead), '1');
  await reply('r1', REPLY);
  await is('talk');
  await until(() => spoken.length === 1, 'the voice');
  assert.equal(spoken[0], REPLY);
  assert.deepEqual(await buttons(), ['quiet']);
  // Two lines, and they follow the voice: what is said grows, the rest waits.
  const cap = await rect('#island .isl-cap');
  assert.ok(cap.h < 42, `two lines (${cap.h}px)`);
  const said = () => page.locator('#island .isl-said').textContent();
  await until(async () => (await said()).length > 10, 'the caption moving');
  const a = (await said()).length;
  await until(async () => (await said()).length > a, 'the caption moving on');
  assert.ok((await page.locator('#island .isl-rest').textContent()).length > 0);
  assert.equal((await said()) + (await page.locator('#island .isl-rest').textContent()), REPLY);
  await shot('8-speaking');

  await press('quiet');
  await is('work'); // the agent is still at it
  await status(null);
  await is('done');
  assert.deepEqual(await buttons(), ['again', 'mic']);
  assert.equal(await said(), REPLY, 'the whole reply, at rest');
  await shot('9-reply');

  // ↻ reads it again; read to its end, it rests again.
  voice = 'short';
  await press('again');
  await until(() => spoken.length === 2, 'the voice again');
  assert.equal(spoken[1], REPLY);
  await is('done');
  voice = 'hold';
});

test('a tap on the caption opens the whole text, to scroll; another closes it', async () => {
  await is('done');
  const small = await rect('#island .isl-cap');
  await page.tap('#island .isl-cap');
  await page.waitForSelector('#island.full');
  const whole = await rect('#island .isl-cap');
  assert.ok(whole.h > small.h * 1.8, `opened (${small.h} → ${whole.h})`);
  assert.equal(await page.locator('#island .isl-cap').evaluate((e) => getComputedStyle(e).overflowY), 'auto');
  assert.ok(await page.locator('#island .isl-who').isVisible());
  assert.deepEqual(await buttons(), ['hide', 'again', 'aim', 'mic']);
  await shot('10-expanded');
  await page.tap('#island .isl-cap');
  await page.waitForFunction(() => !document.querySelector('#island').classList.contains('full'));
  assert.ok(Math.abs((await rect('#island .isl-cap')).h - small.h) < 2);
});

test('↑ during a recording sends it at once; × discards a take, and a draft with its chips', async () => {
  const before = sent.length;
  await press('mic');
  await is('rec');
  await page.waitForSelector('#island .dict-live:not(:empty)');
  await press('send');
  await until(() => sent.length === before + 1, 'the send');
  assert.equal(sent.at(-1).text, HEARD);
  await is('work');
  await status('working');
  await status(null);
  await is('pill'); // the turn is over, and it said nothing

  const asked = heard;
  await press('mic');
  await is('rec');
  await page.waitForSelector('#island .dict-live:not(:empty)');
  await press('discard');
  await is('pill');
  assert.equal(await page.inputValue('#island-input'), '');
  await sleep(300);
  assert.equal(sent.length, before + 1, '× sends nothing');
  assert.ok(heard >= asked, 'and the engine is not asked for a final');

  await press('aim');
  const li = await rect(`#view .pane[data-pane="${notes}"] .doc li:nth-child(1)`);
  await tapAt(li.cx, li.cy + AIM);
  await page.tap('.pickbar [data-use]');
  await is('edit');
  assert.equal(await page.locator('#island [data-isl=send]').isDisabled(), false, 'a chip alone can go');
  await page.fill('#island-input', 'never mind');
  await press('discard');
  await is('pill');
  assert.equal(await page.locator('#island .isl-chip').count(), 0);
  assert.equal(await page.inputValue('#island-input'), '');
  assert.equal(sent.length, before + 1);
});

test('blocked: the island says the agent needs an answer and opens the chat for it', async () => {
  await status('blocked');
  await is('blocked');
  assert.match(await page.locator('#island .isl-label').textContent(), /needs an answer$/);
  assert.deepEqual(await buttons(), ['hide', 'chat']);
  await shot('11-blocked');
  await press('chat');
  await page.waitForFunction(() => document.body.dataset.m === 'chat');
  assert.ok(!(await page.locator('#island').isVisible()));
  await status(null);
  await page.evaluate(() => window.AM.phone('panes'));
  await is('pill');
});

test('dragged by an empty part of it, up and down; the place is this device\'s to keep', async () => {
  const from = await rect('#island'), label = await rect('#island .isl-st');
  await drag({ x: label.cx, y: label.cy }, { x: label.cx, y: label.cy - 300 });
  const to = await rect('#island');
  assert.ok(Math.abs((from.y - to.y) - 300) <= 3, `moved up 300 (${from.y} → ${to.y})`);
  assert.ok(Math.abs(to.x - from.x) < 1, 'and not sideways');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('aimeros.island')).b);
  assert.ok(kept > 300);
  await shot('12-dragged');
  // Not past the top of the pane.
  await drag({ x: label.cx, y: label.cy - 300 }, { x: label.cx, y: 0 });
  const top = await rect('#island'), view = await rect('#view');
  assert.ok(top.y >= view.y + 6, 'it stays in the pane');
  await drag({ x: label.cx, y: top.cy }, { x: label.cx, y: to.cy });

  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await wire(page);
  await call();
  const again = await rect('#island');
  assert.ok(Math.abs(again.y - to.y) <= 3, `where it was left (${to.y} → ${again.y})`);
  await page.evaluate(() => localStorage.removeItem('aimeros.island'));
  await press('hide');
});

test('eight seconds with nothing going on and it is a tab again; never while recording, editing, aiming, expanded, working or speaking', { timeout: 60000 }, async () => {
  // One page for each thing that must keep it, and one with nothing going on, so the wait is one wait.
  const pages = {};
  for (const k of ['rec', 'edit', 'aim', 'full']) {
    const p = pages[k] = await t.newPage();
    await wire(p);
    await call(p);
  }
  await press('mic', pages.rec);
  await is('rec', pages.rec);
  await press('mic', pages.edit);
  await is('rec', pages.edit);
  await pages.edit.waitForSelector('#island .dict-live:not(:empty)');
  await press('stop', pages.edit);
  await is('edit', pages.edit);
  await press('aim', pages.aim);
  await pages.aim.waitForFunction(() => document.body.classList.contains('picking'));
  await pages.full.evaluate(() => { localStorage.autoRead = '1'; });
  voice = 'short';
  await reply('f1', REPLY, pages.full);
  await is('done', pages.full);
  voice = 'hold';
  await pages.full.tap('#island .isl-cap');
  await pages.full.waitForSelector('#island.full');
  // The one with nothing going on is called last: by the time it has gone, the others have waited longer.
  pages.idle = await t.newPage();
  await wire(pages.idle);
  await call(pages.idle);
  const began = Date.now();
  await until(async () => (await face(pages.idle)) === 'hidden', 'the idle island going back to the tab', 12000);
  assert.ok(Date.now() - began > 7000, `not before its time (${Date.now() - began}ms)`);
  assert.ok(await pages.idle.locator('#island-tab').isVisible());
  await sleep(1000);
  assert.equal(await face(pages.rec), 'rec');
  assert.equal(await face(pages.edit), 'edit');
  assert.equal(await face(pages.aim), 'pill');
  assert.ok(await pages.aim.evaluate(() => document.body.classList.contains('picking')));
  assert.equal(await face(pages.full), 'done');
  assert.ok(await pages.full.locator('#island.full').isVisible());
  await shot('13-kept-while-recording', pages.rec);

  // Working, and speaking.
  for (const k of ['rec', 'edit']) await press('discard', pages[k]);
  await pages.aim.tap('#island [data-isl=aim]');
  await pages.full.tap('#island .isl-cap');
  await status('working');
  await is('work', pages.rec);
  await reply('f2', REPLY, pages.full);
  await is('talk', pages.full);
  await sleep(9000);
  assert.equal(await face(pages.rec), 'work');
  assert.equal(await face(pages.full), 'talk');
  await press('quiet', pages.full);
  await status(null);
  for (const p of Object.values(pages)) await p.close();
});

test('the console stayed clean', () => {
  assert.deepEqual(t.errors, []);
});
