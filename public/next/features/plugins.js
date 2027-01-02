// Plugins in the page (docs/plugins.md, lib/plugins.js). Four things:
//  - a plugin's view in a pane: a sandboxed iframe on /plugins/<id>/<entry>, which features/panes.js asks for
//    through AM.plugins (shape, fill, addr, launchers, fileChanged);
//  - the bridge: the view's postMessage requests (aimeros-plugin.js), answered here for the plugin that pane
//    belongs to and for no other. The frame has an opaque origin, so this is all it can ask of the app;
//  - links: a web address a plugin takes (contributes.links) opens as its view in a pane, wherever it is clicked;
//  - Settings → Plugins (mountPluginSettings): a list of every plugin found, each with its switch, and a page for
//    one plugin: its status, its settings form, its commands, its views and its folder.
// The enabled plugins ride on the state (AM.state.plugins), so a switch thrown anywhere redraws every page.
import { row, group, note } from './settings-kit.js';
import { matchLink } from '../links.js';
import { shell, onShell } from '../shell.js';

const TARGET = /^plugin:([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)(?:\?(.*))?$/;
export const parseTarget = (s) => { const m = TARGET.exec(String(s || '')); return m ? { id: m[1], view: m[2], query: m[3] || '', params: Object.fromEntries(new URLSearchParams(m[3] || '')) } : null; };
// The same string the server makes (lib/plugins.js formatTarget): sorted keys, readable slashes.
const enc = (s) => encodeURIComponent(s).replace(/%2F/gi, '/').replace(/%3A/gi, ':').replace(/%40/g, '@').replace(/%2C/gi, ',');
export const formatTarget = (id, view, params = {}) => {
  const q = Object.keys(params || {}).filter((k) => params[k] != null && params[k] !== '').sort().map((k) => `${enc(k)}=${enc(String(params[k]))}`).join('&');
  return `plugin:${id}/${view}${q ? '?' + q : ''}`;
};
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads';
const STORE_MAX = 256 * 1024;
const STREAMS_MAX = 4; // routes one frame may keep open at a time (A.stream)
// What a view asked of the device in its manifest (views.<name>.permissions) → the frame's `allow`. A view that
// asked for nothing gets no `allow` at all. Full screen needs no asking: every frame may take it, for its videos. "motion" is the tilt of the device: the three sensors an
// orientation event is made of. `*` because the frame's origin is opaque (the sandbox), and an allowlist of
// origins never matches an opaque one.
// "geolocation" and "wake-lock" get the browser's own feature too, for a browser that gives it to a frame with
// an opaque origin; the way that always works is the bridge (A.position, A.wakeLock), where this page asks the
// device and hands the answer on (inside the native app, the app reads the position: `geoNative`).
// "speech" is the bridge alone (A.say): the app's own voice. So is "camera"
// (A.camera): the frame is never given the camera itself, so it is open only while this page says so. And
// "clipboard" (A.clipboard.read): this page reads it, inside a press the user made in the view.
const ALLOW = { motion: ['accelerometer', 'gyroscope', 'magnetometer'], geolocation: ['geolocation'], 'wake-lock': ['screen-wake-lock'], speech: [], camera: [], clipboard: [] };
export const allowFor = (view) => ((view && view.permissions) || []).flatMap((x) => ALLOW[x] || []).map((f) => `${f} *`).join('; ');
const PERMISSION_WORDS = { motion: "Reads the device's tilt", geolocation: "Reads the device's location", 'wake-lock': 'Keeps the screen on', speech: "Speaks with AimerOS's voice", camera: "Sees through the device's camera", clipboard: 'Reads the clipboard when you press its paste button' };
const SAY_MAX = 400; // characters a view may have read aloud at a time (A.say)
const CAM_CHARS = 700 * 1024; // a picture as a data: address, at most: it must fit what a view may post to its route

// JSON in, JSON out, and no toast: the view decides what a refusal means.
async function send(method, path, body) {
  const r = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = text;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) throw Object.assign(new Error((data && data.error) || (data && data.message) || `${r.status}`), { status: r.status, body: data });
  return data;
}

export function mount(AM) {
  const { esc, icon, toast, isPhone } = AM.ui;
  const enabled = () => (AM.state && AM.state.plugins) || [];
  const find = (id) => enabled().find((p) => p.id === id) || null;
  const findPane = (id) => { for (const s of AM.state.spaces) { const p = s.panes.find((x) => x.id === id); if (p) return { pane: p, space: s }; } return null; };
  // A pane → its plugin and view, when that plugin is on and still has the view.
  const viewOf = (pane) => { const t = parseTarget(pane && pane.url), pl = t && find(t.id), v = pl && !pl.error ? pl.views[t.view] : null; return v ? { t, pl, v } : null; };
  const frames = () => [...document.querySelectorAll('#view iframe.plframe')];
  const post = (frame, msg) => { try { frame.contentWindow.postMessage({ aimerosPlugin: 1, ...msg }, '*'); } catch {} };
  const links = new Map(); // pane id -> the address its view gave for "open in browser"

  // ---------- links: an address one of the plugins takes opens as that plugin's view ----------
  const linkFor = (url) => { const hit = /^https?:\/\//i.test(String(url || '')) ? matchLink(enabled(), url) : null; return hit ? { ...hit, target: formatTarget(hit.id, hit.view, hit.params), url: String(url) } : null; };
  const patterns = () => enabled().flatMap((p) => (p.error ? [] : (p.links || []).map((l) => l.re)));
  const arriving = new Map(); // pane target -> { url, at }: the address a pane was opened for, until its view hears it
  const said = new WeakSet(); // the frames whose view has said hello
  const paneOfFrame = (f) => { const n = f.closest('.pane'), found = n && findPane(n.dataset.pane); return found ? found.pane : null; };
  // The view learns which address brought the user: a pull request's pane is one pane, whichever comment was linked.
  function deliver() {
    for (const [target, w] of arriving) {
      if (Date.now() - w.at > 15000) { arriving.delete(target); continue; }
      const f = frames().find((x) => said.has(x) && (paneOfFrame(x) || {}).url === target);
      if (f) { arriving.delete(target); post(f, { event: 'link', data: { url: w.url } }); }
    }
  }
  // → true when a plugin took the address and its pane is open (or opening); false when it is nobody's.
  async function openLink(url, space) {
    const hit = linkFor(url), sp = space || (AM.space() && AM.space().id);
    if (!hit || !sp) return false;
    arriving.set(hit.target, { url: hit.url, at: Date.now() });
    try { await send('POST', '/api/pane/open', { space: sp, target: hit.target }); } catch (e) { arriving.delete(hit.target); toast(e.message || 'Could not open it'); return true; }
    if (isPhone()) AM.phone('panes');
    setTimeout(deliver, 0);
    return true;
  }
  // A click on a link anywhere in the app's own page: the chat, a markdown pane, a notice. Cmd or Ctrl (and
  // Shift, Alt, the middle button) leave it to the browser, so the address opens where it lives; so do the
  // controls whose whole point is to go there (data-popout, data-outside).
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.closest('[data-popout], [data-outside]')) return;
    const hit = linkFor(a.href);
    if (!hit) return;
    e.preventDefault(); e.stopPropagation();
    const at = a.closest('[data-link-space]');
    openLink(a.href, at ? at.dataset.linkSpace : undefined);
  }, true);
  // An html pane is a sandbox the app cannot see into: its page carries pick-in.js, which asks for the patterns,
  // keeps a click on a matching link from leaving, and says which address it was.
  const pages = () => [...document.querySelectorAll('#view .pane iframe:not(.plframe)')];
  const asked = new WeakMap(); // frame -> when it last named an address
  const tellPage = (w) => { try { w.postMessage({ aimeros: 'links', links: patterns() }, '*'); } catch {} };
  addEventListener('message', (e) => {
    const m = e.data;
    if (!m || (m.aimeros !== 'links?' && m.aimeros !== 'link')) return;
    const f = pages().find((x) => x.contentWindow === e.source);
    if (!f) return;
    if (m.aimeros === 'links?') return tellPage(e.source);
    // A page cannot be seen clicking, so it is held to a person's pace: one address a moment, and only one
    // that is some plugin's view.
    const now = Date.now(), found = findPane(f.closest('.pane').dataset.pane);
    if (now - (asked.get(f) || 0) < 400) return;
    asked.set(f, now);
    if (typeof m.url === 'string' && m.url.length < 4000 && found) openLink(m.url, found.space.id);
  });

  function themeFor() {
    const t = AM.ui.theme(), vars = {};
    for (const d of AM.ui.themeVars(t.key).split(';')) { const i = d.indexOf(':'); if (d.startsWith('--')) vars[d.slice(0, i)] = d.slice(i + 1); }
    // `ansi`: the theme's sixteen terminal colours, for a view that paints code.
    return { key: t.key, name: t.name, light: !!t.light, vars, ansi: Array.isArray(t.ansi) ? t.ansi : [] };
  }
  const shown = (frame) => { const n = frame.closest('.pane'); return !document.hidden && !!n && n.classList.contains('on') && frame.getClientRects().length > 0; };
  // The conversation the user has on screen, when it is one of the pane's space: what a view names to its
  // backend when the user asks it to tell "the agent beside me" (ctx.tell({ terminal })).
  const convFor = (space) => { const c = AM.conv(); return c && space && (space.convs || []).some((x) => x.address === c.address) ? { terminal: c.address, title: c.title || '' } : null; };

  // ---------- what features/panes.js asks ----------
  AM.plugins = {
    list: enabled, find, parseTarget, formatTarget, linkFor, openLink,
    shape: (p) => (viewOf(p) ? 'plugin' : 'plugin off'),
    icon: (p) => { const hit = viewOf(p); return icon((hit && hit.v.icon) || 'plug'); },
    fill(n, p) {
      const hit = viewOf(p), t = parseTarget(p.url);
      if (!hit) {
        const pl = t && find(t.id);
        const why = pl && pl.error ? `The ${esc(pl.name)} plugin did not load: ${esc(pl.error)}` : pl ? `The ${esc(pl.name)} plugin no longer has this view.` : `The ${esc(t ? t.id : 'plugin')} plugin is off.`;
        n.innerHTML = `<div class="ploff">${icon('plug')}<h3>${esc(p.title)}</h3><p>${why}</p><button type="button" class="plbtn" data-plugin-settings>Settings → Plugins</button></div>`;
        return;
      }
      const path = `/plugins/${hit.t.id}/${hit.v.entry.split('/').map(encodeURIComponent).join('/')}${hit.t.query ? '?' + hit.t.query : ''}`;
      const allow = allowFor(hit.v);
      // The frame's address starts with this device's signature for the plugin (AM.signed, lib/gate.js): the
      // frame sends no cookie, and everything it loads beside its page inherits the signature. The first view
      // of a plugin waits a moment for it.
      const scope = 'plugin:' + hit.t.id, prefix = AM.signedNow(scope);
      n.innerHTML = `<iframe class="plframe" allowfullscreen sandbox="${SANDBOX}"${allow ? ` allow="${esc(allow)}"` : ''}${prefix ? ` src="${esc(prefix + path)}"` : ''} title="${esc(p.title)}" referrerpolicy="no-referrer"></iframe>`;
      const frame = n.firstChild;
      if (!prefix) AM.signed(scope).then((pre) => { if (frame.isConnected && !frame.getAttribute('src')) frame.src = pre + path; }, () => { if (frame.isConnected) n.innerHTML = `<div class="ploff">${icon('plug')}<h3>${esc(p.title)}</h3><p>AimerOS did not open this view for this device. Load the page again.</p></div>`; });
    },
    // The address line: the plugin, the target, reload, and the page the view says it stands for.
    addr(p) {
      const hit = viewOf(p), link = links.get(p.id);
      const text = String(p.url || '').replace(/^plugin:/, '');
      return `<div class="src" title="${esc(p.url)}">${icon('plug')}<span><bdi dir="ltr">${hit ? `<b>${esc(hit.pl.name)}</b> · ` : ''}${esc(text)}</bdi></span></div><button class="ib sm" data-target aria-label="Point at something to reference it in the chat" title="Point at something to reference it in the chat">${icon('target')}</button><button class="ib sm" data-reload="${esc(p.id)}" aria-label="Reload">${icon('reload')}</button>${link ? `<a class="ib sm" data-popout href="${esc(link)}" target="_blank" rel="noopener" aria-label="Open in browser">${icon('ext')}</a>` : ''}`;
    },
    // The web address the view said its pane stands for (A.setPane({ link })), if it said one.
    link: (p) => links.get(p.id) || null,
    // Views a plugin offers in the + of the panes.
    launchers() {
      const out = [];
      for (const pl of enabled()) if (!pl.error) for (const [name, v] of Object.entries(pl.views)) if (v.launcher && !v.file) out.push({ target: formatTarget(pl.id, name), title: v.title, blurb: v.description || pl.name, icon: v.icon || 'plug' });
      return out;
    },
    // The file behind a bound view changed on disk: the view reads it again, the frame stays.
    fileChanged(n) { const f = n && n.querySelector('iframe.plframe'); if (f) post(f, { event: 'file', data: {} }); },
    reload(id) { for (const f of frames()) { const hit = findPane(f.closest('.pane').dataset.pane); const t = hit && parseTarget(hit.pane.url); if (t && t.id === id) { for (const sid of [...(streams.get(f) || new Map()).keys()]) dropStream(f, sid); f.src = f.getAttribute('src'); } } },
  };

  // ---------- streams: a route of the plugin's that keeps talking (A.stream, ctx.stream) ----------
  // The frame cannot reach /api, so the app holds the request for it and hands each message on. One is ended
  // when the view says so, when its frame is gone, and when the server ends it.
  const streams = new Map(); // frame -> Map(sid -> AbortController)
  const dropStream = (frame, sid) => { const mine = streams.get(frame), c = mine && mine.get(sid); if (c) { mine.delete(sid); if (!mine.size) streams.delete(frame); c.abort(); } };
  const sweepStreams = () => { for (const [frame, mine] of streams) if (!frame.isConnected) for (const sid of [...mine.keys()]) dropStream(frame, sid); };
  async function openStream(frame, id, m) {
    const sid = m.sid;
    if (typeof sid !== 'number') throw new Error('a stream needs its id');
    const base = `/api/plugins/${id}/`;
    const u = new URL(base + String(m.path || '').replace(/^\/+/, ''), location.origin);
    if (u.origin !== location.origin || !u.pathname.startsWith(base)) throw new Error("a view reaches only its own plugin's routes");
    const mine = streams.get(frame) || new Map();
    if (mine.size >= STREAMS_MAX) throw new Error(`a view keeps ${STREAMS_MAX} streams open at most`);
    const ctl = new AbortController();
    streams.set(frame, mine); mine.set(sid, ctl);
    let r;
    try { r = await fetch(u.pathname + u.search, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(m.body == null ? {} : m.body), signal: ctl.signal }); }
    catch (e) { dropStream(frame, sid); throw e; }
    if (!r.ok || !r.body) {
      dropStream(frame, sid);
      let data = null;
      try { data = await r.json(); } catch {}
      throw Object.assign(new Error((data && data.error) || `${r.status}`), { status: r.status });
    }
    // Read in the background: the view already has its answer (the stream is open).
    (async () => {
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = '', error = null;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!frame.isConnected) { ctl.abort(); break; }
          buf += dec.decode(value, { stream: true });
          for (let at; (at = buf.indexOf('\n\n')) >= 0;) {
            const block = buf.slice(0, at);
            buf = buf.slice(at + 2);
            const lines = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(l[5] === ' ' ? 6 : 5));
            if (!lines.length) continue; // a comment: the server's heartbeat
            let data = lines.join('\n');
            try { data = JSON.parse(data); } catch {}
            post(frame, { stream: sid, data });
          }
        }
      } catch (e) { if (!ctl.signal.aborted) error = e.message || 'the stream broke'; }
      const live = streams.get(frame) && streams.get(frame).get(sid) === ctl;
      dropStream(frame, sid);
      if (live) post(frame, { stream: sid, end: true, error });
    })();
    return true;
  }
  addEventListener('pagehide', () => { for (const [frame, mine] of streams) for (const sid of [...mine.keys()]) dropStream(frame, sid); });

  // ---------- the device, for a view that asked (docs/plugins.md, "Device permissions") ----------
  // A frame with an opaque origin is not given the position or the screen lock by every browser, so this page
  // asks the device and hands the answer to the view: only to a view whose manifest names the permission, and
  // only while its pane is the one showing. Nothing is asked of the device while no such view is on screen.
  const may = (hit, name) => { if (!((hit.v.permissions || []).includes(name))) throw new Error(`this view did not ask for "${name}" (views.${hit.t.view}.permissions in plugin.json)`); };
  const geoWant = new Map(); // frame -> { high, id }: the views that asked to be told the position, and their plugin
  let geoWatch = null, geoHigh = false;
  const GEO_CODES = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  // Inside the native app (docs/native-shell.md, "The position") the app reads the position, not this page:
  // a page is frozen when the screen locks, the app is not. It is told to start when a view asks and to stop
  // when none wants it any more (the view said so, its pane was closed, its plugin turned off), and with the
  // start it is given the plugins that asked, which it sends back with every fix it posts to the server
  // (lib/routes/position.js). So here the reading does not stop when the pane is hidden: that is the point.
  // The views themselves still hear a fix only while their pane shows, as in a browser.
  const geoApp = !!(shell && shell.position);
  let geoSaid = ''; // what the app was last told: '' is "stop", or that nothing was ever asked
  function geoNative() {
    const ids = [...new Set([...geoWant.values()].map((w) => w.id))].sort();
    const said = ids.length ? JSON.stringify({ high: [...geoWant.values()].some((w) => w.high), for: ids }) : '';
    if (said === geoSaid) return;
    geoSaid = said;
    shell.post(said ? { type: 'position.start', ...JSON.parse(said) } : { type: 'position.stop' });
  }
  if (geoApp) {
    onShell('position', (m) => {
      const c = m.fix || {}, fix = { lat: num(c.lat), lon: num(c.lon), accuracy: num(c.accuracy), heading: num(c.heading), speed: num(c.speed), altitude: num(c.altitude), at: num(c.at) || Date.now() };
      if (fix.lat == null || fix.lon == null) return;
      for (const f of geoWant.keys()) if (shown(f)) post(f, { event: 'position', data: fix });
    });
    onShell('position.error', (m) => {
      const err = { code: ['denied', 'unavailable', 'timeout'].includes(m.code) ? m.code : 'unavailable', message: String(m.message || '').slice(0, 200) };
      for (const f of geoWant.keys()) if (shown(f)) post(f, { event: 'positionError', data: err });
    });
    // The page is in front again: the app is told once more. It may have stopped by itself meanwhile (nobody
    // wanted the position behind the screen, or it had been reading for hours), and it counts its hours from
    // the last time it was told.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { geoSaid = null; geoSync(); } });
    // A page loaded again knows nothing of what the page before it asked: once its views had time to ask,
    // an app still reading for nobody is told to stop.
    setTimeout(() => { if (!document.hidden && !geoWant.size) { geoSaid = null; geoSync(); } }, 20000);
  }
  function geoSync() {
    for (const f of [...geoWant.keys()]) if (!f.isConnected) geoWant.delete(f);
    if (geoApp) return geoNative();
    const live = [...geoWant].filter(([f]) => shown(f)), high = live.some(([, w]) => w.high);
    if (geoWatch != null && (!live.length || high !== geoHigh)) { navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
    if (!live.length || geoWatch != null) return;
    geoHigh = high;
    geoWatch = navigator.geolocation.watchPosition((p) => {
      const c = p.coords, fix = { lat: c.latitude, lon: c.longitude, accuracy: num(c.accuracy), heading: num(c.heading), speed: num(c.speed), altitude: num(c.altitude), at: p.timestamp || Date.now() };
      for (const f of geoWant.keys()) if (shown(f)) post(f, { event: 'position', data: fix });
    }, (e) => {
      const err = { code: GEO_CODES[e.code] || 'unavailable', message: e.message || '' };
      for (const f of geoWant.keys()) if (shown(f)) post(f, { event: 'positionError', data: err });
    }, { enableHighAccuracy: high, maximumAge: 1000, timeout: 60000 });
  }
  // The screen stays on while a view that asked is showing. The browser lets go of the lock when the page is
  // hidden; it is taken again when the page shows.
  const wakeWant = new Set(); // the frames that asked
  let wake = null, wakeAsking = false;
  const wakeTold = new WeakMap();
  const tellWake = () => { for (const f of wakeWant) { const held = !!wake && shown(f); if (wakeTold.get(f) !== held) { wakeTold.set(f, held); post(f, { event: 'wakeLock', data: held }); } } };
  async function wakeSync() {
    for (const f of [...wakeWant]) if (!f.isConnected) wakeWant.delete(f);
    const need = [...wakeWant].some(shown);
    if (!need && wake) { const w = wake; wake = null; w.release().catch(() => {}); }
    if (need && !wake && !wakeAsking && navigator.wakeLock) {
      wakeAsking = true;
      try {
        const w = await navigator.wakeLock.request('screen');
        w.addEventListener('release', () => { if (wake === w) { wake = null; tellWake(); } });
        if ([...wakeWant].some(shown)) wake = w; else w.release().catch(() => {});
      } catch {} finally { wakeAsking = false; }
    }
    tellWake();
  }
  // The camera, for a view that asked: this page opens it and hands the view a still picture (a JPEG) every so
  // often, while that view's pane is the one showing. It is closed the moment none is, and the device's own
  // camera light goes out with it. No sound is asked for, and nothing is kept here: a picture goes to the view
  // and is forgotten.
  const camWant = new Map(); // frame -> { facing, size, every, quality }: the views that asked for pictures
  const camTold = new WeakMap();
  let cam = null, camOpening = null, camWhy = null; // cam: { stream, video, grab, facing, timer, seen, missed }
  const CAM_CODES = { NotAllowedError: 'denied', SecurityError: 'denied' }; // anything else: 'unavailable'
  const within = (v, lo, hi, d) => { const n = v == null ? NaN : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const camLive = () => [...camWant].filter(([f]) => shown(f));
  function camClose() {
    if (!cam) return;
    const c = cam;
    cam = null;
    clearTimeout(c.timer);
    for (const t of c.stream.getTracks()) t.stop();
    c.video.srcObject = null;
    c.video.remove();
  }
  const tellCam = () => { for (const f of camWant.keys()) { const on = !!cam && shown(f); if (camTold.get(f) !== on) { camTold.set(f, on); post(f, { event: 'camera', data: on }); } } };
  // No camera: every view that asked is told why, and none is waiting for one any more.
  function camFail(code, message) {
    camWhy = { code, message };
    camClose();
    for (const f of [...camWant.keys()]) { camWant.delete(f); camTold.delete(f); post(f, { event: 'cameraError', data: camWhy }); }
  }
  async function camOpen(facing, size) {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: size }, height: { ideal: Math.round(size * 9 / 16) } } }); }
    catch (e) { camFail(CAM_CODES[e.name] || 'unavailable', e.message || ''); return; }
    // The stream plays in a video nobody sees: a picture is drawn from it. (On an iPhone a video must be in
    // the page, inline and silent, to play by itself.)
    const video = document.createElement('video');
    Object.assign(video, { muted: true, playsInline: true, autoplay: true, srcObject: stream });
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(video);
    video.play().catch(() => {});
    const track = stream.getVideoTracks()[0], c = cam = { stream, video, grab: null, facing, timer: 0, seen: -1, missed: 0 };
    // Where the browser can take a picture straight from the camera it is asked first: it does not depend on
    // the video playing (the iPhone app holds the page's videos still during a call).
    try { if (typeof ImageCapture === 'function' && ImageCapture.prototype.grabFrame) c.grab = new ImageCapture(track); } catch {}
    track.addEventListener('ended', () => { if (cam === c) camFail('unavailable', 'the camera stopped'); });
    c.timer = setTimeout(camTick, 0);
  }
  const camCanvas = document.createElement('canvas');
  // → { jpeg, width, height, at }, or null when the camera has nothing new: a picture already handed on is
  // never handed on again as if it were of now.
  async function camShoot(c, size, quality) {
    let src = null, w = 0, h = 0;
    if (c.grab) {
      try { src = await Promise.race([c.grab.grabFrame(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3000))]); w = src.width; h = src.height; c.missed = 0; }
      catch { src = null; if (++c.missed >= 3) c.grab = null; }
      if (cam !== c) { if (src && src.close) src.close(); return null; }
    }
    if (!src) {
      // A video that stands still shows its last picture, however old (the iPhone app holds every video of
      // the page during a call, and refuses its play()): nothing is taken from it until it moves again.
      const v = c.video;
      if (v.paused) { v.play().catch(() => {}); return null; }
      if (v.readyState < 2 || !v.videoWidth || v.currentTime === c.seen) return null;
      c.seen = v.currentTime; src = v; w = v.videoWidth; h = v.videoHeight;
    }
    const k = Math.min(1, size / Math.max(w, h));
    camCanvas.width = Math.max(1, Math.round(w * k)); camCanvas.height = Math.max(1, Math.round(h * k));
    camCanvas.getContext('2d').drawImage(src, 0, 0, camCanvas.width, camCanvas.height);
    if (src.close) src.close();
    let jpeg = camCanvas.toDataURL('image/jpeg', quality);
    for (let q = quality - 0.15; jpeg.length > CAM_CHARS && q >= 0.25; q -= 0.15) jpeg = camCanvas.toDataURL('image/jpeg', q);
    return jpeg.length > CAM_CHARS ? null : { jpeg, width: camCanvas.width, height: camCanvas.height, at: Date.now() };
  }
  async function camTick() {
    const c = cam, t0 = Date.now();
    if (!c) return;
    const live = camLive();
    let wait = 1000;
    if (live.length) {
      const pic = await camShoot(c, Math.max(...live.map(([, w]) => w.size)), Math.max(...live.map(([, w]) => w.quality)));
      if (cam !== c) return;
      if (pic) for (const [f] of camLive()) post(f, { event: 'frame', data: pic });
      // Until the first picture is there it is looked for a few times a second.
      wait = pic ? Math.min(...live.map(([, w]) => w.every)) : 250;
    }
    c.timer = setTimeout(camTick, Math.max(50, wait - (Date.now() - t0)));
  }
  async function camSync() {
    for (const f of [...camWant.keys()]) if (!f.isConnected) camWant.delete(f);
    const live = camLive(), facing = live.length ? live[0][1].facing : null;
    if (cam && cam.facing !== facing) camClose();
    if (live.length && !cam) {
      if (!camOpening) camOpening = camOpen(facing, Math.max(...live.map(([, w]) => w.size))).finally(() => { camOpening = null; });
      await camOpening;
      // What is wanted may have changed while the device was asked: the pane hidden, the other camera.
      const now = camLive();
      if (cam && (!now.length || now[0][1].facing !== cam.facing)) { camClose(); if (now.length) return camSync(); }
    }
    tellCam();
  }
  addEventListener('pagehide', camClose);
  const deviceSync = () => { geoSync(); wakeSync(); camSync().catch(() => {}); };

  // ---------- the bridge ----------
  const storeOf = (id) => { try { const v = JSON.parse(localStorage.getItem(`aimeros.plugin.${id}`) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  async function handle(m, { pane, space, hit, frame }) {
    const id = hit.pl.id;
    switch (m.type) {
      case 'hello': {
        for (const sid of [...(streams.get(frame) || new Map()).keys()]) dropStream(frame, sid); // a page loaded again
        if (geoWant.delete(frame) | wakeWant.delete(frame) | camWant.delete(frame)) deviceSync();
        said.add(frame);
        told.set(frame, JSON.stringify(convFor(space)));
        const came = arriving.get(pane.url);
        if (came) arriving.delete(pane.url);
        return {
          link: came ? came.url : null, links: patterns(),
          plugin: { id, name: hit.pl.name, version: hit.pl.version }, view: hit.t.view, params: hit.t.params, settings: hit.pl.settings,
          theme: themeFor(), textScale: AM.ui.textScale(), space: { id: space.id, name: space.name, folder: space.folder || '' },
          pane: { id: pane.id, title: pane.title, file: pane.path || null }, phone: isPhone(), visible: shown(frame),
          conv: convFor(space),
        };
      }
      // An address, opened the way the app opens one: as a view when a plugin takes it. → whether one did.
      case 'openLink': return typeof m.url === 'string' && m.url.length < 4000 ? openLink(m.url, space.id) : false;
      case 'fetch': {
        const method = String(m.method || 'GET').toUpperCase();
        if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) throw new Error(`no such method: ${method}`);
        // Its own plugin's routes and nothing else: the address is folded first, so no `..` leads out.
        const base = `/api/plugins/${id}/`;
        const u = new URL(base + String(m.path || '').replace(/^\/+/, ''), location.origin);
        if (u.origin !== location.origin || !u.pathname.startsWith(base)) throw new Error("a view reaches only its own plugin's routes");
        const r = await fetch(u.pathname + u.search, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(m.body == null ? {} : m.body) });
        const text = await r.text();
        let data = text;
        try { data = JSON.parse(text); } catch {}
        return { ok: r.ok, status: r.status, data };
      }
      case 'stream': return openStream(frame, id, m);
      case 'stream.close': dropStream(frame, m.sid); return true;
      case 'openPane': {
        const web = /^https?:\/\//i.test(String(m.view || ''));
        // A view of a file reads and writes that file with the app's hands. Which file is for the user, an agent
        // or the plugin's backend to say: a view that could name it would reach any file of the user's.
        if (!web && hit.pl.views[String(m.view || '')] && hit.pl.views[String(m.view)].file) throw new Error('a view of a file is opened by the user, an agent or the backend, not by a view');
        const target = web ? String(m.view) : formatTarget(id, String(m.view || ''), m.params && typeof m.params === 'object' ? m.params : {});
        const r = await send('POST', '/api/pane/open', { space: space.id, target, title: typeof m.title === 'string' ? m.title : undefined, background: !!m.background });
        if (isPhone() && !m.background) AM.phone('panes');
        return r;
      }
      case 'setPane': {
        const title = typeof m.title === 'string' ? m.title.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
        if (typeof m.link === 'string' && /^https?:\/\//i.test(m.link)) { if (links.get(pane.id) !== m.link) { links.set(pane.id, m.link); AM.emit('plugins'); } }
        else if (m.link === null && links.delete(pane.id)) AM.emit('plugins');
        if (title && title !== pane.title) await send('POST', '/api/pane/rename', { space: space.id, pane: pane.id, title });
        // What the pane shows now, as its view says it: the target changes under the frame, which stays as it
        // is. The pane's node already carries the new address when the state comes, so it is not drawn again.
        if (m.params && typeof m.params === 'object') {
          const n = frame.closest('.pane'), was = n.dataset.url, url = formatTarget(id, hit.t.view, m.params);
          if (url !== pane.url) {
            n.dataset.url = url;
            try { await send('POST', '/api/pane/params', { space: space.id, pane: pane.id, params: m.params }); } catch (e) { n.dataset.url = was; throw e; }
          }
        }
        return true;
      }
      case 'toast': toast(String(m.text || '').slice(0, 300)); return true;
      case 'store.get': return storeOf(id)[String(m.key)] ?? null;
      case 'store.set': {
        const all = storeOf(id);
        if (m.value == null) delete all[String(m.key)]; else all[String(m.key)] = m.value;
        const text = JSON.stringify(all);
        if (text.length > STORE_MAX) throw new Error('the plugin keeps too much in this browser (256 KB at most)');
        localStorage.setItem(`aimeros.plugin.${id}`, text);
        return true;
      }
      case 'file.read':
        if (!pane.path) throw new Error('this view is not bound to a file');
        return send('GET', `/api/pane/source?pane=${encodeURIComponent(pane.id)}`);
      case 'file.write':
        if (!pane.path) throw new Error('this view is not bound to a file');
        return send('POST', '/api/pane/save', { pane: pane.id, text: String(m.text == null ? '' : m.text), version: m.version, force: !!m.force });
      case 'sendToConversation':
        if (!AM.conv()) throw new Error('no conversation is open');
        AM.emit('chat.insert', String(m.text || ''));
        if (isPhone()) AM.phone('chat');
        return true;
      case 'notifyAgent': {
        // To the agent that opened the pane when it is still here, else to the conversation on screen. Never
        // without the user's yes: the words go into a terminal.
        const convs = space.convs || [];
        const conv = convs.find((c) => c.address === pane.by) || AM.conv();
        const text = String(m.text || '').trim();
        if (!conv) throw new Error('no conversation to send to');
        if (!text) throw new Error('nothing to send');
        if (!confirm(`${hit.pl.name} wants to send this to ${conv.title}:\n\n${text.slice(0, 600)}`)) return false;
        await send('POST', '/api/send', { t: conv.address, text });
        return true;
      }
      // The device's position, told as it changes (`position` events) while this pane is showing.
      case 'position.start':
        may(hit, 'geolocation');
        if (!geoApp && !navigator.geolocation) throw Object.assign(new Error('this browser gives no location'), { status: 501 });
        geoWant.set(frame, { high: m.high !== false, id });
        geoSync();
        return true;
      case 'position.stop': geoWant.delete(frame); geoSync(); return true;
      // The screen kept on while this pane is showing. → whether it is held now.
      case 'wakeLock.request':
        may(hit, 'wake-lock');
        wakeWant.add(frame);
        await wakeSync();
        return !!wake && shown(frame);
      case 'wakeLock.release': wakeWant.delete(frame); wakeTold.delete(frame); await wakeSync(); return true;
      // A line read aloud in the app's own voice (the space's). → false when it will not be heard: during a
      // native call the app's voices are off, and the agent is the one that speaks.
      case 'say': {
        may(hit, 'speech');
        const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, SAY_MAX);
        return !!text && !!AM.speech && AM.speech.say(`plugin:${id}`, text, space.id);
      }
      // The device's camera, as still pictures (`frame` events) while this pane is showing. → whether it is
      // open now. A refusal throws: 403 when the user or the browser said no, 503 when there is no camera to open.
      case 'camera.start': {
        may(hit, 'camera');
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('this browser gives no camera (a page needs HTTPS to be given one)'), { status: 501 });
        camWhy = null;
        camWant.set(frame, { facing: m.facing === 'user' ? 'user' : 'environment', size: Math.round(within(m.size, 160, 1920, 1280)), every: within(m.every, 250, 60000, 1000), quality: within(m.quality, 0.3, 0.95, 0.7) });
        await camSync();
        if (!camWant.has(frame) && camWhy) throw Object.assign(new Error(camWhy.code === 'denied' ? 'the camera was refused' : `no camera: ${camWhy.message || 'the device gave none'}`), { status: camWhy.code === 'denied' ? 403 : 503 });
        return !!cam && shown(frame);
      }
      case 'camera.stop': camWant.delete(frame); camTold.delete(frame); await camSync(); return true;
      // The text on this device's clipboard, for a paste the user asked for in the view: only while its pane is
      // the one showing, and only inside a press (a view cannot read it by itself, at a time of its choosing).
      // The text is handed to the view and to nothing else: not kept, not logged, not sent anywhere by this page.
      // A refusal throws (501 no clipboard for a page, as over plain HTTP; 403 the rest), and says nothing of
      // what the clipboard holds: the view then offers a field to paste into by hand.
      case 'clipboard.read': {
        may(hit, 'clipboard');
        if (!navigator.clipboard || !navigator.clipboard.readText) throw Object.assign(new Error('this browser gives a page no clipboard to read (a page needs HTTPS to be given one)'), { status: 501 });
        if (!shown(frame)) throw Object.assign(new Error('the clipboard is read only for the pane that is showing'), { status: 403 });
        if (navigator.userActivation && !navigator.userActivation.isActive) throw Object.assign(new Error('the clipboard is read only when the user has just pressed something'), { status: 403 });
        let text;
        try { text = await navigator.clipboard.readText(); } catch { throw Object.assign(new Error('the clipboard was refused'), { status: 403 }); }
        return typeof text === 'string' ? text : '';
      }
      default: throw new Error(`the bridge has no "${m.type}"`);
    }
  }
  addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || m.aimerosPlugin !== 1 || typeof m.id !== 'number' || typeof m.type !== 'string') return;
    // Only a frame this page made for a plugin's pane is heard, and it speaks for that pane's plugin alone.
    const frame = frames().find((f) => f.contentWindow === e.source);
    if (!frame) return;
    const answer = (msg) => { try { e.source.postMessage({ aimerosPlugin: 1, re: m.id, ...msg }, '*'); } catch {} };
    const found = findPane(frame.closest('.pane').dataset.pane), hit = found && viewOf(found.pane);
    if (!hit) return answer({ ok: false, error: 'the plugin is off' });
    try { answer({ ok: true, result: await handle(m, { ...found, hit, frame }) }); }
    catch (err) { answer({ ok: false, error: err.message || 'failed', status: err.status || 0 }); }
  });

  // ---------- what a view is told ----------
  AM.on('theme', () => { const th = themeFor(); for (const f of frames()) post(f, { event: 'theme', data: th }); });
  AM.on('textScale', (n) => { for (const f of frames()) post(f, { event: 'textScale', data: n }); });
  const seen = new WeakMap(); // frame -> the last `visible` it was told
  function tellVisible() {
    for (const f of frames()) { const v = shown(f); if (seen.get(f) !== v) { seen.set(f, v); post(f, { event: 'visible', data: v }); } }
    if (geoWant.size || wakeWant.size || camWant.size || cam) deviceSync();
  }
  const soon = () => setTimeout(tellVisible, 0); // after panes.js drew
  const told = new WeakMap(); // frame -> the conversation it was last told, as text
  function tellConv() {
    for (const f of frames()) {
      if (!said.has(f)) continue;
      const found = findPane(f.closest('.pane').dataset.pane), c = found ? convFor(found.space) : null, sig = JSON.stringify(c);
      if (told.get(f) !== sig) { told.set(f, sig); post(f, { event: 'conv', data: c }); }
    }
  }
  let lastSettings = '', lastLinks = '[]';
  AM.on('select', tellConv);
  AM.on('state', () => {
    soon();
    setTimeout(sweepStreams, 0);
    tellConv();
    for (const id of links.keys()) if (!findPane(id)) links.delete(id);
    deliver();
    const pat = JSON.stringify(patterns());
    if (pat !== lastLinks) { lastLinks = pat; for (const f of frames()) post(f, { event: 'links', data: patterns() }); for (const f of pages()) tellPage(f.contentWindow); }
    const sig = JSON.stringify(enabled().map((p) => [p.id, p.settings]));
    if (sig === lastSettings) return;
    lastSettings = sig;
    for (const f of frames()) { const found = findPane(f.closest('.pane').dataset.pane), hit = found && viewOf(found.pane); if (hit) post(f, { event: 'settings', data: hit.pl.settings }); }
  });
  for (const ev of ['select', 'phone', 'layout']) AM.on(ev, soon);
  document.addEventListener('visibilitychange', soon);
  document.querySelector('#view').addEventListener('click', (e) => { if (e.target.closest('[data-plugin-settings]')) AM.emit('settings.open', { section: 'plugins' }); });
}

// ---------- Settings → Plugins ----------
// A list, one line a plugin, and a page for one plugin, the way a phone's settings go. The section draws itself:
// Settings mounts it once, and it redraws in place when the list changes, so a field the user is typing in keeps
// its text and the caret. Which plugin's page is open is Settings' to keep (`nav`): it is a step back can undo.
let data = null, asking = false, again = false, live = null, wired = false, lastOn = '', query = '';
// Not while one of its selects is open: on a phone the picker is up then, and a select drawn anew under it would
// swallow the choice. It is drawn when the select lets go of the focus.
let held = false;
const redraw = () => {
  if (!live || !live.box.isConnected) return;
  const a = document.activeElement;
  if (a && a.tagName === 'SELECT' && live.box.contains(a)) {
    if (!held) { held = true; a.addEventListener('blur', () => { held = false; setTimeout(redraw); }, { once: true }); }
    return;
  }
  live.draw();
};
async function refresh(AM) {
  if (asking) { again = true; return; }
  asking = true;
  try {
    const r = await send('GET', '/api/plugins?health=1');
    if (JSON.stringify(r) !== JSON.stringify(data)) { data = r; redraw(); AM.emit('plugins'); }
  } catch {} finally { asking = false; if (again) { again = false; refresh(AM); } }
}
const CUSTOM = '\u001fcustom'; // the one choice of a select that asks for a value of the user's own (no stored value has a control character)
const SOURCE = { builtin: 'Built in', example: 'Example', user: 'Yours' };
// A plugin's setup notes (manifest `help`): which are unfolded, and their Markdown once it was asked for.
const helpOpen = new Set(), helpText = new Map(), helpAsked = new Set();
const SEARCH_OVER = 8; // more plugins than this, and the list gets a field to find one

export function mountPluginSettings(AM, box, nav) {
  const { esc, toast, icon } = AM.ui;
  const field = (p, k, s) => {
    // A readonly setting is shown as it is: the plugin says so, the user cannot change it. Nor any, while it is off.
    const at = `data-plugin-set="${esc(p.id)}" data-key="${esc(k)}" aria-label="${esc(s.label)}"${s.readonly || !p.enabled ? ' disabled' : ''}`;
    const v = p.values[k];
    if (s.type === 'boolean') return `<input type="checkbox" class="tog" ${at}${v ? ' checked' : ''}>`;
    if (s.type === 'select') return `<select ${at}${s.custom ? ` data-custom="${esc(s.customPrompt || s.custom)}"` : ''}>${s.options.map((o) => `<option value="${esc(o.value)}"${o.value === v ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}${s.custom ? `<option value="${CUSTOM}">${esc(s.custom)}</option>` : ''}</select>`;
    if (s.type === 'number') return `<input type="number" step="any" ${at} value="${esc(String(v))}">`;
    // A secret never comes back from the server: the field is empty, and says whether one is kept.
    if (s.secret) return `<input type="password" autocomplete="off" ${at} placeholder="${p.secrets[k] ? '•••••••• kept on the server' : 'Not set'}">${p.secrets[k] ? `<button type="button" class="btn" data-plugin-clear="${esc(p.id)}" data-key="${esc(k)}"${p.enabled ? '' : ' disabled'}>Clear</button>` : ''}`;
    return `<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" ${at} value="${esc(v)}" placeholder="${esc(s.placeholder || '')}">`;
  };
  // The manifest's icon, when it is one of the app's own; else a plug.
  const pico = (name) => { const svg = icon(name || 'plug'); return /><\/svg>$/.test(svg) && !/\/><\/svg>$/.test(svg) ? icon('plug') : svg; };
  const broken = (p) => p.status === 'error';
  // On or off, said twice: the word (in the theme's colours) and the switch.
  const pill = (p) => (broken(p) ? '<span class="pstat bad">Error</span>' : p.enabled ? '<span class="pstat on">On</span>' : '<span class="pstat">Off</span>');
  // A plugin that cannot load can still be turned off.
  const toggle = (p) => `<input type="checkbox" class="tog" data-plugin-on="${esc(p.id)}" data-source="${esc(p.source)}" data-backend="${p.backend ? 1 : ''}" aria-label="Enable ${esc(p.name)}"${p.enabled ? ' checked' : ''}${broken(p) && !p.enabled ? ' disabled' : ''}>`;
  // The ones that are on first, then the rest; by name within each.
  const sorted = () => [...data.plugins].sort((a, b) => (b.enabled - a.enabled) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  const sick = (p) => (p.health && !p.health.ok ? p.health : null);

  // ---- the list: one line a plugin ----
  function line(p) {
    // Under the name, the one thing to know: what is wrong with it, else what it does.
    const h = sick(p);
    const under = p.error ? `<small class="pdesc bad">${esc(p.error)}</small>` : h ? `<small class="pdesc warn">${esc(h.title || h.text)}</small>` : `<small class="pdesc">${esc(p.description || '')}</small>`;
    return `<div class="prow" data-plugin="${esc(p.id)}" data-status="${esc(p.status)}" data-on="${p.enabled ? 1 : 0}" data-find="${esc(`${p.name} ${p.id} ${p.description || ''}`.toLowerCase())}">`
      + `<button type="button" class="pgo" data-plugin-open="${esc(p.id)}" aria-label="${esc(p.name)}: settings and details"><span class="pico">${pico(p.icon)}</span><span class="ptxt"><span class="pname">${esc(p.name)}</span>${under}</span></button>`
      + `${pill(p)}${toggle(p)}<span class="pchev" aria-hidden="true">${icon('chev')}</span></div>`;
  }
  function list() {
    const find = data.plugins.length > SEARCH_OVER;
    if (!find) query = '';
    return `<p class="sintro">Plugins add views, commands and server routes. They are folders on the machine that runs AimerOS: the built-in ones ship with it, yours live in <code>${esc(data.dir)}</code>, and nothing is downloaded. <b>An enabled plugin's backend runs on that machine as you</b>, so turn on only what you trust. To make one, ask an agent: the guide is <code>docs/plugins.md</code>.</p>
      ${find ? `<label class="pfind">${icon('search')}<input type="search" data-plugin-search placeholder="Find a plugin" aria-label="Find a plugin" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(query)}"></label>` : ''}
      ${data.plugins.length ? `<div class="sgroup plist">${sorted().map(line).join('')}</div><p class="enote pnone" hidden>No plugin matches.</p>` : '<p class="enote">No plugin found.</p>'}`;
  }
  // The field narrows the list where it stands: no redraw, so the field keeps the caret.
  function narrowList() {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const r of box.querySelectorAll('.plist .prow')) { r.hidden = !words.every((w) => r.dataset.find.includes(w)); if (!r.hidden) n++; }
    const none = box.querySelector('.pnone');
    if (none) none.hidden = n > 0;
  }

  // ---- one plugin's page ----
  function page(p) {
    const off = !p.enabled, bad = broken(p);
    let rows = row(`<span class="pico">${pico(p.icon)}</span>${esc(p.name)}`, pill(p) + toggle(p), { sub: note(esc(p.description || '')), cls: 'phead' });
    if (p.error) rows += row('Problem', '', { sub: `<small class="perr">${esc(p.error)}</small>`, cls: 'pwide' });
    // What the plugin says of itself (its backend's status()). Not well: what is wrong, the command that
    // fixes it when there is one, and "Check again".
    const h = p.health, again = `<button type="button" class="btn" data-plugin-check="${esc(p.id)}">Check again</button>`;
    let warn = '';
    if (h && h.ok) rows += row('Status', `<span class="estat on" data-plugin-health>${esc(h.text)}</span>${again}`, { sub: h.detail ? note(esc(h.detail)) : '' });
    else if (h) {
      const cmd = h.hint && !/^https?:\/\//.test(h.hint);
      warn = `<div class="pwarn" data-plugin-health><div class="wh">${icon('warn')}<div><b>${esc(h.title || h.text)}</b>${h.detail ? `<span>${esc(h.detail)}</span>` : ''}</div></div>`
        + (cmd ? `<div class="cmd"><span class="p">$</span><code>${esc(h.hint)}</code><button type="button" class="btn" data-plugin-copy="${esc(h.hint)}">${icon('copy')}Copy</button></div>` : '')
        + `<div class="acts">${again.replace('class="btn"', 'class="btn pri"')}${cmd ? `<button type="button" class="btn" data-plugin-term>${icon('term')}Open a terminal</button>` : h.hint ? `<a class="btn" href="${esc(h.hint)}" target="_blank" rel="noopener">${esc(h.hint.replace(/^https?:\/\//, ''))}</a>` : ''}</div></div>`;
    }
    // How to set it up, in the plugin's own words (its manifest's `help`): folded until asked for, and there
    // while the plugin is off too, since it is what says how to get it going.
    const help = p.help ? `<details class="phelp" data-plugin-help="${esc(p.id)}"${helpOpen.has(p.id) ? ' open' : ''}><summary>${icon('chev')}How to set this up</summary><div class="phelpb">${helpText.has(p.id) ? helpText.get(p.id) : '<p class="dim">Loading…</p>'}</div></details>` : '';
    // A part of the page under its title. Off, it is there to be read, dimmed: nothing in it works yet.
    const part = (title, body, hint = '') => `<section class="ppart${off ? ' off' : ''}" data-part="${title.toLowerCase()}"><h4 class="sgh">${title}</h4>${hint}<div class="sgroup${off ? ' pdim' : ''}">${body}</div></section>`;
    let out = warn + group(rows) + help;
    const sets = bad ? [] : Object.entries(p.settings);
    if (sets.length) out += part('Settings', sets.map(([k, s]) => row(esc(s.label), field(p, k, s), { sub: s.description ? note(esc(s.description)) : '', cls: 'pset' })).join(''), off ? '<p class="phint" data-plugin-offhint>Turn it on to configure.</p>' : '');
    if (!bad && p.cli) out += part('Commands', row('', '', { sub: `<ul class="pcmds">${Object.values(p.cli.verbs).map((v) => `<li><code>${esc(v.usage)}</code>${v.description ? ` <small>${esc(v.description)}</small>` : ''}</li>`).join('')}</ul>`, cls: 'pwide' }));
    const views = bad ? [] : Object.values(p.views || {});
    if (views.length) out += part('Views', views.map((v) => row(`<span class="pico sm">${pico(v.icon)}</span>${esc(v.title)}`, `<span class="pkind">${[v.file ? 'Opens a file' : v.launcher ? 'In the + of the panes' : '', ...(v.permissions || []).map((x) => PERMISSION_WORDS[x] || esc(x))].filter(Boolean).join(' · ')}</span>`, { sub: v.description ? note(esc(v.description)) : '', cls: 'pview' })).join(''));
    out += `<section class="ppart" data-part="about"><h4 class="sgh">About</h4>${group(
      row('Version', `<span class="pval">${p.version ? `v${esc(p.version)}` : '—'}</span>`)
      + row('From', `<span class="pval">${SOURCE[p.source] || esc(p.source)}</span>`)
      + row('Folder', p.enabled ? `<button type="button" class="btn" data-plugin-reload="${esc(p.id)}" title="Read the plugin's files again">Reload</button>` : '', { sub: `<small><code>${esc(p.dir)}</code></small>` }))}</section>`;
    return `<button type="button" class="pback" data-plugin-back>${icon('left')}Plugins</button><div class="pcard" data-plugin="${esc(p.id)}" data-status="${esc(p.status)}" data-on="${p.enabled ? 1 : 0}">${out}</div>`;
  }

  // The notes are Markdown, made safe: links leave for a new tab, and a block of code gets a Copy button
  // (a manifest to paste, a command to run).
  function helpHtml(text) {
    if (!window.marked || !window.DOMPurify) return `<pre>${esc(text)}</pre>`;
    const tpl = document.createElement('template');
    tpl.innerHTML = window.DOMPurify.sanitize(window.marked.parse(String(text || ''), { gfm: true }), { FORBID_TAGS: ['style', 'form', 'input', 'button', 'img'] });
    for (const a of tpl.content.querySelectorAll('a[href]')) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); a.setAttribute('data-outside', ''); }
    for (const pre of tpl.content.querySelectorAll('pre')) {
      const wrap = document.createElement('div');
      wrap.className = 'pcode';
      pre.replaceWith(wrap);
      wrap.innerHTML = `<button type="button" class="btn" data-help-copy>${icon('copy')}Copy</button>`;
      wrap.append(pre);
    }
    return tpl.innerHTML;
  }
  async function loadHelp(id) {
    if (helpText.has(id) || helpAsked.has(id)) return;
    helpAsked.add(id);
    try { helpText.set(id, helpHtml((await send('GET', `/api/plugin/help?id=${encodeURIComponent(id)}`)).text)); }
    catch (e) { helpText.set(id, `<p class="perr">${esc(e.message || 'Could not read the notes')}</p>`); setTimeout(() => helpText.delete(id), 3000); }
    finally { helpAsked.delete(id); }
    redraw();
  }
  // `toggle` does not bubble: it is caught on its way down.
  box.addEventListener('toggle', (e) => {
    const d = e.target;
    if (drawing || !d.dataset || !d.dataset.pluginHelp) return;
    const id = d.dataset.pluginHelp;
    if (d.open) { helpOpen.add(id); loadHelp(id); } else helpOpen.delete(id);
  }, true);

  const TYPED = /^(text|password|number|search)$/;
  const scroller = () => box.closest('.spage') || box;
  let shown = null, listTop = 0; // which page is drawn ('' is the list), and where the list was scrolled to
  function draw() {
    if (!data) { box.innerHTML = '<div id="plugins"><p class="sintro">Looking for plugins…</p></div>'; return; }
    const id = nav.sub(), p = id ? data.plugins.find((x) => x.id === id) : null;
    if (id && !p) nav.back(); // its folder is gone: back to the list
    const was = shown, sc = scroller();
    shown = p ? p.id : '';
    const moved = was !== null && was !== shown;
    if (moved && shown && !was) listTop = sc.scrollTop;
    nav.title(p ? p.name : '');
    // What had the focus gets it back: a typed field with its text and the caret, a switch as it now stands.
    const a = document.activeElement, mine = a && box.contains(a) ? a.dataset : null;
    const keep = !mine ? null
      : mine.pluginSet ? { sel: `[data-plugin-set="${CSS.escape(mine.pluginSet)}"][data-key="${CSS.escape(mine.key)}"]`, typed: TYPED.test(a.type) }
      : mine.pluginSearch != null ? { sel: '[data-plugin-search]', typed: true }
      : mine.pluginOn ? { sel: `[data-plugin-on="${CSS.escape(mine.pluginOn)}"]` } : null;
    if (keep && keep.typed) Object.assign(keep, { value: a.value, from: a.selectionStart, to: a.selectionEnd });
    drawing = true; // taking the focused field away can fire focusout: that is not the user leaving it
    box.innerHTML = `<div id="plugins" data-view="${p ? 'page' : 'list'}"${moved ? ` data-came="${shown ? 'in' : 'out'}"` : ''}>${p ? page(p) : list()}</div>`;
    drawing = false;
    if (!p) narrowList();
    if (moved) {
      // Into a page: from its top. Back out: the list where it was, on the line that was opened.
      sc.scrollTop = shown ? 0 : listTop;
      const to = shown ? box.querySelector('.pback') : box.querySelector(`.prow[data-plugin="${CSS.escape(was)}"] .pgo`);
      if (to && mine) to.focus({ preventScroll: true });
      return;
    }
    const n = keep && box.querySelector(keep.sel);
    if (n && !n.disabled) { if (keep.typed) n.value = keep.value; n.focus({ preventScroll: true }); if (keep.typed) try { n.setSelectionRange(keep.from, keep.to); } catch {} }
  }
  nav.changed = redraw; // a step back took the page away, or brought one
  const act = (p) => p.then(() => refresh(AM), (e) => { toast(e.message || 'Could not save'); draw(); });
  box.onchange = (e) => {
    const t = e.target;
    if (t.dataset.pluginOn) {
      // The built-in ones are AimerOS's own code; a folder of the user's with a backend is a program to trust.
      if (t.checked && t.dataset.source === 'user' && t.dataset.backend && !confirm(`Enable ${t.dataset.pluginOn}?\n\nIts backend is code that will run on the machine that runs AimerOS, as you. Enable it only if you trust where it came from.`)) { t.checked = false; return; }
      return act(send('POST', '/api/plugin/enable', { id: t.dataset.pluginOn, on: t.checked }));
    }
    if (t.dataset.pluginSet && t.value === CUSTOM) {
      // "New…": the user types the value. Nothing typed puts the select back as it was.
      const typed = (prompt(t.dataset.custom || 'A name') || '').trim();
      if (!typed) return draw();
      return save(t, typed);
    }
    if (t.dataset.pluginSet && !TYPED.test(t.type)) save(t, t.type === 'checkbox' ? t.checked : t.value);
  };
  box.oninput = (e) => { if (e.target.dataset.pluginSearch != null) { query = e.target.value; narrowList(); } };
  const save = (t, value) => act(send('PATCH', '/api/plugin/settings', { id: t.dataset.pluginSet, settings: { [t.dataset.key]: value } }).then(() => toast('Saved')));
  // A typed field is saved when the user leaves it or presses Enter, if it differs from what the server has
  // (its `value` attribute). Not on `change`: a field put back after a redraw would not fire it.
  let drawing = false;
  const typed = (t) => {
    if (drawing || !t || !t.dataset || !t.dataset.pluginSet || !TYPED.test(t.type) || t.value === t.defaultValue) return;
    if (t.type === 'password' && !t.value) return;
    const value = t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value;
    t.defaultValue = t.value;
    // A secret leaves the field as soon as it is on its way: the page does not keep it, focused or not.
    if (t.type === 'password') { t.value = ''; t.defaultValue = ''; }
    save(t, value);
  };
  box.addEventListener('focusout', (e) => typed(e.target));
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) typed(e.target); };
  box.onclick = (e) => {
    if (e.target.closest('[data-plugin-back]')) return nav.back();
    // A line of the list opens that plugin's page, wherever it is touched but on its switch.
    const ln = e.target.closest('.plist .prow');
    if (ln) { if (!e.target.closest('[data-plugin-on]')) { const p = data.plugins.find((x) => x.id === ln.dataset.plugin); if (p) { nav.into(p.id, p.name); draw(); } } return; }
    const r = e.target.closest('[data-plugin-reload]');
    if (r) return act(send('POST', '/api/plugin/reload', { id: r.dataset.pluginReload }).then(() => { helpText.delete(r.dataset.pluginReload); AM.plugins.reload(r.dataset.pluginReload); toast('Reloaded'); }));
    if (e.target.closest('[data-plugin-check]')) return refresh(AM).then(() => toast('Checked again'));
    const hc = e.target.closest('[data-help-copy]');
    if (hc) { const code = hc.parentElement.querySelector('pre'); return navigator.clipboard.writeText(code ? code.textContent.replace(/\n$/, '') : '').then(() => toast('Copied'), () => toast('Could not copy')); }
    const cp = e.target.closest('[data-plugin-copy]');
    if (cp) return navigator.clipboard.writeText(cp.dataset.pluginCopy).then(() => toast(`Copied: ${cp.dataset.pluginCopy}`), () => toast('Could not copy'));
    // A terminal in the space on screen, to run the command in; Settings gets out of its way.
    if (e.target.closest('[data-plugin-term]')) {
      const sp = AM.space();
      if (!sp) return toast('Open a space first');
      return AM.api('/api/tab/new', { space: sp.id, run: 'shell' }).then((made) => {
        const x = document.querySelector('#settings [data-dismiss]'); if (x) x.click();
        // The state that carries the new terminal may be here already, or come next.
        let n = 0;
        const go = () => { if (AM.state.spaces.some((s) => s.convs.some((c) => c.address === made.terminal))) AM.select({ conv: made.terminal, mode: 'term' }); else if (n++ < 40) setTimeout(go, 100); };
        if (made && made.terminal) go();
      }, (err) => toast(err.message || 'Could not open a terminal'));
    }
    const c = e.target.closest('[data-plugin-clear]');
    if (c) act(send('PATCH', '/api/plugin/settings', { id: c.dataset.pluginClear, settings: { [c.dataset.key]: null } }));
  };
  live = { box, draw };
  if (!wired) {
    wired = true;
    // Turned on or set from another device, or by this one: the state says so, and the list is asked again.
    AM.on('state', () => { const on = JSON.stringify(AM.state.plugins || []); if (on !== lastOn) { lastOn = on; if (live && live.box.isConnected) refresh(AM); } });
  }
  draw();
  refresh(AM);
}
