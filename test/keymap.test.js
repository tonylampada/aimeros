// Keyboard shortcuts, the part with no DOM (public/next/keymap.js, an ES module the server serves as-is):
// matching a key event, the defaults per platform, how a binding reads, conflicts, the hold logic of
// push-to-talk with a clock of the test's own, and the pure pieces of keyboard navigation.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../public/next/keymap.js'), 'utf8')));

// A keydown as the browser gives it. `mods` is a string of c, a, s, m; AltGr is its own modifier state.
const ev = (code, key, mods = '', extra = {}) => ({
  code, key, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: mods.includes('m'),
  repeat: false, getModifierState: (m) => m === 'AltGraph' && !!extra.altGr, ...extra,
});

test('the platform: a Mac, an iPad with a keyboard, and everything else', async () => {
  const { platformOf } = await load();
  assert.equal(platformOf({ platform: 'MacIntel' }), 'mac');
  assert.equal(platformOf({ platform: 'iPad' }), 'mac');
  assert.equal(platformOf({ userAgentData: { platform: 'macOS' }, platform: '' }), 'mac');
  assert.equal(platformOf({ platform: 'Linux x86_64' }), 'other');
  assert.equal(platformOf({ platform: 'Win32' }), 'other');
  assert.equal(platformOf({ userAgentData: { platform: 'Android' }, platform: 'Linux armv81' }), 'other');
  assert.equal(platformOf(undefined), 'other');
});

test('the defaults are the approved table, on both platforms', async () => {
  const { ACTIONS, effective, label } = await load();
  const shown = (platform) => Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys ? a.shown : label(effective({}, platform)[a.id].binding, platform)]));
  assert.deepEqual(shown('mac'), {
    'voice.ptt': 'Right ⌥', 'voice.read': '⌘⌥R', 'voice.auto': '⌘⌥A', 'nav.switcher': '⌘K', 'nav.prev': '⌘⌥[', 'nav.next': '⌘⌥]',
    'space.prev': '⌘⌥↑', 'space.next': '⌘⌥↓', 'nav.needs': '⌘J', 'conv.new': '⌘⌥N', 'chat.focus': '/', 'chat.interrupt': 'Esc',
    'blocked.pick': '1–9', 'blocked.primary': 'Enter', 'view.toggle': '⌘⌥T', 'view.sidebar': '⌘\\', 'editor.save': '⌘S', 'help.keys': '?',
  });
  assert.deepEqual(shown('other'), {
    'voice.ptt': 'Ctrl+Space', 'voice.read': 'Alt+R', 'voice.auto': 'Alt+A', 'nav.switcher': 'Alt+K', 'nav.prev': 'Alt+[', 'nav.next': 'Alt+]',
    'space.prev': 'Alt+↑', 'space.next': 'Alt+↓', 'nav.needs': 'Alt+J', 'conv.new': 'Alt+N', 'chat.focus': '/', 'chat.interrupt': 'Esc',
    'blocked.pick': '1–9', 'blocked.primary': 'Enter', 'view.toggle': 'Alt+T', 'view.sidebar': 'Alt+\\', 'editor.save': 'Ctrl+S', 'help.keys': '?',
  });
  assert.ok(ACTIONS.find((a) => a.id === 'voice.ptt').hold, 'push-to-talk is the hold shortcut');
  // Out of the box nothing collides and nothing is the browser's.
  const { conflicts } = await load();
  for (const p of ['mac', 'other']) assert.deepEqual(conflicts(effective({}, p), p), {});
});

test('matching is on the physical key and the exact modifiers', async () => {
  const { comboOf, matches } = await load();
  assert.equal(comboOf(ev('KeyK', 'k', 'a')), 'Alt+KeyK');
  assert.equal(comboOf(ev('KeyK', '˚', 'am')), 'Alt+Meta+KeyK', 'a Mac: Option changes the character, not the key');
  assert.equal(comboOf(ev('KeyK', 'K', 'casm')), 'Ctrl+Alt+Shift+Meta+KeyK', 'modifiers in one fixed order');
  assert.equal(comboOf(ev('AltRight', 'Alt', 'a')), 'AltRight', 'a modifier alone is its own code');
  assert.equal(comboOf(ev('AltRight', 'Alt', 'ca')), 'Ctrl+AltRight');
  assert.equal(comboOf(ev('', 'k')), '');
  assert.ok(matches('Alt+KeyK', ev('KeyK', 'k', 'a')));
  assert.ok(!matches('Alt+KeyK', ev('KeyK', 'k', 'ca')), 'Ctrl+Alt+K is another key press');
  assert.ok(!matches('Alt+KeyK', ev('KeyK', 'K', 'as')));
  assert.ok(!matches('Alt+KeyK', ev('KeyK', 'k')), 'a bare k is typing');
  assert.ok(!matches('Alt+KeyK', ev('KeyB', 'b', 'a')), 'Alt+B stays the shell\'s');
  assert.ok(!matches('Ctrl+KeyK', ev('KeyK', 'k', 'a')));
  assert.ok(matches('Ctrl+Space', ev('Space', ' ', 'c')));
  assert.ok(matches('Escape', ev('Escape', 'Escape')));
  assert.ok(!matches('Escape', ev('Escape', 'Escape', 's')));
  assert.ok(!matches(null, ev('KeyK', 'k')) && !matches('', ev('KeyK', 'k')), 'an action that is off matches nothing');
});

test('AltGr types characters and is never a shortcut\'s modifier', async () => {
  const { comboOf, matches } = await load();
  // Linux: the key is AltGraph. Windows: AltGr arrives as Ctrl+Alt with the AltGraph state set.
  assert.equal(comboOf(ev('AltRight', 'AltGraph')), '');
  assert.equal(comboOf(ev('KeyQ', '/', '', { altGr: true })), '');
  assert.equal(comboOf(ev('KeyQ', '/', 'ca', { altGr: true })), '');
  assert.ok(!matches('AltRight', ev('AltRight', 'AltGraph')));
  assert.ok(!matches('Ctrl+Alt+KeyQ', ev('KeyQ', '/', 'ca', { altGr: true })));
});

test('"/" and "?" are matched by the character, wherever the layout puts it', async () => {
  const { matches, plain } = await load();
  assert.ok(matches('key:/', ev('Slash', '/')), 'US');
  assert.ok(matches('key:/', ev('IntlRo', '/')), 'ABNT2: its own key');
  assert.ok(matches('key:/', ev('KeyQ', '/', '', { altGr: true })), 'ABNT2: AltGr+Q');
  assert.ok(matches('key:/', ev('KeyQ', '/', 'ca', { altGr: true })), 'the same on Windows');
  assert.ok(matches('key:?', ev('Slash', '?', 's')), 'Shift is how "?" is typed');
  assert.ok(!matches('key:/', ev('Slash', '/', 'c')) && !matches('key:/', ev('Slash', '/', 'm')) && !matches('key:/', ev('Slash', '÷', 'a')));
  assert.ok(matches('key:1', ev('Digit1', '1')) && matches('key:1', ev('Numpad1', '1')) && matches('key:1', ev('Digit1', '1', 's')), 'a digit, the number pad, AZERTY\'s Shift+&');
  assert.ok(matches('key:Enter', ev('Enter', 'Enter')) && matches('key:Enter', ev('NumpadEnter', 'Enter')));
  assert.ok(!matches('key:Enter', ev('Enter', 'Enter', 's')), 'Shift+Enter is a new line, not Enter');
  // A key that types acts only outside text fields; a command key anywhere.
  for (const b of ['key:/', 'key:?', 'key:1', 'key:Enter', 'KeyK', 'Shift+Slash', 'Space']) assert.ok(plain(b), b);
  for (const b of ['Alt+KeyK', 'Meta+KeyK', 'Ctrl+Space', 'Escape', 'F5', 'Shift+F5', 'AltRight', null]) assert.ok(!plain(b), String(b));
});

test('how a binding reads, and the layout the browser reports', async () => {
  const { label, localize, effective } = await load();
  assert.equal(label('Alt+Meta+KeyT', 'mac'), '⌘⌥T');
  assert.equal(label('Ctrl+Alt+Shift+Meta+KeyT', 'mac'), '⌘⌃⌥⇧T');
  assert.equal(label('Ctrl+Alt+Shift+KeyT', 'other'), 'Ctrl+Alt+Shift+T');
  assert.equal(label('AltRight', 'mac'), 'Right ⌥');
  assert.equal(label('AltRight', 'other'), 'Right Alt');
  assert.equal(label('ControlLeft', 'other'), 'Left Ctrl');
  assert.equal(label('Ctrl+Space', 'other'), 'Ctrl+Space');
  assert.equal(label('Alt+ArrowUp', 'other'), 'Alt+↑');
  assert.equal(label('Alt+Digit3', 'other'), 'Alt+3');
  assert.equal(label('key:?', 'mac'), '?');
  assert.equal(label(null, 'mac'), '');
  // ABNT2: "[" is the key the US layout calls BracketRight, "]" the one it calls Backslash, "\" IntlBackslash.
  const abnt2 = new Map([['BracketLeft', '´'], ['BracketRight', '['], ['Backslash', ']'], ['IntlBackslash', '\\'], ['KeyK', 'k'], ['Semicolon', 'ç']]);
  assert.equal(localize('Alt+BracketLeft', abnt2), 'Alt+BracketRight');
  assert.equal(localize('Alt+BracketRight', abnt2), 'Alt+Backslash');
  assert.equal(localize('Alt+Backslash', abnt2), 'Alt+IntlBackslash');
  assert.equal(localize('Alt+KeyK', abnt2), 'Alt+KeyK');
  assert.equal(localize('Alt+BracketLeft', new Map([['BracketLeft', 'ü']])), 'Alt+BracketLeft', 'no key types "[": the US position stays');
  assert.equal(localize('Alt+BracketLeft', null), 'Alt+BracketLeft');
  const eff = effective({}, 'other', abnt2);
  assert.equal(eff['nav.prev'].binding, 'Alt+BracketRight');
  assert.equal(label(eff['nav.prev'].binding, 'other', abnt2), 'Alt+[', 'and it reads as the key that is pressed');
  assert.equal(label('Alt+Semicolon', 'other', abnt2), 'Alt+Ç');
});

test('this device\'s choices over the defaults: changed, off, reset', async () => {
  const { effective } = await load();
  const eff = effective({ 'nav.switcher': 'Ctrl+KeyP', 'nav.needs': null, 'blocked.pick': null, 'view.toggle': 'Alt+KeyT' }, 'other');
  assert.deepEqual(eff['nav.switcher'], { binding: 'Ctrl+KeyP', keys: null, def: 'Alt+KeyK', custom: true, off: false });
  assert.deepEqual(eff['nav.needs'], { binding: null, keys: null, def: 'Alt+KeyJ', custom: false, off: true });
  assert.equal(eff['blocked.pick'].off, true);
  assert.equal(eff['blocked.pick'].keys, null);
  assert.equal(eff['view.toggle'].custom, false, 'the default, stored, is no change');
  assert.deepEqual(effective(null, 'mac')['nav.switcher'], { binding: 'Meta+KeyK', keys: null, def: 'Meta+KeyK', custom: false, off: false });
  assert.equal(effective({}, 'other')['blocked.pick'].keys.length, 9);
});

test('conflicts: the same keys twice, and keys the browser keeps', async () => {
  const { effective, conflicts, reserved } = await load();
  let c = conflicts(effective({ 'nav.needs': 'Alt+KeyK' }, 'other'), 'other');
  assert.deepEqual(c, { 'nav.switcher': [{ kind: 'same', with: ['nav.needs'] }], 'nav.needs': [{ kind: 'same', with: ['nav.switcher'] }] });
  // Off, it collides with nothing.
  assert.deepEqual(conflicts(effective({ 'nav.needs': 'Alt+KeyK', 'nav.switcher': null }, 'other'), 'other'), {});
  // The same key press spelled two ways: a "1" bound by its key is still the blocked card's 1.
  c = conflicts(effective({ 'view.toggle': 'Digit1', 'conv.new': 'Shift+Slash', 'nav.next': 'NumpadEnter' }, 'other'), 'other');
  assert.deepEqual(c['view.toggle'], [{ kind: 'same', with: ['blocked.pick'] }]);
  assert.deepEqual(c['conv.new'], [{ kind: 'same', with: ['help.keys'] }]);
  assert.deepEqual(c['nav.next'], [{ kind: 'same', with: ['blocked.primary'] }]);
  c = conflicts(effective({ 'conv.new': 'Ctrl+KeyT' }, 'other'), 'other');
  assert.deepEqual(c, { 'conv.new': [{ kind: 'browser' }] });
  for (const k of ['KeyW', 'KeyT', 'KeyN', 'KeyQ', 'KeyL', 'Tab']) {
    assert.ok(reserved('Ctrl+' + k, 'other'), 'Ctrl+' + k);
    assert.ok(reserved('Meta+' + k, 'mac'), '⌘' + k);
  }
  assert.ok(reserved('Ctrl+Shift+KeyT', 'other') && reserved('Shift+Meta+KeyN', 'mac') && reserved('Ctrl+Shift+Tab', 'other') && reserved('Ctrl+Tab', 'mac'));
  for (const [b, p] of [['Ctrl+KeyK', 'other'], ['Alt+KeyT', 'other'], ['Alt+Meta+KeyT', 'mac'], ['Ctrl+KeyT', 'mac'], ['Meta+KeyT', 'other'], ['Ctrl+Alt+KeyT', 'other'], ['key:?', 'mac'], ['Tab', 'other'], [null, 'mac']]) {
    assert.ok(!reserved(b, p), `${b} on ${p}`);
  }
  // On a layout where the W key types something else, it is the letter that counts.
  assert.ok(reserved('Ctrl+KeyZ', 'other', new Map([['KeyZ', 'w']])) && !reserved('Ctrl+KeyW', 'other', new Map([['KeyW', 'z']])));
});

// A clock the test owns: later(fn, ms) → id, never(id), tick(ms) runs what came due.
function clock() {
  let now = 0, n = 0;
  const due = new Map();
  return {
    later: (fn, ms) => { due.set(++n, { fn, at: now + ms }); return n; },
    never: (id) => due.delete(id),
    tick(ms) { now += ms; for (const [id, t] of [...due]) if (t.at <= now) { due.delete(id); t.fn(); } },
    pending: () => due.size,
  };
}
const recorder = () => { const log = []; return { log, start: () => log.push('start'), stop: () => log.push('stop') }; };

test('hold, a key with modifiers (Ctrl+Space): starts at once, a repeat never starts it again, release ends it', async () => {
  const { holder } = await load();
  const r = recorder(), c = clock();
  const h = holder('Ctrl+Space', { ...r, later: c.later, never: c.never });
  assert.equal(h.down(ev('ControlLeft', 'Control', 'c')), false, 'Ctrl alone is nothing yet');
  assert.equal(h.down(ev('Space', ' ', 'c')), true);
  assert.deepEqual(r.log, ['start']);
  assert.equal(h.phase(), 'held');
  for (let i = 0; i < 20; i++) assert.equal(h.down(ev('Space', ' ', 'c', { repeat: true })), true, 'the repeat is swallowed');
  assert.deepEqual(r.log, ['start'], 'and did not start it again');
  // Even a second keydown that does not say it is a repeat.
  assert.equal(h.down(ev('Space', ' ', 'c')), true);
  assert.deepEqual(r.log, ['start']);
  h.up(ev('KeyX', 'x', 'c'));
  assert.deepEqual(r.log, ['start'], 'another key coming up means nothing');
  h.up(ev('Space', ' ', 'c'));
  assert.deepEqual(r.log, ['start', 'stop']);
  h.up(ev('ControlLeft', 'Control'));
  assert.deepEqual(r.log, ['start', 'stop'], 'the rest of the combination coming up does not end it twice');
  // Letting go of the modifier first ends it too.
  h.down(ev('Space', ' ', 'c'));
  h.up(ev('ControlRight', 'Control'));
  assert.deepEqual(r.log, ['start', 'stop', 'start', 'stop']);
  // A repeat with nothing held (the take was ended by something else) is swallowed and starts nothing.
  assert.equal(h.down(ev('Space', ' ', 'c', { repeat: true })), true);
  assert.deepEqual(r.log, ['start', 'stop', 'start', 'stop']);
  // Other keys are not its business.
  assert.equal(h.down(ev('Space', ' ')), false);
  assert.equal(h.down(ev('Space', ' ', 'cs')), false);
  assert.equal(h.down(ev('KeyK', 'k', 'c')), false);
  assert.equal(c.pending(), 0, 'no timer in this kind');
});

test('hold, a modifier alone (Right ⌥): only after 250 ms with no other key', async () => {
  const { holder } = await load();
  const r = recorder(), c = clock();
  const h = holder('AltRight', { ...r, later: c.later, never: c.never });
  const down = () => h.down(ev('AltRight', 'Alt', 'a')), up = () => h.up(ev('AltRight', 'Alt'));

  // Held long enough: it starts at 250 ms, and ends on release.
  assert.equal(down(), false, 'not swallowed: Option is still Option');
  assert.equal(h.phase(), 'armed');
  c.tick(249);
  assert.deepEqual(r.log, []);
  c.tick(1);
  assert.deepEqual(r.log, ['start']);
  assert.equal(h.phase(), 'held');
  assert.equal(h.down(ev('AltRight', 'Alt', 'a', { repeat: true })), true);
  assert.equal(h.down(ev('KeyE', '´', 'a')), false, 'a key typed while recording is left alone');
  assert.deepEqual(r.log, ['start'], 'and does not end the take');
  up();
  assert.deepEqual(r.log, ['start', 'stop']);

  // Option+E within the delay is an accent, not a take.
  down();
  c.tick(100);
  assert.equal(h.down(ev('KeyE', '´', 'a')), false);
  assert.equal(h.phase(), 'idle');
  c.tick(1000);
  up();
  assert.deepEqual(r.log, ['start', 'stop'], 'nothing started');
  assert.equal(c.pending(), 0);

  // A tap shorter than the delay is nothing either.
  down(); c.tick(120); up(); c.tick(1000);
  assert.deepEqual(r.log, ['start', 'stop']);

  // Another modifier down first (⌘ then ⌥, on the way to ⌘⌥T) does not arm it.
  assert.equal(h.down(ev('AltRight', 'Alt', 'am')), false);
  assert.equal(h.phase(), 'idle');
  // The left Option key is another key.
  h.down(ev('AltLeft', 'Alt', 'a')); c.tick(1000);
  assert.deepEqual(r.log, ['start', 'stop']);
  // AltGr sits on the same physical key on Linux and Windows, and types characters.
  assert.equal(h.down(ev('AltRight', 'AltGraph')), false);
  assert.equal(h.down(ev('AltRight', 'Alt', 'ca', { altGr: true })), false);
  assert.equal(h.phase(), 'idle');
  c.tick(1000);
  assert.deepEqual(r.log, ['start', 'stop']);
});

test('hold: the window losing focus ends a take, and calls off one about to start', async () => {
  const { holder } = await load();
  const r = recorder(), c = clock();
  const combo = holder('Ctrl+Space', { ...r, later: c.later, never: c.never });
  combo.down(ev('Space', ' ', 'c'));
  combo.blur();
  assert.deepEqual(r.log, ['start', 'stop']);
  combo.blur();
  combo.up(ev('Space', ' '));
  assert.deepEqual(r.log, ['start', 'stop'], 'the key coming up later, in another window or this one, ends nothing twice');

  const r2 = recorder();
  const bare = holder('AltRight', { ...r2, later: c.later, never: c.never });
  bare.down(ev('AltRight', 'Alt', 'a'));
  c.tick(100);
  bare.blur();
  c.tick(1000);
  assert.deepEqual(r2.log, [], 'armed, then the window went: it never starts');
  bare.down(ev('AltRight', 'Alt', 'a'));
  c.tick(250);
  bare.blur();
  assert.deepEqual(r2.log, ['start', 'stop']);
  // A custom delay.
  const r3 = recorder();
  const slow = holder('AltRight', { ...r3, delay: 600, later: c.later, never: c.never });
  slow.down(ev('AltRight', 'Alt', 'a'));
  c.tick(599); assert.deepEqual(r3.log, []);
  c.tick(1); assert.deepEqual(r3.log, ['start']);
});

test('going round: the next tab or space, wrapping, and nowhere to go', async () => {
  const { step } = await load();
  assert.equal(step(['a', 'b', 'c'], 'a', 1), 'b');
  assert.equal(step(['a', 'b', 'c'], 'c', 1), 'a');
  assert.equal(step(['a', 'b', 'c'], 'a', -1), 'c');
  assert.equal(step(['a', 'b', 'c'], 'zz', 1), 'a', 'not among them: the first');
  assert.equal(step(['a', 'b', 'c'], null, -1), 'c');
  assert.equal(step(['a'], 'a', 1), null);
  assert.equal(step([], 'a', 1), null);
});

test('"next conversation that needs you": blocked first, then unseen replies, never a worker', async () => {
  const { needing } = await load();
  const conv = (address, o = {}) => ({ address, status: 'idle', unseen: null, worker: false, ...o });
  const state = {
    spaces: [
      { id: 's1', convs: [conv('t1'), conv('t2', { unseen: 'done' }), conv('t3', { status: 'blocked', unseen: 'blocked' }), conv('w1', { status: 'blocked', worker: true })] },
      { id: 's2', convs: [conv('t4', { status: 'blocked' }), conv('t5', { unseen: 'error' }), conv('t6', { status: 'working' })] },
    ],
    loose: [conv('t7', { unseen: 'done' })],
  };
  // From anywhere: the first blocked one. Then round the list: t3, t4, then the unseen t2, t5, t7, and back.
  assert.equal(needing(state, 't1'), 't3');
  assert.equal(needing(state, 't3'), 't4');
  assert.equal(needing(state, 't4'), 't2');
  assert.equal(needing(state, 't2'), 't5');
  assert.equal(needing(state, 't5'), 't7');
  assert.equal(needing(state, 't7'), 't3');
  assert.equal(needing(state, null), 't3');
  // Only the one you are on needs you: nowhere to go.
  assert.equal(needing({ spaces: [{ id: 's', convs: [conv('a', { status: 'blocked' }), conv('b')] }], loose: [] }, 'a'), null);
  assert.equal(needing({ spaces: [{ id: 's', convs: [conv('a'), conv('b', { status: 'working' })] }], loose: [] }, 'a'), null);
  assert.equal(needing({ spaces: [{ id: 's', convs: [conv('a'), conv('w', { status: 'blocked', unseen: null, worker: true })] }], loose: [] }, 'a'), null);
});

test('the switcher\'s search: every word, case and accents folded, a name that starts with it first', async () => {
  const { search } = await load();
  const items = ['Faster export Export', 'Review the exporter Review', 'Revisão do código Docs', 'bash Export', 'Export fixes Review'].map((text) => ({ text }));
  const found = (q) => search(items, q).map((i) => i.text);
  assert.deepEqual(found(''), items.map((i) => i.text), 'nothing typed: all of them, in order');
  assert.deepEqual(found('exp'), ['Export fixes Review', 'Faster export Export', 'Review the exporter Review', 'bash Export']);
  assert.deepEqual(found('REV'), ['Review the exporter Review', 'Revisão do código Docs', 'Export fixes Review']);
  assert.deepEqual(found('revisao codigo'), ['Revisão do código Docs']);
  assert.deepEqual(found('export review'), ['Export fixes Review', 'Review the exporter Review']);
  assert.deepEqual(found('ster'), ['Faster export Export'], 'a part in the middle of a word still finds it');
  assert.deepEqual(found('zzz'), []);
  assert.deepEqual(found('a.b('), [], 'punctuation is text, not a pattern');
});
