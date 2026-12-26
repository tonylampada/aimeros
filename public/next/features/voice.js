import { prime, primeAudio, streamSpeech } from './speech.js';

function stripEmoji(s) { // spoken text only
  return s
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[\u{FE00}-\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}\u{20E3}]/gu, '')
    .replace(/[←-⇿⌀-⏿■-◿☀-➿⬀-⯿]/g, ' ');
}
// Line breaks SURVIVE this. They are not decoration left over from the source:
// a newline and a full stop are the only two things the engine breathes on, so
// throwing them away is throwing away every pause in the message.
function tidy(s) {
  return s
    .replace(/[^\S\n]+/g, ' ')      // runs of space/tab, never the newlines
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// A line that carried a block mark is a sentence, and it has to end like one —
// otherwise "## Recomendação" runs straight into the paragraph under it and six
// list items come out as one breathless paragraph.
function sentence(s) {
  return /[.!?:;…]\s*$/.test(s) ? s : s.replace(/\s*$/, '.');
}
export function stripForSpeech(text) {
  const t = String(text == null ? '' : text)
    .replace(/```[\s\S]*?```/g, ' code ')                       // a fence is not read out
    .replace(/(?:^[ \t]*\|.*\|[ \t]*\n?)+/gm, '\ntable.\n')     // a whole table, once
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')     // --- is a page break, silent
    .replace(/^[ \t]*#{1,6}[ \t]+(.*)$/gm, (m, h) => sentence(h))
    .replace(/^[ \t]*>[ \t]?/gm, '')                            // a quote is just someone talking
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/gm, (m, i) => sentence(i))
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')              // the link's words, never its URL
    .replace(/https?:\S+/g, ' link ')                           // a bare one has no words to say
    // emphasis gives up its delimiters and keeps the word — but only when they
    // really are delimiters, so snake_case survives as one spoken word.
    .replace(/(^|[\s("'])([*_]{1,3}|~~)(?=\S)(.+?)\2(?=[\s.,;:!?)"']|$)/gm, '$1$3')
    .replace(/[`*#\[\]()~]/g, ' ');                             // leftovers, as before
  return tidy(stripEmoji(t));
}
let globalVoice = {}, revision = 0;
export const spaceQuery = id => id ? '?space=' + encodeURIComponent(id) : '';
export function voiceFor(space) {
  const v = space?.voice;
  return {
    stt: { ...globalVoice.stt, ...v?.stt },
    tts: { ...globalVoice.tts, ...v?.tts, params: { ...globalVoice.tts?.params, ...v?.tts?.params },
      voices: { ...globalVoice.tts?.voices, ...v?.tts?.voices }, speed: { ...globalVoice.tts?.speed, ...v?.tts?.speed } },
  };
}

export async function request(path, options) {
  const res = await fetch(path, options);
  const body = await res.json();
  if (!res.ok) throw new Error(body.message || body.error || 'Voice unavailable');
  return body;
}

let toast, told = () => {};
export function initVoice(AM) {
  toast = AM.ui.toast;
  told = () => AM.emit('speech', speech.current); // what is read aloud changed, or may have
  function update(settings) {
    revision++;
    globalVoice = settings.voice;
    AM.emit('voice');
  }
  function load() {
    const start = revision;
    request('/api/settings').then(data => { if (revision === start) update(data); }).catch(() => {});
  }
  // `say`: a line read aloud for someone other than the chat (a plugin's view, through the bridge). → whether it
  // will be heard: not during a native call, where the app is the one that speaks.
  AM.speech = { hold: on => speech.hold(on), say: (key, text, space) => { if (held || !stripForSpeech(text)) return false; speech.enqueue(key, text, space); return true; } };
  AM.on('live', m => { if (m.type === 'settings') update(m.settings); });
  AM.on('conn', up => { if (up) load(); });
  load();
  prime(() => speech.auto, () => speech.stop());
}

let current, held = false;
const queue = [];

async function play(job) {
  current = job;
  speech.paint();
  try {
    await streamSpeech('/api/tts/speech' + spaceQuery(job.space), job);
  } catch (e) {
    if (current === job) toast(e.message);
  } finally {
    if (current === job) {
      current = null;
      if (queue.length) play(queue.shift());
      else speech.paint();
    }
  }
}

export const speech = {
  // During a native call (features/call.js) the app is the one that speaks.
  hold(on) { held = on; if (on) this.stop(); },
  // Something is being read aloud, or waits to be.
  get active() { return !!current; },
  // What is being read aloud: {key, text}, the text as it is spoken. null when nothing is.
  get current() { return current ? { key: current.key, text: current.text } : null; },
  get auto() { return localStorage.autoRead === '1'; },
  set auto(on) {
    localStorage.autoRead = on ? '1' : '0';
    if (on) primeAudio(); else this.stop();
  },
  paint() {
    for (const b of document.querySelectorAll('[data-speak]')) {
      const on = b.dataset.speak === current?.key;
      b.setAttribute('aria-pressed', String(on));
      if (b.dataset.speak === 'test') b.textContent = on ? 'Stop' : 'Test';
      else if (b.hasAttribute('data-preview')) {
        b.textContent = on ? '■' : '▶';
        b.setAttribute('aria-label', on ? 'Stop the preview' : 'Preview this voice');
      }
      else {
        b.textContent = on ? '■' : '🔊';
        b.setAttribute('aria-label', on ? 'Stop reading' : 'Read aloud');
      }
    }
    told();
  },
  stop() {
    queue.length = 0;
    current?.controller.abort();
    current = null;
    this.paint();
  },
  // `rate` (Settings' previews: the speed chosen there, saved or not) plays all of it at that speed; without it
  // each language plays at its voice's saved speed, which the server sends with the audio.
  toggle(key, text, space, voice, rate) {
    const playing = current?.key === key;
    this.stop();
    if (!playing) this.enqueue(key, text, space, voice, rate);
  },
  enqueue(key, raw, space, voice, rate) {
    const text = stripForSpeech(raw);
    if (!text || held) return;
    const job = { key, text, space, voice, rate, controller: new AbortController() };
    if (!current) return play(job);
    if (queue.length === 3) queue.pop();
    queue.push(job);
  },
};
