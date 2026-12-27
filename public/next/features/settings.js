// Settings: a full screen the user goes into, changes things and leaves. Sections in a left nav on wide screens;
// on a phone a list that pushes into a section. A scope switch on top picks "All spaces" or the current space.
// It has its own history entries (one, plus one for a phone's section, plus one for a page inside a section: a
// plugin's), so back and a back swipe step out of it.
// Each section mounts into a box; a section is drawn again only when its own signature changes, so a half-typed
// field survives the state pushes. Styles: css/settings.css.
import { mountVoiceSettings } from './voice-settings.js';
import { voiceFor } from './voice.js';
import { mountNotifySettings, registerPush, trackPush, globalPush } from './notify-settings.js';
import { mountSoundSettings } from './sound-settings.js';
import { mountKeySettings, stopKeyCapture } from './keys-settings.js';
import { row, group, source, note } from './settings-kit.js';
import { mountPluginSettings } from './plugins.js';
import { mountDeviceSettings, watchDevices } from './device-settings.js';

const NARROW = '(max-width: 639px)';

export function mount(AM) {
  const { esc, icon, themes, themeVars } = AM.ui;
  registerPush();
  trackPush(AM);
  watchDevices(AM);
  const narrow = () => matchMedia(NARROW).matches;
  let el = null, scope = 'global', section = null, depth = 0, pageSig = null, shellSig = null, picker = null;
  const isOpen = () => !!(el && el.isConnected);
  // A page inside a section (Plugins: one plugin's own). The section draws it and says its title; here it is one
  // more history entry, so back leads to the section's list, on a phone and on a desk alike.
  let sub = null, subTitle = '', leaving = false, wanted = null;
  const nav = {
    sub: () => sub,
    into(id, title) {
      if (!isOpen() || !section || sub === id) return;
      const st = { amSettings: sub ? depth : depth + 1, section, sub: id };
      if (sub) history.replaceState(st, ''); else { history.pushState(st, ''); depth++; }
      sub = id; subTitle = title || '';
      draw();
    },
    back() { if (sub && !leaving) { leaving = true; history.back(); } }, // popstate draws
    title(t) { if (sub && t !== subTitle) { subTitle = t; draw(); } },
    changed: null, // the section's: called when a back took the page away
  };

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
    // This device's own (AM.keys, localStorage), so global only. Push-to-talk's row says when dictation is not set up.
    { id: 'keyboard', label: 'Keyboard', icon: 'keyboard', scoped: false, over: () => false, sig: () => [AM.keys.rev(), !!voiceFor(AM.space()).stt.url],
      mount: (box) => mountKeySettings(AM, box) },
    // Global only: the plugins found on the server, their switches and settings (features/plugins.js).
    { id: 'plugins', label: 'Plugins', icon: 'plug', scoped: false, over: () => false, sig: () => 0, // it redraws itself, in place
      mount: (box) => mountPluginSettings(AM, box, nav) },
    // Global only: the devices paired with this AimerOS, and a code for one more (features/device-settings.js).
    { id: 'devices', label: 'Devices', icon: 'devices', scoped: false, over: () => false, sig: () => 0, // it redraws itself
      mount: (box) => mountDeviceSettings(AM, box) },
    // Global only: the extension's settings kept on the server, and what its content script says about itself on this page.
    { id: 'extension', label: 'Extension', icon: 'puzzle', scoped: false, over: () => false, sig: () => [ext, shared],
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
      { sub: space ? source(space, !!space.theme, 'theme') : note('The window, and every space without a theme of its own.') })) + textSize();
    wireTextSize(box);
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

  // ---------- the text size: this device's own (AM.ui.textScale), in either scope ----------
  // The whole window follows the slider as it moves, the sample line with it. The row is drawn once and then
  // kept current in place (showTextSize), so a state push or another tab's change never takes the thumb away.
  const pct = (n) => Math.round(n * 100);
  function textSize() {
    const { min, max, step } = AM.ui.textScales, n = AM.ui.textScale();
    return group(row('Text size', `<output class="tsval" for="textsize"></output><button type="button" class="btn" data-ts-reset>Default</button>`,
      { sub: note('On this device: a phone and a computer each keep their own size.') })
      + `<div class="srow tsrow"><span class="tsa" aria-hidden="true">A</span><input type="range" id="textsize" min="${pct(min)}" max="${pct(max)}" step="${pct(step)}" value="${pct(n)}" aria-label="Text size"><span class="tsa big" aria-hidden="true">A</span></div>`
      + '<div class="srow tsrow"><p class="tsample">The quick brown fox jumps over the lazy dog.</p></div>', { title: 'Text' });
  }
  function showTextSize() {
    const range = el && el.querySelector('#textsize');
    if (!range) return;
    const n = AM.ui.textScale();
    if (Number(range.value) !== pct(n)) range.value = pct(n);
    range.setAttribute('aria-valuetext', `${pct(n)}%`);
    el.querySelector('.tsval').textContent = `${pct(n)}%`;
    el.querySelector('[data-ts-reset]').disabled = n === 1;
  }
  function wireTextSize(box) {
    box.querySelector('#textsize').oninput = (e) => AM.ui.setTextScale(e.target.value / 100);
    box.querySelector('[data-ts-reset]').onclick = () => AM.ui.setTextScale(1);
    showTextSize();
  }
  AM.on('textScale', showTextSize);

  // ---------- the browser extension (extension/README.md) ----------
  // Two sources. The server's settings (`settings.extension`, global: lib/extension-settings.js) are the sites on or
  // off and the unlocked domains, the same for every connected browser, so they show whether or not this browser has
  // the extension. And what the extension's content script says on this page: `state` when this address is the one
  // it is connected to (its version, its shortcuts), `present` when it is installed but connected elsewhere or
  // nowhere. Then "Connect this browser" asks it, and the extension asks the user in a tab of its own.
  // Not detected: a download of the server's extension/ as a zip and the steps to load it. Older than the server's: the same
  // download and how to replace it. The browser may sit on another machine, so the zip, not the folder, is the way in.
  const SITES = [
    ['slack', 'Slack', "The button in a message's toolbar; the author, link and channel of a selection"],
    ['whatsapp', 'WhatsApp', 'The button beside a message; the sender, chat and time of a selection'],
    ['github', 'GitHub', 'The button on a comment; the author and link of a comment, the file and lines of code'],
  ];
  const KEYS = [['send', 'Send to AimerOS', 'The selection, or the page'], ['read', 'Read aloud', 'Again, or <kbd>Esc</kbd>, stops']];
  const ext = { seen: false, present: false, version: '', shortcuts: [], latest: '', asked: false };
  const say = (type) => window.postMessage({ aimeros: 'page', type }, location.origin);
  const sharedOf = (e) => ({ sites: Object.fromEntries(SITES.map(([k]) => [k, !(e && e.sites && e.sites[k] === false)])), unlocked: e && Array.isArray(e.unlocked) ? e.unlocked.map(String) : [] });
  let shared = sharedOf(null), sharedSig = null;
  // The settings as the server has them now. When they changed, the extension in this browser is told to read them
  // at once (it reads them by itself too, but only once a minute).
  function takeShared(settings, live) {
    if (!settings) return;
    shared = sharedOf(settings.extension);
    const sig = JSON.stringify(shared);
    if (live && sharedSig !== null && sig !== sharedSig) say('sync');
    sharedSig = sig;
    draw();
  }
  AM.get('/api/settings').then((r) => { if (sharedSig === null) takeShared(r); }).catch(() => {});
  AM.on('live', (m) => { if (m.type === 'settings') takeShared(m.settings, true); });
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.aimeros !== 'ext') return;
    if (m.type === 'state') Object.assign(ext, { seen: true, present: true, asked: false, version: String(m.version || ''), shortcuts: Array.isArray(m.shortcuts) ? m.shortcuts : [] });
    else if (m.type === 'present') Object.assign(ext, { seen: false, present: true, version: String(m.version || '') });
    else if (m.type === 'connecting') { ext.asked = !!m.ok; if (!m.ok) AM.ui.toast(`The extension did not open its question: ${m.error || 'try from its Options page'}`); }
    else return;
    draw();
  });
  // Back from chrome://extensions with it just loaded: ask again, no reload needed.
  window.addEventListener('focus', () => { if (isOpen() && section === 'extension' && !ext.seen) say('hello'); });
  const older = (a, b) => {
    const p = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
    const x = p(a), y = p(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
    return false;
  };
  const patchShared = (extension) => fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ extension }) })
    .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not save'); });
  function extension(box) {
    say('hello');
    if (!ext.latest) AM.get('/api/extension').then((r) => { if (r && r.version) { ext.latest = String(r.version); draw(); } }).catch(() => {});
    const stale = ext.present && ext.version && ext.latest && older(ext.version, ext.latest);
    const dl = `<a class="btn pri" id="ext-dl" href="/api/extension.zip" download>${icon('download')}Download extension (.zip)</a>`;
    const copyable = (text) => `<span class="ecode"><code>${text}</code><button type="button" class="btn ic" data-copy-ext="${text}" title="Copy" aria-label="Copy ${text}">${icon('copy')}</button></span>`;
    const where = copyable('chrome://extensions');
    const steps = (update) => `<ol class="esteps">${update ? `
      <li>Unzip it and put its files in place of the old extension folder's.</li>
      <li>Open ${where} and click ↻ on AimerOS.</li>
      <li>Reload this page.</li>` : `
      <li>Unzip it.</li>
      <li>Open ${where} (paste it in the address bar) and turn on <b>Developer mode</b>.</li>
      <li><b>Load unpacked</b> → the unzipped <code>aimeros-extension-${esc(ext.latest || '…')}</code> folder.</li>
      <li>Come back to this page and click <b>Connect this browser</b> (reload the page if it still says Not detected).</li>
      <li>Confirm in the tab the extension opens.</li>`}</ol>`;
    const v = ext.version ? ` · v${esc(ext.version)}` : '';
    const status = ext.seen ? `Connected${v}` : ext.present ? `Installed${v} · not connected` : 'Not detected';
    const statusNote = ext.seen ? 'The AimerOS extension is running in this browser.'
      : ext.present ? (ext.asked ? 'Confirm in the tab the extension opened: it asks whether to connect to this address.'
        : `The extension in this browser is not connected to <code>${esc(location.origin)}</code>. It asks you to confirm in a tab of its own.`)
      : 'Works in Chrome, Edge, Brave and other Chromium browsers.';
    const connect = ext.present && !ext.seen ? `<button type="button" class="btn pri" id="ext-connect">Connect this browser</button>` : '';
    const sites = SITES.map(([k, name, what]) => row(name, `<input type="checkbox" class="tog" data-site="${k}" aria-label="${name}"${shared.sites[k] ? ' checked' : ''}>`, { sub: note(what) })).join('');
    const domains = (shared.unlocked.length
      ? shared.unlocked.map((d) => row(esc(d), `<button type="button" class="btn ic" data-lock="${esc(d)}" title="Lock ${esc(d)} again" aria-label="Remove ${esc(d)}">${icon('x')}</button>`, { cls: 'edom' })).join('')
      : row('None yet', '', { sub: note('Add one here, or press "Unlock" on a site that refuses to open in a pane.') }))
      + `<div class="srow"><form class="eadd" id="ext-add"><input name="domain" placeholder="example.com" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Domain to unlock"><button class="btn" type="submit">Unlock</button></form></div>`;
    const key = (name) => { const k = ext.shortcuts.find((c) => c && c.name === name); return k && k.shortcut ? `<kbd>${esc(k.shortcut)}</kbd>` : '<span class="estat">not set</span>'; };
    const keys = KEYS.map(([k, name, what]) => row(name, key(k), { sub: note(what) })).join('')
      + row('Change them', '', { sub: `<small>Open ${copyable('chrome://extensions/shortcuts')} in this browser. Each browser keeps its own keys.</small>` });
    box.innerHTML = `<div id="extension">${group(row('Status', `<span class="estat${ext.seen ? ' on' : ''}">${status}</span>${connect}`, { sub: `<small>${statusNote}</small>` }))}
      ${stale ? group(row(`<span class="eupd">Update available: v${esc(ext.version)} → v${esc(ext.latest)}</span>`, dl, { sub: steps(true) }), { title: 'Update' }) : ''}
      ${!ext.present ? group(row('Install in this browser', dl, { sub: steps(false) })) : ''}
      ${ext.seen ? '' : `<p class="enote">The settings below are kept in AimerOS and hold in every browser whose extension is connected to it. ${ext.present ? 'The extension in this browser is not connected yet.' : 'The extension is not detected in this browser.'}</p>`}
      <div id="ext-sites">${group(sites, { title: 'Sites' })}<p class="enote">Off: no button there, and a selection is sent as on any other page.</p></div>
      <div id="ext-unlocked">${group(domains, { title: 'Unlocked sites' })}<p class="enote">These open in the browser pane even when they refuse to be framed. A domain covers its subdomains. Sites with a login may look logged out there.</p></div>
      ${ext.seen && ext.shortcuts.length ? `<div id="ext-keys">${group(keys, { title: 'Shortcuts' })}</div>` : ''}</div>`;
    const failed = (e) => { AM.ui.toast(e.message || 'Could not save'); draw(true); };
    box.onclick = (e) => {
      const cp = e.target.closest('[data-copy-ext]');
      if (cp) return navigator.clipboard.writeText(cp.dataset.copyExt).then(() => { cp.innerHTML = icon('check'); }, () => {});
      // The click is what lets the extension act on it: it ignores a request no click made.
      if (e.target.closest('#ext-connect')) return say('connect');
      const lock = e.target.closest('[data-lock]');
      if (lock) { lock.disabled = true; AM.api('/api/extension/lock', { domain: lock.dataset.lock }).catch(() => draw(true)); }
    };
    box.onchange = (e) => {
      const site = e.target.dataset.site;
      if (site) patchShared({ sites: { [site]: e.target.checked } }).catch(failed);
    };
    box.onsubmit = (e) => {
      if (e.target.id !== 'ext-add') return;
      e.preventDefault();
      const field = e.target.elements.domain;
      if (!field.value.trim()) return;
      AM.api('/api/extension/unlock', { domain: field.value }).then(() => { field.value = ''; }, () => {});
    };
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

    const shell = JSON.stringify([el.dataset.view, section, scope, sp && sp.id, sp && sp.name, sp && SECTIONS.map((s) => s.over(sp)), sub, subTitle]);
    if (force || shell !== shellSig) {
      shellSig = shell;
      el.querySelector('.stitle').textContent = narrow() && sec ? (sub && subTitle) || sec.label : 'Settings';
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
  // want: "space" opens on the space's scope; {section} opens on that section.
  function open(want) {
    const to = want && typeof want === 'object' && SECTIONS.some((s) => s.id === want.section) ? want.section : null;
    if (isOpen()) { if (want === 'space' && AM.space()) scope = 'space'; return to ? go(to) : draw(); }
    AM.ui.closeOverlays();
    scope = want === 'space' && AM.space() ? 'space' : 'global';
    section = narrow() ? null : SECTIONS[0].id;
    sub = null; subTitle = ''; leaving = false; wanted = null;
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
    if (to) go(to);
    if (!narrow()) el.querySelector('[data-dismiss]').focus({ preventScroll: true });
  }

  function go(id) {
    if (sub) { wanted = id; return nav.back(); } // out of the page inside first: popstate goes on from there
    if (id === section && !narrow()) return;
    section = id;
    if (narrow() && depth === 1) { history.pushState({ amSettings: 2, section: id }, ''); depth = 2; }
    else if (narrow() && depth === 2) history.replaceState({ amSettings: 2, section: id }, '');
    draw();
  }

  function back() {
    if (sub) return nav.back();
    if (depth === 2) return history.back(); // popstate draws the list
    section = null;
    draw();
  }

  function teardown() {
    stopKeyCapture();
    if (picker && picker.shown()) picker.hide();
    picker = null;
    if (el) el.remove();
    el = null; depth = 0; sub = null; subTitle = ''; leaving = false; wanted = null;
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
    if (!st || !st.amSettings) { depth = 0; teardown(); return; }
    // The entry says where it is: how deep, the section (a phone's, or a page inside one), and that page.
    depth = st.amSettings; leaving = false;
    sub = st.sub || null; if (!sub) subTitle = '';
    if (st.section) section = st.section; else if (narrow()) section = null;
    const to = wanted; wanted = null;
    draw();
    if (nav.changed) nav.changed();
    if (to) go(to);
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
  // /?settings=<section> opens on that section (the extension's options page links to ?settings=extension), once
  // every feature is mounted. The query is dropped at once, so a reload does not open it again.
  const linked = new URLSearchParams(location.search).get('settings');
  if (linked) {
    history.replaceState(history.state, '', location.pathname + location.hash);
    if (SECTIONS.some((s) => s.id === linked)) setTimeout(() => { open(); go(linked); });
  }
  AM.on('voice', () => draw());
  AM.keys.on(() => draw());
  AM.on('live', (m) => { if (m.type === 'settings') setTimeout(() => draw()); }); // after sounds.js took it
  AM.on('state', () => { if (isOpen() && !(picker && picker.shown())) restore(); draw(); });
  AM.on('select', () => draw());
}
