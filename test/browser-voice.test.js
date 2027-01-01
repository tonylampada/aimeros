// The browser's own voice (public/next/features/browser-voice.js, an ES module the server serves as-is): which
// of a device's voices reads a language, how a text is cut, and what is said to a stand-in `speechSynthesis`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../public/next/features/browser-voice.js'), 'utf8');
let copies = 0;
// A copy of its own for each test: the module remembers the browser it met.
const load = () => import('data:text/javascript,' + encodeURIComponent(source + '\n// ' + ++copies));

const v = (name, lang, more = {}) => ({ name, lang, voiceURI: 'urn:' + name, localService: true, default: false, ...more });
const DEVICE = [
  v('Joana', 'pt-PT'), v('Luciana', 'pt-BR'), v('Google português do Brasil', 'pt-BR', { localService: false }),
  v('Daniel', 'en-GB'), v('Samantha', 'en-US'), v('Amélie', 'fr-FR', { default: true }), v('Anna', 'de_DE'),
];

// A browser, as far as the module looks at one: `speechSynthesis`, its utterances, localStorage and the page's
// languages. `said` is every utterance spoken; `ends: false` is an engine that never says an utterance ended.
function browser({ voices = DEVICE, late = false, ends = true, languages = ['en-US'], synth = true, store = {} } = {}) {
  const said = [];
  const heard = new Map();
  let current = null;
  class Utterance { constructor(text) { this.text = text; this.rate = 1; this.volume = 1; } }
  const s = {
    speaking: false, pending: false, cancels: 0,
    getVoices: () => (late ? [] : voices),
    addEventListener: (name, fn) => heard.set(name, fn),
    removeEventListener: (name) => heard.delete(name),
    speak(u) {
      said.push(u);
      s.speaking = true;
      current = u;
      u.timers = [setTimeout(() => u.onstart?.({}), 1), setTimeout(() => {
        s.speaking = false;
        current = null;
        if (ends) u.onend?.({});
      }, 12)];
    },
    cancel() {
      s.cancels++;
      const u = current;
      current = null;
      s.speaking = false;
      if (u) { u.timers.forEach(clearTimeout); u.onerror?.({ error: 'interrupted' }); }
    },
  };
  globalThis.window = synth ? { speechSynthesis: s, SpeechSynthesisUtterance: Utterance } : {};
  globalThis.SpeechSynthesisUtterance = Utterance;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k) => store[k] ?? null, setItem: (k, value) => { store[k] = String(value); },
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { languages } });
  return { s, said, store, arrive() { late = false; heard.get('voiceschanged')?.(); } };
}

test('the voices of a language, and the one that reads it when none was chosen', async () => {
  const { voicesFor, pickVoice, voiceLabel } = await load();
  assert.deepEqual(voicesFor(DEVICE, 'pt').map((x) => x.name), ['Joana', 'Luciana', 'Google português do Brasil']);
  assert.deepEqual(voicesFor(DEVICE, 'en').map((x) => x.name), ['Daniel', 'Samantha']);
  assert.deepEqual(voicesFor([v('Anna', 'de_DE'), v('Ana', 'PT_br')], 'pt').map((x) => x.name), ['Ana'], 'pt_BR is pt-BR');
  assert.deepEqual(voicesFor(undefined, 'pt'), []);

  // Brazil and the United States when the page says nothing of its own; on the device over the network.
  assert.equal(pickVoice(DEVICE, 'pt').name, 'Luciana');
  assert.equal(pickVoice(DEVICE, 'en').name, 'Samantha');
  // The accent of the page's own languages comes first.
  assert.equal(pickVoice(DEVICE, 'en', null, ['pt-BR', 'en-GB', 'en']).name, 'Daniel');
  assert.equal(pickVoice(DEVICE, 'pt', null, ['pt-PT']).name, 'Joana');
  // The system's default voice, when it speaks the language, over any accent.
  assert.equal(pickVoice([...DEVICE, v('Fiona', 'en-scotland', { default: true })], 'en').name, 'Fiona');
  assert.equal(pickVoice(DEVICE, 'en').default, false, 'a default voice of another language is not one');
  // Only a voice that needs the network: it is the one.
  assert.equal(pickVoice([v('Google US English', 'en-US', { localService: false })], 'en').name, 'Google US English');
  // No accent of the ones wanted: the first of the language.
  assert.equal(pickVoice([v('Karen', 'en-AU'), v('Moira', 'en-IE')], 'en').name, 'Karen');
  assert.equal(pickVoice(DEVICE, 'es'), null);
  assert.equal(pickVoice([], 'pt'), null);

  // The one this device chose, while it is still there and speaks the language.
  assert.equal(pickVoice(DEVICE, 'pt', 'urn:Joana').name, 'Joana');
  assert.equal(pickVoice(DEVICE, 'pt', 'Joana').name, 'Joana', 'by name, where a browser gives every voice one URI');
  assert.equal(pickVoice(DEVICE, 'pt', 'urn:Gone').name, 'Luciana');
  assert.equal(pickVoice(DEVICE, 'pt', 'urn:Daniel').name, 'Luciana', 'an English voice does not read Portuguese');

  assert.equal(voiceLabel(v('Luciana', 'pt-BR')), 'Luciana · pt-BR');
  assert.equal(voiceLabel(v('Anna', 'de_DE')), 'Anna · de-DE');
  assert.equal(voiceLabel(v('English (en-GB)', 'en-GB')), 'English (en-GB)');
});

test('a text is cut into whole sentences, a paragraph ends its piece, and nothing is lost', async () => {
  const { pieces } = await load();
  assert.deepEqual(pieces('Olá. Tudo bem?'), ['Olá. Tudo bem?']);
  assert.deepEqual(pieces('One. Two! Three?', 10), ['One. Two!', 'Three?']);
  assert.deepEqual(pieces('First line.\n\nSecond line.'), ['First line.', 'Second line.']);
  // A dot inside a number or a name ends nothing.
  assert.deepEqual(pieces('It is 12.30 at a.b now. Done', 18), ['It is 12.30 at a.b', 'now. Done']);
  assert.deepEqual(pieces('He said "stop." Then left.', 16), ['He said "stop."', 'Then left.']);
  // A sentence longer than a piece is cut at a comma, else at a space, else where it must be.
  assert.deepEqual(pieces('alpha beta, gamma delta epsilon', 18), ['alpha beta,', 'gamma delta', 'epsilon']);
  assert.deepEqual(pieces('x'.repeat(25), 10), ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
  assert.deepEqual(pieces(''), []);
  assert.deepEqual(pieces('  \n \n'), []);
  const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} has a few words in it.`).join(' ');
  const cut = pieces(long);
  assert.ok(cut.length > 1 && cut.every((p) => p.length <= 220), 'each piece fits');
  assert.equal(cut.join(' '), long, 'and together they are the text');
});

test('each run is said in the device\'s voice of its language, at its speed, one piece after the other', async () => {
  const b = browser();
  const { speak, there } = await load();
  assert.equal(there(), true);
  await speak([{ text: 'Olá. Tudo bem?\n\nSim.', lang: 'pt', speed: 1.5 }, { text: 'Hello there.', lang: 'en', speed: 1 }]);
  assert.deepEqual(b.said.map((u) => [u.text, u.voice.name, u.lang, u.rate]), [
    ['Olá. Tudo bem?', 'Luciana', 'pt-BR', 1.5], ['Sim.', 'Luciana', 'pt-BR', 1.5], ['Hello there.', 'Samantha', 'en-US', 1],
  ]);
  // A voice and a rate given (Settings' preview) take the place of the device's choice and of the run's speed.
  b.said.length = 0;
  await speak([{ text: 'Olá.', lang: 'pt', speed: 1.5 }], { voice: 'urn:Joana', rate: 2 });
  assert.deepEqual(b.said.map((u) => [u.voice.name, u.rate]), [['Joana', 2]]);
});

test('the voice chosen on this device is kept on it, per language, and is the one that speaks', async () => {
  const b = browser({ languages: ['pt-BR'] });
  const { speak, chosen, voices, voiceOf } = await load();
  assert.equal(chosen.get('pt'), null);
  chosen.set('pt', 'urn:Joana');
  chosen.set('en', 'urn:Daniel');
  assert.deepEqual(JSON.parse(b.store['aimeros.voices']), { pt: 'urn:Joana', en: 'urn:Daniel' });
  await speak([{ text: 'Olá.', lang: 'pt' }, { text: 'Hi.', lang: 'en' }]);
  assert.deepEqual(b.said.map((u) => u.voice.name), ['Joana', 'Daniel']);
  // Back to automatic.
  chosen.set('en', null);
  assert.deepEqual(JSON.parse(b.store['aimeros.voices']), { pt: 'urn:Joana' });
  assert.equal(voiceOf(await voices(), 'en').name, 'Samantha');
  // What is kept is not to be trusted to be JSON.
  b.store['aimeros.voices'] = 'nonsense';
  assert.equal(chosen.get('pt'), null);
});

test('where the browser cannot speak it says so: no speech synthesis, or no voice for the language', async () => {
  const b = browser({ voices: [v('Samantha', 'en-US')] });
  const { speak } = await load();
  await assert.rejects(speak([{ text: 'Hello.', lang: 'en' }, { text: 'Olá.', lang: 'pt' }]), /This device has no Portuguese voice\./);
  assert.equal(b.said.length, 0, 'and says none of it, rather than half');

  browser({ synth: false });
  const bare = await load();
  assert.equal(bare.there(), false);
  await assert.rejects(bare.speak([{ text: 'Hello.', lang: 'en' }]), /This browser has no speech synthesis/);
  assert.deepEqual(await bare.voices(), []);
});

test('silenced, it stops at once and says no more', async () => {
  const b = browser();
  const { speak } = await load();
  const controller = new AbortController();
  const done = speak([{ text: 'One.\n\nTwo.\n\nThree.', lang: 'en' }], { signal: controller.signal });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(b.said.length, 1);
  controller.abort();
  await done;
  assert.equal(b.s.cancels, 1);
  assert.equal(b.s.speaking, false);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(b.said.length, 1, 'the rest is not said');
});

test('voices that come late are waited for, and an engine that never says "ended" does not hold the next piece', async () => {
  const b = browser({ late: true, ends: false });
  const { speak, voices } = await load();
  const list = voices();
  setTimeout(b.arrive, 20);
  assert.equal((await list).length, DEVICE.length);
  await speak([{ text: 'One.\n\nTwo.', lang: 'en' }]);
  assert.deepEqual(b.said.map((u) => u.text), ['One.', 'Two.']);
});

test('what an earlier reading left in the browser is dropped first', async () => {
  const b = browser();
  const { speak } = await load();
  b.s.speaking = true;
  await speak([{ text: 'Now.', lang: 'en' }]);
  assert.equal(b.s.cancels, 1);
  assert.deepEqual(b.said.map((u) => u.text), ['Now.']);
});

test('a tap lets it speak later: one silent utterance inside the tap, none outside, none once it was said', async () => {
  const b = browser();
  const { prime } = await load();
  // The browser says this is no tap: nothing.
  navigator.userActivation = { isActive: false };
  prime();
  assert.equal(b.said.length, 0);
  navigator.userActivation.isActive = true;
  prime();
  prime();
  assert.deepEqual(b.said.map((u) => [u.text, u.volume]), [[' ', 0]], 'once for a tap');
  await new Promise((r) => setTimeout(r, 30));
  prime();
  assert.equal(b.said.length, 1, 'it was said: no more');

  // A browser with no speech synthesis: nothing to do, and nothing thrown.
  browser({ synth: false });
  (await load()).prime();
});

// ---------- inside the app ----------

const APP = [
  { id: 'pt-br-x-afs-local', name: 'português (Brasil) afs', lang: 'pt-BR', local: true },
  { id: 'pt-pt-x-sfs-network', name: 'português (Portugal) sfs', lang: 'pt-PT', local: false },
  { id: 'en-us-x-sfg-local', name: 'English (United States) sfg', lang: 'en-US', local: true, default: true },
  { id: 'en-gb-x-rjs-local', name: 'English (United Kingdom) rjs', lang: 'en-GB', local: true },
];
// The app around the page (docs/native-shell.md, "Speech"): `posted` is what the page asked of it. It answers
// `speech.voices` with its list, and says a piece to its end unless `ends` is false or `fails` gives a reason.
function inApp(mod, { voices = APP, ends = true, fails = null, answers = true, ...rest } = {}) {
  const b = browser({ synth: false, ...rest });
  const posted = [];
  const state = (id, s, error) => setTimeout(() => mod().heard({ type: 'speech.state', id, state: s, error }), 5);
  globalThis.window.aimerosShell = {
    speech: true,
    post(msg) {
      posted.push(msg);
      if (msg.type === 'speech.voices' && answers) setTimeout(() => mod().heard({ type: 'speech.voices', voices }), 2);
      if (msg.type === 'speech.say' && fails) state(msg.id, 'failed', fails);
      else if (msg.type === 'speech.say' && ends) state(msg.id, 'ended');
    },
  };
  return { ...b, posted, of: (type) => posted.filter((m) => m.type === type) };
}

test('inside an app that speaks, the app says each piece: its voices, the one chosen on this device, the speeds', async () => {
  let m;
  const a = inApp(() => m, { store: { 'aimeros.voices': JSON.stringify({ pt: 'pt-pt-x-sfs-network' }) } });
  m = await load();
  assert.equal(m.there(), true, 'with no speech synthesis in the web view');
  assert.equal(m.inApp(), true);
  const list = await m.voices();
  assert.deepEqual(list.map((x) => [x.voiceURI, x.name, x.lang, x.localService, x.default]), APP.map((x) => [x.id, x.name, x.lang, x.local, !!x.default]));
  assert.deepEqual(m.voicesFor(list, 'pt').map((x) => x.voiceURI), ['pt-br-x-afs-local', 'pt-pt-x-sfs-network']);
  assert.equal(m.voiceOf(list, 'pt', null).voiceURI, 'pt-br-x-afs-local', 'automatic: Brazil, on the phone');
  // The app is told which voice reads each language here, for a call it speaks with no page to ask.
  assert.deepEqual(a.of('speech.use'), [{ type: 'speech.use', voices: { pt: 'pt-pt-x-sfs-network', en: 'en-us-x-sfg-local' } }]);

  await m.speak([{ text: 'Olá. Tudo bem?\n\nSim.', lang: 'pt', speed: 1.5 }, { text: 'Hello there.', lang: 'en', speed: 1 }]);
  assert.deepEqual(a.of('speech.say').map((s) => [s.text, s.voice, s.lang, s.rate]), [
    ['Olá. Tudo bem?', 'pt-pt-x-sfs-network', 'pt-PT', 1.5], ['Sim.', 'pt-pt-x-sfs-network', 'pt-PT', 1.5],
    ['Hello there.', 'en-us-x-sfg-local', 'en-US', 1],
  ]);
  assert.equal(new Set(a.of('speech.say').map((s) => s.id)).size, 3, 'each piece has an id of its own');
  assert.deepEqual(a.said, [], 'the web view says nothing');
  assert.equal(a.of('speech.use').length, 1, 'told once while nothing changes');

  // Settings' preview: the voice and the rate given. A new choice is kept, and the app is told.
  a.posted.length = 0;
  await m.speak([{ text: 'Olá.', lang: 'pt', speed: 1.5 }], { voice: 'pt-br-x-afs-local', rate: 2 });
  assert.deepEqual(a.of('speech.say').map((s) => [s.voice, s.rate]), [['pt-br-x-afs-local', 2]]);
  m.chosen.set('pt', null);
  m.chosen.set('en', 'en-gb-x-rjs-local');
  assert.deepEqual(a.of('speech.use').map((u) => u.voices), [{ pt: 'pt-br-x-afs-local', en: 'en-us-x-sfg-local' }, { pt: 'pt-br-x-afs-local', en: 'en-gb-x-rjs-local' }]);
  assert.deepEqual(JSON.parse(a.store['aimeros.voices']), { en: 'en-gb-x-rjs-local' });
  // A tap is not needed, and nothing is said for one.
  a.posted.length = 0;
  m.prime();
  assert.deepEqual(a.posted, []);
});

test('inside the app: silenced, the app is told to stop and no more is asked of it', async () => {
  let m;
  const a = inApp(() => m, { ends: false });
  m = await load();
  const controller = new AbortController();
  const done = m.speak([{ text: 'One.\n\nTwo.\n\nThree.', lang: 'en' }], { signal: controller.signal });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(a.of('speech.say').length, 1);
  controller.abort();
  await done;
  assert.deepEqual(a.of('speech.stop'), [{ type: 'speech.stop', id: a.of('speech.say')[0].id }]);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(a.of('speech.say').length, 1, 'the rest is not said');
});

test('inside the app: a language the phone has no voice for, and a voice the app could not say, are told plainly', async () => {
  let m;
  const a = inApp(() => m, { voices: APP.filter((x) => x.lang.startsWith('en')) });
  m = await load();
  await assert.rejects(m.speak([{ text: 'Hello.', lang: 'en' }, { text: 'Olá.', lang: 'pt' }]), /This device has no Portuguese voice\./);
  assert.deepEqual(a.of('speech.say'), [], 'none of it is said, rather than half');
  assert.deepEqual(a.of('speech.use').at(-1).voices, { pt: null, en: 'en-us-x-sfg-local' });

  // The app's own reason (a voice whose data is not on the phone) is the one shown.
  let n;
  const b = inApp(() => n, { fails: 'The Portuguese voice is not installed on this phone.' });
  n = await load();
  await assert.rejects(n.speak([{ text: 'Olá. Tudo bem?', lang: 'pt' }]), (e) => e.voice === true && /not installed on this phone/.test(e.message));
  assert.equal(b.of('speech.say').length, 1);

  // An app that never answers has no voices: nothing hangs.
  let o;
  inApp(() => o, { answers: false });
  o = await load();
  globalThis.window.aimerosShell.post = () => {};
  const t0 = Date.now();
  const original = setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => original(fn, Math.min(ms, 30), ...rest);
  try { assert.deepEqual(await o.voices(), []); } finally { globalThis.setTimeout = original; }
  assert.ok(Date.now() - t0 < 1000);
});

test('an app from before it had a voice is a browser like any other to the page', async () => {
  const b = browser();
  globalThis.window.aimerosShell = { call: true, post() { throw new Error('nothing is asked of it'); } };
  const m = await load();
  assert.equal(m.inApp(), false);
  await m.speak([{ text: 'Hello there.', lang: 'en' }]);
  assert.deepEqual(b.said.map((u) => [u.text, u.voice.name]), [['Hello there.', 'Samantha']]);
});
