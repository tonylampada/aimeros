// The browser's own voice (Settings → Voice, "Browser voice"): replies spoken by `speechSynthesis`, for someone
// with no speech server. The voices are the device's, so which one reads each language is kept on the device
// (localStorage), not in AimerOS's settings. The speed is the setting's (`tts.speed.<lang>`), given as the rate.
//
// The first half is arithmetic on plain values (which voices speak a language, which one is picked, how a text
// is cut): a test loads it without a browser. The second half talks to `speechSynthesis`.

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

// This browser can speak at all.
export const there = () => !!synth();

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
  },
};

// The device's voices. A browser may have none at first: they are waited for, a little, by `voiceschanged` and,
// since an older Safari has no such event, by asking again.
let loading;
export function voices(wait = 1500) {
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
  const s = synth();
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
// synthesis, or no voice for a language.
export async function speak(runs, { signal, voice, rate } = {}) {
  const s = synth();
  if (!s) throw fail('This browser has no speech synthesis: it cannot speak replies.');
  const list = await voices();
  signal?.throwIfAborted();
  const plan = runs.map((run) => {
    const v = voiceOf(list, run.lang, voice || chosen.get(run.lang));
    if (!v) throw fail(`This device has no ${NAMES[run.lang] || run.lang} voice.`);
    return { voice: v, rate: rate || run.speed || 1, parts: pieces(run.text) };
  });
  // What an earlier reading left behind would be said first. Safari before 27 drops a speak() that comes
  // straight after a cancel(): a moment between the two.
  if (s.speaking || s.pending) {
    s.cancel();
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (signal?.aborted) return;
  }
  const quiet = signal || new AbortController().signal;
  for (const { voice: v, rate: r, parts } of plan) {
    for (const part of parts) {
      if (quiet.aborted) return;
      await utter(s, part, v, r, quiet);
    }
  }
}
