// The conversation a call is with: what the agent says, its status and its questions, the send box and the voices.
// `host` is the server itself (server.js): `follow`, `send`, `transcribe` and `speech`; and, for a call the
// browser or the app speaks, `engine`, `runs` and `tell`.
const fs = require('fs');
const path = require('path');
const { words } = require('./text');

// The page's own time-stretch (public/next/features/stretch.js) and the way it cuts a text into utterances
// (`pieces` in features/browser-voice.js). Both are ES modules the server also serves, with no imports of their
// own: one copy for the page and for the call.
const loaded = new Map();
function ofPage(name) {
  const file = path.join(__dirname, '../../public/next/features', name);
  if (!loaded.has(name)) loaded.set(name, import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(file, 'utf8'))));
  return loaded.get(name);
}
const stretcher = () => ofPage('stretch.js').then((m) => m.stretcher);

class Conversation {
  constructor(host, on) {
    this.host = host;
    this.on = on;
    this.feed = host.follow((msg) => {
      try { this.message(msg); } catch (err) { on.problem('live message: ' + err.message); }
    });
  }

  watch(terminal) {
    this.terminal = terminal;
    this.since = Date.now();
    this.seen = new Set();
    this.asked = false;
    this.feed.watch(terminal);
    if (this.terminals) this.status();
  }

  message(msg) {
    if (msg.type === 'terminals') {
      this.terminals = msg.terminals;
      this.status();
    } else if (msg.type === 'say') {
      if (msg.say.to === this.terminal) this.news({ id: msg.say.id, role: 'assistant', text: msg.say.text, ts: msg.say.ts });
    } else if (msg.t !== this.terminal) return;
    // The whole chat comes with every watch: only what is newer than the call is news.
    else if (msg.type === 'chat' || msg.type === 'items') for (const item of msg.items || []) this.news(item);
    else if (msg.type === 'blocked') {
      if (msg.card && !this.asked) this.on.blocked(msg.card);
      this.asked = !!msg.card;
    }
  }

  news(item) {
    if (item.role !== 'assistant' || !item.text?.trim() || this.seen.has(item.id)) return;
    if (!(Date.parse(item.ts) >= this.since)) return;
    this.seen.add(item.id);
    this.on.reply(item.text);
  }

  status() {
    const terminal = this.terminals.find((t) => t.address === this.terminal);
    if (this.terminal) this.on.status(terminal?.state === 'live' ? terminal.status || 'idle' : 'gone');
  }

  async send(terminal, text) {
    try {
      await this.host.send(terminal, text);
    } catch (err) {
      if (err.reason === 'blocked') err.spoken = words.notSentBlocked;
      if (err.reason === 'finished') err.spoken = words.notSentFinished;
      throw err;
    }
  }

  async transcribe(pcm) {
    const { text = '' } = await this.host.transcribe(this.terminal, wav(pcm), AbortSignal.timeout(60000));
    // What Whisper writes for silence.
    if (!/[\p{L}\d]/u.test(text) || /^(\[.*\]|\(.*\)|music|silence|noise|silêncio|música|legendas pela comunidade.*)[.! ]*$/i.test(text.trim())) return '';
    return text.trim();
  }

  // Reads the text in the voices and speeds set in Settings: one request per run of a language.
  async speech(text, signal, receive) {
    for (let run = 0, runs = 1; run < runs; run++) {
      const { body, rate, speed, runs: all } = await this.host.speech(this.terminal, text, run, signal);
      runs = all;
      const stretch = speed === 1 ? null : (await stretcher())(speed, rate);
      const give = (pcm) => {
        const out = !stretch ? pcm : int16(pcm ? stretch.push(float32(pcm)) : stretch.flush());
        if (out.length) receive(out, rate);
      };
      let tail = Buffer.alloc(0);
      for await (const bytes of body) {
        signal.throwIfAborted();
        const pcm = Buffer.concat([tail, bytes]);
        const whole = pcm.length - pcm.length % 2;
        tail = pcm.subarray(whole);
        if (whole) give(pcm.subarray(0, whole));
      }
      if (stretch) give(null);
    }
  }

  // The browser speaks (Settings → Voice): the call asks the page of its device to (lib/call/page.js), with
  // the text as runs of one language and each one's speed.
  byPage() {
    return this.host.engine?.(this.terminal) === 'browser';
  }

  runs(text) {
    return this.host.runs(this.terminal, text);
  }

  // For an app that speaks by itself: the same runs, each cut into pieces of whole sentences as the page cuts
  // them, so the phone says one short utterance after the other and stops soon when it is silenced.
  async pieces(text) {
    const { pieces } = await ofPage('browser-voice.js');
    return this.runs(text).flatMap((run) => pieces(run.text).map((piece) => ({ ...run, text: piece })));
  }

  close() {
    this.feed.close();
  }
}

function float32(pcm) {
  return Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
}

function int16(samples) {
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), i * 2));
  return pcm;
}

function wav(pcm, rate = 16000) {
  const head = Buffer.alloc(44);
  head.write('RIFF');
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

module.exports = { Conversation, wav };
