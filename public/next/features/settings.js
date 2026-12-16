// Settings: a full screen the user goes into, changes things and leaves. Sections in a left nav on wide screens;
// on a phone a list that pushes into a section. A scope switch on top picks "All spaces" or the current space.
// It has its own history entries (one, plus one for a phone's section), so back and a back swipe close it.
// Each section mounts into a box; a section is drawn again only when its own signature changes, so a half-typed
// field survives the state pushes. Styles: css/settings.css.
import { mountVoiceSettings } from './voice-settings.js';
import { voiceFor } from './voice.js';
import { mountNotifySettings, registerPush, trackPush, globalPush } from './notify-settings.js';
import { mountSoundSettings } from './sound-settings.js';
import { row, group, source, note } from './settings-kit.js';

const NARROW = '(max-width: 639px)';

export function mount(AM) {
  const { esc, icon, themes, themeVars } = AM.ui;
  registerPush();
  trackPush(AM);
  const narrow = () => matchMedia(NARROW).matches;
  let el = null, scope = 'global', section = null, depth = 0, pageSig = null, shellSig = null, picker = null;
  const isOpen = () => !!(el && el.isConnected);

  const SECTIONS = [
    { id: 'appearance', label: 'Appearance', icon: 'palette', scoped: true,
      over: (sp) => !!sp.theme, sig: (space) => [AM.state.theme, space && space.theme], mount: appearance },
    { id: 'voice', label: 'Voice', icon: 'mic', scoped: true,
      over: (sp) => !!(sp.voice && Object.keys(sp.voice).length), sig: (space) => [space && space.voice, voiceFor(space)],
      mount: (box, space) => { box.innerHTML = '<form id="voice"></form>'; mountVoiceSettings(AM, box.firstChild, space); } },
    // The devices are global and redraw themselves; a space has only its push switch.
    { id: 'notify', label: 'Notifications', icon: 'bell', scoped: true,
      over: (sp) => !!(sp.push && sp.push.on != null), sig: (space) => [space && space.push, globalPush()],
      mount: (box, space) => { box.innerHTML = '<div id="notify"></div>'; mountNotifySettings(AM, box.firstChild, space); } },
    { id: 'sounds', label: 'Sounds', icon: 'volume', scoped: true,
      over: (sp) => !!sp.sounds, sig: (space) => [space && space.sounds, AM.sounds.global],
      mount: (box, space) => { box.innerHTML = '<div id="sounds"></div>'; mountSoundSettings(AM, box.firstChild, space); } },
    // Device-wide too: what the browser extension's content script says about itself on this page.
    { id: 'extension', label: 'Extension', icon: 'puzzle', scoped: false, over: () => false, sig: () => [ext.seen, ext.version, ext.unlocked, ext.latest],
      mount: extension },
  ];

  // ---------- the theme: a compact dropdown that previews on the whole window as the pointer or arrows move ----------
  const paint = (k) => {
    const r = document.documentElement;
    for (const d of themeVars(k).split(';')) { const i = d.indexOf(':'); r.style.setProperty(d.slice(0, i), d.slice(i + 1)); }
  };
  const restore = () => paint(AM.ui.theme().key);
  const globalKey = () => (themes[AM.state.theme] ? AM.state.theme : 'aimeros');

  function appearance(box, space) {
    const g = globalKey();
    const cur = space ? (space.theme || '') : g;
    const name = (k) => (k ? (themes[k] || themes.aimeros).name : `Same as global · ${themes[g].name}`);
    const sw = (k) => `<i class="sw" style="${themeVars(k || g)}"></i>`;
    const keys = (space ? [''] : []).concat(Object.keys(themes));
    const list = keys.map((k) => `<div role="option" class="topt" data-theme="${esc(k)}" aria-selected="${k === cur}">${sw(k)}<span>${esc(name(k))}</span>${icon('check', 'ck')}</div>`).join('');
    box.innerHTML = group(row('Theme',
      `<div class="tpick"><button type="button" class="tbtn" aria-haspopup="listbox" aria-expanded="false">${sw(cur)}<span>${esc(name(cur))}</span>${icon('chevdown')}</button><div class="tlist" role="listbox" tabindex="-1" hidden>${list}</div></div>`,
      { sub: space ? source(space, !!space.theme, 'theme') : note('The window, and every space without a theme of its own.') }));
    const btn = box.querySelector('.tbtn'), lst = box.querySelector('.tlist'), opts = [...lst.children];
    let at = -1;
    const shown = () => !lst.hidden;
    const set = (i) => {
      at = Math.max(0, Math.min(opts.length - 1, i));
      opts.forEach((o, j) => o.classList.toggle('act', j === at));
      opts[at].scrollIntoView({ block: 'nearest' });
      paint(opts[at].dataset.theme || g);
    };
    const show = () => {
      lst.hidden = false; btn.setAttribute('aria-expanded', 'true');
      set(Math.max(0, keys.indexOf(cur)));
      lst.focus({ preventScroll: true });
    };
    const hide = (keep) => { lst.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (!keep) restore(); };
    const commit = (k) => {
      hide(true);
      if (k === cur) return restore();
      opts.forEach((o) => o.setAttribute('aria-selected', String(o.dataset.theme === k)));
      btn.innerHTML = `${sw(k)}<span>${esc(name(k))}</span>${icon('chevdown')}`;
      btn.focus({ preventScroll: true });
      // The window keeps the preview until the state push brings the saved theme back through core.
      const p = space ? AM.api('/api/space/theme', { space: space.id, theme: k || null }) : AM.api('/api/theme', { theme: k });
      p.catch(() => { restore(); draw(true); });
    };
    btn.onclick = () => (shown() ? hide() : show());
    btn.onkeydown = (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } };
    lst.onpointermove = (e) => { const o = e.target.closest('.topt'); if (o) { const i = opts.indexOf(o); if (i !== at) set(i); } };
    lst.onclick = (e) => { const o = e.target.closest('.topt'); if (o) commit(o.dataset.theme); };
    lst.onkeydown = (e) => {
      const k = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -999, End: 999 }[e.key];
      if (k) { e.preventDefault(); set(at + k); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); commit(opts[at].dataset.theme); } else if (e.key === 'Tab') hide();
    };
    picker = { shown, hide, el: box.querySelector('.tpick') };
  }

  // ---------- the browser extension (extension/README.md): it answers a hello with its version and unlocked domains ----------
  // Not detected: a download of the server's extension/ as a zip and the steps to load it. Older than the server's: the same
  // download and how to replace it. The browser may sit on another machine, so the zip, not the folder, is the way in.
  const ext = { seen: false, version: '', unlocked: [], latest: '' };
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.aimeros !== 'ext' || m.type !== 'state') return;
    Object.assign(ext, { seen: true, version: String(m.version || ''), unlocked: Array.isArray(m.unlocked) ? m.unlocked.map(String) : [] });
    draw();
  });
  const older = (a, b) => {
    const p = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
    const x = p(a), y = p(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
    return false;
  };
  function extension(box) {
    window.postMessage({ aimeros: 'page', type: 'hello' }, location.origin);
    if (!ext.latest) AM.get('/api/extension').then((r) => { if (r && r.version) { ext.latest = String(r.version); draw(); } }).catch(() => {});
    const stale = ext.seen && ext.version && ext.latest && older(ext.version, ext.latest);
    const dl = `<a class="btn pri" id="ext-dl" href="/api/extension.zip" download>${icon('download')}Download extension (.zip)</a>`;
    const where = `<span class="ecode"><code>chrome://extensions</code><button type="button" class="btn ic" data-copy-ext title="Copy" aria-label="Copy chrome://extensions">${icon('copy')}</button></span>`;
    const steps = (update) => `<ol class="esteps">${update ? `
      <li>Unzip it and put its files in place of the old extension folder's.</li>
      <li>Open ${where} and click ↻ on aimeros.</li>
      <li>Reload this page.</li>` : `
      <li>Unzip it.</li>
      <li>Open ${where} (paste it in the address bar) and turn on <b>Developer mode</b>.</li>
      <li><b>Load unpacked</b> → the unzipped <code>aimeros-extension-${esc(ext.latest || '…')}</code> folder.</li>
      <li>In the extension's <b>Options</b>, enter <code>${esc(location.origin)}</code> and press <b>Connect</b>.</li>
      <li>Reload this page.</li>`}</ol>`;
    const status = ext.seen ? `Connected${ext.version ? ` · v${esc(ext.version)}` : ''}` : 'Not detected';
    const list = ext.unlocked.length ? ext.unlocked.map((d) => row(esc(d), '')).join('') : row('None yet', '', { sub: note('A site that refuses to be framed offers "Unlock" in its pane.') });
    box.innerHTML = `<div id="extension">${group(row('Status', `<span class="estat${ext.seen ? ' on' : ''}">${status}</span>`,
      { sub: note(ext.seen ? 'The aimeros extension is running in this browser.' : 'Works in Chrome, Edge, Brave and other Chromium browsers.') }))}
      ${stale ? group(row(`<span class="eupd">Update available: v${esc(ext.version)} → v${esc(ext.latest)}</span>`, dl, { sub: steps(true) }), { title: 'Update' }) : ''}
      ${!ext.seen ? group(row('Install in this browser', dl, { sub: steps(false) })) : ''}
      ${ext.seen ? group(list, { title: 'Unlocked domains' }) : ''}</div>`;
    const cp = box.querySelector('[data-copy-ext]');
    if (cp) cp.onclick = () => navigator.clipboard.writeText('chrome://extensions').then(() => { cp.innerHTML = icon('check'); }, () => {});
  }

  // ---------- drawing ----------
  function draw(force) {
    if (!isOpen()) return;
    const sp = AM.space();
    if (!sp) scope = 'global'; // a terminal in no space has only the global settings
    // In space scope the nav holds only the sections a space can override.
    const shown = SECTIONS.filter((s) => scope !== 'space' || s.scoped);
    if (section && !shown.some((s) => s.id === section)) section = narrow() ? null : shown[0].id;
    if (!narrow() && !section) section = shown[0].id;
    const sec = SECTIONS.find((s) => s.id === section) || null;
    el.dataset.view = narrow() ? (sec ? 'section' : 'list') : 'split';
    const space = scope === 'space' && sec && sec.scoped ? sp : null;

    const shell = JSON.stringify([el.dataset.view, section, scope, sp && sp.id, sp && sp.name, sp && SECTIONS.map((s) => s.over(sp))]);
    if (force || shell !== shellSig) {
      shellSig = shell;
      el.querySelector('.stitle').textContent = narrow() && sec ? sec.label : 'Settings';
      const seg = el.querySelector('.sscope');
      seg.hidden = !sp || (sec && !sec.scoped);
      seg.innerHTML = sp ? `<button type="button" data-scope="global" class="${scope === 'global' ? 'on' : ''}">All spaces</button><button type="button" data-scope="space" class="${scope === 'space' ? 'on' : ''}">${esc(sp.name)}</button>` : '';
      el.querySelector('.snav').innerHTML = shown.map((s) => `<button type="button" data-section="${s.id}" class="${s.id === section ? 'on' : ''}">${icon(s.icon, 'si')}<span class="grow">${s.label}</span>${scope === 'space' && sp && s.over(sp) ? '<i class="odot" title="This space overrides"></i>' : ''}${icon('chev', 'sch')}</button>`).join('');
    }

    const page = el.querySelector('.spage');
    if (!sec) { pageSig = null; page.innerHTML = ''; return; }
    const next = JSON.stringify([section, scope, sp && sp.id, sec.sig(space)]);
    if (!force && next === pageSig) return;
    const same = pageSig && JSON.parse(pageSig)[0] === section;
    pageSig = next;
    const top = same ? page.scrollTop : 0;
    if (picker && picker.shown()) picker.hide();
    picker = null;
    page.innerHTML = `<div class="sinner" data-sec="${sec.id}">${sec.scoped && space ? `<p class="sintro">Changes here apply to <b>${esc(space.name)}</b> only. The rest follows All spaces.</p>` : ''}<div class="sbox"></div></div>`;
    sec.mount(page.querySelector('.sbox'), space);
    page.scrollTop = top;
  }

  // ---------- open, sections, close: each step that a back gesture should undo is a history entry ----------
  function open(want) {
    if (isOpen()) { if (want === 'space' && AM.space()) scope = 'space'; return draw(); }
    AM.ui.closeOverlays();
    scope = want === 'space' && AM.space() ? 'space' : 'global';
    section = narrow() ? null : SECTIONS[0].id;
    pageSig = shellSig = null;
    el = document.createElement('div');
    el.id = 'settings';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Settings');
    el.innerHTML = `<header class="shead"><button type="button" class="ib sm sback" data-back aria-label="Back">${icon('left')}</button><span class="stitle grow"></span><div class="sscope seg"></div><button type="button" class="ib sm" data-dismiss aria-label="Close">${icon('x')}</button></header>
      <div class="sbody"><nav class="snav" aria-label="Sections"></nav><div class="spage"></div></div>`;
    el.onclick = click;
    document.getElementById('overlays').appendChild(el);
    history.pushState({ amSettings: 1 }, '');
    depth = 1;
    draw(true);
    if (!narrow()) el.querySelector('[data-dismiss]').focus({ preventScroll: true });
  }

  function go(id) {
    if (id === section && !narrow()) return;
    section = id;
    if (narrow() && depth === 1) { history.pushState({ amSettings: 2, section: id }, ''); depth = 2; }
    draw();
  }

  function back() {
    if (depth === 2) return history.back(); // popstate draws the list
    section = null;
    draw();
  }

  function teardown() {
    if (picker && picker.shown()) picker.hide();
    picker = null;
    if (el) el.remove();
    el = null; depth = 0;
    restore();
  }

  function close() {
    if (!isOpen()) return;
    const n = depth;
    teardown();
    if (n) history.go(-n);
  }

  function click(e) {
    if (e.target.closest('[data-dismiss]')) return close();
    if (e.target.closest('[data-back]')) return back();
    if (picker && picker.shown() && !e.target.closest('.tpick')) picker.hide();
    const s = e.target.closest('.snav [data-section]');
    if (s) return go(s.dataset.section);
    const sc = e.target.closest('[data-scope]');
    if (sc && sc.dataset.scope !== scope) { scope = sc.dataset.scope; draw(); }
    if (e.target.closest('[data-unset="theme"]')) AM.api('/api/space/theme', { space: AM.sel.space, theme: null }).catch(() => {});
  }

  window.addEventListener('popstate', () => {
    if (!isOpen()) return;
    const st = history.state;
    if (st && st.amSettings === 2) { depth = 2; section = st.section; draw(); }
    else if (st && st.amSettings === 1) { depth = 1; if (narrow()) section = null; draw(); }
    else { depth = 0; teardown(); }
  });
  // A hash push while open (a notification's tap) moved on: leave the entries where they are.
  window.addEventListener('hashchange', () => { if (isOpen()) { depth = 0; teardown(); } });
  // Capture, so the theme list takes its own Escape and layout's handler sees it was used.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen()) return;
    e.preventDefault();
    if (picker && picker.shown()) { e.stopPropagation(); picker.hide(); el.querySelector('.tbtn').focus(); return; }
    close();
  }, true);
  matchMedia(NARROW).addEventListener('change', () => {
    if (!isOpen()) return;
    if (narrow() && depth === 1) section = null;
    draw(true);
  });

  AM.on('settings.open', open);
  AM.on('voice', () => draw());
  AM.on('live', (m) => { if (m.type === 'settings') setTimeout(() => draw()); }); // after sounds.js took it
  AM.on('state', () => { if (isOpen() && !(picker && picker.shown())) restore(); draw(); });
  AM.on('select', () => draw());
}
