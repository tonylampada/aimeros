// A voice per language: POST /api/tts/speech reads each paragraph in its language's voice, and an old single voice
// moves into the slot of its language. lib/routes/voice.js mounted alone, against a fake engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { open } = require('../lib/store');

const VOICES = [
  { id: 'ana', name: 'Ana', langs: ['pt'], gender: 'female' },
  { id: 'nora', name: 'Nora', langs: ['en'], gender: 'female' },
  { id: 'liam', name: 'Liam', langs: ['en'], gender: 'male' },
  { id: 'echo', name: 'Echo' },
];

// The fake engine: records which voice got which text; PCM is 3 bytes per request (an odd length on purpose).
async function engine(t) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/v1/voices') return res.end(JSON.stringify({ voices: VOICES }));
    let body = '';
    for await (const c of req) body += c;
    const { input, voice, stream } = JSON.parse(body);
    calls.push({ voice, input, stream: !!stream });
    const n = calls.length;
    if (stream) {
      res.writeHead(200, { 'content-type': 'audio/pcm', 'x-sample-rate': '16000' });
      res.end(Buffer.from([n, n, n]));
    } else {
      const data = Buffer.from([n, n, n, n]);
      const wav = Buffer.alloc(44);
      wav.write('RIFF', 0); wav.writeUInt32LE(36 + data.length, 4); wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24);
      wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(data.length, 40);
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(Buffer.concat([wav, data]));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { url: 'http://127.0.0.1:' + server.address().port, calls };
}

// The voice routes on a store of their own, served over HTTP.
async function mount(t, seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-voice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = open(dir);
  for (const op of seed) store.apply(op);
  const routes = {};
  const broadcasts = [];
  const ctx = {
    store,
    route: (method, p, handler) => { routes[method + ' ' + p] = handler; },
    broadcast: (m) => broadcasts.push(m),
    spaceFor: ({ space }) => ({ id: space, ...store.state.spaces[space] }),
  };
  require('../lib/routes/voice')(ctx);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    try {
      const out = await routes[req.method + ' ' + url.pathname]({ req, res, url, body: raw ? JSON.parse(raw) : {} });
      if (out !== undefined) res.end(JSON.stringify(out));
    } catch (e) {
      if (!res.headersSent) res.writeHead(e.status || 500).end(JSON.stringify({ error: e.message }));
      else res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { store, broadcasts, url: 'http://127.0.0.1:' + server.address().port };
}

const settings = (tts, stt = { url: '', language: 'pt' }) => ({ op: 'settings', settings: { voice: { stt, tts: { params: {}, ...tts } } } });
const speak = (app, body, query = '') => fetch(app.url + '/api/tts/speech' + query, { method: 'POST', body: JSON.stringify(body) });

test('each paragraph in its language\'s voice, one engine request per run, one stream back in order', async (t) => {
  const eng = await engine(t);
  const app = await mount(t, [
    settings({ url: eng.url, voices: { pt: 'ana', en: 'nora' } }, { url: '', language: 'en' }),
    { op: 'space.voice', space: 's1', voice: { tts: { voices: { en: 'liam' } } } },
  ]);
  const text = [
    'Sounds good!', // null: the space's dictation language (en) decides
    'The tests are green.',
    'Agora o deploy está no ar.',
    'ok', // null: follows the paragraph before (pt)
    'Can you check the logs?',
  ].join('\n\n');
  const r = await speak(app, { text, stream: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/pcm');
  assert.equal(r.headers.get('x-sample-rate'), '16000');
  const pcm = [...Buffer.from(await r.arrayBuffer())];
  assert.deepEqual(eng.calls, [
    { voice: 'nora', input: 'Sounds good!\n\nThe tests are green.', stream: true },
    { voice: 'ana', input: 'Agora o deploy está no ar.\n\nok', stream: true },
    { voice: 'nora', input: 'Can you check the logs?', stream: true },
  ]);
  // Three bytes each, padded to whole 16-bit samples between runs, in order.
  assert.deepEqual(pcm, [1, 1, 1, 0, 2, 2, 2, 0, 3, 3, 3]);

  // A space's voice wins for its language; the other comes from the global settings.
  eng.calls.length = 0;
  await (await speak(app, { text: 'The build passed.\n\nO build passou.' }, '?space=s1')).arrayBuffer();
  assert.deepEqual(eng.calls.map((c) => [c.voice, c.input]), [['liam', 'The build passed.'], ['ana', 'O build passou.']]);

  // A named voice reads everything, in one request.
  eng.calls.length = 0;
  await (await speak(app, { text: 'The build passed.\n\nO build passou.', voice: 'echo' })).arrayBuffer();
  assert.deepEqual(eng.calls.map((c) => [c.voice, c.input]), [['echo', 'The build passed.\n\nO build passou.']]);

  // One language: one request, the stream as the engine sent it.
  eng.calls.length = 0;
  const one = await speak(app, { text: 'Tudo certo.\n\nPode seguir.' });
  assert.deepEqual([...Buffer.from(await one.arrayBuffer())], [1, 1, 1]);
  assert.equal(eng.calls.length, 1);

  // WAV (the CLI): the runs as one file.
  eng.calls.length = 0;
  const wav = Buffer.from(await (await speak(app, { text: 'The build passed.\n\nO build passou.', stream: false })).arrayBuffer());
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), 8);
  assert.deepEqual([...wav.subarray(44)], [1, 1, 1, 1, 2, 2, 2, 2]);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
});

test('asked run by run, each comes alone with its speed; runs split where the speed changes too', async (t) => {
  const eng = await engine(t);
  const app = await mount(t, [
    settings({ url: eng.url, voices: { pt: 'ana', en: 'nora' }, speed: { en: 1.2 } }),
    { op: 'space.voice', space: 's1', voice: { tts: { speed: { pt: 2 } } } },
    { op: 'space.voice', space: 's2', voice: { tts: { voices: { pt: 'echo', en: 'echo' } } } },
  ]);
  const text = 'O build passou.\n\nThe tests are green.\n\nAgora o deploy está no ar.';
  const head = async (body, query) => {
    const r = await speak(app, { text, stream: true, ...body }, query);
    return [r.status, r.headers.get('x-speech-runs'), r.headers.get('x-speech-rate'), [...Buffer.from(await r.arrayBuffer())]];
  };
  // Global: pt at 1 (none stored), en at 1.2.
  assert.deepEqual(await head({ run: 0 }), [200, '3', '1', [1, 1, 1]]);
  assert.deepEqual(await head({ run: 1 }), [200, '3', '1.2', [2, 2, 2]]);
  assert.deepEqual(eng.calls.map((c) => [c.voice, c.input]), [['ana', 'O build passou.'], ['nora', 'The tests are green.']]);
  // The space's own speed for pt, the global one for en.
  assert.deepEqual((await head({ run: 2 }, '?space=s1')).slice(0, 3), [200, '3', '2']);
  assert.deepEqual((await head({ run: 1 }, '?space=s1')).slice(0, 3), [200, '3', '1.2']);
  assert.equal(eng.calls.at(-2).input, 'Agora o deploy está no ar.');
  // One voice for both languages: still a run per speed when asked by run, one request for all when not.
  assert.deepEqual((await head({ run: 1 }, '?space=s2')).slice(0, 3), [200, '3', '1.2']);
  eng.calls.length = 0;
  const all = await speak(app, { text, stream: true }, '?space=s2');
  assert.equal(all.headers.get('x-speech-runs'), null);
  assert.equal(all.headers.get('x-speech-rate'), null);
  await all.arrayBuffer();
  assert.deepEqual(eng.calls.map((c) => [c.voice, c.input]), [['echo', text]]);
  // A named voice is one run with no speed of its own; a run that is not there is refused.
  assert.deepEqual((await head({ run: 0, voice: 'liam' })).slice(0, 3), [200, '1', null]);
  for (const run of [3, -1, 1.5, '0']) assert.equal((await head({ run }))[0], 400, String(run));
});

test('no voice for either language: one request in the engine default', async (t) => {
  const eng = await engine(t);
  const app = await mount(t, [settings({ url: eng.url, voices: { pt: null, en: null } })]);
  await (await speak(app, { text: 'Olá.\n\nThe end is near.' })).arrayBuffer();
  assert.deepEqual(eng.calls.map((c) => c.voice), [null]);
});

test('an old single voice moves into the slot of its language, globally and per space, at boot', async (t) => {
  const eng = await engine(t);
  const app = await mount(t, [
    settings({ url: eng.url, voice: 'nora' }),
    { op: 'space.voice', space: 'a', voice: { tts: { voice: 'ana' }, stt: { language: 'en' } } },
    { op: 'space.voice', space: 'b', voice: { tts: { voice: 'echo' } } }, // no langs: both slots
    { op: 'space.voice', space: 'c', voice: { tts: { voice: 'liam', voices: { en: 'nora' } } } }, // a set slot stays; liam is en only
    { op: 'space.voice', space: 'd', voice: { tts: { voice: null } } },
    { op: 'space.voice', space: 'e', voice: { stt: { language: 'pt' } } },
  ]);
  const { state } = app.store;
  for (let i = 0; i < 50 && state === app.store.state; i++) await new Promise((r) => setTimeout(r, 20));
  const s = app.store.state;
  assert.deepEqual(s.settings.voice.tts, { url: eng.url, params: {}, voices: { pt: null, en: 'nora' } });
  assert.deepEqual(s.spaces.a.voice, { tts: { voices: { pt: 'ana' } }, stt: { language: 'en' } });
  assert.deepEqual(s.spaces.b.voice, { tts: { voices: { pt: 'echo', en: 'echo' } } });
  assert.deepEqual(s.spaces.c.voice, { tts: { voices: { en: 'nora' } } });
  assert.equal(s.spaces.d.voice, null);
  assert.deepEqual(s.spaces.e.voice, { stt: { language: 'pt' } });
  assert.equal(app.broadcasts.filter((m) => m.type === 'settings').length, 1);
});

test('an engine that is down leaves the old voice in place and still read; the voice list migrates it later', async (t) => {
  const app = await mount(t, [settings({ url: 'http://127.0.0.1:9', voice: 'nora' })]);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(app.store.state.settings.voice.tts.voice, 'nora');
  const { voiceFor, effective } = require('../lib/voice');
  const v = effective({ store: app.store }, new URL('http://x/'));
  assert.equal(voiceFor(v.tts, 'pt'), 'nora');
  const eng = await engine(t);
  app.store.apply(settings({ url: eng.url, voice: 'nora' }));
  const r = await fetch(app.url + '/api/tts/voices');
  assert.equal((await r.json()).voices.length, 4);
  assert.deepEqual(app.store.state.settings.voice.tts.voices, { pt: null, en: 'nora' });
  assert.equal(app.store.state.settings.voice.tts.voice, undefined);
});
