# Third-party code in the Fly plugin

Everything the plugin's view runs is in this folder; nothing is loaded from a CDN or anywhere else. Three projects are here, all under the MIT licence. Each licence is in `LICENSES/` in full.

## Fly With Me

- By Kun Chen. Copyright (c) 2026 Kun Chen. MIT: [`LICENSES/fly-with-me-LICENSE.txt`](LICENSES/fly-with-me-LICENSE.txt)
- https://github.com/kunchenguid/fly-with-me
- Commit taken: `aca247b487ffafa5696cce143f108a71a24a7950`
- Here: `views/fly-with-me/src/` and `views/fly-with-me/library/` (its `src/` and `library/`), and `views/fly.html` (its `index.html`).
- Changed: `src/main.js`, only where a comment says `[aimeros]`: what the page remembers goes through the plugin bridge instead of `localStorage`; steering from keys and tilt that lasts while held, in place of the arrow keys' nudge; a pane that can be hidden while the page is not; the wind, the water, the wing beats and the chimes each pass through a gain of their own on the way to the page's master (`bus`), and the host sets those four levels and the master's (`setMix`), in place of the page's own volume and mute, which are fixed at the page's defaults; a few more readings on `window.__fly`. At a level of 1 on each, the sound is upstream's. `index.html` became `fly.html`: three.js from `vendor/` instead of jsDelivr, the share link became the seed button, the page's mute button and volume slider are hidden, and the Sound panel and the tilt controls were added. Every other file is as upstream has it.

## Infinitary: the ambient music

- By Infinitary Labs, Inc. (Kun Chen's company). Copyright (c) 2026 Infinitary Labs, Inc. MIT: [`LICENSES/infinitary-LICENSE.txt`](LICENSES/infinitary-LICENSE.txt)
- https://github.com/infinitary-labs/infinitary-apps
- Commit taken: `a42462f2b825eeea3d06fa476a94444758d12c65`
- Here: `views/music/`, from `src/renderer/src/ambient/`: `player.ts`, `composer.ts`, `instruments.ts`, `loudness.ts`, `balance.ts` (in part), `styles/catalog.ts`, `styles/kit.ts`, `styles/space.ts`, `styles/piano.ts`, `styles/pirate.ts`, `styles/nautical.ts`, `styles/island.ts`; and `notice.js`, the one curve the player reads from `src/renderer/src/character/notice.ts`.
- Changed: TypeScript to plain JavaScript modules (types removed with the TypeScript compiler, comments kept, imports repointed). The notes, the instruments and the mix are untouched: apart from their first lines, blank lines and the imports' `.js`, the files are the compiler's output of upstream's. `balance.js` is the part of `balance.ts` that the shipped styles have a use for: the loudness Infinitary measured them at (`SHIPPED_LOUDNESS`) and the render that measures one (`measure`). The rest of that file (`balanceOwn`, `balanceFor`) sets the level of a style a person describes, with `own.ts`, and neither is here; the ten shipped styles carry their layers' levels in their own data and never pass through it. `loudness.js` is the meter, whole. Both are used by the tests alone, to hold what the page renders to Infinitary's numbers. The style names, lines and groups in `views/music/ambient.js` are Infinitary's English ones (`src/shared/i18n/messages/en/settings.json`); the rest of `ambient.js` is the plugin's own and stands where Infinitary's `ambient.ts` does, playing the player the way that file does (`README.md`, "Held against Infinitary", lists what differs).

## three.js

- By the three.js authors. Copyright © 2010-2026 three.js authors. MIT: [`LICENSES/three.js-LICENSE.txt`](LICENSES/three.js-LICENSE.txt)
- https://github.com/mrdoob/three.js
- Version taken: `three@0.185.1` from npm, the version Fly With Me's page names.
- Here: `views/vendor/three/`: `build/three.webgpu.min.js`, `build/three.core.min.js`, `build/three.tsl.min.js`, and `examples/jsm/tsl/display/BloomNode.js` and `FXAANode.js` under `addons/`. Unchanged.
