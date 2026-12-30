// Keyboard shortcuts (docs/internals.md, "Keyboard shortcuts"), in a real browser on a scratch core: the
// switcher, tabs and spaces, "needs you", the blocked card's number keys, Esc, push-to-talk with a stand-in
// dictation server, the "?" list, Settings → Keyboard, what still reaches the terminal, the Mac's keys, a phone.
// Every tab runs a stand-in of the test's own (it prints the bytes it gets, or draws a permission menu):
// nothing here is typed into a shell.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { open, PHONE } = require('./harness');

const ECHO = [process.execPath, path.join(__dirname, '..', 'fixtures', 'keys', 'echo-keys.js')];
const TUI = [process.execPath, path.join(__dirname, '..', 'fixtures', 'blocked', 'fake-tui.js')];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let t, page, A, B, C, a1, a2, b1, c1, heard = 0;
const sel = (p = page) => p.evaluate(() => ({ ...AM.sel }));
const read = async (term) => (await t.hc.call('terminal.read', { terminal: term })).text;
async function until(term, re, ms = 8000) {
  let x;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { x = await read(term); if (re.test(x)) return x; }
  assert.fail(`screen never matched ${re}:\n${x}`);
}
const status = (terminal, s) => t.api('/api/test/status', { terminal, status: s });
// A clean start for each test: nothing open, this device's bindings at their defaults, focus on nothing.
async function at(conv, mode = 'term', p = page) {
  for (const k of ['Space', 'Control', 'AltRight']) await p.keyboard.up(k); // whatever a failed test left held
  await p.evaluate(([c, m]) => {
    if (document.querySelector('#settings')) document.querySelector('#settings [data-dismiss]').click();
    AM.ui.closeOverlays();
    AM.keys.resetAll();
    AM.select({ conv: c, mode: m });
    if (document.activeElement) document.activeElement.blur();
  }, [conv, mode]);
  await p.waitForFunction(([c, m]) => AM.sel.conv === c && AM.sel.mode === m, [conv, mode]);
}
const focusTerminal = async () => { await page.click('#term .xterm-screen'); await page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea')); };
// The dictation stand-in: a tone for a microphone, and a transcriber that always hears "olá".
const VOICE = () => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
    tone.connect(dest); tone.start();
    window.__mics = (window.__mics || 0) + 1;
    return dest.stream;
  };
};
const voice = (url) => page.evaluate(async (u) => {
  await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: u } } }) });
}, url).then(() => page.waitForFunction((u) => AM.keys.active('voice.ptt') === !!u, url));
const recording = (sel) => page.waitForSelector(sel);

test.before(async () => {
  t = await open({ spaces: [{ name: 'Alpha', tabs: 2, argv: ECHO }, { name: 'Beta', tabs: 1, argv: ECHO }, { name: 'Gamma', tabs: 1, argv: TUI }] });
  page = t.page;
  page.setDefaultTimeout(8000);
  [A, B, C] = t.spaces.map((s) => s.id);
  [a1, a2] = t.spaces[0].tabs.map((x) => x.terminal);
  b1 = t.spaces[1].tabs[0].terminal;
  c1 = t.spaces[2].tabs[0].terminal;
  await t.context.addInitScript(VOICE);
  await page.evaluate(VOICE);
  await t.context.route('**/api/stt/transcribe*', (r) => { heard++; return r.fulfill({ json: { text: 'olá' } }); });
  await until(a1, /echo-keys ready/);
});
test.after(async () => { if (t) await t.stop(); });

test('this is Linux: the Alt column, and nothing collides', async () => {
  const k = await page.evaluate(() => ({ platform: AM.keys.platform, labels: Object.fromEntries(AM.keys.actions.map((a) => [a.id, AM.keys.label(a.id)])), bad: AM.keys.conflicts() }));
  assert.equal(k.platform, 'other');
  assert.equal(k.labels['nav.switcher'], 'Alt+K');
  assert.equal(k.labels['voice.ptt'], 'Ctrl+Space');
  assert.equal(k.labels['editor.save'], 'Ctrl+S');
  assert.deepEqual(k.bad, {});
});

test('the switcher: Alt+K, part of a name, Enter jumps; Esc leaves you where you were', async () => {
  await at(a1);
  await focusTerminal(); // from inside the terminal: the shortcut is caught before xterm
  await page.keyboard.press('Alt+KeyK');
  await page.waitForSelector('#switcher input:focus');
  assert.deepEqual(await page.locator('#switcher .swrow .sww').allTextContents(), ['Alpha', 'Alpha', 'Beta', 'Gamma'], 'every conversation, the space you are in first');
  assert.equal(await page.getAttribute('#switcher .swrow.cur', 'data-conv'), a1);
  await page.keyboard.type('bét');
  assert.deepEqual(await page.locator('#switcher .swrow').evaluateAll((rs) => rs.map((r) => r.dataset.conv)), [b1]);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#switcher', { state: 'detached' });
  assert.deepEqual(await sel(), { space: B, conv: b1, mode: 'term' });

  // Arrows move; Alt+K again closes; Esc closes; a click picks.
  await page.keyboard.press('Alt+KeyK');
  await page.waitForSelector('#switcher');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.getAttribute('#switcher .swrow.act', 'data-conv'), a2, 'Beta first, then Alpha\'s two');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#switcher', { state: 'detached' });
  assert.equal((await sel()).conv, b1, 'Esc went nowhere');
  await page.keyboard.press('Alt+KeyK');
  await page.waitForSelector('#switcher');
  await page.keyboard.type('zzzz');
  await page.waitForSelector('#switcher .swnone');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#switcher').count(), 1, 'Enter on nothing does nothing');
  await page.keyboard.press('Alt+KeyK');
  await page.waitForSelector('#switcher', { state: 'detached' });
  await page.keyboard.press('Alt+KeyK');
  await page.click(`#switcher .swrow[data-conv="${a2}"]`);
  assert.deepEqual(await sel(), { space: A, conv: a2, mode: 'term' });
  // The echo program never saw an Alt+K (ESC k).
  assert.doesNotMatch(await read(a1), /got 1b 6b/);
});

test('tabs and spaces: Alt+[ ] and Alt+↑ ↓, round and round, from the terminal too', async () => {
  await at(a1);
  await focusTerminal();
  await page.keyboard.press('Alt+BracketRight');
  assert.equal((await sel()).conv, a2);
  await page.keyboard.press('Alt+BracketRight');
  assert.equal((await sel()).conv, a1, 'past the last tab is the first');
  await page.keyboard.press('Alt+BracketLeft');
  assert.equal((await sel()).conv, a2);
  await page.keyboard.press('Alt+ArrowDown');
  assert.deepEqual(await sel(), { space: B, conv: b1, mode: 'term' });
  await page.keyboard.press('Alt+BracketRight');
  assert.equal((await sel()).conv, b1, 'one tab: nowhere to go');
  await page.keyboard.press('Alt+ArrowDown');
  assert.equal((await sel()).space, C);
  await page.keyboard.press('Alt+ArrowDown');
  assert.equal((await sel()).space, A, 'past the last space is the first');
  await page.keyboard.press('Alt+ArrowUp');
  assert.equal((await sel()).space, C);
  // With the composer focused and words in it: the jump is made and the words stay.
  await at(a1, 'chat');
  await page.fill('#input', 'half a thought');
  await page.keyboard.press('Alt+BracketRight');
  assert.equal((await sel()).conv, a2);
  await page.keyboard.press('Alt+BracketLeft');
  assert.equal((await sel()).conv, a1);
  assert.equal(await page.inputValue('#input'), 'half a thought');
  await at(a1, 'chat');
  await page.fill('#input', ''); // the draft is the conversation's: leave none behind
  for (const term of [a1, a2, b1]) assert.doesNotMatch(await read(term), /got 1b/, 'none of it reached a program');
});

test('Alt+J goes to what needs you: blocked first, and says so when nothing does', async () => {
  await at(a1);
  await page.keyboard.press('Alt+KeyJ');
  await page.waitForSelector('.toast:has-text("Nothing else needs you")');
  assert.equal((await sel()).conv, a1);
  await status(b1, 'blocked');
  await page.waitForFunction((b) => AM.state.spaces.some((s) => s.convs.some((c) => c.address === b && c.status === 'blocked')), b1);
  await page.keyboard.press('Alt+KeyJ');
  assert.deepEqual(await sel(), { space: B, conv: b1, mode: 'chat' }, 'on its chat, where the card is');
  await status(b1, null);
  await page.waitForFunction((b) => AM.state.spaces.every((s) => s.convs.every((c) => c.address !== b || c.status !== 'blocked')), b1);
});

test('Alt+T, Alt+\\, Alt+N, "/" and "?"', async () => {
  await at(a1);
  await focusTerminal();
  await page.keyboard.press('Alt+KeyT');
  assert.equal((await sel()).mode, 'chat');
  await page.waitForSelector('#input:focus');
  // In a field "/" and "?" are text.
  await page.keyboard.type('a/b?');
  assert.equal(await page.inputValue('#input'), 'a/b?');
  assert.equal(await page.locator('#keyhelp').count(), 0);
  await page.fill('#input', '');
  await page.keyboard.press('Alt+KeyT');
  assert.equal((await sel()).mode, 'term');
  await page.waitForFunction(() => document.activeElement.classList.contains('xterm-helper-textarea'));
  // In the terminal too: "/" and "?" go to the program.
  await page.keyboard.type('/?');
  await until(a1, /got 2f[^]*got 3f|got 2f 3f/);
  assert.equal(await page.locator('#keyhelp').count(), 0);

  await page.keyboard.press('Alt+Backslash');
  await page.waitForFunction(() => document.body.classList.contains('sidefold'));
  await page.keyboard.press('Alt+Backslash');
  await page.waitForFunction(() => !document.body.classList.contains('sidefold'));

  await page.keyboard.press('Alt+KeyN');
  await page.waitForSelector('#overlays .tmenu [data-run]:focus');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#overlays .tmenu button')].indexOf(document.activeElement)), 1);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#overlays .tmenu'));

  // Outside a field: "/" focuses the composer (the character is not typed), "?" lists the shortcuts.
  await at(a1, 'chat');
  await page.keyboard.press('/');
  await page.waitForSelector('#input:focus');
  assert.equal(await page.inputValue('#input'), '');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Shift+Slash');
  await page.waitForSelector('#keyhelp');
  const rows = await page.locator('#keyhelp .kr').evaluateAll((rs) => Object.fromEntries(rs.map((r) => [r.dataset.key, r.querySelector('kbd').textContent])));
  assert.equal(rows['nav.switcher'], 'Alt+K');
  assert.equal(rows['blocked.pick'], '1–9');
  assert.equal(rows['help.keys'], '?');
  assert.ok(!('voice.ptt' in rows), 'push-to-talk is not listed without a dictation server');
  // While it is open the other plain keys are not shortcuts.
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement.id), '');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#keyhelp', { state: 'detached' });
  // Its button opens Settings on the Keyboard section.
  await page.keyboard.press('Shift+Slash');
  await page.click('#keyhelp .kset');
  await page.waitForSelector('#settings #keyboard');
  assert.equal(await page.getAttribute('#settings .snav [data-section].on', 'data-section'), 'keyboard');
  // With Settings open the app's shortcuts wait.
  await page.keyboard.press('Alt+KeyK');
  assert.equal(await page.locator('#switcher').count(), 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings', { state: 'detached' });
});

test('keys that are no shortcut still reach the terminal: Ctrl+K, Alt+B, Ctrl+B, Alt+F, Esc', async () => {
  await at(a2);
  await focusTerminal();
  await page.keyboard.press('Control+KeyK');
  await until(a2, /got 0b/);
  await page.keyboard.press('Alt+KeyB');
  await until(a2, /got 1b 62/);
  await page.keyboard.press('Control+KeyB');
  await until(a2, /got 02/);
  await page.keyboard.press('Alt+KeyF');
  await until(a2, /got 1b 66/);
  await page.keyboard.press('Escape');
  await until(a2, /got 1b\s*$/m, 3000);
  // Without a dictation server Ctrl+Space is the terminal's too (NUL, what bash calls set-mark).
  await page.keyboard.press('Control+Space');
  await until(a2, /got 00/);
  assert.deepEqual(t.errors, []);
});

test('the blocked card: a number picks, Enter picks the first, only from a real key outside a field', async () => {
  const card = async () => { await page.waitForSelector('#blocked:not([hidden]) .bo[data-opt="1. Yes"]'); await sleep(450); };
  const ask = async () => {
    await status(c1, null);
    await page.waitForSelector('#blocked', { state: 'hidden' });
    await t.hc.call('terminal.keys', { terminal: c1, keys: ['ctrl+r'] });
    await until(c1, /Do you want to proceed\?[^]*❯ 1\. Yes/);
    await status(c1, 'blocked');
    await card();
  };
  await at(c1, 'chat');
  await ask();
  // A key event a script made is not the user's: it answers nothing.
  await page.evaluate(() => {
    for (const [key, code] of [['2', 'Digit2'], ['Enter', 'Enter']]) window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
  });
  await sleep(400);
  assert.match(await read(c1), /❯ 1\. Yes/, 'nothing was picked');
  // Nor does a digit typed in the card's own field.
  await page.click('#blocked form.bf textarea');
  await page.keyboard.type('2 or 3');
  assert.equal(await page.inputValue('#blocked form.bf textarea'), '2 or 3');
  assert.match(await read(c1), /❯ 1\. Yes/);
  await page.fill('#blocked form.bf textarea', '');
  await page.evaluate(() => document.activeElement.blur());
  // A digit with a modifier is another key.
  await page.keyboard.press('Alt+Digit2');
  await sleep(200);
  assert.match(await read(c1), /❯ 1\. Yes/);
  // 2, pressed.
  await page.keyboard.press('Digit2');
  await until(c1, /picked: 2\. Yes, and don't ask again for npm test/);

  await ask();
  // The option that takes words: its number puts the cursor in its field.
  await page.keyboard.press('Digit3');
  await page.waitForSelector('#blocked form.bf textarea:focus');
  assert.equal(await page.inputValue('#blocked form.bf textarea'), '', 'the digit is not typed into it');
  await page.evaluate(() => document.activeElement.blur());
  // A number the card does not have does nothing.
  await page.keyboard.press('Digit7');
  await sleep(200);
  assert.match(await read(c1), /❯ 1\. Yes/);
  await page.keyboard.press('Enter');
  await until(c1, /picked: 1\. Yes/);

  // In the terminal the keys are the program's own, card or no card.
  await ask();
  await page.evaluate(() => AM.select({ mode: 'term' }));
  await focusTerminal();
  await page.keyboard.press('ArrowDown');
  await until(c1, /❯ 2\. Yes, and/);
  await status(c1, null);
  assert.deepEqual(t.errors, []);
});

test('Esc in the chat interrupts an agent that is working, and only then', async () => {
  await at(a2, 'chat');
  const before = (await read(a2)).match(/got 1b\s*$/gm).length;
  // At rest Esc is nobody's.
  await page.keyboard.press('Escape');
  await sleep(400);
  assert.equal((await read(a2)).match(/got 1b\s*$/gm).length, before);
  await status(a2, 'working');
  await page.waitForFunction((c) => AM.state.spaces.some((s) => s.convs.some((x) => x.address === c && x.status === 'working')), a2);
  // From the composer, with words in it: they stay.
  await page.fill('#input', 'wait');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.toast:has-text("Interrupted")');
  await page.waitForFunction(() => true);
  for (const end = Date.now() + 5000; Date.now() < end && (await read(a2)).match(/got 1b\s*$/gm).length === before; await sleep(100));
  assert.equal((await read(a2)).match(/got 1b\s*$/gm).length, before + 1, 'one Esc reached the agent');
  assert.equal(await page.inputValue('#input'), 'wait');
  // A second press right after is not a second Esc at the agent's prompt.
  await page.keyboard.press('Escape');
  await sleep(500);
  assert.equal((await read(a2)).match(/got 1b\s*$/gm).length, before + 1);
  // With something open, Esc closes that and no more.
  await sleep(1200);
  await page.keyboard.press('Alt+KeyK');
  await page.waitForSelector('#switcher');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#switcher', { state: 'detached' });
  await sleep(400);
  assert.equal((await read(a2)).match(/got 1b\s*$/gm).length, before + 1);
  await page.fill('#input', '');
  await status(a2, null);
  // The server says no for one that is not working, whoever asks.
  const r = await page.evaluate(async (c) => { const x = await fetch('/api/interrupt', { method: 'POST', body: JSON.stringify({ t: c }) }); return [x.status, (await x.json()).error]; }, a2);
  assert.equal(r[0], 409);
  assert.match(r[1], /not in the middle of a turn/);
  assert.equal((await page.evaluate(async () => (await fetch('/api/interrupt', { method: 'POST', body: JSON.stringify({ t: 't999' }) })).status)), 404);
  // Those two refusals are what the browser logged; nothing else.
  assert.deepEqual(t.errors.filter((e) => !/status of 40[49]/.test(e)), []);
  t.errors.length = 0;
});

test('push-to-talk in the composer: held it records, released the words land at the cursor, unsent', async () => {
  await at(a1, 'chat');
  await voice('http://localhost:8878');
  heard = 0;
  let sent = 0;
  const count = (r) => { sent++; return r.continue(); };
  await page.route('**/api/send*', count);
  await page.fill('#input', 'um dois');
  await page.locator('#input').evaluate((el) => { el.focus(); el.setSelectionRange(2, 2); });
  const mics = await page.evaluate(() => window.__mics || 0);
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await page.waitForSelector('.dict-live:not(:empty)');
  // The key repeats while it is held: one take, not many.
  for (let i = 0; i < 8; i++) { await page.keyboard.down('Space'); await sleep(30); }
  assert.equal(await page.evaluate(() => window.__mics), mics + 1, 'the microphone was opened once');
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await page.waitForSelector('.dict-landed');
  assert.equal(await page.inputValue('#input'), 'um olá dois', 'at the cursor, and the space bar typed nothing');
  await sleep(300);
  assert.equal(sent, 0, 'not sent');
  assert.equal(await page.evaluate(() => window.__mics), mics + 1);

  // Esc while holding throws the take away; letting go afterwards lands nothing.
  await page.waitForSelector('.dict-landed', { state: 'detached', timeout: 2500 }).catch(() => {});
  const was = heard;
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await page.waitForSelector('.dict-live:not(:empty)');
  await page.keyboard.press('Escape');
  await sleep(200);
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await sleep(600);
  assert.equal(await page.inputValue('#input'), 'um olá dois');
  assert.equal(await page.evaluate(() => !!AM.keys && document.querySelector('#mic').classList.contains('on')), false, 'the mic is at rest');

  // The window losing focus ends the take as letting go does.
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await page.waitForSelector('.dict-live:not(:empty)');
  const n = heard;
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForFunction(() => /olá.*olá/.test(document.querySelector('#input').value));
  assert.ok(heard > n, 'it was finished, not left running');
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await sleep(300);
  assert.equal(sent, 0);
  assert.ok(heard >= was);
  await page.unroute('**/api/send*', count);
  await page.fill('#input', '');
  assert.deepEqual(t.errors, []);
});

test('push-to-talk in the terminal: the words land in its input line', async () => {
  await at(a1, 'term');
  await voice('http://localhost:8878');
  await focusTerminal();
  const screen = await read(a1);
  assert.ok(await page.isHidden('#tline'), 'the line is closed to begin with');
  await page.keyboard.down('Control');
  await page.keyboard.down('Space');
  await page.waitForSelector('#tline:not([hidden])');
  await page.waitForSelector('#tmic.on');
  await sleep(900); // the take is open and has heard something
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await page.keyboard.up('Control');
  await page.waitForFunction(() => document.querySelector('#tinput').value === 'olá');
  await page.waitForFunction(() => !document.querySelector('#tmic').classList.contains('on'));
  assert.equal(await read(a1), screen, 'nothing went to the program: not the words, not a Ctrl+Space');
  // With no dictation server the shortcut is not there: Settings says so, the "?" list leaves it out.
  await page.evaluate(() => { document.querySelector('#tinput').value = ''; });
  await voice('');
  assert.equal(await page.evaluate(() => AM.keys.active('voice.ptt')), false);
  await page.evaluate(() => AM.emit('settings.open', { section: 'keyboard' }));
  await page.waitForSelector('#keyboard [data-action="voice.ptt"] .kneed');
  await voice('http://localhost:8878');
  await page.waitForSelector('#keyboard [data-action="voice.ptt"] .kneed', { state: 'detached' });
  await page.click('#settings [data-dismiss]');
  await voice('');
});

test('in the terminal Shift+Enter is a new line (ESC CR), and Enter alone is still CR', async () => {
  await at(a1, 'term');
  await focusTerminal();
  await page.evaluate(() => {
    window.__in = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) { try { const m = JSON.parse(d); if (m.type === 'in') window.__in.push(m.data); } catch {} return send.call(this, d); };
  });
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__in.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.__in), ['\x1b\r', '\r']);
});

test('Settings → Keyboard: change, the conflict warnings, disable, reset; kept on this device', async () => {
  await at(a1);
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="keyboard"]');
  const row = (id) => `#keyboard [data-action="${id}"]`;
  const keys = (id) => page.textContent(`${row(id)} .kkeys`);
  // Every action has its row and its three buttons (the card's fixed 1–9 has no Change).
  const ids = await page.evaluate(() => AM.keys.actions.map((a) => a.id));
  assert.deepEqual(await page.locator('#keyboard [data-action]').evaluateAll((rs) => rs.map((r) => r.dataset.action)), ids);
  assert.equal(await page.locator('#keyboard [data-change]').count(), ids.length - 1);
  assert.equal(await page.locator(`${row('blocked.pick')} [data-change]`).count(), 0);
  assert.equal(await page.locator('#keyboard [data-reset]').count(), ids.length);
  assert.equal(await page.locator('#keyboard [data-disable]').count(), ids.length);
  assert.equal(await keys('nav.switcher'), 'Alt+K');
  assert.match(await keys('voice.ptt'), /hold\s+Ctrl\+Space/);
  assert.ok(await page.isDisabled(`${row('nav.switcher')} [data-reset]`), 'nothing to reset yet');
  assert.equal(await page.locator('#keyboard .kwarn').count(), 0);

  // Change: press the new combination. Esc calls it off, and does not close Settings.
  await page.click(`${row('nav.switcher')} [data-change]`);
  await page.waitForSelector(`${row('nav.switcher')} .kask`);
  await page.keyboard.press('Escape');
  await page.waitForSelector(`${row('nav.switcher')} .kask`, { state: 'detached' });
  assert.equal(await page.locator('#settings').count(), 1);
  assert.equal(await keys('nav.switcher'), 'Alt+K');
  await page.click(`${row('nav.switcher')} [data-change]`);
  await page.keyboard.press('Control+KeyP');
  await page.waitForFunction(() => document.querySelector('#keyboard [data-action="nav.switcher"] .kkeys').textContent === 'Ctrl+P');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('aimeros.keys'))), { 'nav.switcher': 'Ctrl+KeyP' });
  assert.ok(await page.isEnabled(`${row('nav.switcher')} [data-reset]`));

  // The same keys on a second action: both rows say so.
  await page.click(`${row('nav.needs')} [data-change]`);
  await page.keyboard.press('Control+KeyP');
  await page.waitForSelector(`${row('nav.needs')} [data-warn="same"]`);
  assert.match(await page.textContent(`${row('nav.needs')} [data-warn="same"]`), /Quick conversation switcher/);
  assert.match(await page.textContent(`${row('nav.switcher')} [data-warn="same"]`), /Next conversation that needs you/);
  // Keys the browser keeps: a warning of its own.
  await page.click(`${row('nav.needs')} [data-change]`);
  await page.keyboard.press('Control+KeyT');
  await page.waitForSelector(`${row('nav.needs')} [data-warn="browser"]`);
  assert.match(await page.textContent(`${row('nav.needs')} [data-warn="browser"]`), /Ctrl\+T/);
  assert.equal(await page.locator('#keyboard [data-warn="same"]').count(), 0);
  // A hold shortcut can be one modifier on its own.
  await page.click(`${row('voice.ptt')} [data-change]`);
  await page.keyboard.press('ControlRight');
  await page.waitForFunction(() => /Right Ctrl/.test(document.querySelector('#keyboard [data-action="voice.ptt"] .kkeys').textContent));
  // Disable, and reset.
  await page.click(`${row('view.toggle')} [data-disable]`);
  assert.equal(await keys('view.toggle'), 'Off');
  await page.click(`${row('nav.needs')} [data-reset]`);
  assert.equal(await keys('nav.needs'), 'Alt+J');
  assert.equal(await page.locator('#keyboard .kwarn').count(), 0);
  await page.click(`${row('voice.ptt')} [data-reset]`);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('aimeros.keys'))), { 'nav.switcher': 'Ctrl+KeyP', 'view.toggle': null });
  await page.click('#settings [data-dismiss]');
  await page.waitForSelector('#settings', { state: 'detached' });

  // It holds after a reload, and it is what the keys now do.
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate((c) => AM.select({ conv: c, mode: 'term' }), a1);
  await focusTerminal();
  await page.keyboard.press('Control+KeyP');
  await page.waitForSelector('#switcher');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#switcher', { state: 'detached' });
  // The old keys, and the keys of what was disabled, are the terminal's again.
  await focusTerminal();
  await page.keyboard.press('Alt+KeyK');
  await until(a1, /got 1b 6b/);
  await page.keyboard.press('Alt+KeyT');
  await until(a1, /got 1b 74/);
  assert.equal((await sel()).mode, 'term');
  assert.equal(await page.locator('#switcher').count(), 0);
  // The "?" list shows what is on now.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Shift+Slash');
  const rows = await page.locator('#keyhelp .kr').evaluateAll((rs) => Object.fromEntries(rs.map((r) => [r.dataset.key, r.querySelector('kbd').textContent])));
  assert.equal(rows['nav.switcher'], 'Ctrl+P');
  assert.ok(!('view.toggle' in rows));
  await page.keyboard.press('Escape');

  // Reset all.
  await page.evaluate(() => AM.emit('settings.open', { section: 'keyboard' }));
  await page.click('#keyboard [data-reset-all]');
  assert.equal(await keys('nav.switcher'), 'Alt+K');
  assert.equal(await keys('view.toggle'), 'Alt+T');
  assert.equal(await page.evaluate(() => localStorage.getItem('aimeros.keys')), null, 'nothing of this device\'s own is left');
  assert.ok(await page.isDisabled('#keyboard [data-reset-all]'));
  await page.click('#settings [data-dismiss]');
  assert.deepEqual(t.errors, []);
});

test('a Mac: ⌘K, ⌘⌥], and push-to-talk on Right ⌥ held a quarter of a second', async () => {
  const mac = await t.browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await t.pair(mac);
    await mac.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
      if (navigator.userAgentData) Object.defineProperty(navigator, 'userAgentData', { get: () => ({ platform: 'macOS' }) });
    });
    await mac.addInitScript(VOICE);
    let got = 0;
    await mac.route('**/api/stt/transcribe*', (r) => { got++; return r.fulfill({ json: { text: 'olá' } }); });
    const p = await mac.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.setDefaultTimeout(8000);
    await p.goto(t.url);
    await p.waitForSelector('body[data-ready="1"]');
    await at(a1, 'chat', p);
    const k = await p.evaluate(() => ({ platform: AM.keys.platform, labels: Object.fromEntries(AM.keys.actions.map((a) => [a.id, AM.keys.label(a.id)])) }));
    assert.equal(k.platform, 'mac');
    assert.equal(k.labels['nav.switcher'], '⌘K');
    assert.equal(k.labels['voice.ptt'], 'Right ⌥');
    assert.equal(k.labels['view.toggle'], '⌘⌥T');
    await p.keyboard.press('Meta+KeyK');
    await p.waitForSelector('#switcher');
    await p.keyboard.press('Escape');
    // The other platform's keys are not this one's.
    await p.keyboard.press('Alt+KeyK');
    assert.equal(await p.locator('#switcher').count(), 0);
    await p.keyboard.press('Alt+Meta+BracketRight');
    assert.equal((await sel(p)).conv, a2);
    await p.keyboard.press('Alt+Meta+BracketLeft');
    assert.equal((await sel(p)).conv, a1);
    await p.keyboard.press('Alt+Meta+ArrowDown');
    assert.equal((await sel(p)).space, B);
    await p.keyboard.press('Alt+Meta+ArrowUp');
    assert.equal((await sel(p)).space, A);
    await p.keyboard.press('Meta+Backslash');
    await p.waitForFunction(() => document.body.classList.contains('sidefold'));
    await p.keyboard.press('Meta+Backslash');
    assert.equal((await sel(p)).mode, 'term', 'a tab reached by the keys opens as it does by a click');
    await p.keyboard.press('Alt+Meta+KeyT');
    assert.equal((await sel(p)).mode, 'chat');
    await p.keyboard.press('Alt+Meta+KeyT');
    assert.equal((await sel(p)).mode, 'term');
    await p.keyboard.press('Alt+Meta+KeyT');

    await p.evaluate(async () => { await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: 'http://localhost:8878' } } }) }); });
    await p.waitForFunction(() => AM.keys.active('voice.ptt'));
    await p.fill('#input', 'um dois');
    await p.locator('#input').evaluate((el) => { el.focus(); el.setSelectionRange(2, 2); });
    // Option+E, the accent: Right ⌥ and another key inside the quarter second. No take.
    await p.keyboard.down('AltRight');
    await sleep(60);
    await p.keyboard.press('KeyE');
    await sleep(500);
    await p.keyboard.up('AltRight');
    assert.equal(await p.evaluate(() => window.__mics || 0), 0, 'the microphone was never opened');
    // A tap is nothing either.
    await p.keyboard.down('AltRight'); await sleep(80); await p.keyboard.up('AltRight');
    await sleep(400);
    assert.equal(await p.evaluate(() => window.__mics || 0), 0);
    // The left Option key is not push-to-talk.
    await p.keyboard.down('AltLeft'); await sleep(450); await p.keyboard.up('AltLeft');
    assert.equal(await p.evaluate(() => window.__mics || 0), 0);
    // Held: it records, and letting go lands the words.
    await p.locator('#input').evaluate((el) => { el.value = 'um dois'; el.focus(); el.setSelectionRange(2, 2); });
    await p.keyboard.down('AltRight');
    await p.waitForSelector('.dict-live:not(:empty)');
    await p.keyboard.up('AltRight');
    await p.waitForSelector('.dict-landed');
    assert.equal(await p.inputValue('#input'), 'um olá dois');
    assert.equal(await p.evaluate(() => window.__mics), 1);
    assert.ok(got >= 1);
    assert.deepEqual(errors, []);
  } finally {
    await page.evaluate(async () => { await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: '' } } }) }); });
    await mac.close();
  }
});

test('a phone is as it was: its keys type, its bar is there, nothing of this shows', async () => {
  const p = await t.newPage({ viewport: PHONE });
  try {
    await p.evaluate((c) => AM.select({ conv: c, mode: 'chat' }), a1);
    await p.waitForSelector('#input', { state: 'visible' });
    await p.tap('#input');
    await p.keyboard.type('1/2? ok');
    assert.equal(await p.inputValue('#input'), '1/2? ok');
    assert.equal(await p.locator('#switcher, #keyhelp').count(), 0);
    await p.fill('#input', '');
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('aimeros.keys') || '{}')), {});
    assert.deepEqual(t.errors, []);
  } finally { await p.context().close(); }
});
