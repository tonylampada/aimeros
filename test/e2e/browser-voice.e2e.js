// The browser's own voice (Settings → Voice, "Browser voice"; features/browser-voice.js): replies said by
// `speechSynthesis`, with no speech server. Headless Chrome has no voices, so the page gets a stand-in that
// keeps what it was asked to say.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const WebSocket = require('ws');
const { open, PHONE } = require('./harness');

const VOICES = [
  { name: 'Joana', lang: 'pt-PT' }, { name: 'Luciana', lang: 'pt-BR' }, { name: 'Daniel', lang: 'en-GB' },
  { name: 'Samantha', lang: 'en-US' }, { name: 'Amélie', lang: 'fr-FR' },
];
// `voices: null` is a browser with no speech synthesis at all. `window.__said` is every utterance; while
// `window.__hold` is set an utterance goes on until it is cancelled.
function standIn({ voices }) {
  window.__said = [];
  window.__cancels = 0;
  if (!voices) {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
    window.SpeechSynthesisUtterance = undefined;
    return;
  }
  const list = voices.map((v) => ({ voiceURI: 'urn:' + v.name, localService: true, default: false, ...v }));
  let current = null;
  const synth = {
    speaking: false, pending: false,
    getVoices: () => list,
    addEventListener() {}, removeEventListener() {},
    speak(u) {
      window.__said.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang, rate: u.rate, volume: u.volume });
      if (u.volume === 0) return; // the silent one of a tap
      synth.speaking = true;
      current = u;
      u.timers = [setTimeout(() => u.onstart && u.onstart({}), 5), window.__hold ? 0 : setTimeout(() => {
        synth.speaking = false; current = null;
        if (u.onend) u.onend({});
      }, 40)];
    },
    cancel() {
      window.__cancels++;
      const u = current;
      current = null; synth.speaking = false;
      if (u) { u.timers.forEach(clearTimeout); if (u.onerror) u.onerror({ error: 'interrupted' }); }
    },
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; this.rate = 1; this.volume = 1; } };
}
const said = (page) => page.evaluate(() => window.__said.filter((u) => u.volume !== 0).map((u) => [u.text, u.voice, u.rate]));
async function withVoices(page, voices = VOICES) {
  await page.addInitScript(standIn, { voices });
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
}
const voiceSettings = async (page, scope) => {
  await page.evaluate((scope) => AM.emit('settings.open', scope), scope);
  await page.click('[data-section=voice]');
  await page.waitForSelector('#voice [name=speed-pt]');
};

test('Browser voice: chosen in Settings, its voices are the device\'s and stay on it, and a reply is said by the browser with no speech server', { timeout: 40000 }, async (t) => {
  const app = await open({ spaces: [{ name: 'Talk' }] });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  const conv = space.tabs[0].terminal;
  const engine = [];
  page.on('request', (r) => { if (/\/api\/tts\/(speech|voices)/.test(r.url())) engine.push(r.url()); });
  await withVoices(page);
  await page.evaluate((conv) => AM.select({ conv, mode: 'chat' }), conv);

  // As it was: a server speaks, and with none set there is no read-aloud.
  await voiceSettings(page);
  assert.equal(await page.inputValue('#voice [name=engine]'), 'server');
  assert.deepEqual(await page.locator('#voice [name=engine] option').allTextContents(), ['Speech server', 'Browser voice']);
  for (const name of ['tts', 'cfg', 'steps', 'voice-pt', 'voice-en']) assert(await page.locator(`#voice [name=${name}]`).isVisible(), name);
  for (const name of ['own-pt', 'own-en']) assert(!await page.locator(`#voice [name=${name}]`).isVisible(), name);
  assert.equal(await page.locator('#autoread').isVisible(), false);

  // The browser: the server's rows go, and each language lists this device's voices for it.
  await page.selectOption('#voice [name=engine]', 'browser');
  for (const name of ['tts', 'cfg', 'steps', 'voice-pt', 'voice-en']) assert(!await page.locator(`#voice [name=${name}]`).isVisible(), name);
  assert.deepEqual(await page.locator('#voice [name=own-pt] option').allTextContents(), ['Automatic: Luciana', 'Joana · pt-PT', 'Luciana · pt-BR']);
  assert.deepEqual(await page.locator('#voice [name=own-en] option').allTextContents(), ['Automatic: Samantha', 'Daniel · en-GB', 'Samantha · en-US']);
  const note = await page.textContent('#voice [data-engine-note]');
  assert.match(note, /its own voices, with no server/);
  assert.match(note, /not with the phone locked/);
  assert.match(note, /Android app has no browser voice/);
  assert.equal(await page.locator('#voice .warn:visible').count(), 0);
  await page.waitForSelector('#voice [data-service=tts].ok');
  assert.equal(await page.getAttribute('#voice [data-service=tts]', 'title'), 'This browser speaks');

  // The preview is what is selected, saved or not: the browser, the voice and the speed.
  await page.click('#voice [data-preview=pt]');
  await page.waitForFunction(() => window.__said.some((u) => u.volume !== 0));
  assert.deepEqual(await said(page), [['Olá! Esta é a voz que vai ler as respostas em português.', 'Luciana', 1]]);
  await page.waitForSelector('[data-preview=pt][aria-pressed=false]');
  await page.selectOption('#voice [name=own-pt]', 'urn:Joana');
  await page.selectOption('#voice [name=speed-pt]', '1.5');
  await page.click('#voice [data-preview=pt]');
  await page.waitForFunction(() => window.__said.filter((u) => u.volume !== 0).length === 2);
  assert.deepEqual((await said(page))[1], ['Olá! Esta é a voz que vai ler as respostas em português.', 'Joana', 1.5]);
  await page.waitForSelector('[data-preview=pt][aria-pressed=false]');
  assert.equal(await page.evaluate(() => localStorage.getItem('aimeros.voices')), null, 'nothing is kept before Save');
  assert.equal((await app.get('/api/settings')).voice.tts.engine, undefined);

  // Saved: who speaks and how fast are AimerOS's settings; the voice is this device's.
  await page.click('#voice [type=submit]');
  await page.waitForSelector('.toast:has-text("Voice settings saved")');
  const saved = (await app.get('/api/settings')).voice.tts;
  assert.deepEqual([saved.engine, saved.speed, saved.voices], ['browser', { pt: 1.5 }, { pt: null, en: null }]);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('aimeros.voices'))), { pt: 'urn:Joana' });
  // Test reads a sentence as a reply would be read: by the browser.
  await page.waitForSelector('#voice [name=own-pt]');
  await page.click('#voice [data-speak=test]');
  await page.waitForFunction(() => window.__said.filter((u) => u.volume !== 0).length === 3);
  assert.deepEqual((await said(page))[2], ['Olá, a voz está funcionando.', 'Joana', 1.5]);
  await page.waitForSelector('#voice [data-speak=test][aria-pressed=false]');

  // A space sets the speed; the voices are not a space's.
  await page.click('[data-scope=space]');
  await page.waitForSelector('#voice [name=speed-en]');
  assert.equal(await page.locator('#voice [name=engine], #voice [name=own-pt]').count(), 0);
  assert(!await page.locator('#voice [name=voice-pt]').isVisible());
  assert.match(await page.textContent('#voice'), /each device picks its own voices: under All spaces/);
  await page.selectOption('#voice [name=speed-en]', '2');
  await page.click('#voice [type=submit]');
  await page.waitForFunction(() => AM.space().voice?.tts?.speed?.en === 2);
  await page.click('#settings [data-dismiss]');

  // A reply: each language in this device's voice of it, at its speed, one utterance a paragraph.
  await page.waitForSelector('#autoread');
  await page.evaluate(() => { window.__said.length = 0; });
  await page.evaluate((t) => AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', id: 'a',
    text: '**Olá**, tudo bem com você?\n\nThis is what the other one said about it.\n\nAnd this is the same language.' }] }), conv);
  await page.click('[data-speak="a:a"]');
  await page.waitForFunction(() => window.__said.filter((u) => u.volume !== 0).length === 3);
  assert.deepEqual(await said(page), [
    ['Olá, tudo bem com você?', 'Joana', 1.5],
    ['This is what the other one said about it.', 'Samantha', 2],
    ['And this is the same language.', 'Samantha', 2],
  ]);
  await page.waitForSelector('[data-speak="a:a"][aria-pressed=false]');

  // Auto-read says a new reply by itself; pressing the speaker stops it in the browser.
  await page.click('#autoread');
  await page.evaluate(() => { window.__said.length = 0; window.__hold = true; });
  await page.evaluate((t) => AM.emit('live', { type: 'items', t, items: [{ role: 'assistant', id: 'b', text: 'Uma resposta nova para você.' }] }), conv);
  await page.waitForSelector('[data-speak="a:b"][aria-pressed=true]');
  await page.waitForFunction(() => window.__said.some((u) => u.volume !== 0));
  const cancels = await page.evaluate(() => window.__cancels);
  await page.click('[data-speak="a:b"]');
  await page.waitForSelector('[data-speak="a:b"][aria-pressed=false]');
  assert.equal(await page.evaluate(() => window.__cancels), cancels + 1);
  assert.deepEqual(await said(page), [['Uma resposta nova para você.', 'Joana', 1.5]]);

  assert.deepEqual(engine, [], 'the speech server was never asked');
  assert.deepEqual(app.errors, []);
});

test('Browser voice where the browser cannot: no speech synthesis, or no voice for a language, is said in Settings and in the chat', { timeout: 40000 }, async (t) => {
  const app = await open({ spaces: [{ name: 'Talk' }] });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  const conv = space.tabs[0].terminal;
  await fetch(app.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', ...app.auth }, body: JSON.stringify({ voice: { tts: { engine: 'browser' } } }) });

  // A device with an English voice only.
  await withVoices(page, [{ name: 'Samantha', lang: 'en-US' }]);
  await page.evaluate((conv) => AM.select({ conv, mode: 'chat' }), conv);
  await voiceSettings(page);
  await page.waitForSelector('#voice [data-no-voice=pt]:visible');
  assert.equal(await page.textContent('#voice [data-no-voice=pt]'), 'This device has no Portuguese voice: replies in Portuguese are not spoken here.');
  assert.equal(await page.locator('#voice [data-no-voice=en]').isVisible(), false);
  assert.deepEqual(await page.locator('#voice [name=own-pt] option').allTextContents(), ['None on this device']);
  assert(await page.locator('#voice [name=own-pt]').isDisabled());
  assert(await page.locator('#voice [data-preview=pt]').isDisabled());
  assert(await page.locator('#voice [data-preview=en]').isEnabled());
  await page.waitForSelector('#voice [data-service=tts].ok');
  await page.click('#settings [data-dismiss]');
  await page.evaluate((t) => AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', id: 'a', text: 'Olá, tudo bem com você? Isso é para você.' }] }), conv);
  await page.click('[data-speak="a:a"]');
  await page.waitForSelector('.toast:has-text("This device has no Portuguese voice.")');
  assert.deepEqual(await said(page), []);

  // A browser with no speech synthesis (the Android app's web view): the option says so, and the chat offers none.
  await withVoices(page, null);
  await page.evaluate((conv) => AM.select({ conv, mode: 'chat' }), conv);
  await page.evaluate((t) => AM.emit('live', { type: 'chat', t, items: [{ role: 'assistant', id: 'a', text: 'Hello there, this is for you.' }] }), conv);
  await page.waitForSelector('.msg, #msgs *');
  assert.equal(await page.locator('#msgs [data-speak]').count(), 0);
  assert.equal(await page.locator('#autoread').isVisible(), false);
  await voiceSettings(page);
  await page.waitForSelector('#voice [data-no-synth]:visible');
  assert.equal(await page.textContent('#voice [data-no-synth]'), 'This browser has no speech synthesis: it cannot speak replies.');
  await page.waitForSelector('#voice [data-service=tts].off');
  assert(await page.locator('#voice [data-preview=pt]').isDisabled());
  assert(await page.locator('#voice [data-preview=en]').isDisabled());
  // Back to a server, the rows of one are there again.
  await page.selectOption('#voice [name=engine]', 'server');
  assert(await page.locator('#voice [name=tts]').isVisible());
  assert.equal(await page.locator('#voice [data-no-synth]').isVisible(), false);
  assert.deepEqual(app.errors, []);
});

test('Browser voice in a call: the page says the reply the server asks it to, stops when told, and tells the server', { timeout: 40000 }, async (t) => {
  const app = await open({ spaces: [{ name: 'Call', argv: ['cat'] }], viewport: PHONE });
  t.after(app.stop);
  const { page, spaces: [space] } = app;
  page.setDefaultTimeout(6000);
  const conv = space.tabs[0].terminal;
  await fetch(app.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', ...app.auth }, body: JSON.stringify({ voice: { tts: { engine: 'browser', speed: { pt: 1.2 } } } }) });
  let n = 0;
  const reply = (text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\n';
  const log = path.join(app.folder, 'a.jsonl');
  fs.writeFileSync(log, reply('From before the call.'));
  fs.writeFileSync(path.join(app.stateDir, 'test-transcripts.json'), JSON.stringify({ [conv]: { path: log, kind: 'claude-code' } }));

  // The app around the page, and its call socket: the same device as the page (its cookie).
  await page.addInitScript(() => { window.posted = []; window.aimerosShell = { call: true, post: (m) => window.posted.push(m) }; });
  await withVoices(page);
  await page.evaluate((conv) => AM.select({ conv, mode: 'chat' }), conv);
  const key = (await app.context.cookies()).find((c) => c.name === 'aimeros_key').value;
  const phone = new WebSocket(app.url.replace('http', 'ws') + '/call', { headers: { cookie: 'aimeros_key=' + key } });
  t.after(() => phone.terminate());
  const events = [];
  phone.on('message', (data, binary) => { if (!binary) events.push(JSON.parse(data)); });
  await new Promise((done, fail) => { phone.on('open', done); phone.on('error', fail); });
  phone.send(JSON.stringify({ type: 'hello', call: randomUUID(), terminal: conv, title: 'Selma', version: 'test' }));
  const sees = async (want, what) => {
    for (const end = Date.now() + 6000; !events.some((e) => Object.entries(want).every(([k, v]) => e[k] === v));) {
      if (Date.now() > end) throw new Error('never: ' + what);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  await sees({ type: 'state', state: 'ready' }, 'the call is up');
  await page.evaluate((terminal) => window.aimerosShell.receive({ type: 'call', active: true, phase: 'ready', hands: false, refs: [], message: null, terminal, title: 'Selma' }), conv);

  // A reply: the server asks the page, the page says it and tells the server when it has.
  fs.appendFileSync(log, reply('Ouço **bem**, pode falar com você.'));
  await sees({ type: 'state', state: 'speaking' }, 'speaking');
  await page.waitForFunction(() => window.__said.some((u) => u.volume !== 0));
  assert.deepEqual(await said(page), [['Ouço bem, pode falar com você.', 'Luciana', 1.2]]);
  events.length = 0;
  await sees({ type: 'state', state: 'ready' }, 'said to its end');
  assert(!events.some((e) => e.type === 'sound' && e.name === 'error'));

  // A press on the phone while it speaks: the page stops.
  await page.evaluate(() => { window.__said.length = 0; window.__hold = true; });
  fs.appendFileSync(log, reply('Esta resposta é longa e você vai cortar ela no meio.'));
  await sees({ type: 'state', state: 'speaking' }, 'speaking again');
  await page.waitForFunction(() => window.__said.some((u) => u.volume !== 0));
  const cancels = await page.evaluate(() => window.__cancels);
  phone.send(JSON.stringify({ type: 'press', count: 1, source: 'test' }));
  await page.waitForFunction((n) => window.__cancels > n, cancels);
  await sees({ type: 'state', state: 'recording' }, 'the mic is open');
  assert.deepEqual(app.errors, []);
});
