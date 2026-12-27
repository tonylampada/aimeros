// Finds speech in a microphone that is always open, for hands-free calls.
// The noise of the place (a car, a kitchen) sets the bar: it is the quietest moment of the last seconds,
// because speech has gaps and an engine does not.
const frameBytes = 640; // 20 ms at 16 kHz
const before = 20;      // frames kept from before the first word
const onset = 5;        // frames of voice, in the last 10, that start a take
const enough = 15;      // frames of voice that make a take worth sending
const longest = 50 * 60;
const memory = 200;     // frames of noise remembered

class Detector {
  #tail = Buffer.alloc(0);
  #noise = [];
  #recent = [];
  #frames = [];
  #voiced = 0;
  #quiet = 0;
  active = false;

  constructor({ pause = 1500 } = {}) {
    this.pause = pause / 20;
  }

  get threshold() {
    return Math.max(350, this.#noise.length ? Math.min(...this.#noise) * 2.8 : 0);
  }

  // Gives back a finished take, or nothing.
  push(data) {
    let take;
    const bytes = Buffer.concat([this.#tail, data]);
    let at = 0;
    for (; at + frameBytes <= bytes.length; at += frameBytes) take = this.#frame(bytes.subarray(at, at + frameBytes)) || take;
    this.#tail = bytes.subarray(at);
    return take;
  }

  #frame(frame) {
    let energy = 0;
    for (let i = 0; i < frameBytes; i += 2) energy += frame.readInt16LE(i) ** 2;
    const level = Math.sqrt(energy / (frameBytes / 2));
    const loud = level >= this.threshold;
    this.#recent.push({ level, loud });
    if (this.#recent.length > 10) this.#recent.shift();
    this.#noise.push(this.#recent.reduce((sum, r) => sum + r.level, 0) / this.#recent.length);
    if (this.#noise.length > memory) this.#noise.shift();
    this.#frames.push(frame);
    const voice = this.#recent.filter((r) => r.loud).length;

    if (!this.active) {
      if (voice < onset) {
        if (this.#frames.length > before) this.#frames.shift();
        return;
      }
      this.active = true;
      this.#voiced = voice;
      this.#quiet = 0;
      return;
    }
    if (loud) this.#voiced++;
    this.#quiet = voice >= 3 ? 0 : this.#quiet + 1;
    if (this.#quiet >= this.pause || this.#frames.length >= longest) return this.finish();
  }

  // Ends the take now.
  finish() {
    const take = this.active && this.#voiced >= enough ? Buffer.concat(this.#frames) : undefined;
    this.clear();
    return take;
  }

  clear() {
    this.active = false;
    this.#frames = [];
    this.#recent = [];
    this.#voiced = this.#quiet = 0;
  }
}

module.exports = { Detector };
