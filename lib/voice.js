const fail = (status, message) => Object.assign(new Error(message), { status });

function defaults(env) {
  return {
    stt: { url: env.AIMEROS_STT_URL ?? env.AIMEROS_WHISPER ?? '', language: null },
    tts: { url: env.AIMEROS_TTS_URL || '', voice: null, params: {} },
  };
}

function endpoint(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
}

const optional = (v) => v === null || (typeof v === 'string' && v.trim());
const schema = {
  stt: { url: endpoint, language: optional },
  tts: { url: endpoint, voice: optional, params: {
    cfg_value: Number.isFinite, inference_timesteps: (n) => Number.isInteger(n) && n > 0,
  } },
};

function merge(base, patch, fields = schema, path = 'voice') {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail(400, 'expected object for ' + path);
  const result = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const name = path + '.' + key;
    if (!Object.hasOwn(fields, key)) throw fail(400, 'unknown setting ' + name);
    const field = fields[key];
    if (typeof field === 'object') result[key] = merge(base[key] || {}, value, field, name);
    else if (!field(value)) throw fail(400, 'invalid ' + name);
    else result[key] = key === 'url' ? value.trim().replace(/\/+$/, '') : value;
  }
  return result;
}

// What a space can override: the read-aloud voice and the dictation language. Servers and engine parameters are global.
const SPACE_KEYS = ['tts.voice', 'stt.language'];
const spaceSchema = { stt: { language: optional }, tts: { voice: optional } };

// The overridable leaves of a stored override, or null when none is left: older overrides may hold other keys.
function spaceVoice(override) {
  if (!override || typeof override !== 'object') return null;
  const out = {};
  for (const [section, fields] of Object.entries(spaceSchema)) {
    for (const key of Object.keys(fields)) {
      if (override[section] && Object.hasOwn(override[section], key)) (out[section] ??= {})[key] = override[section][key];
    }
  }
  return Object.keys(out).length ? out : null;
}

// A space's override with `patch` merged in; 400 on a key a space cannot override.
function mergeSpace(override, patch) {
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    for (const [section, value] of Object.entries(patch)) {
      const keys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [''];
      for (const key of keys) {
        const leaf = key ? section + '.' + key : section;
        if (!SPACE_KEYS.includes(leaf)) throw fail(400, `voice.${leaf} is global only: a space overrides voice.tts.voice and voice.stt.language`);
      }
    }
  }
  return merge(spaceVoice(override) || {}, patch, spaceSchema);
}

function effective(ctx, url) {
  const { voice } = ctx.store.state.settings;
  const { space, terminal } = Object.fromEntries(url.searchParams);
  const override = (space || terminal) && spaceVoice(ctx.spaceFor({ space, terminal }).voice);
  return override ? merge(voice, override) : voice;
}

function sttEndpoints(url) {
  const base = url.replace(/\/+$/, '');
  if (/\/(transcribe|audio\/transcriptions)$/.test(base)) return [base];
  if (base.endsWith('/v1')) return [base + '/audio/transcriptions'];
  return [base + '/transcribe', base + '/v1/audio/transcriptions'];
}

async function request(url, signal, options = {}) {
  try {
    const r = await fetch(url, { ...options, signal });
    if (r.ok) return r;
    await r.body?.cancel();
    throw Object.assign(fail(502, url + ' returned HTTP ' + r.status), { upstream: r.status });
  } catch (e) {
    if (e.status) throw e;
    throw fail(502, url + ': ' + (e.cause?.code || e.message));
  }
}

async function json(response) {
  try { return await response.json(); }
  catch { throw fail(502, 'invalid JSON from ' + response.url); }
}

async function transcribe(stt, audio, type, signal) {
  const ext = { 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3' }[type] || type.split('/')[1] || 'wav';
  const urls = sttEndpoints(stt.url);
  for (const url of urls) {
    const body = new FormData();
    body.append('file', new Blob([audio], { type }), 'voice.' + ext);
    if (stt.language) body.append('language', stt.language);
    if (url.endsWith('/audio/transcriptions')) body.append('model', 'whisper-1');
    try {
      const data = await json(await request(url, signal, { method: 'POST', body }));
      if (typeof data?.text !== 'string') throw fail(502, 'missing transcription text');
      return { text: data.text.trim() };
    } catch (e) {
      if (url === urls.at(-1) || ![404, 405].includes(e.upstream)) throw e;
    }
  }
}

async function voices(tts, signal) {
  const data = await json(await request(tts.url + '/v1/voices', signal));
  const list = data?.voices ?? data?.data ?? data;
  if (!Array.isArray(list)) throw fail(502, 'expected a list of voices');
  return list;
}

async function probeStt(url, signal) {
  const base = url.replace(/\/+$/, '').replace(/\/(?:transcribe|v1(?:\/audio\/transcriptions)?)$/, '');
  try {
    const r = await request(base + '/health', signal);
    await r.body?.cancel();
  } catch (e) {
    if (![404, 405].includes(e.upstream)) throw e;
    for (const target of sttEndpoints(url)) {
      try {
        const r = await request(target, signal, { method: 'OPTIONS' });
        await r.body?.cancel();
        return;
      } catch (err) {
        if (err.upstream === 405) return;
        if (err.upstream !== 404) throw err;
      }
    }
    throw fail(502, 'no transcription endpoint');
  }
}

async function probe({ url }, tts, parent) {
  const start = Date.now();
  const result = { url, ok: false };
  if (tts) result.voices = [];
  try {
    if (!url) throw new Error('disabled');
    const signal = AbortSignal.any([parent, AbortSignal.timeout(5000)]);
    if (tts) result.voices = await voices({ url }, signal);
    else await probeStt(url, signal);
    result.ok = true;
  } catch (e) { result.error = e.message; }
  result.latencyMs = Date.now() - start;
  return result;
}

module.exports = { defaults, merge, mergeSpace, spaceVoice, SPACE_KEYS, effective, probe, request, transcribe, voices, fail };
