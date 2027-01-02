// The bridge of a plugin's view (docs/plugins.md): the one way a view talks to AimerOS. A view is a sandboxed
// page in a pane's iframe: it cannot reach the app's DOM, its storage or /api. It includes this script
// (<script src="/assets/aimeros-plugin.js"></script>) and uses window.aimeros:
//
//   const A = window.aimeros;
//   await A.ready;                         // → { plugin, view, params, settings, theme, textScale, space, pane, phone, visible }
//   A.params, A.settings, A.theme, A.textScale, A.space, A.pane, A.plugin, A.phone, A.visible   // the same, kept current
//   A.on('theme' | 'textScale' | 'settings' | 'visible' | 'file' | 'link' | 'conv' | 'position' | 'positionError' | 'wakeLock'
//        | 'camera' | 'frame' | 'cameraError', fn)
//   A.conv                                 // { terminal, title }: the conversation on screen in this space, or null
//   await A.get('/items', { q: 'x' })      // GET  /api/plugins/<this plugin>/items?q=x → the JSON; throws on a refusal
//   await A.post('/items', { name })       // POST …; A.fetch(path, { method, body }) → { ok, status, data } never throws
//   const s = A.stream('/watch', { id }, (msg) => …)             // POST …, answered as a stream (ctx.stream): each
//                                          // message as it comes; s.close() ends it; await s.done → { ok, status, error }
//   await A.openPane('view', { id: 7 }, { title, background })    // another view of this plugin, as a pane
//   await A.openPane('https://example.com')                       // or a web page
//   A.setPane({ title, link, params })     // this pane's handle; `link` is the "open in browser" address; `params`
//                                          // is what the pane shows now: a page loaded again starts the view with them
//   A.url('/file?id=7')                    // the address of one of this plugin's routes, for what the view asks
//                                          // by itself: an <img src>, a link, a download, its own fetch. Also
//                                          // A.url('/plugins/<this plugin>/…') for one of its view files
//   A.toast('Saved')
//   await A.store.get('key'), A.store.set('key', value)           // small values kept in this browser, per plugin
//   await A.file.read()                    // a view bound to a file (`file: true`): → { text, version, editable }
//   await A.file.write(text, version)      // → { version }; throws with .status 409 when the file changed meanwhile
//   A.sendToConversation('text')           // puts the text in the composer of the open conversation, unsent
//   await A.notifyAgent('text')            // sends it to the agent, after the user confirmed → true or false
//   await A.position.start({ highAccuracy })   // needs "geolocation" in the view's permissions: then
//   A.on('position', (fix) => …)           // { lat, lon, accuracy, heading, speed, altitude, at } as the device moves,
//   A.on('positionError', ({ code }) => …) // or 'denied' | 'unavailable' | 'timeout'; A.position.stop() ends it
//   await A.wakeLock.request()             // needs "wake-lock": the screen stays on while this pane shows → held or not
//   await A.say('In 300 metres, turn left')      // needs "speech": read aloud in the app's voice → false when it is not
//   await A.camera.start({ facing, size, every })   // needs "camera": the app opens the device's camera ('environment',
//                                          // the rear one, or 'user') while this pane shows → on or not; throws when refused
//   A.on('frame', ({ jpeg, width, height, at }) => …)   // a still picture every `every` ms (1000), as a data: address,
//                                          // its longer side `size` pixels at most (1280); A.camera.stop() ends it
//   await A.clipboard.read()               // needs "clipboard": the text on the device's clipboard, read by the app
//                                          // inside a press the user made in the view; throws when it is refused
//   A.refFor = (el) => ({ el, kind, label, text, url })           // yours to set: what a thing is when the user
//                                          // points at it with the pane's target (pick-in.js reads it; an element
//                                          // can also carry data-aimeros-ref='{"kind":…,"label":…}')
//
// The theme's colours are set on :root as the same CSS variables the app uses (--bg, --fg, --acc, …), and
// /assets/aimeros-plugin.css has the base styles to go with them. The user's text size (A.textScale, 1 = default)
// is --ts on :root: a size of text written `calc(13px * var(--ts, 1))` follows it.
(() => {
  if (window.aimeros) return;
  const host = window.parent;
  const waiting = new Map();
  const handlers = {};
  let seq = 0;
  const A = { params: {}, settings: {}, theme: null, textScale: 1, space: null, pane: null, plugin: null, view: null, phone: false, visible: true, link: null, conv: null };
  const streams = new Map(); // stream id -> { fn, end }: the routes that keep talking (A.stream)
  let taken = []; // the addresses the plugins that are on take, as regular expressions

  function paint(theme) {
    if (!theme || !theme.vars) return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v);
    root.style.colorScheme = theme.light ? 'light' : 'dark';
    root.dataset.theme = theme.key || '';
  }
  const scale = (n) => { A.textScale = n > 0 ? Number(n) : 1; document.documentElement.style.setProperty('--ts', A.textScale); };
  function take(info) {
    for (const k of ['params', 'settings', 'theme', 'space', 'pane', 'plugin', 'view', 'phone', 'visible', 'link', 'conv']) if (k in info) A[k] = info[k];
    if (Array.isArray(info.links)) learn(info.links);
    paint(A.theme);
    scale(info.textScale);
  }
  const learn = (list) => { taken = []; for (const re of list) { try { taken.push(new RegExp(re, 'i')); } catch {} } };
  const emit = (name, data) => { for (const fn of handlers[name] || []) { try { fn(data); } catch (e) { console.error(e); } } };

  // One request, one answer. The app answers only for the plugin this pane belongs to.
  function call(type, data) {
    if (host === window) return Promise.reject(new Error('This page is a view of an AimerOS plugin: open it in a pane.'));
    return new Promise((ok, no) => {
      const id = ++seq;
      waiting.set(id, { ok, no });
      host.postMessage({ aimerosPlugin: 1, id, type, ...data }, '*');
    });
  }
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== host || !m || m.aimerosPlugin !== 1) return;
    if (m.stream != null) {
      const st = streams.get(m.stream);
      if (!st) return;
      if (m.end) { streams.delete(m.stream); st.end({ ok: !m.error, status: m.status || 0, error: m.error || null }); }
      else { try { st.fn(m.data); } catch (err) { console.error(err); } }
      return;
    }
    if (m.re != null) {
      const w = waiting.get(m.re);
      if (!w) return;
      waiting.delete(m.re);
      if (m.ok) w.ok(m.result);
      else w.no(Object.assign(new Error(m.error || 'refused'), { status: m.status || 0 }));
      return;
    }
    if (m.event === 'theme') { A.theme = m.data; paint(A.theme); }
    else if (m.event === 'textScale') scale(m.data);
    else if (m.event === 'settings') A.settings = m.data;
    else if (m.event === 'visible') A.visible = !!m.data;
    else if (m.event === 'links') learn(Array.isArray(m.data) ? m.data : []);
    else if (m.event === 'link') A.link = m.data && m.data.url;
    else if (m.event === 'conv') A.conv = m.data || null;
    emit(m.event, m.data);
  });

  // The frame's own address starts with a signature, /v/<signature>/plugins/<id>/…, that the server gave this
  // device for this plugin (docs/plugins.md, "Addresses"). A sandboxed frame sends no cookie, so anything the
  // view asks for by itself must carry it: a file beside the page does (a relative address inherits it), and a
  // route of the plugin does through A.url(). A.get, A.post, A.fetch and A.stream go through the app instead.
  const at = /^(\/v\/[^/]+)?\/plugins\/([^/]+)\//.exec(location.pathname) || [];
  const signature = at[1] || '', own = at[2] || '';
  function url(path) {
    const p = String(path == null ? '' : path);
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(p)) return p; // another site's: left as it is
    for (const base of [`/api/plugins/${own}`, `/plugins/${own}`]) if (p === base || p.startsWith(base + '/') || p.startsWith(base + '?')) return signature + p;
    return `${signature}/api/plugins/${own}/${p.replace(/^\/+/, '')}`;
  }
  const asked = (r) => { if (r.ok) return r.data; throw Object.assign(new Error((r.data && r.data.error) || `${r.status}`), { status: r.status, body: r.data }); };
  const query = (q) => { const s = new URLSearchParams(Object.entries(q || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString(); return s ? '?' + s : ''; };
  Object.assign(A, {
    on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); return () => A.off(name, fn); },
    off(name, fn) { handlers[name] = (handlers[name] || []).filter((f) => f !== fn); },
    fetch: (path, { method = 'GET', body } = {}) => call('fetch', { path, method, body }),
    get: (path, q) => call('fetch', { path: path + query(q), method: 'GET' }).then(asked),
    post: (path, body) => call('fetch', { path, method: 'POST', body: body || {} }).then(asked),
    // A route that keeps talking: the backend answers with ctx.stream(res), and each thing it sends comes to
    // `fn` as it is sent. It is a POST (it carries the body, and the browser's Origin). → { close(), done }:
    // `done` resolves once it is over, with { ok, status, error }; it never rejects.
    stream(path, body, fn) {
      const sid = ++seq;
      let end;
      const done = new Promise((ok) => { end = ok; });
      streams.set(sid, { fn: typeof fn === 'function' ? fn : () => {}, end });
      call('stream', { sid, path, body: body || {} }).catch((e) => { if (streams.delete(sid)) end({ ok: false, status: e.status || 0, error: e.message }); });
      return { done, close() { if (streams.delete(sid)) { end({ ok: true, status: 0, error: null }); call('stream.close', { sid }).catch(() => {}); } } };
    },
    openPane: (view, params, opts) => call('openPane', { view, params: params || {}, ...(opts || {}) }),
    setPane: (to) => {
      if (to && to.params && typeof to.params === 'object') A.params = Object.fromEntries(Object.entries(to.params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
      return call('setPane', to || {});
    },
    // An address, opened the way the app opens one: as a view in a pane when a plugin that is on takes it
    // (→ true). When none does (→ false) nothing happened, and the view opens it itself.
    openLink: (url) => call('openLink', { url: String(url) }),
    url,
    toast: (text) => call('toast', { text: String(text) }),
    store: { get: (key) => call('store.get', { key }), set: (key, value) => call('store.set', { key, value }) },
    file: { read: () => call('file.read', {}), write: (text, version, force) => call('file.write', { text, version, force: !!force }) },
    sendToConversation: (text) => call('sendToConversation', { text: String(text) }),
    notifyAgent: (text) => call('notifyAgent', { text: String(text) }),
    // The device, through the app's page (docs/plugins.md, "Device permissions"): each needs its name in the
    // view's `permissions`. The position comes as `position` events, only while this pane is the one showing.
    position: { start: (o) => call('position.start', { high: !o || o.highAccuracy !== false }), stop: () => call('position.stop', {}) },
    wakeLock: { request: () => call('wakeLock.request', {}), release: () => call('wakeLock.release', {}) },
    say: (text) => call('say', { text: String(text) }),
    // The camera, as still pictures (`frame` events) while this pane is the one showing. No sound, no film.
    camera: { start: (o) => call('camera.start', { facing: o && o.facing, size: o && o.size, every: o && o.every, quality: o && o.quality }), stop: () => call('camera.stop', {}) },
    // The text on the device's clipboard, for a paste: call it from the press that asks for it. Throws when the
    // browser or the user refuses (status 403) or a page is given no clipboard at all (501).
    clipboard: { read: () => call('clipboard.read', {}) },
  });
  // A link in the view to an address a plugin takes opens as that plugin's view. Cmd or Ctrl+click, a link
  // inside [data-outside] and a click the view already dealt with are left alone.
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !taken.length) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.closest('[data-outside]') || !/^https?:\/\//i.test(a.href) || !taken.some((re) => re.test(a.href))) return;
    e.preventDefault();
    call('openLink', { url: a.href }).catch(() => {});
  });
  A.ready = call('hello', {}).then((info) => { take(info); return info; });
  A.ready.catch(() => {});
  window.aimeros = A;
})();
