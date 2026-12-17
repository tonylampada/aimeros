// The Files pane's routes: one folder of a space at a time, a search over the whole folder, and a watch on the
// folders listed so the tree follows the disk (docs/internals.md, "Files pane"). Only the space's own folder:
// a path that leads out of it, by `..` or a symlink, is refused.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const fail = (status, message) => Object.assign(new Error(message), { status });
const FIND_MAX = 500;      // matches a search returns
const WALK_MAX = 20000;    // entries a search reads outside a git repo
const WATCH_MAX = 300;     // folders watched per space

const run = (args, cwd, input) => new Promise((ok) => {
  const p = execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, out) => ok({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: out || '' }));
  if (input != null) { p.stdin.on('error', () => {}); p.stdin.end(input); }
});

module.exports = (ctx) => {
  const { store } = ctx;

  // The space's folder, as its real path, or a refusal.
  function rootOf(space) {
    if (!space.folder) throw fail(404, 'this space has no folder');
    try { return fs.realpathSync(space.folder); } catch { throw fail(404, 'the space\'s folder is gone'); }
  }
  // The names in a folder as one string, a folder with its slash: equal while the tree has nothing new to draw.
  const namesOf = (entries) => entries.map((e) => (e.isDirectory() ? e.name + '/' : e.name)).sort().join('\0');
  const within = (root, f) => f === root || f.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  // `rel` under the root: a real folder inside it.
  function dirOf(root, rel) {
    rel = String(rel || '');
    if (rel.includes('\0') || path.isAbsolute(rel)) throw fail(400, 'bad path: give it relative to the space\'s folder');
    rel = rel.replace(/\/+$/, '');
    const asked = path.resolve(root, rel);
    if (!within(root, asked)) throw fail(403, 'outside the space\'s folder');
    let real;
    try { real = fs.realpathSync(asked); } catch { throw fail(404, `no such folder: ${rel || '.'}`); }
    if (!within(root, real)) throw fail(403, 'outside the space\'s folder');
    if (!fs.statSync(real).isDirectory()) throw fail(400, `not a folder: ${rel}`);
    return { rel: path.relative(root, asked).split(path.sep).join('/'), real };
  }

  // Whether the folder is in a git work tree. Asked again after two seconds: a `git init` shows.
  const repos = new Map(); // root -> { at, yes }
  async function isRepo(root) {
    const c = repos.get(root);
    if (c && Date.now() - c.at < 2000) return c.yes;
    const yes = (await run(['rev-parse', '--is-inside-work-tree'], root)).out.trim() === 'true';
    repos.set(root, { at: Date.now(), yes });
    return yes;
  }
  // Of `names` in `dir`, the ones git ignores. A folder is asked with its slash, so `build/` patterns match it.
  async function ignored(dir, entries) {
    if (!entries.length) return new Set();
    const asked = entries.map((e) => (e.dir ? e.name + '/' : e.name));
    const r = await run(['check-ignore', '-z', '--stdin'], dir, asked.join('\0') + '\0');
    if (r.code !== 0) return new Set(); // 1: none ignored
    return new Set(r.out.split('\0').filter(Boolean).map((n) => n.replace(/\/$/, '')));
  }

  ctx.route('GET', '/api/files/list', async ({ url }) => {
    const q = url.searchParams;
    const space = ctx.spaceFor({ space: q.get('space'), terminal: q.get('terminal') });
    const root = rootOf(space);
    const { rel, real } = dirOf(root, q.get('dir'));
    const hidden = q.get('hidden') === '1';
    let entries = [];
    try { entries = fs.readdirSync(real, { withFileTypes: true }); } catch { throw fail(404, `cannot read ${rel || '.'}`); }
    const names = namesOf(entries);
    entries = entries.filter((e) => e.name !== '.git' && (hidden || !e.name.startsWith('.'))).map((e) => {
      let dir = e.isDirectory();
      if (e.isSymbolicLink()) { try { dir = fs.statSync(path.join(real, e.name)).isDirectory(); } catch { dir = false; } }
      return { name: e.name, dir, ...(e.isSymbolicLink() ? { link: true } : {}) };
    });
    const git = await isRepo(root);
    if (git) { const out = await ignored(real, entries); entries = entries.filter((e) => !out.has(e.name)); }
    entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    watch(space.id, root, rel, real, names);
    return { folder: space.folder, dir: rel, git, entries };
  });

  // Every file of the folder whose path holds all the words of `q`.
  const lists = new Map(); // root -> { at, files }
  async function allFiles(root, hidden) {
    if (await isRepo(root)) {
      const c = lists.get(root);
      if (c && Date.now() - c.at < 3000) return c.files;
      const r = await run(['ls-files', '-co', '--exclude-standard', '-z'], root);
      const files = r.code === 0 ? [...new Set(r.out.split('\0').filter(Boolean))] : [];
      lists.set(root, { at: Date.now(), files });
      return files;
    }
    const out = [];
    const walk = (rel) => {
      let es = [];
      try { es = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        if (out.length >= WALK_MAX) return;
        if (e.name === '.git' || (!hidden && e.name.startsWith('.'))) continue;
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (e.isFile()) out.push(p);
      }
    };
    walk('');
    return out;
  }
  ctx.route('GET', '/api/files/find', async ({ url }) => {
    const q = url.searchParams;
    const space = ctx.spaceFor({ space: q.get('space'), terminal: q.get('terminal') });
    const root = rootOf(space);
    const hidden = q.get('hidden') === '1';
    const words = String(q.get('q') || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return { folder: space.folder, files: [], more: false };
    const dot = (f) => f.split('/').some((s) => s.startsWith('.'));
    const hits = [];
    let more = false;
    for (const f of (await allFiles(root, hidden)).slice().sort()) {
      if (!hidden && dot(f)) continue;
      const low = f.toLowerCase();
      if (!words.every((w) => low.includes(w))) continue;
      if (!fs.existsSync(path.join(root, f))) continue; // tracked, but deleted on disk
      if (hits.length >= FIND_MAX) { more = true; break; }
      hits.push(f);
    }
    return { folder: space.folder, files: hits, more };
  });

  // ---- watching: the folders a client listed, while the space has a Files pane ----
  // Only names coming and going are told; an edit inside a file changes nothing in the tree. The event's type
  // cannot say which: Linux calls an edit "change", but macOS calls it "rename" too for a while after the file
  // was made. So the folder is read again, and told only when its names are not the ones last told.
  const watched = new Map(); // space id -> Map(real dir -> { watcher, rel, timer, names })
  // `names`: what the listing that starts the watch read, so nothing that comes after it goes untold.
  function watch(spaceId, root, rel, real, names) {
    const sp = store.state.spaces[spaceId];
    if (!sp || !(sp.panes || []).some((p) => p.kind === 'files')) return;
    let m = watched.get(spaceId);
    if (!m) watched.set(spaceId, m = new Map());
    const had = m.get(real);
    if (had) { m.delete(real); m.set(real, had); had.rel = rel; return; } // most recent last
    let w;
    try { w = fs.watch(real, (event) => { if (event === 'rename') told(spaceId, real); }); } catch { return; }
    w.on('error', () => unwatch(spaceId, real));
    m.set(real, { watcher: w, rel, timer: null, names });
    // macOS starts a watch a moment after fs.watch() returns, and a name that comes in that moment is never
    // told. So a new watch looks once more.
    setTimeout(() => told(spaceId, real), 1000);
    while (m.size > WATCH_MAX) unwatch(spaceId, m.keys().next().value);
  }
  function told(spaceId, real) {
    const e = watched.get(spaceId) && watched.get(spaceId).get(real);
    if (!e) return;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = null;
      let names = null;
      try { names = namesOf(fs.readdirSync(real, { withFileTypes: true })); } catch {}
      if (names === e.names) return;
      e.names = names;
      lists.clear();
      ctx.broadcast({ type: 'files.changed', space: spaceId, dir: e.rel });
    }, 150);
  }
  function unwatch(spaceId, real) {
    const m = watched.get(spaceId), e = m && m.get(real);
    if (!e) return;
    m.delete(real);
    clearTimeout(e.timer);
    try { e.watcher.close(); } catch {}
  }
  // A space whose Files pane closed lets its watches go.
  store.on('change', () => {
    for (const id of [...watched.keys()]) {
      const sp = store.state.spaces[id];
      if (sp && (sp.panes || []).some((p) => p.kind === 'files')) continue;
      for (const real of [...watched.get(id).keys()]) unwatch(id, real);
      watched.delete(id);
    }
  });
};
