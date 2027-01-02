// The Browser view: the shared Chrome's page as a picture that is kept current, and the user's hands on it.
// The backend sends the pictures down one stream (A.stream('/watch')); the mouse, the keys and the touches made
// on the picture go back in small batches (POST /input), in the page's own coordinates. Hidden, the pane lets
// go of the stream and Chrome stops drawing for it.
(async () => {
  const A = window.aimeros, L = window.LB;
  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), fitEl = $('fit'), canvas = $('screen'), g = canvas.getContext('2d');
  const veil = $('veil'), url = $('url'), ime = $('ime');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
  await A.ready;

  let stream = null, viewer = null;
  let page = { w: 0, h: 0, top: 0 }, shown = { w: 0, h: 0 };
  let tabs = [], tabId = null, active = null, follow = (await A.store.get('follow').catch(() => null)) !== false;
  let state = 'starting', drawn = false, lastFrame = 0, who = 'agent', youUntil = 0, engaged = 0;
  let z = 1, tx = 0, ty = 0; // the picture zoomed by two fingers, on this device only
  const stats = { frames: 0, lag: 0, times: [], bytes: 0 };
  // For a test, and for the curious: what the pane holds.
  window.__live = { stats, get viewer() { return viewer; }, get page() { return page; }, get tab() { return tabId; }, get tabs() { return tabs; }, get state() { return state; }, get follow() { return follow; }, get who() { return who; }, get watching() { return !!stream; }, fps: () => { const now = performance.now(); return stats.times.filter((t) => now - t < 1000).length; } };

  const post = (path, body) => (viewer ? A.post(path, { viewer, ...body }) : Promise.reject(new Error('not connected')));
  const fail = (e) => { if (e && e.status !== 410) A.toast(e.message || 'The browser did not answer'); };

  // ---------- the stream ----------
  function watch() {
    if (stream || !A.visible) return;
    const r = stage.getBoundingClientRect();
    const s = stream = A.stream('/watch', { w: r.width, h: r.height, dpr: window.devicePixelRatio || 1, follow, tab: tabId, mac: MAC }, heard);
    s.done.then((end) => {
      if (stream !== s) return;
      stream = null; viewer = null;
      if (!A.visible) return;
      say(end.status === 404 || end.status === 503 ? (end.error || 'The Browser plugin is off.') : 'Reconnecting…', end.status === 404 || end.status === 503);
      setTimeout(watch, end.ok ? 300 : 1500);
    });
  }
  function unwatch() { const s = stream; stream = null; viewer = null; if (s) s.close(); }
  A.on('visible', (v) => { if (v) watch(); else { unwatch(); pasteBox(false); } });

  // What covers the picture while there is none: `still` when nothing is on its way.
  function say(text, still, retry) {
    veil.hidden = false;
    veil.classList.toggle('still', !!still);
    $('veilt').textContent = text;
    $('retry').hidden = !retry;
  }
  function stateSaid(m) {
    state = m.chrome;
    drawn = drawn && state === 'up';
    if (state === 'up') { if (!drawn) say(tabs.length ? 'Opening the tab…' : 'Connecting to Chrome…'); }
    else if (state === 'starting') say('Starting Chrome…');
    else if (state === 'copying') say('Copying the profile… A large one takes a minute.');
    else if (state === 'down') say(`${m.error || 'Chrome stopped'}. Starting it again…`);
    else if (state === 'stopped') say('The browser is stopped.', true, true);
    else say(m.error || 'Chrome did not start.', true, true);
  }

  function heard(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'f') return paint(m);
    if (m.t === 'hello') { viewer = m.viewer; setWho(m.who); return; }
    if (m.t === 'state') return stateSaid(m);
    if (m.t === 'tabs') {
      const moved = m.shown !== tabId;
      tabs = m.tabs || []; tabId = m.shown; active = m.active;
      if (follow !== m.follow) { follow = m.follow; A.store.set('follow', follow); }
      if (moved) { drawn = false; ask(null); unzoom(); pasteBox(false); } // a paste being made was for the page that was showing
      return drawTabs();
    }
    if (m.t === 'nav') { $('back').disabled = !m.back; $('fwd').disabled = !m.fwd; $('load').hidden = !m.loading; return; }
    if (m.t === 'who') return setWho(m.who);
    if (m.t === 'dialog') return ask(m.kind ? m : null);
    if (m.t === 'crashed') return say('This tab crashed. Reload it, or open another.', true);
  }

  // ---------- the picture ----------
  let decoding = false, waiting = null;
  async function paint(m) {
    if (decoding) { waiting = m; return; } // only the newest is worth drawing
    decoding = true;
    try {
      const bin = atob(m.d), buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([buf], { type: 'image/jpeg' }));
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
      g.drawImage(bmp, 0, 0);
      bmp.close();
      if (page.w !== m.w || page.h !== m.h || page.top !== m.top) { page = { w: m.w, h: m.h, top: m.top || 0 }; layout(); }
      const now = performance.now();
      stats.frames++; stats.bytes += bin.length; stats.lag = Date.now() - m.ts * 1000; stats.times.push(now);
      while (stats.times.length && now - stats.times[0] > 2000) stats.times.shift();
      lastFrame = Date.now();
      if (!drawn) { drawn = true; veil.hidden = true; }
      pulse();
    } catch {}
    decoding = false;
    if (waiting) { const n = waiting; waiting = null; paint(n); }
  }
  function layout() {
    const r = stage.getBoundingClientRect();
    const f = L.fit({ w: r.width, h: r.height }, page);
    shown = { w: f.w, h: f.h };
    canvas.style.width = `${f.w}px`; canvas.style.height = `${f.h}px`;
    place();
  }
  function place() {
    tx = L.clamp(tx, -(z - 1) * shown.w, 0); ty = L.clamp(ty, -(z - 1) * shown.h, 0);
    fitEl.style.transform = z === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${z})`;
    $('unzoom').hidden = z === 1;
  }
  function unzoom() { z = 1; tx = ty = 0; place(); }
  $('unzoom').onclick = unzoom;
  let sizeTimer = null;
  new ResizeObserver(() => {
    layout();
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => { const r = stage.getBoundingClientRect(); if (viewer && r.width > 0) post('/size', { w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 }).catch(() => {}); }, 250);
  }).observe(stage);
  const at = (e) => L.toPage(e.clientX, e.clientY, canvas.getBoundingClientRect(), page, page.top);

  // ---------- who is driving ----------
  function setWho(w) {
    who = Date.now() < youUntil ? 'you' : w === 'you' ? 'you' : 'agent';
    $('who').dataset.who = who;
    $('whot').textContent = who === 'you' ? "You're driving" : 'Agent driving';
    pulse();
  }
  // The dot beats while the page is changing under the agent's hands.
  let pulseTimer = null;
  function pulse() {
    const live = who === 'agent' && Date.now() - lastFrame < 1200;
    $('who').dataset.live = live ? '1' : '0';
    clearTimeout(pulseTimer);
    if (live) pulseTimer = setTimeout(pulse, 1250);
  }
  function drove() { engaged = Date.now() + 30000; youUntil = Date.now() + 3500; if (who !== 'you') setWho('you'); }

  // ---------- the user's hands ----------
  // Events wait in a line and leave in batches, one request at a time, so the page gets them in order.
  const line = [];
  let sending = false;
  function put(ev) {
    const last = line[line.length - 1];
    if (last && ev.k === 'm' && ev.t === 'move' && last.k === 'm' && last.t === 'move' && last.n === ev.n) line[line.length - 1] = ev; // only where the pointer is now
    else if (last && ev.k === 'w' && last.k === 'w') { last.dx += ev.dx; last.dy += ev.dy; }
    else line.push(ev);
    flush();
  }
  function flush() {
    if (sending || !line.length || !viewer) return;
    sending = true;
    post('/input', { events: line.splice(0, 100) }).catch(() => {}).finally(() => { sending = false; flush(); });
  }

  // The mouse. A press takes the keyboard too; a pointer only passing over is sent while the user is at it.
  let clicks = { n: 0, at: 0, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || picking) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    const p = at(e), now = performance.now();
    clicks = { n: now - clicks.at < 500 && Math.abs(p.x - clicks.x) < 6 && Math.abs(p.y - clicks.y) < 6 ? Math.min(3, clicks.n + 1) : 1, at: now, x: p.x, y: p.y };
    drove();
    put({ k: 'm', t: 'down', x: p.x, y: p.y, b: e.button, n: e.buttons, c: clicks.n, mod: L.mods(e) });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || picking) return;
    if (!e.buttons && Date.now() > engaged) return;
    const p = at(e);
    if (e.buttons) drove();
    put({ k: 'm', t: 'move', x: p.x, y: p.y, b: e.buttons & 1 ? 0 : e.buttons & 2 ? 2 : e.buttons & 4 ? 1 : 0, n: e.buttons, mod: L.mods(e) });
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse' || picking) return;
    const p = at(e);
    drove();
    put({ k: 'm', t: 'up', x: p.x, y: p.y, b: e.button, n: e.buttons, c: clicks.n, mod: L.mods(e) });
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    if (picking || !e.target.closest('#fit')) return;
    e.preventDefault();
    const p = at(e), d = L.wheel(e, page), k = shown.w ? page.w / (shown.w * z) : 1;
    drove();
    put({ k: 'w', x: p.x, y: p.y, dx: d.dx * k, dy: d.dy * k, mod: L.mods(e) });
  }, { passive: false });

  // The keys, while the picture has the focus. Paste is the browser's own (the clipboard is this device's): its
  // text is typed into the page whole.
  const pasting = (e) => (e.key === 'v' || e.key === 'V') && (e.ctrlKey || e.metaKey) && !e.altKey;
  canvas.addEventListener('keydown', (e) => {
    if (picking || pasting(e)) return;
    e.preventDefault();
    drove();
    put(L.keyEvent(e, true));
  });
  canvas.addEventListener('keyup', (e) => { if (picking || pasting(e)) return; e.preventDefault(); put(L.keyEvent(e, false)); });
  document.addEventListener('paste', (e) => {
    if (document.activeElement !== canvas && document.activeElement !== ime) return;
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    e.preventDefault();
    if (text) { drove(); put({ k: 'text', text }); }
  });

  // ---------- the paste button ----------
  // For where there is no Ctrl+V: a phone. It takes the text of this device's clipboard and puts it into the
  // page whole, as a paste does. Asked inside the press: first the browser, by this frame (one that shows its
  // own "Paste" to confirm wants the press to be here; one that says beforehand that a sandboxed frame gets no
  // clipboard, as Chrome does, is not asked: it would only write an error to its console), then the app's page
  // (A.clipboard). Where neither gives it (plain http, a "no", a browser that wants the press in its own page)
  // a box opens to paste into with the system's own paste, and to send from.
  // What is pasted is often a password. It goes to the page and nowhere else: never to the console, a toast,
  // the store or the pane's state; the box shows it as dots, and is emptied the moment it is sent or closed.
  const box = $('pastebox'), pastet = $('pastet');
  let reading = 0, presses = 0; // the press whose read of the clipboard is awaited; 0 when none is
  function typeIn(text) {
    if (!viewer) { A.toast('The browser is not connected yet'); return false; }
    drove();
    put({ k: 'text', text });
    A.toast('Pasted into the page');
    return true;
  }
  function pasteBox(on) {
    reading = 0;
    pastet.value = '';
    pastet.classList.add('masked');
    $('pasteshow').setAttribute('aria-pressed', 'false'); $('pasteshow').textContent = 'Show';
    $('pastego').disabled = true;
    box.hidden = !on;
    $('paste').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) pastet.focus({ preventScroll: true });
  }
  $('paste').onclick = async () => {
    if (!box.hidden) return pasteBox(false);
    // A browser's question left unanswered never ends the read: a second press gives it up for the box, and
    // what that read brings later is dropped (it would land in the page when nobody expects it).
    if (reading) { reading = 0; return pasteBox(true); }
    const mine = reading = ++presses;
    const barred = !!document.featurePolicy && !document.featurePolicy.allowsFeature('clipboard-read');
    const text = await L.clip([() => (barred ? null : navigator.clipboard.readText()), () => A.clipboard.read()]);
    if (reading !== mine) return;
    reading = 0;
    if (text) typeIn(text); else pasteBox(true);
  };
  function pasteSend() {
    const text = pastet.value;
    if (!text || !typeIn(text)) return;
    pasteBox(false);
    canvas.focus({ preventScroll: true });
  }
  $('pastego').onclick = pasteSend;
  $('pasteno').onclick = () => pasteBox(false);
  $('pasteshow').onclick = () => {
    const show = pastet.classList.toggle('masked') === false;
    $('pasteshow').setAttribute('aria-pressed', show ? 'true' : 'false'); $('pasteshow').textContent = show ? 'Hide' : 'Show';
  };
  pastet.addEventListener('input', () => { $('pastego').disabled = !pastet.value; });
  pastet.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pasteSend(); }
    else if (e.key === 'Escape') { e.preventDefault(); pasteBox(false); }
  });

  // A finger. One: a tap is a click, a drag scrolls the page (and keeps going a little when let go). Two: the
  // picture itself is zoomed and moved, here only, to read something small.
  const fingers = new Map();
  let touch = null, glide = 0;
  const spread = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const origin = () => { const s = stage.getBoundingClientRect(); return { x: s.left + (s.width - shown.w) / 2, y: s.top }; };
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || picking || !e.target.closest('#fit')) return;
    e.preventDefault();
    cancelAnimationFrame(glide);
    try { stage.setPointerCapture(e.pointerId); } catch {}
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) touch = { kind: 'one', id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), t: performance.now(), moved: false, vx: 0, vy: 0, p: at(e) };
    else if (fingers.size === 2) { const s = spread(), o = origin(); touch = { kind: 'two', d: s.d, z, lx: (s.x - o.x - tx) / z, ly: (s.y - o.y - ty) / z }; }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId) || !touch) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touch.kind === 'two' && fingers.size >= 2) {
      const s = spread(), o = origin();
      z = L.clamp(touch.z * s.d / touch.d, 1, 6);
      tx = s.x - o.x - touch.lx * z; ty = s.y - o.y - touch.ly * z;
      return place();
    }
    if (touch.kind !== 'one' || e.pointerId !== touch.id) return;
    if (!touch.moved && Math.hypot(e.clientX - touch.x0, e.clientY - touch.y0) < 9) return;
    const now = performance.now(), k = shown.w ? page.w / (shown.w * z) : 1, dx = (touch.x - e.clientX) * k, dy = (touch.y - e.clientY) * k, dt = Math.max(1, now - touch.t);
    Object.assign(touch, { moved: true, x: e.clientX, y: e.clientY, t: now, vx: 0.6 * touch.vx + 0.4 * dx / dt, vy: 0.6 * touch.vy + 0.4 * dy / dt });
    drove();
    put({ k: 'w', x: touch.p.x, y: touch.p.y, dx, dy, mod: 0 });
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId) || !touch) return;
    const t = touch;
    if (fingers.size) { if (t.kind === 'two') touch = { kind: 'done' }; return; }
    touch = null;
    if (t.kind !== 'one' || e.type === 'pointercancel') return;
    if (!t.moved) { if (performance.now() - t.t0 < 700) { drove(); put({ k: 'tap', x: t.p.x, y: t.p.y }); } return; }
    if (performance.now() - t.t > 80) return;
    // Let go while moving: the page coasts on, slower each frame.
    let vx = t.vx, vy = t.vy, last = performance.now();
    const step = (now) => {
      const dt = Math.min(40, now - last); last = now;
      vx *= 0.94; vy *= 0.94;
      if (Math.hypot(vx, vy) < 0.05) return;
      put({ k: 'w', x: t.p.x, y: t.p.y, dx: vx * dt, dy: vy * dt, mod: 0 });
      glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  };
  // A touch on the picture is the page's. The click the browser would make of it afterwards is not wanted:
  // with the finger held by the stage it can land on something else of this view's (seen: the reload button).
  stage.addEventListener('touchend', (e) => { if (e.cancelable && e.target.closest('#fit')) e.preventDefault(); }, { passive: false });
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);

  // ---------- a keyboard for a phone ----------
  // A field out of sight takes what the phone's keyboard types, and the page gets it as it is typed: the word
  // being composed is corrected by taking back what changed. The field always holds one mark, so that a
  // backspace on nothing is still heard.
  const MARK = '\u200b';
  let sent = '';
  const fresh = () => { ime.value = MARK; sent = ''; try { ime.setSelectionRange(1, 1); } catch {} };
  function typing(on) {
    $('typing').hidden = !on;
    $('kbd').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) { fresh(); ime.focus({ preventScroll: true }); } else { ime.blur(); }
  }
  $('kbd').onclick = () => typing($('typing').hidden);
  $('kdone').onclick = () => typing(false);
  const tapKey = (key) => { drove(); put(L.named(key, true)); put(L.named(key, false)); };
  $('typing').addEventListener('click', (e) => { const b = e.target.closest('[data-key]'); if (b) { tapKey(b.dataset.key); ime.focus({ preventScroll: true }); } });
  ime.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || pasting(e)) return;
    // A key that types nothing (Enter, the arrows, Tab, a shortcut) goes as the key it is.
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape' || /^Arrow|^Page|^Home$|^End$|^Delete$/.test(e.key) || ((e.ctrlKey || e.metaKey) && e.key.length === 1)) {
      e.preventDefault();
      drove();
      put(L.keyEvent(e, true)); put(L.keyEvent(e, false));
    }
  });
  ime.addEventListener('input', (e) => {
    const v = ime.value;
    drove();
    if (!v.startsWith(MARK)) { // the mark went: a backspace with nothing typed here
      tapKey('Backspace');
      return fresh();
    }
    const now = v.slice(MARK.length).replace(/\n/g, ''), d = L.typed(sent, now);
    for (let i = 0; i < d.back; i++) tapKey('Backspace');
    if (d.text) put({ k: 'text', text: d.text });
    if (/\n/.test(v)) tapKey('Enter');
    sent = now;
    if (!e.isComposing) fresh(); // a word that is done is the page's: the field starts over
  });
  ime.addEventListener('compositionend', () => setTimeout(fresh, 0));
  ime.addEventListener('blur', () => { if (!$('typing').hidden) setTimeout(() => { if (document.activeElement !== ime && !$('typing').contains(document.activeElement)) typing(false); }, 150); });

  // ---------- the bars ----------
  const cur = () => tabs.find((t) => t.id === tabId) || null;
  const shownUrl = (u) => (u && u !== 'about:blank' ? u : '');
  let named = '';
  function drawTabs() {
    const t = cur();
    $('tabn').textContent = String(tabs.length);
    $('tabt').textContent = t ? (t.title || shownUrl(t.url) || 'New tab') : 'No tab';
    $('follow').setAttribute('aria-pressed', follow ? 'true' : 'false');
    if (document.activeElement !== url) url.value = t ? shownUrl(t.url) : '';
    if (!$('tabs').hidden) drawList();
    // The pane's handle says the page, and its "open in the browser" leads to it.
    const title = t && t.title ? L.squash(t.title, 60) : 'Agent browser', link = t && /^https?:/.test(t.url) ? t.url : null, sig = `${title}\n${link}`;
    if (sig !== named) { named = sig; A.setPane({ title, link }).catch(() => {}); }
  }
  function drawList() {
    $('tablist').innerHTML = tabs.map((t) => `<div class="tab" aria-current="${t.id === tabId}"><button type="button" class="go" data-tab="${esc(t.id)}"><b>${esc(t.title || shownUrl(t.url) || 'New tab')}</b><small>${t.id === active ? '<span class="ag">Last active · </span>' : ''}${esc(shownUrl(t.url) || 'about:blank')}</small></button><button type="button" class="ib" data-close="${esc(t.id)}" aria-label="Close tab"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join('');
  }
  function sheet(on) { $('tabs').hidden = !on; $('tabsbtn').setAttribute('aria-expanded', on ? 'true' : 'false'); if (on) drawList(); }
  $('tabsbtn').onclick = () => sheet($('tabs').hidden);
  $('tabs').addEventListener('click', (e) => {
    const go = e.target.closest('[data-tab]'), x = e.target.closest('[data-close]');
    if (x) return void post('/tabs/close', { id: x.dataset.close }).catch(fail);
    if (go) { sheet(false); return void post('/tab', { id: go.dataset.tab }).catch(fail); }
    if (e.target.closest('#newtab')) { sheet(false); return void post('/tabs/new', {}).then(() => url.focus(), fail); }
    if (e.target === $('tabs')) sheet(false);
  });
  $('follow').onclick = () => { follow = !follow; A.store.set('follow', follow); drawTabs(); post('/follow', { on: follow }).catch(fail); };
  $('go').addEventListener('submit', (e) => {
    e.preventDefault();
    const to = url.value.trim();
    if (!to) return;
    url.blur();
    drove();
    post('/nav', { action: 'goto', url: to }).then(() => canvas.focus({ preventScroll: true }), fail);
  });
  url.addEventListener('focus', () => setTimeout(() => url.select(), 0));
  for (const [id, action] of [['back', 'back'], ['fwd', 'forward'], ['reload', 'reload']]) $(id).onclick = () => { drove(); post('/nav', { action }).catch(fail); };
  $('retry').onclick = () => { say('Starting Chrome…'); A.post('/start', {}).catch((e) => say(e.message || 'Chrome did not start.', true, true)); };

  // A page that asks (alert, confirm, prompt) waits for an answer, and a headless browser draws no box for it.
  function ask(m) {
    $('ask').hidden = !m;
    if (!m) return;
    $('askt').textContent = `The page ${m.kind === 'alert' ? 'says' : 'asks'}: ${m.text || ''}`;
    $('askno').hidden = m.kind === 'alert';
  }
  $('askok').onclick = () => post('/dialog', { accept: true }).catch(fail);
  $('askno').onclick = () => post('/dialog', { accept: false }).catch(fail);

  // ---------- ◎: pointing at a thing of the page ----------
  // The pane's target (pick-in.js) asks what is under the pointer, at once; what is there is known only to
  // Chrome, a moment later. So the view asks Chrome as the pointer moves, lays a box where the answer says the
  // element is, and tells the target to look again: it finds the box, and the box says what it is.
  let picking = false, hit = null, pickEl = null, asking = false, want = null, finger = null;
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.aimeros === 'pick') setPicking(!!e.data.on); });
  function setPicking(on) {
    picking = on;
    if (on) { fingers.clear(); touch = null; pasteBox(false); } // the target reads a field's text: the box is emptied first
    else { hit = null; want = null; finger = null; if (pickEl) { pickEl.remove(); pickEl = null; } }
  }
  const pageOf = () => { const t = cur() || {}; return { title: t.title || '', url: /^https?:/.test(t.url || '') ? t.url : '' }; };
  A.refFor = (el) => {
    if (el.closest && el.closest('#pastebox')) return { el: box, kind: 'item', label: 'Agent browser · paste box', text: '' }; // never what is in it
    if (el !== canvas && !(el.classList && el.classList.contains('pickel'))) return null;
    return hit ? { el: pickEl || canvas, ...hit.ref } : { el: canvas, ...L.refOf({ page: pageOf() }, null) };
  };
  async function point(p) {
    want = p;
    if (asking) return;
    asking = true;
    while (want && picking) {
      const q = want;
      want = null;
      let r = null;
      try { r = await post('/pick', { x: q.x, y: q.y }); } catch {}
      if (r && picking) found(r, q);
    }
    asking = false;
  }
  function found(r, q) {
    hit = { ref: L.refOf(r, q) };
    if (pickEl) pickEl.remove();
    pickEl = document.createElement('div'); // a new one each time: the target remembers the last element it asked about
    pickEl.className = 'pickel';
    pickEl.dataset.what = hit.ref.what || hit.ref.kind;
    const b = r.el && r.el.box ? L.toView(r.el.box, shown, page) : { left: 0, top: 0, width: shown.w, height: shown.h };
    Object.assign(pickEl.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
    fitEl.appendChild(pickEl);
    // Look again: a finger that is down is told it moved (where it is), a mouse that it came over the box.
    if (finger) window.dispatchEvent(new PointerEvent('pointermove', { pointerId: finger.id, clientX: finger.x, clientY: finger.y, pointerType: 'touch', bubbles: true, cancelable: true }));
    else pickEl.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }));
  }
  const overPicture = (x, y) => { const p = L.toPage(x, y, canvas.getBoundingClientRect(), page, page.top); return p.inside ? p : null; };
  // These listen before the target's own (this script comes first), so they see what it will see.
  addEventListener('pointermove', (e) => {
    if (!picking || !e.isTrusted) return;
    if (e.pointerType === 'mouse') { const p = overPicture(e.clientX, e.clientY); if (p) point(p); return; }
    if (finger && e.pointerId === finger.id) aimed(e);
  }, true);
  addEventListener('pointerdown', (e) => {
    if (!picking || !e.isTrusted) return;
    if (e.pointerType === 'mouse') { const p = overPicture(e.clientX, e.clientY); if (p) point(p); return; }
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    aimed(e);
  }, true);
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (finger && e.pointerId === finger.id) finger = null; }, true);
  // A finger aims with a dot above it, which the target draws: where the dot is, is where to ask.
  function aimed(e) {
    finger.x = e.clientX; finger.y = e.clientY;
    requestAnimationFrame(() => {
      const dot = document.querySelector('[data-pickaim]');
      if (!dot || !picking) return;
      const p = overPicture(parseFloat(dot.style.left), parseFloat(dot.style.top));
      if (p) point(p);
    });
  }

  layout();
  watch();
})();
