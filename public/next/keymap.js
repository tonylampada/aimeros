// Keyboard shortcuts, the part with no DOM in it (docs/internals.md, "Keyboard shortcuts"): the actions and
// their defaults per platform, how a key event is matched, how a binding reads, which bindings collide, the hold
// logic of push-to-talk, and the pure pieces of keyboard navigation. keys.js is the runtime on top of it.
// It imports nothing, so test/keymap.test.js loads it as it is.

// A binding is a string.
//   "Alt+KeyK"    modifiers in the order Ctrl, Alt, Shift, Meta, then KeyboardEvent.code: the physical key, so
//                 it holds on a Mac, where Option changes the character a key types.
//   "AltRight"    a modifier key on its own, for a hold shortcut.
//   "key:/"       the character typed, whatever key it sits on: "/" and "?" are on other keys (or behind AltGr)
//                 on other layouts. Shift is not looked at for a character; no Ctrl, Alt or Meta.
export const MOD_CODE = /^(Control|Alt|Shift|Meta|OS)(Left|Right)$/;
const MOD_OF = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Meta', OS: 'Meta' };
const modOf = (code) => { const m = MOD_CODE.exec(code || ''); return m ? MOD_OF[m[1]] : null; };

// The Mac column is also an iPad's with a keyboard (it says MacIntel, or iPad).
export function platformOf(nav) {
  const n = nav || {};
  const p = String((n.userAgentData && n.userAgentData.platform) || n.platform || '');
  return /mac|iphone|ipad|ipod/i.test(p) ? 'mac' : 'other';
}

// Every action, in the order Settings and the "?" list show them. `mac` and `other` are the defaults.
// hold: acts while held (push-to-talk). keys: a fixed set, which can be turned off but not changed.
// trusted: only a key the user really pressed counts, never an event a script made.
export const ACTIONS = [
  { id: 'voice.ptt', group: 'Voice', label: 'Push-to-talk', hold: true, mac: 'AltRight', other: 'Ctrl+Space',
    note: 'Hold to dictate, release to put the words at the cursor. Nothing is sent. Esc discards.' },
  { id: 'voice.read', group: 'Voice', label: 'Read the last reply aloud', mac: 'Alt+Meta+KeyR', other: 'Alt+KeyR', note: 'Again stops it.' },
  { id: 'voice.auto', group: 'Voice', label: 'Auto-read on/off', mac: 'Alt+Meta+KeyA', other: 'Alt+KeyA' },
  { id: 'nav.switcher', group: 'Go to', label: 'Quick conversation switcher', mac: 'Meta+KeyK', other: 'Alt+KeyK', note: 'Type part of a name, Enter jumps.' },
  { id: 'nav.prev', group: 'Go to', label: 'Previous conversation', mac: 'Alt+Meta+BracketLeft', other: 'Alt+BracketLeft', note: 'The tab to the left.' },
  { id: 'nav.next', group: 'Go to', label: 'Next conversation', mac: 'Alt+Meta+BracketRight', other: 'Alt+BracketRight', note: 'The tab to the right.' },
  { id: 'space.prev', group: 'Go to', label: 'Previous space', mac: 'Alt+Meta+ArrowUp', other: 'Alt+ArrowUp' },
  { id: 'space.next', group: 'Go to', label: 'Next space', mac: 'Alt+Meta+ArrowDown', other: 'Alt+ArrowDown' },
  { id: 'nav.needs', group: 'Go to', label: 'Next conversation that needs you', mac: 'Meta+KeyJ', other: 'Alt+KeyJ', note: 'Blocked ones first, then unseen replies.' },
  { id: 'conv.new', group: 'Go to', label: 'New conversation in the space', mac: 'Alt+Meta+KeyN', other: 'Alt+KeyN' },
  { id: 'chat.focus', group: 'Conversation', label: 'Focus the composer', mac: 'key:/', other: 'key:/', note: 'Not while typing in a field.' },
  { id: 'chat.interrupt', group: 'Conversation', label: 'Interrupt the agent', mac: 'Escape', other: 'Escape',
    note: 'In chat. A recording is discarded first, then a reply being read aloud stops, then the agent.' },
  { id: 'blocked.pick', group: 'Conversation', label: 'Blocked card: pick an option', keys: ['key:1', 'key:2', 'key:3', 'key:4', 'key:5', 'key:6', 'key:7', 'key:8', 'key:9'], shown: '1–9', trusted: true,
    note: 'Only while the card shows and you are not typing in a field.' },
  { id: 'blocked.primary', group: 'Conversation', label: 'Blocked card: pick the highlighted option', mac: 'key:Enter', other: 'key:Enter', trusted: true },
  { id: 'view.toggle', group: 'Window', label: 'Toggle chat ↔ terminal', mac: 'Alt+Meta+KeyT', other: 'Alt+KeyT' },
  { id: 'view.sidebar', group: 'Window', label: 'Toggle sidebar', mac: 'Meta+Backslash', other: 'Alt+Backslash' },
  { id: 'editor.save', group: 'Window', label: 'Save in the editor', mac: 'Meta+KeyS', other: 'Ctrl+KeyS' },
  { id: 'help.keys', group: 'Window', label: 'Shortcut list', mac: 'key:?', other: 'key:?', note: 'Not while typing in a field.' },
];
export const actionOf = (id) => ACTIONS.find((a) => a.id === id) || null;

// AltGr types characters ("/", "?" and "°" on ABNT2): never a shortcut's modifier.
const altGr = (e) => e.key === 'AltGraph' || !!(e.getModifierState && e.getModifierState('AltGraph'));

// The binding a keydown stands for, "" when it stands for none. A modifier key on its own is its code alone.
export function comboOf(e) {
  const code = e.code || '';
  if (!code || code === 'Unidentified' || altGr(e)) return '';
  const own = modOf(code), m = [];
  if (e.ctrlKey && own !== 'Ctrl') m.push('Ctrl');
  if (e.altKey && own !== 'Alt') m.push('Alt');
  if (e.shiftKey && own !== 'Shift') m.push('Shift');
  if (e.metaKey && own !== 'Meta') m.push('Meta');
  return [...m, code].join('+');
}

export function matches(binding, e) {
  if (!binding) return false;
  if (!binding.startsWith('key:')) return comboOf(e) === binding;
  const key = binding.slice(4);
  if (e.key !== key || e.metaKey) return false;
  if (key.length > 1) return !e.ctrlKey && !e.altKey && !e.shiftKey; // a named key: Enter is not Shift+Enter
  return altGr(e) || (!e.ctrlKey && !e.altKey);
}

// A key that types: such a binding acts only outside text fields, whatever the action. Escape and the
// function keys type nothing, and anything with Ctrl, Alt or Meta is a command.
export function plain(binding) {
  if (!binding) return false;
  if (binding.startsWith('key:')) return true;
  const parts = binding.split('+'), code = parts.pop();
  if (parts.some((m) => m !== 'Shift')) return false;
  return !MOD_CODE.test(code) && code !== 'Escape' && !/^F\d+$/.test(code);
}

// ---------- the keyboard's layout ----------
// The punctuation defaults are named by the US key ("BracketLeft" is "["). On another layout the key that types
// that character is used instead, when the browser says which it is (navigator.keyboard.getLayoutMap(), Chrome):
// on ABNT2 "[" is the key the US layout calls BracketRight. `layout` is that map, or null.
const US = { BracketLeft: '[', BracketRight: ']', Backslash: '\\' };
export function localize(binding, layout) {
  if (!binding || !layout || binding.startsWith('key:')) return binding;
  const parts = binding.split('+'), code = parts.pop(), ch = US[code];
  if (!ch || layout.get(code) === ch) return binding;
  for (const [c, v] of layout) if (v === ch) return [...parts, c].join('+');
  return binding;
}

// ---------- how a binding reads ----------
const NAMES = {
  Escape: 'Esc', Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Tab: 'Tab', Backspace: '⌫', Delete: 'Del',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'",
  Backquote: '`', Minus: '-', Equal: '=', IntlBackslash: '\\', IntlRo: '/', IntlYen: '¥',
};
const MAC = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' };
const MAC_ORDER = ['Meta', 'Ctrl', 'Alt', 'Shift']; // ⌘⌥T, as the Mac's own menus write it
function keyName(code, layout) {
  const typed = layout && layout.get(code);
  if (typed && typed.trim()) return typed.length === 1 ? typed.toUpperCase() : typed;
  if (NAMES[code]) return NAMES[code];
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit(\d)$/.exec(code))) return m[1];
  if ((m = /^Numpad(.+)$/.exec(code))) return 'Num ' + m[1];
  return code;
}
// "⌘⌥K" on a Mac, "Alt+K" elsewhere; a modifier alone is "Right ⌥" or "Right Alt".
export function label(binding, platform, layout) {
  if (!binding) return '';
  if (binding.startsWith('key:')) return binding.slice(4);
  const mac = platform === 'mac', word = (m) => (mac ? MAC[m] : m);
  const parts = binding.split('+'), code = parts.pop();
  const own = MOD_CODE.exec(code);
  const key = own ? `${own[2]} ${word(MOD_OF[own[1]])}` : keyName(code, layout);
  if (!parts.length) return key;
  if (mac) return MAC_ORDER.filter((m) => parts.includes(m)).map(word).join('') + key;
  return [...parts, key].join('+');
}

// ---------- bindings in effect, and what collides ----------
// `stored` is this device's own choices, {id: binding} with null for "off"; an action it does not name has its
// platform's default. → {id: {binding, def, custom, off}}; a fixed set has `binding: null` and its `keys`.
export function effective(stored, platform, layout) {
  const out = {};
  for (const a of ACTIONS) {
    const def = a.keys ? null : localize(a[platform === 'mac' ? 'mac' : 'other'], layout);
    const has = stored && Object.prototype.hasOwnProperty.call(stored, a.id);
    const mine = has ? stored[a.id] : undefined;
    const off = mine === null;
    const custom = !a.keys && typeof mine === 'string' && mine !== def;
    out[a.id] = { binding: off ? null : a.keys ? null : (custom ? mine : def), keys: a.keys && !off ? a.keys : null, def, custom, off };
  }
  return out;
}

// What the browser keeps for itself: Ctrl/⌘ with W, T, N, Q or L (Shift or not), and Tab with Ctrl or ⌘.
// A page never sees those keys, so a shortcut on them would do the browser's thing instead.
export function reserved(binding, platform, layout) {
  if (!binding || binding.startsWith('key:')) return false;
  const parts = binding.split('+'), code = parts.pop(), has = (m) => parts.includes(m);
  if (has('Alt')) return false;
  if (code === 'Tab') return has('Ctrl') || has('Meta');
  const main = platform === 'mac' ? 'Meta' : 'Ctrl', other = platform === 'mac' ? 'Ctrl' : 'Meta';
  if (!has(main) || has(other)) return false;
  const typed = layout && layout.get(code);
  const letter = typed && /^[a-z]$/i.test(typed) ? typed.toUpperCase() : (/^Key([A-Z])$/.exec(code) || [])[1];
  return ['W', 'T', 'N', 'Q', 'L'].includes(letter);
}

// Two spellings of one key press: "Digit1" and "key:1", "Shift+Slash" and "key:?" on a US keyboard.
const PLAIN_US = { Slash: '/', 'Shift+Slash': '?', Enter: 'Enter', NumpadEnter: 'Enter' };
function canon(binding) {
  if (PLAIN_US[binding]) return 'key:' + PLAIN_US[binding];
  const m = /^(?:Digit|Numpad)(\d)$/.exec(binding);
  return m ? 'key:' + m[1] : binding;
}
// → {id: [{kind: "same", with: [ids]} | {kind: "browser"}]}, only for the actions that have something to say.
export function conflicts(eff, platform, layout) {
  const by = new Map();
  for (const a of ACTIONS) {
    const e = eff[a.id];
    if (!e || e.off) continue;
    for (const b of e.keys || [e.binding]) { if (!b) continue; const k = canon(b); by.set(k, [...(by.get(k) || []), a.id]); }
  }
  const out = {};
  for (const a of ACTIONS) {
    const e = eff[a.id], list = [];
    if (!e || e.off) continue;
    const others = new Set();
    for (const b of e.keys || [e.binding]) for (const id of (b && by.get(canon(b))) || []) if (id !== a.id) others.add(id);
    if (others.size) list.push({ kind: 'same', with: [...others] });
    if (e.binding && reserved(e.binding, platform, layout)) list.push({ kind: 'browser' });
    if (list.length) out[a.id] = list;
  }
  return out;
}

// ---------- hold ----------
// The hold logic of a hold shortcut, apart from the DOM so a test can drive it with a clock of its own.
// A binding with a key ("Ctrl+Space") starts at once. A modifier alone ("AltRight") starts only when `delay` ms
// pass with no other key, so Option+key still types its accent. A repeat of the held key never starts it again.
// It ends when the key, or a modifier of the combination, comes up, or when blur() says the window lost focus.
// down(e) → true when the event is the shortcut's own and nothing else should see it.
export function holder(binding, { start, stop, delay = 250, later = setTimeout, never = clearTimeout }) {
  const parts = binding.split('+'), code = parts.pop(), bare = !parts.length && MOD_CODE.test(code);
  let phase = 'idle', timer = null; // idle | armed (the modifier is down, the delay is running) | held
  const disarm = () => { if (timer != null) never(timer); timer = null; if (phase === 'armed') phase = 'idle'; };
  const release = () => { disarm(); if (phase === 'held') { phase = 'idle'; stop(); } };
  const flags = (e) => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
  return {
    phase: () => phase,
    down(e) {
      if (bare) {
        if (e.code !== code) { disarm(); return false; } // another key: it is Option+key, typing a character
        if (altGr(e)) return false;
        if (phase === 'held') return true;
        if (e.repeat || phase === 'armed') return false;
        if (flags(e).some((m) => m !== modOf(code))) return false; // another modifier was down first
        phase = 'armed';
        timer = later(() => { timer = null; if (phase !== 'armed') return; phase = 'held'; start(); }, delay);
        return false;
      }
      if (comboOf(e) !== binding) return false;
      if (!e.repeat && phase !== 'held') { phase = 'held'; start(); }
      return true; // a repeat too: it must neither start again nor type
    },
    up(e) {
      if (phase === 'idle') return;
      if (e.code === code || (!bare && parts.includes(modOf(e.code)))) release();
    },
    blur: release,
  };
}

// ---------- going places ----------
// The next of `ids` after (dir 1) or before (dir -1) `current`, round the ends; the first or last when
// `current` is not among them; null when there is nowhere else to go.
export function step(ids, current, dir) {
  if (!ids.length) return null;
  const i = ids.indexOf(current);
  const to = i < 0 ? ids[dir > 0 ? 0 : ids.length - 1] : ids[(i + dir + ids.length) % ids.length];
  return to === current ? null : to;
}

// "Next conversation that needs you": the blocked ones first, then those with a reply nobody has seen, each in
// the state's order and going round from the current one. Workers report to their agent, not to you.
// → an address, or null when no other conversation needs you.
export function needing(state, current) {
  const all = [...state.spaces.flatMap((s) => s.convs), ...(state.loose || [])].filter((c) => !c.worker);
  const list = [...all.filter((c) => c.status === 'blocked'), ...all.filter((c) => c.status !== 'blocked' && c.unseen)].map((c) => c.address);
  return step(list, current, 1);
}

// The switcher's list: `items` ({text, …}) that hold every word of `q`, best first: a name that starts with the
// query, then one with a word that does, then the rest; the given order within each. Accents and case are folded.
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function search(items, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice();
  const rank = (text) => {
    const t = fold(text);
    if (!words.every((w) => t.includes(w))) return -1;
    const first = words[0];
    return t.startsWith(first) ? 0 : new RegExp('(^|[^\\p{L}\\p{N}])' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u').test(t) ? 1 : 2;
  };
  return items.map((it, i) => ({ it, i, r: rank(it.text) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.it);
}
