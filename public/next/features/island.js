// The voice island: on the phone, with a pane on screen, a way to talk to the space's conversation without
// leaving the pane. At rest it is a tab on the right edge with the agent's status. Called, it is a small pill:
// hide, the status, the target and the mic. Speaking or pointing grows it into an editor (the words, the
// references as chips); after a send it shrinks to "working…", then to the reply as a caption while it is read.
//
// Nothing here is a pipeline of its own. The take is mountMic (chat/mic.js), the same one the composer has. The
// message goes out through the composer's send (AM.chat.send), the reply is read by `speech` (voice.js), the
// target is the panes' picker ('panes.pick'), the stop is the chat's interrupt. What this file keeps is which of
// its faces is showing.
import { mountMic } from './chat/mic.js';
import { voiceFor, spaceQuery, speech, stripForSpeech, speaks, primeVoice } from './voice.js';

const KEY = 'aimeros.island';   // this device's: where the island was dragged to, and how fast its voice reads
const IDLE_MS = 8000;           // called and nothing going on for this long: back to the tab
const TURN_START_MS = 8000;     // a send the agent has not started working on by now was not a turn
const TURN_END_MS = 2500;       // the last words of a turn reach the page a moment after its status does
const CPS = 15;                 // characters a second the voice reads, until this device has measured its own
const SWIPE = 24;

export function mount(AM) {
  const { icon, esc, toast, isPhone } = AM.ui;
  const view = document.querySelector('#view');
  const use = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${n}"/></svg>`; // the chat's sprite
  const mk = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const button = (name, label, html, cls = '') => {
    const b = mk('button', `isl-b ${cls}`, html);
    b.type = 'button'; b.dataset.isl = name; b.title = label; b.setAttribute('aria-label', label);
    return b;
  };

  // ---------- the DOM: built once; render() only says which parts show ----------
  const tab = mk('button', '', `${icon('chat')}<i class="isl-dot"></i>`);
  tab.id = 'island-tab'; tab.type = 'button';
  const edge = mk('div'); edge.id = 'island-edge'; edge.setAttribute('aria-hidden', 'true');
  const isl = mk('div'); isl.id = 'island'; isl.hidden = true; isl.setAttribute('role', 'group'); isl.setAttribute('aria-label', 'Voice');

  const grip = mk('div', 'isl-grip');
  const ed = mk('div', 'isl-ed');
  const chips = mk('div', 'isl-chips');
  const field = mk('div', 'isl-field');
  const ta = mk('textarea'); ta.id = 'island-input'; ta.rows = 2; ta.placeholder = 'Speak or type…'; ta.setAttribute('aria-label', 'Message');
  field.append(ta);
  ed.append(chips, field);
  const cap = mk('div', 'isl-cap', '<small class="isl-who"></small><i class="isl-dot"></i><span class="isl-said"></span><i class="isl-at"></i><span class="isl-rest"></span>');
  cap.setAttribute('role', 'button'); cap.tabIndex = 0;
  const err = mk('div', 'isl-err'); err.hidden = true; err.setAttribute('role', 'status');
  const st = mk('span', 'isl-st', '<i class="isl-dot"></i><span class="isl-label"></span>');
  const meter = mk('span', 'isl-meter'); // the take's own waveform, clock and status word (mic.js builds them)
  const sp = mk('span', 'isl-sp');
  const hint = mk('div', 'isl-hint');
  const B = {
    hide: button('hide', 'Hide', icon('chevdown')),
    x: button('discard', 'Discard', icon('x')),
    aim: button('aim', 'Point at something in the pane', icon('target')),
    chat: button('chat', 'Open the chat to answer', icon('chat')),
    int: button('interrupt', 'Interrupt', use('stop')),
    quiet: button('quiet', 'Stop reading', use('stop')),
    again: button('again', 'Hear it again', icon('reload')),
    stop: button('stop', 'Stop and edit', use('stop'), 'isl-big'),
    mic: button('mic', 'Dictate', icon('mic'), 'isl-big isl-mic'),
    send: button('send', 'Send', icon('up'), 'isl-big isl-send'),
  };
  isl.append(grip, ed, cap, err, B.hide, B.x, B.aim, st, meter, sp, B.chat, B.int, B.quiet, B.again, B.stop, B.mic, B.send, hint);
  view.append(edge, tab, isl);

  // ---------- what it knows ----------
  let called = false;        // the island is out; else only the tab
  let refs = [];             // what was pointed at, waiting to go with the words
  let aiming = false;        // the panes' picker is on, for the island
  let micState = 'idle';     // idle | rec | busy | failed | done (mic.js, the panel's data-mic)
  let turn = null;           // {at, worked, end}: a message the island sent, until its turn is over
  let last = null;           // {key, raw, text}: the reply the caption shows, `text` as it is spoken
  let talk = null;           // {key, at, cut}: the reply being read aloud right now
  let full = false;          // the caption is open to the whole text
  let shown = null;          // the face on screen
  let shownKey = '';         // the face with what else decides whether it may go back to the tab
  let hideTimer = null, tickTimer = null, turnTimer = null;
  const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };

  const term = () => AM.terminals.find((t) => t.address === AM.sel.conv) || null;
  const status = () => { const t = term(); return !t || t.state !== 'live' ? 'gone' : t.status === 'working' || t.status === 'blocked' ? t.status : 'ready'; };
  const voice = () => voiceFor(AM.space());
  const mine = (key) => typeof key === 'string' && /^[as]:/.test(key); // a reply or a say, not a Settings preview

  // ---------- the take ----------
  const shell = mk('div', 'isl-shell');
  meter.append(shell);
  const mic = mountMic({
    shell, field, input: ta, panel: isl, errEl: err, stt: () => spaceQuery(AM.sel.space),
    hideEnds: true, doneMs: 0,
    onSend: () => send(),
    onChange: (s) => { micState = s; if (shown) render(); },
  });
  // The page has one #mic and one #chat-dictation, the composer's.
  mic.btn.removeAttribute('id');
  field.querySelector('.dict-mirror').removeAttribute('id');
  micState = isl.dataset.mic || 'idle';
  ta.addEventListener('input', () => { fit(); render(); });
  ta.addEventListener('focus', render);
  ta.addEventListener('blur', () => setTimeout(render, 0));
  function fit() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; }

  // ---------- which face ----------
  function face() {
    if (!called) return 'hidden';
    if (micState === 'rec' || micState === 'failed') return 'rec';
    if (micState === 'busy') return 'busy';
    if (ta.value.trim() || refs.length || document.activeElement === ta) return 'edit';
    if (talk) return 'talk';
    const s = status();
    if (s === 'blocked') return 'blocked';
    if (s === 'working' || turn) return 'work';
    return last ? 'done' : 'pill';
  }
  const SHOW = {
    pill: [B.hide, st, B.aim, B.mic],
    blocked: [B.hide, st, B.chat],
    work: [B.hide, st, B.int],
    rec: [grip, ed, B.x, B.aim, meter, B.stop, B.send, hint],
    busy: [grip, ed, B.x, meter, B.stop, B.send, hint],
    edit: [grip, ed, B.x, B.aim, sp, B.mic, B.send, hint],
    talk: [cap, B.quiet],
    done: [cap, B.again, B.mic],
    'talk full': [grip, cap, B.hide, sp, B.quiet, B.aim, B.mic],
    'done full': [grip, cap, B.hide, sp, B.again, B.aim, B.mic],
  };
  const ALL = [...new Set(Object.values(SHOW).flat())];
  const LABEL = { ready: 'ready', working: 'working…', blocked: 'needs an answer', gone: 'finished' };

  function render() {
    const t = term(), s = status(), who = AM.chat.who() || 'Terminal';
    // No conversation, no island. A recording does not go on unseen.
    if (!t) { if (called) close(); tab.hidden = edge.hidden = true; return; }
    const f = face(), can = voice();
    if (f !== 'talk' && f !== 'done') full = false;
    const key = (f === 'talk' || f === 'done') && full ? f + ' full' : f;
    tab.hidden = edge.hidden = f !== 'hidden';
    tab.dataset.s = s;
    tab.setAttribute('aria-label', `Talk to ${who} (${LABEL[s]})`);
    isl.hidden = f === 'hidden';
    isl.dataset.v = f;
    isl.classList.toggle('full', full);
    for (const el of ALL) el.hidden = !(SHOW[key] || []).includes(el);
    if (!can.stt.url) B.mic.hidden = true;
    st.dataset.s = s;
    st.querySelector('.isl-label').textContent = f === 'work' ? `${who} working…` : `${who} · ${LABEL[s]}`;
    B.aim.classList.toggle('on', aiming);
    B.aim.setAttribute('aria-pressed', String(aiming));
    B.send.disabled = f === 'busy' || (f === 'edit' && !ta.value.trim() && !refs.length);
    B.stop.disabled = f === 'busy';
    B.mic.title = f === 'edit' ? 'Go on dictating' : 'Dictate';
    hint.textContent = f === 'rec' ? '■ stops and lets you edit · ↑ sends now' : f === 'busy' ? 'transcribing…' : can.stt.url ? 'edit the text · the mic goes on dictating · ↑ sends' : 'type your message · ↑ sends';
    view.classList.toggle('isl-aim', aiming);
    const html = refs.map((r, i) => `<span class="isl-chip" title="${esc([r.pane, r.at, r.label].filter(Boolean).join(' › '))}">${icon('target')}<span>${esc(r.text || r.label || r.pane || r.kind)}</span><button type="button" data-unref="${i}" aria-label="Remove">${icon('x')}</button></span>`).join('');
    if (chips.innerHTML !== html) chips.innerHTML = html;
    if (f === 'talk' || f === 'done') caption(f, who);
    const k = [f, full, aiming].join();
    if (k !== shownKey) { shownKey = k; shown = f; place(); arm(); }
    clearInterval(tickTimer); tickTimer = null;
    if (f === 'talk') tickTimer = setInterval(() => caption('talk', who), 250);
  }

  // ---------- the caption ----------
  // The engine gives no word timings, so how far the voice has got is an estimate: the characters a second this
  // device measured on the replies it has read to their end. What is said is bright, the rest is dim, and the
  // two lines on screen are the ones the voice is in.
  function caption(f, who) {
    const text = last ? last.text : '';
    let n = text.length;
    if (f === 'talk' && talk) {
      n = Math.min(text.length, Math.round((performance.now() - talk.at) / 1000 * (store.cps || CPS)));
      const next = text.indexOf(' ', n); // whole words
      n = next < 0 ? text.length : next;
    }
    cap.querySelector('.isl-who').textContent = who;
    cap.querySelector('.isl-said').textContent = text.slice(0, n);
    cap.querySelector('.isl-rest').textContent = text.slice(n);
    cap.dataset.s = f;
    cap.setAttribute('aria-expanded', String(full));
    if (full) return;
    const at = cap.querySelector('.isl-at'), lh = parseFloat(getComputedStyle(cap).lineHeight) || 18;
    cap.scrollTop = f === 'talk' ? Math.max(0, at.offsetTop - lh) : 0;
  }
  AM.on('chat.reply', ({ key, text }) => {
    const spoken = stripForSpeech(text);
    if (!spoken) return;
    last = { key, raw: text, text: spoken };
    // A message the island sent is answered aloud, with auto-read on or off (on, the chat has already queued it).
    if (turn && speaks(voice()) && !speech.auto) speech.enqueue(key, text, AM.sel.space);
    if (called) render();
  });
  AM.on('speech', (cur) => {
    const now = cur && mine(cur.key) ? cur : null;
    if ((now && now.key) === (talk && talk.key)) return;
    if (talk && !now && !talk.cut && last) {
      // Read to its end: this device now knows a little better how fast its voice is.
      const secs = (performance.now() - talk.at) / 1000;
      if (secs > 3 && last.text.length > 40) { store.cps = +Math.min(30, Math.max(8, ((store.cps || CPS) + last.text.length / secs) / 2)).toFixed(1); save(); }
    }
    talk = now ? { key: now.key, at: performance.now(), cut: false } : null;
    if (now && (!last || last.key !== now.key)) last = { key: now.key, raw: now.text, text: now.text };
    if (called) render();
  });

  // ---------- a turn the island started ----------
  // From the send until the agent has worked and stopped, and a moment more: its last words reach the page
  // after its status does. While it lasts the island says "working…" and reads the answer aloud.
  function turnTick() {
    clearTimeout(turnTimer);
    if (!turn) return;
    const now = Date.now(), working = status() === 'working';
    if (working) { turn.worked = true; turn.end = 0; }
    else if (turn.worked && !turn.end) turn.end = now;
    const left = turn.end ? turn.end + TURN_END_MS - now : turn.worked ? Infinity : turn.at + TURN_START_MS - now;
    if (left <= 0) { turn = null; return; }
    if (left !== Infinity) turnTimer = setTimeout(() => { turnTick(); render(); }, left + 20);
  }

  async function send() {
    const text = ta.value.trim(), list = refs;
    if (!text && !list.length) return;
    ta.value = ''; refs = []; fit();
    try { ta.blur(); } catch {}
    stopAim();
    last = null;
    turn = { at: Date.now(), worked: false, end: 0 };
    turnTick(); render();
    const went = await AM.chat.send(text, list);
    if (went) return;
    // Not delivered (the chat says why): the words come back to be sent again.
    turn = null;
    if (!ta.value && !refs.length) { ta.value = text; refs = list; fit(); }
    toast('Not delivered: the chat says why');
    render();
  }
  function discard() {
    if (mic.active()) mic.discard();
    ta.value = ''; refs = []; last = null; fit();
    try { ta.blur(); } catch {}
    stopAim();
    render();
  }

  // ---------- the target ----------
  function stopAim() { if (aiming) AM.emit('panes.pick', null); }
  function aim() {
    if (aiming) return stopAim();
    AM.emit('panes.pick', (ref) => { refs.push(ref); render(); });
    // The picker is on if this pane has something to point at (panes.js; `picking` on the body is its word).
    aiming = document.body.classList.contains('picking');
    if (!aiming) toast('Nothing to point at in this pane');
    render();
  }
  // It ended: something was chosen, or it was called off (Esc, another pane, the panes' own target button).
  AM.on('panes.picking', (on) => { if (!on && aiming) { aiming = false; render(); } });

  // ---------- called and hidden ----------
  function open() {
    if (called || !term()) return;
    called = true;
    if (!talk) last = null; // an old reply is the chat's to show
    // The chat is what answers: the conversation is watched, and its replies read, only in chat mode.
    if (AM.sel.mode !== 'chat') AM.select({ mode: 'chat' });
    render();
  }
  function close() {
    if (mic.active()) mic.stop(); // what was heard is kept, in the editor, for the next call
    stopAim();
    called = false; full = false; last = null;
    err.hidden = true; err.textContent = '';
    clearTimeout(hideTimer);
    render();
  }
  // Back to the tab after a while with nothing going on. Never while there is something to lose or to follow.
  const restful = () => (shown === 'pill' || shown === 'done') && !full && !aiming;
  function arm() {
    clearTimeout(hideTimer);
    if (called && restful()) hideTimer = setTimeout(() => { if (called && restful() && face() === shown) close(); }, IDLE_MS);
  }

  // ---------- where it floats ----------
  // Dragged up and down by an empty part of it. The distance from the bottom is this device's to keep.
  function place() {
    const room = view.clientHeight - isl.offsetHeight - 8;
    const b = Math.max(8, Math.min(store.b == null ? 22 : store.b, room));
    isl.style.bottom = b + 'px';
  }
  let drag = null;
  isl.addEventListener('pointerdown', (e) => {
    arm();
    if (speaks(voice())) primeVoice(); // a tap here is the gesture that lets the answer be heard
    if (e.button || e.target.closest('button, textarea, .isl-chip, .isl-cap, .dict-mirror')) return;
    drag = { id: e.pointerId, dy: e.clientY + (parseFloat(isl.style.bottom) || 0) };
    try { isl.setPointerCapture(e.pointerId); } catch {}
  });
  isl.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    store.b = Math.round(drag.dy - e.clientY);
    place();
    store.b = parseFloat(isl.style.bottom);
  });
  const drop = (e) => { if (drag && e.pointerId === drag.id) { drag = null; save(); } };
  isl.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false }); // no fling: see the swipe, below
  isl.addEventListener('pointerup', drop);
  isl.addEventListener('pointercancel', drop);
  new ResizeObserver(() => { if (called) place(); }).observe(view);

  // ---------- taps ----------
  isl.addEventListener('click', (e) => {
    if (speaks(voice())) primeVoice(); // the browser's own voice counts a click as the gesture, not a press
    const un = e.target.closest('[data-unref]');
    if (un) { refs.splice(+un.dataset.unref, 1); return render(); }
    const b = e.target.closest('[data-isl]');
    if (!b || b.disabled) return;
    const a = b.dataset.isl;
    if (a === 'hide') close();
    else if (a === 'discard') discard();
    else if (a === 'aim') aim();
    else if (a === 'chat') AM.phone('chat');
    else if (a === 'interrupt') AM.chat.interrupt();
    else if (a === 'quiet') { if (talk) talk.cut = true; speech.stop(); }
    else if (a === 'again') { if (last) speech.toggle(last.key, last.raw, AM.sel.space); }
    // The mic's own button decides what a tap means (begin, stop and edit, try again): mic.js.
    else if (a === 'stop') mic.btn.click();
    else if (a === 'mic') { speech.stop(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {} mic.btn.click(); }
    else if (a === 'send') { if (mic.active()) mic.send(); else send(); }
  });
  const flip = () => { full = !full; render(); };
  cap.addEventListener('click', flip);
  cap.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  tab.addEventListener('click', open);
  // A swipe in from the right edge calls it too, from the tab or from the strip beside it.
  for (const el of [tab, edge]) {
    let from = null;
    el.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointermove', (e) => { if (from && from.x - e.clientX > SWIPE && Math.abs(e.clientY - from.y) < 60) { from = null; open(); } });
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { from = null; });
    // No scroll comes of it, so no fling either: the browser swallows the tap that follows a fling.
    el.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  }

  // ---------- the rest of the page ----------
  AM.on('live', (m) => { if (m.type === 'terminals') { turnTick(); render(); } });
  // Another conversation: what was being said to this one is not for it.
  let conv = AM.sel.conv;
  AM.on('select', () => {
    if (AM.sel.conv !== conv) {
      conv = AM.sel.conv;
      mic.reset(); stopAim();
      ta.value = ''; refs = []; last = null; turn = null; talk = null; full = false; fit();
    }
    render();
  });
  AM.on('state', render);
  AM.on('voice', render);
  // The chat took the screen: the pane and its island are out of sight, and nothing records unseen.
  AM.on('phone', (m) => { if (m === 'chat') { if (mic.active()) mic.stop(); stopAim(); } else if (called) { place(); arm(); } });
  // On the desk there is no island (island.css): one left out when the window grew is put away.
  matchMedia('(max-width: 899px)').addEventListener('change', () => { if (!isPhone() && called) close(); });
  render();

  // For tests and the console.
  AM.island = { open, close, face: () => shown || 'hidden' };
}
