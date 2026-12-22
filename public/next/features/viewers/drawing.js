// A diagram pane: a .excalidraw file on an Excalidraw canvas that saves itself (docs/internals.md, "Diagrams").
// Used by viewers/files.js. The canvas is in an iframe of our own origin (draw-frame.html): Excalidraw brings
// React, a stylesheet and document-wide key, paste and pointer listeners, and in a frame none of it meets the
// app's own, and nothing loads until a diagram is opened. All the logic is here and in scene.js; the frame mounts.
// The text and its version come from GET /api/pane/source, a save goes to POST /api/pane/save with the version
// it was read at (lib/routes/edit.js), as for the file editor.
import { readSource } from './editor.js';
import { parseScene, sceneText, sceneKey, baseOf, mergeScene } from './scene.js';

const FRAME = new URL('./draw-frame.html', import.meta.url).pathname;
const SAVE_AFTER = 700;   // ms of quiet before a save
const SAVE_WITHIN = 4000; // a hand that never rests still saves this often
const LOAD_WAIT = 30000;

const open = new Set(); // the canvases alive, for leaving the page
addEventListener('beforeunload', (e) => {
  let unsaved = false;
  for (const d of open) if (d.unsaved()) { unsaved = true; d.flush(); }
  if (unsaved) { e.preventDefault(); e.returnValue = ''; }
});
// A phone that puts the app away may never come back to it.
document.addEventListener('visibilitychange', () => { if (document.hidden) for (const d of open) d.flush(); });

const scheme = () => (String(getComputedStyle(document.documentElement).colorScheme).includes('light') ? 'light' : 'dark');

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function button(text, title, onclick) {
  const b = el('button', null, text);
  b.type = 'button';
  if (title) { b.title = title; b.setAttribute('aria-label', title); }
  b.onclick = onclick;
  return b;
}

// makeDrawing(pane, { toSource(), onStuck(on) }) → { el, ready, check(), flush(), unsaved(), picked(), destroy() }
// `el` goes in the page at once; `ready` rejects (with the server's status, when it has one) if the file cannot
// be read as a drawing or the editor does not load, and then nothing was mounted and nothing will be written.
export function makeDrawing(p, { toSource, onStuck } = {}) {
  const name = p.path.split('/').pop();
  const root = el('div', 'dr');
  const bar = el('div', 'ebar');
  const status = el('span', 'estat');
  const banner = el('div', 'ebanner');
  banner.hidden = true;
  const frame = el('iframe', 'drframe');
  frame.title = name;
  frame.src = FRAME;
  bar.append(status, el('span', 'espace'));
  if (toSource) bar.append(button('Source', 'Edit the file as JSON', toSource));
  root.append(bar, banner, frame);

  let ctl = null, lib = null, dead = false, readOnly = false;
  let loaded = null;          // { version, text }: the disk as this canvas last had it
  let base = new Map();       // scene.js baseOf() of that
  let synced = new Map();     // id -> the canvas's version of a shape when it was last the disk's
  let baseBg = '#ffffff';
  let source = '';
  let mark = null;            // sceneKey of the canvas when it was last the disk's: equal means nothing to save
  let timer = 0, since = 0;   // the save that is due, and when the first unsaved change was made
  let saving = null, again = false;
  let pending = null, applyTimer = 0; // a newer disk, waiting for the hand to come off the canvas
  let touched = false;        // a key or a pointer went down on the canvas since it last took the disk's scene
  let stuck = false, invalid = false; // a save failed; the disk holds something that is no drawing

  const elements = () => ctl.api.getSceneElementsIncludingDeleted();
  const keyNow = () => sceneKey(elements(), ctl.api.getAppState());
  const versions = (els) => new Map(els.filter((e) => !e.isDeleted).map((e) => [e.id, e.version]));

  function state(s, text) {
    root.dataset.state = s;
    status.textContent = text == null ? (s === 'dirty' ? 'Saving…' : '') : text;
  }
  function say(text, actions = []) {
    banner.replaceChildren(el('span', null, text), ...actions);
    banner.hidden = false;
  }
  function stick(text, actions) {
    if (dead) return;
    stuck = true;
    state('stuck', 'Not saved');
    say(text, actions || [button('Try again', 'Save the diagram now', () => save())]);
    onStuck && onStuck(true);
  }
  function unstick() {
    if (!stuck) return;
    stuck = false;
    banner.hidden = true;
    onStuck && onStuck(false);
  }

  // ---------- saving ----------
  function schedule() {
    if (dead || readOnly) return;
    if (!since) since = Date.now();
    if (!stuck) state('dirty');
    clearTimeout(timer);
    timer = setTimeout(save, Math.max(0, Math.min(SAVE_AFTER, since + SAVE_WITHIN - Date.now())));
  }
  // Excalidraw calls this for its first render, every scroll and every selection too. Only shapes count.
  function changed() {
    if (!ctl || dead || readOnly) return;
    if (keyNow() === mark) return;
    // No hand has been on the canvas since it last took the disk's scene, so this is Excalidraw's own doing:
    // text measured again when its font arrived, a shape repaired. Looking at a drawing writes nothing; what
    // the canvas tidied goes to disk with the first thing the user changes.
    if (!touched && !timer && !saving) { mark = keyNow(); synced = versions(elements()); return; }
    schedule();
  }
  const unsaved = () => !!ctl && !readOnly && (!!timer || !!saving || stuck || keyNow() !== mark);

  // The canvas as it stands, and what it takes to call it saved.
  function snapshot() {
    const els = elements().slice(), app = ctl.api.getAppState();
    const live = els.filter((e) => !e.isDeleted);
    return { key: sceneKey(els, app), live, synced: versions(els), bg: app.viewBackgroundColor, text: sceneText(els, app, ctl.api.getFiles(), source) };
  }
  function settle(snap) {
    loaded.text = snap.text;
    base = baseOf(snap.live, snap.live);
    synced = snap.synced;
    baseBg = snap.bg;
    mark = snap.key;
    since = 0;
    invalid = false;
  }
  async function post(snap, force) {
    let r, j;
    try {
      r = await fetch('/api/pane/save', {
        method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: snap.text.length < 60000,
        body: JSON.stringify({ pane: p.id, text: snap.text, version: loaded.version, force: !!force }),
      });
      j = await r.json().catch(() => ({}));
    } catch { return stick('Not saved: the server did not answer.'); }
    if (r.status === 409) return refused();
    if (r.status === 413) return stick('Not saved: the diagram is over 20 MB. Remove an image.');
    if (!r.ok) return stick('Not saved: ' + (j.error || r.status));
    loaded.version = j.version;
    settle(snap);
    unstick();
  }
  async function save(force) {
    clearTimeout(timer);
    timer = 0;
    if (!ctl || readOnly) return;
    if (saving) { again = true; return saving; }
    // A newer disk is waiting to be merged in, or what is on disk is no drawing: writing now would put the
    // canvas over it with nobody having chosen that. The merge saves after; Overwrite is the user's choice.
    if ((pending || invalid) && !force) return;
    const snap = snapshot();
    if (snap.text === loaded.text && !force) { settle(snap); unstick(); state('clean'); return; }
    saving = post(snap, force);
    await saving;
    saving = null;
    if (dead) return;
    if (again || (!stuck && !pending && keyNow() !== mark)) { again = false; return schedule(); }
    if (!stuck && !pending) state('clean', 'Saved');
  }
  // The file moved under the save and nothing was written: take what is there, merge, and the merge saves.
  async function refused() {
    let next;
    try { next = await readSource(p.id); } catch (e) { return stick('Not saved: ' + e.message); }
    if (dead) return;
    pending = next;
    apply();
  }

  // ---------- following the disk ----------
  // The user is in the middle of a stroke, a drag or a word. A change on disk is never urgent enough to move
  // things under the hand: it waits for the hand to come off.
  function busy() {
    const s = ctl.api.getAppState();
    return !!(s.draggingElement || s.resizingElement || s.editingElement || s.editingLinearElement || s.selectionElement || s.multiElement || s.cursorButton === 'down');
  }
  function apply() {
    clearTimeout(applyTimer);
    if (!ctl || !pending || dead) return;
    if (busy()) { applyTimer = setTimeout(apply, 300); return; }
    const next = pending;
    pending = null;
    let d;
    try { d = parseScene(next.text); } catch (e) {
      // What is on disk is no drawing. The canvas keeps what it has, and says so.
      loaded = { version: next.version, text: next.text };
      invalid = true;
      return stick(`The file on disk is no longer a drawing (${e.message}) The canvas still has the last one it read.`, [
        button('Overwrite', 'Save this canvas over the file on disk', () => save(true)),
        ...(toSource ? [button('Source', 'Edit the file as JSON', toSource)] : []),
      ]);
    }
    const theirs = lib.restoreElements(d.elements, null);
    const theirsBase = baseOf(d.elements, theirs);
    const m = mergeScene(elements(), theirs, theirsBase, base, synced);
    const bgMine = ctl.api.getAppState().viewBackgroundColor !== baseBg; // changed here since the last save
    const scene = { elements: m.elements, commitToHistory: false };
    if (!bgMine && d.appState.viewBackgroundColor !== baseBg) scene.appState = { viewBackgroundColor: d.appState.viewBackgroundColor };
    ctl.api.updateScene(scene);
    const files = Object.values(d.files);
    if (files.length) ctl.api.addFiles(files); // their images, or our next save would drop them
    loaded = { version: next.version, text: next.text };
    base = theirsBase;
    synced = m.synced;
    baseBg = d.appState.viewBackgroundColor;
    source = d.source || source;
    invalid = false;
    if (m.dirty || bgMine) { mark = null; schedule(); } else { touched = false; mark = keyNow(); since = 0; clearTimeout(timer); timer = 0; unstick(); state('clean'); }
  }
  // The file changed on disk, or the pane was reloaded. Our own save coming back is the same version.
  async function check() {
    try { await ready; } catch { return; }
    if (saving) await saving;
    if (dead) return;
    let next;
    try {
      // Our own save comes back as a change too: ask for the version alone first, a drawing with images is big.
      const r = await fetch('/api/pane/source?head=1&pane=' + encodeURIComponent(p.id), { cache: 'no-store' });
      if (r.ok && (await r.json()).version === loaded.version) return;
      next = await readSource(p.id);
    } catch (e) { if (e.status === 404 && !dead) say(e.message); return; }
    if (dead || next.version === loaded.version) return;
    pending = next;
    apply();
  }

  // ---------- the theme ----------
  let theme = scheme();
  const watch = new MutationObserver(() => { const t = scheme(); if (t !== theme && ctl) ctl.setTheme(theme = t); });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });

  // ---------- starting ----------
  // The frame starts loading when `el` goes in the page, so its load is listened for before anything is awaited.
  const framed = new Promise((ok, no) => {
    const late = setTimeout(() => no(new Error('The diagram editor took too long to load.')), LOAD_WAIT);
    frame.addEventListener('load', () => {
      clearTimeout(late);
      const w = frame.contentWindow;
      if (w && w.draw) ok(w.draw.ready); else no(new Error('The diagram editor could not be loaded.'));
    }, { once: true });
  });
  framed.catch(() => {});
  const ready = (async () => {
    const src = await readSource(p.id);
    const d = parseScene(src.text);
    const page = await framed;
    if (dead) throw new Error('gone');
    lib = page.lib;
    // Restored here, with their ids given, and handed over as they are: what the canvas first reports is then
    // exactly this, and opening a drawing is a read that writes nothing.
    const restored = lib.restoreElements(d.elements, null);
    loaded = { version: src.version, text: src.text };
    base = baseOf(d.elements, restored);
    synced = versions(restored);
    baseBg = d.appState.viewBackgroundColor;
    source = d.source;
    readOnly = !src.editable;
    mark = sceneKey(restored, d.appState);
    const made = await page.mount({
      initialData: { elements: restored, files: d.files, appState: { viewBackgroundColor: d.appState.viewBackgroundColor, gridSize: d.appState.gridSize }, scrollToContent: true },
      theme, name: name.replace(/\.excalidraw$/i, ''), viewMode: readOnly, onChange: changed,
    });
    if (dead) { made.unmount(); throw new Error('gone'); }
    ctl = made;
    for (const type of ['pointerdown', 'keydown', 'paste', 'cut', 'drop']) frame.contentDocument.addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
    open.add(api);
    if (scheme() !== theme) ctl.setTheme(theme = scheme());
    // All of it in view, at its own size or smaller: a phone's canvas is narrow.
    if (restored.length) ctl.api.scrollToContent(undefined, { fitToContent: true, animate: false });
    state('clean', readOnly ? src.why || 'Read only' : '');
    frame.drawing = { api: ctl.api, key: keyNow }; // for tests and tools
  })();
  ready.catch(() => {});

  const api = {
    el: root, ready, check, unsaved,
    flush: () => (ctl && !readOnly && (timer || keyNow() !== mark) ? save() : saving || Promise.resolve()),
    // What the target picker refers to: the selected shapes' words, and the id when it is one shape.
    picked() {
      if (!ctl) return {};
      const sel = ctl.api.getAppState().selectedElementIds || {};
      const els = ctl.api.getSceneElements().filter((e) => sel[e.id]);
      const ids = new Set(els.map((e) => e.id));
      const words = ctl.api.getSceneElements().filter((e) => e.type === 'text' && (ids.has(e.id) || ids.has(e.containerId))).map((e) => e.text);
      return { count: els.length, text: words.join(' · ').replace(/\s+/g, ' ').trim().slice(0, 300), id: els.length === 1 ? els[0].id : '' };
    },
    destroy() {
      if (dead) return;
      // The scene is read before the frame goes, and written behind any save still in flight.
      if (ctl && !readOnly && !invalid && !pending && keyNow() !== mark) {
        const snap = snapshot();
        clearTimeout(timer);
        if (saving) saving.then(() => { if (snap.text !== loaded.text) post(snap); }); else post(snap);
      }
      dead = true;
      clearTimeout(timer); clearTimeout(applyTimer);
      watch.disconnect();
      open.delete(api);
      if (ctl) try { ctl.unmount(); } catch {}
      ctl = null;
      frame.remove();
      if (stuck) onStuck && onStuck(false);
    },
  };
  return api;
}
