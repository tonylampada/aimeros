// Plugins over HTTP (lib/plugins.js, docs/plugins.md): the list and the switches for Settings → Plugins, an
// enabled plugin's own routes under /api/plugins/<id>/, its view files under /plugins/<id>/, and its CLI verbs.
const fs = require('fs');
const plugins = require('../plugins');
const { mime } = require('../pane-files');

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const BODY_MAX = 1024 * 1024;

module.exports = (ctx) => {
  const P = ctx.plugins = plugins.create({
    ROOT: ctx.ROOT, STATE: ctx.STATE, store: ctx.store,
    hooks: { spaceFor: (who) => ctx.spaceFor(who), openPane: (body) => ctx.panes.open(body) },
  });
  // The enabled ones ride on the state, so every page draws their panes and follows a switch at once.
  ctx.model.extra.plugins = () => P.enabled();

  const need = (body) => {
    if (typeof body.id !== 'string' || !body.id) throw fail(400, 'need id: a plugin');
    return body.id;
  };
  // What Settings shows of one plugin, with what its backend says of itself when it is on.
  const withHealth = async (p) => ({ ...p, health: p.status === 'enabled' ? await P.health(p.id) : null });

  // The folders are read again on every ask, so a plugin an agent just wrote shows up without a restart.
  ctx.route('GET', '/api/plugins', async ({ url }) => {
    P.scan();
    const list = P.list();
    return { dir: P.dir, plugins: url.searchParams.get('health') ? await Promise.all(list.map(withHealth)) : list };
  });
  ctx.route('POST', '/api/plugin/enable', async ({ body }) => {
    const id = need(body);
    P.scan();
    return withHealth(P.enable(id, body.on !== false));
  });
  ctx.route('PATCH', '/api/plugin/settings', async ({ body }) => withHealth(P.setSettings(need(body), body.settings)));
  ctx.route('POST', '/api/plugin/reload', async ({ body }) => { const id = need(body); P.scan(); return withHealth(P.reload(id)); });
  ctx.route('GET', '/api/plugin/skill', async ({ url }) => {
    const id = url.searchParams.get('id') || '';
    return { id, text: P.skill(id) };
  });

  // aimeros <command> <verb> [words]: the plugin says what to open, and it opens in the caller's space.
  ctx.route('POST', '/api/plugin/cli', async ({ body }) => {
    const who = body.space ? { space: body.space } : { terminal: body.terminal };
    const args = Array.isArray(body.args) ? body.args.map(String) : [];
    const r = await P.cli({ command: String(body.command || ''), verb: String(body.verb || ''), args, cwd: typeof body.cwd === 'string' ? body.cwd : null, who });
    const reply = { plugin: r.id, out: r.out };
    if (r.open) {
      const target = P.formatTarget(r.id, r.open.view, r.open.params);
      const opened = await ctx.panes.open({ ...who, terminal: body.terminal, target, cwd: body.cwd, title: body.title || r.open.title || undefined, background: !!body.background });
      Object.assign(reply, { pane: opened.id, existed: opened.existed, target });
    }
    return reply;
  });

  // ---- a plugin's own routes ----
  const readJson = (req) => new Promise((ok, no) => {
    const b = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > BODY_MAX) { no(fail(413, 'too large')); req.destroy(); } else b.push(d); });
    req.on('end', () => {
      const s = Buffer.concat(b).toString('utf8').trim();
      if (!s) return ok({});
      try { const v = JSON.parse(s); ok(v && typeof v === 'object' ? v : {}); } catch { no(fail(400, 'body is not JSON')); }
    });
    req.on('error', no);
  });
  for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    ctx.route(method, '/api/plugins/*', async ({ body, url, req, res }) => {
      const m = /^\/api\/plugins\/([^/]+)\/?(.*)$/.exec(url.pathname);
      if (!m) throw fail(404, 'no such plugin route');
      // The loader parsed a POST's and a PATCH's body; the other two are read here.
      if (method === 'PUT' || method === 'DELETE') body = await readJson(req);
      const out = await P.handle(m[1], method, m[2], { body, url, req, res });
      // A handler that answered on `res` itself returns nothing; one that returns nothing and wrote nothing said "done".
      return out === undefined && !res.headersSent ? { ok: true } : out;
    });
  }

  // ---- a plugin's view files ----
  // Served only while the plugin is on, only from its views/ folder, and always sandboxed: the page gets an
  // opaque origin, so it reaches neither the app's DOM, nor its storage, nor /api. What it may do goes through
  // the bridge (public/next/aimeros-plugin.js), which the app answers for that plugin alone.
  ctx.route('GET', '/plugins/*', async ({ req, res }) => {
    const say = (code, error) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error })); };
    // The raw request path, as for /pane/: the URL parser folds `..` away before a route sees it.
    const m = /^\/plugins\/([^/]+)\/(.+)$/.exec(req.url.split(/[?#]/)[0]);
    if (!m) return say(404, 'no such plugin file');
    let rel, file;
    try { rel = decodeURIComponent(m[2]); } catch { return say(400, 'bad path'); }
    if (rel.includes('\0')) return say(400, 'bad path');
    try { file = P.viewFile(m[1], rel); } catch (e) { return say(e.status || 500, e.message); }
    const headers = {
      'content-type': mime(file, true),
      'content-security-policy': 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      vary: 'Origin',
    };
    // A sandboxed page's own modules and fonts are cross-origin to it: let that opaque origin read them.
    if (req.headers.origin === 'null') headers['access-control-allow-origin'] = 'null';
    const stat = fs.statSync(file);
    res.writeHead(200, { ...headers, 'content-length': stat.size });
    const stream = fs.createReadStream(file);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
  });
};
