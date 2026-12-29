// AM: the one object every feature module gets (docs/internals.md, "Client").
// It owns the /live socket, the latest state, the selection (mirrored in the hash), the theme and the text size on :root,
// and the shared UI helpers and gestures.
import { THEMES, themeVars } from '/assets/themes.js';
import { keys } from '/assets/keys.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- icons ----------
const ICONS = {
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  dots: '<circle cx="5" cy="12" r="1.6" class="f"/><circle cx="12" cy="12" r="1.6" class="f"/><circle cx="19" cy="12" r="1.6" class="f"/>',
  term: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M8 10l2.5 2L8 14M12.5 15h3.5"/>',
  chat: '<path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4.5 19.5l1.4-3.9A7.5 7.5 0 1 1 20 11.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  chevdown: '<path d="M6 9l6 6 6-6"/>',
  chevup: '<path d="M6 15l6-6 6 6"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" class="f"/>',
  radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l5.6-6.4"/><circle cx="12" cy="12" r="1.6" class="f"/>',
  file: '<path d="M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.5 3.5V9H19"/>',
  code: '<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  branch: '<circle cx="6.5" cy="5.5" r="2"/><circle cx="6.5" cy="18.5" r="2"/><circle cx="17.5" cy="8" r="2"/><path d="M6.5 7.5v9M17.5 10c0 4-5 3.5-9.5 6.8"/>',
  screen: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/><path d="M10.5 8l4.5 2.2-2 .6-.8 2z"/>',
  bird: '<path d="M3 13c2.5-.3 4.5.4 6 2 1.2-3.8 4-6.5 8-7.2l1.5-1.8 1 2.3-1.8.8c-.3 4.8-3.6 8.4-8.7 8.4-2.6 0-4.6-1.3-6-3.5z"/><path d="M9 15c1.6-.4 3.2-1.4 4.2-3"/>',
  nav: '<path d="M12 3.5l7 16.5-7-3.5-7 3.5z"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  ext: '<path d="M14 5h5v5M19 5l-8 8M11 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-4"/>',
  reload: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
  devices: '<rect x="2.5" y="5" width="12.5" height="9.5" rx="1.5"/><path d="M2 18h9.5"/><rect x="15.5" y="9" width="6" height="10.5" rx="1.5"/>',
  shield: '<path d="M12 3.5l7 2.5v5.5c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6z"/><path d="M9 9l6 6M15 9l-6 6"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 5.5v-.5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
  tool: '<path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5"/>',
  edit: '<path d="M15 5l4 4L9 19H5v-4z"/>',
  shapes: '<rect x="3.5" y="3.5" width="10" height="10" rx="2.5"/><circle cx="15" cy="15" r="5.5"/>',
  agent: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M6 18l2.1-2.1M15.9 8.1L18 6"/>',
  codex: [0, 60, 120].map((r) => `<rect x="9.2" y="3" width="5.6" height="18" rx="2.8" transform="rotate(${r} 12 12)"/>`).join(''),
  agy: '<path d="M5 19.5C6.2 10 8.6 4.5 12 4.5s5.8 5.5 7 15"/><path d="M9.2 15.5c.8-2.6 1.7-4 2.8-4s2 1.4 2.8 4"/>',
  sub: '<path d="M6 4v9a3 3 0 0 0 3 3h9M14.5 12.5L18 16l-3.5 3.5"/>',
  tabs: '<rect x="3.5" y="7.5" width="13" height="12" rx="2.5"/><path d="M7.5 7.5v-1a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/>',
  sliders: '<path d="M4 7h9M19 7h1M4 12h3M13 12h7M4 17h9M19 17h1"/><circle cx="16" cy="7" r="2.4"/><circle cx="10" cy="12" r="2.4"/><circle cx="16" cy="17" r="2.4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  chart: '<path d="M4.5 19.5h15"/><path d="M7.5 16v-4M12 16V7M16.5 16v-6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  hide: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M14 4.5v15M17 10l-1.5 2 1.5 2"/>',
  max: '<path d="M14 4.5h5.5V10M19.5 4.5l-6 6M10 19.5H4.5V14M4.5 19.5l6-6"/>',
  restore: '<path d="M19.5 10H14V4.5M14 10l6-6M4.5 14H10v5.5M10 14l-6 6"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.6-1-2.6 0-1 .8-1.7 1.8-1.7h2.2a3.7 3.7 0 0 0 3.7-3.7c0-4.2-3.8-7.3-8.5-7.3z"/><circle cx="7.5" cy="11" r="1.2" class="f"/><circle cx="10" cy="7.3" r="1.2" class="f"/><circle cx="14.5" cy="7.3" r="1.2" class="f"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/>',
  volume: '<path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 9.5h.01M9.3 9.5h.01M12.6 9.5h.01M15.9 9.5h.01M18 9.5h.01M6 12.2h.01M9.3 12.2h.01M12.6 12.2h.01M15.9 12.2h.01M18 12.2h.01M8 15h8"/>',
  plug: '<path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0zM12 16.5v4"/>',
  puzzle: '<path d="M9.5 4.5a2 2 0 0 1 4 0V6h4v4h-1.5a2 2 0 0 0 0 4H17.5v4.5h-12V14H7a2 2 0 0 0 0-4H5.5V6h4z"/>',
};
const icon = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}">${ICONS[n] || ''}</svg>`;
// Full Draw (public/logo/full-draw/mark.svg). It keeps its own gold in every theme, through --brand.
const logo = () => '<svg class="logo" viewBox="0 0 16 16" style="stroke-width:0;stroke-linecap:butt;stroke-linejoin:miter;color:var(--brand);fill:var(--brand)"><path fill="none" stroke="currentColor" stroke-width=".72" d="M4 .6L1 8L4 15.4"/><path fill-rule="evenodd" d="M3 0Q16 8 3 16Q11 8 3 0"/><path fill-rule="evenodd" d="M0 7H11L10 4.5L16 8L10 11.5L11 9H0Z"/><path fill-rule="evenodd" transform="translate(13.5 2) scale(.45)" d="M0 -4Q.6 -.6 4 0Q.6 .6 0 4Q-.6 .6 -4 0Q-.6 -.6 0 -4"/></svg>';

// A leading emoji in a name is the space's glyph; without one it is the first letter.
const EMO = /^((?:\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2})(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*)\s*/u;
const glyph = (name) => { const m = String(name || '').match(EMO); return m ? m[1] : (String(name || '').trim()[0] || '·').toUpperCase(); };
const label = (name) => { const s = String(name || ''), m = s.match(EMO); return (m && s.slice(m[0].length).trim()) || s; };

const isPhone = () => matchMedia('(max-width: 899px)').matches;
function toast(text) {
  const d = document.createElement('div');
  d.className = 'toast'; d.textContent = text;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2200);
}

// ---------- overlays ----------
// sheet(el) shows el over a scrim, inside #overlays. closeOverlays() takes back what sheet() put up:
// an element with the class "dyn" is removed, any other is hidden again. Nodes a feature appended to
// #overlays on its own are left alone.
let sheets = [];
function closeOverlays() {
  $$('#overlays > .scrim').forEach((e) => e.remove());
  for (const el of sheets) { if (el.classList.contains('dyn')) el.remove(); else el.hidden = true; }
  sheets = [];
}
function sheet(el, { clear = false } = {}) {
  closeOverlays();
  const box = $('#overlays');
  const s = document.createElement('div');
  s.className = 'scrim' + (clear ? ' clear' : '');
  s.onclick = closeOverlays;
  box.appendChild(s);
  if (el.parentElement !== box) box.appendChild(el);
  el.hidden = false;
  sheets.push(el);
  return el;
}

// ---------- events ----------
const subs = {};
const on = (ev, fn) => { (subs[ev] = subs[ev] || []).push(fn); return fn; };
// One listener that throws must not stop the others, or the socket.
const emit = (ev, data) => { for (const fn of (subs[ev] || []).slice()) { try { fn(data); } catch (e) { console.error(`AM ${ev}`, e); } } };

// ---------- selection ----------
// #/s/<space>/<conv>/<mode>. "-" stands for no space (a terminal in "Other terminals") or no conversation.
const LAST = 'aimeros.last';
const lastConvs = () => { try { return JSON.parse(localStorage.getItem(LAST)) || {}; } catch { return {}; } };
const remember = (space, conv) => { if (!space || !conv) return; try { localStorage.setItem(LAST, JSON.stringify({ ...lastConvs(), [space]: conv })); } catch {} };
const modeFor = (c) => (c && !c.agent ? 'term' : 'chat'); // a shell has no chat to show

function parseHash() {
  const old = location.hash.match(/^#\/t\/([^/]+)(?:\/(chat|term))?$/);
  if (old) return { conv: decodeURIComponent(old[1]), mode: old[2] };
  const m = location.hash.match(/^#\/s\/([^/]+)(?:\/([^/]+))?(?:\/(chat|term))?/);
  if (!m) return null;
  const part = (s) => (s && s !== '-' ? decodeURIComponent(s) : null);
  return { space: part(m[1]), conv: part(m[2]), mode: m[3] || null };
}
const hashOf = (s) => `#/s/${s.space ? encodeURIComponent(s.space) : '-'}${s.conv ? `/${encodeURIComponent(s.conv)}/${s.mode}` : ''}`;
function writeHash(push) {
  const h = hashOf(AM.sel);
  if (location.hash === h) return;
  if (push) location.hash = h; else history.replaceState(null, '', h);
}

const spaceById = (id) => (AM.state ? AM.state.spaces.find((s) => s.id === id) : null) || null;
const homeOf = (address) => (AM.state ? AM.state.spaces.find((s) => s.convs.some((c) => c.address === address)) : null) || null;
const findConv = (address) => {
  if (!AM.state || !address) return null;
  for (const s of AM.state.spaces) { const c = s.convs.find((x) => x.address === address); if (c) return c; }
  return AM.state.loose.find((c) => c.address === address) || null;
};
// The conversation a space opens on: the one last seen there, else its first.
const convFor = (sp) => {
  if (!sp) return null;
  const last = lastConvs()[sp.id];
  return (sp.convs.find((c) => c.address === last) || sp.convs[0] || {}).address || null;
};

// Makes a wanted selection fit the state: a space that is gone falls back to the first one, a conversation
// that is gone to the space's last or first.
function settle(want) {
  const st = AM.state;
  let space = want.space, conv = want.conv, mode = want.mode;
  const c = findConv(conv);
  if (c) {
    const home = homeOf(conv);
    space = home ? home.id : null;
  } else {
    conv = null;
    if (!spaceById(space)) space = st.spaces[0] ? st.spaces[0].id : null;
    conv = convFor(spaceById(space));
    if (!space && !conv && st.loose[0]) conv = st.loose[0].address;
    mode = null;
  }
  return { space, conv, mode: conv ? (mode || modeFor(findConv(conv))) : 'chat' };
}
const same = (a, b) => a.space === b.space && a.conv === b.conv && a.mode === b.mode;

function setSel(next, { push = true, quiet = false } = {}) {
  if (same(next, AM.sel)) { writeHash(false); return false; }
  AM.sel = next;
  remember(next.space, next.conv);
  writeHash(push);
  applyTheme();
  if (!quiet) emit('select', AM.sel);
  return true;
}

function select(to = {}) {
  if (!AM.state) return;
  const want = { ...AM.sel };
  if (to.conv !== undefined) { want.conv = to.conv; want.mode = to.mode || (to.conv === AM.sel.conv ? AM.sel.mode : null); const home = homeOf(to.conv); want.space = home ? home.id : (findConv(to.conv) ? null : want.space); }
  if (to.space !== undefined && to.conv === undefined && to.space !== AM.sel.space) { want.space = to.space; want.conv = convFor(spaceById(to.space)); want.mode = to.mode || null; }
  if (to.mode) want.mode = to.mode;
  setSel(settle(want));
}

// ---------- theme ----------
const themeOf = (space) => { const k = (space && space.theme) || (AM.state && AM.state.theme); return THEMES[k] ? k : 'aimeros'; };
let themeKey = null;
function applyTheme(force) {
  const k = themeOf(AM.space());
  if (k === themeKey && !force) return;
  themeKey = k;
  const r = document.documentElement;
  for (const d of themeVars(k).split(';')) { const i = d.indexOf(':'); r.style.setProperty(d.slice(0, i), d.slice(i + 1)); }
  const m = $('meta[name="theme-color"]'); if (m) m.content = THEMES[k].bg;
  emit('theme', { key: k, ...THEMES[k] });
}

// ---------- text size ----------
// This device's own (localStorage), because a phone and a desk want different sizes; 1 is the default. It is
// --ts on :root, which every font size in the stylesheets is multiplied by (css/shell.css), and index.html sets
// it before the first paint. The `textScale` event is for what CSS does not reach: the terminal, plugin views.
const TS = 'aimeros.textScale', TS_RANGE = { min: 0.8, max: 1.6, step: 0.05 };
const fitScale = (v) => { const n = Math.round(parseFloat(v) / TS_RANGE.step) * TS_RANGE.step; return Number.isFinite(n) ? Math.min(TS_RANGE.max, Math.max(TS_RANGE.min, +n.toFixed(2))) : 1; };
const storedScale = () => { try { return fitScale(localStorage.getItem(TS)); } catch { return 1; } };
let textScale = storedScale();
document.documentElement.style.setProperty('--ts', textScale);
function setTextScale(v, { store = true } = {}) {
  const n = fitScale(v);
  if (n === textScale) return n;
  textScale = n;
  if (store) { try { if (n === 1) localStorage.removeItem(TS); else localStorage.setItem(TS, String(n)); } catch {} }
  document.documentElement.style.setProperty('--ts', n);
  emit('textScale', n);
  return n;
}
// Another tab of this browser changed it.
window.addEventListener('storage', (e) => { if (e.key === TS || e.key === null) setTextScale(storedScale(), { store: false }); });

// ---------- http ----------
async function reply(r) {
  const text = await r.text();
  let out;
  try { out = JSON.parse(text); } catch { out = text; }
  if (!r.ok) throw Object.assign(new Error((out && out.error) || (out && out.message) || `${r.status} ${r.statusText}`), { status: r.status, body: out });
  return out;
}
const api = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(reply).catch((e) => { toast(e.message || 'Request failed'); throw e; });
const get = (path) => fetch(path).then(reply);

// ---------- the live socket ----------
let ws = null, watch = null, first = null;
function send(msg) {
  if (msg && msg.type === 'watch') watch = msg; // the server forgets it when the socket drops; connect() says it again
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function onState(state) {
  AM.state = state;
  const fresh = !first.done;
  // The first state reads the hash. Later ones only repair a selection the state no longer holds.
  const changed = setSel(settle(fresh ? (parseHash() || { space: null, conv: null, mode: null }) : AM.sel), { push: false, quiet: true });
  applyTheme();
  emit('state', state);
  if (changed && !fresh) emit('select', AM.sel);
  if (fresh) { first.done = true; first.ok(); }
}
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live');
  ws.onopen = () => { if (watch) ws.send(JSON.stringify(watch)); emit('conn', true); };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'terminals') AM.terminals = msg.terminals;
    else if (msg.type === 'state') onState(msg.state);
    else if (msg.type === 'act') emit('act', msg.act);
    else if (msg.type === 'pane.changed') emit('pane.changed', msg);
    emit('live', msg);
  };
  ws.onclose = (e) => {
    // 4401: this device was revoked (Settings → Devices). The page loaded again is the pairing page.
    if (e.code === 4401) return location.reload();
    emit('conn', false);
    setTimeout(connect, 1500);
    // A socket that will not open says nothing of why: ask whether this device is still paired.
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json()).then((me) => { if (me && me.auth === 'on' && me.paired === false) location.reload(); }).catch(() => {});
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}

// ---------- signatures: the address of a sandboxed frame ----------
// A plugin's view and an html page in a pane are sandboxed frames: their origin is opaque, so what they load
// carries no cookie. The server opens them by a signature in the address instead, /v/<signature>/…, which it
// gives this device for one scope ("plugin:<id>" or "pane:<id>") and which holds while the device is paired
// (lib/gate.js). signed(scope) → the prefix to put before the path; signedNow() is the same when already known.
const signatures = new Map(); // scope -> prefix, or the promise of it
function signed(scope) {
  const had = signatures.get(scope);
  if (had) return Promise.resolve(had);
  const asked = get('/api/auth/view?scope=' + encodeURIComponent(scope)).then((r) => { const prefix = '/v/' + r.token; signatures.set(scope, prefix); return prefix; }, (e) => { signatures.delete(scope); throw e; });
  signatures.set(scope, asked);
  return asked;
}
const signedNow = (scope) => { const had = signatures.get(scope); return typeof had === 'string' ? had : null; };

// ---------- rename ----------
// A feature registers a kind; every [data-rename="<kind>:<id>"] element is then renameable: double-click,
// or on touch hold until it lifts and let go. Enter saves, Esc cancels. Names take any text, emoji included.
const renames = {}, reorders = {};
const renameKey = (el) => { const k = el.dataset.rename || '', i = k.indexOf(':'); return i < 0 ? [k, ''] : [k.slice(0, i), k.slice(i + 1)]; };
let busyN = 0; // renames being typed and drags under way
// Redraw from the state: what a feature skipped while a gesture was in its slot, or a value the server refused.
const redraw = () => { if (AM.state) emit('state', AM.state); };
// After a save, the state push brings the new value. If none comes (nothing changed), redraw what the gesture left.
function settleAfter(p, to) {
  const rev = AM.state && AM.state.rev;
  Promise.resolve(p).then(() => {
    toast('Saved ' + to);
    setTimeout(() => { if (AM.state && AM.state.rev === rev) redraw(); }, 1500);
  }, redraw);
}
function startRename(el) {
  if (!el || !el.isConnected || el.classList.contains('editing')) return;
  const [kind, id] = renameKey(el), tg = renames[kind];
  if (!tg) return;
  const shown = el.textContent, old = String(tg.get(id) == null ? '' : tg.get(id));
  el.textContent = old; el.classList.remove('empty'); el.classList.add('editing');
  el.contentEditable = 'plaintext-only'; if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.spellcheck = false; el.focus(); busyN++;
  const r = document.createRange(); r.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  let done = false;
  const finish = (save) => {
    if (done) return; done = true; busyN--;
    const v = el.textContent.replace(/\s+/g, ' ').trim();
    el.classList.remove('editing'); el.removeAttribute('contenteditable'); el.onkeydown = el.onblur = el.onclick = el.ondblclick = null; el.blur();
    if (!save || v === old) { el.textContent = shown; return redraw(); }
    // The new value stays on screen while the request is out.
    el.textContent = v;
    let p;
    try { p = tg.set(id, v); } catch (e) { p = Promise.reject(e); }
    settleAfter(p, tg.to);
  };
  el.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); };
  el.onblur = () => finish(true);
  el.onclick = el.ondblclick = (e) => e.stopPropagation();
}
// The name under the pointer, or the one name of the row under it. Only kinds somebody registered count.
const renameEl = (t) => {
  let el = t.closest('[data-rename]');
  if (!el) { const row = t.closest('[data-rn]'); el = row && $('[data-rename]', row); }
  return el && renames[renameKey(el)[0]] ? el : null;
};

// ---------- press: reorder and rename ----------
// Mouse: drag an item to reorder it, double-click a name to rename it.
// Touch: hold an item until it lifts, then drag to reorder it or let go to rename it (or, for a kind that
// registered `held`, to get what that puts up).
let press = null, swallow = 0;
function endPress(commit) {
  const p = press; press = null; if (!p) return;
  clearTimeout(p.timer); document.body.classList.remove('reordering');
  (p.item || p.ren) && (p.item || p.ren).classList.remove('lift', 'drag');
  if (!p.drag) return;
  busyN--; swallow = Date.now();
  const ids = $$(':scope > [data-rid]', p.cont).map((c) => c.dataset.rid), tg = reorders[p.cont.dataset.reorder];
  if (!commit || !tg || ids.join('\n') === p.ids.join('\n')) return redraw();
  let r;
  try { r = tg.commit(ids); } catch (e) { r = Promise.reject(e); }
  settleAfter(r, tg.to);
}
function pressWiring() {
  document.addEventListener('pointerdown', (e) => {
    if (press) endPress(false);
    if (e.button || !e.target.closest || e.target.closest('.editing, [data-close], input, textarea')) return;
    let item = e.target.closest('[data-rid]');
    if (item && (!reorders[item.parentElement.dataset.reorder] || e.target.closest('[data-nodrag]'))) item = null;
    const ren = renameEl(e.target); if (!item && !ren) return;
    const touch = e.pointerType !== 'mouse';
    press = { item, cont: item && item.parentElement, ren, x: e.clientX, y: e.clientY, touch, lifted: !touch };
    if (touch) press.timer = setTimeout(() => { if (!press) return; press.lifted = true; (item || ren).classList.add('lift'); navigator.vibrate && navigator.vibrate(8); }, 380);
  });
  document.addEventListener('pointermove', (e) => {
    const p = press; if (!p) return;
    const far = Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6;
    if (!p.lifted) { if (far) endPress(false); return; }
    if (!p.drag && far && p.item) {
      p.drag = true; busyN++; p.item.classList.add('drag'); document.body.classList.add('reordering');
      const kids = $$(':scope > [data-rid]', p.cont); p.ids = kids.map((c) => c.dataset.rid);
      const k = kids.map((c) => c.getBoundingClientRect()); p.horiz = k.length > 1 && Math.abs(k[1].left - k[0].left) > Math.abs(k[1].top - k[0].top);
    }
    if (!p.drag) return;
    // the slot is the number of siblings whose middle the pointer has passed
    const sibs = $$(':scope > [data-rid]', p.cont).filter((c) => c !== p.item), at = p.horiz ? e.clientX : e.clientY;
    const ref = sibs[sibs.filter((c) => { const r = c.getBoundingClientRect(); return (p.horiz ? r.left + r.width / 2 : r.top + r.height / 2) < at; }).length] || null;
    if (ref ? p.item.nextElementSibling !== ref : p.cont.lastElementChild !== p.item) p.cont.insertBefore(p.item, ref);
  });
  document.addEventListener('pointerup', () => {
    const p = press; if (!p) return;
    if (!p.drag && p.touch && p.lifted && p.ren) {
      swallow = Date.now(); endPress(false);
      // A kind may answer a hold itself (a tab puts up its menu, with Rename in it): `held` returns true then.
      const [kind, id] = renameKey(p.ren), tg = renames[kind];
      if (tg && tg.held && tg.held(id, p.ren)) return;
      return startRename(p.ren);
    }
    endPress(true);
  });
  document.addEventListener('pointercancel', () => endPress(false));
  // once an item has lifted, the page under the finger must not scroll
  document.addEventListener('touchmove', (e) => { if (press && press.touch && press.lifted) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (e) => { if (press && press.touch && press.lifted) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('[data-rid]')) e.preventDefault(); });
  // The click that ends a drag or a hold is not a click on the item. And a double-click is read here,
  // from two clicks, because the first click may redraw the row and then no dblclick fires.
  // The name is the one the first click hit: that click may have opened a space and moved every row under it.
  let last = { t: 0, x: 0, y: 0, key: null };
  document.addEventListener('click', (e) => {
    if (Date.now() - swallow < 150) { e.stopPropagation(); e.preventDefault(); return; }
    if (!e.target.closest || e.target.closest('[data-close], .editing, input, textarea')) return;
    const now = Date.now(), dbl = now - last.t < 400 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8;
    const hit = renameEl(e.target);
    const el = dbl && (last.key ? $$('[data-rename]').find((x) => x.dataset.rename === last.key) : hit);
    last = { t: dbl ? 0 : now, x: e.clientX, y: e.clientY, key: hit ? hit.dataset.rename : null };
    if (el) { e.stopPropagation(); e.preventDefault(); startRename(el); }
  }, true);
}

// ---------- AM ----------
export const AM = {
  state: null,
  terminals: [],
  sel: { space: null, conv: null, mode: 'chat' },
  select,
  space: () => spaceById(AM.sel.space),
  conv: () => findConv(AM.sel.conv),
  on, emit, api, get, send, signed, signedNow,
  // Keyboard shortcuts (keys.js): a feature gives an action its handler with AM.keys.handle(id, …).
  keys,
  // On the phone, which of the two the one column shows. main.js draws the header switch from the event.
  phone(mode) { const m = mode === 'panes' ? 'panes' : 'chat'; document.body.dataset.m = m; emit('phone', m); },
  ui: {
    esc, icon, logo, toast, isPhone, glyph, label, sheet, closeOverlays,
    themes: THEMES, themeVars, themeOf,
    // The effective theme, as the `theme` event carries it. For a listener that mounted after the first one.
    theme: () => { const key = themeOf(AM.space()); return { key, ...THEMES[key] }; },
    // Text size on this device: 1 is the default, textScales its range. Setting it emits `textScale`.
    textScale: () => textScale, setTextScale, textScales: TS_RANGE,
    rename: { register(kind, target) { renames[kind] = target; }, start: startRename },
    reorder: { register(list, target) { reorders[list] = target; } },
    // True while a name is being typed or an item dragged inside el. A feature that redraws its slot from the
    // state skips the redraw then; the engine emits `state` again when the gesture ends.
    busy: (el) => busyN > 0 && !!(el && el.querySelector('.editing, .drag')),
  },
};

// Opens the socket and resolves on the first state. main.js mounts the features after it.
export function start() {
  if (first) return first.promise;
  first = { done: false };
  first.promise = new Promise((ok) => { first.ok = ok; });
  // The pairing page sent the browser on with `paired` in the address (pair.js): it has done its work.
  const here = new URL(location.href);
  if (here.searchParams.has('paired')) { here.searchParams.delete('paired'); history.replaceState(history.state, '', here.pathname + here.search + here.hash); }
  pressWiring();
  window.addEventListener('hashchange', () => { const h = parseHash(); if (h && AM.state) setSel(settle({ ...h, mode: h.mode || (h.conv === AM.sel.conv ? AM.sel.mode : null) }), { push: false }); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOverlays();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); }
  });
  connect();
  return first.promise;
}
