// Settings → Sounds. mountSoundSettings(AM, box, space) draws into `box`: the global sounds when `space` is null,
// else that space's override over them. Rows from settings-kit; styles in css/settings.css.
import { SOUNDS, EVENTS, synth } from './sounds.js';
import { row, group, source, note } from './settings-kit.js';

async function patch(path, body) {
  const res = await fetch(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || data.error || 'Could not save');
  return data;
}

export function mountSoundSettings(AM, box, space) {
  const { esc } = AM.ui;
  const S = AM.sounds;
  const own = (space && space.sounds) || {};
  const eff = S.of(space);
  const label = (n) => (n === 'none' ? 'None' : n[0].toUpperCase() + n.slice(1));
  const options = (k) => {
    const inherit = space ? `<option value=""${own[k] == null ? ' selected' : ''}>Global (${esc(label(S.global[k]))})</option>` : '';
    const cur = space ? own[k] : eff[k];
    return inherit + ['none', ...SOUNDS].map((n) => `<option value="${n}"${cur === n ? ' selected' : ''}>${label(n)}</option>`).join('');
  };
  box.classList.add('am-sounds');
  box.innerHTML = `
    ${group(
      (space
        ? row('Silent in this space', `<input type="checkbox" class="tog" name="silent"${own.on === false ? ' checked' : ''}>`, { sub: source(space, own.on != null, 'on') })
        : row('Play sounds', `<input type="checkbox" class="tog" name="on"${eff.on ? ' checked' : ''}>`, { sub: note('While AimerOS is open in a tab or the Home Screen app. The conversation you are looking at stays quiet.') }))
      + row('Volume', `<input type="range" name="volume" min="0" max="1" step="0.05" value="${eff.volume}">`, { sub: source(space, own.volume != null, 'volume') })
      + (space ? '' : row('Show a notice', `<input type="checkbox" class="tog" name="toast"${eff.toast !== false ? ' checked' : ''}>`, { sub: note('With each sound, a card that names the space and the conversation. Click it to open the conversation.') })))}
    ${group(EVENTS.map(([k, name]) => row(esc(name), `<select name="${k}">${options(k)}</select><button type="button" class="btn ic" data-try="${k}" aria-label="Play">▶</button>`, { sub: source(space, own[k] != null, k) })).join(''), { title: 'Events' })}
    ${group(`<div class="pv">${SOUNDS.map((n) => `<button type="button" class="btn" data-preview="${n}">${label(n)}</button>`).join('')}</div>`, { title: 'Preview' })}
    ${space ? `<div class="sacts"><button type="button" class="btn" data-reset${space.sounds ? '' : ' disabled'}>Use global for all</button></div>` : ''}`;

  const save = (sounds) => patch(space ? '/api/space/sounds' : '/api/settings', space ? { space: space.id, sounds } : { sounds })
    .then(() => AM.ui.toast(space ? 'Sounds saved for this space' : 'Sounds saved'))
    .catch((e) => AM.ui.toast(e.message));
  const volume = () => Number(box.querySelector('[name=volume]').value);

  box.onclick = (e) => {
    const p = e.target.closest('[data-preview]');
    if (p) return synth(p.dataset.preview, volume());
    const t = e.target.closest('[data-try]');
    if (t) {
      const v = box.querySelector(`select[name=${t.dataset.try}]`).value || S.global[t.dataset.try];
      return synth(v, volume());
    }
    if (e.target.closest('[data-reset]')) return save(null);
    const u = e.target.closest('[data-unset]');
    if (u && space) save({ [u.dataset.unset]: null });
  };
  box.onchange = (e) => {
    const f = e.target;
    if (f.name === 'on' || f.name === 'toast') save({ [f.name]: f.checked });
    else if (f.name === 'silent') save({ on: f.checked ? false : null }); // unticked, the space follows the global switch
    else if (f.name === 'volume') save({ volume: volume() });
    else if (EVENTS.some(([k]) => k === f.name)) save({ [f.name]: f.value || null });
  };
}
