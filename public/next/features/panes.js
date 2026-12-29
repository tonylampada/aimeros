import { showFile, dispose } from './viewers/files.js';
import { save } from '../save.js';

// Panes: the right half. A strip with one handle per pane of the space, an address line, and the active pane.
// Everything is drawn from AM.state. The one thing kept here is the DOM node of each pane: it is made the first
// time the pane is active and stays, hidden, until the pane leaves the state, so a page keeps its scroll and
// its state across pane and space switches. A node is never moved either: moving an iframe reloads it.
export function mount(AM) {
  const { esc, icon, toast, isPhone } = AM.ui;
  // ---------- pane kinds ----------
  // A built-in pane is one aimeros draws itself, with no file or page behind it (schedules, files, changes, a
  // browser's start page). Each lives in its own feature, which registers it here:
  //   AM.paneKind(kind, { title, icon, blurb, draw(node, pane, space), reload?, addr?(pane, space) → html,
  //                       count?(pane, space) → number, source?(pane, space) → text, order })
  // `draw` fills the node the first time and again on every state push while the pane exists, so it must be cheap
  // and keep what the user is doing. `addr` replaces the address line; `source` is the text on its default one.
  const kinds = AM.paneKinds = AM.paneKinds || {};
  AM.paneKind = (kind, def) => { kinds[kind] = { kind, ...def }; for (const [id, n] of nodes) { const p = findPane(id); if (p && p.kind === kind) fill(n, p); } render(); };
  // Until its feature registers, a built-in pane draws blank.
  const PENDING = { icon: 'file', draw: () => {} };
  const builtin = (p) => (p.kind !== 'url' && !p.path && !p.url ? kinds[p.kind] || PENDING : null);
  // A view of a plugin (features/plugins.js): `kind: "plugin"`, its address `plugin:<id>/<view>?…` in `url`.
  const plugin = (p) => p.kind === 'plugin';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const strip = $('#panestrip'), addr = $('#addr'), view = $('#view');
  // ---------- what to show ----------
  // `local` is what a click just asked for. It is drawn at once and dropped when the next state arrives.
  let local = null;
  let picking = null; // the target picker, while it is on: { id, stop }
  function cur() {
    const sp = AM.space();
    if (!sp) return null;
    const mine = local && local.space === sp.id && local.rev === AM.state.rev ? local : sp;
    return { sp, panes: mine.panes, active: mine.active };
  }
  const findPane = (id) => { for (const s of AM.state.spaces) { const p = s.panes.find((x) => x.id === id); if (p) return p; } return null; };
  const spaceOfPane = (id) => AM.state.spaces.find((s) => s.panes.some((p) => p.id === id)) || null;

  const base = (path) => String(path || '').split('/').filter(Boolean).pop() || '';
  const urlOf = (p) => { try { return new URL(p.url); } catch { return null; } };
  const bare = (url) => String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  // The path as the space sees it: its folder's name, then the way down from there.
  function source(p, sp) {
    const k = builtin(p);
    if (k) { const f = k.source ? k.source(p, sp) : base(sp && sp.folder); return { text: f, html: esc(f) }; }
    if (p.kind === 'url') return { text: bare(p.url), html: esc(bare(p.url)) };
    if (plugin(p)) return { text: p.url, html: esc(p.url) };
    const folder = String((sp && sp.folder) || '').replace(/\/+$/, '');
    if (folder && p.path.startsWith(folder + '/')) {
      const rel = p.path.slice(folder.length + 1);
      return { text: `${base(folder)}/${rel}`, html: `<b>${esc(base(folder))}/</b>${esc(rel)}` };
    }
    return { text: p.path, html: esc(p.path) };
  }
  // "Open in browser" on an html page: the page is sandboxed there too, so its address takes this device's
  // signature for the pane (AM.signed), or the files beside the page would not load.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-popout][data-sign]');
    if (!a || a.getAttribute('href').startsWith('/v/')) return;
    const pre = AM.signedNow(a.dataset.sign), href = a.getAttribute('href');
    if (pre) { a.setAttribute('href', pre + href); return; }
    e.preventDefault();
    AM.signed(a.dataset.sign).then((p) => window.open(p + href, '_blank', 'noopener'), () => {});
  }, true);
  const fileUrl = (p) => `/pane/${p.id}/f/${encodeURIComponent(base(p.path))}`;
  // An html pane opens on the /f/ address, so the files beside it still resolve in the new tab.
  const outside = (p) => (p.kind === 'url' ? p.url : p.kind === 'html' ? fileUrl(p) : `/pane/${p.id}/raw`);

  // A site's own favicon. One that failed once is not asked for again.
  const noFav = new Set();
  const fav = (p) => { const u = urlOf(p); return u && !noFav.has(u.origin) ? `<img class="fav-img" src="${esc(u.origin)}/favicon.ico" data-origin="${esc(u.origin)}" alt="" referrerpolicy="no-referrer">` : ''; };
  const paneIcon = (p) => (plugin(p) ? AM.plugins.icon(p) : builtin(p) ? icon(builtin(p).icon || 'file') : p.kind === 'url' ? fav(p) || icon('globe') : icon(p.kind === 'html' ? 'code' : p.kind === 'image' ? 'image' : p.kind === 'drawing' ? 'shapes' : 'file'));
  const letter = (p) => { const u = urlOf(p); return ((u && u.host.replace(/^www\./, '')) || p.title || '?')[0].toUpperCase(); };
  // An <img> error does not bubble, so both listeners capture.
  function favFailed(e) {
    const img = e.target;
    if (!img.matches || !img.matches('img.fav-img')) return;
    noFav.add(img.dataset.origin);
    const holder = img.closest('[data-pane]'), p = holder && findPane(holder.dataset.pane);
    if (img.closest('.bcard')) img.replaceWith(p ? letter(p) : '');
    else img.outerHTML = icon('globe');
  }
  strip.addEventListener('error', favFailed, true);
  view.addEventListener('error', favFailed, true);

  // ---------- the strip ----------
  strip.innerHTML = `<div class="ptabs noscroll" data-reorder="panes" role="tablist"></div><button class="ib sm" data-add aria-label="Add a pane">${icon('plus')}</button>`;
  const tabs = $('.ptabs', strip), plus = $('[data-add]', strip);
  let stripHtml = null, stripState = null, stripOn = null;
  function drawStrip(c) {
    if (AM.ui.busy(strip)) return;
    plus.hidden = !c;
    const html = c ? c.panes.map((p) => {
      const src = source(p, c.sp).text;
      // A built-in pane may count what it lists: "Schedules · 4".
      const k = builtin(p), n = k && k.count ? k.count(p, c.sp) : null;
      return `<div class="ptab ${p.id === c.active ? 'on' : ''}" data-pane="${esc(p.id)}" data-rid="${esc(p.id)}" data-rn role="tab" title="${esc(src)}"><span class="ti ${esc(p.kind)}">${paneIcon(p)}</span><span class="tt" data-rename="pane:${esc(p.id)}">${esc(p.title)}</span>${n == null ? '' : `<span class="tn"> · ${n}</span>`}<button class="tx" data-close aria-label="Close pane">${icon('x')}</button></div>`;
    }).join('') : '';
    // A push that changes nothing here leaves the handles alone. The same state coming again is the gesture
    // engine asking for a redraw: a name or an order it left on screen has to go back to what the state says.
    const again = AM.state === stripState;
    stripState = AM.state;
    if (html === stripHtml && !again) return;
    tabs.innerHTML = stripHtml = html;
    const on = $('.ptab.on', tabs);
    if (on && c.active !== stripOn && tabs.scrollWidth > tabs.clientWidth) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    stripOn = c ? c.active : null;
  }

  // ---------- one node per pane ----------
  const nodes = new Map(); // pane id -> its node
  // ---------- the browser extension (extension/README.md) ----------
  // Its content script speaks on this page through postMessage: it says it is there and which domains it unlocked
  // (it drops their framing headers in our frames), tells about a frame the browser refused, and unlocks a domain.
  const ext = { on: false, unlocked: [], refused: new Set() };
  const domainOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
  const unlocked = (url) => { const d = domainOf(url); return !!d && ext.unlocked.some((u) => d === u || d.endsWith('.' + u)); };
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.aimeros !== 'ext') return;
    if (m.type === 'state') { ext.on = true; ext.unlocked = Array.isArray(m.unlocked) ? m.unlocked : []; }
    else if (m.type === 'blocked') { if (unlocked(m.url)) return; ext.refused.add(domainOf(m.url)); }
    else if (m.type === 'unlocked') {
      if (!m.ok) toast(`Could not unlock ${m.domain}: ${m.error || 'the extension refused'}`);
      for (const b of view.querySelectorAll('[data-unlock]')) { b.disabled = false; b.textContent = `Unlock ${b.dataset.unlock}`; }
      return;
    }
    else return;
    render();
  });
  window.postMessage({ aimeros: 'page', type: 'hello' }, location.origin);

  // A site that refuses framing (the server's check, or the browser as the extension saw it), unless unlocked;
  // and an http page under an https aimeros (the browser would block it).
  const refused = (p) => (p.frameable === false || ext.refused.has(domainOf(p.url))) && !unlocked(p.url);
  const mixed = (p) => /^http:/i.test(p.url || '') && location.protocol === 'https:';
  const blocked = (p) => refused(p) || mixed(p);
  const shapeOf = (p) => (plugin(p) ? AM.plugins.shape(p) : p.kind === 'url' ? (blocked(p) ? (ext.on && refused(p) && !mixed(p) ? 'card unlockable' : 'card') : 'frame') : builtin(p) ? `builtin ${p.kind}` : p.kind);

  function card(p) {
    const d = domainOf(p.url) || bare(p.url), canUnlock = ext.on && refused(p) && !mixed(p);
    const why = mixed(p) ? 'An http:// page cannot show inside https:// AimerOS' : `${d} won't open here`;
    const tab = (cls) => `<a${cls ? ` class="${cls}"` : ''} href="${esc(p.url)}" target="_blank" rel="noopener" data-outside>Open in a tab${icon('ext')}</a>`;
    return `<div class="bcard"><div class="fav">${fav(p) || esc(letter(p))}</div><h3>${esc(p.title)}</h3><div class="burl">${esc(bare(p.url))}</div>
      <div class="why" title="${esc(p.reason || '')}">${icon('shield')}<span>${esc(why)}</span></div>${p.frameable === false && p.reason ? `<div class="reason">${esc(p.reason)}</div>` : ''}
      <div class="acts">${canUnlock ? `<button class="primary" data-unlock="${esc(d)}">Unlock ${esc(d)}</button>${tab('')}` : `${tab('primary')}<button data-copyurl="${esc(p.url)}">${icon('copy')}Copy link</button>`}</div></div>`;
  }

  function fill(n, p) {
    const shape = shapeOf(p);
    n.dataset.shape = shape;
    n.dataset.url = p.url || '';
    n.className = `pane ${shape}${n.classList.contains('on') ? ' on' : ''}`;
    const title = esc(p.title);
    if (shape === 'frame') n.innerHTML = `<iframe src="${esc(p.url)}" title="${title}" referrerpolicy="no-referrer"></iframe>`;
    else if (shape.startsWith('card')) n.innerHTML = card(p);
    else if (plugin(p)) AM.plugins.fill(n, p);
    else if (builtin(p)) { n.innerHTML = ''; builtin(p).draw(n, p, spaceOfPane(p.id)); }
    else showFile(n, p);
  }
  function make(p) {
    const n = document.createElement('div');
    n.dataset.pane = p.id;
    view.appendChild(n);
    nodes.set(p.id, n);
    fill(n, p);
    return n;
  }
  function reload(id) {
    const n = nodes.get(id), p = AM.state && findPane(id);
    if (!n || !p) return;
    const shape = n.dataset.shape;
    if (shape === 'frame' || shape === 'plugin') {
      const f = $('iframe', n);
      f.src = f.getAttribute('src');
    } else if (plugin(p)) fill(n, p);
    else if (builtin(p)) (builtin(p).reload || builtin(p).draw)(n, p, spaceOfPane(p.id));
    else if (!shape.startsWith('card')) showFile(n, p);
  }

  const empty = document.createElement('div');
  empty.className = 'pempty';
  view.appendChild(empty);
  let emptyKey = null, tilesSig = null;
  // One tile per built-in kind: what can open here. And one that makes a file: a new diagram in the space's folder.
  const tiles = (sp) => `<div class="ptiles">${Object.values(kinds).sort((a, b) => (a.order || 99) - (b.order || 99)).map((k) =>
    `<button class="ptile" data-kind="${esc(k.kind)}"><span class="pti">${icon(k.icon || 'file')}</span><span class="ptx"><b>${esc(k.title)}</b><small>${esc(k.blurb || '')}</small></span>${sp && sp.panes.some((p) => p.kind === k.kind) ? '<em>open</em>' : ''}</button>`).join('')}${
    AM.plugins.launchers().map((l) => `<button class="ptile" data-open="${esc(l.target)}"><span class="pti">${icon(l.icon)}</span><span class="ptx"><b>${esc(l.title)}</b><small>${esc(l.blurb)}</small></span>${sp && sp.panes.some((p) => p.url === l.target) ? '<em>open</em>' : ''}</button>`).join('')}${
    sp && sp.folder ? `<button class="ptile" data-new="drawing"><span class="pti">${icon('shapes')}</span><span class="ptx"><b>New diagram</b><small>Draw on a blank canvas, kept as a file</small></span></button>` : ''}</div>`;
  function drawEmpty(c) {
    const key = !c ? 'nospace' : !c.panes.length ? 'none' : !c.panes.some((p) => p.id === c.active) ? 'pick' : '';
    empty.hidden = !key;
    const sig = Object.keys(kinds).join() + (c && c.sp.folder ? ' +' : '') + AM.plugins.launchers().map((l) => l.target).join();
    if (key === emptyKey && (key !== 'none' || tilesSig === sig)) return;
    tilesSig = sig;
    emptyKey = key;
    empty.innerHTML = key === 'nospace' ? '<h3>No space here</h3><p>Panes belong to a space, and this terminal is in none.</p>'
      : key === 'none' ? `<h3>Open a pane</h3><p>Beside the conversation. An agent can too, with <code>aimeros pane open</code>.</p>${tiles(c.sp)}`
      : key === 'pick' ? '<h3>No pane picked</h3><p>Pick one from the strip above.</p>' : '';
  }

  function drawView(c) {
    const all = new Set();
    for (const s of AM.state.spaces) for (const p of s.panes) all.add(p.id);
    for (const [id, n] of nodes) if (!all.has(id)) { dispose(n); n.remove(); nodes.delete(id); }
    const here = new Set(c ? c.panes.map((p) => p.id) : []);
    for (const [id, n] of nodes) if (!here.has(id)) n.classList.remove('on');
    (c ? c.panes : []).forEach((p, i) => {
      let n = nodes.get(p.id);
      if (!n && p.id === c.active) n = make(p);
      if (!n) return;
      // The framing check came back (the iframe gives way to the card), or the pane went to another address.
      if (n.dataset.shape !== shapeOf(p) || n.dataset.url !== (p.url || '')) fill(n, p);
      else if (builtin(p)) builtin(p).draw(n, p, c.sp);
      n.style.order = i + 1;
      n.classList.toggle('on', p.id === c.active);
    });
    for (const media of $$('video, audio', view)) {
      if (!media.paused && !media.closest('.pane.on')) media.pause();
    }
    drawEmpty(c);
  }

  // ---------- the address line ----------
  let addrHtml = null;
  function drawAddr(c) {
    const p = c && c.panes.find((x) => x.id === c.active);
    const k = p && builtin(p);
    const html = p && plugin(p) ? AM.plugins.addr(p) : k && k.addr ? k.addr(p, c.sp)
      : k ? `<div class="src" title="${esc(source(p, c.sp).text)}">${icon('folder')}<span><bdi dir="ltr">${source(p, c.sp).html}</bdi></span><span class="live">live</span></div><button class="ib sm" data-reload="${esc(p.id)}" aria-label="Reload">${icon('reload')}</button>`
      : p ? `<div class="src" title="${esc(source(p, c.sp).text)}">${icon(p.kind === 'url' ? 'globe' : 'folder')}${p.kind === 'url' ? `<input data-nav="${esc(p.id)}" value="${esc(p.url)}" aria-label="Address" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false">` /* features/browser.js */ : `<span dir="${p.path ? 'rtl' : 'ltr'}"><bdi dir="ltr">${source(p, c.sp).html}</bdi></span><span class="live">live</span>`}</div><button class="ib sm" data-target aria-label="Point at something to reference it in the chat" title="Point at something to reference it in the chat">${icon('target')}</button><button class="ib sm" data-reload="${esc(p.id)}" aria-label="Reload">${icon('reload')}</button>${p.path ? `<button class="ib sm" data-save="${esc(p.id)}" aria-label="Save to this device" title="Save to this device">${icon('download')}</button>` : ''}<a class="ib sm" data-popout${p.kind === 'html' ? ` data-sign="pane:${esc(p.id)}"` : ''} href="${esc(outside(p))}" target="_blank" rel="noopener" aria-label="Open in browser">${icon('ext')}</a>` : '';
    if (html !== addrHtml) addr.innerHTML = addrHtml = html;
  }

  function render() {
    if (!AM.state) return;
    const c = cur();
    if (picking && (!c || c.active !== picking.id)) stopPick();
    drawStrip(c);
    drawView(c);
    drawAddr(c);
  }

  // ---------- clicks ----------
  // The result is drawn before the request goes out. A refusal puts the state back.
  function ask(path, id, next, first) {
    const c = cur();
    if (!c) return;
    local = { space: c.sp.id, rev: AM.state.rev, ...next(c) };
    render();
    Promise.resolve(first).then(() => AM.api(path, { space: c.sp.id, pane: id })).catch(() => { local = null; render(); });
  }
  const switchTo = (id) => { const c = cur(); if (c && c.active !== id) ask('/api/pane/switch', id, (x) => ({ panes: x.panes, active: id })); };
  // The same neighbour the store picks: the one to the right, else the one to the left.
  // A diagram saves itself (viewers/drawing.js): what it has not sent yet goes out before the server is asked to
  // close its pane, since a save is to a pane and a closed one takes none.
  const closePane = (id) => (nodes.get(id)?.dataset.dirty && !confirm('This pane has unsaved changes. Close it anyway?')) || ask('/api/pane/close', id, (c) => {
    const i = c.panes.findIndex((p) => p.id === id), panes = c.panes.filter((p) => p.id !== id);
    return { panes, active: c.active === id ? ((panes[i] || panes[i - 1] || {}).id || null) : c.active };
  }, nodes.get(id)?.drawing?.flush().catch(() => {}));

  strip.addEventListener('click', (e) => {
    if (e.target.closest('.editing')) return;
    if (e.target.closest('[data-add]')) return openAdder();
    const tab = e.target.closest('.ptab');
    if (!tab) return;
    if (e.target.closest('[data-close]')) return closePane(tab.dataset.pane);
    switchTo(tab.dataset.pane);
  });
  addr.addEventListener('click', (e) => {
    const b = e.target.closest('[data-reload]');
    if (b) reload(b.dataset.reload);
    if (e.target.closest('[data-target]')) (picking ? stopPick() : startPick());
    // The file of the pane, as it is on disk (save.js).
    const s = e.target.closest('[data-save]'), p = s && findPane(s.dataset.save);
    if (p) save(`/pane/${p.id}/raw`, base(p.path));
  });

  // ---------- the target: point at a thing in the pane, and a reference to it lands in the chat's tray ----------
  // What aimeros draws itself (markdown, code, tables, images, PDF) is picked here. An html pane is a sandbox
  // aimeros cannot see into: its page carries pick-in.js and posts back what was clicked. A site in a frame
  // shows nothing to anyone, so the reference is the page itself: one button over the pane, the same for a
  // mouse and a finger (a diagram too). A plugin's view carries pick-in.js like an html pane, and can say what
  // its things are (docs/plugins.md, "What the user points at").
  const P = () => window.aimerosPick;
  // Only plain strings of a sane size come back from a page.
  // `label` and `url` are what a page said of its own thing (pick-in.js, `named`); the address is a web one.
  const clean = (r) => {
    const o = {};
    for (const [k, n] of [['kind', 300], ['at', 300], ['text', 1000], ['id', 300], ['label', 300], ['url', 2000]]) if (r && typeof r[k] === 'string' && r[k]) o[k] = r[k].slice(0, n);
    if (o.url && !/^https?:\/\//i.test(o.url)) delete o.url;
    return o;
  };
  function stopPick() {
    if (!picking) return;
    const p = picking; picking = null;
    p.stop();
    document.body.classList.remove('picking');
    AM.emit('panes.picking', false);
  }
  // The line of a source file under a point: its number, its text, and a range to outline.
  function lineAt(code, x, y) {
    let node, off;
    if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); if (c) { node = c.offsetNode; off = c.offset; } }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
    if (!node || !code.contains(node)) return null;
    const r = document.createRange(); r.setStart(code, 0); r.setEnd(node, off);
    const before = r.toString(), all = code.textContent;
    const start = before.lastIndexOf('\n') + 1;
    let end = all.indexOf('\n', start); if (end < 0) end = all.length;
    const range = document.createRange(), walk = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let pos = 0, set = false;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const len = t.length;
      if (!set && pos + len >= start) { range.setStart(t, start - pos); set = true; }
      if (set && pos + len >= end) { range.setEnd(t, end - pos); break; }
      pos += len;
    }
    return { line: before.split('\n').length, text: all.slice(start, end), range };
  }
  // What a point in a pane aimeros drew refers to: { box (anything with a rect), ref }.
  function pointAt(n, p, e, finger) {
    const el = e.target;
    if (!(el instanceof Element) || !n.contains(el) || el.closest('.tools, .vflip, .ebar, .ebanner, .cm-panels')) return null;
    if (el.tagName === 'CANVAS' && n.dataset.page) return { box: el, ref: { kind: 'page', page: n.dataset.page } };
    // The editor (viewers/editor.js) answers for its own lines.
    const ed = el.closest('.cm-editor');
    if (ed) { const l = ed.lineAt && ed.lineAt(e.clientX, e.clientY); return l && { box: l.box, ref: { kind: 'line', line: String(l.line), text: P().squash(l.text) } }; }
    const code = el.closest('pre.txt code') || (el.matches('pre.txt') && el.querySelector('code'));
    if (code) { const l = lineAt(code, e.clientX, e.clientY); return l && { box: l.range, ref: { kind: 'line', line: String(l.line), text: P().squash(l.text) } }; }
    const tr = el.closest('table tr');
    if (tr && !el.closest('.doc')) return { box: tr, ref: { kind: 'row', line: String(tr.rowIndex + 1), text: P().squash([...tr.cells].map((c) => c.textContent).join(' | ')) } };
    if (p.kind === 'image' && el.tagName === 'IMG') return { box: el, ref: { kind: 'image' } };
    const root = el.closest('.doc') || n;
    if (el === root) return null;
    const d = P().describe(el, root, finger);
    return { box: d.el, ref: { kind: d.kind, at: d.at, text: d.text, id: d.id } };
  }
  function startPick() {
    const c = cur(), p = c && c.panes.find((x) => x.id === c.active), n = p && nodes.get(p.id);
    if (!n) return;
    const done = (ref) => {
      const take = picking && picking.take;
      stopPick();
      const r = { pane: p.title, src: p.kind === 'url' ? p.url : p.path || (plugin(p) ? p.url : undefined), ...ref };
      if (take) return take(r); // whoever asked for it keeps it ('panes.pick', below), and the pane stays on screen
      AM.emit('pane.ref', r);
      if (isPhone()) AM.phone('chat');
    };
    const key = (e) => { if (e.key === 'Escape') stopPick(); };
    // A finger does not pick on the way down (pick-in.js, "a finger"): it aims, lets go, and what it chose waits
    // in a bar for Use, which sends what a click would have. × lets go of it; a new touch does too.
    let bar = null, hint = null;
    const offer = (ref, clear) => {
      if (hint) { hint.remove(); hint = null; }
      if (bar) { bar.remove(); bar = null; }
      if (!ref || !ref.kind) return;
      const s = P().says(ref);
      bar = document.createElement('div');
      bar.className = 'pickbar';
      bar.innerHTML = `<div><small>${esc(s.kind)}</small><span>${esc(s.text || p.title)}</span></div><button data-no aria-label="Clear">×</button><button data-use>Use</button>`;
      bar.onclick = (e) => {
        if (e.target.closest('[data-use]')) done(ref);
        else if (e.target.closest('[data-no]')) { offer(null); clear(); }
      };
      view.appendChild(bar);
    };
    const fingerHint = () => {
      if (!matchMedia('(hover: none) and (pointer: coarse)').matches) return;
      hint = document.createElement('div');
      hint.className = 'pickhint';
      hint.textContent = 'Touch and drag: the dot above your finger aims. Let go to choose.';
      view.appendChild(hint);
    };
    // One button over the whole pane, for a pane nothing can be pointed at inside of.
    const veil = (label, ref) => {
      const v = document.createElement('button');
      v.className = 'pickveil';
      v.innerHTML = `<span>${icon('target')}${label}</span>`;
      v.onclick = () => done(ref);
      n.appendChild(v);
      return () => v.remove();
    };
    const page = () => { const url = plugin(p) && AM.plugins.link(p); return veil('Reference this page', url ? { kind: 'page', url } : { kind: 'page' }); };
    let stop;
    // An html page, not its source in the editor; or a plugin's view. Both carry pick-in.js.
    const f = n.dataset.shape === 'html' ? $(':scope > iframe', n) : plugin(p) ? $(':scope > iframe.plframe', n) : null;
    if (f) {
      // A view loaded before the server knew to add the eye never answers "pick-on": it gets the one button.
      let off = null, late = plugin(p) ? setTimeout(() => { late = null; if (picking && picking.id === p.id) { offer(null); off = page(); } }, 700) : null;
      const msg = (e) => {
        if (e.source !== f.contentWindow || !e.data) return;
        if (e.data.aimeros === 'picked') done(clean(e.data.ref));
        else if (e.data.aimeros === 'pick-cancel') stopPick();
        else if (e.data.aimeros === 'pick-lock') offer(clean(e.data.ref), () => f.contentWindow && f.contentWindow.postMessage({ aimeros: 'pick-clear' }, '*'));
        else if (e.data.aimeros === 'pick-on' && late) { clearTimeout(late); late = null; }
      };
      addEventListener('message', msg);
      fingerHint();
      f.contentWindow.postMessage({ aimeros: 'pick', on: true }, '*');
      stop = () => { clearTimeout(late); if (off) off(); removeEventListener('message', msg); f.contentWindow && f.contentWindow.postMessage({ aimeros: 'pick', on: false }, '*'); };
    } else if (n.dataset.shape === 'drawing' && n.drawing) {
      // A canvas is in a frame of its own: the reference is what is selected on it, or the diagram.
      const sel = n.drawing.picked();
      stop = veil(sel.count ? `Reference the ${sel.count === 1 ? 'selected shape' : `${sel.count} selected shapes`}` : 'Reference this diagram', sel.count ? { kind: 'shape', text: sel.text, id: sel.id } : { kind: 'diagram' });
    } else if (n.dataset.shape === 'frame' || n.dataset.shape.startsWith('card') || plugin(p)) {
      stop = page();
    } else {
      const box = P().boxer(document);
      const fingers = P().touch({
        root: n,
        hit: (x, y) => pointAt(n, p, { target: document.elementFromPoint(x, y), clientX: x, clientY: y }, true),
        lock: (ref) => offer(ref, () => fingers.clear()),
        bounds: () => n.getBoundingClientRect(),
      });
      fingerHint();
      const over = (e) => { if (P().finger(e)) return; const h = pointAt(n, p, e); if (h) box.show(h.box); else box.hide(); };
      const click = (e) => { e.preventDefault(); e.stopPropagation(); if (fingers.fingered(e)) return; const h = pointAt(n, p, e); if (h) done(h.ref); };
      const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
      n.addEventListener('pointermove', over, true);
      n.addEventListener('click', click, true);
      for (const t of ['pointerdown', 'mousedown']) n.addEventListener(t, swallow, true);
      stop = () => {
        box.hide();
        fingers.stop();
        n.removeEventListener('pointermove', over, true);
        n.removeEventListener('click', click, true);
        for (const t of ['pointerdown', 'mousedown']) n.removeEventListener(t, swallow, true);
      };
    }
    addEventListener('keydown', key, true);
    picking = { id: p.id, stop: () => { stop(); offer(null); removeEventListener('keydown', key, true); } };
    document.body.classList.add('picking');
    AM.emit('panes.picking', true);
  }
  // For another feature that wants the reference itself (features/island.js): AM.emit('panes.pick', take) starts
  // the picker on the active pane, if its address line offers the target, and take(ref) gets what was pointed at
  // in place of the chat's tray. With nothing it stops the picker. `panes.picking` says when it is on.
  AM.on('panes.pick', (take) => {
    stopPick();
    if (!take || !$('[data-target]', addr)) return;
    startPick();
    if (picking) picking.take = take;
  });
  view.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) return openAdder();
    const tile = e.target.closest('.pempty [data-kind]');
    if (tile) return openTarget(AM.space().id, tile.dataset.kind);
    const launch = e.target.closest('.pempty [data-open]');
    if (launch) return openTarget(AM.space().id, launch.dataset.open);
    if (e.target.closest('.pempty [data-new]')) return newDiagram(AM.space());
    const link = e.target.closest('.doc a[data-markdown]');
    if (link) {
      e.preventDefault();
      return openTarget(AM.space().id, link.dataset.markdown, link.closest('.pane').dataset.pane);
    }
    const un = e.target.closest('[data-unlock]');
    if (un) { un.disabled = true; un.textContent = 'Unlocking…'; window.postMessage({ aimeros: 'page', type: 'unlock', domain: un.dataset.unlock }, location.origin); }
    const cp = e.target.closest('[data-copyurl]');
    if (cp) Promise.resolve().then(() => navigator.clipboard.writeText(cp.dataset.copyurl)).then(() => toast('Link copied'), () => toast('Could not copy the link'));
  });

  // ---------- opening ----------
  async function openTarget(space, target, relativeTo) {
    AM.ui.closeOverlays();
    try { await AM.api('/api/pane/open', { space, target, relativeTo }); } catch { return; }
    // You asked for it, so on the phone you are taken to it. A pane an agent opens leaves you where you are.
    if (isPhone()) AM.phone('panes');
  }
  // A new diagram: an empty .excalidraw file in the space's folder, opened on its canvas (features/viewers/drawing.js).
  async function newDiagram(sp) {
    if (!sp) return;
    if (!sp.folder) return toast('This space has no folder to keep a diagram in');
    const name = prompt('Name the new diagram', 'diagram');
    if (name == null) return;
    AM.ui.closeOverlays();
    try { await AM.api('/api/pane/new', { space: sp.id, kind: 'drawing', name }); } catch { return; }
    if (isPhone()) AM.phone('panes');
  }
  // The +: one tile per kind of pane, and a URL to open straight away.
  function openAdder() {
    const sp = AM.space();
    if (!sp) return;
    const d = document.createElement('div');
    d.id = 'adder'; d.className = 'dyn';
    d.innerHTML = `${tiles(sp)}<div class="urlrow"><label class="field">${icon('link')}<input id="addurl" placeholder="Paste a URL" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false"></label><button class="go" id="addgo">Open</button></div>`;
    AM.ui.sheet(d, { clear: !isPhone() });
    const r = plus.getBoundingClientRect();
    // Under the +, opening to the right so it stays over the panes, and pulled back in at the window's edge.
    if (!isPhone() && r.width) { d.style.top = `${r.bottom + 6}px`; d.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 388))}px`; }
    else if (!isPhone()) { const v = view.getBoundingClientRect(); d.style.top = `${v.top + 12}px`; d.style.left = `${Math.max(8, v.right - 392)}px`; }
    const urlIn = $('#addurl', d);
    const go = () => {
      let v = urlIn.value.trim();
      if (!v) return;
      if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
      let u = null;
      try { u = new URL(v); } catch {}
      if (!u || !u.host) return toast('Not a URL');
      openTarget(sp.id, u.href);
    };
    $('#addgo', d).onclick = go;
    $('.ptiles', d).onclick = (e) => {
      const t = e.target.closest('[data-kind]');
      const l = e.target.closest('[data-open]');
      if (t) openTarget(sp.id, t.dataset.kind);
      else if (l) openTarget(sp.id, l.dataset.open);
      else if (e.target.closest('[data-new]')) newDiagram(sp);
    };
    urlIn.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    urlIn.onpaste = () => setTimeout(go, 0);
  }

  // ---------- rename, reorder ----------
  AM.ui.rename.register('pane', {
    get: (id) => (findPane(id) || {}).title,
    set: (id, title) => AM.api('/api/pane/rename', { space: (spaceOfPane(id) || {}).id, pane: id, title }),
    to: 'in AimerOS',
  });
  AM.ui.reorder.register('panes', { commit: (ids) => AM.api('/api/pane/order', { space: AM.sel.space, ids }), to: 'in AimerOS' });

  // ---------- what an agent did ----------
  const convTitle = (address) => {
    for (const list of [...AM.state.spaces.map((s) => s.convs), AM.state.loose]) { const c = list.find((x) => x.address === address); if (c) return c.title; }
    return address;
  };
  AM.on('act', (a) => {
    if (!a || !a.by || a.by === 'user' || a.space !== AM.sel.space) return;
    const verb = a.kind === 'pane.open' ? (!a.existed ? 'opened' : a.background ? null : 'switched to') : a.kind === 'pane.switch' ? 'switched to' : a.kind === 'pane.close' ? 'closed' : null;
    if (verb) toast(`${convTitle(a.by)} ${verb} ${a.title}`);
  });

  // A plugin's view of a file is told and reads it again itself; anything else is drawn again.
  AM.on('pane.changed', (m) => { const p = findPane(m.id); if (p && plugin(p)) AM.plugins.fileChanged(nodes.get(m.id)); else reload(m.id); });
  AM.on('plugins', render); // a view named the page it stands for (the address line's link)
  AM.on('panes.add', openAdder); // for another feature that wants to offer the picker
  AM.on('panes.new', (sp) => newDiagram(sp)); // the Files pane's own button
  AM.on('state', render);
  AM.on('select', render);
  render();
}
