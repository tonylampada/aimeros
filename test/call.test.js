// A voice call with a conversation (lib/call; docs/internals.md, "Calls"): what each press does and what the
// phone hears, against a stand-in for the server; then the /call socket of a real one, and who may open it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const WebSocket = require('ws');
const { create } = require('../lib/call');
const { Detector } = require('../lib/call/detector');
const { spoken } = require('../lib/call/text');
const { boot } = require('./helpers/core');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what) {
  for (const end = Date.now() + 5000; !test();) {
    if (Date.now() > end) throw Error('Never happened: ' + what);
    await sleep(10);
  }
}

// The phone's end of a call, on a socket that is already open.
// `state` is the first one it waits for: a phone that comes back to a take in progress is told `recording`.
async function phoneOn(ws, call, hello = {}, state = hello.hands ? 'listening' : 'ready') {
  const events = [];
  let bytes = 0;
  ws.on('message', (data, binary) => { if (binary) bytes += data.length; else events.push(JSON.parse(data)); });
  ws.send(JSON.stringify({ type: 'hello', call, terminal: 't1', title: 'Selma', version: 'test', ...hello }));
  const p = {
    ws, call, events, get bytes() { return bytes; },
    has: (want) => events.some((e) => Object.entries(want).every(([k, v]) => e[k] === v)),
    async see(want) { await until(() => p.has(want), JSON.stringify(want)); },
    async press(count, sound) {
      events.length = 0;
      ws.send(JSON.stringify({ type: 'press', count, source: 'test' }));
      await p.see({ type: 'sound', name: sound });
    },
    async talk() {
      await p.press(1, 'open');
      ws.send(Buffer.alloc(40000));
      await p.press(1, 'sent');
    },
  };
  await p.see({ type: 'state', state });
  return p;
}

// The server as a call sees it: the live feed, the send box, transcription and speech.
// `browser`: the browser is the one that speaks (Settings → Voice), so the pages of the phone are asked to.
async function setup(t, { speech, browser = false, ...options } = {}) {
  const sent = [], read = [], takes = [], feeds = new Set();
  const told = [], pages = { open: 1 };
  let blocked = false, n = 0;
  const idle = [{ address: 't1', state: 'live', status: 'idle' }, { address: 't2', state: 'live', status: 'idle' }];
  const push = (msg) => { for (const receive of feeds) receive(msg); };
  const calls = create({
    ...options,
    host: {
      follow(receive) {
        feeds.add(receive);
        receive({ type: 'terminals', terminals: idle });
        return {
          watch: (terminal) => receive({ type: 'chat', t: terminal, items: [{ id: 'old', role: 'assistant', text: 'antiga', ts: '2020-01-01T00:00:00Z' }] }),
          close: () => feeds.delete(receive),
        };
      },
      async send(terminal, text) {
        if (blocked) throw Object.assign(new Error('dialog'), { reason: 'blocked' });
        sent.push({ t: terminal, text });
      },
      transcribe: async (terminal, wav) => { takes.push(wav.subarray(44)); return { text: 'oi' }; },
      async speech(terminal, text) {
        read.push(text);
        return { body: [Buffer.alloc(4800)], rate: 24000, speed: 1, runs: 1, ...speech };
      },
      engine: () => (browser ? 'browser' : 'server'),
      runs: (terminal, text) => [{ text, lang: 'pt', speed: 1.5 }],
      tell(device, msg) { if (pages.open) told.push({ device, ...msg }); return pages.open; },
    },
  });
  const server = http.createServer();
  new WebSocket.Server({ server, path: '/call' }).on('connection', (ws) => calls.connection(ws, 'phone'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}/call`;
  t.after(() => { calls.stop(); server.close(); server.closeAllConnections(); });

  async function phone(call = randomUUID(), hello = {}, state) {
    const ws = new WebSocket(url);
    await once(ws, 'open');
    return phoneOn(ws, call, hello, state);
  }
  const answer = (text) => push({ type: 'items', t: 't1', items: [{ id: 'a' + ++n, role: 'assistant', text, ts: new Date().toISOString() }] });
  const status = (status) => push({ type: 'terminals', terminals: [{ ...idle[0], status }, idle[1]] });
  // What the page of the phone says of a text it was asked to say (lib/call/page.js).
  const page = (state, id, more = {}) => calls.page('phone', { type: 'call.voice', state, id, ...more });
  const asked = () => told.filter((m) => m.type === 'call.say');
  return { url, sent, read, takes, push, answer, status, phone, calls, feeds, told, pages, page, asked, block: () => { blocked = true; } };
}

test('talk, hear the answer, and repeat it', async (t) => {
  const a = await setup(t), p = await a.phone();
  await p.talk();
  await until(() => a.sent.length === 1, 'message sent');
  assert.equal(a.sent[0].t, 't1');
  assert.match(a.sent[0].text, /^📞 \(Voice call[\s\S]*\n\noi$/);
  a.answer('**Olá** mundo');
  await p.see({ type: 'state', state: 'speaking' });
  await until(() => p.bytes === 4800, 'audio');
  assert.deepEqual(a.read, ['Olá mundo'], 'old replies are not read');
  await p.press(2, 'repeat');
  await until(() => a.read.length === 2, 'read again');
  // Two presses in a row, with almost nothing recorded, also repeat.
  await p.press(1, 'open');
  await p.press(1, 'repeat');
  await until(() => a.read.length === 3, 'read a third time');
  await p.talk();
  await until(() => a.sent.length === 2, 'second message');
  assert.equal(a.sent[1].text, '📞 oi', 'the introduction goes once');
});

test('a press silences the answer, and "repeat" brings back what was waiting', async (t) => {
  const a = await setup(t), p = await a.phone();
  a.answer('um'); a.answer('dois');
  await until(() => a.read.length === 1, 'first');
  await p.press(1, 'open');
  assert(p.has({ type: 'flush' }));
  await p.press(1, 'repeat');
  await until(() => a.read.length === 3, 'both again');
  assert.deepEqual(a.read, ['um', 'um', 'dois']);
});

test('skip goes on to the next answer, and drops a recording', async (t) => {
  const a = await setup(t), p = await a.phone();
  a.answer('um'); a.answer('dois');
  await until(() => a.read.length === 1, 'first');
  await p.press(3, 'nothing');
  await until(() => a.read.length === 2, 'second');
  await p.press(1, 'open');
  p.ws.send(Buffer.alloc(40000));
  await p.press(3, 'nothing');
  await p.see({ type: 'state', state: 'ready' });
  assert.deepEqual(a.read, ['um', 'dois']);
  assert.equal(a.sent.length, 0);
});

test('an answer that arrives while talking waits', async (t) => {
  const a = await setup(t), p = await a.phone();
  await p.press(1, 'open');
  a.answer('espera');
  await p.see({ type: 'reply' });
  await sleep(300);
  assert.deepEqual(a.read, []);
  p.ws.send(Buffer.alloc(40000));
  await p.press(1, 'sent');
  await until(() => a.read.length === 1, 'read after sending');
});

test('a dropped phone comes back to the same call and hears what it missed', async (t) => {
  const a = await setup(t), p = await a.phone();
  p.ws.terminate();
  await sleep(100);
  a.answer('enquanto isso');
  await sleep(300);
  assert.deepEqual(a.read, []);
  const back = await a.phone(p.call);
  await until(() => back.bytes === 4800, 'the missed answer');
});

test('a phone that drops while the person talks: what was said goes to the agent, marked as cut, and the call goes on', async (t) => {
  const a = await setup(t), p = await a.phone();
  await p.press(1, 'open');
  p.ws.send(Buffer.alloc(32000));
  await sleep(100);
  p.ws.terminate();
  await until(() => a.sent.length === 1, 'the cut message');
  assert.match(a.sent[0].text, /oi\n\n\[The message was cut here: the phone lost its connection/);
  // The phone comes back to a call that waits for the agent's answer, and hears it.
  const ws = new WebSocket(a.url);
  await once(ws, 'open');
  let bytes = 0;
  ws.on('message', (data, binary) => { if (binary) bytes += data.length; });
  ws.send(JSON.stringify({ type: 'hello', call: p.call, terminal: 't1', title: 'Selma', version: 'test' }));
  await sleep(100);
  a.answer('pode terminar');
  await until(() => bytes === 4800, 'the answer, on the phone that came back');
  // A drop with nothing said sends nothing.
  ws.terminate();
  await sleep(300);
  assert.equal(a.sent.length, 1);
});

// ---- a phone that keeps recording while it has no connection (`keeps` in its hello) ----
// The microphone's audio here is numbered, so a test sees which bytes made the take: byte n is n % 251.
const numbered = (from, to) => Buffer.from(Array.from({ length: to - from }, (_, i) => (from + i) % 251));
const lastHeard = (p) => p.events.filter((e) => e.type === 'heard').pop();

test('a phone that keeps recording offline: the take is held when it drops, what the phone kept is added, and it goes whole, with no note', async (t) => {
  const a = await setup(t), p = await a.phone(undefined, { keeps: true });
  assert.deepEqual(lastHeard(p), { type: 'heard', bytes: 0, limit: 32000 * 240 }, 'the phone is told what the server has, and how much it may keep');
  await p.press(1, 'open');
  p.ws.send(numbered(0, 20000));
  p.ws.send(numbered(20000, 32000));
  await until(() => lastHeard(p)?.bytes === 20000, 'told now and then how much arrived, so it need not keep that');
  await sleep(100);
  p.ws.terminate();
  await sleep(300);
  assert.equal(a.sent.length, 0, 'nothing is sent cut: the phone is still recording');
  // The phone sent more into the dying socket, which never arrived, and kept recording.
  const back = await a.phone(p.call, { keeps: true }, 'recording');
  assert.deepEqual(lastHeard(back), { type: 'heard', bytes: 32000, limit: 32000 * 240 }, 'it is told where to go on from');
  assert(back.has({ type: 'mic', open: true }) && back.has({ type: 'state', state: 'recording' }), 'the take goes on');
  assert(!back.has({ type: 'sound', name: 'ready' }), 'nothing plays over what was said before');
  a.answer('uma resposta que esperava');
  back.ws.send(numbered(32000, 60000));
  back.ws.send(numbered(60000, 90000));
  // The person pressed to end the take while offline: the phone says so after what it kept.
  back.ws.send(JSON.stringify({ type: 'press', count: 1, source: 'kept' }));
  back.ws.send(JSON.stringify({ type: 'live' }));
  await until(() => a.sent.length === 1, 'the whole message');
  assert.equal(a.sent[0].text.includes('cut'), false, a.sent[0].text);
  assert(a.takes[0].equals(numbered(0, 90000)), 'what the server had, then what the phone kept: no gap, nothing twice');
  await back.see({ type: 'sound', name: 'sent' });
  await back.see({ type: 'sound', name: 'ready' });
  await until(() => a.read.length === 1 && back.bytes === 4800, 'the answer that waited is heard once it caught up');
});

test('a phone back before the server noticed it was gone: the take goes on from what arrived, and the person ends it when they like', async (t) => {
  const a = await setup(t), p = await a.phone(undefined, { keeps: true });
  await p.press(1, 'open');
  p.ws.send(numbered(0, 40000));
  await until(() => lastHeard(p)?.bytes === 40000, 'told how much arrived');
  // The old socket is still open on the server's side when the phone connects again.
  const back = await a.phone(p.call, { keeps: true }, 'recording');
  assert.equal(lastHeard(back).bytes, 40000);
  back.ws.send(numbered(40000, 70000)); // what it kept
  back.ws.send(JSON.stringify({ type: 'live' }));
  await back.see({ type: 'sound', name: 'ready' });
  assert.equal(a.sent.length, 0, 'still talking');
  assert.equal(lastHeard(back).bytes, 70000, 'the count goes on over both sockets');
  back.ws.send(numbered(70000, 80000)); // and what is said now
  await back.press(1, 'sent');
  await until(() => a.sent.length === 1, 'sent by the press');
  assert(a.takes[0].equals(numbered(0, 80000)));
  assert.equal(a.sent[0].text.includes('cut'), false);
});

test('a phone that kept recording and never comes back: what the server has goes to the agent, cut, and the call ends', async (t) => {
  const a = await setup(t, { keep: 300 }), p = await a.phone(undefined, { keeps: true });
  await p.press(1, 'open');
  p.ws.send(numbered(0, 40000));
  await sleep(100);
  p.ws.terminate();
  await sleep(150);
  assert.equal(a.sent.length, 0, 'held while the call waits for the phone');
  await until(() => a.sent.length === 1, 'the cut message');
  assert.match(a.sent[0].text, /oi\n\n\[The message was cut here: the phone lost its connection/);
  assert(a.takes[0].equals(numbered(0, 40000)));
  await until(() => a.feeds.size === 0, 'the call ended');
  // With nothing said there is nothing to send.
  const q = await a.phone(undefined, { keeps: true });
  q.ws.terminate();
  await sleep(500);
  assert.equal(a.sent.length, 1);
});

test('a phone that had no more room says so when it is back: the take ends there, with the note', async (t) => {
  const a = await setup(t), p = await a.phone(undefined, { keeps: true });
  await p.press(1, 'open');
  p.ws.send(numbered(0, 40000));
  await sleep(100);
  p.ws.terminate();
  const back = await a.phone(p.call, { keeps: true }, 'recording');
  back.events.length = 0;
  back.ws.send(numbered(40000, 60000));
  back.ws.send(JSON.stringify({ type: 'live', cut: true }));
  await until(() => a.sent.length === 1, 'the cut message');
  assert.match(a.sent[0].text, /\[The message was cut here/);
  assert(a.takes[0].equals(numbered(0, 60000)));
  assert(back.has({ type: 'mic', open: false }), 'the microphone closes');
});

test('a phone that comes back and says nothing of what it kept: the call goes on without it', async (t) => {
  const a = await setup(t, { catchUp: 300 }), p = await a.phone(undefined, { keeps: true });
  a.answer('uma resposta');
  await until(() => p.bytes === 4800, 'heard');
  p.ws.terminate();
  const back = await a.phone(p.call, { keeps: true });
  assert(!back.has({ type: 'sound', name: 'ready' }));
  await back.see({ type: 'sound', name: 'ready' });
  await back.talk();
  await until(() => a.sent.length === 1, 'the call works');
});

test('hands-free, offline: what was said is found in what the phone kept, though sounds play as it arrives', async (t) => {
  const a = await setup(t), p = await a.phone(undefined, { hands: true, keeps: true });
  await sleep(700); // the sounds before it are over
  const all = Buffer.concat([noise(20, 1000), noise(3000, 800), noise(20, 1700), noise(3000, 900), noise(20, 300)]);
  const give = (ws, from, to) => { for (let i = from; i < to; i += 640) ws.send(all.subarray(i, Math.min(i + 640, to))); };
  give(p.ws, 0, 40000); // the place, and the first words: the phone goes in the middle of them
  await p.see({ type: 'state', state: 'recording' });
  await sleep(100);
  p.ws.terminate();
  await sleep(200);
  assert.equal(a.sent.length, 0, 'held');
  const back = await a.phone(p.call, { hands: true, keeps: true }, 'recording');
  const got = lastHeard(back).bytes;
  assert.equal(got, 40000);
  a.answer('uma resposta que esperava');
  give(back.ws, got, all.length); // the rest of the first message, a pause, and the start of a second one
  await until(() => a.sent.length === 1, 'the first message, whole');
  assert.equal(a.sent[0].text.includes('cut'), false);
  assert(a.takes[0].length > 32 * 800 && a.takes[0].length < 32 * 3000, `one take: ${a.takes[0].length}`);
  assert.equal(a.read.length, 0, 'the answer waits: the phone is still catching up');
  back.ws.send(JSON.stringify({ type: 'live' }));
  await back.see({ type: 'sound', name: 'ready' });
  // The person is still talking: the sound of being back does not make the call deaf to them.
  for (const pcm of [noise(3000, 600), noise(20, 1700)]) for (let i = 0; i < pcm.length; i += 640) back.ws.send(pcm.subarray(i, i + 640));
  await until(() => a.sent.length === 2, 'the second message, begun offline and ended live');
  assert(a.takes[1].length > 32 * 1500, `with its beginning: ${a.takes[1].length}`);
  await until(() => a.read.length === 1, 'then the answer');
});

test('the agent hangs up after its goodbye is heard, unless the person presses', async (t) => {
  const a = await setup(t), p = await a.phone();
  a.answer('Uso 📴 para desligar.');
  await until(() => a.read.length === 1, 'a mark in the middle');
  await sleep(1300);
  assert(!p.has({ type: 'bye' }));
  a.answer('Tchau! 📴');
  await until(() => a.read.length === 2, 'goodbye read');
  assert.equal(a.read[1], 'Tchau!');
  await p.press(1, 'open');
  await sleep(1300);
  assert(!p.has({ type: 'bye' }), 'a press keeps the call');
  await p.press(3, 'nothing');
  a.answer('Tchau! 📴');
  await until(() => a.read.length === 3, 'goodbye read again');
  assert(!p.has({ type: 'bye' }), 'not before it is heard');
  await p.see({ type: 'bye' });
  p.events.length = 0;
  a.answer('📴');
  await p.see({ type: 'bye' });
  assert.equal(a.read.length, 3, 'nothing to read');
});

test('hanging up, or not coming back, ends the call, and it stops following the conversation', async (t) => {
  const a = await setup(t, { keep: 50 }), p = await a.phone();
  a.answer('um');
  await until(() => p.bytes > 0, 'spoken');
  p.ws.terminate();
  await until(() => a.feeds.size === 0, 'the call that was not come back to is over');
  const again = await a.phone(p.call);
  await again.press(2, 'nothing');
  again.ws.send(JSON.stringify({ type: 'hangup' }));
  await until(() => again.ws.readyState === 3, 'closed');
  assert.equal(a.feeds.size, 0);
});

test('a question on the screen is announced, and stops the message', async (t) => {
  const a = await setup(t), p = await a.phone();
  a.push({ type: 'blocked', t: 't1', card: { title: 'Permission to run a command' } });
  await until(() => a.read.length === 1, 'announced');
  assert.match(a.read[0], /question is waiting/);
  a.block();
  await p.talk();
  await p.see({ type: 'sound', name: 'error' });
  await until(() => a.read.length === 2, 'explained');
});

test('working, then done', async (t) => {
  const a = await setup(t, { hum: 300 }), p = await a.phone();
  a.status('working');
  await p.see({ type: 'state', state: 'working' });
  await p.see({ type: 'sound', name: 'working' });
  a.status('idle');
  await p.see({ type: 'state', state: 'ready' });
});

test('moves to another conversation', async (t) => {
  const a = await setup(t), p = await a.phone();
  p.ws.send(JSON.stringify({ type: 'switch', terminal: 't2', title: 'Nebula' }));
  await p.see({ type: 'talking', terminal: 't2' });
  await until(() => a.read.length === 1, 'says who');
  a.answer('de t1');
  await p.talk();
  await until(() => a.sent.length === 1, 'sent');
  assert.equal(a.sent[0].t, 't2');
  assert.deepEqual(a.read, ['Talking to Nebula']);
});

test('a voice set to play faster arrives shorter, in whole samples', async (t) => {
  // One second in pieces of odd sizes, at 1.5x (the page's own stretch, public/next/features/stretch.js).
  const second = Buffer.alloc(48000);
  for (let i = 0; i < 24000; i++) second.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 220 * i / 24000)), i * 2);
  const body = [second.subarray(0, 1001), second.subarray(1001, 30000), second.subarray(30000)];
  const a = await setup(t, { speech: { body, speed: 1.5 } }), p = await a.phone();
  a.answer('rápido');
  await until(() => p.bytes > 28000, 'audio');
  await sleep(100);
  assert.ok(p.bytes < 36000 && p.bytes % 2 === 0, `about two thirds of a second, got ${p.bytes} bytes`);
});

// Noise of a given strength, as 20 ms frames.
function noise(level, ms) {
  const pcm = Buffer.alloc(ms * 32);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round((Math.random() * 2 - 1) * level * 1.732), i);
  return pcm;
}

test('finds speech over the noise of the place', () => {
  for (const place of [20, 900]) {
    const d = new Detector();
    const words = () => Buffer.concat(Array.from({ length: 6 }, () => Buffer.concat([noise(place * 3 + 2500, 250), noise(place, 120)])));
    assert.equal(d.push(noise(place, 5000)), undefined);
    assert(!d.active, 'noise alone is not speech');
    assert.equal(d.push(words()), undefined);
    assert(d.active);
    assert.equal(d.push(noise(place, 1000)), undefined, 'a short pause does not end it');
    assert.equal(d.push(words()), undefined);
    const take = d.push(noise(place, 1700));
    assert(take.length > 32 * 5000 && take.length < 32 * 8000, 'both parts, in one take');
    assert.equal(d.push(noise(place, 60)) || d.push(noise(4000 + place, 160)) || d.push(noise(place, 2000)), undefined, 'a knock is not sent');
  }
  // Driving off: the noise goes up for good, and is speech only until the bar follows it.
  const d = new Detector();
  d.push(noise(50, 5000));
  d.push(noise(900, 7000));
  assert(!d.active);
});

test('hands-free: talk, hear the answer, cut it, repeat it', async (t) => {
  const a = await setup(t), p = await a.phone(undefined, { hands: true });
  assert(p.has({ type: 'mic', open: true }));
  await sleep(700); // the sounds before it are over
  for (const pcm of [noise(20, 1000), noise(3000, 800), noise(20, 1700)]) {
    for (let i = 0; i < pcm.length; i += 640) p.ws.send(pcm.subarray(i, i + 640));
  }
  await until(() => a.sent.length === 1, 'sent without a press');
  a.answer('resposta');
  await p.see({ type: 'state', state: 'speaking' });
  p.events.length = 0;
  p.ws.send(noise(3000, 1000));
  await sleep(100);
  assert(!p.has({ type: 'state', state: 'recording' }), 'deaf to its own voice');
  await p.press(1, 'open');
  assert(p.has({ type: 'mic', open: true }));
  await p.press(1, 'repeat');
  await until(() => a.read.length === 2, 'repeated');
  p.ws.send(JSON.stringify({ type: 'hands', on: false }));
  await p.see({ type: 'mic', open: false });
});

test('the browser speaks: the page of the phone is asked to say the answer, and the call waits until it has', async (t) => {
  const a = await setup(t, { browser: true }), p = await a.phone();
  a.answer('**Olá** mundo');
  await until(() => a.asked().length === 1, 'the page is asked');
  const [say] = a.asked();
  assert.deepEqual({ device: say.device, runs: say.runs }, { device: 'phone', runs: [{ text: 'Olá mundo', lang: 'pt', speed: 1.5 }] });
  await p.see({ type: 'state', state: 'speaking' });
  assert.deepEqual(a.read, [], 'the server makes no audio');
  assert.equal(p.bytes, 0);
  // Another device's page is not the one that was asked.
  a.calls.page('tablet', { type: 'call.voice', state: 'ended', id: say.id });
  a.page('taken', say.id);
  a.answer('segunda');
  await sleep(300);
  assert.equal(a.asked().length, 1, 'the next answer waits for this one');
  assert.equal(p.events.findLast((e) => e.type === 'state').state, 'speaking');
  a.page('ended', say.id);
  await until(() => a.asked().length === 2, 'then the next');
  assert.equal(a.asked()[1].runs[0].text, 'segunda');

  // A press silences it: the page is told to stop, and "repeat" has it said again.
  p.events.length = 0;
  await p.press(1, 'open');
  assert.deepEqual(a.told.at(-1), { device: 'phone', type: 'call.hush', id: a.asked()[1].id });
  await p.press(1, 'repeat');
  await until(() => a.asked().length === 3, 'said again');
  assert.equal(a.asked()[2].runs[0].text, 'segunda');
  a.page('ended', a.asked()[2].id);
  await p.see({ type: 'state', state: 'ready' });
  assert(!p.has({ type: 'sound', name: 'error' }));
});

test('the browser speaks, and no page takes the answer (the screen is locked): it waits, and is said when a page is there', async (t) => {
  const a = await setup(t, { browser: true, page: { take: 80, perChar: 0, slack: 150 } }), p = await a.phone();
  a.pages.open = 0;
  a.answer('primeira');
  await p.see({ type: 'sound', name: 'error' });
  await p.see({ type: 'notice', message: 'The browser voice cannot speak while AimerOS is not on the screen. The answer waits until it is.' });
  a.answer('segunda');
  await sleep(250);
  assert.equal(a.asked().length, 0);
  assert.equal(p.events.filter((e) => e.type === 'notice').length, 1, 'told once, not for every answer');
  assert.notEqual(p.events.findLast((e) => e.type === 'state').state, 'speaking', 'the call is not held as speaking');

  // "Repeat" while it waits does not say it twice.
  await p.press(2, 'repeat');
  await sleep(100);

  // A page that is open but frozen takes nothing either.
  a.pages.open = 1;
  p.events.length = 0;
  a.page('here');
  await p.see({ type: 'notice', message: '' });
  await until(() => a.asked().length === 1, 'asked once a page says it is there');
  await p.see({ type: 'state', state: 'speaking' });
  await until(() => a.told.some((m) => m.type === 'call.hush' && m.id === a.asked()[0].id), 'nobody took it: it is called off');
  await sleep(100);
  assert.equal(a.asked().length, 1, 'and is not asked again until a page is there');

  // Back: both answers, in order. One that freezes half way through is said again too.
  a.page('here');
  await until(() => a.asked().length === 2, 'asked again');
  assert.equal(a.asked()[1].runs[0].text, 'primeira');
  a.page('taken', a.asked()[1].id);
  await until(() => a.told.some((m) => m.type === 'call.hush' && m.id === a.asked()[1].id), 'it stopped answering');
  a.page('here');
  await until(() => a.asked().length === 3, 'and again');
  a.page('taken', a.asked()[2].id);
  a.page('ended', a.asked()[2].id);
  await until(() => a.asked().length === 4, 'then the second');
  assert.equal(a.asked()[3].runs[0].text, 'segunda');
  a.page('ended', a.asked()[3].id);
  await p.see({ type: 'state', state: 'ready' });
});

test('the browser speaks, and this one cannot: the person is told why, once', async (t) => {
  const a = await setup(t, { browser: true }), p = await a.phone();
  for (const text of ['uma', 'duas']) {
    const before = a.asked().length;
    a.answer(text);
    await until(() => a.asked().length === before + 1, 'asked');
    a.page('failed', a.asked().at(-1).id, { error: 'This browser has no speech synthesis: it cannot speak replies.' });
    await sleep(150);
  }
  assert.deepEqual(p.events.filter((e) => e.type === 'notice').map((e) => e.message), ['This browser has no speech synthesis: it cannot speak replies.']);
  assert.equal(p.events.filter((e) => e.type === 'sound' && e.name === 'error').length, 1);
  await p.see({ type: 'state', state: 'ready' });
});

test('the browser speaks and the app has a voice of its own: the phone is asked over the call, in short pieces, and no page is', async (t) => {
  const a = await setup(t, { browser: true }), p = await a.phone(undefined, { speaks: true });
  const says = () => p.events.filter((e) => e.type === 'say');
  const long = Array.from({ length: 12 }, (_, i) => `Frase número ${i} com algumas palavras dentro dela.`).join(' ');
  a.answer(`**Olá** mundo.\n\n${long}`);
  await until(() => says().length === 1, 'the phone is asked');
  const [say] = says();
  assert.deepEqual(say.runs[0], { text: 'Olá mundo.', lang: 'pt', speed: 1.5 }, 'a paragraph is a piece, with its language and its speed');
  assert.ok(say.runs.length > 2 && say.runs.every((run) => run.text.length <= 220 && run.lang === 'pt' && run.speed === 1.5), 'each piece is short');
  assert.equal(say.runs.map((run) => run.text).join(' '), 'Olá mundo. ' + long, 'and together they are the answer');
  await p.see({ type: 'state', state: 'speaking' });
  assert.deepEqual([a.read, p.bytes, a.asked()], [[], 0, []], 'the server makes no audio, and asks no page');
  a.answer('segunda');
  // Said of another text: not this one.
  p.ws.send(JSON.stringify({ type: 'said', id: 'other' }));
  await sleep(300);
  assert.equal(says().length, 1, 'the next answer waits for this one');
  assert.equal(p.events.findLast((e) => e.type === 'state').state, 'speaking');
  p.ws.send(JSON.stringify({ type: 'said', id: say.id }));
  await until(() => says().length === 2, 'then the next');
  assert.deepEqual(says()[1].runs, [{ text: 'segunda', lang: 'pt', speed: 1.5 }]);

  // A press silences it, as it silences audio: `flush`. "Repeat" has it said again.
  p.events.length = 0;
  await p.press(1, 'open');
  assert(p.has({ type: 'flush' }));
  await p.press(1, 'repeat');
  await until(() => says().length === 1, 'said again');
  assert.equal(says()[0].runs[0].text, 'segunda');
  // What the phone says late of the one that was silenced is not about this one.
  p.ws.send(JSON.stringify({ type: 'said', id: say.id }));
  await sleep(100);
  assert.equal(p.events.findLast((e) => e.type === 'state').state, 'speaking');
  p.ws.send(JSON.stringify({ type: 'said', id: says()[0].id }));
  await p.see({ type: 'state', state: 'ready' });
  assert(!p.has({ type: 'sound', name: 'error' }) && !p.has({ type: 'notice' }));

  // The agent hangs up once the phone has said the goodbye.
  p.events.length = 0;
  a.answer('Tchau! 📴');
  await until(() => says().length === 1, 'the goodbye');
  await sleep(1000);
  assert(!p.has({ type: 'bye' }), 'not before it was said');
  p.ws.send(JSON.stringify({ type: 'said', id: says()[0].id }));
  await p.see({ type: 'bye' });
});

test('the app speaks, and the phone has no voice for the language: the person is told why, once', async (t) => {
  const a = await setup(t, { browser: true }), p = await a.phone(undefined, { speaks: true });
  const why = 'This phone has no Portuguese voice.';
  for (const text of ['uma', 'duas']) {
    const before = p.events.filter((e) => e.type === 'say').length;
    a.answer(text);
    await until(() => p.events.filter((e) => e.type === 'say').length === before + 1, 'asked');
    p.ws.send(JSON.stringify({ type: 'said', id: p.events.findLast((e) => e.type === 'say').id, error: why }));
    await sleep(150);
  }
  assert.deepEqual(p.events.filter((e) => e.type === 'notice').map((e) => e.message), [why]);
  assert.equal(p.events.filter((e) => e.type === 'sound' && e.name === 'error').length, 1);
  await p.see({ type: 'state', state: 'ready' });
  assert.deepEqual(a.asked(), [], 'no page is asked in its place');
});

test('the app speaks, and never says it has: the call goes on, and says so', async (t) => {
  const a = await setup(t, { browser: true, page: { perChar: 0, slack: 150 } }), p = await a.phone(undefined, { speaks: true });
  a.answer('primeira');
  await p.see({ type: 'say' });
  await p.see({ type: 'notice', message: 'The phone did not say that it had spoken the answer.' });
  assert(p.has({ type: 'flush' }), 'it is told to stop');
  await p.see({ type: 'state', state: 'ready' });
});

test('the app speaks, and the phone drops while it does: the answer is said again when it is back', async (t) => {
  const a = await setup(t, { browser: true }), p = await a.phone(undefined, { speaks: true });
  a.answer('uma resposta');
  await p.see({ type: 'say' });
  p.ws.terminate();
  await sleep(100);
  const back = await a.phone(p.call, { speaks: true }, 'speaking');
  await back.see({ type: 'say' });
  assert.equal(back.events.find((e) => e.type === 'say').runs[0].text, 'uma resposta');
  back.ws.send(JSON.stringify({ type: 'said', id: back.events.find((e) => e.type === 'say').id }));
  await back.see({ type: 'state', state: 'ready' });

  // A server speaks: an app with a voice of its own gets audio, as any phone.
  const b = await setup(t), q = await b.phone(undefined, { speaks: true });
  b.answer('com servidor');
  await until(() => q.bytes === 4800, 'audio');
  assert(!q.has({ type: 'say' }));
});

test('what was pointed at goes with the next words, once', async (t) => {
  const a = await setup(t), p = await a.phone();
  p.ws.send(JSON.stringify({ type: 'ref', line: '<pane-ref pane="x">y</pane-ref>', label: 'y' }));
  await until(() => p.events.some((e) => e.type === 'refs' && e.labels[0] === 'y'), 'shown');
  await p.talk();
  await until(() => a.sent.length === 1, 'sent');
  assert.match(a.sent[0].text, /oi\n\n<pane-ref pane="x">y<\/pane-ref>$/);
  await until(() => p.events.some((e) => e.type === 'refs' && !e.labels.length), 'cleared');
  await p.talk();
  await until(() => a.sent.length === 2, 'sent again');
  assert.equal(a.sent[1].text, '📞 oi');
});

test('a call is its device\'s: another device with the same call starts one of its own', async (t) => {
  const a = await setup(t), p = await a.phone();
  a.answer('um');
  await until(() => p.bytes === 4800, 'heard');
  const server = http.createServer();
  new WebSocket.Server({ server }).on('connection', (ws) => a.calls.connection(ws, 'another phone'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  await once(ws, 'open');
  const q = await phoneOn(ws, p.call);
  await q.press(2, 'nothing'); // nothing to repeat: it never heard the first phone's answer
  assert.equal(p.ws.readyState, 1, 'and the first phone keeps its call');
  a.calls.revoked('phone');
  await until(() => p.ws.readyState === 3, 'a device that is no longer paired loses its call');
  assert.equal(q.ws.readyState, 1);
});

test('spoken text', () => {
  assert.equal(spoken('## Título\n\n- um\n- **dois**\n\n```js\nx()\n```\nVeja [isto](http://a.b) 🎉'),
    'Título.\n\num.\ndois.\n\ncode on screen.\n\nVeja isto');
  assert.equal(spoken('| a | b |\n|---|---|\n| 1 | 2 |\nfim'), 'table on screen.\nfim');
});

// ---- the real server ----

// What opening a socket answers: 'open', or the status it was refused with.
function opens(url, headers = {}, options = {}) {
  return new Promise((done) => {
    const ws = new WebSocket(url, { headers, ...options });
    ws.on('open', () => done(ws));
    ws.on('unexpected-response', (req, res) => { res.resume(); done(res.statusCode); });
    ws.on('error', () => {});
  });
}

test('/call: a paired device\'s key opens it, on AimerOS\'s own port; no key, a wrong one or another site\'s page does not', async (t) => {
  const s = await boot({ spaces: [{ name: '📦 Export', tabs: 2, argv: ['cat'] }] });
  t.after(s.stop);
  const [A, B] = s.spaces[0].tabs.map((x) => x.terminal);
  const url = s.url.replace('http', 'ws') + '/call';
  assert.equal(await opens(url), 401);
  assert.equal(await opens(url, { authorization: 'Bearer wrong' }), 401);
  assert.equal(await opens(url, { cookie: 'aimeros_key=wrong' }), 401);
  assert.equal(await opens(url, s.auth, { origin: 'https://example.com' }), 403);

  // The engines the server is set to: transcription and speech.
  const read = [];
  const engine = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.url === '/transcribe') return res.end('{"text":" me ouve? "}');
    if (req.url !== '/v1/audio/speech') return res.writeHead(404).end();
    read.push(JSON.parse(Buffer.concat(chunks)).input);
    res.writeHead(200, { 'content-type': 'audio/pcm', 'x-sample-rate': '24000' }).end(Buffer.alloc(4800));
  });
  engine.listen(0, '127.0.0.1');
  await once(engine, 'listening');
  t.after(() => engine.close());
  const voice = 'http://127.0.0.1:' + engine.address().port;
  const set = await fetch(s.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice: { stt: { url: voice }, tts: { url: voice } } }) });
  assert.equal(set.status, 200);

  // The conversation: a transcript the test writes, with a reply from before the call.
  let n = 0;
  const said = (text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\n';
  const log = path.join(s.folder, 'a.jsonl');
  fs.writeFileSync(log, said('From before the call.'));
  fs.writeFileSync(path.join(s.stateDir, 'test-transcripts.json'), JSON.stringify({ [A]: { path: log, kind: 'claude-code' } }));
  await sleep(20);

  // The app's web view holds the key as a cookie, and the app sends it as it is.
  const ws = await opens(url, { cookie: 'aimeros_key=' + s.key() });
  assert.ok(ws instanceof WebSocket, 'the key as a cookie opens it');
  const p = await phoneOn(ws, randomUUID(), { terminal: A });
  assert.ok(p.has({ type: 'talking', terminal: A }));

  // Spoken words are typed into the conversation, and its reply is read to the phone.
  await p.talk();
  await p.see({ type: 'transcript', text: 'me ouve?' });
  // What a terminal shows, without the line breaks of its width.
  const typedInto = async (terminal, want) => {
    let screen = '';
    for (const end = Date.now() + 5000; Date.now() < end && !want.test(screen); await sleep(50)) screen = (await s.hc.call('terminal.read', { terminal })).text.replace(/\s+/g, '');
    assert.match(screen, want);
  };
  await typedInto(A, /📞\(Voicecall.*meouve\?/);
  fs.appendFileSync(log, said('Ouço **bem**.'));
  await until(() => p.bytes === 4800, 'the reply, as audio');
  assert.deepEqual(read, ['Ouço bem.'], 'the reply from before the call is not read');
  assert.ok(p.has({ type: 'reply', text: 'Ouço **bem**.' }));

  // Its status is the conversation's.
  await s.api('/api/test/status', { terminal: A, status: 'working' });
  await p.see({ type: 'state', state: 'working' });
  await s.api('/api/test/status', { terminal: A, status: 'idle' });
  await p.see({ type: 'state', state: 'ready' });

  // The call goes on with another conversation.
  ws.send(JSON.stringify({ type: 'switch', terminal: B, title: 'Nebula' }));
  await p.see({ type: 'talking', terminal: B });
  await until(() => read.length === 2, 'says who');
  assert.equal(read[1], 'Talking to Nebula');
  await p.talk();
  await typedInto(B, /📞\(Voicecall.*meouve\?/);

  ws.send(JSON.stringify({ type: 'hangup' }));
  await until(() => ws.readyState === 3, 'hung up');
});

test('/call with the browser\'s voice: the page of the call\'s own device is asked over /live, and answers there', async (t) => {
  const s = await boot({ spaces: [{ name: '📦 Export', tabs: 1, argv: ['cat'] }] });
  t.after(s.stop);
  const A = s.spaces[0].tabs[0].terminal;
  const ws = (path) => s.url.replace('http', 'ws') + path;
  const set = await fetch(s.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice: { tts: { engine: 'browser', speed: { pt: 1.5 } } } }) });
  assert.equal(set.status, 200);
  let n = 0;
  const said = (text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\n';
  const log = path.join(s.folder, 'a.jsonl');
  fs.writeFileSync(log, said('From before the call.'));
  fs.writeFileSync(path.join(s.stateDir, 'test-transcripts.json'), JSON.stringify({ [A]: { path: log, kind: 'claude-code' } }));
  await sleep(20);

  // The phone: one paired device, with its app's call socket and its page's live socket. Beside it, the page of
  // another device (this machine's own key).
  const { code } = await s.api('/api/auth/pair', { local: true });
  const { key } = await s.api('/api/auth/claim', { code, as: 'key', name: 'Phone' });
  const listen = async (headers) => {
    const sock = await opens(ws('/live'), headers);
    assert.ok(sock instanceof WebSocket);
    const got = [];
    sock.on('message', (data) => { const m = JSON.parse(data); if (m.type.startsWith('call.')) got.push(m); });
    t.after(() => sock.terminate());
    return { sock, got, send: (m) => sock.send(JSON.stringify(m)) };
  };
  const page = await listen({ cookie: 'aimeros_key=' + key }), other = await listen(s.auth);
  const phone = await opens(ws('/call'), { cookie: 'aimeros_key=' + key });
  const p = await phoneOn(phone, randomUUID(), { terminal: A });

  fs.appendFileSync(log, said('Ouço **bem**.\n\nAnd this part of it is what I would say in the other language.'));
  await until(() => page.got.length === 1, 'the page is asked');
  const [say] = page.got;
  assert.equal(say.type, 'call.say');
  assert.deepEqual(say.runs, [
    { text: 'Ouço bem.', lang: 'pt', speed: 1.5 },
    { text: 'And this part of it is what I would say in the other language.', lang: 'en', speed: 1 },
  ]);
  await p.see({ type: 'state', state: 'speaking' });
  assert.equal(p.bytes, 0, 'no audio goes to the phone');
  // Another device cannot answer for it.
  other.send({ type: 'call.voice', state: 'ended', id: say.id });
  page.send({ type: 'call.voice', state: 'taken', id: say.id });
  await sleep(200);
  assert.equal(p.events.findLast((e) => e.type === 'state').state, 'speaking');
  page.send({ type: 'call.voice', state: 'ended', id: say.id });
  await p.see({ type: 'state', state: 'ready' });
  assert.deepEqual(other.got, [], 'and is told nothing of it');

  phone.send(JSON.stringify({ type: 'hangup' }));
  await until(() => phone.readyState === 3, 'hung up');
});

test('/call with the browser\'s voice and an app that speaks: the text goes to the phone itself, and to no page', async (t) => {
  const s = await boot({ spaces: [{ name: '📦 Export', tabs: 1, argv: ['cat'] }] });
  t.after(s.stop);
  const A = s.spaces[0].tabs[0].terminal;
  const ws = (path) => s.url.replace('http', 'ws') + path;
  const set = await fetch(s.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice: { tts: { engine: 'browser', speed: { pt: 1.5 } } } }) });
  assert.equal(set.status, 200);
  let n = 0;
  const said = (text) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', uuid: 'a' + ++n, message: { content: [{ type: 'text', text }] } }) + '\n';
  const log = path.join(s.folder, 'a.jsonl');
  fs.writeFileSync(log, said('From before the call.'));
  fs.writeFileSync(path.join(s.stateDir, 'test-transcripts.json'), JSON.stringify({ [A]: { path: log, kind: 'claude-code' } }));
  await sleep(20);

  const { code } = await s.api('/api/auth/pair', { local: true });
  const { key } = await s.api('/api/auth/claim', { code, as: 'key', name: 'Phone' });
  const page = await opens(ws('/live'), { cookie: 'aimeros_key=' + key });
  const toPage = [];
  page.on('message', (data) => { const m = JSON.parse(data); if (m.type.startsWith('call.')) toPage.push(m); });
  t.after(() => page.terminate());
  const phone = await opens(ws('/call'), { cookie: 'aimeros_key=' + key });
  const p = await phoneOn(phone, randomUUID(), { terminal: A, speaks: true });

  fs.appendFileSync(log, said('Ouço **bem**. E falo também.\n\nAnd this part of it is what I would say in the other language.'));
  await p.see({ type: 'say' });
  const say = p.events.find((e) => e.type === 'say');
  assert.deepEqual(say.runs, [
    { text: 'Ouço bem. E falo também.', lang: 'pt', speed: 1.5 },
    { text: 'And this part of it is what I would say in the other language.', lang: 'en', speed: 1 },
  ]);
  await p.see({ type: 'state', state: 'speaking' });
  assert.equal(p.bytes, 0, 'no audio goes to the phone');
  phone.send(JSON.stringify({ type: 'said', id: say.id }));
  await p.see({ type: 'state', state: 'ready' });
  assert.deepEqual(toPage, [], 'the page is asked nothing');

  phone.send(JSON.stringify({ type: 'hangup' }));
  await until(() => phone.readyState === 3, 'hung up');
});

test('/call: a device that is revoked loses its call, and cannot call again', async (t) => {
  const s = await boot();
  t.after(s.stop);
  const url = s.url.replace('http', 'ws') + '/call';
  const { code } = await s.api('/api/auth/pair', {});
  const { key, device } = await s.api('/api/auth/claim', { code, as: 'key', name: 'iPhone · App' });
  const ws = await opens(url, { authorization: 'Bearer ' + key });
  const p = await phoneOn(ws, randomUUID(), { terminal: s.spaces[0].tabs[0].terminal });
  assert.ok(p.has({ type: 'sound', name: 'ready' }));
  const closed = once(ws, 'close');
  await s.api('/api/auth/revoke', { id: device.id });
  assert.equal((await closed)[0], 4401);
  assert.equal(await opens(url, { authorization: 'Bearer ' + key }), 401);
  assert.match(s.log(), /call \w{4} ended/);
});
