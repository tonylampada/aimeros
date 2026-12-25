// The file editor: a file pane's source in CodeMirror 6 (vendor/codemirror.js, built once from
// vendor/codemirror-src; nothing is bundled at runtime). Used by viewers/files.js.
// The text comes from GET /api/pane/source with its version; a save sends that version back, and the server
// (lib/routes/edit.js) refuses it when the file changed on disk since. A change on disk reloads a clean editor
// and asks a dirty one what to do.

import { keys } from '/assets/keys.js';

let cm = null;
const load = () => (cm = cm || import('./vendor/codemirror.js').catch((e) => { cm = null; throw e; }));

const dirty = new Set(); // editors with unsaved changes, for the leave-the-page warning
// "Save in the editor" (keys.js, Ctrl/Cmd+S unless changed in Settings → Keyboard): the editor the focus is in,
// else the one of the pane on screen when the focus is in no other field. With no editor the key is the browser's.
const editors = new WeakMap(); // .ed root -> its api
keys.handle('editor.save', () => {
  const a = document.activeElement;
  const mine = a && a.closest && a.closest('.ed');
  const typing = a && a !== document.body && (a.matches('input, textarea, select') || a.isContentEditable);
  const root = mine || (!typing && document.querySelector('#view .pane.on .ed'));
  const ed = root && editors.get(root);
  if (!ed) return false;
  ed.save(false);
});
addEventListener('beforeunload', (e) => { if (dirty.size) { e.preventDefault(); e.returnValue = ''; } });

const coarse = () => matchMedia('(max-width: 899px), (pointer: coarse)').matches;
const wraps = new Map(); // pane id -> wrap on/off, for the session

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

// { text, version, editable, why } or throws an Error carrying the server's message.
export async function readSource(id, signal) {
  const r = await fetch('/api/pane/source?pane=' + encodeURIComponent(id), { cache: 'no-store', signal });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Cannot read this file.'), { status: r.status });
  return j;
}

function highlighter(c) {
  const t = c.tags;
  return c.HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.heading, t.tagName, t.attributeName, t.propertyName, t.processingInstruction], color: 'var(--acc)' },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta, t.quote], color: 'var(--fg-2)', fontStyle: 'italic' },
    { tag: [t.number, t.bool, t.null, t.atom, t.typeName, t.className, t.standard(t.name), t.special(t.variableName), t.unit], color: 'var(--warn)' },
    { tag: [t.string, t.special(t.string), t.regexp, t.inserted, t.url, t.attributeValue], color: 'var(--ok)' },
    { tag: [t.deleted, t.invalid], color: 'var(--bad)' },
    { tag: t.heading, fontWeight: '650' },
    { tag: t.strong, fontWeight: '650' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.link, textDecoration: 'underline' },
  ]);
}

// Lines end the way the file's do: CRLF when every break is one, else \n.
const breakOf = (text) => (text.includes('\r\n') && !/(^|[^\r])\n/.test(text) ? '\r\n' : null);

// Builds an editor for pane `p`. `preview` (optional) is shown as a button that goes back to the rendered view.
// Returns { el, view, isDirty(), text(), check(), focus(), destroy() }.
export async function makeEditor(p, { preview, onDirty } = {}) {
  const [c, src] = await Promise.all([load(), readSource(p.id)]);
  const name = p.path.split('/').pop();
  const root = el('div', 'ed');
  const bar = el('div', 'ebar');
  const status = el('span', 'estat');
  const banner = el('div', 'ebanner');
  banner.hidden = true;
  const box = el('div', 'ehost');
  root.append(bar, banner, box);

  let loaded = { version: src.version, text: '' };
  let readOnly = !src.editable;
  let isDirty = false, saving = false, conflict = false;
  const lang = new c.Compartment(), wrap = new c.Compartment(), sep = new c.Compartment(), ro = new c.Compartment();
  const wrapOn = wraps.has(p.id) ? wraps.get(p.id) : coarse() || p.kind === 'md' || p.kind === 'text';
  const roExt = (on) => [c.EditorState.readOnly.of(on), c.EditorView.editable.of(!on)];
  const sepExt = (text) => { const b = breakOf(text); return b ? c.EditorState.lineSeparator.of(b) : []; };

  let timer = 0;
  const recheck = () => { clearTimeout(timer); timer = setTimeout(markDirty, 120); };
  function markDirty() {
    const now = view.state.sliceDoc() !== loaded.text;
    if (now === isDirty) return;
    isDirty = now;
    if (now) dirty.add(api); else dirty.delete(api);
    root.classList.toggle('dirty', now);
    status.textContent = now ? 'Unsaved' : '';
    onDirty && onDirty(now);
  }

  const view = new c.EditorView({
    parent: box,
    state: c.EditorState.create({
      doc: src.text,
      extensions: [
        c.lineNumbers(), c.highlightActiveLineGutter(), c.highlightSpecialChars(), c.history(), c.drawSelection(),
        c.dropCursor(), c.indentOnInput(), c.bracketMatching(), c.closeBrackets(), c.highlightActiveLine(),
        c.highlightSelectionMatches(), c.search({ top: true }), c.syntaxHighlighting(highlighter(c)),
        c.keymap.of([
          ...c.closeBracketsKeymap, ...c.defaultKeymap, ...c.searchKeymap, ...c.historyKeymap, c.indentWithTab,
        ]),
        lang.of(c.languageFor(name) || []), wrap.of(wrapOn ? c.EditorView.lineWrapping : []),
        sep.of(sepExt(src.text)), ro.of(roExt(readOnly)),
        c.EditorView.updateListener.of((u) => { if (u.docChanged) recheck(); }),
        c.EditorView.contentAttributes.of({ 'aria-label': name, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
      ],
    }),
  });
  loaded.text = view.state.sliceDoc();
  // The text changed size under it (Settings → Appearance → Text size, a font that arrived): CodeMirror keeps
  // the heights it measured, and the line numbers would stay where the old lines were. Measure again.
  const sized = new ResizeObserver(() => view.requestMeasure());
  sized.observe(view.contentDOM);

  // The target picker's way in (features/panes.js pointAt): the line under a point, its text and a box to outline.
  view.dom.lineAt = (x, y) => {
    const block = view.lineBlockAtHeight(y - view.documentTop);
    if (!block) return null;
    const line = view.state.doc.lineAt(block.from);
    const content = view.contentDOM.getBoundingClientRect();
    const top = view.documentTop + block.top;
    const rect = new DOMRect(content.left, top, content.width, block.height);
    return { line: line.number, text: line.text, box: { getBoundingClientRect: () => rect } };
  };

  view.dom.text = () => view.state.sliceDoc(); // for tests and tools

  // ---------- the bar ----------
  const wrapBtn = button('Wrap', 'Wrap long lines', () => {
    const on = wrapBtn.getAttribute('aria-pressed') !== 'true';
    wraps.set(p.id, on);
    wrapBtn.setAttribute('aria-pressed', on);
    view.dispatch({ effects: wrap.reconfigure(on ? c.EditorView.lineWrapping : []) });
  });
  wrapBtn.setAttribute('aria-pressed', wrapOn);
  const saveKey = keys.label('editor.save');
  const saveBtn = button('Save', saveKey ? `Save (${saveKey})` : 'Save', () => save(false));
  saveBtn.className = 'esave';
  const findBtn = button('Find', 'Find and replace', () => { c.openSearchPanel(view); });
  if (preview) bar.append(button('Preview', 'Show the rendered file', preview));
  bar.append(status, el('span', 'espace'), findBtn, wrapBtn, saveBtn);
  if (readOnly) { status.textContent = src.why || 'Read only'; saveBtn.disabled = true; }

  function say(text, actions = []) {
    banner.replaceChildren(el('span', null, text), ...actions);
    banner.hidden = false;
  }
  const quiet = () => { banner.hidden = true; conflict = false; };

  // ---------- disk ----------
  // Puts `text` in, changing only the part that differs so the cursor and the scroll stay where they were.
  function replace(next) {
    const cur = view.state.doc.toString(), text = next.text.replace(/\r\n?/g, '\n');
    let a = 0;
    const max = Math.min(cur.length, text.length);
    while (a < max && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
    view.dispatch({
      changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) },
      effects: [sep.reconfigure(sepExt(next.text)), ro.reconfigure(roExt(!next.editable))],
      annotations: c.Transaction.addToHistory.of(false),
    });
    readOnly = !next.editable;
    saveBtn.disabled = readOnly;
    loaded = { version: next.version, text: view.state.sliceDoc() };
    clearTimeout(timer);
    markDirty();
    status.textContent = readOnly ? next.why || 'Read only' : isDirty ? 'Unsaved' : '';
    quiet();
  }
  async function reload() {
    try { replace(await readSource(p.id)); } catch (e) { say(e.message); }
  }
  function changedOnDisk() {
    conflict = true;
    say('The file changed on disk since you loaded it.', [
      button('Reload', 'Drop your changes and load the file from disk', reload),
      button('Overwrite', 'Save your version over the one on disk', () => save(true)),
    ]);
  }
  // The file changed on disk (or the pane was reloaded): a clean editor follows it, a dirty one asks.
  async function check() {
    let next;
    try { next = await readSource(p.id); } catch (e) { if (e.status === 404) say(e.message); return; }
    if (next.version === loaded.version) { if (!conflict) banner.hidden = true; return; }
    if (!isDirty) replace(next); else changedOnDisk();
  }
  async function save(force) {
    if (saving || readOnly) return;
    clearTimeout(timer);
    markDirty();
    if (!isDirty && !force) { status.textContent = 'No changes'; setTimeout(() => { if (!isDirty) status.textContent = ''; }, 1500); return; }
    saving = true;
    saveBtn.disabled = true;
    const text = view.state.sliceDoc();
    try {
      const r = await fetch('/api/pane/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pane: p.id, text, version: loaded.version, force }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 409) return changedOnDisk();
      if (!r.ok) return say('Not saved: ' + (j.error || r.status));
      loaded = { version: j.version, text };
      clearTimeout(timer);
      markDirty();
      quiet();
      if (!isDirty) { status.textContent = 'Saved'; setTimeout(() => { if (!isDirty && status.textContent === 'Saved') status.textContent = ''; }, 1500); }
    } catch {
      say('Not saved: the server did not answer.');
    } finally {
      saving = false;
      saveBtn.disabled = readOnly;
    }
  }

  const api = {
    el: root, view,
    isDirty: () => { clearTimeout(timer); markDirty(); return isDirty; },
    text: () => view.state.sliceDoc(),
    check, save,
    focus: () => view.focus(),
    destroy() { clearTimeout(timer); sized.disconnect(); dirty.delete(api); editors.delete(root); view.destroy(); },
  };
  editors.set(root, api);
  return api;
}
