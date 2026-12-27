// The route loader: every file in lib/routes/ gets `ctx` and registers its own routes (docs/internals.md, "Routes").
const fs = require('fs');
const path = require('path');

const BODY_MAX = 1024 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });
// Who may write. The CLI sends no Origin; the page sends its own; a browser extension (Chrome, Safari, Firefox)
// sends its own scheme, and it can reach aimeros only once the user granted it this origin. Any other site,
// a page in a pane included, is refused, so it cannot type into a terminal or change the state.
const EXTENSION = /^(chrome-extension|safari-web-extension|moz-extension):$/;
function originAllowed(req) {
  const origin = req.headers.origin;
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || !origin) return true;
  // A sandboxed frame opened by a signature in its address (lib/gate.js): its origin is opaque, and the
  // signature has already said which plugin's routes it may reach.
  if (origin === 'null' && req.view) return true;
  let u = null;
  try { u = new URL(origin); } catch { return false; }
  return EXTENSION.test(u.protocol) || u.host === req.headers.host;
}
const bare = (name) => String(name).replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase();

function readBody(req) {
  return new Promise((ok, no) => {
    const b = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > BODY_MAX) { no(fail(413, 'too large')); req.destroy(); } else b.push(d); });
    req.on('end', () => {
      const s = Buffer.concat(b).toString('utf8').trim();
      if (!s) return ok({});
      try { const v = JSON.parse(s); ok(v && typeof v === 'object' ? v : {}); } catch { no(fail(400, 'body is not JSON')); }
    });
    req.on('error', no);
  });
}

function create({ hc, store, herdr, model, terminals, broadcast, refresh, presence, STATE, ROOT, auth = null, PORT = null, dir = path.join(__dirname, 'routes') }) {
  const routes = [];
  const ctx = {
    hc, store, herdr, model, terminals, broadcast, refresh, presence, STATE, ROOT, auth, PORT,
    route(method, pattern, handler, { raw = false } = {}) { routes.push({ method, pattern, handler, raw }); },
    spaceFor({ space, terminal } = {}) {
      const spaces = model.state().spaces;
      let found = null;
      if (space) {
        found = spaces.find((s) => s.id === space) || spaces.find((s) => s.name === space)
          || spaces.find((s) => bare(s.name) === bare(space));
      }
      if (!found && terminal) {
        const id = model.spaceOf(terminal);
        found = id && spaces.find((s) => s.id === id);
      }
      if (!found) throw fail(404, 'not in a space: pass --space');
      return found;
    },
    act(kind, space, extra) { broadcast({ type: 'act', act: { kind, space, by: 'user', ...extra } }); },
  };
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) require(path.join(dir, f))(ctx);

  // An exact path wins over a prefix, and the longest prefix over a shorter one.
  function match(method, pathname) {
    let best = null;
    for (const r of routes) {
      if (r.method !== method) continue;
      if (r.pattern === pathname) return r;
      if (r.pattern.endsWith('/*') && pathname.startsWith(r.pattern.slice(0, -1)) && (!best || r.pattern.length > best.pattern.length)) best = r;
    }
    return best;
  }

  // Resolves true when a route answered, false when the request is not ours.
  async function handle(req, res, url) {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const r = match(req.method, url.pathname);
    if (!r) return false;
    // server.js checks every request first; this keeps the loader safe on its own (tests mount it bare).
    if (!originAllowed(req)) { send(403, { error: 'foreign origin' }); return true; }
    try {
      const body = !r.raw && ['POST', 'PATCH'].includes(req.method) ? await readBody(req) : {};
      const out = await r.handler({ body, url, req, res });
      if (out !== undefined && !res.headersSent) send(200, out);
    } catch (e) {
      if (!e.status) console.error(req.url, e);
      if (!res.headersSent) send(e.status || 500, { error: e.message });
      else res.end();
    }
    return true;
  }

  return { handle, ctx };
}

module.exports = { create, originAllowed };
