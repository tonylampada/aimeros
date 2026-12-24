// Keyboard shortcuts, the runtime (docs/internals.md, "Keyboard shortcuts"): one listener on the window, in the
// capture phase, so a shortcut is taken before the field, the editor or the terminal under the focus sees the
// key. A key that is no shortcut, or whose action says "not mine now", goes on untouched.
// A feature gives an action its handler with keys.handle(id, …); the bindings are this device's
// (localStorage "aimeros.keys"), over the platform's defaults in keymap.js. AM.keys is this object.
import { ACTIONS, MOD_CODE, platformOf, effective, matches, plain, holder, label, conflicts, comboOf } from '/assets/keymap.js';

const STORE = 'aimeros.keys';
const platform = platformOf(navigator);
const read = () => { try { const v = JSON.parse(localStorage.getItem(STORE)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };

let stored = read(), layout = null, eff = effective(stored, platform, layout), rev = 0;
const handlers = {}; // id -> {run, when, there} or, for a hold action, {start, stop, when, there}
const subs = [];
const holds = new Map(); // id -> {binding, machine, on}
let capture = null; // a rebind under way: {hold, done, mod}
const took = new Map(); // id -> whether its last press was taken

const there = (id) => { const h = handlers[id]; return !!h && (!h.there || h.there()); };
const usable = (id) => there(id) && (!handlers[id].when || handlers[id].when());

function rebuild() {
  eff = effective(stored, platform, layout);
  for (const h of holds.values()) h.machine.blur();
  holds.clear();
  for (const a of ACTIONS) {
    const b = a.hold && eff[a.id].binding;
    if (!b) continue;
    const h = { binding: b, on: false };
    h.machine = holder(b, {
      start() { if (usable(a.id)) { h.on = true; handlers[a.id].start(); } },
      stop() { if (h.on) { h.on = false; handlers[a.id].stop(); } },
    });
    holds.set(a.id, h);
  }
  rev++;
  for (const fn of subs.slice()) { try { fn(); } catch (e) { console.error('keys', e); } }
}
function save(next) {
  stored = next;
  try { if (Object.keys(stored).length) localStorage.setItem(STORE, JSON.stringify(stored)); else localStorage.removeItem(STORE); } catch {}
  rebuild();
}

// Typing goes to the field: an input, an editor, the terminal (xterm types into a textarea), a name being edited.
const NOT_TEXT = /^(checkbox|radio|range|button|submit|reset|file|color|image)$/;
function inText() {
  const a = document.activeElement;
  if (!a || a === document.body) return false;
  if (a.tagName === 'INPUT') return !NOT_TEXT.test(a.type);
  // .dict-mirror holds the focus while a dictation is being taken: the keyboard is the take's.
  return a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable || a.classList.contains('editing') || a.classList.contains('dict-mirror');
}
// A sheet, a picker or a menu is up: a key that types belongs to it, or to nobody.
const overlaid = () => [...document.querySelectorAll('#overlays > *')].some((el) => el.getClientRects().length);
// Enter and Space on a focused button, link or tab press that one.
const onControl = () => { const a = document.activeElement; return !!a && a !== document.body && a.matches('button, a[href], summary, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [tabindex]'); };
const PRESSES = (b) => /(^|\+|:)(Enter|NumpadEnter|Space| )$/.test(b);
// Settings is a screen of its own: nothing behind it moves while it is open.
const suspended = () => !!document.getElementById('settings');

const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

function onDown(e) {
  if (capture) return captureDown(e);
  if (e.isComposing || e.keyCode === 229 || suspended()) return;
  for (const [id, h] of holds) {
    if (!usable(id) && !h.on) { h.machine.blur(); continue; } // not set up here: the key is not ours
    if (plain(h.binding) && h.machine.phase() === 'idle' && (inText() || overlaid())) continue;
    if (h.machine.down(e)) return eat(e);
  }
  for (const a of ACTIONS) {
    if (a.hold) continue;
    const b = eff[a.id];
    if (b.off) continue;
    const hit = b.keys ? b.keys.find((k) => matches(k, e)) : matches(b.binding, e) && b.binding;
    if (!hit || !usable(a.id)) continue;
    if (plain(hit) && (inText() || overlaid() || (PRESSES(hit) && onControl()))) continue;
    if (a.trusted && !e.isTrusted) continue;
    // A key held down acts once: the repeats of a press that was taken are swallowed, so they neither act
    // again nor type. A press the action left alone ("not mine now") goes on, and so do its repeats.
    if (!e.repeat) took.set(a.id, handlers[a.id].run(e) !== false);
    if (!took.get(a.id)) continue;
    return eat(e);
  }
}
function onUp(e) {
  if (capture) return captureUp(e);
  for (const h of holds.values()) h.machine.up(e);
}
const letGo = () => { for (const h of holds.values()) h.machine.blur(); };

// ---------- "press the new combination" ----------
// The next key press is the answer and reaches nothing else. Esc cancels. A modifier alone is an answer only
// for a hold shortcut, and only once it is let go with no other key pressed.
function captureDown(e) {
  eat(e);
  if (e.repeat) return;
  const c = capture;
  if (MOD_CODE.test(e.code)) { c.mod = c.mod === undefined ? e.code : null; return; }
  c.mod = null;
  const combo = comboOf(e);
  if (combo === 'Escape') return endCapture(null);
  if (combo) endCapture(combo);
}
function captureUp(e) {
  eat(e);
  const c = capture;
  if (!MOD_CODE.test(e.code)) return;
  if (c.hold && c.mod === e.code && e.key !== 'AltGraph') return endCapture(e.code);
  c.mod = undefined;
}
function endCapture(binding) {
  const c = capture;
  capture = null;
  if (c) c.done(binding);
}

addEventListener('keydown', onDown, true);
addEventListener('keyup', onUp, true);
addEventListener('blur', () => { letGo(); if (capture) endCapture(null); });
document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
addEventListener('storage', (e) => { if (e.key === STORE) { stored = read(); rebuild(); } });
// Which key types "[" on this keyboard (Chrome): the punctuation defaults follow it.
try {
  if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then((m) => { layout = m; rebuild(); }, () => {});
} catch {}
rebuild();

export const keys = {
  platform,
  actions: ACTIONS,
  rev: () => rev,
  // {id: {binding, keys, def, custom, off}}
  bindings: () => eff,
  // How an action's binding reads here: "⌘K", "Alt+K", "1–9"; "" when it is off.
  label(id) {
    const a = ACTIONS.find((x) => x.id === id), b = eff[id];
    if (!a || !b || b.off) return '';
    return a.keys ? a.shown : label(b.binding, platform, layout);
  },
  labelOf: (binding) => label(binding, platform, layout),
  conflicts: () => conflicts(eff, platform, layout),
  // run(e) → false: not mine now, the key goes on. when(): can it act now (the card is up, a conversation is
  // open). there(): does this device have the feature at all (push-to-talk without a dictation server does not);
  // what is not there is left out of the "?" list and its keys go on to the page.
  handle(id, h) { handlers[id] = typeof h === 'function' ? { run: h } : h; },
  // On, bound, and its feature is there.
  active: (id) => !!eff[id] && !eff[id].off && there(id),
  set(id, binding) { save({ ...stored, [id]: binding }); },
  disable(id) { save({ ...stored, [id]: null }); },
  reset(id) { const next = { ...stored }; delete next[id]; save(next); },
  resetAll() { save({}); },
  // Takes the next key press: done(binding) with what was pressed, or done(null) on Esc or a lost focus.
  // → a function that calls it off.
  capture({ hold = false } = {}, done) {
    if (capture) endCapture(null);
    letGo();
    const mine = capture = { hold, done, mod: undefined };
    return () => { if (capture === mine) endCapture(null); };
  },
  capturing: () => !!capture,
  on(fn) { subs.push(fn); return fn; },
};
