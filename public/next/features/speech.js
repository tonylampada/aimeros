// Adapted from Bridge ui/js/speech.js. On iOS the element owns the media
// session across screen lock. A bare AudioContext can be suspended instead.
let ctx, sink, el, transport, stop;
let lastTime, lastWall, dead = false, paused = false;

// After dictation iOS can report "running" on a permanently frozen clock.
// Sample between messages, since the interruption often falls in that gap.
function beat() {
  if (!ctx) return;
  const now = performance.now();
  dead = ctx.state === 'running' && now - lastWall >= 200 && ctx.currentTime <= lastTime;
  lastTime = ctx.currentTime;
  lastWall = now;
}

function audio() {
  if (ctx && (dead || ctx.state === 'closed')) {
    if (el?.srcObject) stop();
    ctx.close().catch(() => {});
    ctx = sink = undefined;
  }
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    lastTime = ctx.currentTime;
    lastWall = performance.now();
    dead = false;
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    silent.connect(ctx.destination);
    silent.start();
  }
  return ctx;
}

// The one AudioContext of the page, shared with notification sounds (sounds.js): iOS starts only one from a tap.
export function audioContext() {
  return window.AudioContext || window.webkitAudioContext ? audio() : null;
}

export function primeAudio() {
  if (paused || !(window.AudioContext || window.webkitAudioContext)) return;
  const c = audio();
  if (c.state !== 'running') c.resume().catch(() => {});
}

export function prime(auto, cancel) {
  stop = cancel;
  setInterval(beat, 500);
  for (const event of ['click', 'pointerdown', 'touchstart', 'touchend', 'keydown']) {
    window.addEventListener(event, () => {
      if (auto() || ctx) primeAudio();
    }, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ctx) { beat(); primeAudio(); }
  });
}

function state(value) {
  if (navigator.mediaSession) navigator.mediaSession.playbackState = value;
}

function pause() {
  // Stop pulling first or WebKit repeats the last fragment on a frozen clock.
  paused = true;
  el?.pause();
  ctx.suspend();
  state('paused');
}

function resume() {
  paused = false;
  ctx.resume();
  if (sink) el.play().catch(() => {});
  state('playing');
}

function openSink() {
  // WebKit needs a visible player to keep lock-screen controls.
  if (!transport) {
    transport = document.createElement('div');
    transport.style.cssText = 'position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);z-index:5;display:flex;background:var(--panel,#222);border-radius:1rem';
    for (const [name, symbol, action] of [['Play', '▶', resume], ['Pause', 'Ⅱ', pause], ['Stop', '■', stop]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = name;
      button.textContent = symbol;
      button.onclick = action;
      button.style.cssText = 'width:2.5rem;height:2.5rem;color:white';
      transport.append(button);
      try { navigator.mediaSession?.setActionHandler(name.toLowerCase(), action); } catch {}
    }
    document.body.append(transport);
    el = document.createElement('audio');
    el.playsInline = true;
    document.body.append(el);
  }
  transport.style.display = 'flex';
  if (navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'AimerOS' });
  state('playing');
  if (sink === undefined) sink = ctx.createMediaStreamDestination?.() ?? null;
  if (!sink) return;
  // Reassign EVERY message. WebKit can resolve play() on a retained stream
  // while remaining silent. An autoplay refusal falls back to direct output.
  el.srcObject = sink.stream;
  el.play().catch(e => { if (e.name !== 'AbortError') sink = null; });
}

function closeSink() {
  transport.style.display = 'none';
  state('none');
  el.pause();
  el.srcObject = null;
  if (paused) { paused = false; ctx.resume().catch(() => {}); }
}

export async function streamSpeech(url, { text, voice, controller }) {
  const c = audio();
  openSink(); // play() must be inside the tap, before any await
  const { signal } = controller;
  const sources = new Set();
  let drained;
  function silence() {
    for (const src of sources) { src.onended = null; src.stop(); }
    sources.clear();
    closeSink();
    drained?.();
  }
  signal.addEventListener('abort', silence, { once: true });
  try {
    if (c.state !== 'running') await c.resume().catch(() => {});
    const response = await fetch(url, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, stream: true }),
    });
    if (!response.ok) throw new Error('Speech unavailable (' + response.status + ')');
    const rate = Number(response.headers.get('x-sample-rate')) || 24000;
    const reader = response.body.getReader();
    let carry, nextAt = 0;
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      // Network chunks may split a little-endian 16-bit sample.
      let bytes = value;
      if (carry !== undefined) {
        bytes = new Uint8Array(value.length + 1);
        bytes[0] = carry;
        bytes.set(value, 1);
      }
      carry = bytes.length % 2 ? bytes.at(-1) : undefined;
      const count = Math.floor(bytes.length / 2);
      if (!count) continue;
      const samples = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      const buffer = c.createBuffer(1, count, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < count; i++) channel[i] = samples.getInt16(i * 2, true) / 32768;
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.connect(sink || c.destination);
      sources.add(src);
      src.onended = () => {
        sources.delete(src);
        if (!sources.size) drained?.();
      };
      const at = Math.max(c.currentTime, nextAt);
      src.start(at);
      nextAt = at + buffer.duration;
    }
    // Synthesis can finish well ahead of playback. Keep the queue blocked
    // until EOF AND the last scheduled sample, including across pause/resume.
    if (sources.size) await new Promise(resolve => { drained = resolve; });
  } finally {
    signal.removeEventListener('abort', silence);
    if (!signal.aborted) silence();
  }
}
