// The Files pane: the space's folder as a tree (docs/internals.md, "Files pane"). Folders load when opened,
// a filter searches the whole folder, and a click opens the file as its own pane beside this one.
// What git ignores is left out; so are dot-files until the eye is on. The server watches every folder listed
// and says `files.changed` when names come or go, and only that folder is asked again: what is open stays open.
// Registered with AM.paneKind (features/panes.js, "pane kinds").
const KEY = (space) => `aimeros.files.${space}`;
const IMG = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const CODE = /\.(js|mjs|cjs|ts|tsx|jsx|json|py|rb|go|rs|java|c|h|cc|cpp|hpp|cs|sh|bash|zsh|css|scss|html?|xml|ya?ml|toml|sql|php|swift|kt|lua|vue|svelte)$/i;
const EYE = '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
const FOLD = '<svg viewBox="0 0 24 24"><path d="M7 4.5l5 5 5-5M7 19.5l5-5 5 5"/></svg>';

export function mount(AM) {
  const { esc, icon } = AM.ui;
  const trees = new Map(); // pane id -> the tree's own state
  const spaceOfPane = (id) => AM.state.spaces.find((s) => s.panes.some((p) => p.id === id)) || null;
  const join = (a, b) => (a ? `${a}/${b}` : b);
  const absOf = (sp, rel) => `${String(sp.folder || '').replace(/\/+$/, '')}/${rel}`;

  function remember(t) {
    try { localStorage.setItem(KEY(t.space), JSON.stringify({ open: [...t.open], hidden: t.hidden })); } catch {}
  }
  function recall(space) {
    try { const v = JSON.parse(localStorage.getItem(KEY(space)) || 'null'); if (v) return { open: new Set(v.open || []), hidden: !!v.hidden }; } catch {}
    return { open: new Set(), hidden: false };
  }

  // ---- loading ----
  const q = (t, more) => `space=${encodeURIComponent(t.space)}&hidden=${t.hidden ? 1 : 0}&${more}`;
  async function load(t, rel) {
    const seq = (t.seq.get(rel) || 0) + 1;
    t.seq.set(rel, seq);
    let out;
    try { out = await AM.get(`/api/files/list?${q(t, `dir=${encodeURIComponent(rel)}`)}`); } catch (e) { out = { error: e.message || 'Could not list this folder' }; }
    if (t.seq.get(rel) !== seq) return;
    if (out.error && rel) { t.cache.delete(rel); if (t.open.delete(rel)) remember(t); } // gone: the parent's listing drops it too
    else t.cache.set(rel, out.error ? { error: out.error } : out.entries);
    if (!rel && !out.error) t.git = out.git;
    paint(t);
  }
  // Every folder held, again: after the eye, a reconnect, or the reload button.
  function reloadAll(t, fresh) {
    if (fresh) t.cache.clear();
    for (const rel of new Set(['', ...t.open, ...t.cache.keys()])) load(t, rel);
    if (t.query) find(t);
  }
  async function find(t) {
    const want = t.query;
    let out;
    try { out = await AM.get(`/api/files/find?${q(t, `q=${encodeURIComponent(want)}`)}`); } catch { out = { files: [], failed: true }; }
    if (t.query !== want) return;
    t.found = out;
    paint(t);
  }

  // ---- drawing ----
  const kindIcon = (name) => icon(IMG.test(name) ? 'image' : /\.excalidraw$/i.test(name) ? 'shapes' : CODE.test(name) ? 'code' : 'file');
  // The words of the filter, lit in a name.
  function lit(name, words) {
    const low = name.toLowerCase(), on = new Array(name.length).fill(false);
    for (const w of words) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) for (let k = i; k < i + w.length; k++) on[k] = true;
    let out = '', run = '';
    for (let i = 0; i <= name.length; i++) {
      if (i > 0 && (i === name.length || on[i] !== on[i - 1])) { out += on[i - 1] ? `<mark>${esc(run)}</mark>` : esc(run); run = ''; }
      if (i < name.length) run += name[i];
    }
    return out;
  }
  const dirRow = (rel, name, d, on, link) => `<button class="frow dir${on ? ' x' : ''}" data-rel="${esc(rel)}" data-dir style="--d:${d}" aria-expanded="${on}" title="${esc(rel)}">${icon(on ? 'chevdown' : 'chev', 'cv')}${icon('folder')}<span class="nm">${esc(name)}</span>${link ? '<small>link</small>' : ''}</button>`;
  const fileRow = (rel, nameHtml, name, d, open, active) => `<button class="frow file${open ? ' open' : ''}${active ? ' cur' : ''}" data-rel="${esc(rel)}" style="--d:${d}" title="${esc(rel)}"><span class="cv"></span>${kindIcon(name)}<span class="nm">${nameHtml}</span>${open ? '<small class="dot">open</small>' : ''}</button>`;

  function treeRows(t, rel, d, opened, out) {
    const es = t.cache.get(rel);
    if (!es) return out.push(`<div class="fnote" style="--d:${d}">Loading…</div>`);
    if (es.error) return out.push(`<div class="fnote" style="--d:${d}">${esc(es.error)}</div>`);
    if (!es.length && !rel) return out.push('<div class="fnote">Nothing here.</div>');
    for (const e of es) {
      const r = join(rel, e.name);
      if (e.dir) { const on = t.open.has(r); out.push(dirRow(r, e.name, d, on, e.link)); if (on) treeRows(t, r, d + 1, opened, out); }
      else out.push(fileRow(r, esc(e.name), e.name, d, opened.has(r), opened.get(r)));
    }
  }
  // The matches as a tree, every folder on the way open.
  function foundRows(t, opened) {
    const f = t.found;
    if (!f) return ['<div class="fnote">Looking…</div>'];
    if (f.failed) return ['<div class="fnote">Could not search this folder.</div>'];
    if (!f.files.length) return ['<div class="fnote">No files match.</div>'];
    const words = t.query.toLowerCase().split(/\s+/).filter(Boolean);
    const root = { dirs: new Map(), files: [] };
    for (const p of f.files) {
      const parts = p.split('/'), leaf = parts.pop();
      let n = root;
      for (const s of parts) { if (!n.dirs.has(s)) n.dirs.set(s, { dirs: new Map(), files: [] }); n = n.dirs.get(s); }
      n.files.push(leaf);
    }
    const out = [];
    const walk = (n, rel, d) => {
      for (const [name, sub] of [...n.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        const r = join(rel, name);
        out.push(`<div class="frow dir x found" style="--d:${d}">${icon('chevdown', 'cv')}${icon('folder')}<span class="nm">${lit(name, words)}</span></div>`);
        walk(sub, r, d + 1);
      }
      for (const name of n.files) { const r = join(rel, name); out.push(fileRow(r, lit(name, words), name, d, opened.has(r), opened.get(r))); }
    };
    walk(root, '', 0);
    if (f.more) out.push(`<div class="fnote">Only the first ${f.files.length} matches. Type more to narrow it.</div>`);
    return out;
  }

  function paint(t) {
    const n = t.node, sp = spaceOfPane(t.pane);
    if (!sp || !n.isConnected) return;
    // The files of this folder open as panes: rel -> whether it is the active one.
    const opened = new Map(), base = String(sp.folder || '').replace(/\/+$/, '') + '/';
    for (const p of sp.panes) if (p.path && p.path.startsWith(base)) opened.set(p.path.slice(base.length), p.id === sp.active);
    const rows = [];
    if (!sp.folder) rows.push('<div class="fnote">This space has no folder.</div>');
    else if (t.query) rows.push(...foundRows(t, opened));
    else treeRows(t, '', 0, opened, rows);
    const html = rows.join('');
    n.querySelector('.feye').classList.toggle('on', t.hidden);
    n.querySelector('.feye').setAttribute('aria-pressed', t.hidden);
    n.querySelector('.fgit').hidden = !t.git;
    if (html === t.sig) return;
    t.sig = html;
    const list = n.querySelector('.flist');
    const focus = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.rel : null;
    list.innerHTML = html;
    if (focus != null) { const b = list.querySelector(`[data-rel="${CSS.escape(focus)}"]`); if (b) b.focus({ preventScroll: true }); }
  }

  function build(n, p, sp) {
    const old = trees.get(p.id);
    if (old && old.node === n && n.querySelector('.files-pane')) return old;
    n.innerHTML = `<div class="files-pane"><div class="fbar"><label class="field">${icon('search')}<input class="fq" type="search" placeholder="Filter files" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>
      <button class="ib sm fnew" aria-label="New diagram" title="New diagram">${icon('shapes')}</button><button class="ib sm feye" aria-label="Show hidden files" title="Show hidden files">${EYE}</button><button class="ib sm ffold" aria-label="Collapse all folders" title="Collapse all folders">${FOLD}</button></div>
      <div class="flist" role="tree"></div><div class="ffoot fgit" hidden>Files git ignores are left out.</div></div>`;
    const t = { pane: p.id, space: sp.id, node: n, cache: new Map(), seq: new Map(), query: '', found: null, git: false, sig: null, ...recall(sp.id) };
    trees.set(p.id, t);
    const input = n.querySelector('.fq');
    let timer = 0;
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { t.query = input.value.trim(); t.found = null; paint(t); if (t.query) find(t); }, 140);
    };
    input.onkeydown = (e) => {
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; input.oninput(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); const b = n.querySelector('.flist button.frow'); if (b) b.focus(); }
      else if (e.key === 'Enter') { const files = n.querySelectorAll('.flist .frow.file'); if (files.length === 1) files[0].click(); }
    };
    reloadAll(t);
    return t;
  }

  // ---- what the user does ----
  async function openFile(t, rel) {
    const sp = spaceOfPane(t.pane);
    if (!sp) return;
    try { await AM.api('/api/pane/open', { space: sp.id, target: absOf(sp, rel) }); } catch {}
  }
  function toggle(t, rel, on = !t.open.has(rel)) {
    if (on === t.open.has(rel)) return;
    if (on) { t.open.add(rel); if (!t.cache.has(rel)) load(t, rel); } else t.open.delete(rel);
    remember(t);
    paint(t);
  }
  const treeOf = (el) => { const n = el.closest('.pane.files'); return n && trees.get(n.dataset.pane); };
  const view = document.querySelector('#view');
  view.addEventListener('click', (e) => {
    const t = treeOf(e.target);
    if (!t) return;
    if (e.target.closest('.feye')) { t.hidden = !t.hidden; remember(t); reloadAll(t, true); return paint(t); }
    if (e.target.closest('.ffold')) { t.open.clear(); remember(t); return paint(t); }
    if (e.target.closest('.fnew')) return AM.emit('panes.new', spaceOfPane(t.pane));
    const row = e.target.closest('button.frow');
    if (!row) return;
    if (row.hasAttribute('data-dir')) toggle(t, row.dataset.rel);
    else openFile(t, row.dataset.rel);
  });
  // The arrows walk the rows; right opens a folder, left closes it or goes to its parent.
  view.addEventListener('keydown', (e) => {
    const row = e.target.closest && e.target.closest('.pane.files button.frow');
    const t = row && treeOf(row);
    if (!t) return;
    const all = [...t.node.querySelectorAll('.flist button.frow')], i = all.indexOf(row), rel = row.dataset.rel;
    const go = (b) => { if (b) { e.preventDefault(); b.focus(); b.scrollIntoView({ block: 'nearest' }); } };
    if (e.key === 'ArrowDown') go(all[i + 1]);
    else if (e.key === 'ArrowUp') { if (i === 0) { e.preventDefault(); t.node.querySelector('.fq').focus(); } else go(all[i - 1]); }
    else if (e.key === 'ArrowRight' && row.hasAttribute('data-dir')) { e.preventDefault(); if (t.open.has(rel)) go(all[i + 1]); else toggle(t, rel, true); }
    else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (row.hasAttribute('data-dir') && t.open.has(rel)) return toggle(t, rel, false);
      const up = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : null;
      if (up != null) go(all.find((b) => b.dataset.rel === up));
    }
  });

  AM.paneKind('files', {
    title: 'Files', icon: 'folder', blurb: "Browse the space's folder and open a file", order: 1,
    draw(n, p, sp) { if (!sp) return; paint(build(n, p, sp)); },
    reload(n, p, sp) { if (!sp) return; const t = build(n, p, sp); reloadAll(t, true); },
  });

  // ---- following the disk ----
  AM.on('live', (m) => {
    if (!m || m.type !== 'files.changed') return;
    for (const [id, t] of trees) {
      if (!t.node.isConnected) { trees.delete(id); continue; }
      if (t.space !== m.space) continue;
      if (t.cache.has(m.dir)) load(t, m.dir);
      if (t.query) find(t);
    }
  });
  // A dropped socket may have missed changes, and a restarted server has forgotten its watches.
  let wasDown = false;
  AM.on('conn', (up) => {
    if (!up) { wasDown = true; return; }
    if (!wasDown) return;
    wasDown = false;
    for (const [id, t] of trees) { if (t.node.isConnected) reloadAll(t); else trees.delete(id); }
  });
}
