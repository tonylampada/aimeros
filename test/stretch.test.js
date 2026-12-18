// The time-stretch of read-aloud (public/next/features/stretch.js, an ES module the server serves as-is): faster,
// the same pitch, whatever chunks the audio came in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SR = 24000;
const load = () => import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../public/next/features/stretch.js'), 'utf8')));
const tone = (hz, seconds) => Float32Array.from({ length: SR * seconds }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / SR));
const join = (parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
// Sign changes per sample: the pitch of a sine.
const crossings = (a) => { let n = 0; for (let i = 1; i < a.length; i++) if ((a[i - 1] < 0) !== (a[i] < 0)) n++; return n / a.length; };
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
function run(stretcher, input, rate, size = () => input.length) {
  const st = stretcher(rate, SR), parts = [];
  for (let i = 0; i < input.length;) { const n = size(); parts.push(st.push(input.subarray(i, i + n))); i += n; }
  parts.push(st.flush());
  return join(parts);
}

test('a tone comes out shorter by the rate at the same pitch and loudness, with no clicks', async () => {
  const { stretcher } = await load();
  for (const hz of [110, 220, 437]) {
    const input = tone(hz, 2);
    for (const rate of [1.2, 1.5, 2]) {
      const out = run(stretcher, input, rate);
      const where = `${hz} Hz at ${rate}x`;
      assert.ok(Math.abs(out.length - input.length / rate) < SR * 0.03, `${where}: ${out.length} samples`);
      assert.ok(Math.abs(crossings(out) / crossings(input) - 1) < 0.01, `${where}: pitch ${crossings(out) / crossings(input)}`);
      assert.ok(Math.abs(rms(out) / rms(input) - 1) < 0.03, `${where}: loudness ${rms(out) / rms(input)}`);
      // A badly joined frame is a jump; a sine never moves faster than its steepest slope.
      let jump = 0;
      for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
      assert.ok(jump < 1.5 * 0.5 * 2 * Math.PI * hz / SR, `${where}: jump ${jump}`);
    }
  }
});

test('the chunks the audio arrives in do not change the result, and playable audio comes out before the end', async () => {
  const { stretcher } = await load();
  const input = tone(180, 2);
  const whole = run(stretcher, input, 1.5);
  let seed = 7;
  const size = () => 1 + (seed = (seed * 1103515245 + 12345) % 2147483648) % 5000;
  assert.deepEqual(run(stretcher, input, 1.5, size), whole);
  const st = stretcher(1.5, SR);
  assert.equal(st.push(input.subarray(0, 100)).length, 0); // too little to tell yet
  const early = st.push(input.subarray(100, SR / 2));
  assert.ok(early.length > SR / 2 / 1.5 - SR * 0.1, 'half a second in gives about a third of a second out');
});

test('rate 1 gives the input back; nothing in, nothing out', async () => {
  const { stretcher } = await load();
  const input = tone(220, 1);
  const out = run(stretcher, input, 1);
  assert.equal(out.length, input.length);
  for (let i = 0; i < out.length; i++) assert.ok(Math.abs(out[i] - input[i]) < 1e-5, 'sample ' + i);
  assert.equal(stretcher(2, SR).flush().length, 0);
  const quiet = run(stretcher, new Float32Array(SR), 2); // silence stays silence, half as long
  assert.ok(Math.abs(quiet.length - SR / 2) < SR * 0.03, quiet.length + ' samples');
  assert.ok(quiet.every((v) => v === 0));
});
