// Ported to plain JavaScript from Infinitary's ambient music (MIT, Copyright (c) 2026 Infinitary Labs, Inc.):
// https://github.com/infinitary-labs/infinitary-apps src/renderer/src/ambient/styles/catalog.ts @ a42462f2b825eeea3d06fa476a94444758d12c65
// Types removed, imports repointed; the music is unchanged. See ../../THIRD_PARTY.md (licence in ../../LICENSES/).

import { ISLAND_MORNING, WAYFINDER_NIGHT } from "./island.js";
import { FAIR_WINDS, HARBOR_DAWN } from "./nautical.js";
import { COLD_SLEEP } from "./piano.js";
import { MOONLIT_DECK, QUIET_COVE, TAVERN_EMBERS } from "./pirate.js";
import { DEEP_DRIFT, STAR_CRUISE } from "./space.js";

export const STYLES = {
    "deep-drift": DEEP_DRIFT,
    "star-cruise": STAR_CRUISE,
    "cold-sleep": COLD_SLEEP,
    "quiet-cove": QUIET_COVE,
    "tavern-embers": TAVERN_EMBERS,
    "moonlit-deck": MOONLIT_DECK,
    "harbor-dawn": HARBOR_DAWN,
    "fair-winds": FAIR_WINDS,
    "wayfinder-night": WAYFINDER_NIGHT,
    "island-morning": ISLAND_MORNING,
};
