// A voice call between the iPhone app and a conversation (docs/native-shell.md; docs/internals.md, "Calls").
// The phone reports button presses and sends microphone audio over the /call socket; a Call decides what each
// press means, and what the phone plays.
const { Conversation } = require('./conversation');
const { Detector } = require('./detector');
const { spoken, words } = require('./text');
const pageVoice = require('./page');

// What the phone plays for each event: [frequency in Hz, milliseconds]. 0 Hz is a pause.
const sounds = {
  ready: [[523, 90], [659, 90], [784, 140]],
  open: [[660, 80], [990, 130]],
  sent: [[740, 80], [494, 130]],
  repeat: [[880, 70], [0, 60], [880, 70]],
  done: [[784, 80], [1047, 120]],
  working: [[330, 60]],
  nothing: [[220, 120]],
  error: [[196, 180], [0, 60], [147, 300]],
};
const second = 32000; // bytes of 16 kHz, 16-bit audio
const maxRecording = second * 240;
// The AirPods keep the double press to themselves during a call, so opening the mic
// and closing it again within this time means "repeat".
const tooShort = second * 0.9;
// An answer that ends with this hangs up once it has been heard.
const goodbye = /📴\s*$/u;
// A phone that keeps recording while it has no connection (`keeps` in its hello) is told how much of the
// microphone the server has, about this often, so it knows what it need not keep.
const heardEvery = second / 2;
// One message from the phone: audio comes in pieces far smaller.
const MAX_PAYLOAD = 65536;

// create({ host, log, keep, hum, catchUp, page }) → { connection(ws, device), page(device, msg), revoked(device), stop() }.
// `host` is what a call needs of the server (lib/call/conversation.js); `keep` is how long a call waits for a
// phone that dropped, `hum` how often it says it is still working, `catchUp` how long a phone that came back
// may say nothing of what it kept before the call goes on without it, `page` the waits of a call the browser
// speaks (lib/call/page.js); `perChar` and `slack` of them also bound how long an app that speaks may take.
function create({ host, log = () => {}, keep = 90000, hum = 10000, catchUp = 10000, page: waits = {} }) {
  const calls = new Map();
  // The browser's voice: the page of the call's device says the replies (lib/call/page.js).
  const pages = pageVoice.create({ tell: (device, msg) => host.tell?.(device, msg) || 0, ...waits });

  // A socket the server has already let in: `device` is the paired device it belongs to.
  function connection(ws, device = null) {
    let call;
    const alive = setInterval(() => {
      if (!ws.alive) return ws.terminate();
      ws.alive = false;
      ws.ping();
    }, 10000);
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearInterval(alive); call?.detach(ws); });
    ws.on('message', (data, binary) => {
      if (binary) return call?.audio(data);
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hello' && !call && typeof msg.call === 'string' && msg.call && typeof msg.terminal === 'string' && msg.terminal) {
        // A call is its device's: another device cannot come back to it.
        const id = `${device}\n${msg.call}`;
        call = calls.get(id);
        if (!call) {
          call = new Call(msg.call.slice(0, 4), { host, log, keep, hum, catchUp, device, pages, waits, ended: () => calls.delete(id) });
          calls.set(id, call);
        }
        call.attach(ws, msg);
      } else if (call) call.control(msg);
    });
  }

  // A `call.voice` message from a page of `device`, on the live socket: what it did with a text it was asked to
  // say, or that it is there to say one.
  function page(device, msg) {
    if (msg.state !== 'here') return pages.report(device, msg);
    for (const call of calls.values()) if (call.device === device) call.pageHere();
  }

  // A device that is no longer paired loses its calls at once.
  function revoked(device) {
    for (const call of [...calls.values()]) {
      if (call.device !== device) continue;
      call.ws?.close(4401, 'revoked');
      call.end();
    }
  }

  function stop() {
    for (const call of [...calls.values()]) call.end();
  }

  return { connection, page, revoked, stop };
}

class Call {
  ws = null;
  terminal = null;
  title = '';
  status = null;
  phase = null;
  recording = null;
  hands = false;       // hands-free: the mic stays open and the voice itself starts and ends each take
  keeps = false;       // the phone keeps recording while it has no connection, and sends it when it is back
  speaks = false;      // the app has a voice of its own: with the browser's voice, it says the replies itself
  saying = null;       // what the app was asked to say and has not said yet: { id, ended(), failed(error) }
  asked = 0;           // how many texts the app was asked to say
  heard = 0;           // bytes of the microphone received in this call, over all its sockets
  told = 0;            // …of which the phone was told
  catching = false;    // the phone is back and is sending what it kept: nothing is played until it has
  caughtBy = 0;        // when to stop waiting for that
  detector = new Detector();
  deafUntil = 0;       // hands-free ignores the mic until then: it is hearing our own sounds
  pressed = 0;         // when the button was last pressed
  sending = 0;         // recordings on their way to the agent
  sent = Promise.resolve();
  refs = [];           // what was pointed at in a pane, to go with the next words: { line, label }
  queue = [];          // replies still to be spoken
  held = [];           // replies silenced by opening the mic, back if that turns out to be a "repeat"
  speaking = null;     // { item, controller, playUntil }
  last = null;         // the last reply spoken
  mute = false;        // the browser speaks, and no page of the device took the last reply: the queue waits for one
  voiceSaid = null;    // the last reason the page or the app gave for not speaking, so it is told once
  waiting = 0;         // when a message went out whose turn has not ended yet
  quietSince = 0;      // since when the agent has nothing to do
  introduced = new Set();

  constructor(name, options) {
    Object.assign(this, options);
    const { log } = options;
    this.log = (...args) => log('call', name, ...args);
    this.agent = new Conversation(options.host, {
      reply: (text) => this.reply(text),
      status: (status) => this.changed(status),
      blocked: (card) => this.blocked(card),
      problem: (message) => this.log(message),
    });
    this.timer = setInterval(() => this.tick(), 200);
    this.hummed = Date.now();
  }

  // ---- the phone ----

  attach(ws, { terminal, title, version, hands, keeps, speaks }) {
    const old = this.ws;
    this.ws = ws;
    old?.terminate();
    clearTimeout(this.lost);
    this.phase = null;
    const back = old !== null || !!this.terminal;
    this.log(back ? 'back' : 'started', 'app', version || '?');
    // The person changed how they talk while the phone was away: what was held was said the other way.
    if (back && this.hands !== !!hands) { this.recording = null; this.detector.clear(); }
    this.hands = !!hands;
    this.keeps = keeps === true;
    // An app that speaks needs no page: what waited for one is said now.
    this.speaks = speaks === true;
    if (this.speaks) this.mute = false;
    // A phone that kept recording sends that first: it is told how much of the microphone arrived, so what
    // it sends starts there, with no gap and nothing twice. Until it says it has caught up (`live`) nothing
    // is played, since what it sends now was said before.
    this.catching = this.keeps && back;
    this.caughtBy = Date.now() + this.catchUp;
    if (this.keeps) { this.told = this.heard; this.send('heard', { bytes: this.heard, limit: maxRecording }); }
    this.mic();
    if (this.terminal !== terminal) this.watch(terminal, title);
    this.showRefs();
    if (!this.catching) this.sound('ready');
    this.tick();
  }

  detach(ws) {
    if (this.over || this.ws !== ws) return;
    this.ws = null;
    this.catching = false;
    if (this.keeps) {
      // The phone goes on recording by itself: the take is held as it is, for the rest to be added to it.
      if (this.talking) this.log('the phone went while talking: holding what was heard');
    } else this.cut();
    // Whatever was being said is said again when the phone is back.
    const item = this.speaking?.item;
    this.silence();
    if (item) this.queue.unshift(item);
    this.log('phone gone, waiting for it');
    this.lost = setTimeout(() => this.gone(), this.keep);
  }

  get talking() {
    return !!this.recording || this.detector.active;
  }

  // What the person was saying when the phone went is not lost: it goes to the agent as far as it got, and
  // says so, since the rest never arrived.
  cut() {
    const cut = this.recording ? Buffer.concat(this.recording.chunks) : this.hands ? this.detector.finish() : null;
    this.recording = null;
    this.detector.clear();
    if (!cut || cut.length < tooShort) return false;
    this.log('the phone went while talking: sending what was heard');
    this.take(cut, true);
    return true;
  }

  // The phone never came back. A take that was held for it goes as far as it got, then the call ends.
  gone() {
    if (this.over) return;
    if (!this.cut()) return this.end();
    this.sent.finally(() => this.end());
  }

  // The phone has sent what it kept, and what comes now is being said now. `cut`: it stopped keeping before
  // the person finished (it had no more room), so the take ends here, and says so.
  live({ cut } = {}) {
    if (!this.catching) return;
    this.catching = false;
    this.log('the phone caught up');
    if (cut) { this.cut(); this.mic(); }
    // Someone still talking is not talked over, and hands-free must go on hearing them.
    this.sound('ready', { deaf: !this.detector.active });
    this.tick();
  }

  end() {
    if (this.over) return;
    this.over = true;
    this.log('ended');
    clearInterval(this.timer);
    clearTimeout(this.lost);
    this.silence();
    this.agent.close();
    this.ended();
    this.ws?.close();
  }

  send(type, data = {}) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type, ...data }));
  }

  mic() {
    this.send('mic', { open: this.hands || !!this.recording });
  }

  sound(name, { deaf = true } = {}) {
    const length = sounds[name].reduce((sum, [, ms]) => sum + ms, 0);
    // While it catches up, what arrives was said before this sound: hands-free is not deaf to it.
    if (deaf && !this.catching) this.deafUntil = Math.max(this.deafUntil, Date.now() + length + 300);
    this.send('sound', { name, notes: sounds[name], volume: name === 'working' ? 0.06 : 0.3 });
  }

  notice(message) {
    this.log('notice:', message);
    this.send('notice', { message });
  }

  control(msg) {
    if (msg.type === 'hangup') this.end();
    else if (msg.type === 'live') this.live(msg);
    else if (msg.type === 'press') {
      this.log(`press x${msg.count} from ${msg.source}`);
      this.press(msg.count);
    } else if (msg.type === 'switch') {
      if (typeof msg.terminal === 'string' && msg.terminal && msg.terminal !== this.terminal) this.move(msg.terminal, msg.title);
    } else if (msg.type === 'hands') {
      this.log('hands-free', msg.on ? 'on' : 'off');
      this.hands = !!msg.on;
      this.recording = null;
      this.detector.clear();
      this.mic();
      this.sound(this.hands ? 'open' : 'nothing');
      this.tick();
    } else if (msg.type === 'ref') {
      if (typeof msg.line === 'string' && !this.refs.some((ref) => ref.line === msg.line)) this.refs.push({ line: msg.line, label: String(msg.label || '') });
      this.showRefs();
    } else if (msg.type === 'unref') {
      this.refs = [];
      this.showRefs();
    } else if (msg.type === 'interrupted') {
      // Another call or an alarm took the audio.
      this.recording = null;
      this.detector.clear();
      this.held = [];
      this.silence();
      this.mic();
    } else if (msg.type === 'mic') {
      this.log(`mic ${msg.open ? 'open' : 'closed'}${msg.error ? ', FAILED: ' + msg.error : ''}`);
      if (msg.error && this.recording) {
        this.recording = null;
        this.sound('error');
      }
    } else if (msg.type === 'said') {
      // The app has said what it was asked to (`say`), or could not.
      if (this.saying?.id !== msg.id) return;
      if (typeof msg.error === 'string' && msg.error) this.saying.failed(msg.error.slice(0, 200));
      else this.saying.ended();
    } else if (msg.type === 'log') this.log('phone:', msg.text);
  }

  showRefs() {
    this.send('refs', { labels: this.refs.map((ref) => ref.label) });
  }

  press(count) {
    if (count === 2) return this.repeat();
    if (count === 3) return this.skip();
    if (count !== 1) return this.sound('nothing');
    if (this.hands) return this.pressHandsFree();
    if (this.recording) return this.submit();
    this.hush();
    this.recording = { chunks: [], bytes: 0 };
    this.mic();
    this.sound('open');
    this.tick();
  }

  // The mic is already open, so a press only cuts: the answer, or the pause that would end the take.
  pressHandsFree() {
    this.mic(); // the headphones' press muted it
    const again = Date.now() - this.pressed < 1200;
    this.pressed = Date.now();
    if (again) return this.repeat();
    if (this.detector.active) return this.take(this.detector.finish());
    this.hush();
    this.sound('open');
    this.tick();
  }

  hush() {
    this.held = this.queue;
    this.queue = [];
    this.silence();
  }

  audio(data) {
    this.heard += data.length;
    if (this.keeps && this.heard - this.told >= heardEvery) { this.told = this.heard; this.send('heard', { bytes: this.heard }); }
    if (this.catching) this.caughtBy = Date.now() + this.catchUp;
    if (this.recording) {
      this.recording.chunks.push(data);
      this.recording.bytes += data.length;
      if (this.recording.bytes >= maxRecording) this.submit();
    } else if (this.hands) {
      // What the phone kept was said while nothing played.
      if (!this.catching && (this.speaking || Date.now() < this.deafUntil)) return this.detector.clear();
      const was = this.detector.active;
      const take = this.detector.push(data);
      if (take) this.take(take);
      else if (was !== this.detector.active) this.tick();
    }
  }

  submit() {
    const pcm = Buffer.concat(this.recording.chunks);
    this.recording = null;
    this.mic();
    if (pcm.length < tooShort) return this.repeat();
    this.take(pcm);
  }

  // `cut`: the take ended because the phone was lost, not because the person finished.
  take(pcm, cut = false) {
    if (!pcm) return this.tick();
    this.held = [];
    this.sound('sent');
    this.sending++;
    this.sent = this.sent.then(() => this.say(pcm, this.terminal, cut)).finally(() => {
      this.sending--;
      this.tick();
    });
    this.tick();
  }

  // Quiet, without opening the mic. While recording, the recording is thrown away.
  skip() {
    this.sound('nothing');
    this.recording = null;
    this.detector.clear();
    this.mic();
    this.silence();
    this.tick();
  }

  repeat() {
    this.recording = null;
    this.detector.clear();
    this.mic();
    this.silence();
    if (!this.last) {
      this.sound('nothing');
    } else {
      this.log('repeat');
      this.sound('repeat');
      // A reply that waits for a page to say it (`mute`) is the last one itself: it is not said twice.
      this.queue.unshift(...(this.mute ? [] : [this.last]), ...this.held);
    }
    this.held = [];
    this.tick();
  }

  // ---- the conversation ----

  watch(terminal, title) {
    this.terminal = terminal;
    this.title = typeof title === 'string' && title ? title : terminal;
    this.status = null;
    this.waiting = 0;
    this.agent.watch(terminal);
    this.send('talking', { terminal, title: this.title });
  }

  move(terminal, title) {
    this.log('moves to', terminal);
    this.recording = null;
    this.detector.clear();
    this.mic();
    this.queue = [];
    this.held = [];
    this.last = null;
    this.silence();
    this.watch(terminal, title);
    this.sound('ready');
    this.queue.push({ text: words.talkingTo(spoken(this.title)), fixed: true });
  }

  async say(pcm, terminal, cut = false) {
    try {
      const text = await this.agent.transcribe(pcm);
      if (this.over) return;
      if (!text) {
        this.log('heard nothing');
        // Hands-free, a noise is not worth a sound.
        if (!this.hands) this.sound('nothing');
        return;
      }
      this.log(`heard ${text.length} characters`);
      const first = !this.introduced.has(terminal);
      const wait = Date.now();
      const { refs } = this;
      await this.agent.send(terminal, `📞 ${first ? words.intro + '\n\n' : ''}${text}${cut ? '\n\n' + words.cut : ''}${refs.length ? '\n\n' + refs.map((ref) => ref.line).join('\n') : ''}`);
      this.introduced.add(terminal);
      this.refs = this.refs.slice(refs.length);
      this.showRefs();
      this.send('transcript', { text });
      if (terminal !== this.terminal) return;
      this.waiting = wait;
      this.quietSince = 0;
    } catch (err) {
      this.sound('error');
      this.notice(err.message);
      this.queue.push({ text: err.spoken || words.notSent, fixed: true });
    }
  }

  reply(text) {
    this.send('reply', { text });
    const item = { text: spoken(text), bye: goodbye.test(text) };
    if (item.text || item.bye) this.queue.push(item);
    this.tick();
  }

  changed(status) {
    if (status === this.status) return;
    this.log('agent', status);
    this.status = status;
    this.tick();
  }

  blocked(card) {
    const question = spoken(card?.question || card?.title || '');
    this.queue.push({ text: `${words.question} ${question.slice(0, 300)}` });
    this.tick();
  }

  // ---- the voice ----

  silence() {
    if (!this.speaking) return;
    this.speaking.controller.abort();
    this.deafUntil = Math.max(this.deafUntil, Date.now() + 300);
    this.speaking = null;
    this.send('flush');
  }

  async speak(item) {
    const turn = this.speaking = { item, controller: new AbortController(), playUntil: 0, made: false };
    if (!item.fixed && item.text) this.last = { text: item.text };
    let rate;
    try {
      if (item.text && this.agent.byPage()) {
        // The browser's voice. An app that speaks says it itself, so it is heard with the screen locked; else
        // the page of this device says it. Either tells when it has.
        if (this.speaks) await this.appSay(await this.agent.pieces(item.text), turn.controller.signal);
        else await this.pages.say(this.device, this.agent.runs(item.text), turn.controller.signal);
        turn.playUntil = Date.now();
        this.voiceSaid = null;
      } else if (item.text) await this.agent.speech(item.text, turn.controller.signal, (pcm, hz) => {
        if (this.speaking !== turn || !this.ws) return;
        if (rate !== hz) this.send('audio', { rate: hz });
        rate = hz;
        turn.playUntil = Math.max(Date.now(), turn.playUntil) + pcm.length * 500 / hz;
        this.ws.send(pcm);
      });
    } catch (err) {
      if (this.speaking !== turn) return;
      if (err.absent) return this.unheard(item, err);
      item.bye = false; // it was not heard
      // A browser or a phone that cannot speak says so for every reply: the person is told once.
      if (!err.voice || this.voiceSaid !== err.message) {
        this.sound('error');
        this.notice(err.message);
      }
      if (err.voice) this.voiceSaid = err.message;
    }
    turn.made = true;
  }

  // The app says it, with the phone's own synthesizer: the text goes over the call's socket, cut into short
  // pieces (`say`), and the phone answers when it has said them all, or why it could not (`said`). What silences
  // a reply (`flush`) silences this too. An app that never answers is not waited for past what the text can take.
  appSay(runs, signal) {
    const id = `${Date.now().toString(36)}-${++this.asked}`;
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const done = (settle, value) => {
        clearTimeout(timer);
        if (this.saying?.id === id) this.saying = null;
        signal.removeEventListener('abort', silenced);
        settle(value);
      };
      const silenced = () => done(reject, signal.reason);
      const failed = (error) => done(reject, Object.assign(new Error(error), { voice: true }));
      signal.addEventListener('abort', silenced, { once: true });
      this.saying = { id, ended: () => done(resolve), failed };
      const { perChar = 150, slack = 15000 } = this.waits || {};
      const length = runs.reduce((sum, run) => sum + run.text.length, 0);
      const timer = setTimeout(() => { this.send('flush'); failed(words.noEnd); }, length * perChar + slack);
      this.send('say', { id, runs });
    });
  }

  // The browser speaks, and no page of this device took the reply: it is frozen, as it is with the screen
  // locked. The reply waits, with those after it, for a page to say it is there.
  unheard(item, err) {
    this.speaking = null;
    this.queue.unshift(item);
    if (!this.mute) {
      this.mute = true;
      this.log('nobody to speak:', err.message);
      this.sound('error');
      this.notice(words.noPage);
    }
    this.tick();
  }

  pageHere() {
    if (!this.mute) return;
    this.mute = false;
    this.log('a page to speak is there');
    this.send('notice', { message: '' }); // what the notice said is no longer so
    this.tick();
  }

  // Works out what is going on, starts the next reply and tells the phone.
  tick() {
    if (this.over || !this.ws) return;
    const now = Date.now();
    if (this.catching && now > this.caughtBy) this.live();
    // The phone plays a little behind this clock.
    const { item, made, playUntil } = this.speaking || {};
    const talking = this.recording || this.detector.active;
    if (made && now >= playUntil + (item.bye ? 800 : this.hands ? 500 : 0)) {
      this.speaking = null;
      // The phone hangs up. A press during the goodbye silences it, and the call goes on.
      if (item.bye && !talking && !this.sending && !this.queue.length) {
        this.log('the agent hangs up');
        this.send('bye');
      }
    }
    if (!this.speaking && !talking && !this.sending && !this.catching && !this.mute && this.queue.length) this.speak(this.queue.shift());

    const busy = this.status === 'working';
    if (busy) this.quietSince = 0;
    else this.quietSince ||= now;
    // The status and the text arrive separately: a turn is over once both have been quiet for a while.
    if (this.waiting && !busy && !this.speaking && !this.queue.length && now - this.quietSince > 1500 && now - this.waiting > 6000) {
      this.waiting = 0;
      if (!talking && !this.sending) this.sound('done');
    }

    const phase = talking ? 'recording' : this.speaking ? 'speaking' : this.sending ? 'sending'
      : this.status === 'blocked' ? 'blocked' : busy || this.waiting ? 'working' : this.hands ? 'listening' : 'ready';
    if (phase !== this.phase) {
      this.phase = phase;
      this.hummed = now;
      this.send('state', { state: phase });
    } else if (phase === 'working' && now - this.hummed >= this.hum) {
      this.hummed = now;
      this.sound('working');
    }
  }
}

module.exports = { create, MAX_PAYLOAD };
