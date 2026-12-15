import { mountVoiceSettings } from './voice-settings.js';
import { voiceFor } from './voice.js';
import { mountNotifySettings, registerPush } from './notify-settings.js';
import { mountSoundSettings } from './sound-settings.js';
export function mount(AM) {
  const { esc, icon, themes, themeVars } = AM.ui;
  let el = null, scope = 'global', section = 'theme', signature;

  const open = () => !!(el && el.isConnected);
  registerPush();
  const card = (k, name, on) => `<button class="th${on ? ' on' : ''}" data-theme="${esc(k)}" style="${themeVars(k || AM.state.theme)}"><span class="pv"><i></i><i></i><i></i></span><span class="tn">${esc(name)}</span>${icon('check', 'ck')}</button>`;

  function draw() {
    if (!open()) return;
    const sp = AM.space();
    if (!sp) scope = 'global'; // a terminal in no space has only the global theme to change
    if (section === 'notify' && el.querySelector('#notify')) return; // device-wide; it redraws itself
    const space = scope === 'space' ? sp : null;
    if (section === 'voice') {
      const next = JSON.stringify([scope, sp?.id, sp?.name, space?.voice, voiceFor(space)]);
      if (signature === next && el.querySelector('#voice')) return;
      signature = next;
    }
    if (section === 'sounds') {
      const next = JSON.stringify(['sounds', scope, sp?.id, sp?.name, space?.sounds, AM.sounds.global]);
      if (signature === next && el.querySelector('#sounds')) return;
      signature = next;
    }
    // A stored key the table no longer has is drawn as the default, which is what the window shows for it.
    const cur = scope === 'global' ? (themes[AM.state.theme] ? AM.state.theme : 'aimeros') : sp.theme;
    const mb = el.querySelector('.mb'), top = mb ? mb.scrollTop : 0;
    el.innerHTML = `<div class="grab"></div><div class="mh"><span class="grow">Settings</span><button class="ib sm" data-dismiss aria-label="Close">${icon('x')}</button></div>
      <div class="mb"><div class="seg"><button data-section="theme" class="${section === 'theme' ? 'on' : ''}">Theme</button><button data-section="voice" class="${section === 'voice' ? 'on' : ''}">Voice</button><button data-section="notify" class="${section === 'notify' ? 'on' : ''}">Notifications</button><button data-section="sounds" class="${section === 'sounds' ? 'on' : ''}">Sounds</button></div>
      ${section === 'notify' ? '<div id="notify"></div>' : `<div class="seg"><button data-scope="global" class="${scope === 'global' ? 'on' : ''}">Global</button>${sp ? `<button data-scope="space" class="${scope === 'space' ? 'on' : ''}">${esc(sp.name)}</button>` : ''}</div>
      ${section === 'voice' ? '<form id="voice"></form>' : section === 'sounds' ? '<div id="sounds"></div>' : `<div class="themes">${scope === 'space' ? card('', 'Same as global', !themes[cur]) : ''}${Object.keys(themes).map((k) => card(k, themes[k].name, cur === k)).join('')}</div>`}`}</div>`;
    if (section === 'voice') mountVoiceSettings(AM, el.querySelector('#voice'), space);
    if (section === 'notify') mountNotifySettings(AM, el.querySelector('#notify'));
    if (section === 'sounds') mountSoundSettings(AM, el.querySelector('#sounds'), space);
    el.querySelector('.mb').scrollTop = top;
  }

  function pick(k) {
    // Mark the card now; the window follows on the state push a moment later.
    el.querySelectorAll('.th').forEach((b) => b.classList.toggle('on', b.dataset.theme === k));
    const p = scope === 'space' && AM.space()
      ? AM.api('/api/space/theme', { space: AM.sel.space, theme: k || null })
      : AM.api('/api/theme', { theme: k });
    p.catch(draw);
  }

  AM.on('settings.open', (want) => {
    section = 'theme';
    scope = want === 'space' && AM.space() ? 'space' : 'global';
    el = document.createElement('div');
    el.id = 'settings'; el.className = 'msheet dyn';
    el.onclick = (e) => {
      if (e.target.closest('[data-dismiss]')) return AM.ui.closeOverlays();
      const tab = e.target.closest('[data-section]');
      if (tab) { section = tab.dataset.section; el.querySelector('.mb').scrollTop = 0; return draw(); }
      const th = e.target.closest('.th');
      if (th) return pick(th.dataset.theme);
      const sc = e.target.closest('[data-scope]');
      if (sc) { scope = sc.dataset.scope; draw(); }
    };
    AM.ui.sheet(el, { clear: true });
    draw();
  });

  AM.on('voice', () => { if (section === 'voice') draw(); });
  AM.on('live', (m) => { if (m.type === 'settings' && section === 'sounds') setTimeout(draw); }); // after sounds.js took it
  AM.on('state', draw);
  AM.on('select', draw);
}
