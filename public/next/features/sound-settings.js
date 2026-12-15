// Settings → Sounds: one self-contained section. mountSoundSettings(AM, box, space) draws into `box`:
// the global sounds when `space` is null, else that space's override over them. Styles: css/sounds.css.
import { SOUNDS, EVENTS, synth } from './sounds.js';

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
  const label = (n) => n[0].toUpperCase() + n.slice(1);
  const options = (k) => {
    const inherit = space ? `<option value=""${own[k] == null ? ' selected' : ''}>Global (${esc(S.global[k] === 'none' ? 'none' : label(S.global[k]))})</option>` : '';
    const cur = space ? own[k] : eff[k];
    return inherit + ['none', ...SOUNDS].map((n) => `<option value="${n}"${cur === n ? ' selected' : ''}>${n === 'none' ? 'None' : label(n)}</option>`).join('');
  };
  box.classList.add('am-sounds');
  box.innerHTML = `
    <p>Short tones while aimeros is open in a tab or the Home Screen app. The conversation you are looking at stays quiet.</p>
    ${space
      ? `<label class="row"><input type="checkbox" name="silent"${own.on === false ? ' checked' : ''}>Silent in this space</label>
         <button type="button" data-reset${space.sounds ? '' : ' disabled'}>Same as global</button>`
      : `<label class="row"><input type="checkbox" name="on"${eff.on ? ' checked' : ''}>Play sounds</label>`}
    <label class="vol">Volume<input type="range" name="volume" min="0" max="1" step="0.05" value="${eff.volume}"${space ? ' disabled' : ''}></label>
    <div class="evs">${EVENTS.map(([k, name]) => `<label class="ev"><span>${esc(name)}</span><select name="${k}">${options(k)}</select><button type="button" data-try="${k}" aria-label="Play">▶</button></label>`).join('')}</div>
    <h4>Preview</h4>
    <div class="pv">${SOUNDS.map((n) => `<button type="button" data-preview="${n}">${label(n)}</button>`).join('')}</div>`;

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
    if (e.target.closest('[data-reset]')) save(null);
  };
  box.onchange = (e) => {
    const f = e.target;
    if (f.name === 'on') save({ on: f.checked });
    else if (f.name === 'silent') save({ on: f.checked ? false : null }); // unticked, the space follows the global switch
    else if (f.name === 'volume') save({ volume: volume() });
    else if (EVENTS.some(([k]) => k === f.name)) save({ [f.name]: f.value || null });
  };
}
