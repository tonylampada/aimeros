// The target picker's eye: turn a clicked element into a reference a person and an agent both read.
// One classic script, two homes. aimeros loads it to describe what it draws itself (markdown, code, tables).
// The server also adds it to every html page it serves in a pane: that page is sandboxed and aimeros cannot
// see into it, so here the page does its own highlighting and posts the reference up. Nothing comes in but
// "pick on/off" and the addresses plugins take from the parent window, and nothing goes out but the
// description of what was clicked, or the address of a link a plugin takes.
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

  function describe(el, root) {
    root = root || document.body;
    el = block(el, root);
    const tag = el.tagName.toUpperCase();
    const kind = /^H[1-6]$/.test(tag) ? 'heading' : KIND[tag] || (el.id ? `#${el.id}` : tag.toLowerCase());
    let text;
    if (tag === 'IMG') text = el.alt || (el.getAttribute('src') || '').split('/').pop();
    else if (tag === 'TR') text = [...el.cells].map((c) => squash(c.textContent, 60)).join(' | ');
    else if ('value' in el && typeof el.value === 'string' && tag !== 'LI' && tag !== 'BUTTON') text = el.value;
    else { const c = el.cloneNode(true); for (const b of c.querySelectorAll('button,script,style')) b.remove(); text = c.textContent; } // not a code block's "Copy"
    return { el, kind, at: headings(el, root), text: squash(text), id: el.id || undefined };
  }

  // One outline box, drawn over whatever the pointer is on.
  function boxer(doc) {
    let box = null;
    return {
      show(el) {
        if (!box) { box = doc.createElement('div'); box.setAttribute('data-pickbox', ''); box.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #e0a43a;background:rgba(224,164,58,.12);border-radius:4px;transition:all .06s'; doc.documentElement.appendChild(box); }
        const r = el.getBoundingClientRect();
        Object.assign(box.style, { left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px' });
      },
      hide() { if (box) { box.remove(); box = null; } },
    };
  }

  window.aimerosPick = { describe, block, boxer, squash };

  // ---------- inside a sandboxed pane page ----------
  if (window.parent === window || !/^\/pane\//.test(location.pathname)) return;
  const box = boxer(document);
  let on = false;
  const over = (e) => { if (on && e.target.nodeType === 1) box.show(block(e.target, document.body)); };
  function click(e) {
    if (!on) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const d = describe(e.target, document.body);
    set(false);
    parent.postMessage({ aimeros: 'picked', ref: { kind: d.kind, at: d.at, text: d.text, id: d.id, title: document.title || undefined } }, '*');
  }
  const swallow = (e) => { if (on) { e.preventDefault(); e.stopPropagation(); } };
  const key = (e) => { if (on && e.key === 'Escape') { set(false); parent.postMessage({ aimeros: 'pick-cancel' }, '*'); } };
  function set(v) {
    on = v;
    document.documentElement.style.cursor = v ? 'crosshair' : '';
    if (!v) box.hide();
  }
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
