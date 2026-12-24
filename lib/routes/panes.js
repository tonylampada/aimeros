// Panes: a file or a URL shown on the right of a space. Open, switch, close, serve the file, watch it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const frame = require('../frame');

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const { paneKinds, kindOf, mime, byteRange, EMPTY_DRAWING } = require('../pane-files');
const { isTarget } = require('../plugins');
const isUrl = (s) => /^https?:\/\//.test(s);
// A built-in pane: target → title. aimeros draws it; one per space (docs/internals.md, "Panes").
const BUILTIN = { schedules: 'Schedules', files: 'Files', git: 'Changes', browser: 'Browser' };
const newId = () => 'p' + Array.from(crypto.randomBytes(6), (b) => (b % 36).toString(36)).join('');

module.exports = (ctx) => {
  const { store } = ctx;
  const mine = (spaceId) => store.state.spaces[spaceId] || { panes: [], active: null };
  const who = (body) => (typeof body.terminal === 'string' && body.terminal) || 'user';

  // `pane` in a body: an id, or a title that exactly one pane of the space carries.
  function paneFor(spaceId, ref) {
    const { panes } = mine(spaceId);
    const byId = panes.find((p) => p.id === ref);
    if (byId) return byId;
    const hits = panes.filter((p) => p.title === ref);
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw fail(404, `no pane "${ref}" in this space`);
    const ids = hits.map((p) => p.id);
    throw fail(409, `${ids.length} panes are titled "${ref}": ${ids.join(', ')}`, { ids });
  }

  // ---- watching: one fs.watch per folder that holds an open file pane ----
  // The folder, not the file: an editor that saves by rename would leave a watch on the file holding the old inode.
  const watches = new Map(); // folder -> { watcher, panes: [{space, id, name}], fresh }
  const timers = new Map(); // pane id -> debounce
  const stamp = (file) => { try { const s = fs.statSync(file); return `${s.mtimeMs} ${s.size}`; } catch { return ''; } };
  function changed(dir, name) {
    const w = watches.get(dir);
    if (!w) return;
    if (w.fresh) { if (name) w.fresh.delete(name); else w.fresh = null; } // the watch tells of this file: no need to look
    for (const p of w.panes) {
      if (name && name !== p.name) continue;
      clearTimeout(timers.get(p.id));
      timers.set(p.id, setTimeout(() => {
        timers.delete(p.id);
        ctx.broadcast({ type: 'pane.changed', space: p.space, id: p.id });
      }, 150));
    }
  }
  function drop(dir) {
    const w = watches.get(dir);
    if (!w) return;
    watches.delete(dir);
    try { w.watcher.close(); } catch {}
  }
  // Makes the watches match the store. It runs at boot and after every change, so open and close need no call of their own.
  function syncWatches() {
    const want = new Map();
    for (const [space, sp] of Object.entries(store.state.spaces)) {
      for (const p of sp.panes || []) {
        if (!p.path) continue;
        const dir = path.dirname(p.path);
        if (!want.has(dir)) want.set(dir, []);
        want.get(dir).push({ space, id: p.id, name: path.basename(p.path) });
      }
    }
    for (const dir of [...watches.keys()]) if (!want.has(dir)) drop(dir);
    for (const [dir, panes] of want) {
      let w = watches.get(dir);
      if (!w) {
        try {
          const watcher = fs.watch(dir, (event, name) => changed(dir, name));
          watcher.on('error', () => drop(dir)); // the folder went away; the next store change tries again
          w = { watcher, panes, fresh: new Map(panes.map((p) => [p.name, stamp(path.join(dir, p.name))])) };
          watches.set(dir, w);
          // macOS starts a watch a moment after fs.watch() returns, and a write in that moment is never told.
          // So a new watch looks once more: a file that is not as it was when the watch began has changed.
          const made = w;
          setTimeout(() => {
            const was = made.fresh;
            made.fresh = null;
            if (!was || watches.get(dir) !== made) return;
            for (const [name, s] of was) if (stamp(path.join(dir, name)) !== s) changed(dir, name);
          }, 1000);
        } catch { continue; }
      }
      w.panes = panes;
    }
  }
  syncWatches();
  store.on('change', syncWatches);

  // ---- the pane routes ----
  // A drawing that is not there yet is made empty, so "open me a new diagram" is one step for an agent and for
  // the +. Never over a file: the flag refuses one that came meanwhile.
  function newDrawing(file) {
    try { fs.writeFileSync(file, EMPTY_DRAWING, { flag: 'wx' }); }
    catch (e) {
      if (e.code === 'EEXIST') return;
      throw fail(400, e.code === 'ENOENT' ? `no such folder: ${path.dirname(file)}` : `cannot create ${file}: ${e.code || e.message}`);
    }
  }

  // { space, name? } → a new, empty diagram in the space's folder, opened: `name`.excalidraw, or the next free
  // of diagram.excalidraw, diagram-2.excalidraw, …
  ctx.route('POST', '/api/pane/new', async ({ body }) => {
    const space = ctx.spaceFor(body);
    if (body.kind && body.kind !== 'drawing') throw fail(400, 'only a drawing can be made here');
    if (!space.folder) throw fail(400, 'this space has no folder to keep a diagram in');
    let name = typeof body.name === 'string' ? body.name.trim().replace(/\.excalidraw$/i, '') : '';
    if (/[\/\\\0]/.test(name) || name.startsWith('.')) throw fail(400, 'a name, not a path');
    name = name || 'diagram';
    let file = path.join(space.folder, `${name}.excalidraw`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(space.folder, `${name}-${i}.excalidraw`);
    newDrawing(file);
    return { ...(await openPane({ ...body, space: space.id, target: file, relativeTo: null })), path: file, created: true };
  });

  ctx.route('POST', '/api/pane/open', async ({ body }) => openPane(body));
  ctx.panes = { open: (body) => openPane(body) }; // for a plugin's CLI verb (lib/routes/plugins.js)
  async function openPane(body) {
    const space = ctx.spaceFor(body);
    let target = typeof body.target === 'string' ? body.target.trim() : '';
    if (!target) throw fail(400, 'need target: a path or a URL');
    // A clicked Markdown link opens another pane. Keep /f/ confined to its own folder.
    if (body.relativeTo) {
      const from = paneFor(space.id, body.relativeTo);
      if (from.kind !== 'md' || path.isAbsolute(target) || !/\.md$/i.test(target)) throw fail(400, 'invalid markdown link');
      try { target = path.resolve(fs.realpathSync(path.dirname(from.path)), target); }
      catch { throw fail(404, 'source folder unavailable'); }
    }
    const background = !!body.background;
    const by = who(body);
    let pane, created = false;
    // A built-in pane: aimeros draws it, no file or page behind it. One per space.
    if (BUILTIN[target]) pane = { kind: target, title: BUILTIN[target], path: null, url: null };
    // A view of an enabled plugin (lib/plugins.js): `plugin:<id>/<view>?key=value`, kept in `url` as its address.
    else if (isTarget(target)) pane = ctx.plugins.paneFor(target, { cwd: typeof body.cwd === 'string' ? body.cwd : null });
    else if (isUrl(target)) {
      let u;
      try { u = new URL(target); } catch { throw fail(400, `not a URL: ${target}`); }
      pane = { kind: 'url', title: u.host + (u.pathname === '/' ? '' : u.pathname), path: null, url: target };
    } else {
      if (!path.isAbsolute(target)) throw fail(400, `not an absolute path: ${target}`);
      const file = path.resolve(target);
      const stat = () => { try { return fs.statSync(file); } catch { return null; } };
      if (!stat() && kindOf(file) === 'drawing') { newDrawing(file); created = true; }
      if (!stat() || !stat().isFile()) throw fail(400, `no such file: ${file}`);
      pane = { kind: kindOf(file), title: path.basename(file), path: file, url: null };
    }
    // A plugin's view of a file is its own pane, beside the file's ordinary one.
    const open = mine(space.id).panes.find((p) => (pane.kind === 'plugin' ? p.url === pane.url
      : pane.path ? p.path === pane.path && p.kind !== 'plugin' : pane.url ? p.url === pane.url : p.kind === pane.kind));
    if (open) {
      if (!background) store.apply({ op: 'pane.switch', space: space.id, id: open.id });
      ctx.act('pane.open', space.id, { by, pane: open.id, title: open.title, existed: true, background });
      return { id: open.id, existed: true };
    }
    if (typeof body.title === 'string' && body.title.trim()) pane.title = body.title.trim();
    let id = newId();
    while (findPane(id)) id = newId();
    store.apply({ op: 'pane.open', space: space.id, pane: { id, ...pane, by }, background });
    if (pane.kind === 'url') {
      // In the background: a slow site must not hold the reply. A pane closed meanwhile makes the patch a no-op.
      frame.check(pane.url).then((patch) => store.apply({ op: 'pane.patch', space: space.id, id, url: pane.url, patch })).catch((e) => console.error('frame check', e.message));
    }
    ctx.act('pane.open', space.id, { by, pane: id, title: pane.title, existed: false, background });
    return { id, existed: false, ...(created ? { created: true } : {}) };
  }

  ctx.route('GET', '/api/pane/list', async ({ url }) => {
    const space = ctx.spaceFor({ space: url.searchParams.get('space'), terminal: url.searchParams.get('terminal') });
    const { panes, active } = mine(space.id);
    return { space: space.id, active, panes: paneKinds(panes) };
  });

  // switch, close and rename share a shape: find the space, find the pane, apply one op, say who did it.
  const paneOp = (name, more = () => ({})) => {
    ctx.route('POST', `/api/pane/${name}`, async ({ body }) => {
      const space = ctx.spaceFor(body);
      if (typeof body.pane !== 'string' || !body.pane) throw fail(400, 'need pane: an id or a title');
      const extra = more(body);
      const pane = paneFor(space.id, body.pane);
      store.apply({ op: `pane.${name}`, space: space.id, id: pane.id, ...extra });
      ctx.act(`pane.${name}`, space.id, { by: who(body), pane: pane.id, title: extra.title || pane.title });
      return { id: pane.id };
    });
  };
  paneOp('switch');
  paneOp('close');
  paneOp('rename', (body) => {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) throw fail(400, 'need title');
    return { title };
  });

  ctx.route('POST', '/api/pane/order', async ({ body }) => {
    const space = ctx.spaceFor(body);
    if (!Array.isArray(body.ids) || body.ids.some((id) => typeof id !== 'string')) throw fail(400, 'need ids: a list of pane ids');
    store.apply({ op: 'pane.order', space: space.id, ids: body.ids });
    ctx.act('pane.order', space.id, { by: who(body), ids: mine(space.id).panes.map((p) => p.id) });
    return { ok: true };
  });

  // ---- serving a pane's file, and the files beside it ----
  function findPane(id) {
    for (const sp of Object.values(store.state.spaces)) {
      const p = (sp.panes || []).find((x) => x.id === id);
      if (p) return p;
    }
    return null;
  }

  ctx.route('GET', '/pane/*', async ({ req, res }) => {
    const say = (code, error) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error })); };
    // The raw request path: the URL parser has already folded `..` away, and the check below is what must see it.
    const m = /^\/pane\/([^/]+)\/(raw|f\/(.*))$/.exec(req.url.split(/[?#]/)[0]);
    if (!m) return say(404, 'not found');
    const pane = findPane(m[1]);
    if (!pane || !pane.path) return say(404, 'no such pane');
    const raw = m[2] === 'raw';
    let rel, root, file;
    try { rel = raw ? path.basename(pane.path) : decodeURIComponent(m[3]); } catch { return say(400, 'bad path'); }
    if (rel.includes('\0')) return say(400, 'bad path');
    try { root = fs.realpathSync(path.dirname(pane.path)); } catch { return say(404, 'not found'); }
    const inside = (f) => f === root || f.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
    const asked = path.resolve(root, rel);
    if (!inside(asked)) return say(403, "outside the pane's folder");
    try { file = fs.realpathSync(asked); } catch { return say(404, 'not found'); }
    if (!inside(file)) return say(403, "outside the pane's folder");
    let stat = null;
    try { stat = fs.statSync(file); } catch {}
    if (!stat || !stat.isFile()) return say(404, 'not found');
    const range = byteRange(req.headers.range, stat.size);
    const headers = {
      'content-type': mime(asked, raw),
      'accept-ranges': 'bytes',
      // No same-origin powers for a page in a pane: it cannot read /api or reach a terminal.
      'content-security-policy': 'sandbox allow-scripts allow-forms allow-popups',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      vary: 'Origin',
    };
    // The sandbox gives the page an opaque origin, so its fetch() of a sibling file is cross-origin: let it read
    // the answer. Only an opaque origin gets this, never a site, and /api never answers CORS. Chrome sends no
    // Referer from an opaque origin, so there is no telling our page from another site's sandboxed frame; what
    // such a frame could read is the files of a pane whose id it already knows, on a host it can reach.
    if (req.headers.origin === 'null') headers['access-control-allow-origin'] = 'null';
    // An html page gets the target picker's eye (public/next/pick-in.js): aimeros cannot see into the sandbox,
    // so the page itself says what was pointed at. Served whole; a page is no place for byte ranges.
    if (headers['content-type'].startsWith('text/html') && stat.size <= 8 * 1024 * 1024) {
      const tag = '<script src="/assets/pick-in.js"></script>';
      let page = fs.readFileSync(file, 'utf8');
      page = /<\/body\s*>/i.test(page) ? page.replace(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i, tag + '$&') : page + tag;
      const buf = Buffer.from(page);
      delete headers['accept-ranges'];
      res.writeHead(200, { ...headers, 'content-length': buf.length });
      return res.end(buf);
    }
    if (range === null) {
      res.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}`, 'content-length': 0 });
      return res.end();
    }
    if (range) headers['content-range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
    headers['content-length'] = range ? range.end - range.start + 1 : stat.size;
    res.writeHead(range ? 206 : 200, headers);
    const stream = fs.createReadStream(file, range);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
  });
};
