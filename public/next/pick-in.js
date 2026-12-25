// The target picker's eye: turn a clicked element into a reference a person and an agent both read.
// One classic script, two homes. aimeros loads it to describe what it draws itself (markdown, code, tables).
// The server also adds it to every html page it serves in a pane: that page is sandboxed and aimeros cannot
// see into it, so here the page does its own highlighting and posts the reference up. Nothing comes in but
// "pick on/off" and the addresses plugins take from the parent window, and nothing goes out but the
// description of what was clicked (or, from a finger, of what it chose), or the address of a link a plugin takes.
(() => {
  const KIND = { P: 'paragraph', LI: 'list item', PRE: 'code block', TABLE: 'table', TR: 'table row', TD: 'cell', TH: 'cell', IMG: 'image', SVG: 'figure', CANVAS: 'figure', BLOCKQUOTE: 'quote', A: 'link', BUTTON: 'button', DT: 'field', DD: 'value', DL: 'fields', FIGURE: 'figure', VIDEO: 'video', AUDIO: 'audio', INPUT: 'field', TEXTAREA: 'field', SELECT: 'field' };
  const squash = (s, n = 280) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // A click lands on the innermost thing: a word in bold, a span in a line. Climb to the block that holds it.
  function block(el, root) {
    while (el && el !== root && el.parentElement && el.parentElement !== root) {
      if (el.namespaceURI === 'http://www.w3.org/2000/svg' && el.tagName.toLowerCase() !== 'svg') { el = el.parentElement; continue; }
      if (/^(IMG|CANVAS|VIDEO|AUDIO|INPUT|TEXTAREA|SELECT|BUTTON|LI|TR|PRE|H[1-6])$/.test(el.tagName)) break;
      if (!getComputedStyle(el).display.startsWith('inline')) break;
      el = el.parentElement;
    }
    return el;
  }

  // The headings above it, as the outline reads: "Setup › Run it".
  function headings(el, root) {
    const stack = [];
    for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (h === el || !(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break; // past the click
      const lv = +h.tagName[1];
      while (stack.length && stack[stack.length - 1].lv >= lv) stack.pop();
      stack.push({ lv, t: squash(h.textContent, 60) });
    }
    return stack.map((x) => x.t).filter(Boolean).join(' › ');
  }

  // A finger is blunter than a mouse: where the mouse takes a table's cell, it takes the row.
  function describe(el, root, finger) {
    root = root || document.body;
    el = block(el, root);
    const cell = finger && el.closest('td,th');
    if (cell && cell !== root && root.contains(cell.parentElement)) el = cell.parentElement;
    const tag = el.tagName.toUpperCase();
    const kind = /^H[1-6]$/.test(tag) ? 'heading' : KIND[tag] || (el.id ? `#${el.id}` : tag.toLowerCase());
    let text;
    if (tag === 'IMG') text = el.alt || (el.getAttribute('src') || '').split('/').pop();
    else if (tag === 'TR') text = [...el.cells].map((c) => squash(c.textContent, 60)).join(' | ');
    else if ('value' in el && typeof el.value === 'string' && tag !== 'LI' && tag !== 'BUTTON') text = el.value;
    else { const c = el.cloneNode(true); for (const b of c.querySelectorAll('button,script,style')) b.remove(); text = c.textContent; } // not a code block's "Copy"
    return { el, kind, at: headings(el, root), text: squash(text), id: el.id || undefined };
  }

  // One outline box, drawn over whatever the pointer is on. A finger's box also carries a tag above it that
  // says what is under the aim (kept inside `bounds`, the viewport unless told), and a ring once it is chosen.
  function boxer(doc) {
    let box = null, tag = null;
    const fixed = 'position:fixed;pointer-events:none;';
    return {
      show(el, o = {}) {
        if (!box) { box = doc.createElement('div'); box.setAttribute('data-pickbox', ''); box.style.cssText = fixed + 'z-index:2147483646;border:2px solid #e0a43a;background:rgba(224,164,58,.12);border-radius:4px;transition:all .06s'; doc.documentElement.appendChild(box); }
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px', boxShadow: o.locked ? '0 0 0 4px rgba(224,164,58,.3)' : '' });
        if (o.locked) box.setAttribute('data-locked', ''); else box.removeAttribute('data-locked');
        if (!o.tag) { if (tag) { tag.remove(); tag = null; } return; }
        if (!tag) { tag = doc.createElement('div'); tag.setAttribute('data-picktag', ''); tag.style.cssText = fixed + 'z-index:2147483647;box-sizing:border-box;background:#e0a43a;color:#1a1408;font:700 12px/1.3 system-ui,-apple-system,sans-serif;border-radius:8px;padding:4px 9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'; doc.documentElement.appendChild(tag); }
        const w = doc.defaultView, b = o.bounds || { left: 0, top: 0, right: w.innerWidth, bottom: w.innerHeight };
        tag.textContent = o.tag;
        tag.style.maxWidth = Math.max(60, b.right - b.left - 8) + 'px';
        const tw = tag.offsetWidth, th = tag.offsetHeight, x = o.x == null ? r.left + r.width / 2 : o.x;
        tag.style.left = Math.max(b.left + 4, Math.min(x - tw / 2, b.right - 4 - tw)) + 'px';
        tag.style.top = Math.max(b.top + 4, Math.min(r.top - 6 - th, b.bottom - 4 - th)) + 'px';
      },
      hide() { if (box) { box.remove(); box = null; } if (tag) { tag.remove(); tag = null; } },
    };
  }

  // How a reference reads in two parts: "line 12" and its text.
  const says = (ref) => ({ kind: `${ref.kind || ''}${ref.line ? ' ' + ref.line : ''}${ref.page ? ' ' + ref.page : ''}`, text: ref.text || '' });

  // ---------- a finger ----------
  // A finger covers what it points at and has nothing like a hover, so a touch (or a pen) does not pick the way
  // a click does. The aim is a dot AIM pixels above the finger: drag to aim, with the outline and a tag on what
  // is under the dot, and let go to choose. A tap is a drag that went nowhere. The choice stays outlined and is
  // told to `lock(ref)`; nothing is sent from here, and whoever asked draws the bar that says Use (features/
  // panes.js). A new touch lets go of the choice (`lock(null)`) and aims again. The page does not scroll under
  // the finger; held near the top or bottom edge, it scrolls by itself.
  //   touch({ root, hit(x, y) → { box, ref } | null, lock(ref | null), bounds?() → rect }) → { fingered(e), clear(), stop() }
  const AIM = 56, EDGE = 60, STEP = 8;
  const finger = (e) => e.pointerType === 'touch' || e.pointerType === 'pen';
  function touch({ root, hit, lock, bounds }) {
    const doc = root.ownerDocument, win = doc.defaultView, box = boxer(doc);
    const ear = root === doc.documentElement ? win : root; // a whole page listens where nothing stops it first
    const view = () => (bounds ? bounds() : { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight });
    let id = null, fx = 0, fy = 0, cur = null, locked = null, dot = null, scroller = null, raf = 0, last = -1e9;
    const was = { touchAction: root.style.touchAction, userSelect: root.style.userSelect, webkitUserSelect: root.style.webkitUserSelect, webkitTouchCallout: root.style.webkitTouchCallout };
    root.style.touchAction = 'none'; // set before the finger lands: the browser reads it on the way down

    // What scrolls under a point: the nearest thing that does, else the page.
    const scrolls = (el) => {
      for (; el && el.nodeType === 1; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(win.getComputedStyle(el).overflowY)) return el;
      return doc.scrollingElement || doc.documentElement;
    };
    function edges() {
      const v = view();
      if (scroller === doc.scrollingElement || scroller === doc.documentElement || scroller === doc.body) return v;
      const r = scroller.getBoundingClientRect();
      return { left: v.left, right: v.right, top: Math.max(v.top, r.top), bottom: Math.min(v.bottom, r.bottom) };
    }
    function aim() {
      const e = edges();
      // At the end of the page nothing more comes up from under the finger: there the dot comes down to meet it.
      const end = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 2;
      const ay = fy - (end ? AIM * Math.max(0, Math.min(1, (e.bottom - fy) / (2 * AIM))) : AIM);
      if (!dot) { dot = doc.createElement('div'); dot.setAttribute('data-pickaim', ''); dot.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #fff;background:#e0a43a;box-shadow:0 0 0 3px rgba(0,0,0,.35)'; doc.documentElement.appendChild(dot); }
      dot.style.left = fx + 'px'; dot.style.top = ay + 'px';
      cur = hit(fx, ay) || null;
      if (!cur) return box.hide();
      const s = says(cur.ref);
      box.show(cur.box, { tag: s.kind + (s.text ? ' · ' + squash(s.text, 28).replace(/\s+…$/, '…') : ''), x: fx, bounds: view() });
    }
    function tick() {
      raf = 0;
      if (id == null) return;
      const e = edges(), at = scroller.scrollTop;
      if (fy > e.bottom - EDGE) scroller.scrollTop += STEP; else if (fy - AIM < e.top + EDGE / 2) scroller.scrollTop -= STEP;
      if (scroller.scrollTop !== at) aim();
      raf = win.requestAnimationFrame(tick);
    }
    const move = (e) => { if (e.pointerId !== id) return; e.preventDefault(); fx = e.clientX; fy = e.clientY; aim(); };
    function lift() {
      id = null;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
      if (dot) { dot.remove(); dot = null; }
      for (const t of ['pointermove', 'pointerup', 'pointercancel']) win.removeEventListener(t, t === 'pointermove' ? move : up, true);
    }
    // A touch the system took away (pointercancel) chooses too: nothing leaves before Use, so nothing is lost.
    function up(e) {
      if (e.pointerId !== id) return;
      last = win.performance.now();
      lift();
      locked = cur;
      if (locked) { box.show(locked.box, { locked: true }); lock(locked.ref); } else box.hide();
    }
    function down(e) {
      if (!finger(e)) return;
      last = win.performance.now();
      e.preventDefault();
      if (id != null) return; // a second finger
      Object.assign(root.style, { userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' }); // no loupe, no callout
      id = e.pointerId; fx = e.clientX; fy = e.clientY;
      scroller = scrolls(e.target);
      locked = null; lock(null);
      win.addEventListener('pointermove', move, true);
      win.addEventListener('pointerup', up, true);
      win.addEventListener('pointercancel', up, true);
      aim();
      raf = win.requestAnimationFrame(tick);
    }
    // Without these iOS still scrolls, bounces and selects text under a finger, and a tap still ends in a click.
    const hold = (e) => { if (e.cancelable) e.preventDefault(); };
    const menu = (e) => { if (id != null || win.performance.now() - last < 1500) e.preventDefault(); };
    // The choice keeps its outline where the thing is, if the page moves under it.
    const follow = () => { if (locked && id == null) box.show(locked.box, { locked: true }); };
    ear.addEventListener('pointerdown', down, true);
    for (const t of ['touchstart', 'touchmove']) ear.addEventListener(t, hold, { capture: true, passive: false });
    ear.addEventListener('contextmenu', menu, true);
    doc.addEventListener('scroll', follow, true);
    win.addEventListener('resize', follow);
    function clear() { lift(); cur = locked = null; box.hide(); }
    return {
      // Was this click a finger's? One that follows a touch is the tap itself, already taken as a choice.
      fingered: (e) => finger(e) || win.performance.now() - last < 700,
      clear,
      stop() {
        clear();
        Object.assign(root.style, was);
        ear.removeEventListener('pointerdown', down, true);
        for (const t of ['touchstart', 'touchmove']) ear.removeEventListener(t, hold, { capture: true });
        ear.removeEventListener('contextmenu', menu, true);
        doc.removeEventListener('scroll', follow, true);
        win.removeEventListener('resize', follow);
      },
    };
  }

  window.aimerosPick = { describe, block, boxer, squash, says, finger, touch };

  // ---------- inside a sandboxed pane page ----------
  if (window.parent === window || !/^\/pane\//.test(location.pathname)) return;
  const box = boxer(document);
  let on = false, fingers = null;
  const over = (e) => { if (on && !finger(e) && e.target.nodeType === 1) box.show(block(e.target, document.body)); };
  function click(e) {
    if (!on) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (fingers && fingers.fingered(e)) return; // a tap chose; the app's bar sends
    const d = describe(e.target, document.body);
    set(false);
    parent.postMessage({ aimeros: 'picked', ref: { kind: d.kind, at: d.at, text: d.text, id: d.id, title: document.title || undefined } }, '*');
  }
  const swallow = (e) => { if (on) { e.preventDefault(); e.stopPropagation(); } };
  const key = (e) => { if (on && e.key === 'Escape') { set(false); parent.postMessage({ aimeros: 'pick-cancel' }, '*'); } };
  // A finger's choice goes up as it is made and let go of ("pick-lock", with a ref or null): the app draws the
  // bar, sends on Use, and says "pick-clear" on its ×.
  function hit(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || el === document.documentElement || el === document.body) return null;
    const d = describe(el, document.body, true);
    return { box: d.el, ref: { kind: d.kind, at: d.at, text: d.text, id: d.id } };
  }
  function set(v) {
    on = v;
    document.documentElement.style.cursor = v ? 'crosshair' : '';
    if (!v) box.hide();
    if (v && !fingers) fingers = touch({ root: document.documentElement, hit, lock: (ref) => parent.postMessage({ aimeros: 'pick-lock', ref }, '*') });
    if (!v && fingers) { fingers.stop(); fingers = null; }
  }
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.aimeros === 'pick-clear' && fingers) fingers.clear(); });
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.aimeros === 'pick') set(!!e.data.on); });

  // ---------- links a plugin takes ----------
  // The app says which addresses open as a plugin's view (regular expressions, nothing else). A plain click on
  // such a link stays here and the address goes up; Cmd or Ctrl+click, and every other link, go where they go.
  let taken = [];
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || e.data.aimeros !== 'links' || !Array.isArray(e.data.links)) return;
    taken = [];
    for (const re of e.data.links.slice(0, 200)) { try { taken.push(new RegExp(String(re), 'i')); } catch {} }
  });
  addEventListener('click', (e) => {
    if (on || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !taken.length) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !/^https?:\/\//i.test(a.href) || !taken.some((re) => re.test(a.href))) return;
    e.preventDefault();
    parent.postMessage({ aimeros: 'link', url: a.href }, '*');
  });
  parent.postMessage({ aimeros: 'links?' }, '*');
  addEventListener('pointerover', over, true);
  addEventListener('click', click, true);
  for (const t of ['pointerdown', 'mousedown', 'mouseup', 'pointerup']) addEventListener(t, swallow, true);
  addEventListener('keydown', key, true);
})();
