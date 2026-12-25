// Ported to plain JavaScript from Infinitary's ambient music (MIT, Copyright (c) 2026 Infinitary Labs, Inc.):
// https://github.com/infinitary-labs/infinitary-apps src/renderer/src/ambient/composer.ts @ a42462f2b825eeea3d06fa476a94444758d12c65
// Types removed, imports repointed; the music is unchanged. See ../../THIRD_PARTY.md (licence in ../../LICENSES/).


export function crewLevel(working) {
    return working >= 3 ? 2 : working >= 1 ? 1 : 0;
}

/** The layers whose loudness follows the crew level. */
export const LAYERS = [
    "pad",
    "keys",
    "bass",
    "kick",
    "rim",
    "tick",
    "lead",
    "star",
    "arp",
];

export const pitchClass = (midi) => ((midi % 12) + 12) % 12;
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** The first MIDI note at or above `from` with pitch class `pc`. */
export function upTo(from, pc) {
    // A missing note or pitch class would never match and hang the window's thread.
    if (!Number.isFinite(from) || !Number.isInteger(pc) || pc < 0 || pc > 11)
        throw new RangeError(`upTo needs a note and a pitch class 0-11, not ${from} and ${pc}`);
    let m = Math.round(from);
    while (pitchClass(m) !== pc)
        m += 1;
    return m;
}

/** A small seeded generator (mulberry32): the same seed gives the same music. */
function seeded(seed) {
    let a = seed | 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const CHIME_EVERY_BARS = 2;

/** One bar being composed: what a style's compose function reads and writes. */
export class BarContext {
    c;
    s;
    index;
    level;
    was;
    layers;
    chord;
    tones;
    rootPc;
    alter;
    newChord;
    resolved;
    barInChord;
    chordBars;
    notes = [];
    steps;
    grid;
    pentPcs;
    voicing;
    memo;

    constructor(c, s, index, level, 
    /** The crew level the bar before played. */
    was, layers, chord, 
    /** The chord's pitch classes. */
    tones, rootPc, 
    /** Scale degrees this chord moves off the scale, by semitones. */
    alter, newChord, 
    /** Whether a merge's cadence lands home this bar. */
    resolved, barInChord, chordBars) {
        this.c = c;
        this.s = s;
        this.index = index;
        this.level = level;
        this.was = was;
        this.layers = layers;
        this.chord = chord;
        this.tones = tones;
        this.rootPc = rootPc;
        this.alter = alter;
        this.newChord = newChord;
        this.resolved = resolved;
        this.barInChord = barInChord;
        this.chordBars = chordBars;
        this.grid = s.grid;
        this.steps = s.beats * s.grid;
        this.voicing = c.voicing;
        this.memo = c.memo;
        this.pentPcs = s.pent.map((d) => pitchClass(s.tonic + s.scale[d]));
    }

    rand() {
        return this.c.random();
    }
    chance(p) {
        return this.c.random() < p;
    }
    pick(a) {
        return a[Math.floor(this.c.random() * a.length)];
    }
    /** A few milliseconds early or late, in beats. */
    hum() {
        return (this.c.random() - 0.5) * 0.012;
    }
    /** A grid step's place in beats, its off-beats swung late in simple time. */
    step(n) {
        const s = this.s;
        return n / s.grid + (s.grid === 2 && n % 2 ? s.swing || 0 : 0);
    }
    /** Whether a layer sounds this bar: on now, or leaving and playing its last bar. */
    on(layer) {
        return this.layers[layer] > 0 || this.s.levels[this.was].layers[layer] > 0;
    }
    add(voice, midi, beat, length, velocity, pan = 0) {
        this.notes.push({ voice, midi, beat: Math.max(0, beat), length, velocity, pan });
    }
    bass(lo = 38) {
        return upTo(lo, this.rootPc);
    }
    near(target, pcs, lo = 24, hi = 108) {
        let best = null;
        let distance = 1e9;
        for (let m = lo; m <= hi; m += 1) {
            if (!pcs.includes(pitchClass(m)))
                continue;
            const d = Math.abs(m - target);
            if (d < distance) {
                distance = d;
                best = m;
            }
        }
        return best === null ? Math.round(target) : best;
    }
    climb(from, n) {
        const out = [];
        for (let m = from; m < 110 && out.length < n; m += 1)
            if (this.tones.slice(0, 3).includes(pitchClass(m)))
                out.push(m);
        return out;
    }
    /** A scale degree counted from the tonic nearest `center`, with this chord's altered tones. */
    degMidi(center, abs) {
        const base = upTo(center - 6, this.s.tonic);
        const d = ((abs % 7) + 7) % 7;
        return base + this.c.deg(abs) + (this.alter[d] || 0);
    }

    /**
     * A tune: one-bar motifs remembered by letter and replayed over the chord
     * of the bar, so the melody repeats like a song and still never loops.
     */
    tune(key, o) {
        const tunes = this.c.tunes;
        const blank = () => ({ pos: 0, motifs: {} });
        const memoOf = (name) => {
            tunes[name] ??= blank();
            return tunes[name];
        };
        const st = memoOf(key);
        const mem = o.share ? memoOf(o.share) : st;
        const letter = o.form[st.pos % o.form.length];
        const cycle = Math.floor(st.pos / o.form.length);
        st.pos += 1;
        if (letter === "-")
            return;
        let m = mem.motifs[letter];
        const age = o.renew || 3;
        if (!m || (!o.share && m.cycle + (letter === "A" ? age * 2 : age) <= cycle)) {
            const rhythm = this.pick(o.rhythms);
            let d = this.pick(o.starts || [0, 2, 4]);
            const degs = rhythm.map((_, i) => {
                if (i > 0)
                    d += this.pick(o.moves || [-2, -1, -1, 1, 1, 2, 0]);
                d = clamp(d, o.lo === undefined ? -3 : o.lo, o.hi === undefined ? 8 : o.hi);
                return d;
            });
            m = { rhythm, degs, cycle };
            mem.motifs[letter] = m;
        }
        const motif = m;
        const chordBase = this.chord.d > 3 ? this.chord.d - 7 : this.chord.d;
        const chordSet = this.chord.t.slice(0, 3).map((x) => ((x % 7) + 7) % 7);
        const isTone = (r) => chordSet.includes(((r % 7) + 7) % 7);
        const pent = o.pent ? this.s.pent : null;
        const n = motif.rhythm.length;
        const vary = o.vary === undefined ? 0.15 : o.vary;
        // A five-note tune steps along the five notes, not the seven: its motif
        // counts places in that scale from the one nearest the chord's root.
        const P = pent ? pent.length : 0;
        const pentDeg = (i) => pent?.[((i % P) + P) % P] + 7 * Math.floor(i / P);
        let baseIdx = 0;
        if (pent) {
            let bd = 99;
            for (let i = -P; i <= P; i += 1) {
                const d = Math.abs(pentDeg(i) - chordBase);
                if (d < bd) {
                    bd = d;
                    baseIdx = i;
                }
            }
        }
        const up = (a, by) => {
            if (!pent)
                return a + by;
            let i = -2 * P;
            while (pentDeg(i) < a)
                i += 1;
            return pentDeg(i + by);
        };
        const abs = motif.rhythm.map(([step], i) => {
            let rel = motif.degs[i];
            if (i > 0 && i < n - 1 && this.chance(vary))
                rel += this.chance(0.5) ? 1 : -1;
            const snap = step % this.grid === 0 || i === n - 1 || o.chordOnly;
            if (!pent) {
                if (snap && !isTone(rel))
                    rel += isTone(rel - 1) ? -1 : 1;
                return chordBase + rel;
            }
            let idx = baseIdx + rel;
            if (snap)
                for (const by of [0, -1, 1, -2, 2])
                    if (isTone(pentDeg(idx + by) - chordBase)) {
                        idx += by;
                        break;
                    }
            return pentDeg(idx);
        });
        // A tune that ends by repeating its last note mostly falls to the chord tone below instead.
        if (n > 1 && abs[n - 1] === abs[n - 2] && this.chance(0.7))
            for (let g = 0; g < 4; g += 1) {
                abs[n - 1] = up(abs[n - 1], -1);
                if (isTone(abs[n - 1] - chordBase))
                    break;
            }
        // Three of the same note in a row is a stutter, not a tune: lift the middle one.
        for (let i = 1; i < n - 1; i += 1)
            if (abs[i] === abs[i - 1] && abs[i] === abs[i + 1])
                abs[i] = up(abs[i], 1);
        let midis = abs.map((a) => this.degMidi(o.center, a));
        const mean = midis.reduce((x, y) => x + y, 0) / n;
        const shift = Math.round((o.center - mean) / 12) * 12;
        midis = midis.map((x) => x + shift);
        motif.rhythm.forEach(([step, len], i) => {
            const last = i === n - 1;
            const strong = step % this.grid === 0;
            const beat = this.step(step) + this.hum();
            const length = (len / this.grid) * (o.legato || 0.92) + (last ? o.tail || 0 : 0);
            const vel = (o.vel || 0.85) * (strong ? 1 : 0.86) * (0.93 + this.rand() * 0.14);
            const pan = o.pan === undefined ? 0.12 : o.pan;
            if (o.grace && len >= 2 && i > 0 && this.chance(o.grace))
                this.add(o.voice, this.degMidi(o.center, up(abs[i], 1)) + shift, beat - 0.07, 0.08, vel * 0.5, pan);
            this.add(o.voice, midis[i], beat, length, vel, pan);
            if (o.harm) {
                const a = up(abs[i], o.harm);
                this.add(o.harmVoice || o.voice, this.degMidi(o.center, a) + shift, beat + 0.01, length, vel * 0.62, -pan);
            }
        });
    }
}

export class Composer {
    s;
    random;
    /** The tunes' remembered motifs, and the notes a style keeps between bars. */
    tunes = {};
    memo = {};
    voicing;
    beatSeconds;
    index = 0;
    chordName;
    chordBars = 1;
    barInChord = 0;
    previous = null;
    /** The chords a merge steers to, played before the walk goes on. */
    resolving = [];
    lastChimeBar = -Infinity;

    constructor(s, seed) {
        this.s = s;
        this.random = seeded(seed);
        this.chordName = s.start;
        this.voicing = s.keys.start.slice();
        this.beatSeconds = 60 / s.bpm;
    }

    get nextIndex() {
        return this.index;
    }

    /** A scale degree's semitones above the tonic, counting octaves. */
    deg(n) {
        const i = ((n % 7) + 7) % 7;
        return this.s.scale[i] + 12 * Math.floor(n / 7);
    }

    chordPcs(chord) {
        return chord.t.map((off, i) => pitchClass(this.s.tonic + this.deg(chord.d + off) + (chord.x?.[i] ?? 0)));
    }

    /**
     * A card landed unseen: the waiting chime, three notes up the home chord
     * and a held note that swells on the notice pulse's curve and spreads to
     * both sides, in beats from where the player starts it. Null when a chime
     * played less than two bars before `atBar`.
     */
    waiting(atBar) {
        if (atBar - this.lastChimeBar < CHIME_EVERY_BARS)
            return null;
        this.lastChimeBar = atBar;
        const s = this.s;
        const cue = s.cue;
        const base = upTo(69, s.tonic) + (cue.shift || 0);
        const stepSeconds = this.beatSeconds / s.grid;
        const gap = Math.max(1, Math.round(0.43 / stepSeconds)) / s.grid;
        const midis = [2, 4, 7].map((d) => base + this.deg(d));
        const notes = midis.map((midi, k) => ({
            voice: "chime",
            midi,
            beat: k * gap,
            length: (cue.ring || 2.4) / this.beatSeconds,
            velocity: (cue.vel || 0.075) * 10 ** (cue.gain[0] / 20),
            pan: (k - 1) * 0.25,
        }));
        notes.push({
            voice: "glow",
            midi: midis[2],
            beat: gap * 3,
            length: 2.6,
            velocity: 0.03,
            pan: 0,
        });
        return notes;
    }

    /** A task merged: the next chords resolve home, and a rising run plays now. */
    merged() {
        const s = this.s;
        const cue = s.cue;
        this.resolving = s.cadence.slice();
        const base = upTo(69, s.tonic) + (cue.shift || 0);
        return [0, 2, 4, 6, 8, 9, 11].map((d, k) => ({
            voice: "spark",
            midi: base + this.deg(d),
            beat: (k * (cue.run || 0.111) + this.random() * 0.017) / this.beatSeconds,
            length: (cue.sparkRing || 1.63) / this.beatSeconds,
            velocity: (cue.sparkVel || 0.05) * 10 ** (cue.gain[1] / 20),
            pan: -0.7 + k * 0.23,
        }));
    }

    bar(level) {
        const s = this.s;
        const index = this.index;
        this.index += 1;
        const { heat, layers } = s.levels[level];
        const was = this.previous === null ? level : this.previous;
        this.previous = level;
        let newChord = false;
        let resolved = false;
        const steered = this.resolving.shift();
        const holdOf = (name) => s.chords[name]?.hold || s.hold || 1;
        if (steered) {
            this.chordName = steered;
            resolved = this.resolving.length === 0;
            this.chordBars = resolved ? holdOf(steered) : 1;
            this.barInChord = 0;
            newChord = true;
        }
        else if (index === 0) {
            this.chordBars = holdOf(this.chordName);
            newChord = true;
        }
        else if (this.barInChord + 1 >= this.chordBars) {
            const options = s.next[this.chordName];
            this.chordName = options[Math.floor(this.random() * options.length)];
            this.chordBars = holdOf(this.chordName);
            this.barInChord = 0;
            newChord = true;
        }
        else
            this.barInChord += 1;
        const chord = s.chords[this.chordName];
        const tones = this.chordPcs(chord);
        const rootPc = pitchClass(s.tonic + this.deg(chord.b === undefined ? chord.d : chord.b));
        if (newChord)
            this.voicing = this.voice(tones);
        const alter = {};
        if (chord.x)
            for (const [i, by] of Object.entries(chord.x))
                alter[(((chord.d + chord.t[Number(i)]) % 7) + 7) % 7] = by;
        const padPcs = (chord.p || s.pad.tones || [0, 2, 1]).map((i) => tones[i % tones.length]);
        // One note for each pad voice the player keeps, one voice per anchor.
        const pad = s.pad.anchors.map((anchor, k) => upTo(anchor, k === 0 ? rootPc : padPcs[k % padPcs.length]));
        const k = new BarContext(this, s, index, level, was, layers, chord, tones, rootPc, alter, newChord, resolved, this.barInChord, this.chordBars);
        s.compose(k);
        return {
            index,
            level,
            chord: this.chordName,
            heat,
            pad,
            layers,
            notes: k.notes,
            newChord,
            barInChord: this.barInChord,
            chordBars: this.chordBars,
        };
    }

    /** The chord's tones voiced near the last voicing's center, so the hands barely move. */
    voice(tones) {
        const r = this.s.keys;
        const center = this.voicing.reduce((a, b) => a + b, 0) / this.voicing.length;
        const target = clamp(center + (this.random() - 0.5) * 2, r.c[0], r.c[1]);
        return tones
            .map((pc) => {
            let best = r.lo;
            for (let m = r.lo; m <= r.hi; m += 1)
                if (pitchClass(m) === pc &&
                    (pitchClass(best) !== pc || Math.abs(m - target) < Math.abs(best - target)))
                    best = m;
            return best;
        })
            .sort((a, b) => a - b);
    }
}
