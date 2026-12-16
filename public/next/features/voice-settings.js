// Settings → Voice: dictation and read-aloud, global or one space's override over them.
import { voiceFor, spaceQuery, speech, request } from './voice.js';
import { row, group, source, note } from './settings-kit.js';

// The leaves a space can override, as paths into the voice object (lib/voice.js, SPACE_KEYS). The servers and the
// engine parameters are global, and auto-read is this device's: the space scope shows none of them.
const LEAVES = ['stt.language', 'tts.voices.pt', 'tts.voices.en'];
// One voice per language: each select lists the engine's voices for it (`langs`; a voice with none is in both).
const LANGS = [
  { lang: 'pt', label: 'Portuguese voice', sample: 'Olá! Esta é a voz que vai ler as respostas em português.' },
  { lang: 'en', label: 'English voice', sample: 'Hello! This is the voice that will read replies in English.' },
];
const getAt = (o, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
function without(o, path) {
  const copy = JSON.parse(JSON.stringify(o || {}));
  const keys = path.split('.'), last = keys.pop();
  const stack = [copy];
  for (const k of keys) { const next = stack[stack.length - 1][k]; if (!next) return copy; stack.push(next); }
  delete stack[stack.length - 1][last];
  // drop the sections the delete emptied
  for (let i = keys.length - 1; i >= 0; i--) if (!Object.keys(stack[i + 1]).length) delete stack[i][keys[i]];
  return copy;
}

export function mountVoiceSettings(AM, form, space) {
  const { stt, tts } = voiceFor(space);
  const query = spaceQuery(space?.id);
  const own = space?.voice || {};
  const src = (path) => source(space, getAt(own, path) !== undefined, path);
  const field = (name, attrs) => `<input name="${name}" ${attrs}>`;
  const dictation = (space ? '' : row('Server', field('stt', 'type="url" placeholder="Off"'), { sub: note('A Whisper-compatible URL. Empty turns dictation off.') }))
    + row('Language', field('language', 'placeholder="Auto" autocapitalize="none"'), { sub: src('stt.language') });
  const reading = (space ? '' : row('Server', field('tts', 'type="url" placeholder="Off"'), { sub: note('Empty turns read-aloud off.') }))
    + LANGS.map(({ lang, label }) => row(label,
      `<select name="voice-${lang}"><option value="">Engine default</option></select><button type="button" class="btn ic" data-speak="preview-${lang}" data-preview="${lang}" aria-label="Preview this voice">▶</button>`,
      { sub: src('tts.voices.' + lang) })).join('')
    + (space ? '' : row('Guidance (CFG)', field('cfg', 'type="number" step="any" placeholder="Default"'))
      + row('Inference steps', field('steps', 'type="number" min="1" placeholder="Default"')));
  form.innerHTML = `
    ${group(dictation, { title: 'Dictation', extra: '<i data-service="stt"></i>' })}
    ${group(reading, { title: 'Read aloud', extra: '<i data-service="tts"></i>' })}
    ${space ? '' : group(row('Auto-read new replies', '<input type="checkbox" class="tog" name="auto">', { sub: note('On this device only.') }))}
    <div class="sacts">${space ? `<button type="button" class="btn" data-reset${Object.keys(own).length ? '' : ' disabled'}>Use global for all</button>` : ''}<span class="grow"></span><button type="button" class="btn" data-speak="test">Test</button><button type="submit" class="btn pri">Save</button></div>
    <small class="hint" hidden>Ask your agent: set up voice in aimeros</small>`;
  const fields = form.elements;
  const pickers = Object.fromEntries(LANGS.map(({ lang }) => [lang, fields['voice-' + lang]]));
  fields.language.value = stt.language || '';
  if (!space) {
    fields.stt.value = stt.url || '';
    fields.tts.value = tts.url || '';
    fields.cfg.value = tts.params.cfg_value ?? '';
    fields.steps.value = tts.params.inference_timesteps ?? '';
    fields.cfg.required = tts.params.cfg_value != null;
    fields.steps.required = tts.params.inference_timesteps != null;
    fields.auto.checked = speech.auto;
    fields.auto.onchange = () => { speech.auto = fields.auto.checked; };
  }
  const label = v => (v.name || v.id || v) + (v.gender ? ' · ' + v.gender : '');
  const add = (picker, id, text) => {
    const known = Array.from(picker.options).find(o => o.value === id);
    if (known && text) known.textContent = text;
    else if (id && !known) picker.add(new Option(text || id, id));
  };
  for (const [lang, picker] of Object.entries(pickers)) {
    add(picker, tts.voices?.[lang]);
    picker.value = tts.voices?.[lang] || '';
  }
  if (tts.url) request('/api/tts/voices' + query).then(({ voices }) => {
    for (const v of voices) {
      const id = v.id || v;
      for (const [lang, picker] of Object.entries(pickers)) {
        if (!v.langs?.length || v.langs.includes(lang) || picker.value === id) add(picker, id, label(v));
      }
    }
  }).catch(() => {});

  async function probe() {
    const status = await request('/api/voice/status' + query).catch(() => ({}));
    for (const dot of form.querySelectorAll('[data-service]')) {
      const service = status[dot.dataset.service];
      dot.className = service?.ok ? 'ok' : 'off';
      dot.title = service?.ok ? 'Connected' : service?.error || 'Off';
    }
    form.querySelector('.hint').hidden = !!(status.stt?.ok && status.tts?.ok);
  }
  probe();
  speech.paint();
  const test = form.querySelector('[data-speak=test]');
  test.onclick = () => {
    probe();
    // No voice named: the server reads it in the voice of its language, as a reply would be.
    if (tts.url) speech.toggle('test', stt.language?.startsWith('en') ? 'Hello, voice is working.' : 'Olá, a voz está funcionando.', space?.id, null);
  };
  for (const { lang, sample } of LANGS) {
    form.querySelector(`[data-preview=${lang}]`).onclick = () => {
      if (tts.url) speech.toggle('preview-' + lang, sample, space?.id, pickers[lang].value || null);
    };
  }
  const send = (voice) => request(space ? '/api/space/voice' : '/api/settings', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ space: space?.id, voice }),
  });
  async function save(voice) {
    try {
      await send(voice);
      AM.ui.toast('Voice settings saved');
      probe();
    } catch (e) { AM.ui.toast(e.message); }
  }
  if (space) {
    form.querySelector('[data-reset]').onclick = () => save(null);
    // One leaf back to the global value: the route merges and null means "auto", so clear and set the rest.
    form.onclick = async (e) => {
      const b = e.target.closest('[data-unset]');
      if (!b || !LEAVES.includes(b.dataset.unset)) return;
      const rest = without(own, b.dataset.unset);
      try {
        await send(null);
        if (Object.keys(rest).length) await send(rest);
        AM.ui.toast('Using the global setting');
      } catch (err) { AM.ui.toast(err.message); }
    };
  }
  // Send changed leaves only. Saving one voice must leave language, URLs and
  // engine parameters inherited when the global settings change later.
  form.onsubmit = e => {
    e.preventDefault();
    const voice = {};
    function change(service, key, value, previous, param = false) {
      if (value === previous) return;
      const section = voice[service] ??= {};
      const dest = param ? (section.params ??= {}) : section;
      dest[key] = value;
    }
    change('stt', 'language', fields.language.value.trim() || null, stt.language ?? null);
    for (const [lang, picker] of Object.entries(pickers)) {
      const value = picker.value || null;
      if (value === (tts.voices?.[lang] ?? null)) continue;
      ((voice.tts ??= {}).voices ??= {})[lang] = value;
    }
    if (!space) {
      change('stt', 'url', fields.stt.value.trim(), stt.url || '');
      change('tts', 'url', fields.tts.value.trim(), tts.url || '');
      change('tts', 'cfg_value', fields.cfg.value ? fields.cfg.valueAsNumber : null, tts.params.cfg_value ?? null, true);
      change('tts', 'inference_timesteps', fields.steps.value ? fields.steps.valueAsNumber : null, tts.params.inference_timesteps ?? null, true);
    }
    if (Object.keys(voice).length) save(voice);
    else probe();
  };
}
