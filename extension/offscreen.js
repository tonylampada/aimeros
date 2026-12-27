// Plays speech for the service worker, which has no audio of its own (MV3). The aimeros voice streams 16-bit
// little-endian mono PCM from POST /api/tts/speech, with its rate in x-sample-rate (as public/next/features/speech.js).
let job = null; // { abort, ctx }

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'stop') stop();
  if (msg.type === 'speak') {
    stop();
    const run = play(msg.base, msg.text, msg.auth || {}), mine = job; // play() sets job before its first await
    run.then(() => done(mine), (e) => done(mine, e.name === 'AbortError' ? null : e.message));
  }
});

function stop() {
  if (!job) return;
  job.abort.abort();
  for (const s of job.sources) { try { s.stop(); } catch {} }
  job.ctx.close().catch(() => {});
  job = null;
}
// Only the job that is still current reports: one stopped for a newer one says nothing.
function done(mine, error) {
  if (job !== mine) return;
  stop();
  chrome.runtime.sendMessage({ type: 'speechDone', error: error || null }).catch(() => {});
}

async function play(base, text, auth) {
  const ctx = new AudioContext();
  const abort = new AbortController();
  const me = (job = { ctx, abort, sources: new Set() });
  const { signal } = abort;
  let nextAt = 0;
  // Each piece is fetched while the one before still plays; they queue back to back on one clock.
  for (const piece of AimerosShared.speechChunks(text)) {
    const r = await fetch(base + '/api/tts/speech', {
      method: 'POST', signal, headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ text: piece, stream: true }),
    });
    if (!r.ok) {
      let why = '';
      try { why = (await r.json()).error || ''; } catch {}
      throw new Error(why || `Speech unavailable (${r.status})`);
    }
    const rate = Number(r.headers.get('x-sample-rate')) || 24000;
    const reader = r.body.getReader();
    let carry;
    for (;;) {
      const { done: end, value } = await reader.read();
      signal.throwIfAborted();
      if (end) break;
      let bytes = value;
      if (carry !== undefined) { bytes = new Uint8Array(value.length + 1); bytes[0] = carry; bytes.set(value, 1); }
      carry = bytes.length % 2 ? bytes[bytes.length - 1] : undefined;
      const count = Math.floor(bytes.length / 2);
      if (!count) continue;
      const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2);
      const buffer = ctx.createBuffer(1, count, rate);
      const ch = buffer.getChannelData(0);
      for (let i = 0; i < count; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      me.sources.add(src);
      src.onended = () => me.sources.delete(src);
      const at = Math.max(ctx.currentTime, nextAt);
      src.start(at);
      nextAt = at + buffer.duration;
    }
  }
  // The last sample has to play out before this counts as done.
  while (job === me && ctx.currentTime < nextAt) await new Promise((r) => setTimeout(r, 100));
  signal.throwIfAborted();
}
