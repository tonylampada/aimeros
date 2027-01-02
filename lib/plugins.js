// Plugins (docs/plugins.md): a folder with a plugin.json that adds views (pages shown in a pane), a backend
// (routes under /api/plugins/<id>/), CLI verbs and a skill. Built-ins ship in <repo>/plugins, examples in
// <repo>/plugins/examples, the user's own live in ~/.aimeros/plugins. Nothing is downloaded, and nothing of a
// plugin is loaded, run or served until the user turned it on (Settings → Plugins). An enabled plugin's backend
// is ordinary Node code in this process: it runs as the user.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFile } = require('child_process');

const ID = /^[a-z][a-z0-9-]{1,31}$/;
const WORD = /^[a-z][a-z0-9-]{0,31}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const TYPES = ['string', 'number', 'boolean', 'select'];
// A plugin's command may not take the place of one of aimeros's own.
const RESERVED = new Set(['pane', 'space', 'say', 'run', 'notify', 'settings', 'voice', 'schedule', 'skill', 'plugins', 'plugin', 'help']);
const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const tilde = (p) => { const h = os.homedir(); return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p; };
const userDir = (env = process.env) => env.AIMEROS_PLUGINS || path.join(os.homedir(), '.aimeros', 'plugins');

// A setting's value as its schema wants it, or undefined when it cannot be one.
function coerce(s, v) {
  if (s.type === 'boolean') return typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : undefined;
  if (s.type === 'number') { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; }
  if (s.type === 'select') {
    if (s.options.some((o) => o.value === String(v))) return String(v);
    // A select whose choices the backend gives (`dynamic`), or that takes a value the user types (`custom`),
    // holds any short line: the backend is the one that knows what it means.
    return (s.dynamic || s.custom) && typeof v === 'string' && v.trim() && v.length <= 200 && !/[\x00-\x1f]/.test(v) ? v.trim() : undefined;
  }
  return typeof v === 'string' && v.length <= 4000 ? v : undefined;
}

// plugin.json → { manifest, errors }. `dir` is the plugin's folder: with it, the files the manifest names must be
// there and the id must be the folder's name. A manifest with errors is listed, with them, and never loaded.
// ---------- links: a web address that is one of a plugin's views ----------
// contributes.links: [{ match, view, params?, when? }]. `match` is an address: "https://host/a/:name/b" where
// ":name" is one segment of the path (":n(\\d+)" narrows it), a closing "/*" takes whatever follows or nothing,
// and "{settings.key}" is that setting's value. A host that opens with "*." is any host under it
// ("*.example.com": a.example.com, b.c.example.com). A query and a fragment never count. → the source of a
// regular expression with a group per name (and `rest`), or null when the pattern cannot be read.
function linkPattern(match, settings = {}) {
  const quote = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A setting fills a place in the pattern and cannot reshape it: a name or a host, nothing with a slash.
  let odd = false;
  const text = String(match || '').replace(/\{settings\.([\w-]+)\}/g, (m, k) => { const v = String(settings[k] == null ? '' : settings[k]).trim(); if (!/^[\w.~-]+(:\d+)?$/.test(v)) odd = true; return v; });
  if (odd) return null;
  const m = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?$/.exec(text);
  if (!m || !/^(\*\.)?[a-z0-9.-]+(:\d+)?$/i.test(m[2])) return null;
  const under = m[2].startsWith('*.'), named = (under ? m[2].slice(2) : m[2]).toLowerCase();
  if (under && !named.includes('.')) return null; // "*.com" would take half the web
  let rest = false, at = m[3] || '/';
  if (at.endsWith('/*')) { rest = true; at = at.slice(0, -2); }
  const names = [], parts = [];
  for (const seg of at.split('/').filter(Boolean)) {
    const v = /^:([A-Za-z_]\w*)(?:\((.+)\))?$/.exec(seg);
    if (!v) { if (/[:*]/.test(seg)) return null; parts.push(quote(seg)); continue; }
    if (names.includes(v[1]) || v[1] === 'rest' || (v[2] && /[()]/.test(v[2]))) return null;
    names.push(v[1]); parts.push(`(?<${v[1]}>${v[2] || '[^/?#]+'})`);
  }
  const re = `^${m[1]}://${under ? '(?:[a-z0-9-]+\\.)+' : '(?:www\\.)?'}${quote(named)}${parts.map((x) => '/' + x).join('')}${rest ? '(?<rest>(?:/[^?#]*)?)' : '/?'}(?:[?#].*)?$`;
  try { new RegExp(re, 'i'); } catch { return null; }
  return { re, names };
}
// The address against the links of the plugins that are on (as state.plugins carries them) → { id, view, params }.
function matchLink(plugins, url) {
  for (const pl of plugins || []) for (const l of pl.links || []) {
    let m = null;
    try { m = new RegExp(l.re, 'i').exec(String(url)); } catch {}
    if (!m) continue;
    const g = m.groups || {}, val = (k) => { try { return decodeURIComponent(g[k] || ''); } catch { return g[k] || ''; } };
    const params = {};
    if (l.params) for (const [k, t] of Object.entries(l.params)) params[k] = String(t).replace(/:([A-Za-z_]\w*)/g, (x, n) => (n in g ? val(n) : x));
    else for (const k of Object.keys(g)) if (k !== 'rest') params[k] = val(k);
    return { id: pl.id, view: l.view, params };
  }
  return null;
}

// What a view may ask of the device (views.<name>.permissions, docs/plugins.md "Device permissions"). The page
// turns each into the frame's `allow` (public/next/features/plugins.js); a view that asks for none gets none.
// `geolocation`, `wake-lock` and `speech` are also things the page does for the view through the bridge
// (A.position, A.wakeLock, A.say): a sandboxed frame is not always given them by the browser itself.
// `camera` is the bridge alone (A.camera): the page opens it and hands the view still pictures. So is
// `clipboard` (A.clipboard.read): the page reads the text the user asked to paste, and keeps none of it.
const PERMISSIONS = ['motion', 'geolocation', 'wake-lock', 'speech', 'camera', 'clipboard'];

function validate(raw, dir) {
  const errors = [];
  const bad = (m) => { errors.push(m); return null; };
  if (!isObj(raw)) return { manifest: null, errors: ['plugin.json must hold an object'] };
  const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const id = str(raw.id, 40);
  if (!ID.test(id)) bad('id: 2 to 32 of a-z, 0-9 and "-", starting with a letter');
  else if (dir && path.basename(dir) !== id) bad(`id "${id}" must be its folder's name ("${path.basename(dir)}")`);
  // A file inside the plugin's folder (or inside `base` under it).
  const inside = (v, what, base = '') => {
    const f = str(v, 300);
    if (!f) return null;
    if (path.isAbsolute(f) || f.split(/[\\/]/).some((p) => p === '..' || p === '')) return bad(`${what}: a path inside the plugin's folder, not "${f}"`);
    if (dir && !isFile(path.join(dir, base, f))) return bad(`${what}: no such file: ${path.join(base, f)}`);
    return f;
  };

  const settings = {};
  if (raw.settings != null && !isObj(raw.settings)) bad('settings: an object of key → {type, label, default, …}');
  for (const [k, d] of Object.entries(isObj(raw.settings) ? raw.settings : {})) {
    if (!KEY.test(k) || !isObj(d)) { bad(`settings.${k}: a key of letters, digits and "_" with an object`); continue; }
    const type = d.type == null ? 'string' : d.type;
    if (!TYPES.includes(type)) { bad(`settings.${k}.type: one of ${TYPES.join(', ')}`); continue; }
    const s = { type, label: str(d.label) || k, description: str(d.description, 500) };
    if (type === 'select') {
      s.options = (Array.isArray(d.options) ? d.options : []).map((o) => (isObj(o) ? { value: String(o.value), label: str(o.label) || String(o.value) } : { value: String(o), label: String(o) }));
      // `dynamic`: the backend's options(key, ctx) gives the choices while the plugin is on. `custom`: the label
      // of one more choice, which lets the user type a value of their own (`customPrompt` asks for it).
      if (d.dynamic === true) s.dynamic = true;
      if (d.custom) { s.custom = str(d.custom, 60); s.customPrompt = str(d.customPrompt) || s.custom; }
      if (!s.options.length && !s.dynamic) { bad(`settings.${k}.options: a select needs its options`); continue; }
    }
    if (d.secret === true) {
      if (type !== 'string') { bad(`settings.${k}.secret: only a string can be a secret`); continue; }
      s.secret = true;
    }
    if (type === 'string' && d.placeholder) s.placeholder = str(d.placeholder);
    // Shown, not changed: a thing the plugin always does, said where its settings are.
    if (d.readonly === true) s.readonly = true;
    const def = d.default == null ? undefined : coerce(s, d.default);
    if (d.default != null && def === undefined) { bad(`settings.${k}.default: not a ${type}`); continue; }
    s.default = def !== undefined ? def : type === 'boolean' ? false : type === 'number' ? 0 : type === 'select' ? (s.options[0] ? s.options[0].value : '') : '';
    settings[k] = s;
  }

  const c = isObj(raw.contributes) ? raw.contributes : {};
  if (raw.contributes != null && !isObj(raw.contributes)) bad('contributes: an object with views, backend, cli, skill');
  const views = {};
  if (c.views != null && !isObj(c.views)) bad('contributes.views: an object of name → {title, entry, …}');
  for (const [name, d] of Object.entries(isObj(c.views) ? c.views : {})) {
    if (!WORD.test(name) || !isObj(d)) { bad(`views.${name}: a lower-case name with an object`); continue; }
    const entry = inside(d.entry || `${name}.html`, `views.${name}.entry`, 'views');
    if (!entry) continue;
    if (!/\.html?$/i.test(entry)) { bad(`views.${name}.entry: an .html file`); continue; }
    views[name] = { title: str(d.title) || name, entry, icon: str(d.icon, 24) || null, description: str(d.description), file: d.file === true, launcher: d.launcher === true };
    // What the view's frame may use of the device, each asked for by name: nothing is given that is not listed.
    if (d.permissions != null) {
      const asked = Array.isArray(d.permissions) ? d.permissions : null, unknown = asked && asked.filter((x) => !PERMISSIONS.includes(x));
      if (!asked || unknown.length) { bad(`views.${name}.permissions: a list of ${PERMISSIONS.map((x) => `"${x}"`).join(', ')}${unknown && unknown.length ? `, not ${unknown.map((x) => JSON.stringify(x)).join(', ')}` : ''}`); delete views[name]; continue; }
      if (asked.length) views[name].permissions = [...new Set(asked)];
    }
  }
  const backend = inside(c.backend, 'contributes.backend');
  const skill = inside(c.skill, 'contributes.skill');
  // How to set the plugin up, in Markdown: Settings → Plugins shows it on the plugin's page, folded.
  let help = inside(raw.help, 'help');
  if (help && !/\.(md|markdown)$/i.test(help)) help = bad('help: a Markdown file (.md)');

  let cli = null;
  if (c.cli != null) {
    if (!isObj(c.cli) || !isObj(c.cli.verbs)) bad('contributes.cli: {command?, verbs: {<verb>: {…}}}');
    else {
      const command = str(c.cli.command, 40) || id;
      if (!WORD.test(command)) bad(`cli.command: a lower-case word, not "${command}"`);
      else if (RESERVED.has(command)) bad(`cli.command: "${command}" is a command of aimeros itself`);
      const verbs = {};
      for (const [verb, d] of Object.entries(c.cli.verbs)) {
        if (!WORD.test(verb) || !isObj(d)) { bad(`cli.verbs.${verb}: a lower-case verb with an object`); continue; }
        const view = str(d.view, 40) || null;
        if (view && !views[view]) { bad(`cli.verbs.${verb}.view: there is no view "${view}"`); continue; }
        if (!view && !backend) { bad(`cli.verbs.${verb}: needs a view to open, or a backend that exports cli()`); continue; }
        const args = Array.isArray(d.args) ? d.args.map(String) : [];
        if (args.some((a) => !KEY.test(a))) { bad(`cli.verbs.${verb}.args: names of letters, digits and "_"`); continue; }
        verbs[verb] = { description: str(d.description, 300), usage: str(d.usage, 300) || `aimeros ${command} ${verb}${args.map((a) => ` <${a}>`).join('')}`, view, args };
      }
      cli = { command, verbs };
    }
  }
  const links = [];
  if (c.links != null && !Array.isArray(c.links)) bad('contributes.links: a list of {match, view, params?, when?}');
  for (const [i, d] of (Array.isArray(c.links) ? c.links : []).entries()) {
    const at = `links[${i}]`;
    if (!isObj(d) || typeof d.match !== 'string') { bad(`${at}: {match: "https://host/path/:name", view}`); continue; }
    // Read with every setting at its default: what a setting holds later cannot be known here.
    if (!linkPattern(d.match, Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, v.default == null ? 'x' : v.default])))) { bad(`${at}.match: not an address pattern: "${d.match}"`); continue; }
    const view = str(d.view, 40);
    if (!views[view]) { bad(`${at}.view: there is no view "${view}"`); continue; }
    if (views[view].file) { bad(`${at}.view: a view of a file cannot take a link`); continue; }
    if (d.params != null && (!isObj(d.params) || Object.entries(d.params).some(([k, v]) => !KEY.test(k) || typeof v !== 'string'))) { bad(`${at}.params: {name: "text with :names"}`); continue; }
    const when = d.when == null ? null : str(d.when, 40);
    if (when && !(settings[when] && settings[when].type === 'boolean')) { bad(`${at}.when: there is no boolean setting "${when}"`); continue; }
    links.push({ match: d.match, view, params: d.params ? { ...d.params } : null, when });
  }
  return { manifest: { id, name: str(raw.name) || id, version: str(raw.version, 40) || '0.0.0', description: str(raw.description, 500), icon: str(raw.icon, 24) || null, settings, views, backend, skill, help, cli, links }, errors };
}

// A plugin's SKILL.md may open with front matter: `description:` says when an agent should reach for the plugin.
// → { description, text }: that line, and the notes without the front matter.
function skillOf(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(String(raw));
  if (!m) return { description: '', text: String(raw) };
  const d = /^description:[ \t]*(.*)$/m.exec(m[1]);
  let description = d ? d[1].trim() : '';
  if (/^(".*"|'.*')$/.test(description)) description = description.slice(1, -1);
  return { description: description.replace(/\s+/g, ' ').slice(0, 1000), text: String(raw).slice(m[0].length).replace(/^\s*\n/, '') };
}

// Every folder with a plugin.json under the roots, in their order: [{ id, dir, source, manifest, errors, sig }].
// The first plugin to carry an id keeps it; a later one is listed with that as its error.
function discover(roots) {
  const found = [];
  const taken = new Map();
  for (const { dir, source } of roots) {
    let names = [];
    try { names = fs.readdirSync(dir).sort(); } catch { continue; }
    for (const name of names) {
      const at = path.join(dir, name), file = path.join(at, 'plugin.json');
      if (!isFile(file)) continue;
      let text = '', raw = null, errors = [], manifest = null;
      try { text = fs.readFileSync(file, 'utf8'); raw = JSON.parse(text); } catch (e) { errors = [`plugin.json: ${e.message}`]; }
      if (!errors.length) ({ manifest, errors } = validate(raw, at));
      const id = manifest && ID.test(manifest.id) ? manifest.id : name;
      const entry = { id, dir: at, source, manifest, errors, sig: text };
      if (taken.has(id)) { entry.shadowed = true; entry.errors = [`the id "${id}" is already taken by ${tilde(taken.get(id))}`, ...errors]; }
      else taken.set(id, at);
      found.push(entry);
    }
  }
  return found;
}

// A pane target: plugin:<id>/<view>?key=value&… The keys are sorted, so the same view of the same thing is the
// same string, and opening it twice is one pane.
const enc = (s) => encodeURIComponent(s).replace(/%2F/gi, '/').replace(/%3A/gi, ':').replace(/%40/g, '@').replace(/%2C/gi, ',');
function formatTarget(id, view, params = {}) {
  const q = Object.keys(params || {}).filter((k) => params[k] != null && params[k] !== '').sort().map((k) => `${enc(k)}=${enc(String(params[k]))}`).join('&');
  return `plugin:${id}/${view}${q ? '?' + q : ''}`;
}
function parseTarget(target) {
  const m = /^plugin:([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)(?:\?(.*))?$/.exec(String(target == null ? '' : target).trim());
  return m ? { id: m[1], view: m[2], params: Object.fromEntries(new URLSearchParams(m[3] || '')) } : null;
}
const isTarget = (s) => typeof s === 'string' && s.startsWith('plugin:');

// ctx.exec: one program with its arguments, never a shell. Resolves { code, stdout, stderr } whatever the exit
// code; rejects when the program cannot be started (`.code` is "ENOENT"…), ran past `timeout` or said too much.
function run(cmd, args = [], { cwd, timeout = 30000, input, env, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((ok, no) => {
    const child = execFile(String(cmd), args.map(String), { cwd, timeout, maxBuffer, encoding: 'utf8', env: env ? { ...process.env, ...env } : process.env }, (err, stdout, stderr) => {
      if (!err) return ok({ code: 0, stdout, stderr });
      if (typeof err.code === 'number') return ok({ code: err.code, stdout, stderr });
      if (err.killed) return no(Object.assign(new Error(`${path.basename(String(cmd))} did not answer in ${Math.round(timeout / 1000)} s`), { code: 'ETIMEDOUT' }));
      no(Object.assign(new Error(err.code === 'ENOENT' ? `${cmd}: not found` : err.message), { code: err.code }));
    });
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input == null ? '' : input); }
  });
}

// ctx.stream(res): the answer to a route as a stream of messages (server-sent events), for a view's A.stream().
// → { send(data), pending, closed, onClose(fn), close() }. `pending` is how many bytes the browser has not
// taken yet: a sender of something heavy and frequent (a picture a moment) skips while it is high.
function stream(res, oops = () => {}) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
  res.write(': open\n\n');
  let closed = false;
  const ends = [];
  // A line now and then, so nothing between here and the browser takes a quiet stream for a dead one.
  const beat = setInterval(() => { if (!closed) res.write(': beat\n\n'); }, 20000);
  beat.unref();
  const end = () => {
    if (closed) return;
    closed = true;
    clearInterval(beat);
    for (const fn of ends.splice(0)) { try { fn(); } catch (e) { oops(e); } }
  };
  res.on('close', end);
  return {
    send(data) { if (closed) return false; res.write(`data: ${JSON.stringify(data === undefined ? null : data)}\n\n`); return true; },
    get pending() { return res.writableLength; },
    get closed() { return closed; },
    onClose(fn) { if (closed) fn(); else ends.push(fn); },
    close() { if (!closed) { try { res.end(); } catch {} end(); } },
  };
}

// A backend's routes: router.get('/pr/:n', handler) … A part that starts with ":" takes one segment, a last "*"
// the rest. The first route that fits answers.
function makeRouter(list) {
  const add = (method) => (pattern, handler) => {
    if (typeof pattern !== 'string' || typeof handler !== 'function') throw new Error(`router.${method.toLowerCase()}(path, handler)`);
    list.push({ method, parts: pattern.split('/').filter(Boolean), handler });
  };
  return { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };
}
function matchRoute(list, method, rest) {
  let segs;
  try { segs = String(rest).split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  for (const r of list) {
    if (r.method !== method) continue;
    const params = {};
    let ok = true, i = 0;
    for (; i < r.parts.length && ok; i++) {
      const p = r.parts[i];
      if (p === '*' && i === r.parts.length - 1) { params['*'] = segs.slice(i).join('/'); i = segs.length; break; }
      if (i >= segs.length) ok = false;
      else if (p[0] === ':') params[p.slice(1)] = segs[i];
      else if (p !== segs[i]) ok = false;
    }
    if (ok && i >= segs.length && (i === r.parts.length || r.parts[r.parts.length - 1] === '*')) return { handler: r.handler, params };
  }
  return null;
}

// create({ ROOT, STATE, store, hooks: { spaceFor, openPane, agent, tell } }) → the plugins of this server.
// `store` keeps what the user chose: store.state.plugins[id] = { on, settings }.
function create({ ROOT, STATE, store, dir = userDir(), log = console, hooks = {} }) {
  const roots = [
    { dir: path.join(ROOT, 'plugins'), source: 'builtin' },
    { dir: path.join(ROOT, 'plugins', 'examples'), source: 'example' },
    { dir, source: 'user' },
  ];
  const self = new EventEmitter();
  let found = [];
  const loaded = new Map(); // id -> { entry, sig, routes, mod, ctx, error }
  const saved = (id) => (store.state.plugins || {})[id] || {};
  const isOn = (id) => saved(id).on === true;
  const usable = (e) => !!e && !e.shadowed && !e.errors.length;
  const entryOf = (id) => found.find((e) => e.id === id && !e.shadowed) || null;

  // The settings as the backend reads them: the stored value where it still fits the schema, else the default.
  function values(entry, secrets) {
    const out = {}, mine = saved(entry.id).settings || {};
    for (const [k, s] of Object.entries(entry.manifest.settings)) {
      if (s.secret && !secrets) continue;
      const v = Object.hasOwn(mine, k) ? coerce(s, mine[k]) : undefined;
      out[k] = v === undefined ? s.default : v;
    }
    return out;
  }

  function context(entry) {
    const id = entry.id, tag = `plugin ${id}:`;
    return {
      id, dir: entry.dir, fail, exec: run,
      // A folder of the plugin's own under aimeros's state, made on first use.
      get dataDir() { const d = path.join(STATE, 'plugins', id); fs.mkdirSync(d, { recursive: true }); return d; },
      settings: () => values(entry, true),
      log: { info: (...a) => log.log(tag, ...a), warn: (...a) => log.warn(tag, ...a), error: (...a) => log.error(tag, ...a) },
      spaceFor: (who) => { const s = hooks.spaceFor(who || {}); return { id: s.id, name: s.name, folder: s.folder }; },
      openPane: (who, view, params, opts = {}) => hooks.openPane({ ...(who || {}), target: formatTarget(id, view, params), title: opts.title, background: !!opts.background }),
      // The agent behind a caller: `who` is what cli() gets ({ terminal }), or { pane }: one of this plugin's
      // panes, which stands for the agent that opened it. agent() describes it, or null when there is none;
      // tell() types a line into its conversation and sends it.
      agent: (who) => hooks.agent({ ...(who || {}), plugin: id }),
      tell: (who, text) => hooks.tell({ ...(who || {}), plugin: id }, text),
      // A push notification to the user's devices (docs/notifications.md), the way `aimeros notify` sends one:
      // { title?, body, space?, url? } → { sent, muted?, … }. A space that is muted sends nothing.
      notify: (msg) => hooks.notify({ title: (msg || {}).title, body: (msg || {}).body, space: (msg || {}).space, url: (msg || {}).url }),
      // A route that keeps talking (docs/plugins.md, "A stream"): `const s = ctx.stream(res)` answers the request
      // as a stream, and each s.send(data) reaches the view's A.stream() as one message.
      stream: (res) => stream(res, (e) => log.error(tag, 'stream:', e.message)),
    };
  }

  // Node keeps what it required: a plugin loaded again must read its files again.
  function uncache(folder) {
    let real = folder;
    try { real = fs.realpathSync(folder); } catch {}
    for (const k of Object.keys(require.cache)) if (k.startsWith(real + path.sep)) delete require.cache[k];
  }
  function load(entry) {
    const rec = { entry, sig: entry.sig, routes: [], mod: null, ctx: context(entry), error: null };
    loaded.set(entry.id, rec);
    if (!entry.manifest.backend) return rec;
    try {
      uncache(entry.dir);
      const mod = require(path.join(fs.realpathSync(entry.dir), entry.manifest.backend));
      if (!mod || (typeof mod.routes !== 'function' && typeof mod.cli !== 'function')) throw new Error('it exports neither routes(router, ctx) nor cli(verb, call, ctx)');
      if (typeof mod.routes === 'function') mod.routes(makeRouter(rec.routes), rec.ctx);
      rec.mod = mod;
    } catch (e) {
      rec.error = `backend: ${e.message}`; rec.routes = []; rec.mod = null;
      log.error(`plugin ${entry.id}: backend did not load:`, e.message);
    }
    return rec;
  }
  function unload(id) {
    const rec = loaded.get(id);
    if (!rec) return;
    loaded.delete(id);
    try { if (rec.mod && typeof rec.mod.dispose === 'function') rec.mod.dispose(rec.ctx); } catch (e) { log.error(`plugin ${id}: dispose:`, e.message); }
    uncache(rec.entry.dir);
  }

  // The addresses an enabled plugin takes, as the page tests them: the settings filled in, a switched-off one left out.
  function linksOf(entry) {
    const set = values(entry, true), out = [];
    for (const l of entry.manifest.links || []) {
      if (l.when && set[l.when] !== true) continue;
      const p = linkPattern(l.match, set);
      if (p) out.push({ re: p.re, view: l.view, params: l.params });
    }
    return out;
  }
  // What the page needs of each enabled plugin (it rides on the state): no secret, no path.
  const enabled = () => [...loaded.values()].map((r) => ({
    id: r.entry.id, name: r.entry.manifest.name, version: r.entry.manifest.version, error: r.error,
    views: r.entry.manifest.views, settings: values(r.entry, false), links: linksOf(r.entry),
  }));
  let lastSig = '[]';
  function told() {
    const sig = JSON.stringify(enabled());
    if (sig !== lastSig) { lastSig = sig; self.emit('change'); }
  }

  // Reads the folders again and makes what is loaded match: enabled and sound is loaded, anything else is not.
  // A plugin.json that changed loads its plugin again.
  function scan() {
    found = discover(roots);
    for (const e of found) {
      if (e.shadowed) continue;
      const rec = loaded.get(e.id);
      if (usable(e) && isOn(e.id)) { if (!rec || rec.sig !== e.sig || rec.entry.dir !== e.dir) { unload(e.id); load(e); } }
      else if (rec) unload(e.id);
    }
    for (const id of [...loaded.keys()]) if (!entryOf(id)) unload(id);
    told();
    return found;
  }

  function describe(e) {
    const m = e.manifest, rec = loaded.get(e.id), on = !e.shadowed && isOn(e.id);
    const error = e.errors.length ? e.errors.join('; ') : (rec && !e.shadowed && rec.error) || null;
    const base = { id: e.id, source: e.source, dir: tilde(e.dir), enabled: on, status: error ? 'error' : on ? 'enabled' : 'disabled', error };
    if (!m) return { ...base, name: e.id, version: '', description: '', settings: {}, values: {}, secrets: {}, views: {}, cli: null, backend: false, skill: false, help: false };
    const mine = saved(e.id).settings || {};
    // A select's choices: the backend's own while it is on (`dynamic`), and whatever is chosen is among them.
    const vals = values(e, false), settings = {};
    for (const [k, s] of Object.entries(m.settings)) {
      settings[k] = s;
      if (s.type !== 'select' || !(s.dynamic || s.custom)) continue;
      let options = s.options;
      if (s.dynamic && on && rec && rec.mod && typeof rec.mod.options === 'function') {
        try {
          const given = rec.mod.options(k, rec.ctx);
          if (Array.isArray(given)) options = given.filter((o) => o != null).map((o) => (isObj(o) ? { value: String(o.value), label: String(o.label || o.value).slice(0, 200) } : { value: String(o), label: String(o) })).slice(0, 200);
        } catch (err) { log.error(`plugin ${e.id}: options(${k}):`, err.message); }
      }
      if (vals[k] !== '' && !options.some((o) => o.value === vals[k])) options = [...options, { value: vals[k], label: vals[k] }];
      settings[k] = { ...s, options };
    }
    const secrets = Object.fromEntries(Object.entries(m.settings).filter(([, s]) => s.secret).map(([k]) => [k, typeof mine[k] === 'string' && mine[k] !== '']));
    return { ...base, name: m.name, version: m.version, description: m.description, icon: m.icon, settings, values: vals, secrets, views: m.views, cli: m.cli, backend: !!m.backend, skill: !!m.skill, help: !!m.help };
  }
  const need = (id) => {
    const e = entryOf(id);
    if (!e) throw fail(404, `no plugin "${id}"`);
    return e;
  };
  const off = (id) => `the ${id} plugin is not enabled: the user turns it on in Settings → Plugins`;
  const running = (id) => {
    const rec = loaded.get(id);
    if (!rec) throw fail(404, entryOf(id) ? off(id) : `no plugin "${id}"`);
    return rec;
  };

  Object.assign(self, {
    dir, scan, enabled, formatTarget, parseTarget,
    list: () => found.map(describe),
    get: (id) => describe(need(id)),

    enable(id, on) {
      const e = need(id);
      if (on && e.errors.length) throw fail(400, `the ${id} plugin cannot be enabled: ${e.errors.join('; ')}`);
      store.apply({ op: 'plugin.set', id, on: !!on });
      scan();
      return describe(need(id));
    },

    // A partial: a key set to null goes back to its default; a secret set to "" is forgotten.
    setSettings(id, patch) {
      const e = need(id);
      if (e.errors.length) throw fail(400, `the ${id} plugin is broken: ${e.errors.join('; ')}`);
      if (!isObj(patch)) throw fail(400, 'need settings: {key: value}');
      const next = { ...(saved(id).settings || {}) };
      for (const [k, v] of Object.entries(patch)) {
        const s = e.manifest.settings[k];
        if (!s) throw fail(400, `the ${id} plugin has no setting "${k}"`);
        if (s.readonly) throw fail(400, `${k} cannot be changed`);
        if (v === null || (s.secret && v === '')) { delete next[k]; continue; }
        const c = coerce(s, v);
        if (c === undefined) throw fail(400, `${k}: not a ${s.type}${s.type === 'select' ? ` of ${s.options.map((o) => o.value).join(', ')}` : ''}`);
        next[k] = c;
      }
      store.apply({ op: 'plugin.set', id, settings: next });
      // The backend hears that its settings changed (exports.configured), to act on it now and not at its next call.
      const rec = loaded.get(id);
      if (rec && rec.mod && typeof rec.mod.configured === 'function') { try { rec.mod.configured(rec.ctx); } catch (err) { log.error(`plugin ${id}: configured:`, err.message); } }
      told();
      return describe(e);
    },

    // The plugin's files are read again: a backend that was edited, a view that was added.
    reload(id) {
      need(id);
      unload(id);
      scan();
      return describe(need(id));
    },

    // What an enabled plugin says of itself right now (its backend's status(ctx)), for Settings: { ok, text, hint? }.
    async health(id) {
      const rec = loaded.get(id);
      if (!rec || !rec.mod || typeof rec.mod.status !== 'function') return null;
      try {
        const h = await Promise.race([rec.mod.status(rec.ctx), new Promise((_, no) => setTimeout(() => no(new Error('no answer in 8 s')), 8000).unref())]);
        // `title` and `detail`: the longer words Settings shows when something has to be done about it.
        return isObj(h) ? { ok: !!h.ok, text: String(h.text || ''), hint: h.hint ? String(h.hint) : null, ...(h.title ? { title: String(h.title) } : {}), ...(h.detail ? { detail: String(h.detail) } : {}) } : null;
      } catch (e) { return { ok: false, text: e.message, hint: null }; }
    },

    // A fix the native app sent for this plugin (lib/routes/position.js): one of its views asked for the position
    // on that device, and the app goes on reading it behind the screen. The backend's position(fix, ctx) takes
    // it. → whether the next one is still wanted: false when the backend says so by returning false, and when
    // the plugin is off, takes no position, or has no view that may ask for one.
    async position(id, fix) {
      const rec = loaded.get(id);
      if (!rec || rec.error || !rec.mod || typeof rec.mod.position !== 'function') return false;
      if (!Object.values(rec.entry.manifest.views).some((v) => (v.permissions || []).includes('geolocation'))) return false;
      // What went wrong is logged without the fix: a position is never written anywhere.
      try { return (await rec.mod.position({ ...fix }, rec.ctx)) !== false; }
      catch (e) { log.error(`plugin ${id}: position:`, e.message); return true; }
    },

    // /api/plugins/<id>/<rest> → the backend's route.
    async handle(id, method, rest, call) {
      const rec = running(id);
      if (rec.error) throw fail(503, `the ${id} plugin did not load: ${rec.error}`);
      const hit = matchRoute(rec.routes, method, rest);
      if (!hit) throw fail(404, `the ${id} plugin has no route ${method} /${rest}`);
      return hit.handler({ ...call, params: hit.params, query: Object.fromEntries(call.url.searchParams) });
    },

    // /plugins/<id>/<rel> → a file under the plugin's views/ folder, wherever links lead.
    viewFile(id, rel) {
      const rec = running(id);
      let root, file;
      try { root = fs.realpathSync(path.join(rec.entry.dir, 'views')); } catch { throw fail(404, `the ${id} plugin has no views`); }
      const within = (f) => f === root || f.startsWith(root + path.sep);
      const asked = path.resolve(root, rel);
      if (!within(asked)) throw fail(403, "outside the plugin's views");
      try { file = fs.realpathSync(asked); } catch { throw fail(404, `the ${id} plugin has no file ${rel}`); }
      if (!within(file)) throw fail(403, "outside the plugin's views");
      if (!isFile(file)) throw fail(404, `the ${id} plugin has no file ${rel}`);
      return file;
    },

    // A target → the pane to store. A view that works on a file (`file: true`) is bound to it: the pane carries
    // its path, so it is watched, read and saved like any file pane's. A file that is not there is made empty.
    paneFor(target, { cwd } = {}) {
      const t = parseTarget(target);
      if (!t) throw fail(400, `not a plugin view: ${target} (plugin:<id>/<view>?key=value)`);
      const rec = running(t.id);
      const view = rec.entry.manifest.views[t.view];
      if (!view) throw fail(404, `the ${t.id} plugin has no view "${t.view}"; it has: ${Object.keys(rec.entry.manifest.views).join(', ') || 'none'}`);
      let file = null;
      if (view.file) {
        if (!t.params.file) throw fail(400, `the ${t.view} view shows a file: plugin:${t.id}/${t.view}?file=<path>`);
        if (!path.isAbsolute(t.params.file) && !cwd) throw fail(400, `not an absolute path: ${t.params.file}`);
        file = path.resolve(cwd || '/', t.params.file);
        try { fs.writeFileSync(file, '', { flag: 'wx' }); }
        catch (e) { if (e.code !== 'EEXIST') throw fail(400, e.code === 'ENOENT' ? `no such folder: ${path.dirname(file)}` : `cannot create ${file}: ${e.code || e.message}`); }
        if (!isFile(file)) throw fail(400, `not a file: ${file}`);
        t.params.file = file;
      }
      return { kind: 'plugin', title: view.file ? `${path.basename(file)}` : view.title, path: file, url: formatTarget(t.id, t.view, t.params) };
    },

    // `aimeros <command> <verb> …` → { id, open?: {view, params, title}, out: [lines] }. The backend's
    // cli(verb, {args, cwd, who}, ctx) decides; without one (or when it returns nothing) a verb with a view opens
    // it, its words becoming the params its `args` name.
    async cli({ command, verb, args = [], cwd, who = {} }) {
      const rec = [...loaded.values()].find((r) => r.entry.manifest.cli && r.entry.manifest.cli.command === command);
      if (!rec) {
        const there = found.find((e) => usable(e) && e.manifest.cli && e.manifest.cli.command === command);
        throw there ? fail(409, off(there.id)) : fail(404, `unknown command ${command}`, { unknown: true });
      }
      const { id } = rec.entry, { cli } = rec.entry.manifest;
      const def = cli.verbs[verb];
      const lines = Object.values(cli.verbs).map((v) => `  ${v.usage}${v.description ? `   ${v.description}` : ''}`).join('\n');
      if (!def) throw fail(400, `${command}${verb ? ` ${verb}: no such verb` : ' needs a verb'}\n${lines}`);
      if (rec.error) throw fail(503, `the ${id} plugin did not load: ${rec.error}`);
      let r = null;
      if (rec.mod && typeof rec.mod.cli === 'function') r = await rec.mod.cli(verb, { args, cwd, who }, rec.ctx);
      if (r == null) {
        if (!def.view) throw fail(500, `the ${id} plugin did not answer ${command} ${verb}`);
        if (args.length > def.args.length) throw fail(400, `too many words\n  ${def.usage}`);
        r = { open: { view: def.view, params: Object.fromEntries(def.args.map((k, i) => [k, args[i]]).filter(([, v]) => v != null)) } };
      }
      const out = r.out == null ? [] : Array.isArray(r.out) ? r.out.map(String) : String(r.out).split('\n');
      const open = isObj(r.open) && r.open.view ? { view: String(r.open.view), params: isObj(r.open.params) ? r.open.params : {}, title: r.open.title ? String(r.open.title) : null } : null;
      return { id, open, out };
    },

    // The plugin's own words on how to set it up (manifest `help`), as Markdown. Read before it is turned on
    // too: it is what says how.
    help(id) {
      const e = need(id);
      if (!e.manifest || !e.manifest.help) throw fail(404, `the ${id} plugin has no setup notes`);
      const text = fs.readFileSync(path.join(e.dir, e.manifest.help), 'utf8');
      if (text.length > 200000) throw fail(413, 'the setup notes are too long');
      return text;
    },

    skill(id) {
      const rec = running(id);
      if (!rec.entry.manifest.skill) throw fail(404, `the ${id} plugin has no skill`);
      return skillOf(fs.readFileSync(path.join(rec.entry.dir, rec.entry.manifest.skill), 'utf8')).text;
    },
    // The notes of every enabled plugin that has some, for `aimeros skill install`: each becomes a skill of the
    // agent's own (aimeros-<id>), found by its description when the user asks for what the plugin does.
    skills() {
      const out = [];
      for (const rec of loaded.values()) {
        const m = rec.entry.manifest;
        if (!m.skill) continue;
        let raw = '';
        try { raw = fs.readFileSync(path.join(rec.entry.dir, m.skill), 'utf8'); } catch { continue; }
        const { description, text } = skillOf(raw);
        out.push({ id: rec.entry.id, name: m.name, description: description || m.description || `The ${m.name} plugin of AimerOS.`, text });
      }
      return out;
    },

    close() { for (const id of [...loaded.keys()]) unload(id); },
  });
  scan();
  return self;
}

module.exports = { create, validate, discover, coerce, skillOf, formatTarget, parseTarget, isTarget, matchRoute, makeRouter, run, userDir, linkPattern, matchLink, RESERVED };
