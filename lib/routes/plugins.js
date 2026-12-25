// Plugins over HTTP (lib/plugins.js, docs/plugins.md): the list and the switches for Settings → Plugins, an
// enabled plugin's own routes under /api/plugins/<id>/, its view files under /plugins/<id>/, and its CLI verbs.
const fs = require('fs');
const plugins = require('../plugins');
const { mime } = require('../pane-files');
const withPicker = require('../pickin');
const { agentKind } = require('../transcript');

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const BODY_MAX = 1024 * 1024;
const TELL_MAX = 4000;

module.exports = (ctx) => {
  // ---- ctx.agent and ctx.tell: a plugin's backend and the agent it works with ----
  // `who` names a terminal ({ terminal }, what cli() gets) or one of the plugin's own panes ({ pane }), which
  // stands for whoever opened it. Only a terminal an agent runs in counts: in a shell the words would be a command.
  const AGENT_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
  const isAgent = (t) => !!AGENT_NAMES[agentKind(t)] || !!(t.status && t.status.app);
  const convOf = (address) => { const s = ctx.model.state(); for (const sp of s.spaces) { const c = sp.convs.find((x) => x.address === address); if (c) return c; } return s.loose.find((x) => x.address === address) || null; };
  function addressOf(who) {
    if (typeof who.terminal === 'string' && who.terminal) return who.terminal;
    if (typeof who.pane !== 'string' || !who.pane) throw fail(400, 'who: { terminal } (what cli() gets) or { pane } (the id of one of the plugin\'s panes)');
    let pane = null;
    for (const sp of Object.values(ctx.store.state.spaces)) pane = pane || (sp.panes || []).find((p) => p.id === who.pane) || null;
    const at = pane && plugins.parseTarget(pane.url);
    if (!at || at.id !== who.plugin) throw fail(404, `no pane "${who.pane}" of the ${who.plugin} plugin`);
    return pane.by && pane.by !== 'user' ? pane.by : null; // the user opened it: nobody to tell
  }
  async function agentOf(who) {
    const address = addressOf(who);
    if (!address) return null;
    let t = null;
    try { t = await ctx.hc.call('terminal.get', { terminal: address }); } catch { return null; }
    if (!t || t.state !== 'live' || !isAgent(t)) return null;
    const conv = convOf(t.address);
    // The status as the app shows it: the fresh one, else what the list last carried.
    const seen = ctx.terminals().find((x) => x.address === t.address);
    const status = (t.status && t.status.state) || (seen && seen.status && seen.status.state) || null;
    const kind = agentKind(t);
    return { terminal: t.address, name: AGENT_NAMES[kind] || kind, title: (conv && conv.title) || t.name || t.address, agent: kind, status };
  }
  // Types the text into the agent's conversation and presses Enter, the way `hc send` does: it waits while a
  // person has an unfinished draft there, and it never types over a dialog. A turn in progress queues it.
  async function tell(who, text) {
    const said = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
    if (!said) throw fail(400, 'tell needs a text');
    if (said.length > TELL_MAX) throw fail(400, `tell: ${TELL_MAX} characters at most`);
    const agent = await agentOf(who);
    if (!agent) throw fail(409, who.pane && !who.terminal ? 'no agent opened this pane, or its conversation has ended' : 'no agent is running in that terminal');
    if (agent.status === 'blocked') throw fail(409, `${agent.title} is showing a dialog or a menu: answer it first`);
    try { await ctx.hc.call('terminal.send', { terminal: agent.terminal, text: said }); }
    catch (e) { throw fail(502, `could not type into ${agent.title}: ${e.message}`); }
    return agent;
  }

  const P = ctx.plugins = plugins.create({
    ROOT: ctx.ROOT, STATE: ctx.STATE, store: ctx.store,
    hooks: { spaceFor: (who) => ctx.spaceFor(who), openPane: (body) => ctx.panes.open(body), agent: agentOf, tell, notify: (body) => ctx.notify(body) },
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

  // A plugin's setup notes (manifest `help`), for its page in Settings → Plugins. On or off.
  ctx.route('GET', '/api/plugin/help', async ({ url }) => {
    const id = url.searchParams.get('id') || '';
    P.scan();
    return { id, text: P.help(id) };
  });

  // What `aimeros skill install` writes beside the aimeros skill: one skill per enabled plugin that has notes.
  ctx.route('GET', '/api/plugin/skills', async () => { P.scan(); return { skills: P.skills() }; });

  // aimeros <command> <verb> [words]: the plugin says what to open, and it opens in the caller's space.
  ctx.route('POST', '/api/plugin/cli', async ({ body }) => {
    // Where it opens: the space named, else the caller's. Who called stays known either way (ctx.tell, the pane's `by`).
    const who = { ...(body.space ? { space: body.space } : {}), ...(typeof body.terminal === 'string' && body.terminal ? { terminal: body.terminal } : {}) };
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

  // A view says what its pane shows now (A.setPane({ params }), docs/plugins.md): the pane's target becomes the
  // same view with these params, so a page loaded again brings the view back where the user left it. Not for a
  // view of a file (the file is the pane), and not onto what another pane of the space already shows.
  ctx.route('POST', '/api/pane/params', async ({ body }) => {
    const space = ctx.spaceFor(body);
    const panes = (ctx.store.state.spaces[space.id] || {}).panes || [];
    const pane = panes.find((p) => p.id === body.pane);
    const at = pane && pane.kind === 'plugin' ? P.parseTarget(pane.url) : null;
    if (!at) throw fail(404, `no plugin pane "${body.pane}" in this space`);
    if (pane.path) throw fail(400, 'a view of a file keeps its file');
    const given = body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? Object.entries(body.params) : [];
    const url = P.formatTarget(at.id, at.view, Object.fromEntries(given.filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)])));
    if (url.length > 2000) throw fail(400, 'params: 2000 characters at most');
    if (url === pane.url) return { id: pane.id, url };
    if (panes.some((p) => p.url === url)) throw fail(409, 'another pane of this space already shows that');
    ctx.store.apply({ op: 'pane.patch', space: space.id, id: pane.id, patch: { url } });
    return { id: pane.id, url };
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
    // A view gets the target picker's eye, as an html pane's page does (lib/pickin.js): the user points at a
    // thing in it and a reference to that thing goes to the chat (docs/plugins.md, "What the user points at").
    if (headers['content-type'].startsWith('text/html') && stat.size <= 8 * 1024 * 1024) {
      const buf = Buffer.from(withPicker(fs.readFileSync(file, 'utf8')));
      res.writeHead(200, { ...headers, 'content-length': buf.length });
      return res.end(buf);
    }
    res.writeHead(200, { ...headers, 'content-length': stat.size });
    const stream = fs.createReadStream(file);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
  });
};
