const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { boot } = require('./helpers/core');
const { open } = require('../lib/store');

test('terminal voice overrides survive global changes and the CLI sends speech back as multipart audio', async (t) => {
  const app = await boot();
  t.after(app.stop);
  const env = { ...app.env, HC_TERMINAL_ID: app.spaces[0].tabs[0].terminal };
  const run = async (...args) => JSON.parse((await execFile('bin/aimeros', args, { env })).stdout);
  const requests = {};
  const audio = Buffer.from([0, 255, 42]);
  const engine = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests[req.url] = Buffer.concat(chunks);
    if (req.url === '/v1/audio/speech') {
      res.setHeader('content-type', 'audio/wav');
      res.end(audio);
    } else if (req.url === '/v1/voices') res.end('{"voices":["Nora"]}');
    else if (req.url === '/health') res.end('{}');
    else if (req.url === '/transcribe') res.end('{"text":" olá "}');
    else res.writeHead(404).end();
  });
  engine.listen(0, '127.0.0.1');
  await once(engine, 'listening');
  t.after(() => engine.close());
  const url = 'http://127.0.0.1:' + engine.address().port;
  await run('settings', 'set', 'voice.tts.voices.pt', 'Nora', 'voice.stt.language', 'pt');
  await run('settings', 'set', '--global', 'voice.stt.url', url, 'voice.tts.url', url,
    'voice.stt.language', 'en', 'voice.tts.params.cfg_value', '2', 'voice.tts.params.inference_timesteps', '14');
  assert.equal(await run('settings', 'get', '--global', 'voice.tts.voices.pt'), null);
  const status = await run('voice', 'status');
  assert.equal(status.stt.ok, true);
  assert.deepEqual(status.tts.voices, ['Nora']);
  assert.deepEqual(await run('voice', 'test', 'olá'), { spoken: 'olá', transcribed: 'olá' });
  const speech = JSON.parse(requests['/v1/audio/speech']);
  assert.equal(speech.voice, 'Nora');
  assert.deepEqual(speech.params, { cfg_value: 2, inference_timesteps: 14 });
  assert.ok(requests['/transcribe'].includes(audio));
  assert.match(requests['/transcribe'].toString(), /name="language"\r\n\r\npt/);
  assert.equal(open(app.stateDir).state.spaces[app.spaces[0].id].voice.tts.voices.pt, 'Nora');
  await run('settings', 'set', 'voice', 'null');
  assert.equal(await run('settings', 'get', 'voice.tts.voices.pt'), null);
});

test('a speed per voice: 1 unless set, one of the four, global and per space, old settings unchanged', async (t) => {
  const { merge, mergeSpace, spaceVoice, speedFor, effective, defaults, SPEEDS, SPACE_KEYS } = require('../lib/voice');
  assert.deepEqual(SPEEDS, [1, 1.2, 1.5, 2]);
  // Settings from before speeds: nothing to migrate, every voice at 1.
  const old = defaults({});
  assert.equal(old.tts.speed, undefined);
  assert.equal(speedFor(old.tts, 'pt'), 1);
  assert.equal(speedFor(old.tts, 'en'), 1);
  // One language set leaves the other, the voices and the engine alone.
  const set = merge({ ...old, tts: { ...old.tts, url: 'http://b.test', voices: { pt: 'ana', en: null } } }, { tts: { speed: { pt: 1.5 } } });
  assert.deepEqual(set.tts, { url: 'http://b.test', voices: { pt: 'ana', en: null }, params: {}, speed: { pt: 1.5 } });
  assert.equal(speedFor(set.tts, 'pt'), 1.5);
  assert.equal(speedFor(set.tts, 'en'), 1);
  assert.deepEqual(merge(set, { tts: { speed: { en: 2, pt: 1 } } }).tts.speed, { pt: 1, en: 2 });
  for (const bad of [{ pt: 1.3 }, { pt: '1.5' }, { pt: null }, { pt: 0 }, { fr: 1.5 }, 1.5]) {
    assert.throws(() => merge(set, { tts: { speed: bad } }), { status: 400 }, JSON.stringify(bad));
  }
  // A space overrides a speed like a voice; what it does not set comes from the global settings.
  assert.ok(SPACE_KEYS.includes('tts.speed.pt') && SPACE_KEYS.includes('tts.speed.en'));
  const override = mergeSpace({ tts: { voices: { en: 'nora' } } }, { tts: { speed: { en: 1.2 } } });
  assert.deepEqual(override, { tts: { voices: { en: 'nora' }, speed: { en: 1.2 } } });
  assert.deepEqual(spaceVoice({ ...override, stt: { url: 'http://old.test' } }), override);
  assert.throws(() => mergeSpace(override, { tts: { speed: { en: 3 } } }), { status: 400 });
  const ctx = { store: { state: { settings: { voice: set } } }, spaceFor: () => ({ voice: override }) };
  const eff = effective(ctx, new URL('http://x/?space=s'));
  assert.deepEqual(eff.tts.speed, { pt: 1.5, en: 1.2 });
  assert.deepEqual(eff.tts.voices, { pt: 'ana', en: 'nora' });
  assert.deepEqual(effective(ctx, new URL('http://x/')).tts.speed, { pt: 1.5 });

  // Through the routes and the CLI.
  const app = await boot();
  t.after(app.stop);
  const sp = app.spaces[0];
  const env = { ...app.env, HC_TERMINAL_ID: sp.tabs[0].terminal };
  const run = async (...args) => JSON.parse((await execFile('bin/aimeros', args, { env })).stdout);
  await run('settings', 'set', '--global', 'voice.tts.speed.pt', '1.5');
  await run('settings', 'set', 'voice.tts.speed.en', '1.2');
  assert.equal(await run('settings', 'get', 'voice.tts.speed.pt'), 1.5);
  assert.equal(await run('settings', 'get', 'voice.tts.speed.en'), 1.2);
  assert.deepEqual((await (await fetch(app.url + '/api/settings')).json()).voice.tts.speed, { pt: 1.5 });
  assert.deepEqual(open(app.stateDir).state.spaces[sp.id].voice, { tts: { speed: { en: 1.2 } } });
  await assert.rejects(execFile('bin/aimeros', ['settings', 'set', '--global', 'voice.tts.speed.pt', '3'], { env }), (e) => /invalid voice.tts.speed.pt/.test(e.stderr));
});

test('disconnect cancels an in-flight OpenAI transcription', { timeout: 8000 }, async (t) => {
  const app = await boot();
  t.after(app.stop);
  const engine = http.createServer((req, res) => {
    req.resume();
    if (req.url === '/transcribe') return res.writeHead(404).end();
    res.on('close', () => engine.emit('cancelled'));
    engine.emit('started', req.url);
  });
  engine.listen(0, '127.0.0.1');
  await once(engine, 'listening');
  t.after(() => { engine.closeAllConnections(); engine.close(); });
  const url = 'http://127.0.0.1:' + engine.address().port;
  const patch = (voice) => fetch(app.url + '/api/settings', { method: 'PATCH', body: JSON.stringify({ voice }) });
  assert.equal((await patch({ stt: { url: 'file:///bad' } })).status, 400);
  assert.equal((await patch({ stt: { url } })).status, 200);
  const controller = new AbortController();
  const started = once(engine, 'started');
  const cancelled = once(engine, 'cancelled');
  const pending = fetch(app.url + '/api/stt/transcribe', { method: 'POST', body: 'audio', signal: controller.signal });
  assert.deepEqual(await started, ['/v1/audio/transcriptions']);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await cancelled;
});

test('a space overrides only the voice and the language; stale engine overrides are ignored', async (t) => {
  const app = await boot();
  t.after(app.stop);
  const sp = app.spaces[0];
  const patch = (body) => fetch(app.url + '/api/space/voice', { method: 'PATCH', body: JSON.stringify({ space: sp.id, ...body }) });
  await fetch(app.url + '/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: 'http://a.test' }, tts: { url: 'http://b.test', params: { cfg_value: 1 } } } }) });

  // Engine keys are refused, alone or beside allowed ones, and nothing is stored.
  for (const voice of [{ stt: { url: 'http://x.test' } }, { tts: { params: { cfg_value: 3 } } }, { tts: { voices: { pt: 'Nora' }, url: 'http://x.test' } },
    { tts: { voice: 'Nora' } }, { tts: { voices: { fr: 'Nora' } } }]) {
    const r = await patch({ voice });
    assert.equal(r.status, 400, JSON.stringify(voice));
    assert.match((await r.json()).error, /global only/);
  }
  assert.equal(open(app.stateDir).state.spaces[sp.id]?.voice, undefined);
  assert.equal((await patch({ voice: { tts: { voices: { pt: 'Nora' } }, stt: { language: 'pt' } } })).status, 200);
  assert.equal((await patch({ voice: { tts: { voices: { en: 'Ada' } } } })).status, 200);

  // An override written before the rule: its engine keys stay stored but count for nothing.
  const store = open(app.stateDir);
  assert.deepEqual(store.state.spaces[sp.id].voice, { tts: { voices: { pt: 'Nora', en: 'Ada' } }, stt: { language: 'pt' } });
  const settings = await (await fetch(app.url + '/api/settings?space=' + sp.id)).json();
  assert.deepEqual(settings.voice.tts.voices, { pt: 'Nora', en: 'Ada' });
  const global = await (await fetch(app.url + '/api/settings')).json();
  assert.deepEqual(global.voice.tts.voices, { pt: null, en: null });
  const { spaceVoice, mergeSpace } = require('../lib/voice');
  const stale = { stt: { url: 'http://old.test', language: 'pt' }, tts: { url: 'http://old.test', voice: 'Nora', params: { cfg_value: 9 } } };
  assert.deepEqual(spaceVoice(stale), { stt: { language: 'pt' }, tts: { voice: 'Nora' } });
  assert.equal(spaceVoice({ stt: { url: 'http://old.test' } }), null);
  // The old single voice is kept (and still read) for the languages the space has not set again.
  assert.deepEqual(mergeSpace(stale, { tts: { voices: { en: 'Ada' } } }), { stt: { language: 'pt' }, tts: { voices: { en: 'Ada' }, voice: 'Nora' } });
  const { effective } = require('../lib/voice');
  const ctx = { store: { state: { settings: { voice: { stt: { url: 'http://a.test', language: null }, tts: { url: 'http://b.test', voices: { pt: null, en: null }, params: { cfg_value: 1 } } } } } },
    spaceFor: () => ({ voice: stale }) };
  assert.deepEqual(effective(ctx, new URL('http://x/?space=s')), { stt: { url: 'http://a.test', language: 'pt' }, tts: { url: 'http://b.test', voices: { pt: 'Nora', en: 'Nora' }, params: { cfg_value: 1 } } });

  // The CLI refuses an engine key in a space before it asks.
  const env = { ...app.env, HC_TERMINAL_ID: sp.tabs[0].terminal };
  await assert.rejects(execFile('bin/aimeros', ['settings', 'set', 'voice.tts.url', 'http://x.test'], { env }), (e) => /global only/.test(e.stderr));
  await execFile('bin/aimeros', ['settings', 'set', '--global', 'voice.tts.url', 'http://c.test'], { env });
  assert.equal((await execFile('bin/aimeros', ['settings', 'get', 'voice.tts.url'], { env })).stdout.trim(), 'http://c.test');
});

test('who speaks: a server unless the browser is chosen, global only; the browser is given the text as runs of one language', async (t) => {
  const { merge, mergeSpace, engineFor, defaults, ENGINES } = require('../lib/voice');
  assert.deepEqual(ENGINES, ['server', 'browser']);
  // Settings from before it: nothing stored, and the server speaks.
  const old = defaults({});
  assert.equal(old.tts.engine, undefined);
  assert.equal(engineFor(old.tts), 'server');
  assert.equal(engineFor(undefined), 'server');
  const set = merge({ ...old, tts: { ...old.tts, url: 'http://b.test' } }, { tts: { engine: 'browser' } });
  assert.equal(engineFor(set.tts), 'browser');
  assert.equal(set.tts.url, 'http://b.test', 'the server stays set, for the way back');
  assert.equal(engineFor(merge(set, { tts: { engine: 'server' } }).tts), 'server');
  for (const bad of ['chrome', '', null, true]) assert.throws(() => merge(set, { tts: { engine: bad } }), { status: 400 }, JSON.stringify(bad));
  assert.throws(() => mergeSpace({}, { tts: { engine: 'browser' } }), { status: 400, message: /global only/ });

  const app = await boot();
  t.after(app.stop);
  const sp = app.spaces[0];
  const env = { ...app.env, HC_TERMINAL_ID: sp.tabs[0].terminal };
  const post = (path, body) => fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await (await fetch(app.url + '/api/voice/status')).json()).tts.engine, 'server');
  await assert.rejects(execFile('bin/aimeros', ['settings', 'set', 'voice.tts.engine', 'browser'], { env }), (e) => /global only/.test(e.stderr));
  await assert.rejects(execFile('bin/aimeros', ['settings', 'set', '--global', 'voice.tts.engine', 'chrome'], { env }), (e) => /invalid voice.tts.engine/.test(e.stderr));
  await execFile('bin/aimeros', ['settings', 'set', '--global', 'voice.tts.engine', 'browser', 'voice.tts.speed.en', '1.5'], { env });
  await execFile('bin/aimeros', ['settings', 'set', 'voice.tts.speed.pt', '2'], { env });
  assert.equal((await execFile('bin/aimeros', ['settings', 'get', 'voice.tts.engine'], { env })).stdout.trim(), 'browser');
  assert.equal((await (await fetch(app.url + '/api/settings')).json()).voice.tts.engine, 'browser');
  assert.equal((await (await fetch(app.url + '/api/settings?space=' + sp.id)).json()).voice.tts.engine, 'browser');
  assert.equal((await (await fetch(app.url + '/api/voice/status')).json()).tts.engine, 'browser');

  // No server is needed for the runs: the text by language, each with the speed of its voice, a space's over the global.
  const text = 'Olá, tudo bem com você?\n\nThis is what the other one said about it.\n\nAnd this is the same language.';
  const global = await (await post('/api/tts/runs', { text })).json();
  assert.deepEqual(global, { runs: [
    { text: 'Olá, tudo bem com você?', lang: 'pt', speed: 1 },
    { text: 'This is what the other one said about it.\n\nAnd this is the same language.', lang: 'en', speed: 1.5 },
  ] });
  const inSpace = await (await post('/api/tts/runs?space=' + sp.id, { text })).json();
  assert.deepEqual(inSpace.runs.map((r) => [r.lang, r.speed]), [['pt', 2], ['en', 1.5]]);
  assert.equal((await post('/api/tts/runs', { text: '  ' })).status, 400);
  assert.equal((await post('/api/tts/runs', {})).status, 400);
  // The server's own speech is as it was: with no server set, there is none.
  assert.equal((await post('/api/tts/speech', { text })).status, 503);
});
