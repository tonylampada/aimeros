// aimeros: a web window onto herdr-core terminals.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');
const { Hc } = require('./lib/hc');
const models = require('./lib/models');
const { resolve, agentKind, windowTitle, Transcript, chatMeta, claudeSettings, agySettings, agyCurrent } = require('./lib/transcript');
const { opening } = require('./lib/chat-open');
const { mime, byteRange } = require('./lib/pane-files');

const PORT = +process.env.AIMEROS_PORT || 7330;
const HOST = process.env.AIMEROS_HOST || '127.0.0.1';
// `hc put` lands files in <core state>/files/<terminal>/; images in the chat are served only from here.
const HC_STATE = process.env.AIMEROS_HC_STATE || path.join(os.homedir(), '.local/state/herdr-core');
const HC_FILES = path.join(HC_STATE, 'default/files');
const UPLOAD_MAX = 20 * 1024 * 1024;
const PUT_MAX = 8 * 1024 * 1024; // terminal.put's own limit
const STATE = process.env.AIMEROS_STATE || path.join(os.homedir(), '.local/state/aimeros');
fs.mkdirSync(STATE, { recursive: true });

// ---- terminals, kept fresh from hc events ----
let terminals = [];
const hc = new Hc();
const events = new Hc({ onNotify: () => refreshSoon() });
events.onRestart = () => setTimeout(subscribe, 1500);
function subscribe() { events.call('events.subscribe', {}).catch(() => {}); }
subscribe();
let refreshTimer;
function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 250); }
function view(t) {
  return {
    address: t.address, name: t.name, where: (t.labels && t.labels.where) || null,
    cwd: (t.foreground && t.foreground.cwd) || t.cwd, agent: agentKind(t),
    fg: t.foreground && (path.basename((t.foreground.argv || [])[0] || '') || t.foreground.name), title: windowTitle(t) || null,
    state: t.state, status: (t.status && t.status.state) || null, status_ms: t.status_ms || null,
    cols: t.cols, rows: t.rows, says: unread(t.address),
  };
}
// Tests only (AIMEROS_TEST): a scratch core's shells have no agent status, so POST /api/test/status sets one.
const fakeStatus = process.env.AIMEROS_TEST ? new Map() : null;
async function refresh() {
  try {
    terminals = (await hc.call('terminal.list', {})).terminals;
    if (fakeStatus) for (const t of terminals) if (fakeStatus.has(t.address)) t.status = { state: fakeStatus.get(t.address) };
    unseen.observe(terminals);
    broadcast({ type: 'terminals', terminals: terminals.map(view) });
    stateSoon();
    if (typeof reap === 'function') reap().catch((e) => console.error('reap', e.message));
  } catch (e) { console.error('refresh', e.message); }
}
refresh();
setInterval(refresh, 15000);

// ---- "aimeros say" messages ----
const SAY_FILE = path.join(STATE, 'say.jsonl');
let says = [];
try { says = fs.readFileSync(SAY_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch {}
function saveSays() { fs.writeFileSync(SAY_FILE, says.map((s) => JSON.stringify(s)).join('\n') + '\n'); }
// The badge counts what the user has not seen: a say is seen once its conversation is open in a window.
function unread(addr) { return says.filter((s) => s.to === addr && !s.seen).length; }
function markSeen(addr) {
  let n = 0;
  for (const s of says) if (s.to === addr && !s.seen) { s.seen = true; n++; }
  if (n) { saveSays(); refreshSoon(); }
}

// ---- websockets: one for list/chat pushes, one per pty ----
const clients = new Set();
function broadcast(msg) { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); }

// ---- spaces: herdr's doc + the terminals + aimeros's own store, as one state ----
const store = require('./lib/store').open(STATE);
const herdr = require('./lib/herdr').create({ hc });
const { originAllowed } = require('./lib/routes');
const presence = require('./lib/presence').create();
// Unseen marks (lib/unseen.js): what ended while no visible page had it open, until one opens it.
const unseen = require('./lib/unseen').open(path.join(STATE, 'unseen.json'), {
  watched: (addr) => presence.list().some((p) => p.visible && p.conv === addr),
});
const model = require('./lib/model').create({ herdr, store, terminals: () => terminals, says: () => says, unseen: unseen.marks });
// Who may come in (lib/auth.js): the paired devices, this machine's own key, and the pairing codes.
const auth = require('./lib/auth').open(STATE);
const gate = require('./lib/gate');
const routes = require('./lib/routes').create({ hc, store, herdr, model, terminals: () => terminals, broadcast, refresh, presence, STATE, ROOT: __dirname, auth, PORT });
var reap = routes.ctx.tabs.reap;
// The blocked card (lib/routes/blocked.js) reads transcripts the way the chat does, and the tests' statuses.
routes.ctx.mapOf = (t) => (fakeStatus && fakeMap(t.address)) || resolve(t);
routes.ctx.fakeStatus = fakeStatus;
// Fork (lib/routes/fork.js) asks which transcript a conversation has, and the model it is on.
routes.ctx.chatOf = (addr) => chatFor(addr);
let stateTimer, stateRev = 0;
function stateSoon() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    const state = model.state();
    if (state.rev === stateRev) return;
    stateRev = state.rev;
    broadcast({ type: 'state', state });
  }, 80);
}
herdr.on('change', stateSoon);
store.on('change', stateSoon);
routes.ctx.runner.on('change', stateSoon);
routes.ctx.plugins.on('change', stateSoon);

const transcripts = new Map(); // path -> Transcript
const switching = new Set();
// This run of the server. A transcript's revs count from zero in every run, so a page that kept a chat says
// which run its rev is from (the `boot` of the chat message it got), and one from another run gets the whole chat.
const BOOT = crypto.randomBytes(6).toString('hex');
// Tests only (AIMEROS_TEST): a scratch shell has no transcript, so <state>/test-transcripts.json gives one,
// as {<address>: {path, kind}}.
function fakeMap(addr) {
  try { const m = JSON.parse(fs.readFileSync(path.join(STATE, 'test-transcripts.json'), 'utf8'))[addr]; return m && { ...m, how: 'test', exact: true }; } catch { return null; }
}
function chatFor(addr) {
  const t = terminals.find((x) => x.address === addr || x.name === addr);
  if (!t) return { error: 'no such terminal' };
  const map = (fakeStatus && fakeMap(t.address)) || resolve(t);
  let tr = null;
  // Usage by space keeps which space this transcript is in (lib/ledger.js).
  if (map.path && map.kind !== 'antigravity' && routes.ctx.spend) { try { routes.ctx.spend.note(t, map); } catch {} }
  if (map.path) {
    tr = transcripts.get(map.path);
    // The file may be gone since it was found (Antigravity's path is its own business): then there is no chat.
    try {
      if (!tr) { tr = new Transcript(map.path, map.kind); transcripts.set(map.path, tr); }
      tr.poll();
    } catch (e) { tr = null; }
  }
  const meta = tr ? chatMeta(tr.meta, map.kind, (t.foreground && t.foreground.argv) || [], map.kind === 'antigravity' ? agySettings() : claudeSettings()) : null;
  return { map, tr, meta };
}
// Push new transcript items to sockets watching a terminal's chat: every 700 ms, and at once to a socket that
// just started watching (so opening a conversation does not wait for the next tick). The first message to a
// socket is `chat`: the whole chat, or, when its watch named the copy the page holds (`held`), only what changed
// since, marked by `since` (lib/chat-open.js).
function pushChat(addr, targets) {
    const { map, tr, meta } = chatFor(addr);
    if (!map) return;
    const metaJson = JSON.stringify(meta);
    for (const c of targets) {
      if (c.watch !== addr) continue;
      if (c.mapPath !== (map.path || null)) {
        c.mapPath = map.path || null;
        const first = opening(tr, c.mapPath, BOOT, c.held);
        c.held = null;
        c.rev = first.rev;
        c.metaJson = metaJson;
        c.send(JSON.stringify({ type: 'chat', t: addr, boot: BOOT, map, meta, ...first, says: says.filter((s) => s.to === addr) }));
      } else if (tr && tr.rev > c.rev) {
        const items = tr.items.filter((i) => i.rev > c.rev);
        c.rev = tr.rev;
        c.send(JSON.stringify({ type: 'items', t: addr, items }));
      }
      if (c.metaJson !== metaJson) { c.metaJson = metaJson; c.send(JSON.stringify({ type: 'meta', t: addr, meta })); }
    }
}
setInterval(() => {
  for (const addr of new Set([...clients].map((c) => c.watch).filter(Boolean))) { pushChat(addr, clients); pushBlocked(addr); }
}, 700);

// The blocked card, pushed to the sockets watching a conversation: read again at most every 1.2 s while the
// terminal is blocked, and `card: null` once when it no longer is (docs/internals.md, "Blocked card").
// An agent that has reported no status yet is read the same way: it may be sitting on its own setup.
const blockedSeen = new Map(); // address -> {at, json, busy}
function pushBlocked(addr) {
  const t = terminals.find((x) => x.address === addr);
  const isBlocked = !!(t && t.state === 'live' && ((t.status && t.status.state === 'blocked') || routes.ctx.blocked.maySetup(t)));
  let b = blockedSeen.get(addr);
  if (!isBlocked) {
    if (b) { blockedSeen.delete(addr); sendBlocked(addr, 'null'); }
    return;
  }
  if (!b) blockedSeen.set(addr, (b = { at: 0, json: null, busy: false }));
  if (b.busy || Date.now() - b.at < 1200) return;
  b.busy = true;
  routes.ctx.blocked.card(addr).then((card) => {
    b.at = Date.now(); b.busy = false;
    if (blockedSeen.get(addr) !== b) return;
    b.json = JSON.stringify(card);
    sendBlocked(addr, b.json);
  }, (e) => { b.at = Date.now(); b.busy = false; console.error('blocked', e.message); });
}
function sendBlocked(addr, json) {
  for (const c of clients) {
    if (c.watch !== addr || c.readyState !== 1 || c.blockedJson === json) continue;
    c.blockedJson = json;
    c.send(`{"type":"blocked","t":${JSON.stringify(addr)},"card":${json}}`);
  }
}

// Types a message into a conversation, as the composer does. A terminal that cannot take one refuses with a `reason`.
async function sendText(t, text) {
  const term = await hc.call('terminal.get', { terminal: t });
  const st = term.status && term.status.state;
  if (term.state !== 'live') throw Object.assign(new Error('This terminal has finished.'), { reason: 'finished' });
  if (st === 'blocked') throw Object.assign(new Error('It is showing a dialog or menu. Answer it in terminal mode.'), { reason: 'blocked' });
  // Mid-turn sends are fine: the agent queues typed input until its turn ends.
  const r = await hc.call('terminal.send', { terminal: t, text });
  return { ...r, queued: st === 'working' };
}

// ---- calls (lib/call): the iPhone app's voice call with a conversation, over the /call socket ----
// A call follows its conversation the way a page does: it is one more client of the live feed, in memory,
// and takes from it only what a call listens to.
const CALL_HEARS = /^\{"type":"(terminals|chat|items|say|blocked)"/;
const calls = require('./lib/call').create({
  log: (...args) => console.log(...args),
  host: {
    follow(receive) {
      const c = { readyState: 1, send: (s) => { if (CALL_HEARS.test(s)) receive(JSON.parse(s)); } };
      clients.add(c);
      c.send(JSON.stringify({ type: 'terminals', terminals: terminals.map(view) }));
      return { watch: (t) => watchChat(c, { t }), close: () => clients.delete(c) };
    },
    send: sendText,
    transcribe: (...args) => routes.ctx.voice.transcribe(...args),
    speech: (...args) => routes.ctx.voice.speech(...args),
    // A call the browser speaks (lib/call/page.js): who speaks, the text as runs, and a word to the pages of
    // the call's device → how many there were.
    engine: (terminal) => routes.ctx.voice.engine(terminal),
    runs: (terminal, text) => routes.ctx.voice.runs(terminal, text),
    tell(device, msg) {
      const s = JSON.stringify(msg);
      let pages = 0;
      for (const c of wss.clients) if (c.device === device && c.live && c.readyState === 1) { c.send(s); pages++; }
      return pages;
    },
  },
});

// ---- http ----
// The whole icon set (favicon, apple-touch-icon, manifest icons, header mark) follows this: full-draw (the identity), 1 bullseye, 2 drawn bow, 3 archer A.
const LOGO = 'full-draw';
const STATIC = {
  '/': ['public/next/index.html', 'text/html'],
  '/pair': ['public/next/pair.html', 'text/html; charset=utf-8'],
  '/manifest.json': ['public/manifest.json', 'application/json'],
  '/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript'],
  '/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css'],
  '/addon-fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript'],
  '/marked.js': ['node_modules/marked/lib/marked.umd.js', 'text/javascript'],
  '/purify.js': ['node_modules/dompurify/dist/purify.min.js', 'text/javascript'],
  '/inter.woff2': ['node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'font/woff2'],
  '/inter-ext.woff2': ['node_modules/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2', 'font/woff2'],
  '/icon.svg': [`public/logo/${LOGO}/icon.svg`, 'image/svg+xml'],
  '/mark.svg': [`public/logo/${LOGO}/mark.svg`, 'image/svg+xml'],
  '/icon-32.png': [`public/logo/${LOGO}/icon-32.png`, 'image/png'],
  '/favicon.ico': [`public/logo/${LOGO}/icon-32.png`, 'image/png'],
  '/icon-180.png': [`public/logo/${LOGO}/icon-180.png`, 'image/png'],
  '/icon-192.png': [`public/logo/${LOGO}/icon-192.png`, 'image/png'],
  '/icon-512.png': [`public/logo/${LOGO}/icon-512.png`, 'image/png'],
};
for (const file of fs.readdirSync(path.join(__dirname, 'public/next'), { recursive: true })) {
  // .woff2: the diagram editor's fonts. The one page: its frame (features/viewers/drawing.js).
  const type = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(file)]
    || (file === path.join('features', 'viewers', 'draw-frame.html') ? 'text/html' : null);
  if (type) STATIC['/assets/' + file] = ['public/next/' + file, type];
}
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const bodyCapped = (req, max) => new Promise((ok, no) => {
  const b = []; let n = 0;
  req.on('data', (d) => { n += d.length; if (n > max) { no(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else b.push(d); });
  req.on('end', () => ok(Buffer.concat(b))); req.on('error', no);
});
const IMG_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.avif': 'image/avif' };
const body = (req) => new Promise((ok, no) => { const b = []; req.on('data', (d) => b.push(d)); req.on('end', () => ok(Buffer.concat(b))); req.on('error', no); });

// ---- the door (lib/gate.js): what a request that may not go on gets ----
const page = (res, code, file) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(fs.readFileSync(path.join(__dirname, 'public/next', file))); };
function refuse(res, pass) {
  if (pass.deny === 'insecure') return pass.document ? page(res, 403, 'insecure.html') : json(res, 403, { error: 'plain http from this address is refused: use the https address' });
  if (pass.deny === 'view') return json(res, 403, { error: 'this address opens nothing: the view it was made for is another, or its device is no longer paired' });
  // A page the browser asked for becomes the pairing page; anything else is told why.
  return pass.document ? page(res, 401, 'pair.html') : json(res, 401, { error: 'this device is not paired', pair: '/pair' });
}
// What a device has under way, so a device that is revoked loses it at once: its answers still being written
// (a stream, a download) and its sockets.
const held = new Map(); // device id -> Set of responses
function hold(id, res) {
  let set = held.get(id);
  if (!set) held.set(id, (set = new Set()));
  set.add(res);
  res.once('close', () => { set.delete(res); if (!set.size && held.get(id) === set) held.delete(id); });
}
auth.on('change', () => broadcast({ type: 'devices' })); // Settings → Devices reads the list again
auth.on('revoke', (id) => {
  for (const res of held.get(id) || []) res.destroy();
  for (const ws of wss.clients) if (ws.device === id) ws.close(4401, 'revoked');
  calls.revoked(id);
});

const server = http.createServer(async (req, res) => {
  let url = new URL(req.url, 'http://x');
  const pass = gate.enter(auth, req, url);
  if (pass.view) {
    // A plugin's view or a pane's page, opened by the signature in its address: from here on the request is
    // the one that follows the signature, and it can only be that plugin's or that pane's.
    req.view = pass.view;
    req.url = pass.path;
    url = new URL(req.url, 'http://x');
    res.setHeader('referrer-policy', 'no-referrer'); // the signature goes to no other site
  }
  // Every write, the routes below included (/api/send types into a terminal), refuses a foreign site.
  if (!originAllowed(req)) return json(res, 403, { error: 'foreign origin' });
  if (pass.deny) return refuse(res, pass);
  req.device = pass.device;
  if (pass.device) hold(pass.device.id, res);
  if (pass.view && req.headers.origin === 'null') {
    // The frame's origin is opaque, so what it fetches itself is cross-origin to it: it may read the answer.
    res.setHeader('access-control-allow-origin', 'null');
    res.setHeader('vary', 'Origin');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-allow-headers': 'content-type, accept', 'access-control-max-age': '600' }); return res.end(); }
  }
  // The address a paired browser uses is the one a pairing link is made with.
  if (pass.how === 'cookie' && gate.scheme(req) === 'https') auth.noteOrigin(gate.originOf(req));
  try {
    if (STATIC[url.pathname] && req.method === 'GET') {
      const [f, type] = STATIC[url.pathname];
      // A plugin's view is a sandboxed page (lib/routes/plugins.js): the fonts and modules it takes from here are
      // cross-origin to it, and these files are the app's own public ones.
      res.writeHead(200, {
        'content-type': type, 'cache-control': 'no-cache',
        ...(req.headers.origin === 'null' ? { 'access-control-allow-origin': 'null', vary: 'Origin' } : {}),
        // The app's page keeps the device's cookie from running out.
        ...(url.pathname === '/' && pass.how === 'cookie' ? { 'set-cookie': gate.cookie(req, gate.keyOf(req).key) } : {}),
      });
      return fs.createReadStream(path.join(__dirname, f)).pipe(res);
    }
    if (url.pathname === '/api/terminals') return json(res, 200, terminals.map(view));
    if (url.pathname === '/api/chat') {
      const { map, tr, meta, error } = chatFor(url.searchParams.get('t'));
      if (error) return json(res, 404, { error });
      return json(res, 200, { map, meta, items: tr ? tr.items.slice(-400) : [], says: says.filter((s) => s.to === url.searchParams.get('t')) });
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      const { t, text } = JSON.parse(await body(req));
      try { return json(res, 200, await sendText(t, text)); } catch (e) {
        if (e.reason) return json(res, 409, { reason: e.reason, message: e.message });
        throw e;
      }
    }
    if (url.pathname === '/api/models') {
      const t = terminals.find((x) => x.address === url.searchParams.get('t'));
      if (!t) return json(res, 404, { error: 'no such terminal' });
      const kind = agentKind(t);
      const c = chatFor(t.address);
      if (kind === 'antigravity') {
        // agy's own list (a network call of its own, cached); what it runs on is known before its first reply too.
        await models.loadAgy();
        const blank = { model: null, effort: null };
        return json(res, 200, { kind, models: models.list(kind), current: agyCurrent(c.tr ? c.tr.meta : blank, (t.foreground && t.foreground.argv) || [], agySettings()), meta: c.meta });
      }
      return json(res, 200, { kind, models: models.list(kind), current: c.tr ? { model: c.tr.meta.model, effort: c.tr.meta.effort } : null, meta: c.meta });
    }
    if (url.pathname === '/api/model' && req.method === 'POST') {
      const { t, model, effort } = JSON.parse(await body(req));
      const term = await hc.call('terminal.get', { terminal: t });
      const st = term.status && term.status.state;
      if (term.state !== 'live') return json(res, 409, { message: 'This terminal has finished.' });
      if (st === 'working' || st === 'blocked') return json(res, 409, { message: st === 'working' ? 'It is mid-turn. Switch when it is done.' : 'It is showing a dialog. Answer it first.' });
      if (switching.has(t)) return json(res, 409, { message: 'Already switching.' });
      switching.add(t);
      try {
        const kind = agentKind(term);
        const r = kind === 'codex' ? await models.switchCodex(hc, t, model, effort) : kind === 'claude-code' ? await models.switchClaude(hc, t, model, effort)
          : kind === 'antigravity' ? await models.switchAgy(hc, t, model, effort) : null;
        if (!r) return json(res, 400, { message: 'Not an agent terminal.' });
        if (kind === 'antigravity') {
          // agy writes nothing to its transcript for a switch: the chip follows what was typed, until the next reply.
          const c = chatFor(term.address);
          const was = (c.tr && c.tr.meta.switched) || {};
          if (c.tr) c.tr.meta.switched = { model: model || was.model || null, effort: effort || was.effort || null };
        }
        return json(res, 200, r);
      } catch (e) {
        return json(res, 502, { message: e.message });
      } finally { switching.delete(t); }
    }
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const t = url.searchParams.get('t');
      const term = terminals.find((x) => x.address === t);
      if (!term) return json(res, 404, { error: 'no such terminal' });
      const raw = path.basename(url.searchParams.get('name') || 'file').replace(/[^\w.\-]+/g, '_').slice(-80) || 'file';
      const name = `${Date.now().toString(36)}-${raw}`; // never overwrite an earlier attachment
      let data;
      try { data = await bodyCapped(req, UPLOAD_MAX); } catch (e) { return json(res, e.status || 400, { message: e.status === 413 ? 'Files are capped at 20 MB.' : e.message }); }
      let landed;
      if (data.length <= PUT_MAX) landed = (await hc.call('terminal.put', { terminal: t, name, data: data.toString('base64') })).path;
      else {
        // Past put's limit: write where put would have, since the core runs on this machine.
        const dir = path.join(HC_FILES, t);
        fs.mkdirSync(dir, { recursive: true });
        landed = path.join(dir, name);
        fs.writeFileSync(landed, data);
      }
      return json(res, 200, { path: landed, name: raw, bytes: data.length });
    }
    if (url.pathname === '/api/file') {
      // Read-only, and only files `hc put` landed.
      let real;
      try { real = fs.realpathSync(url.searchParams.get('p') || ''); } catch { return json(res, 404, { error: 'not found' }); }
      const rel = path.relative(fs.realpathSync(HC_STATE), real);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !/^[^/]+\/files\/[^/]+\/[^/]+$/.test(rel)) return json(res, 403, { error: 'not an attachment' });
      // A picture or a video shows in the page; anything else is a download. A video is asked for in byte ranges.
      // The name is the one the file came with, without what /api/upload put before it.
      const type = IMG_TYPES[path.extname(real).toLowerCase()] || (mime(real).startsWith('video/') ? mime(real) : null);
      const { size } = fs.statSync(real), range = byteRange(req.headers.range, size);
      const headers = {
        'content-type': type || 'application/octet-stream', 'cache-control': 'private, max-age=86400', 'accept-ranges': 'bytes',
        'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; media-src 'self'",
        'content-disposition': `${type ? 'inline' : 'attachment'}; filename="${path.basename(real).replace(/^[a-z0-9]+-/, '').replace(/[^\x20-\x7e]|"/g, '_')}"`,
      };
      if (range === null) { res.writeHead(416, { ...headers, 'content-range': `bytes */${size}`, 'content-length': 0 }); return res.end(); }
      if (range) headers['content-range'] = `bytes ${range.start}-${range.end}/${size}`;
      res.writeHead(range ? 206 : 200, { ...headers, 'content-length': range ? range.end - range.start + 1 : size });
      return fs.createReadStream(real, range).pipe(res);
    }
    if (url.pathname === '/api/say' && req.method === 'POST') {
      const { to, text } = JSON.parse(await body(req));
      if (!to || !text) return json(res, 400, { error: 'need to and text' });
      const s = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), to, text, ts: new Date().toISOString(), pinned: false };
      if ([...clients].some((c) => c.watch === to)) s.seen = true;
      says.push(s);
      saveSays();
      broadcast({ type: 'say', say: s });
      refreshSoon();
      return json(res, 200, s);
    }
    if (url.pathname === '/api/pin' && req.method === 'POST') {
      const { id, pinned } = JSON.parse(await body(req));
      const s = says.find((x) => x.id === id);
      if (!s) return json(res, 404, { error: 'no such message' });
      s.pinned = !!pinned;
      saveSays();
      broadcast({ type: 'say', say: s });
      return json(res, 200, s);
    }
    if (fakeStatus && url.pathname === '/api/test/status' && req.method === 'POST') {
      const { terminal, status } = JSON.parse(await body(req));
      fakeStatus.set(terminal, status || null);
      await refresh();
      return json(res, 200, { terminal, status: status || null });
    }
    if (await routes.handle(req, res, url)) return;
    json(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(req.url, e);
    json(res, 500, { error: e.message, kind: e.data && e.data.kind });
  }
});

// Big messages (a whole chat is often 0.5 MB of JSON) go compressed: much faster over a remote link.
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: { threshold: 16384 } });
const callWss = new WebSocketServer({ noServer: true, maxPayload: require('./lib/call').MAX_PAYLOAD });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://x');
  // A websocket is not held back by CORS: a foreign site could otherwise attach to /pty and type.
  if (!originAllowed({ method: 'UPGRADE', headers: req.headers })) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  // And it needs a device's key, as every request does (lib/gate.js). A view's signature opens no socket.
  const pass = gate.enter(auth, req, url);
  if (pass.deny || !pass.device || pass.view) { sock.end(`HTTP/1.1 ${pass.deny === 'insecure' ? '403 Forbidden' : '401 Unauthorized'}\r\n\r\n`); return; }
  // A call's messages are small and its audio does not compress: a socket server of its own.
  if (url.pathname === '/call') return callWss.handleUpgrade(req, sock, head, (ws) => calls.connection(ws, pass.device.id));
  wss.handleUpgrade(req, sock, head, (ws) => {
    ws.device = pass.device.id; // a device that is revoked loses its sockets (above)
    return url.pathname === '/pty' ? ptySocket(ws, url) : liveSocket(ws);
  });
});

// A client of the live feed starts watching a conversation: its chat comes at once.
function watchChat(c, msg) {
  c.watch = msg.t || null; c.mapPath = undefined; c.blockedJson = undefined;
  c.held = msg.boot ? { boot: msg.boot, path: msg.path || null, rev: msg.rev } : null;
  if (c.watch) { markSeen(c.watch); pushChat(c.watch, [c]); }
}

function liveSocket(ws) {
  ws.live = true; // not a terminal's socket: a call the browser speaks talks to these (host.tell)
  clients.add(ws);
  ws.send(JSON.stringify({ type: 'terminals', terminals: terminals.map(view) }));
  ws.send(JSON.stringify({ type: 'state', state: model.state() }));
  ws.send(JSON.stringify({ type: 'settings', settings: store.state.settings }));
  ws.on('message', (m) => {
    try {
      const msg = JSON.parse(m);
      if (msg.type === 'watch') watchChat(ws, msg);
      else if (msg.type === 'presence') {
        presence.update(ws, msg);
        // A visible page with the conversation open has seen it, whichever mode it shows.
        if (msg.visible && typeof msg.conv === 'string' && unseen.seen(msg.conv)) stateSoon();
      } else if (msg.type === 'call.voice') calls.page(ws.device, msg); // the browser speaks a call (lib/call/page.js)
    } catch {}
  });
  ws.on('close', () => { clients.delete(ws); presence.drop(ws); });
}

// Terminal mode: `hc attach` in a pty, bridged to xterm.js.
function ptySocket(ws, url) {
  const t = url.searchParams.get('t');
  const cols = +url.searchParams.get('cols') || 80;
  const rows = +url.searchParams.get('rows') || 24;
  const args = ['attach', '--history', '200', t];
  if (url.searchParams.get('observe')) args.splice(1, 0, '--observe');
  const p = pty.spawn('hc', args, { name: 'xterm-256color', cols, rows, cwd: os.homedir(), env: { ...process.env, TERM: 'xterm-256color' } });
  p.onData((d) => ws.readyState === 1 && ws.send(d));
  p.onExit(() => ws.readyState === 1 && ws.close());
  ws.on('message', (m) => {
    const msg = JSON.parse(m);
    if (msg.type === 'in') p.write(msg.data);
    else if (msg.type === 'resize' && msg.cols > 0 && msg.rows > 0) p.resize(msg.cols, msg.rows);
  });
  ws.on('close', () => { try { p.kill('SIGHUP'); } catch {} });
}

server.listen(PORT, HOST, () => {
  console.log(`AimerOS on http://${HOST}:${PORT}`);
  // A first start: no browser is paired, and the page it would get asks for a code. The way in is said here,
  // so nobody has to find the CLI before the first page. The link, as `aimeros open` gives it, goes only to a
  // terminal somebody is looking at: a service's log is told the command, and no code is ever written to it.
  if (auth.off || auth.devices().some((d) => d.kind === 'device')) return;
  const later = 'bin/aimeros open (this computer), bin/aimeros pair (a phone, another computer)';
  if (!process.stdout.isTTY) return console.log(`No browser is paired yet. From the AimerOS folder: ${later}`);
  const at = /^(127\.|localhost$|::1?$|0\.0\.0\.0$)/.test(HOST) ? 'localhost' : HOST.includes(':') ? `[${HOST}]` : HOST;
  const { code } = auth.newCode('the server, as it started', { quiet: true });
  console.log(`\nNo browser is paired yet. Open this one in the next 5 minutes:\n\n  http://${at}:${PORT}/pair#${code}\n\nLater: ${later}\n`);
});
