// Plugins in the page (docs/plugins.md, lib/plugins.js). Three things:
//  - a plugin's view in a pane: a sandboxed iframe on /plugins/<id>/<entry>, which features/panes.js asks for
//    through AM.plugins (shape, fill, addr, launchers, fileChanged);
//  - the bridge: the view's postMessage requests (aimeros-plugin.js), answered here for the plugin that pane
//    belongs to and for no other. The frame has an opaque origin, so this is all it can ask of the app;
//  - Settings → Plugins (mountPluginSettings): every plugin found, its switch, its status and its settings form.
// The enabled plugins ride on the state (AM.state.plugins), so a switch thrown anywhere redraws every page.
import { row, group, note } from './settings-kit.js';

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

  function themeFor() {
    const t = AM.ui.theme(), vars = {};
    for (const d of AM.ui.themeVars(t.key).split(';')) { const i = d.indexOf(':'); if (d.startsWith('--')) vars[d.slice(0, i)] = d.slice(i + 1); }
    return { key: t.key, name: t.name, light: !!t.light, vars };
  }
  const shown = (frame) => { const n = frame.closest('.pane'); return !document.hidden && !!n && n.classList.contains('on') && frame.getClientRects().length > 0; };

  // ---------- what features/panes.js asks ----------
  AM.plugins = {
    list: enabled, find, parseTarget, formatTarget,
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
      const src = `/plugins/${hit.t.id}/${hit.v.entry.split('/').map(encodeURIComponent).join('/')}${hit.t.query ? '?' + hit.t.query : ''}`;
      n.innerHTML = `<iframe class="plframe" sandbox="${SANDBOX}" src="${esc(src)}" title="${esc(p.title)}" referrerpolicy="no-referrer"></iframe>`;
    },
    // The address line: the plugin, the target, reload, and the page the view says it stands for.
    addr(p) {
      const hit = viewOf(p), link = links.get(p.id);
      const text = String(p.url || '').replace(/^plugin:/, '');
      return `<div class="src" title="${esc(p.url)}">${icon('plug')}<span><bdi dir="ltr">${hit ? `<b>${esc(hit.pl.name)}</b> · ` : ''}${esc(text)}</bdi></span></div><button class="ib sm" data-reload="${esc(p.id)}" aria-label="Reload">${icon('reload')}</button>${link ? `<a class="ib sm" data-popout href="${esc(link)}" target="_blank" rel="noopener" aria-label="Open in browser">${icon('ext')}</a>` : ''}`;
    },
    // Views a plugin offers in the + of the panes.
    launchers() {
      const out = [];
      for (const pl of enabled()) if (!pl.error) for (const [name, v] of Object.entries(pl.views)) if (v.launcher && !v.file) out.push({ target: formatTarget(pl.id, name), title: v.title, blurb: v.description || pl.name, icon: v.icon || 'plug' });
      return out;
    },
    // The file behind a bound view changed on disk: the view reads it again, the frame stays.
    fileChanged(n) { const f = n && n.querySelector('iframe.plframe'); if (f) post(f, { event: 'file', data: {} }); },
    reload(id) { for (const f of frames()) { const hit = findPane(f.closest('.pane').dataset.pane); const t = hit && parseTarget(hit.pane.url); if (t && t.id === id) f.src = f.getAttribute('src'); } },
  };

  // ---------- the bridge ----------
  const storeOf = (id) => { try { const v = JSON.parse(localStorage.getItem(`aimeros.plugin.${id}`) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  async function handle(m, { pane, space, hit, frame }) {
    const id = hit.pl.id;
    switch (m.type) {
      case 'hello':
        return {
          plugin: { id, name: hit.pl.name, version: hit.pl.version }, view: hit.t.view, params: hit.t.params, settings: hit.pl.settings,
          theme: themeFor(), space: { id: space.id, name: space.name, folder: space.folder || '' },
          pane: { id: pane.id, title: pane.title, file: pane.path || null }, phone: isPhone(), visible: shown(frame),
        };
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
  const seen = new WeakMap(); // frame -> the last `visible` it was told
  function tellVisible() {
    for (const f of frames()) { const v = shown(f); if (seen.get(f) !== v) { seen.set(f, v); post(f, { event: 'visible', data: v }); } }
  }
  const soon = () => setTimeout(tellVisible, 0); // after panes.js drew
  let lastSettings = '';
  AM.on('state', () => {
    soon();
    for (const id of links.keys()) if (!findPane(id)) links.delete(id);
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
// The section draws itself: Settings mounts it once, and it redraws in place when the list changes, so a field
// the user is typing in keeps its text and the caret.
let data = null, asking = false, again = false, live = null, wired = false, lastOn = '';
const redraw = () => { if (live && live.box.isConnected) live.draw(); };
async function refresh(AM) {
  if (asking) { again = true; return; }
  asking = true;
  try {
    const r = await send('GET', '/api/plugins?health=1');
    if (JSON.stringify(r) !== JSON.stringify(data)) { data = r; redraw(); AM.emit('plugins'); }
  } catch {} finally { asking = false; if (again) { again = false; refresh(AM); } }
}
const SOURCE = { builtin: 'Built in', example: 'Example', user: 'Yours' };

export function mountPluginSettings(AM, box) {
  const { esc, toast } = AM.ui;
  const field = (p, k, s) => {
    const at = `data-plugin-set="${esc(p.id)}" data-key="${esc(k)}" aria-label="${esc(s.label)}"`;
    const v = p.values[k];
    if (s.type === 'boolean') return `<input type="checkbox" class="tog" ${at}${v ? ' checked' : ''}>`;
    if (s.type === 'select') return `<select ${at}>${s.options.map((o) => `<option value="${esc(o.value)}"${o.value === v ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    if (s.type === 'number') return `<input type="number" step="any" ${at} value="${esc(String(v))}">`;
    // A secret never comes back from the server: the field is empty, and says whether one is kept.
    if (s.secret) return `<input type="password" autocomplete="off" ${at} placeholder="${p.secrets[k] ? '•••••••• kept on the server' : 'Not set'}">${p.secrets[k] ? `<button type="button" class="btn" data-plugin-clear="${esc(p.id)}" data-key="${esc(k)}">Clear</button>` : ''}`;
    return `<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" ${at} value="${esc(v)}" placeholder="${esc(s.placeholder || '')}">`;
  };
  function card(p) {
    const broken = p.status === 'error';
    const stat = broken ? '<span class="pstat bad">Error</span>' : p.enabled ? '<span class="pstat on">Enabled</span>' : '<span class="pstat">Off</span>';
    // A plugin that cannot load can still be turned off.
    const toggle = `<input type="checkbox" class="tog" data-plugin-on="${esc(p.id)}" data-source="${esc(p.source)}" data-backend="${p.backend ? 1 : ''}" aria-label="Enable ${esc(p.name)}"${p.enabled ? ' checked' : ''}${broken && !p.enabled ? ' disabled' : ''}>`;
    let rows = row(`${esc(p.name)} <span class="pver">${p.version ? `v${esc(p.version)} · ` : ''}${SOURCE[p.source] || esc(p.source)}</span>`, stat + toggle, { sub: note(esc(p.description || '')), cls: 'phead' });
    if (p.error) rows += row('Problem', '', { sub: `<small class="perr">${esc(p.error)}</small>`, cls: 'pwide' });
    if (p.health) rows += row('Status', `<span class="estat ${p.health.ok ? 'on' : 'pbad'}" data-plugin-health>${esc(p.health.text)}</span>`, { sub: p.health.hint ? `<small>Run <code>${esc(p.health.hint)}</code> on the machine that runs AimerOS.</small>` : '' });
    if (!broken) for (const [k, s] of Object.entries(p.settings)) rows += row(esc(s.label), field(p, k, s), { sub: s.description ? note(esc(s.description)) : '', cls: 'pset' });
    if (p.enabled && !broken && p.cli) {
      rows += row('Commands', '', { sub: `<ul class="pcmds">${Object.values(p.cli.verbs).map((v) => `<li><code>${esc(v.usage)}</code>${v.description ? ` <small>${esc(v.description)}</small>` : ''}</li>`).join('')}</ul>`, cls: 'pwide' });
    }
    rows += row('Folder', p.enabled ? `<button type="button" class="btn" data-plugin-reload="${esc(p.id)}" title="Read the plugin's files again">Reload</button>` : '', { sub: `<small><code>${esc(p.dir)}</code></small>` });
    return `<div class="pcard" data-plugin="${esc(p.id)}" data-status="${esc(p.status)}">${group(rows)}</div>`;
  }
  const TYPED = /^(text|password|number)$/;
  function draw() {
    if (!data) { box.innerHTML = '<div id="plugins"><p class="sintro">Looking for plugins…</p></div>'; return; }
    const a = document.activeElement;
    const keep = a && box.contains(a) && a.dataset.pluginSet && TYPED.test(a.type)
      ? { sel: `[data-plugin-set="${CSS.escape(a.dataset.pluginSet)}"][data-key="${CSS.escape(a.dataset.key)}"]`, value: a.value, from: a.selectionStart, to: a.selectionEnd } : null;
    drawing = true; // taking the focused field away can fire focusout: that is not the user leaving it
    box.innerHTML = `<div id="plugins"><p class="sintro">Plugins add views, commands and server routes. They are folders on the machine that runs AimerOS: the built-in ones ship with it, yours live in <code>${esc(data.dir)}</code>, and nothing is downloaded. <b>An enabled plugin's backend runs on that machine as you</b>, so turn on only what you trust. To make one, ask an agent: the guide is <code>docs/plugins.md</code>.</p>
      ${data.plugins.map(card).join('') || '<p class="enote">No plugin found.</p>'}</div>`;
    drawing = false;
    const n = keep && box.querySelector(keep.sel);
    if (n) { n.value = keep.value; n.focus({ preventScroll: true }); try { n.setSelectionRange(keep.from, keep.to); } catch {} }
  }
  const act = (p) => p.then(() => refresh(AM), (e) => { toast(e.message || 'Could not save'); draw(); });
  box.onchange = (e) => {
    const t = e.target;
    if (t.dataset.pluginOn) {
      // The built-in ones are AimerOS's own code; a folder of the user's with a backend is a program to trust.
      if (t.checked && t.dataset.source === 'user' && t.dataset.backend && !confirm(`Enable ${t.dataset.pluginOn}?\n\nIts backend is code that will run on the machine that runs AimerOS, as you. Enable it only if you trust where it came from.`)) { t.checked = false; return; }
      return act(send('POST', '/api/plugin/enable', { id: t.dataset.pluginOn, on: t.checked }));
    }
    if (t.dataset.pluginSet && !TYPED.test(t.type)) save(t, t.type === 'checkbox' ? t.checked : t.value);
  };
  const save = (t, value) => act(send('PATCH', '/api/plugin/settings', { id: t.dataset.pluginSet, settings: { [t.dataset.key]: value } }).then(() => toast('Saved')));
  // A typed field is saved when the user leaves it or presses Enter, if it differs from what the server has
  // (its `value` attribute). Not on `change`: a field put back after a redraw would not fire it.
  let drawing = false;
  const typed = (t) => {
    if (drawing || !t || !t.dataset || !t.dataset.pluginSet || !TYPED.test(t.type) || t.value === t.defaultValue) return;
    if (t.type === 'password' && !t.value) return;
    t.defaultValue = t.value;
    save(t, t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value);
  };
  box.addEventListener('focusout', (e) => typed(e.target));
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) typed(e.target); };
  box.onclick = (e) => {
    const r = e.target.closest('[data-plugin-reload]');
    if (r) return act(send('POST', '/api/plugin/reload', { id: r.dataset.pluginReload }).then(() => { AM.plugins.reload(r.dataset.pluginReload); toast('Reloaded'); }));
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
