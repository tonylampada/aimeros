// The tilt of a phone as steering (the Fly plugin). Pure: fed the angles of a `deviceorientation` event and
// the screen's rotation, it answers a turn and a climb, each -1..1. Nothing here touches the page, so it is
// tested with plain Node (test/plugin-fly.test.js).
//
// The angles are turned into where gravity points in the screen's own axes (x to its right, y to its top,
// z out of it toward the eye), because beta and gamma alone swap meaning when the screen rotates and wobble
// when the phone stands upright. Steering is how far gravity has moved from a neutral reading, the way the
// phone was held when the flight began, measured in that hold's own frame:
//   roll     gravity moving toward the screen's right: the right edge going down, as a wing does in a bank;
//   forward  gravity moving toward the screen's top: the top leaning away from the eye.
// Banking and pitching the phone the way a plane does give one without the other. A turn of the wrist about
// the phone's long axis, held steeply, moves a little of both: the dead zones take that.

const RAD = Math.PI / 180;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Gravity in the screen's axes, a unit vector, from an event's beta and gamma and the screen's angle, in degrees. */
export function gravity(beta, gamma, angle = 0) {
  const b = beta * RAD,
    g = gamma * RAD,
    a = angle * RAD;
  // in the device's axes (W3C's Z-X'-Y'' angles): down is where the device's back faces when it lies flat
  const x = Math.cos(b) * Math.sin(g),
    y = -Math.sin(b),
    z = -Math.cos(b) * Math.cos(g);
  // the screen's axes are the device's, turned by how far the page is rotated on it
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a), z };
}

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (v) => {
  const n = Math.hypot(v.x, v.y, v.z);
  return n > 1e-6 ? { x: v.x / n, y: v.y / n, z: v.z / n } : null;
};

/**
 * How far the hold `g` leans from the neutral hold `g0` (both gravity, in the screen's axes), in radians:
 * `roll` to the right, `forward` away from the eye.
 */
export function lean(g0, g) {
  // The neutral hold's frame: down is g0, right is the screen's right laid level, forward is what is left.
  // A phone held on its side has no level "right" to speak of: the screen's top stands in for it.
  const level = (axis) => unit({ x: axis.x - dot(axis, g0) * g0.x, y: axis.y - dot(axis, g0) * g0.y, z: axis.z - dot(axis, g0) * g0.z });
  let right = Math.abs(g0.x) < 0.9 ? level({ x: 1, y: 0, z: 0 }) : null,
    forward;
  if (right) forward = cross(right, g0);
  else {
    forward = level({ x: 0, y: 1, z: 0 });
    right = cross(g0, forward);
  }
  const down = dot(g, g0);
  return { roll: Math.atan2(dot(g, right), down), forward: Math.atan2(dot(g, forward), down) };
}

/** A dead zone, then a straight line to full at `full`: radians in, -1..1 out. */
export function curve(delta, dead, full) {
  const m = Math.abs(delta);
  if (m <= dead) return 0;
  return Math.sign(delta) * clamp((m - dead) / (full - dead), 0, 1);
}

export const TILT = {
  dead: 4 * RAD, // a hand is never still: this much roll is nothing
  deadClimb: 5 * RAD, // and this much lean forward or back, which a turn of the wrist also gives a little of
  full: 26 * RAD, // this much roll is the whole stick
  fullClimb: 15 * RAD, // and this much lean: a wrist pitches far less comfortably than it rolls
  smooth: 0.12, // seconds, the time constant the output follows the hand with
};

/**
 * One phone's tilt. `feed` takes each event; `step(dt)` moves the smoothed output toward it and returns
 * `{ turn, climb }`; `recenter()` makes the hold of this moment the neutral one. With `invert`, leaning the
 * top away dives instead of climbing.
 */
export function createTilt({ dead = TILT.dead, deadClimb = TILT.deadClimb, full = TILT.full, fullClimb = TILT.fullClimb, smooth = TILT.smooth, invert = false } = {}) {
  let neutral = null,
    last = null,
    angleAt = null,
    want = { turn: 0, climb: 0 };
  const out = { turn: 0, climb: 0 };
  return {
    feed(beta, gamma, angle = 0) {
      if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return false;
      last = gravity(beta, gamma, angle);
      // the first reading is the neutral one, and so is the first after the screen rotated
      if (!neutral || angleAt !== angle) neutral = last;
      angleAt = angle;
      const l = lean(neutral, last);
      want = {
        turn: curve(l.roll, dead, full),
        // a bank of the wrist leans the phone a little forward too (about a third of the roll): the climb's dead zone
        // widens with the roll, so a turn stays a turn while a lean on its own answers early
        climb: curve(invert ? -l.forward : l.forward, deadClimb + 0.4 * Math.abs(l.roll), fullClimb + 0.4 * Math.abs(l.roll)),
      };
      return true;
    },
    step(dt) {
      const k = smooth > 0 ? 1 - Math.exp(-Math.max(0, dt) / smooth) : 1;
      out.turn += (want.turn - out.turn) * k;
      out.climb += (want.climb - out.climb) * k;
      return out;
    },
    recenter() {
      neutral = last;
      want = { turn: 0, climb: 0 };
    },
    /** Lets go: the output eases back to nothing and the next reading is a new neutral. */
    release() {
      neutral = null;
      last = null;
      want = { turn: 0, climb: 0 };
    },
    setInvert(v) {
      invert = !!v;
    },
    get neutral() {
      return neutral;
    },
    get last() {
      return last;
    },
    get want() {
      return want;
    },
    get out() {
      return out;
    },
  };
}
