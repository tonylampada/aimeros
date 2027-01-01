// Settings → Voice: dictation and read-aloud, global or one space's override over them.
import { voiceFor, spaceQuery, speech, request, engineOf } from './voice.js';
import * as mouth from './browser-voice.js';
import { row, group, source, note } from './settings-kit.js';
import { shell } from '../shell.js';

// The leaves a space can override, as paths into the voice object (lib/voice.js, SPACE_KEYS). The servers and the
// engine parameters are global: the space scope shows none of them.
const LEAVES = ['stt.language', 'tts.voices.pt', 'tts.voices.en', 'tts.speed.pt', 'tts.speed.en'];
// One voice per language: each select lists the engine's voices for it (`langs`; a voice with none is in both).
// Beside it, how fast that voice is played (lib/voice.js, SPEEDS): the page stretches the audio, the pitch stays.
const SPEEDS = [1, 1.2, 1.5, 2];
const LANGS = [
  { lang: 'pt', label: 'Portuguese voice', sample: 'Olá! Esta é a voz que vai ler as respostas em português.' },
  { lang: 'en', label: 'English voice', sample: 'Hello! This is the voice that will read replies in English.' },
];
// Who speaks (lib/voice.js, `tts.engine`), global only: a speech server, or each device's browser by itself
// (features/browser-voice.js). With the browser the voices are the device's: they are listed from it, and the
// one chosen for each language is kept on it, not in AimerOS's settings. Inside the AimerOS app the app is the
// one that speaks, with the phone's voices (docs/native-shell.md, "Speech").
const ENGINE_NOTE = {
  server: 'A speech server makes the audio.',
  browser: 'Each device speaks with its own voices, with no server. In the AimerOS app the phone itself speaks, also in a call with the screen locked.',
};
// An app from before it had a voice of its own, around a web view that has one (the iPhone's): its page speaks
// as a browser does.
const OLD_APP = 'This version of the AimerOS app speaks a call only while AimerOS is on the screen: update the app to hear it with the phone locked.';
// What this device cannot do with the browser voice, or null.
const cannot = () => (!mouth.there() ? mouth.mute() : shell?.call && !mouth.inApp() ? OLD_APP : null);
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
  // A language's row holds two settings, the voice and its speed: each one the space overrides gets its own reset.
  const slot = (lang) => {
    const over = ['voices', 'speed'].filter((k) => getAt(own, `tts.${k}.${lang}`) !== undefined);
    if (!space || !over.length) return source(space, false);
    return `<small class="src ovr"><b>This space</b> · ${over.map((k) => `<button type="button" class="lnk" data-unset="tts.${k}.${lang}">Use global ${k === 'speed' ? 'speed' : 'voice'}</button>`).join(' · ')}</small>`;
  };
  const field = (name, attrs) => `<input name="${name}" ${attrs}>`;
  const dictation = (space ? '' : row('Server', field('stt', 'type="url" placeholder="Off"'), { sub: note('A Whisper-compatible URL. Empty turns dictation off.') }))
    + row('Language', field('language', 'placeholder="Auto" autocapitalize="none"'), { sub: src('stt.language') });
  // A row of the server's, or of the browser's: the other engine's are hidden (show(), below).
  const reading = (space ? '' : row('Spoken by', '<select name="engine"><option value="server">Speech server</option><option value="browser">Browser voice</option></select>',
    { sub: '<small data-engine-note></small><small class="warn" data-no-synth hidden></small>' })
    + row('Server', field('tts', 'type="url" placeholder="Off"'), { sub: note('Empty turns read-aloud off.'), cls: 'of-server' }))
    + LANGS.map(({ lang, label }) => row(label,
      `<select name="voice-${lang}" class="of-server"><option value="">Engine default</option></select>`
      + (space ? '' : `<select name="own-${lang}" class="of-browser" aria-label="${label} of this device"><option value="">Automatic</option></select>`)
      + `<select name="speed-${lang}" class="spd" aria-label="${label} speed" title="Playback speed">${SPEEDS.map((n) => `<option value="${n}">${n.toFixed(1)}x</option>`).join('')}</select>`
      + `<button type="button" class="btn ic" data-speak="preview-${lang}" data-preview="${lang}" aria-label="Preview this voice">▶</button>`,
      { sub: slot(lang) + `<small class="warn" data-no-voice="${lang}" hidden></small>` })).join('')
    + (space ? row('Voices', '', { sub: note("With the browser voice, each device picks its own voices: under All spaces."), cls: 'of-browser' })
      : row('Guidance (CFG)', field('cfg', 'type="number" step="any" placeholder="Default"'), { cls: 'of-server' })
      + row('Inference steps', field('steps', 'type="number" min="1" placeholder="Default"'), { cls: 'of-server' }));
  form.innerHTML = `
    ${group(dictation, { title: 'Dictation', extra: '<i data-service="stt"></i>' })}
    ${group(reading, { title: 'Read aloud', extra: '<i data-service="tts"></i>' })}
    <div class="sacts">${space ? `<button type="button" class="btn" data-reset${Object.keys(own).length ? '' : ' disabled'}>Use global for all</button>` : ''}<span class="grow"></span><button type="button" class="btn" data-speak="test">Test</button><button type="submit" class="btn pri">Save</button></div>
    <small class="hint" hidden>Ask your agent: set up voice in AimerOS</small>`;
  const fields = form.elements;
  const pickers = Object.fromEntries(LANGS.map(({ lang }) => [lang, fields['voice-' + lang]]));
  // Who speaks, as the form has it: chosen here (saved or not) under All spaces, the saved one in a space.
  const engine = () => (space ? engineOf({ tts }) : fields.engine.value);
  // This device's voices, once the browser has listed them (null until then), and what it lacks.
  let mine = null;
  const lacks = (lang) => !mouth.there() || (!!mine && !mouth.voicesFor(mine, lang).length);
  function show() {
    const browser = engine() === 'browser';
    form.dataset.engine = engine();
    for (const el of form.querySelectorAll('.of-server')) el.hidden = browser;
    for (const el of form.querySelectorAll('.of-browser')) el.hidden = !browser;
    if (!space) {
      form.querySelector('[data-engine-note]').textContent = ENGINE_NOTE[engine()];
      const none = form.querySelector('[data-no-synth]');
      none.hidden = !browser || !cannot();
      none.textContent = cannot() || '';
    }
    for (const { lang, label } of LANGS) {
      const none = form.querySelector(`[data-no-voice=${lang}]`), missing = browser && mouth.there() && lacks(lang);
      none.hidden = !missing;
      none.textContent = `This device has no ${mouth.NAMES[lang]} voice: replies in ${mouth.NAMES[lang]} are not spoken here.`;
      form.querySelector(`[data-preview=${lang}]`).disabled = browser && lacks(lang);
      if (!space) fields['own-' + lang].disabled = lacks(lang);
    }
  }
  const saved = (lang) => tts.speed?.[lang] ?? 1;
  const speed = (lang) => Number(fields['speed-' + lang].value);
  for (const { lang } of LANGS) fields['speed-' + lang].value = saved(lang);
  fields.language.value = stt.language || '';
  if (!space) {
    fields.engine.value = engineOf({ tts });
    fields.engine.onchange = () => { show(); probe(); };
    fields.stt.value = stt.url || '';
    fields.tts.value = tts.url || '';
    fields.cfg.value = tts.params.cfg_value ?? '';
    fields.steps.value = tts.params.inference_timesteps ?? '';
    fields.cfg.required = tts.params.cfg_value != null;
    fields.steps.required = tts.params.inference_timesteps != null;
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
  // The device's voices of each language; "Automatic" names the one that is picked when none is chosen.
  if (mouth.there()) mouth.voices().then((list) => {
    mine = list;
    if (!form.isConnected) return;
    if (!space) for (const { lang } of LANGS) {
      const picker = fields['own-' + lang], auto = mouth.voiceOf(list, lang, null);
      picker.options[0].textContent = auto ? 'Automatic: ' + auto.name : 'None on this device';
      for (const v of mouth.voicesFor(list, lang)) picker.add(new Option(mouth.voiceLabel(v), v.voiceURI));
      // One chosen before that this device no longer has reads as automatic, which is what it gets.
      picker.value = mouth.voicesFor(list, lang).some((v) => v.voiceURI === mouth.chosen.get(lang)) ? mouth.chosen.get(lang) : '';
    }
    show();
    probe();
  });
  show();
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
    // The browser's voice has no server to ask: it is there when this browser has a voice for a language.
    if (engine() === 'browser') {
      const ok = mouth.there() && !LANGS.every(({ lang }) => lacks(lang));
      status.tts = { ok, error: !mouth.there() ? cannot() : 'This device has no Portuguese or English voice', says: mouth.inApp() ? 'The app speaks' : 'This browser speaks' };
    }
    for (const dot of form.querySelectorAll('[data-service]')) {
      const service = status[dot.dataset.service];
      dot.className = service?.ok ? 'ok' : 'off';
      dot.title = service?.ok ? service.says || 'Connected' : service?.error || 'Off';
    }
    form.querySelector('.hint').hidden = !!(status.stt?.ok && status.tts?.ok);
  }
  probe();
  speech.paint();
  const test = form.querySelector('[data-speak=test]');
  test.onclick = () => {
    probe();
    // No voice named: the server reads it in the voice of its language, as a reply would be, at the speed chosen here.
    const en = stt.language?.startsWith('en');
    if (engine() === 'browser' || tts.url) speech.toggle('test', en ? 'Hello, voice is working.' : 'Olá, a voz está funcionando.', space?.id, null, speed(en ? 'en' : 'pt'), { engine: engine() });
  };
  for (const { lang, sample } of LANGS) {
    form.querySelector(`[data-preview=${lang}]`).onclick = () => {
      // The browser's voice: the one selected here, saved or not (in a space, the device's own).
      if (engine() === 'browser') speech.toggle('preview-' + lang, sample, space?.id, (!space && fields['own-' + lang].value) || null, speed(lang), { engine: 'browser', lang });
      else if (tts.url) speech.toggle('preview-' + lang, sample, space?.id, pickers[lang].value || null, speed(lang), { engine: 'server' });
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
    for (const { lang } of LANGS) if (speed(lang) !== saved(lang)) ((voice.tts ??= {}).speed ??= {})[lang] = speed(lang);
    // The voices of this device stay on it.
    let kept = false;
    if (!space && mine) for (const { lang } of LANGS) {
      const value = fields['own-' + lang].value || null;
      if (value === mouth.chosen.get(lang) || lacks(lang)) continue;
      mouth.chosen.set(lang, value);
      kept = true;
    }
    if (!space) {
      change('tts', 'engine', fields.engine.value, engineOf({ tts }));
      change('stt', 'url', fields.stt.value.trim(), stt.url || '');
      change('tts', 'url', fields.tts.value.trim(), tts.url || '');
      change('tts', 'cfg_value', fields.cfg.value ? fields.cfg.valueAsNumber : null, tts.params.cfg_value ?? null, true);
      change('tts', 'inference_timesteps', fields.steps.value ? fields.steps.valueAsNumber : null, tts.params.inference_timesteps ?? null, true);
    }
    if (Object.keys(voice).length) save(voice);
    else { if (kept) AM.ui.toast('Voice settings saved'); probe(); }
  };
}
