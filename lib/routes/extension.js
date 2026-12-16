// The browser extension, served from this checkout (Settings → Extension): its version, and a zip of extension/
// built on each request, with one top folder so Chrome's "Load unpacked" points at it.
const fs = require('fs');
const path = require('path');
const { zip } = require('../zip');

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

  ctx.route('GET', '/api/extension', () => ({ version: version() }));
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
