const { pipeline } = require('node:stream/promises');
const { effective, effectiveFor, probe, request, transcribe, voices, fail, voiceFor, speedFor, engineFor, migrate } = require('../voice');
const { segments, LANGS } = require('../lang');

// The PCM inside a WAV file, and the format chunk that describes it.
function wavParts(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let fmt, data;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = buf.toString('ascii', at, at + 4);
    const size = Math.min(buf.readUInt32LE(at + 4), buf.length - at - 8);
    if (id === 'fmt ') fmt = buf.subarray(at + 8, at + 8 + size);
    if (id === 'data') data = buf.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  return fmt && data ? { fmt, data } : null;
}

// Several WAV files of one format as one; null when any is not a WAV we can read.
function joinWav(files) {
  const parts = files.map(wavParts);
  if (parts.some((p) => !p)) return null;
  const data = Buffer.concat(parts.map((p) => p.data));
  const { fmt } = parts[0];
  const head = Buffer.alloc(20);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(4 + 8 + fmt.length + 8 + data.length, 4);
  head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(fmt.length, 16);
  const tail = Buffer.alloc(8);
  tail.write('data', 0, 'ascii');
  tail.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, fmt, tail, data]);
}

module.exports = (ctx) => {
  function route(method, path, service, handler, raw = false) {
    ctx.route(method, '/api/' + path, async ({ req, res, url, body }) => {
      const voice = effective(ctx, url);
      if (service && !voice[service].url) throw fail(503, service + ' disabled in Settings');
      const client = new AbortController();
      res.once('close', () => { if (!res.writableFinished) client.abort(); });
      // Long speech can keep producing PCM beyond the normal request deadline.
      const signal = path === 'tts/speech' ? client.signal : AbortSignal.any([client.signal, AbortSignal.timeout(180000)]);
      return handler({ ...voice, signal, req, res, body });
    }, { raw });
  }

  route('GET', 'voice/status', null, async ({ stt, tts, signal }) => {
    const [a, b] = await Promise.all([probe(stt, false, signal), probe(tts, true, signal)]);
    // `engine`: who speaks a reply. With 'browser' the server above is not asked by the page or by a call.
    return { stt: a, tts: { engine: engineFor(tts), ...b } };
  });
  // An old single voice (`tts.voice`), global or in a space, moves into the slot of its language once the engine
  // says which languages it speaks: at boot, and whenever the voice list is read.
  function migrateAll(list) {
    const { store } = ctx;
    const now = store.state.settings;
    if (now?.voice?.tts?.voice !== undefined) {
      const voice = migrate(now.voice, list);
      if (voice !== now.voice) {
        voice.tts.voices = { ...Object.fromEntries(LANGS.map((l) => [l, null])), ...voice.tts.voices };
        const { settings } = store.apply({ op: 'settings', settings: { ...now, voice } });
        ctx.broadcast({ type: 'settings', settings });
      }
    }
    for (const [id, sp] of Object.entries(store.state.spaces || {})) {
      const voice = migrate(sp.voice, list);
      if (voice !== sp.voice) store.apply({ op: 'space.voice', space: id, voice: Object.keys(voice).length ? voice : null });
    }
  }
  const legacy = () => [ctx.store.state.settings?.voice, ...Object.values(ctx.store.state.spaces || {}).map((s) => s.voice)]
    .some((v) => v?.tts?.voice !== undefined);
  setImmediate(async () => {
    const tts = ctx.store.state.settings?.voice?.tts;
    if (!legacy()) return;
    let list = null;
    if (tts?.url) list = await voices(tts, AbortSignal.timeout(10000)).catch(() => null);
    migrateAll(list);
  });

  route('GET', 'tts/voices', 'tts', async ({ tts, signal }) => {
    const list = await voices(tts, signal);
    if (legacy()) migrateAll(list);
    return { voices: list };
  });

  // With no voice named, each paragraph is read in its language's voice (lib/lang.js): one engine request per run
  // of paragraphs in one language. With `run` the reading is that run alone, and runs also split where the speed
  // changes, not only the voice. → { runs: what to ask the engine for, count: how many runs the text has, speak }.
  function reading({ stt, tts }, { text, voice, run, stream = true }, signal) {
    if (typeof text !== 'string' || !text.trim()) throw fail(400, 'need text');
    if (voice != null && typeof voice !== 'string') throw fail(400, 'invalid voice');
    if (run != null && !(Number.isInteger(run) && run >= 0)) throw fail(400, 'invalid run');
    const runs = voice != null ? [{ text, voice }]
      : segments(text, stt.language).map((r) => ({ text: r.text, voice: voiceFor(tts, r.lang), speed: speedFor(tts, r.lang) }))
        .reduce((all, r) => {
          const last = all.at(-1);
          if (last && last.voice === r.voice && (run == null || last.speed === r.speed)) last.text += '\n\n' + r.text;
          else all.push(r);
          return all;
        }, []);
    if (run != null && run >= runs.length) throw fail(400, 'no run ' + run);
    const speak = (run) => request(tts.url + '/v1/audio/speech', signal, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: run.text, voice: run.voice, params: tts.params,
        ...(stream ? { stream: true } : { response_format: 'wav' }) }),
    }).then((r) => {
      if (!r.body) throw fail(502, 'missing audio');
      return r;
    });
    return { runs: run != null ? [runs[run]] : runs, count: runs.length, speak };
  }

  // For a browser that speaks by itself (`tts.engine` is 'browser'): the text as runs of one language, each with
  // the speed of that language's voice. Which voice says it is the device's own choice.
  function runsOf({ stt, tts }, text) {
    if (typeof text !== 'string' || !text.trim()) throw fail(400, 'need text');
    return segments(text, stt.language).map((r) => ({ text: r.text, lang: r.lang, speed: speedFor(tts, r.lang) }));
  }
  route('POST', 'tts/runs', null, async ({ stt, tts, body }) => ({ runs: runsOf({ stt, tts }, body.text) }));

  // For a program inside the server (a call, lib/call): the words of a recording, and one run of a text as PCM,
  // in the settings of that terminal's space.
  const serviceFor = (terminal, service) => {
    const voice = effectiveFor(ctx, { terminal });
    if (!voice[service].url) throw fail(503, service + ' disabled in Settings');
    return voice;
  };
  ctx.voice = {
    // Who speaks in that terminal's space ('server' or 'browser'), and the runs a browser is given to say.
    engine: (terminal) => engineFor(effectiveFor(ctx, { terminal }).tts),
    runs: (terminal, text) => runsOf(effectiveFor(ctx, { terminal }), text),
    transcribe: (terminal, audio, signal) => transcribe(serviceFor(terminal, 'stt').stt, audio, 'audio/wav', signal),
    // → { body: the PCM as it comes, rate: its sample rate, speed: how fast to play it, runs: how many the text has }
    async speech(terminal, text, run, signal) {
      const { runs, count, speak } = reading(serviceFor(terminal, 'tts'), { text, run }, signal);
      const r = await speak(runs[0]);
      return { body: r.body, rate: Number(r.headers.get('x-sample-rate')) || 24000, speed: runs[0].speed || 1, runs: count };
    },
  };

  // One response in the engine's format, the runs streamed back to back. With `run` (the page, which plays each
  // language at its own speed) the answer is that run alone: `x-speech-runs` says how many there are and
  // `x-speech-rate` how fast this one is played.
  route('POST', 'tts/speech', 'tts', async ({ stt, tts, signal, body, res }) => {
    // The CLI round-trips a WAV file through transcription.
    const stream = body.stream !== false;
    const { runs, count, speak } = reading({ stt, tts }, { ...body, stream }, signal);
    if (body.run != null) {
      res.setHeader('x-speech-runs', count);
      if (runs[0].speed) res.setHeader('x-speech-rate', runs[0].speed);
    }
    const first = await speak(runs[0]);
    res.setHeader('content-type', first.headers.get('content-type') || (stream ? 'audio/pcm' : 'audio/wav'));
    const rate = first.headers.get('x-sample-rate');
    if (rate) res.setHeader('x-sample-rate', rate);
    if (runs.length === 1) {
      await pipeline(first.body, res, { signal });
      return;
    }
    if (!stream) {
      const files = [Buffer.from(await first.arrayBuffer())];
      for (const run of runs.slice(1)) files.push(Buffer.from(await (await speak(run)).arrayBuffer()));
      const wav = joinWav(files);
      if (!wav) throw fail(502, 'expected WAV audio');
      res.end(wav);
      return;
    }
    // PCM, 16-bit: the next run is asked for while this one still streams. A run that ends on half a sample is padded
    // so the next starts on a whole one.
    let r = first;
    for (let i = 0; i < runs.length; i++) {
      const next = i + 1 < runs.length ? speak(runs[i + 1]) : null;
      next?.catch(() => {});
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.length;
        if (!res.write(chunk)) await new Promise((ok) => res.once('drain', ok));
        signal.throwIfAborted();
      }
      if (size % 2 && next) res.write(Buffer.alloc(1));
      if (next) r = await next;
    }
    res.end();
  });
  route('POST', 'stt/transcribe', 'stt', async ({ stt, signal, req }) => {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 20 * 1024 * 1024) throw fail(413, 'audio exceeds 20 MB');
      chunks.push(chunk);
    }
    if (!size) throw fail(400, 'need audio');
    const type = (req.headers['content-type'] || 'audio/wav').split(';')[0];
    return transcribe(stt, Buffer.concat(chunks), type, signal);
  }, true);
};
