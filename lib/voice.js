const { LANGS } = require('./lang');

const fail = (status, message) => Object.assign(new Error(message), { status });

function defaults(env) {
  return {
    stt: { url: env.AIMEROS_STT_URL ?? env.AIMEROS_WHISPER ?? '', language: null },
    tts: { url: env.AIMEROS_TTS_URL || '', voices: { pt: null, en: null }, params: {} },
  };
}

function endpoint(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
}

const optional = (v) => v === null || (typeof v === 'string' && v.trim());
// How fast each language's voice is played back (the page stretches the audio, the pitch stays). None stored is 1.
const SPEEDS = [1, 1.2, 1.5, 2];
const speed = (n) => SPEEDS.includes(n);
// Who speaks a reply: 'server' (the engine at `tts.url`; none stored means this) or 'browser' (each device's own
// speech synthesis, with that device's voices: the server then makes no audio for the page or for a call).
const ENGINES = ['server', 'browser'];
const engine = (v) => ENGINES.includes(v);
const schema = {
  stt: { url: endpoint, language: optional },
  tts: { engine, url: endpoint, voices: { pt: optional, en: optional }, speed: { pt: speed, en: speed }, params: {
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

// What a space can override: the read-aloud voice of each language with its speed, and the dictation language.
// Servers and engine parameters are global.
const SPACE_KEYS = ['tts.voices.pt', 'tts.voices.en', 'tts.speed.pt', 'tts.speed.en', 'stt.language'];
const spaceSchema = { stt: { language: optional }, tts: { voices: { pt: optional, en: optional }, speed: { pt: speed, en: speed } } };
const SPACE_HINT = 'a space overrides ' + SPACE_KEYS.map((k) => 'voice.' + k).join(', ');

// The leaves of `o` named in `keys` ('a.b.c'), or null when none is there.
function pick(o, keys) {
  const out = {};
  for (const key of keys) {
    const path = key.split('.'), last = path.pop();
    const parent = path.reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), o);
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, last)) continue;
    let dest = out;
    for (const k of path) dest = dest[k] ??= {};
    dest[last] = parent[last];
  }
  return Object.keys(out).length ? out : null;
}

// The overridable leaves of a stored override, or null when none is left: older overrides may hold other keys.
// `tts.voice` (one voice for every language) is kept until migrate() moves it into its language's slot.
const spaceVoice = (override) => pick(override, [...SPACE_KEYS, 'tts.voice']);

// A space's override with `patch` merged in; 400 on a key a space cannot override.
function mergeSpace(override, patch) {
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    (function walk(o, prefix) {
      for (const [key, value] of Object.entries(o)) {
        const leaf = prefix + key;
        if (SPACE_KEYS.includes(leaf)) continue;
        const branch = value && typeof value === 'object' && !Array.isArray(value);
        if (!branch || !SPACE_KEYS.some((k) => k.startsWith(leaf + '.'))) throw fail(400, `voice.${leaf} is global only: ${SPACE_HINT}`);
        walk(value, leaf + '.');
      }
    })(patch, '');
  }
  const { tts: { voice: legacy, ...tts } = {}, ...rest } = spaceVoice(override) || {};
  const base = Object.keys(tts).length ? { ...rest, tts } : rest;
  const merged = merge(base, patch, spaceSchema);
  // The old single voice stays for the languages not set again, until migrate() moves it.
  if (legacy !== undefined && patch !== null) (merged.tts ??= {}).voice = legacy;
  return merged;
}

// Plain nested merge, no validation: `over` comes from the store, already checked when written.
function overlay(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object' ? overlay(base[k], v) : v;
  }
  return out;
}

// The voice for `lang`: its slot, else a not yet migrated single voice, else null (the engine's default).
function voiceFor(tts, lang) {
  return tts.voices?.[lang] ?? tts.voice ?? null;
}

// The playback speed of `lang`'s voice: 1 unless set.
function speedFor(tts, lang) {
  return tts.speed?.[lang] ?? 1;
}

// Who speaks: 'browser' when set so, else 'server'.
function engineFor(tts) {
  return tts?.engine === 'browser' ? 'browser' : 'server';
}

// `voice` (global settings or a space override) with an old single `tts.voice` moved into the slot of each language
// it speaks, by the engine's voice list (`langs`; none means all). The same object when there is nothing to move, or
// when the voice's languages are not known yet (`list` null): it then still reads for both until a later call.
function migrate(voice, list) {
  const legacy = voice?.tts?.voice;
  if (legacy === undefined) return voice;
  if (legacy !== null && !list) return voice;
  const { voice: _, ...tts } = voice.tts;
  if (legacy !== null) {
    const entry = list.find((v) => (v?.id ?? v) === legacy);
    const langs = (entry?.langs || []).filter((l) => LANGS.includes(l));
    tts.voices = { ...tts.voices };
    for (const lang of langs.length ? langs : LANGS) if (tts.voices[lang] == null) tts.voices[lang] = legacy;
  }
  const { tts: _old, ...rest } = voice;
  return Object.keys(tts).length ? { ...rest, tts } : rest;
}

// The settings in effect for a request's `?space=` or `?terminal=`: the global ones when it names neither.
const effective = (ctx, url) => effectiveFor(ctx, Object.fromEntries(url.searchParams));

function effectiveFor(ctx, { space, terminal } = {}) {
  const { voice } = ctx.store.state.settings;
  const override = (space || terminal) && spaceVoice(ctx.spaceFor({ space, terminal }).voice);
  if (!override) return voice;
  const out = overlay(voice, override);
  // A space's old single voice stands for every language the space did not set again.
  if (override.tts?.voice !== undefined) {
    out.tts.voices = Object.fromEntries(LANGS.map((l) => [l, override.tts.voices?.[l] ?? override.tts.voice]));
    delete out.tts.voice;
  }
  return out;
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

module.exports = { defaults, merge, mergeSpace, spaceVoice, SPACE_KEYS, SPACE_HINT, SPEEDS, ENGINES, effective, effectiveFor, voiceFor, speedFor, engineFor, migrate, probe, request, transcribe, voices, fail };
