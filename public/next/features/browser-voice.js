// The browser's own voice (Settings → Voice, "Browser voice"): replies spoken by `speechSynthesis`, for someone
// with no speech server. The voices are the device's, so which one reads each language is kept on the device
// (localStorage), not in AimerOS's settings. The speed is the setting's (`tts.speed.<lang>`), given as the rate.
//
// Inside the native app the app speaks in the browser's place, with the phone's own synthesizer (`shell.speech`,
// docs/native-shell.md, "Speech"): Android's web view has no `speechSynthesis`, and the app's voices are the ones
// a call is spoken with while the screen is locked. Everything above it is the same: the voices listed, the one
// chosen, the speeds, the cut.
//
// The first half is arithmetic on plain values (which voices speak a language, which one is picked, how a text
// is cut): a test loads it without a browser, and so does the server, for a call (lib/call/conversation.js), so
// this file imports nothing. The second half talks to `speechSynthesis`, the third to the app.

const KEY = 'aimeros.voices'; // this device's: { pt: <voiceURI>, en: <voiceURI> }
// The accent taken when the device says nothing of its own: the page's languages come first (`navigator.languages`).
const HOME = { pt: 'pt-br', en: 'en-us' };
export const NAMES = { pt: 'Portuguese', en: 'English' };

const tag = (s) => String(s || '').replace(/_/g, '-').toLowerCase();

// The voices that speak `lang` ('pt', 'en'): by the start of their language tag, in the list's order.
export function voicesFor(voices, lang) {
  return (voices || []).filter((v) => tag(v.lang).split('-')[0] === lang);
}

// The voice that reads `lang`: the one chosen on this device (its `voiceURI`) while it is still there; else the
// system's own default when it speaks the language, then the accent of the page's languages (`locales`) or
// Brazil / the United States, then a voice that is on the device over one that needs the network. null: none.
export function pickVoice(voices, lang, chosen, locales = []) {
  const list = voicesFor(voices, lang);
  if (chosen) {
    const own = list.find((v) => v.voiceURI === chosen) || list.find((v) => v.name === chosen);
    if (own) return own;
  }
  const accent = locales.map(tag).find((l) => l.startsWith(lang + '-')) || HOME[lang];
  const score = (v) => (v.default ? 4 : 0) + (tag(v.lang) === accent ? 2 : 0) + (v.localService ? 1 : 0);
  let best = null;
  for (const v of list) if (!best || score(v) > score(best)) best = v;
  return best;
}

// A voice as a select shows it.
export function voiceLabel(v) {
  return v.name + (v.lang && !v.name.includes(v.lang) ? ' · ' + v.lang.replace(/_/g, '-') : '');
}

// A text cut into pieces of whole sentences, each `max` characters at most: some browsers stop in the middle of
// a long utterance, and a short one stops sooner when it is silenced. A paragraph ends its piece (a breath); a
// sentence longer than `max` is cut at a comma, else at a space.
export function pieces(text, max = 220) {
  const out = [];
  for (const para of String(text || '').split(/\n+/)) {
    let piece = '';
    const push = (s) => {
      if (piece && piece.length + 1 + s.length <= max) piece += ' ' + s;
      else { if (piece) out.push(piece); piece = s; }
    };
    // A sentence ends at . ! ? … followed by a space: "12.30" and "a.b" stay whole.
    for (let sentence of para.match(/\S[\s\S]*?(?:[.!?…]+["')\]]*(?=\s)|$)/g) || []) {
      while (sentence.length > max) {
        const head = sentence.slice(0, max + 1);
        const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
        const at = comma > 0 ? comma + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
        push(sentence.slice(0, at).trim());
        sentence = sentence.slice(at).trim();
      }
      if (sentence) push(sentence);
    }
    if (piece) out.push(piece);
  }
  return out;
}

// ---------- the browser ----------

const synth = () => (typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null);

// The app around the page, when it has a voice of its own: it is the one that speaks then.
const app = () => (typeof window !== 'undefined' && window.aimerosShell?.speech ? window.aimerosShell : null);
export const inApp = () => !!app();

// This browser can speak at all, or the app around it can.
export const there = () => !!(app() || synth());
// What to tell someone where it cannot: an app from before it had a voice, around a web view that has none
// (Android's), is to be updated.
export const mute = () => (typeof window !== 'undefined' && window.aimerosShell ? 'This version of the AimerOS app cannot speak: update the app.'
  : 'This browser has no speech synthesis: it cannot speak replies.');

function stored() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
// The voice this device chose for a language (a `voiceURI`), or null: the pick is automatic.
export const chosen = {
  get: (lang) => stored()[lang] || null,
  set(lang, uri) {
    const all = stored();
    if (uri) all[lang] = uri; else delete all[lang];
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
    if (known) use(known);
  },
};

// The device's voices. A browser may have none at first: they are waited for, a little, by `voiceschanged` and,
// since an older Safari has no such event, by asking again.
let loading;
export function voices(wait = 1500) {
  if (app()) return appVoices();
  const s = synth();
  if (!s) return Promise.resolve([]);
  const now = s.getVoices();
  if (now.length) return Promise.resolve(now);
  loading ||= new Promise((resolve) => {
    const since = Date.now();
    const done = () => {
      const list = s.getVoices();
      if (!list.length && Date.now() - since < wait) return;
      loading = null;
      clearInterval(again);
      s.removeEventListener?.('voiceschanged', done);
      resolve(list);
    };
    const again = setInterval(done, 100);
    s.addEventListener?.('voiceschanged', done);
  });
  return loading;
}

// The voice this device reads `lang` with, of `list` (from voices()): the one chosen, else the pick.
export const voiceOf = (list, lang, uri = chosen.get(lang)) => pickVoice(list, lang, uri, navigator.languages || [navigator.language]);

// A browser lets a page speak only after a tap (Safari: the first words must start inside one, and a speak()
// outside one is dropped without a word). Called in a tap, it says nothing, so that a reply that comes later is
// heard. Outside a tap it does nothing, where the browser tells the two apart; where it does not, it has worked
// only once the silent utterance was really said, and until then the next tap tries again.
let primed = false, priming = 0;
export function prime() {
  const s = app() ? null : synth(); // the app needs no tap
  if (!s || primed || s.speaking || s.pending || Date.now() - priming < 1000) return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  priming = Date.now();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  u.onstart = u.onend = () => { primed = true; };
  quiet = u;
  try { s.speak(u); } catch {}
}

const fail = (message) => Object.assign(new Error(message), { voice: true });
let held, quiet; // Chrome drops the events of an utterance nothing holds

// One piece, said to its end. Rejects when the browser refuses or says nothing; resolves when it was silenced.
function utter(s, text, voice, rate, signal) {
  return new Promise((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang; // Android's Chrome goes by the language, not by the voice
    u.rate = rate;
    let started = false, watch;
    const done = (settle, value) => {
      clearInterval(watch);
      signal.removeEventListener('abort', stop);
      u.onstart = u.onend = u.onerror = null;
      settle(value);
    };
    function stop() { s.cancel(); done(resolve); }
    u.onstart = () => { started = true; };
    u.onend = () => done(resolve);
    u.onerror = (e) => {
      if (signal.aborted || e.error === 'interrupted' || e.error === 'canceled') return done(resolve);
      done(reject, fail(e.error === 'not-allowed' ? 'The browser did not let the page speak: tap the page and try again.'
        : 'The browser voice failed' + (e.error ? ': ' + e.error : '.')));
    };
    signal.addEventListener('abort', stop, { once: true });
    // Some browsers never say that an utterance ended, or never start one: the synthesizer's own state is the
    // second opinion. Eight seconds with nothing said is a refusal.
    const since = Date.now();
    let idle = 0;
    watch = setInterval(() => {
      if (s.speaking || s.pending) { idle = 0; if (s.speaking) started = true; return; }
      if (started && ++idle >= 2) return done(resolve);
      if (!started && Date.now() - since > 8000) { s.cancel(); done(reject, fail('The browser voice did not start: tap the page and try again.')); }
    }, 400);
    held = u;
    s.speak(u);
  });
}

// Says `runs` ([{ text, lang, speed }], from POST /api/tts/runs or a call) one after the other, each language in
// this device's voice for it. `voice` (a `voiceURI`, Settings' preview) and `rate` take the place of the device's
// choice and of the runs' speeds. Throws, with words for the person, where this browser cannot: no speech
// synthesis, or no voice for a language. Inside an app that speaks, the app says each piece.
export async function speak(runs, { signal, voice, rate } = {}) {
  const a = app(), s = a ? null : synth();
  if (!a && !s) throw fail(mute());
  const list = await voices();
  signal?.throwIfAborted();
  const plan = runs.map((run) => {
    const v = voiceOf(list, run.lang, voice || chosen.get(run.lang));
    if (!v) throw fail(`This device has no ${NAMES[run.lang] || run.lang} voice.`);
    return { voice: v, rate: rate || run.speed || 1, parts: pieces(run.text) };
  });
  // What an earlier reading left behind would be said first. Safari before 27 drops a speak() that comes
  // straight after a cancel(): a moment between the two.
  if (s && (s.speaking || s.pending)) {
    s.cancel();
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (signal?.aborted) return;
  }
  const quiet = signal || new AbortController().signal;
  for (const { voice: v, rate: r, parts } of plan) {
    for (const part of parts) {
      if (quiet.aborted) return;
      await (a ? appUtter(a, part, v, r, quiet) : utter(s, part, v, r, quiet));
    }
  }
}

// ---------- the app ----------
// What the page posts (docs/native-shell.md, "Speech"): `speech.voices` (list them), `speech.say` (one piece, in a
// voice, at a rate), `speech.stop`, and `speech.use` (the voice that reads each language on this device, for what
// the app says with no page to ask: a call). The app's answers, `speech.voices` and `speech.state`, come in
// through `heard`: features/voice.js hands them over, since this file imports nothing.

let asking = null, answer = null; // the list being waited for
let known = null;                 // the app's voices, as last listed
let told = '';                    // what the app was last told to use
const saying = new Map();         // id → { ended(), failed(error) }: the pieces the app has not said yet
let pieceId = 0;

// A voice of the app's, as the rest of this file reads one of the browser's.
const voiceOfApp = (v) => ({ voiceURI: String(v.id), name: String(v.name || v.id), lang: String(v.lang || ''), localService: v.local !== false, default: !!v.default });

// The app's voices, asked for each time: a language pack may have come or gone. An app that does not answer
// has none.
function appVoices(wait = 4000) {
  asking ||= new Promise((resolve) => {
    const timer = setTimeout(() => answer([]), wait);
    answer = (list) => {
      clearTimeout(timer);
      asking = answer = null;
      resolve(list);
    };
    app().post({ type: 'speech.voices' });
  });
  return asking;
}

// The app is told which voice reads each language, whenever that may have changed: it is the one a call speaks
// with while this page is frozen.
function use(list) {
  const picked = Object.fromEntries(Object.keys(NAMES).map((lang) => [lang, voiceOf(list, lang)?.voiceURI || null]));
  if (told === JSON.stringify(picked)) return;
  told = JSON.stringify(picked);
  app()?.post({ type: 'speech.use', voices: picked });
}

// A message of the app's about its voice.
export function heard(msg) {
  if (msg.type === 'speech.voices') {
    known = (Array.isArray(msg.voices) ? msg.voices : []).filter((v) => v && v.id != null).map(voiceOfApp);
    use(known);
    answer?.(known);
  } else if (msg.type === 'speech.state') {
    const piece = saying.get(msg.id);
    if (msg.state === 'ended') piece?.ended();
    else if (msg.state === 'failed') piece?.failed(typeof msg.error === 'string' ? msg.error : '');
  }
}

// One piece, said by the app to its end. Rejects with the app's reason when it could not; resolves when it was
// silenced. An app that never answers is not waited for past what the text can take.
function appUtter(a, text, voice, rate, signal) {
  return new Promise((resolve, reject) => {
    const id = 'p' + ++pieceId;
    const done = (settle, value) => {
      clearTimeout(timer);
      saying.delete(id);
      signal.removeEventListener('abort', stop);
      settle(value);
    };
    function stop() { a.post({ type: 'speech.stop', id }); done(resolve); }
    const timer = setTimeout(() => {
      a.post({ type: 'speech.stop', id });
      done(reject, fail('The app did not say that it had spoken.'));
    }, text.length * 150 + 15000);
    saying.set(id, { ended: () => done(resolve), failed: (error) => done(reject, fail(error || 'The app could not speak.')) });
    signal.addEventListener('abort', stop, { once: true });
    a.post({ type: 'speech.say', id, text, voice: voice.voiceURI, lang: voice.lang, rate });
  });
}
