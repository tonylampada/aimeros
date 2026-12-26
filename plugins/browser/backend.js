// The Browser plugin: one real Chrome on this machine, headless, that agents drive through its debugging port
// (CDP on 127.0.0.1) and the user watches, and takes over, in a pane.
//   lib/chrome.js    finds Chrome, starts it, keeps it up
//   lib/profiles.js  which profile it runs with
//   lib/cdp.js       the protocol
// Here: the pane's side. A pane that is watching is a "viewer": a stream the backend sends pictures down
// (Page.startScreencast, one protocol session per viewer, so two panes of two sizes each get their own), and
// routes its mouse, keys and touches come in by (Input.dispatch*). Nothing a page shows and nothing typed is
// ever written to the log.
const crypto = require('crypto');
const { Chrome, find, version, knownVersion, NO_DEBUG_IN_PLACE } = require('./lib/chrome');
const profiles = require('./lib/profiles');

const YOU_MS = 4000; // how long the user's last touch keeps saying "You're driving"
const BEHIND = 600 * 1024; // a viewer this far behind gets no new picture until it caught up
const QUALITY = { low: 40, medium: 60, high: 80 };

let chrome = null, C = null;
const viewers = new Map(); // id -> viewer
const sessions = new Map(); // protocol session -> viewer
let lastUser = 0, lastUserTab = null, whoTimer = null, tabsTimer = null, titleTimer = null, titlePoll = null;
// A page's title, asked for a moment after something happened in it, and now and then while a pane is watching.
const titles = (ms = 150) => { clearTimeout(titleTimer); titleTimer = setTimeout(() => { if (chrome) chrome.refresh(); }, ms); titleTimer.unref(); };

const num = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const settings = () => {
  const s = C.settings(), m = /^(\d+)x(\d+)$/.exec(String(s.size || ''));
  return {
    port: num(process.env.AIMEROS_BROWSER_PORT || s.port, 0, 70000, 9333), bin: String(s.chrome || '').trim(), profile: s.profile, flags: s.flags,
    size: m ? [+m[1], +m[2]] : [1280, 800], fps: num(s.fps, 1, 60, 15), quality: QUALITY[s.quality] || 60, autostart: s.autostart !== false,
  };
};

// What a person types into an address field → where to go. Words that are no address are searched for.
function address(text) {
  let s = String(text || '').trim();
  if (!s) return null;
  if (s === 'about:blank') return s;
  const search = () => `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
  if (/\s/.test(s)) return search();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (/^(localhost|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:|\/|$)/i.test(s) ? 'http://' : 'https://') + s;
  let u;
  try { u = new URL(s); } catch { return search(); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
  if (!u.hostname.includes('.') && !u.hostname.includes(':') && u.hostname !== 'localhost') return `https://duckduckgo.com/?q=${encodeURIComponent(String(text).trim())}`;
  return u.href;
}

// ---------- what a viewer is told ----------
const stateMsg = () => ({
  t: 'state', chrome: chrome.state, error: chrome.error, endpoint: chrome.endpoint,
  version: chrome.info ? chrome.info.version : null, profile: chrome.info ? chrome.info.profile : null, external: !!(chrome.info && chrome.info.external),
});
const who = () => (Date.now() - lastUser < YOU_MS ? 'you' : 'agent');
const tabList = () => [...chrome.tabs.values()].map((t) => ({ id: t.id, title: t.title, url: t.url }));
const tabsMsg = (v) => ({ t: 'tabs', tabs: tabList(), shown: v.tab, follow: v.follow, active: chrome.active });
const tell = (v, msg) => { if (!v.stream.closed) v.stream.send(msg); };
const all = (fn) => { for (const v of viewers.values()) fn(v); };
const send = (method, params, session) => (chrome.cdp ? chrome.cdp.send(method, params, session) : Promise.reject(C.fail(503, 'the browser is not running')));
const quiet = (p) => p.catch(() => {});

// The tab a viewer starts on: the one it asked for, else where something last happened, else any.
const firstTab = (v, asked) => (asked && chrome.tabs.has(asked) ? asked : chrome.active && chrome.tabs.has(chrome.active) ? chrome.active : [...chrome.tabs.keys()][0] || null);

// A viewer on a tab: a protocol session of its own, and the pictures of that tab at the viewer's size.
async function show(v, tab) {
  const gen = ++v.gen;
  const old = v.session;
  v.session = null; v.tab = tab || null; v.loading = false; v.dialog = null;
  if (old) { sessions.delete(old); quiet(send('Target.detachFromTarget', { sessionId: old })); }
  tell(v, tabsMsg(v));
  if (!tab || !chrome.cdp || v.stream.closed) return;
  let sessionId;
  try { ({ sessionId } = await send('Target.attachToTarget', { targetId: tab, flatten: true })); } catch { return; }
  if (gen !== v.gen || v.stream.closed) return void quiet(send('Target.detachFromTarget', { sessionId }));
  v.session = sessionId;
  sessions.set(sessionId, v);
  quiet(send('Page.enable', {}, sessionId));
  await cast(v);
  nav(v);
}
async function cast(v) {
  if (!v.session) return;
  const s = settings(), session = v.session;
  if (v.casting) await quiet(send('Page.stopScreencast', {}, session));
  v.casting = true;
  const px = (n) => Math.round(num(n, 80, 2600, 800) * num(v.dpr, 1, 2, 1));
  await quiet(send('Page.startScreencast', { format: 'jpeg', quality: s.quality, maxWidth: px(v.w), maxHeight: px(v.h), everyNthFrame: 1 }, session));
}
async function nav(v) {
  if (!v.session) return;
  try {
    const h = await send('Page.getNavigationHistory', {}, v.session);
    tell(v, { t: 'nav', back: h.currentIndex > 0, fwd: h.currentIndex < h.entries.length - 1, loading: !!v.loading });
  } catch {}
}
function drop(v) {
  viewers.delete(v.id);
  v.gen++;
  if (v.session) { sessions.delete(v.session); quiet(send('Target.detachFromTarget', { sessionId: v.session })); v.session = null; }
}

// One picture. Chrome sends the next only once this one is acknowledged: acknowledging no sooner than the
// frame time after the one before is what holds the rate. A viewer that is behind is skipped, not queued for.
function frame(v, p) {
  const now = Date.now(), every = 1000 / settings().fps, due = Math.max(0, v.ackAt + every - now), session = v.session;
  v.ackAt = now + due;
  setTimeout(() => { if (v.session === session) quiet(send('Page.screencastFrameAck', { sessionId: p.sessionId }, session)); }, due);
  if (v.stream.pending > BEHIND) return;
  const m = p.metadata || {};
  v.frames++;
  tell(v, { t: 'f', d: p.data, w: m.deviceWidth, h: m.deviceHeight, top: m.offsetTop || 0, ts: m.timestamp });
}

function heard(method, params, session) {
  if (method === 'Target.detachedFromTarget') {
    const v = sessions.get(params.sessionId);
    if (v) { sessions.delete(params.sessionId); if (v.session === params.sessionId) { v.session = null; v.casting = false; } }
    return;
  }
  const v = session && sessions.get(session);
  if (!v) return;
  if (method === 'Page.screencastFrame') return frame(v, params);
  if (method === 'Page.frameStartedLoading' || method === 'Page.frameStoppedLoading') { v.loading = method === 'Page.frameStartedLoading'; titles(); return void nav(v); }
  if (method === 'Page.loadEventFired' || method === 'Page.domContentEventFired' || method === 'Page.navigatedWithinDocument' || method === 'Page.frameNavigated') return titles();
  // A page that asks something (alert, confirm, prompt) stops until it is answered, and a headless browser
  // draws no box for it: the pane does. Its words go to the pane and nowhere else.
  if (method === 'Page.javascriptDialogOpening') { v.dialog = true; return tell(v, { t: 'dialog', kind: String(params.type || 'alert'), text: String(params.message || '').slice(0, 600) }); }
  if (method === 'Page.javascriptDialogClosed') { v.dialog = null; return tell(v, { t: 'dialog', kind: null }); }
  if (method === 'Inspector.targetCrashed') return tell(v, { t: 'crashed' });
}

function userDrove(v) {
  const was = who();
  lastUser = Date.now(); lastUserTab = v.tab;
  if (was !== 'you') all((x) => tell(x, { t: 'who', who: 'you' }));
  clearTimeout(whoTimer);
  whoTimer = setTimeout(() => all((x) => tell(x, { t: 'who', who: who() })), YOU_MS + 50);
  whoTimer.unref();
}

// ---------- the user's hands: the pane's events, as the page gets them ----------
const BUTTON = ['left', 'middle', 'right', 'back', 'forward'];
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
async function input(v, ev) {
  const s = v.session;
  if (!s || !ev || typeof ev !== 'object') return;
  const x = num(ev.x, -10, 20000), y = num(ev.y, -10, 20000);
  let modifiers = num(ev.mod, 0, 15) | 0;
  // A Mac's Command is this browser's Control when it runs on anything else: Cmd+A selects all there too.
  if (v.mac && process.platform !== 'darwin' && (modifiers & 4)) modifiers = (modifiers & ~4) | 2;
  switch (ev.k) {
    case 'm': {
      const type = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased' }[ev.t];
      if (!type) return;
      return send('Input.dispatchMouseEvent', { type, x, y, modifiers, button: type === 'mouseMoved' && !ev.n ? 'none' : BUTTON[num(ev.b, 0, 4) | 0], buttons: num(ev.n, 0, 31) | 0, clickCount: type === 'mouseMoved' ? 0 : num(ev.c, 1, 3, 1) | 0 }, s);
    }
    case 'w': return send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, modifiers, deltaX: num(ev.dx, -5000, 5000), deltaY: num(ev.dy, -5000, 5000) }, s);
    // A finger's tap is a click where it landed.
    case 'tap':
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }, s);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, s);
      return send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, s);
    case 'key': {
      const text = ev.t === 'down' ? str(ev.text, 8) : '';
      const vk = num(ev.vk, 0, 255) | 0;
      return send('Input.dispatchKeyEvent', {
        type: ev.t === 'up' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', modifiers, key: str(ev.key, 32), code: str(ev.code, 32),
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, autoRepeat: !!ev.rep, location: num(ev.loc, 0, 3) | 0, ...(text ? { text, unmodifiedText: text } : {}),
      }, s);
    }
    // Typed or pasted text, whole: what a phone's keyboard gives, and a paste.
    case 'text': { const text = str(ev.text, 20000); return text ? send('Input.insertText', { text }, s) : undefined; }
    default:
  }
}

// ---------- ◎: what is under a point of the page ----------
// Runs in the page, on the node under the point: says what the element is. A password's value is never read.
const DESCRIBE = `function () {
  let el = this.nodeType === 1 ? this : this.parentElement;
  if (!el) return null;
  const squash = (s, n) => { s = String(s == null ? '' : s).replace(/\\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const at = (n, k) => squash(n.getAttribute(k) || '', 120);
  function sel(e) {
    const parts = [];
    for (let n = e; n && n.nodeType === 1 && parts.length < 6; n = n.parentElement) {
      if (n.id && /^[A-Za-z][\\w-]*$/.test(n.id) && n.ownerDocument.querySelectorAll('#' + n.id).length === 1) { parts.unshift('#' + n.id); break; }
      const tid = n.getAttribute('data-testid');
      if (tid && /^[\\w .:-]+$/.test(tid)) { parts.unshift('[data-testid="' + tid + '"]'); break; }
      let p = n.tagName.toLowerCase();
      const sibs = n.parentElement ? Array.prototype.filter.call(n.parentElement.children, (c) => c.tagName === n.tagName) : [];
      if (sibs.length > 1) p += ':nth-of-type(' + (sibs.indexOf(n) + 1) + ')';
      parts.unshift(p);
      if (n === n.ownerDocument.body) break;
    }
    return parts.join(' > ');
  }
  const r = el.getBoundingClientRect(), type = at(el, 'type').toLowerCase();
  const value = typeof el.value === 'string' && type !== 'password' && !/^(BUTTON|LI|OPTION)$/.test(el.tagName) ? el.value : '';
  return {
    tag: el.tagName.toLowerCase(), id: squash(el.id, 60), type, role: at(el, 'role'), name: at(el, 'aria-label') || at(el, 'alt') || at(el, 'title') || at(el, 'placeholder') || at(el, 'name'),
    href: typeof el.href === 'string' ? squash(el.href, 600) : '', text: squash(el.innerText || el.textContent || value, 400), selector: squash(sel(el), 300),
    rect: [r.left, r.top, r.width, r.height], framed: el.ownerDocument !== document || window.top !== window,
  };
}`;
async function pick(v, x, y) {
  const s = v.session, tab = chrome.tabs.get(v.tab) || {};
  const page = { title: tab.title || '', url: /^https?:/.test(tab.url || '') ? tab.url : '' };
  if (!s) return { page, el: null };
  let node;
  try { node = await send('DOM.getNodeForLocation', { x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: false, ignorePointerEventsNone: false }, s); } catch { return { page, el: null }; }
  let d = null, box = null, ax = null;
  try {
    const { object } = await send('DOM.resolveNode', { backendNodeId: node.backendNodeId }, s);
    const r = await send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: DESCRIBE, returnByValue: true }, s);
    d = r.result && r.result.value;
    quiet(send('Runtime.releaseObject', { objectId: object.objectId }, s));
  } catch {}
  if (!d) return { page, el: null };
  // Where it is on the screen, in the page's own measure: the protocol's answer counts the frames it is inside.
  try {
    const q = (await send('DOM.getBoxModel', { backendNodeId: node.backendNodeId }, s)).model.border;
    const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  } catch { box = d.framed ? null : d.rect; }
  // What a screen reader would call it: the role and the name.
  try {
    const { nodes } = await send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false }, s);
    const n = (nodes || []).find((a) => !a.ignored && a.role && a.role.value && !/^(none|generic|presentation|InlineTextBox|StaticText)$/.test(a.role.value));
    if (n) ax = { role: String(n.role.value), name: n.name && n.name.value ? String(n.name.value).replace(/\s+/g, ' ').trim().slice(0, 120) : '' };
  } catch {}
  return { page, el: { tag: d.tag, id: d.id, type: d.type, role: (ax && ax.role) || d.role, name: (ax && ax.name) || d.name, href: d.href, text: d.text, selector: d.selector, box } };
}

// ---------- routes ----------
exports.routes = (router, ctx) => {
  C = ctx;
  chrome = new Chrome({ dataDir: ctx.dataDir, config: settings, log: ctx.log });
  chrome.on('cdp', heard);
  chrome.on('state', () => {
    const m = stateMsg();
    all((v) => tell(v, m));
    if (chrome.state === 'up') all((v) => { if (!v.session) show(v, firstTab(v, v.tab)); });
    else all((v) => { if (v.session) { sessions.delete(v.session); v.session = null; v.casting = false; } });
  });
  // The list changed: a title, an address, a tab made or closed. Told once a moment.
  chrome.on('tabs', () => {
    clearTimeout(tabsTimer);
    tabsTimer = setTimeout(() => all((v) => {
      if (chrome.state === 'up' && (!v.tab || !chrome.tabs.has(v.tab))) return void show(v, firstTab(v));
      tell(v, tabsMsg(v));
      nav(v);
    }), 40);
  });
  // Something happened in a tab and the user's hands are elsewhere, or nowhere: a pane that follows goes there.
  chrome.on('activity', (tab) => {
    const info = chrome.tabs.get(tab) || {}, busy = Date.now() - lastUser < 2500;
    all((v) => {
      if (!v.follow || v.tab === tab) return;
      if (busy && info.opener !== lastUserTab && lastUserTab !== tab) return; // not out from under the user's hands
      show(v, tab);
    });
  });

  // The pane's side is the browser's alone: a command and a script send no Origin, so no agent watches the
  // screen or types through these. (An agent has the debugging port for that, which is the point.)
  const pane = (req) => { if (!req || !req.headers || !req.headers.origin) throw ctx.fail(403, 'only the pane does this: an agent drives the browser through its debugging port (aimeros browser endpoint)'); };
  const viewer = (body) => { const v = viewers.get(String(body.viewer || '')); if (!v) throw ctx.fail(410, 'this pane is no longer watching: reload it'); return v; };
  const up = async () => { try { await chrome.ensure(); } catch (e) { throw ctx.fail(503, e.message); } };

  router.post('/watch', ({ body, req, res }) => {
    pane(req);
    const s = ctx.stream(res);
    const v = { id: crypto.randomBytes(8).toString('hex'), stream: s, w: num(body.w, 80, 4000, 800), h: num(body.h, 80, 4000, 600), dpr: num(body.dpr, 1, 3, 1), follow: body.follow !== false, mac: body.mac === true, tab: null, session: null, gen: 0, ackAt: 0, frames: 0, casting: false, loading: false };
    viewers.set(v.id, v);
    s.onClose(() => { drop(v); if (!viewers.size) { clearInterval(titlePoll); titlePoll = null; } });
    if (!titlePoll) { titlePoll = setInterval(() => chrome && chrome.refresh(), 1500); titlePoll.unref(); }
    s.send({ t: 'hello', viewer: v.id, who: who(), fps: settings().fps });
    s.send(stateMsg());
    const asked = !v.follow && typeof body.tab === 'string' ? body.tab : null;
    if (chrome.state === 'up') show(v, firstTab(v, asked));
    else { v.tab = asked; chrome.ensure().catch(() => {}); } // the state says how it went
  });

  router.post('/input', async ({ body, req }) => {
    pane(req);
    const v = viewer(body), events = Array.isArray(body.events) ? body.events.slice(0, 200) : [];
    // The pointer passing over the picture is not driving; a press, a drag, the wheel, a key and a tap are.
    if (events.some((e) => e && !(e.k === 'm' && e.t === 'move' && !e.n))) userDrove(v);
    for (const ev of events) { try { await input(v, ev); } catch (e) { if (e.gone) throw ctx.fail(503, 'the browser is not running'); } }
    return { ok: true };
  });

  router.post('/size', async ({ body, req }) => {
    pane(req);
    const v = viewer(body);
    Object.assign(v, { w: num(body.w, 80, 4000, v.w), h: num(body.h, 80, 4000, v.h), dpr: num(body.dpr, 1, 3, v.dpr) });
    await cast(v);
    return { ok: true };
  });

  router.post('/tab', async ({ body, req }) => {
    pane(req);
    const v = viewer(body), id = String(body.id || '');
    if (!chrome.tabs.has(id)) throw ctx.fail(404, 'that tab is closed');
    v.follow = false; // the user chose: the pane stays here until Follow is turned on again
    await show(v, id);
    return { ok: true };
  });
  router.post('/follow', async ({ body, req }) => {
    pane(req);
    const v = viewer(body);
    v.follow = body.on !== false;
    if (v.follow && chrome.active && chrome.active !== v.tab) await show(v, chrome.active); else tell(v, tabsMsg(v));
    return { follow: v.follow };
  });

  router.post('/nav', async ({ body, req }) => {
    pane(req);
    const v = viewer(body), s = v.session;
    if (!s) throw ctx.fail(409, 'no tab is showing');
    userDrove(v);
    if (body.action === 'goto') {
      const href = address(body.url);
      if (!href) throw ctx.fail(400, 'not an address: http or https');
      const r = await send('Page.navigate', { url: href }, s);
      if (r.errorText && !/ERR_ABORTED/.test(r.errorText)) throw ctx.fail(502, `could not open it: ${r.errorText}`);
      return { url: href };
    }
    if (body.action === 'reload') { await send('Page.reload', {}, s); return { ok: true }; }
    if (body.action === 'stop') { await send('Page.stopLoading', {}, s); return { ok: true }; }
    if (body.action === 'back' || body.action === 'forward') {
      const h = await send('Page.getNavigationHistory', {}, s), to = h.entries[h.currentIndex + (body.action === 'back' ? -1 : 1)];
      if (to) await send('Page.navigateToHistoryEntry', { entryId: to.id }, s);
      return { ok: !!to };
    }
    throw ctx.fail(400, 'action: goto, back, forward, reload or stop');
  });

  router.post('/tabs/new', async ({ body, req }) => {
    pane(req);
    const v = viewer(body);
    await up();
    const href = body.url ? address(body.url) : 'about:blank';
    if (!href) throw ctx.fail(400, 'not an address: http or https');
    userDrove(v);
    const { targetId } = await send('Target.createTarget', { url: href });
    await show(v, targetId);
    return { id: targetId };
  });
  router.post('/tabs/close', async ({ body, req }) => {
    pane(req);
    const v = viewer(body), id = String(body.id || v.tab || '');
    if (!chrome.tabs.has(id)) return { ok: true };
    // A browser with no tab has nothing to show and nothing for an agent to hold: the last one is replaced.
    if (chrome.tabs.size === 1) await send('Target.createTarget', { url: 'about:blank' });
    await send('Target.closeTarget', { targetId: id });
    return { ok: true };
  });

  router.post('/pick', async ({ body, req }) => { pane(req); return pick(viewer(body), num(body.x, 0, 20000), num(body.y, 0, 20000)); });
  router.post('/dialog', async ({ body, req }) => {
    pane(req);
    const v = viewer(body);
    if (v.session) { userDrove(v); await quiet(send('Page.handleJavaScriptDialog', { accept: body.accept !== false }, v.session)); }
    return { ok: true };
  });
  // "Try again" in the pane, after Chrome did not start.
  router.post('/start', async ({ req }) => { pane(req); await up(); return stateMsg(); });

  // How it stands: for the status line, a test and anyone curious. Titles and addresses of the tabs, no content.
  router.get('/state', async () => { await chrome.refresh(); return state(); });
  const state = () => ({ ...stateMsg(), tabs: chrome.state === 'up' ? tabList() : [], active: chrome.active, viewers: [...viewers.values()].map((v) => ({ tab: v.tab, follow: v.follow, casting: !!v.session, frames: v.frames })) });

  version((find({ override: settings().bin }) || {}).bin || 'chrome').catch(() => {});
  for (const b of ['chrome', 'chromium', 'brave', 'edge']) { const f = find({ brand: b }); if (f && f.brand === b) version(f.bin).catch(() => {}); }
  if (settings().autostart) chrome.ensure().catch((e) => ctx.log.warn(`Chrome did not start: ${e.message}`));
};

// ---------- aimeros browser … ----------
exports.cli = async (verb, { args }, ctx) => {
  const up = async () => { try { await chrome.ensure(); } catch (e) { throw ctx.fail(503, `the browser did not start: ${e.message}`); } };
  if (verb === 'endpoint') {
    if (args.length) throw ctx.fail(400, 'aimeros browser endpoint');
    await up();
    return { out: chrome.endpoint };
  }
  if (verb === 'status') {
    await chrome.refresh();
    const h = await exports.status(ctx);
    return { out: [h.title || h.text, ...(h.detail ? [h.detail] : []), ...(chrome.state === 'up' ? tabList().map((t) => `  ${t.id === chrome.active ? '*' : ' '} ${t.title || '(untitled)'}  ${t.url}`) : [])] };
  }
  if (verb === 'open') {
    if (args.length > 1) throw ctx.fail(400, 'aimeros browser open [url]');
    const href = args[0] ? address(args[0]) : null;
    if (args[0] && !href) throw ctx.fail(400, `not an address: ${args[0]}`);
    await up();
    if (href) {
      // In the tab where something last happened: the one a pane that follows is showing.
      const tab = (chrome.active && chrome.tabs.has(chrome.active) ? chrome.active : [...chrome.tabs.keys()][0]) || (await send('Target.createTarget', { url: 'about:blank' })).targetId;
      const { sessionId } = await send('Target.attachToTarget', { targetId: tab, flatten: true });
      try { const r = await send('Page.navigate', { url: href }, sessionId); if (r.errorText && !/ERR_ABORTED/.test(r.errorText)) throw ctx.fail(502, `could not open ${href}: ${r.errorText}`); }
      finally { quiet(send('Target.detachFromTarget', { sessionId })); }
    }
    return { open: { view: 'live', params: {}, title: 'Agent browser' }, out: href ? [`${href} is open in the shared browser (${chrome.endpoint})`] : [`the shared browser is at ${chrome.endpoint}`] };
  }
};

// ---------- Settings → Plugins ----------
exports.status = async () => {
  if (!chrome) return { ok: false, text: 'Not loaded' };
  const s = settings(), i = chrome.info;
  if (chrome.state === 'up' && i) {
    const n = chrome.tabs.size;
    return {
      ok: true, text: `${i.version} on 127.0.0.1:${i.port} · ${n} tab${n === 1 ? '' : 's'}${i.external ? ' · a browser that was already running' : ` · profile: ${i.profile}`}`,
      detail: i.external
        ? `A browser was already listening on port ${i.port}: the plugin uses it and will not stop it. Agents connect to ${chrome.endpoint}.`
        : `Agents connect to ${chrome.endpoint} (aimeros browser endpoint). What you log in to in this browser stays logged in: the profile is kept in ${i.dir}.`,
    };
  }
  if (chrome.state === 'starting') return { ok: true, text: 'Starting Chrome…' };
  if (chrome.state === 'copying') return { ok: true, text: 'Copying the profile… (a large one takes a minute)' };
  if (chrome.state === 'stopped') return { ok: true, text: `Not started. It starts when the pane opens or an agent asks for the endpoint (port ${s.port}).` };
  const none = /no Chrome or Chromium found/.test(chrome.error || '');
  return {
    ok: false, title: none ? 'No Chrome or Chromium on this machine' : 'Chrome is not running', text: chrome.error || 'Chrome is not running', detail: chrome.error || '',
    ...(none ? { hint: 'npx playwright install chromium' } : {}),
  };
};

// The choices of the "Profile" setting: the plugin's own, and the ones found on this machine.
exports.options = (key, ctx) => {
  if (key !== 'profile') return null;
  const inPlace = (brand) => { const f = find({ brand }); const v = f && f.brand === brand ? knownVersion(f.bin) : null; return !!v && v.major > 0 && v.major < NO_DEBUG_IN_PLACE; };
  return profiles.options(ctx.dataDir, { inPlace });
};

// A setting changed. Another profile, port, program or window size is another browser: it starts again.
// The picture's rate and quality are taken by the panes that are watching.
exports.configured = () => {
  if (!chrome) return;
  const s = settings();
  if (chrome.sig && chrome.signature() !== chrome.sig) { if (chrome.state !== 'stopped' || s.autostart) chrome.restart().catch(() => {}); }
  else if (chrome.state === 'failed' || chrome.state === 'down') chrome.restart().catch(() => {});
  else if (chrome.state === 'stopped' && s.autostart) chrome.ensure().catch(() => {});
  else all((v) => { tell(v, { t: 'hello', viewer: v.id, who: who(), fps: s.fps }); cast(v); });
};

exports.dispose = () => {
  clearTimeout(whoTimer); clearTimeout(tabsTimer); clearTimeout(titleTimer); clearInterval(titlePoll); titlePoll = null;
  for (const v of [...viewers.values()]) { v.stream.close(); }
  viewers.clear(); sessions.clear();
  if (chrome) { chrome.removeAllListeners(); chrome.kill(); chrome = null; }
};

exports.address = address;
