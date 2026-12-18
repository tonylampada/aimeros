// Time-stretch for streamed mono speech that keeps the pitch (WSOLA): faster playback without the chipmunk a
// playbackRate gives. Plain arithmetic on Float32Arrays, no Web Audio, so speech.js can run it on the page and a
// test can run it in node.
//
// The output is 30 ms frames of the input, overlapped by half under a Hann window. Frame k is taken near
// k × hop × rate in the input, moved by up to ±12 ms to where it best continues the frame before it (the highest
// normalised cross-correlation with the samples that followed that frame), so the periods of the voice line up
// and the overlap does not cancel or double them.
//
// stretcher(rate, sampleRate) → { push(samples) → Float32Array, flush() → Float32Array }. push returns what can be
// played so far (maybe nothing yet: it holds back ~60 ms); flush, the rest. The result does not depend on how the
// input was cut into chunks.
export function stretcher(rate, sampleRate) {
  const H = Math.round(sampleRate * 0.015), N = 2 * H, S = Math.round(sampleRate * 0.012);
  const hop = H * rate;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  let buf = new Float32Array(0), base = 0; // input not yet done with; buf[0] is sample `base` of the stream
  let total = 0;                           // samples pushed
  let k = 0, prev = 0;                     // the next frame; where the last one was taken
  let tail = new Float32Array(H);          // the last frame's second half, waiting for its overlap
  let made = 0;                            // samples returned

  // Where frame k starts: the candidate in [p - S, p + S] most like `want`, the natural continuation.
  function best(p) {
    const want = prev + H - base;
    const lo = Math.max(0, p - S) - base, hi = p + S - base;
    let energy = 0;
    for (let i = 0; i < H; i++) energy += buf[lo + i] * buf[lo + i];
    let at = p - base, top = -Infinity;
    for (let c = lo; c <= hi; c++) {
      if (energy > 1e-9) {
        let dot = 0;
        for (let i = 0; i < H; i++) dot += buf[want + i] * buf[c + i];
        const score = dot / Math.sqrt(energy);
        // A tie goes to the place the rate asks for.
        if (score > top + 1e-9 || (c === p - base && score >= top - 1e-9)) { top = score; at = c; }
      }
      energy += buf[c + H] * buf[c + H] - buf[c] * buf[c];
    }
    return at + base;
  }

  // Every frame whose input is all there (when `end`, every frame that starts inside the input).
  function frames(end) {
    const out = new Float32Array(Math.max(0, Math.ceil((total - Math.round(k * hop)) / hop) + 1) * H);
    let n = 0;
    for (;;) {
      const p = Math.round(k * hop);
      if (end ? p >= total : Math.max(p + S, prev + H) + N + H > base + buf.length) break;
      const at = k ? best(p) : 0, s = at - base;
      for (let i = 0; i < H; i++) {
        // The first frame has nothing to fade in over.
        out[n + i] = k ? tail[i] + win[i] * buf[s + i] : buf[s + i];
        tail[i] = win[i + H] * buf[s + i + H];
      }
      n += H;
      prev = at;
      k++;
    }
    // Done with everything before both the next search and the next continuation.
    const keep = Math.max(base, Math.min(prev + H, Math.round(k * hop) - S));
    buf = buf.subarray(keep - base);
    base = keep;
    return out.subarray(0, n);
  }

  function append(samples) {
    const next = new Float32Array(buf.length + samples.length);
    next.set(buf);
    next.set(samples, buf.length);
    buf = next;
  }

  return {
    push(samples) {
      append(samples);
      total += samples.length;
      const out = frames(false);
      made += out.length;
      return out;
    },
    flush() {
      if (!total) return new Float32Array(0);
      append(new Float32Array(2 * N + 2 * S)); // silence for the last frames to read past the end
      const body = frames(true);
      const out = new Float32Array(body.length + H);
      out.set(body);
      out.set(tail, body.length);
      // Up to where the input's last sample landed.
      const end = (k - 1) * H + (total - prev) - made;
      made += out.length;
      return out.subarray(0, Math.max(0, Math.min(out.length, end)));
    },
  };
}
