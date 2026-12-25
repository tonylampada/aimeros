// Ported to plain JavaScript from Infinitary's ambient music (MIT, Copyright (c) 2026 Infinitary Labs, Inc.):
// https://github.com/infinitary-labs/infinitary-apps src/renderer/src/ambient/balance.ts @ a42462f2b825eeea3d06fa476a94444758d12c65
// Types removed, imports repointed. Only the half that the shipped styles have a use for is here: the levels
// they play at, and the render that measures one. See ../../THIRD_PARTY.md (licence in ../../LICENSES/).
//
// [aimeros] In Infinitary this file sets the loudness of a style a person describes (own.ts): `balanceOwn` and
// `balanceFor` move such a style to the levels below, and are left out with own.ts. The ten shipped styles
// never pass through it: each carries its layers' levels in its own data (styles/*.js, `gains` in dB), which
// the port did not touch. What is kept is the proof of that: `measure` renders a style as Infinitary's own
// measurement does, and `SHIPPED_LOUDNESS` is what Infinitary measured, so a test can hold the two together
// (test/e2e/plugin-fly.e2e.js). Nothing here runs while the music plays.

import { loudness } from "./loudness.js";
import { AmbientPlayer } from "./player.js";

/**
 * Each layer's loudness alone across the ten shipped styles, and their
 * whole mix at each crew level, in LUFS: the medians of renders of every
 * shipped style (INF-5541's measurements), rendered as `measure` renders.
 */
export const SHIPPED_LOUDNESS = {
    layers: {
        pad: -25.1,
        keys: -22.8,
        bass: -17.9,
        kick: -25.4,
        rim: -36.3,
        tick: -50.1,
        lead: -27,
        star: -44.8,
        arp: -29,
    },
    mix: [-18.1, -16.8, -16.0],
};

/** The rate the window plays at (./ambient.ts), so a render hears what plays. */
const RATE = 24_000;
/** How long each render runs, and how much of its start is left unheard while the volume rises. */
const SECONDS = 30;
const SKIP = 6;
/** One seed for every render, so the same style measures the same. */
const SEED = 7;

/** Renders a style silently, faster than it plays, and measures it. */
export async function measure(style, level, solo) {
    const ctx = new OfflineAudioContext(2, Math.ceil(SECONDS * RATE), RATE);
    const player = new AmbientPlayer(ctx, style, SEED, {
        start: 0.1,
        volume: 1,
        ...(solo ? { solo } : {}),
    });
    player.scheduleUntil(SECONDS, level);
    const buffer = await ctx.startRendering();
    player.stop();
    return loudness([buffer.getChannelData(0), buffer.getChannelData(1)], RATE, SKIP);
}
