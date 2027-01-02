// The Browser view's arithmetic, with no DOM: where a point of the picture is on the page, what a key press is
// to the page, how a thing pointed at reads. Node tests it (test/plugin-browser.test.js); the page uses it as LB.
((root) => {
  const squash = (s, n = 200) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // The picture fitted into the stage, whole: → { w, h, scale } in CSS pixels. `page` is the page's own size.
  function fit(stage, page) {
    if (!(page.w > 0 && page.h > 0 && stage.w > 0 && stage.h > 0)) return { w: 0, h: 0, scale: 1 };
    const scale = Math.min(stage.w / page.w, stage.h / page.h);
    return { w: Math.round(page.w * scale), h: Math.round(page.h * scale), scale };
  }
  // A point of the window → the page's own coordinates. `rect` is where the picture is drawn now (zoomed or
  // not), `page` the size of what it shows, `top` what the browser keeps above the page inside the picture.
  function toPage(clientX, clientY, rect, page, top = 0) {
    if (!(rect.width > 0 && rect.height > 0)) return { x: 0, y: 0, inside: false };
    const fx = (clientX - rect.left) / rect.width, fy = (clientY - rect.top) / rect.height;
    return { x: Math.round(clamp(fx, 0, 1) * page.w), y: Math.round(clamp(fy, 0, 1) * page.h - top), inside: fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1 };
  }
  // A box of the page → the same box over the picture as it is drawn unzoomed (`shown`: its CSS size).
  function toView(box, shown, page) {
    const k = page.w > 0 ? shown.w / page.w : 1;
    const x = clamp(box[0], 0, page.w), y = clamp(box[1], 0, page.h);
    return { left: x * k, top: y * k, width: Math.max(2, (Math.min(page.w, box[0] + box[2]) - x) * k), height: Math.max(2, (Math.min(page.h, box[1] + box[3]) - y) * k) };
  }

  // The protocol's modifier bits.
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  // The text a key press types, if it types any: a character, and Enter's return. A shortcut types none.
  function keyText(e) {
    if (e.ctrlKey || e.metaKey) return '';
    if (e.key === 'Enter') return '\r';
    return typeof e.key === 'string' && [...e.key].length === 1 ? e.key : '';
  }
  const VK = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };
  // A key event of the pane → what the backend's /input takes.
  function keyEvent(e, down) {
    const vk = e.keyCode || VK[e.key] || (typeof e.key === 'string' && e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
    return { k: 'key', t: down ? 'down' : 'up', key: e.key, code: e.code || '', vk, text: down ? keyText(e) : '', mod: mods(e), rep: !!e.repeat, loc: e.location || 0 };
  }
  // A key of the bar a phone has none of.
  const named = (key, down) => ({ k: 'key', t: down ? 'down' : 'up', key, code: key === ' ' ? 'Space' : key, vk: VK[key] || 0, text: down && key === 'Enter' ? '\r' : '', mod: 0, rep: false, loc: 0 });

  // What a phone's keyboard did to the field, as the page must hear it: how many characters to take back, and
  // what to type. `sent` is what the page already got of the word being composed, `now` what the field holds of it.
  function typed(sent, now) {
    let i = 0;
    const a = [...sent], b = [...now];
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return { back: a.length - i, text: b.slice(i).join('') };
  }

  // The text of this device's clipboard, from whoever will give it: each reader is asked in turn, and one that
  // is not there, refuses, fails or has no text is passed over. → the text, or null: the user pastes by hand.
  // Nothing is said of why a reader failed: an error's words could carry what it read.
  async function clip(readers) {
    for (const read of readers) {
      try { const text = await read(); if (typeof text === 'string' && text) return text; } catch {}
    }
    return null;
  }

  // The wheel, in pixels whatever the mouse counts in.
  const wheel = (e, page) => { const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? (page.h || 800) : 1; return { dx: e.deltaX * k, dy: e.deltaY * k }; };

  // A thing of the page the user pointed at → the reference (docs/plugins.md, "What the user points at").
  //   label "Agent browser · <page> · <element>", the element's own words and a selector an agent can use, the page's address
  function refOf(hit, at) {
    const page = (hit && hit.page) || {}, el = hit && hit.el;
    let host = '';
    try { host = page.url ? new URL(page.url).host : ''; } catch {}
    const title = squash(page.title, 70) || host || 'page';
    if (!el) return { kind: 'point', label: squash(`Agent browser · ${title} · point ${at ? `${at.x}, ${at.y}` : ''}`, 200), text: '', url: page.url || undefined };
    const name = el.name || squash(el.text, 50);
    const what = `${el.role || el.tag}${name ? ` "${squash(name, 60)}"` : ''}`;
    const text = [el.text ? squash(el.text, 300) : '', `selector: ${el.selector}`, el.href ? `href: ${squash(el.href, 200)}` : ''].filter(Boolean).join(' · ');
    return { kind: 'element', label: squash(`Agent browser · ${title} · ${what}`, 200), text: squash(text, 600), url: page.url || undefined, what };
  }

  const api = { squash, clamp, fit, toPage, toView, mods, keyText, keyEvent, named, typed, clip, wheel, refOf, VK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LB = api;
})(typeof window !== 'undefined' ? window : globalThis);
