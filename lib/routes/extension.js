// The browser extension, served from this checkout (Settings → Extension): its version, and a zip of extension/
// built on each request, with one top folder so Chrome's "Load unpacked" points at it. And the settings every
// connected browser shares (lib/extension-settings.js): the extension reads them here, a browser brings its own up
// once, and a domain is unlocked or locked again one at a time.
const fs = require('fs');
const path = require('path');
const { zip } = require('../zip');
const ext = require('../extension-settings');

module.exports = (ctx) => {
  const DIR = path.join(ctx.ROOT, 'extension');
  const version = () => String(JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8')).version || '');

  function entries(top) {
    const out = [];
    (function walk(rel) {
      const abs = path.join(DIR, rel);
      for (const d of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (d.name.startsWith('.')) continue;
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) { out.push({ name: `${top}/${r}/` }); walk(r); }
        else if (d.isFile()) { const p = path.join(DIR, r); out.push({ name: `${top}/${r}`, data: fs.readFileSync(p), mtime: fs.statSync(p).mtime }); }
      }
    })('');
    return [{ name: `${top}/` }, ...out];
  }

  const { store } = ctx;
  const shared = () => ext.global(store.state.settings);
  function save(value) {
    const { settings } = store.apply({ op: 'settings', settings: { ...store.state.settings, extension: value } });
    ctx.broadcast({ type: 'settings', settings });
    return shared();
  }
  const domain = (body) => {
    const d = typeof body.domain === 'string' ? ext.cleanDomain(body.domain) : null;
    if (!d) throw Object.assign(new Error('not a domain'), { status: 400 });
    return d;
  };

  ctx.route('GET', '/api/extension', () => ({ version: version(), settings: shared() }));
  // A browser's own sites and unlocked domains from before they were kept here, sent once by each browser. While
  // nothing is set they are taken whole. Once something is, the server's settings stay and only the browser's
  // unlocked domains are added, so a switch flipped in the app before the browser came does not cost it its
  // unlocks. Answers what holds now.
  ctx.route('POST', '/api/extension/migrate', ({ body }) => {
    const theirs = ext.fromLocal(body), now = ext.stored(store.state.settings);
    if (!shared().set) return save(theirs);
    const unlocked = [...new Set([...now.unlocked, ...theirs.unlocked])].sort();
    return unlocked.length === now.unlocked.length ? shared() : save({ ...now, unlocked });
  });
  ctx.route('POST', '/api/extension/unlock', ({ body }) => {
    const d = domain(body), now = ext.stored(store.state.settings);
    return { domain: d, ...(now.unlocked.includes(d) ? shared() : save({ ...now, unlocked: [...now.unlocked, d].sort() })) };
  });
  ctx.route('POST', '/api/extension/lock', ({ body }) => {
    const d = domain(body), now = ext.stored(store.state.settings);
    return { domain: d, ...(now.unlocked.includes(d) ? save({ ...now, unlocked: now.unlocked.filter((u) => u !== d) }) : shared()) };
  });
  ctx.route('GET', '/api/extension.zip', ({ res }) => {
    const top = `aimeros-extension-${version()}`;
    const buf = zip(entries(top));
    res.writeHead(200, {
      'content-type': 'application/zip', 'content-length': buf.length, 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="${top}.zip"`,
    });
    res.end(buf);
  });
};
