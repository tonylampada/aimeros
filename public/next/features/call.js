// A voice call with a conversation, when the page runs inside a native app that can hold one with the screen
// locked (docs/native-shell.md). The app has the microphone, the headphones and the sound; this file has
// everything the user sees of it. In a plain browser there is no shell, and nothing here exists.
//
// One element, #call, with three faces: `panel` where the composer was, with the chat still running above it;
// `bar`, thin, over the composer while the user types; `island`, floating, over a pane or a terminal.
import { shell, onShell } from '../shell.js';
import { speak } from './browser-voice.js';

const KEY = 'aimeros.call'; // this device's: how high the island was dragged
const PHASE = {
  connecting: 'calling…', ready: 'your turn', listening: 'listening', recording: 'recording', sending: 'sending…',
  working: 'working…', speaking: 'speaking', blocked: 'needs an answer on screen', reconnecting: 'reconnecting…',
};
const PHONE = '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2"/>';

export function mount(AM) {
  if (!shell?.call) return;
  const { icon, esc, toast, isPhone } = AM.ui;
  const $ = (s, el = document) => el.querySelector(s);
  const svg = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const post = (type, data = {}) => shell.post({ type, ...data });

  let call = { active: false };
  let typing = false, aiming = false;
  const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();

  // ---------- the DOM ----------
  const start = document.createElement('button');
  start.id = 'callbtn'; start.className = 'ib boxed'; start.type = 'button';
  start.innerHTML = svg(PHONE);
  $('#lhead #toggle').before(start);

  const el = document.createElement('div');
  el.id = 'call'; el.hidden = true;
  el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Call');
  const b = (name, label, html) => `<button type="button" data-call="${name}" aria-label="${label}">${html}<small>${label}</small></button>`;
  el.innerHTML = `<div class="call-who" role="button" tabindex="0"><b></b><span></span></div>
    <div class="call-msg" role="status" hidden></div>
    <div class="call-refs" hidden>${icon('target')}<span></span><button type="button" data-call="unref" aria-label="Remove">${icon('x')}</button></div>
    <div class="call-keys">${b('type', 'Write', icon('keyboard'))}${b('aim', 'Point', icon('target'))}${b('repeat', 'Repeat', icon('reload'))}${b('talk', 'Talk', '<i></i>')}${b('hands', 'Hands-free', icon('volume'))}${b('end', 'Hang up', svg(PHONE))}</div>`;
  $('#chat #dock').before(el);
  const key = (name) => $(`[data-call="${name}"]`, el);
  const say = (button, label) => { button.setAttribute('aria-label', label); $('small', button).textContent = label; };

  // ---------- which face ----------
  const face = () => !call.active ? 'none' : (isPhone() && document.body.dataset.m === 'panes') || AM.sel.mode !== 'chat' ? 'island' : typing ? 'bar' : 'panel';

  function render() {
    const f = face(), conv = AM.sel.conv;
    start.hidden = !AM.conv()?.agent;
    start.classList.toggle('on', call.active && call.terminal === conv);
    start.setAttribute('aria-label', call.active ? 'Move the call here' : 'Call');
    start.title = start.getAttribute('aria-label');
    document.body.classList.toggle('oncall', call.active);
    document.body.classList.toggle('call-typing', f === 'bar');
    el.hidden = f === 'none' && !call.message;
    el.dataset.face = f === 'none' ? 'bar' : f;
    el.dataset.phase = call.phase || '';
    el.classList.toggle('over', f === 'none');
    // The island floats over the whole window: a pane, or the terminal (above its row of keys).
    const home = f === 'island' ? document.body : $('#chat');
    if (el.parentNode !== home) { if (f === 'island') home.append(el); else $('#chat #dock').before(el); }
    $('.call-who b', el).textContent = call.title || '';
    $('.call-who span', el).textContent = PHASE[call.phase] || '';
    const msg = $('.call-msg', el);
    msg.hidden = !call.message; msg.textContent = call.message || '';
    const refs = call.refs || [], box = $('.call-refs', el);
    box.hidden = !refs.length;
    $('span', box).textContent = refs.length > 1 ? `${refs.length} · ${refs.at(-1)}` : refs[0] || '';
    const talk = key('talk'), rec = call.phase === 'recording';
    $('i', talk).innerHTML = rec ? icon('up') : icon('mic');
    say(talk, rec ? 'Send' : call.phase === 'speaking' ? 'Interrupt' : call.hands ? 'Just talk' : 'Talk');
    key('hands').setAttribute('aria-pressed', String(!!call.hands));
    key('aim').setAttribute('aria-pressed', String(aiming));
    say(key('type'), f === 'bar' ? 'Done' : 'Write');
    el.style.bottom = f === 'island' ? Math.max(12, Math.min(store.b ?? (document.body.dataset.m === 'panes' ? 28 : 104), innerHeight - el.offsetHeight - 60)) + 'px' : '';
    size();
  }
  const size = () => document.documentElement.style.setProperty('--callh', (el.hidden || el.dataset.face === 'island' ? 0 : el.offsetHeight) + 'px');
  new ResizeObserver(size).observe(el);

  // ---------- what the app says ----------
  onShell('call', (msg) => {
    const was = call.active;
    call = msg;
    if (was && !call.active) { typing = false; if (aiming) aim(); saying?.controller.abort(); }
    AM.speech.hold(call.active); // two voices at once, and only one of them can be interrupted
    if (!was && call.active) here();
    render();
  });

  // ---------- the browser's voice ----------
  // With "Browser voice" in Settings the server has no audio for the phone: it asks this page, over the live
  // socket, to say each reply with the browser's own speech, and the page tells it how that went
  // (lib/call/page.js). A page that is frozen, as with the screen locked, says nothing: `here` is how the
  // server learns that it is back, and sends what waited.
  let saying = null; // { id, controller }
  const voice = (state, id, error) => AM.send({ type: 'call.voice', state, id, error });
  function here() {
    if (call.active && document.visibilityState === 'visible') voice('here');
  }
  AM.on('live', (m) => {
    if (m.type === 'call.hush') { if (saying?.id === m.id) saying.controller.abort(); return; }
    if (m.type !== 'call.say' || !call.active) return;
    saying?.controller.abort();
    const job = saying = { id: m.id, controller: new AbortController() };
    voice('taken', m.id);
    speak(m.runs, { signal: job.controller.signal }).then(
      () => { if (!job.controller.signal.aborted) voice('ended', m.id); },
      (e) => { if (!job.controller.signal.aborted) voice('failed', m.id, e.message); },
    ).finally(() => { if (saying === job) saying = null; });
  });
  document.addEventListener('visibilitychange', here);
  AM.on('conn', (up) => { if (up) here(); });

  // ---------- pointing ----------
  // What is chosen goes to the app as the line the composer would send, to go with the next words said.
  function aim() {
    if (aiming) { AM.emit('panes.pick', null); return; }
    AM.emit('panes.pick', (ref) => post('call.ref', { line: AM.chat.refLine(ref), label: String(ref.text || ref.label || ref.pane || ref.kind).slice(0, 80) }));
    aiming = document.body.classList.contains('picking');
    if (!aiming) toast('Nothing to point at in this pane');
    render();
  }
  AM.on('panes.picking', (on) => { if (!on && aiming) { aiming = false; render(); } });
  // The pane's own target does the same during a call: its pick would go to the composer, and leave the pane.
  addEventListener('click', (e) => {
    if (!call.active || !e.target.closest?.('#addr [data-target]')) return;
    e.preventDefault(); e.stopPropagation();
    aim();
  }, true);

  // ---------- taps ----------
  let hold = 0;
  start.addEventListener('pointerdown', () => { clearTimeout(hold); hold = setTimeout(() => { hold = null; post('settings'); }, 600); });
  start.addEventListener('pointercancel', () => clearTimeout(hold));
  start.addEventListener('click', () => {
    if (hold === null) return; // it was a long press: the app's settings
    clearTimeout(hold);
    const conv = AM.sel.conv;
    if (!conv || (call.active && call.terminal === conv)) return;
    post(call.active ? 'call.move' : 'call.start', { terminal: conv, title: $('#ttl')?.textContent.trim() || conv });
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('.call-who')) { AM.select({ conv: call.terminal, mode: 'chat' }); AM.phone('chat'); return; }
    if (e.target.closest('.call-msg')) return post('call.read');
    const name = e.target.closest('[data-call]')?.dataset.call;
    if (name === 'talk') post('call.press', { count: 1 });
    else if (name === 'repeat') post('call.press', { count: 2 });
    else if (name === 'hands') post('call.hands', { on: !call.hands });
    else if (name === 'end') post('call.end');
    else if (name === 'unref') post('call.unref');
    else if (name === 'aim') aim();
    else if (name === 'type') { typing = !typing; render(); if (typing) $('#input').focus(); }
  });

  // The island goes up and down by any empty part of it.
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (el.dataset.face !== 'island' || e.target.closest('button')) return;
    drag = { id: e.pointerId, y: e.clientY + parseFloat(el.style.bottom), from: e.clientY };
    try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    store.b = Math.round(drag.y - e.clientY);
    render();
  });
  const drop = (e) => { if (drag?.id === e.pointerId) { drag = null; try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} } };
  el.addEventListener('pointerup', drop);
  el.addEventListener('pointercancel', drop);

  for (const ev of ['state', 'select', 'phone']) AM.on(ev, render);
  addEventListener('resize', render);
  render();
  post('ready');
}
