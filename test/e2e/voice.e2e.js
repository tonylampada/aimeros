const test = require('node:test');
const assert = require('node:assert/strict');
const { open, PHONE } = require('./harness');

test('Voice inherits global settings, scopes replies and ignores history and repeated events', async t => {
  const app = await open({ spaces: [{ name: 'Review' }], viewport: PHONE });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  const conv = space.tabs[0].terminal;
  await page.evaluate(conv => AM.select({ conv, mode: 'chat' }), conv);
  await page.route('**/api/voice/status*', r => r.fulfill({ json: { stt: { ok: true }, tts: { ok: true } } }));
  await page.route('**/api/tts/voices*', r => r.fulfill({ json: { voices: [{ id: 'nora', name: 'Nora', langs: ['en'] }] } }));
  const spoken = [];
  await page.route('**/api/tts/speech*', async r => {
    spoken.push([new URL(r.request().url()).searchParams.get('space'), r.request().postDataJSON().text]);
    // A pending response makes stop deterministic.
    await r.request().response();
  });
  await page.evaluate(() => AM.emit('settings.open'));
  await page.click('[data-section=voice]');
  await page.fill('#voice [name=stt]', 'http://localhost:8878');
  await page.fill('#voice [name=tts]', 'http://localhost:8883');
  // Auto-read is the composer's, not a setting; its button is there only while read-aloud is configured.
  assert.equal(await page.locator('#voice [name=auto]').count(), 0);
  assert.doesNotMatch(await page.textContent('#voice'), /Auto-read/);
  assert.equal(await page.locator('#autoread').isVisible(), false);
  await page.click('#voice [type=submit]');
  await page.waitForSelector('#mic');
  await page.click('[data-scope=space]');
  await page.selectOption('#voice [name=voice-en]', 'nora');
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => AM.space().voice?.tts?.voices?.en === 'nora');
  assert.deepEqual(await page.evaluate(() => AM.space().voice), { tts: { voices: { en: 'nora' } } });
  await page.click('#settings [data-dismiss]');
  // One tap turns it on, says so, and keeps it on this device; the row still fits a phone.
  const auto = page.locator('#autoread');
  await auto.waitFor();
  assert.equal(await auto.getAttribute('aria-label'), 'Auto-read new replies');
  assert.equal(await auto.getAttribute('title'), 'Auto-read new replies');
  assert.equal(await auto.getAttribute('aria-pressed'), 'false');
  await auto.click();
  assert.equal(await auto.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.autoRead), '1');
  await page.waitForSelector('.toast:has-text("Reading new replies aloud")');
  await auto.click();
  assert.equal(await auto.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => localStorage.autoRead), '0');
  await auto.click();
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.evaluate(conv => AM.select({ conv, mode: 'chat' }), conv);
  await page.waitForSelector('#autoread[aria-pressed=true]');
  const boxes = await page.evaluate(() => ['#attach', '#autoread', '#mic', '#send'].map(s => document.querySelector(s).getBoundingClientRect().toJSON()));
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].left >= boxes[i - 1].right, 'the composer controls do not overlap');
  assert.ok(boxes.at(-1).right <= 390);
  await page.evaluate(t => {
    AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', text: 'Old', id: 'a' }] });
    const reply = { type: 'items', t, items: [{ role: 'assistant', text: '**New** reply', id: 'b' }] };
    AM.emit('live', reply);
    AM.emit('live', reply);
  }, conv);
  await page.waitForSelector('[data-speak="a:b"][aria-pressed=true]');
  await page.click('[data-speak="a:b"]');
  await page.waitForSelector('[data-speak="a:b"][aria-pressed=false]');
  assert.deepEqual(spoken, [[space.id, 'New reply']]);
  await page.evaluate(() => AM.emit('settings.open', 'space'));
  await page.click('[data-section=voice]');
  await page.click('[data-reset]');
  await page.waitForFunction(() => AM.space().voice === null);
  await page.click('[data-scope=global]');
  await page.fill('#voice [name=tts]', '');
  await page.fill('#voice [name=stt]', '');
  await page.click('#voice [type=submit]');
  await page.waitForSelector('#mic', { state: 'hidden' });
  await page.waitForSelector('#autoread', { state: 'hidden' });
  assert.equal(await page.locator('#msgs [data-speak]').count(), 0);
});

test('a voice per language: each select lists its own voices with their gender, previews and saves its slot', async t => {
  const app = await open({ spaces: [{ name: 'Langs' }] });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  await page.evaluate(() => fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { tts: { url: 'http://localhost:8883' } } }) }));
  await page.route('**/api/voice/status*', r => r.fulfill({ json: { stt: { ok: true }, tts: { ok: true } } }));
  await page.route('**/api/tts/voices*', r => r.fulfill({ json: { voices: [
    { id: 'ana', name: 'Ana', langs: ['pt'], gender: 'female' },
    { id: 'nora', name: 'Nora', langs: ['en'], gender: 'female' },
    { id: 'liam', name: 'Liam', langs: ['en'], gender: 'male' },
    { id: 'echo', name: 'Echo' },
  ] } }));
  const spoken = [];
  await page.route('**/api/tts/speech*', async r => {
    const { text, voice } = r.request().postDataJSON();
    spoken.push([new URL(r.request().url()).searchParams.get('space'), voice, text]);
    await r.request().response();
  });
  await page.evaluate(() => AM.emit('settings.open'));
  await page.click('[data-section=voice]');
  const options = name => page.locator(`#voice [name=${name}] option`).allTextContents();
  await page.waitForFunction(() => document.querySelectorAll('#voice [name=voice-en] option').length === 4);
  assert.deepEqual(await options('voice-pt'), ['Engine default', 'Ana · female', 'Echo']);
  assert.deepEqual(await options('voice-en'), ['Engine default', 'Nora · female', 'Liam · male', 'Echo']);
  assert.match(await page.textContent('#voice'), /Portuguese voice[\s\S]*English voice/);

  // ▶ reads a sample in that language with the voice selected, saved or not; ■ stops it.
  await page.selectOption('#voice [name=voice-en]', 'liam');
  await page.click('#voice [data-preview=en]');
  await page.waitForSelector('#voice [data-preview=en][aria-pressed=true]');
  assert.equal(await page.textContent('#voice [data-preview=en]'), '■');
  await page.click('#voice [data-preview=en]');
  await page.waitForSelector('#voice [data-preview=en][aria-pressed=false]');
  assert.equal(await page.textContent('#voice [data-preview=en]'), '▶');
  await page.selectOption('#voice [name=voice-pt]', 'ana');
  await page.click('#voice [data-preview=pt]');
  await page.click('#voice [data-preview=pt]');
  assert.deepEqual(spoken.map(([sp, v]) => [sp, v]), [[null, 'liam'], [null, 'ana']]);
  assert.match(spoken[0][2], /English/);
  assert.match(spoken[1][2], /português/);

  // Save writes both slots globally; a space overrides one and inherits the other.
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => fetch('/api/settings').then(r => r.json()).then(s => s.voice.tts.voices.pt === 'ana'));
  const global = await page.evaluate(() => fetch('/api/settings').then(r => r.json()));
  assert.deepEqual(global.voice.tts.voices, { pt: 'ana', en: 'liam' });
  await page.click('[data-scope=space]');
  await page.waitForFunction(() => document.querySelector('#voice [name=voice-en]')?.value === 'liam');
  assert.equal(await page.inputValue('#voice [name=voice-pt]'), 'ana');
  await page.selectOption('#voice [name=voice-pt]', 'echo');
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => AM.space().voice?.tts?.voices?.pt === 'echo');
  assert.deepEqual(await page.evaluate(() => AM.space().voice), { tts: { voices: { pt: 'echo' } } });
  const scoped = await page.evaluate(id => fetch('/api/settings?space=' + id).then(r => r.json()), space.id);
  assert.deepEqual(scoped.voice.tts.voices, { pt: 'echo', en: 'liam' });
  await page.waitForSelector('#voice [data-unset="tts.voices.pt"]');
  await page.click('#voice [data-unset="tts.voices.pt"]');
  await page.waitForFunction(() => !AM.space().voice);
  assert.deepEqual(app.errors, []);
});

test('dictation posts mono WAV, edits at the caret and discards the next take', async t => {
  const app = await open({ spaces: [{ name: 'Test' }] });
  t.after(app.stop);
  const { page } = app;
  page.setDefaultTimeout(6000);
  const terminal = app.spaces[0].tabs[0].terminal;
  await page.evaluate(async conv => {
    AM.select({ conv, mode: 'chat' });
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
      tone.connect(dest);
      tone.start();
      return dest.stream;
    };
    await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { stt: { url: 'http://localhost:8878' } } }) });
  }, terminal);
  let wav;
  await page.route('**/api/stt/transcribe*', r => {
    wav = r.request().postDataBuffer();
    return r.fulfill({ json: { text: 'olá' } });
  });
  await page.fill('#input', 'um dois');
  await page.locator('#input').evaluate(el => el.setSelectionRange(2, 2));
  await page.click('#mic');
  await page.waitForSelector('.dict-live:not(:empty)');
  await page.click('#mic');
  await page.waitForSelector('.dict-landed');
  assert.equal(await page.inputValue('#input'), 'um olá dois');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  await page.click('#mic');
  await page.click('.dict-discard');
  assert.equal(await page.inputValue('#input'), 'um olá dois');
});

test('one PCM stream per reply, queued through playback, Stop disconnects the engine', { timeout: 15000 }, async t => {
  const { once } = require('node:events');
  const engine = require('node:http').createServer();
  const requests = [];
  engine.on('request', async (req, res) => {
    if (req.url !== '/v1/audio/speech') return res.end('{}');
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { 'content-type': 'audio/pcm', 'x-sample-rate': '16000' });
    res.write(Buffer.alloc(1));
    if (requests.length === 1) res.end(Buffer.alloc(15999));
    else {
      res.once('close', () => engine.emit('cancelled'));
      res.write(Buffer.alloc(64000));
    }
  });
  engine.listen(0, '127.0.0.1');
  await once(engine, 'listening');
  t.after(() => { engine.closeAllConnections(); engine.close(); });
  const app = await open({ spaces: [{ name: 'Speech' }] });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(3500);
  const url = 'http://127.0.0.1:' + engine.address().port;
  const text = 'Primeira frase. Outra frase bem comprida! '.repeat(8).trim();
  await page.evaluate(async ({ url, conv }) => {
    await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { tts: { url } } }) });
    // The server's own chat for this shell, an empty one, comes first: later it would replace the one put in below.
    const loaded = new Promise(ok => AM.on('live', m => { if (m.type === 'chat' && m.t === conv) ok(); }));
    AM.select({ conv, mode: 'chat' });
    await loaded;
    window.started = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer.length > 1) started.push(this);
      return start.apply(this, args);
    };
  }, { url, conv: space.tabs[0].terminal });
  await page.evaluate(({ t, text }) => {
    AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', text, id: 'first' }] });
  }, { t: space.tabs[0].terminal, text });
  await page.click('[data-speak="a:first"]');
  await page.evaluate(t => {
    localStorage.autoRead = '1';
    AM.emit('live', { type: 'items', t, items: [{ role: 'assistant', text: 'Segundo.', id: 'second' }] });
  }, space.tabs[0].terminal);
  await page.waitForFunction(() => started.length && started[0].buffer.sampleRate === 16000);
  assert.deepEqual(requests.map(r => r.input), [text]);
  assert.equal(requests[0].stream, true);
  await page.waitForFunction(() => started.reduce((n, s) => n + s.buffer.length, 0) > 8000);
  assert.deepEqual(requests.map(r => r.input), [text, 'Segundo.']);
  const cancelled = once(engine, 'cancelled');
  await page.click('button[title="Stop"]');
  await cancelled;
  assert.equal(await page.evaluate(() => started.at(-1).context.state === "running" &&
    [...document.querySelectorAll('audio')].every(el => el.paused && !el.srcObject)), true);
});

test('a speed per voice: chosen beside the voice, heard in the preview before saving, saved per scope, and each language of a reply plays at its own', { timeout: 30000 }, async t => {
  const { once } = require('node:events');
  // One second of a 200 Hz tone at 16 kHz for whatever is asked.
  const tone = Buffer.alloc(32000);
  for (let i = 0; i < 16000; i++) tone.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 200 * i / 16000)), i * 2);
  const requests = [];
  const engine = require('node:http').createServer(async (req, res) => {
    if (req.url !== '/v1/audio/speech') return res.end('{"voices":[]}');
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body).input);
    res.writeHead(200, { 'content-type': 'audio/pcm', 'x-sample-rate': '16000' });
    res.end(tone);
  });
  engine.listen(0, '127.0.0.1');
  await once(engine, 'listening');
  t.after(() => { engine.closeAllConnections(); engine.close(); });
  const app = await open({ spaces: [{ name: 'Speed' }] });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  const conv = space.tabs[0].terminal;
  await page.evaluate(async ({ url, conv }) => {
    await fetch('/api/settings', { method: 'PATCH', body: JSON.stringify({ voice: { tts: { url } } }) });
    const loaded = new Promise(ok => AM.on('live', m => { if (m.type === 'chat' && m.t === conv) ok(); }));
    AM.select({ conv, mode: 'chat' });
    await loaded;
    // What the player schedules: the samples it was given, after any stretch.
    window.played = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer.length > 1) played += this.buffer.length;
      return start.apply(this, args);
    };
  }, { url: 'http://127.0.0.1:' + engine.address().port, conv });
  // Plays `click`'s button to the end and says how many samples went to the player.
  const samples = async (button) => {
    await page.evaluate(() => { played = 0; });
    await page.click(button);
    await page.waitForSelector(button + '[aria-pressed=true]');
    await page.waitForSelector(button + '[aria-pressed=false]');
    return page.evaluate(() => played);
  };
  const near = (got, want) => assert.ok(Math.abs(got - want) < 16000 * 0.03, `${got} samples, about ${want} expected`);

  await page.evaluate(() => AM.emit('settings.open'));
  await page.click('[data-section=voice]');
  for (const lang of ['pt', 'en']) {
    assert.deepEqual(await page.locator(`#voice [name=speed-${lang}] option`).allTextContents(), ['1.0x', '1.2x', '1.5x', '2.0x']);
    assert.equal(await page.inputValue(`#voice [name=speed-${lang}]`), '1');
  }
  // Each speed sits in its voice's row, between the voice and its preview.
  const boxes = await page.evaluate(() => ['voice-en', 'speed-en'].map(n => document.querySelector(`#voice [name=${n}]`).getBoundingClientRect().toJSON())
    .concat(document.querySelector('#voice [data-preview=en]').getBoundingClientRect().toJSON()));
  assert.ok(boxes[0].right <= boxes[1].left && boxes[1].right <= boxes[2].left && Math.abs(boxes[0].top - boxes[1].top) < 4);

  // At 1.0x the audio goes to the player untouched; at 2.0x half of it does, chosen but not saved yet.
  assert.equal(await samples('#voice [data-preview=en]'), 16000);
  await page.selectOption('#voice [name=speed-en]', '2');
  near(await samples('#voice [data-preview=en]'), 8000);
  assert.equal(await samples('#voice [data-preview=pt]'), 16000);
  assert.equal((await page.evaluate(() => fetch('/api/settings').then(r => r.json()))).voice.tts.speed, undefined);

  // Saved globally; a space shows it, overrides the other language and can give it back.
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => fetch('/api/settings').then(r => r.json()).then(s => s.voice.tts.speed?.en === 2));
  assert.deepEqual((await page.evaluate(() => fetch('/api/settings').then(r => r.json()))).voice.tts.speed, { en: 2 });
  await page.click('[data-scope=space]');
  await page.waitForFunction(() => document.querySelector('#voice [name=speed-en]')?.value === '2');
  assert.equal(await page.inputValue('#voice [name=speed-pt]'), '1');
  assert.equal(await page.locator('#voice [data-unset]').count(), 0);
  await page.selectOption('#voice [name=speed-pt]', '1.5');
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => AM.space().voice?.tts?.speed?.pt === 1.5);
  assert.deepEqual(await page.evaluate(() => AM.space().voice), { tts: { speed: { pt: 1.5 } } });
  await page.waitForSelector('#voice [data-unset="tts.speed.pt"]');
  assert.equal(await page.textContent('#voice [data-unset="tts.speed.pt"]'), 'Use global speed');
  assert.equal(await page.locator('#voice [data-unset]').count(), 1);
  // Test reads in the dictation language (none: Portuguese), at that voice's speed here.
  near(await samples('#voice [data-speak=test]'), 16000 / 1.5);
  await page.click('#settings [data-dismiss]');

  // A reply in both languages: a request per language, Portuguese at the space's 1.5x, English at the global 2.0x.
  requests.length = 0;
  await page.evaluate(t => {
    AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', id: 'mix', text: 'Agora o deploy está no ar e tudo passou.\n\nThe tests are all green and you can check the logs.' }] });
  }, conv);
  near(await samples('[data-speak="a:mix"]'), 16000 / 1.5 + 8000);
  assert.deepEqual(requests, ['Agora o deploy está no ar e tudo passou.', 'The tests are all green and you can check the logs.']);

  // Back to the global speed: Portuguese at 1.0x again.
  await page.evaluate(() => AM.emit('settings.open', 'space'));
  await page.click('[data-section=voice]');
  await page.click('#voice [data-unset="tts.speed.pt"]');
  await page.waitForFunction(() => !AM.space().voice);
  await page.click('#settings [data-dismiss]');
  near(await samples('[data-speak="a:mix"]'), 16000 + 8000);
  assert.deepEqual(app.errors, []);
});
