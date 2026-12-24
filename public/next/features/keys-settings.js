// Settings → Keyboard: every shortcut with the keys it is on here, and Change (press the new combination), Reset
// (back to this platform's default) and Disable. The bindings are this device's own (AM.keys, localStorage):
// keyboards differ from one machine to the next. A row warns when its keys are also another action's, or are
// keys the browser keeps for itself. Styles: css/keys.css.
import { row, group } from './settings-kit.js';
import { voiceFor } from './voice.js';

let calloff = null; // the capture under way, if any: one at a time, whichever copy of the section started it
export const stopKeyCapture = () => { if (calloff) calloff(); calloff = null; };

export function mountKeySettings(AM, box) {
  const K = AM.keys, { esc } = AM.ui;
  const name = (id) => (K.actions.find((a) => a.id === id) || {}).label || id;
  let asking = null; // the action whose new keys are being waited for
  stopKeyCapture();

  function draw() {
    const eff = K.bindings(), bad = K.conflicts();
    const voice = !!voiceFor(AM.space()).stt.url;
    const groups = [];
    for (const a of K.actions) {
      const e = eff[a.id], warn = bad[a.id] || [];
      const notes = [];
      if (a.note) notes.push(`<small>${esc(a.note)}</small>`);
      if (a.id === 'voice.ptt' && !voice) notes.push('<small class="kneed">Does nothing until a dictation server is set in Settings → Voice.</small>');
      for (const w of warn) {
        notes.push(w.kind === 'same'
          ? `<small class="kwarn" data-warn="same">Also the keys of ${w.with.map((id) => `“${esc(name(id))}”`).join(' and ')}.</small>`
          : `<small class="kwarn" data-warn="browser">The browser keeps ${esc(K.label(a.id))} for itself: it may never reach AimerOS.</small>`);
      }
      const keys = asking === a.id ? `<span class="kask" role="status">Press the new keys… <small>Esc cancels</small></span>`
        : e.off ? '<span class="koff">Off</span>'
          : `<kbd>${a.hold ? '<i>hold</i> ' : ''}${esc(K.label(a.id))}</kbd>`;
      const dis = asking ? ' disabled' : '';
      const control = `<span class="kkeys" data-keys="${a.id}">${keys}</span>`
        + (a.keys ? '' : `<button type="button" class="btn" data-change="${a.id}"${asking && asking !== a.id ? ' disabled' : ''}>${asking === a.id ? 'Cancel' : 'Change'}</button>`)
        + `<button type="button" class="btn" data-reset="${a.id}"${dis || (e.custom || e.off ? '' : ' disabled')} title="Back to the default${e.def ? `: ${esc(K.labelOf(e.def))}` : ''}">Reset</button>`
        + `<button type="button" class="btn" data-disable="${a.id}"${dis || (e.off ? ' disabled' : '')}>Disable</button>`;
      let g = groups.find((x) => x.name === a.group);
      if (!g) groups.push(g = { name: a.group, rows: [] });
      g.rows.push(row(esc(a.label), control, { sub: notes.join(''), cls: `krow${warn.length ? ' warn' : ''}${e.off ? ' off' : ''}` }).replace('<div class="srow', `<div data-action="${a.id}" class="srow`));
    }
    const custom = Object.values(eff).some((e) => e.custom || e.off);
    box.innerHTML = `<div id="keyboard"><p class="sintro">Shortcuts on <b>this device</b>. ${K.platform === 'mac' ? 'These are the Mac keys.' : 'On Windows and Linux they use Alt, because Ctrl+K, Ctrl+B and the like belong to the shell in a terminal.'} A key that is no shortcut still reaches the terminal.</p>
      ${groups.map((g) => group(g.rows.join(''), { title: esc(g.name) })).join('')}
      <div class="sacts"><button type="button" class="btn" data-reset-all${custom && !asking ? '' : ' disabled'}>Reset all to defaults</button></div></div>`;
  }

  function ask(id) {
    const a = K.actions.find((x) => x.id === id);
    asking = id;
    calloff = K.capture({ hold: !!a.hold }, (binding) => {
      asking = null; calloff = null;
      if (!binding) return draw();
      // The default, pressed again, is no choice of this device's.
      if (binding === K.bindings()[id].def) K.reset(id); else K.set(id, binding);
      if (box.isConnected) draw();
    });
    draw();
  }

  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.change) return asking === b.dataset.change ? stopKeyCapture() : ask(b.dataset.change);
    if (b.dataset.reset) K.reset(b.dataset.reset);
    else if (b.dataset.disable) K.disable(b.dataset.disable);
    else if (b.hasAttribute('data-reset-all')) K.resetAll();
    else return;
    draw();
  };
  draw();
}
