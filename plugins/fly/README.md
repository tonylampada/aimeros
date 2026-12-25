# Fly

A bird over an endless world, in an AimerOS pane, to music the page composes.

Based on Fly With Me and Infinitary's ambient music by Kun Chen (MIT). The world, the bird and the page are [Fly With Me](https://github.com/kunchenguid/fly-with-me); the music is the ambient music of [Infinitary](https://github.com/infinitary-labs/infinitary-apps), ported from TypeScript. Licences and the commits taken: [THIRD_PARTY.md](THIRD_PARTY.md).

Off until you turn it on in Settings → Plugins. Then **Fly** is among the new-pane choices, and `aimeros fly open [seed]` opens it.

## Flying

Press **Begin**. Left alone, the bird flies itself.

| | |
|---|---|
| Arrows or W A S D | Steer for as long as they are held: left and right turn, up and down climb and dive. The pane must have the keyboard: click the picture. |
| Space | Pause and resume, the flight and the sound together. |
| Mouse | Left-drag looks around, right-drag steers, the wheel zooms. |
| Touch | Drag steers. |
| Tilt | On a phone, lean it left and right to turn, forward and back to climb and dive. |

While the flight has the keyboard, AimerOS's own shortcuts do not fire: the keys are the flight's. Click anywhere outside the pane and they are back.

**Tilt.** Begin asks the phone for its motion sensors (an iPhone asks you once). The way you hold the phone at that moment is level; **recenter** on the line at the bottom makes the way you hold it now level instead. A lean under 4° is nothing and 26° is the whole stick. **tilt on / off** is there too, and Settings → Plugins → Fly has the switch for good and "Lean forward to dive" for the other direction.

**The line at the bottom** dims when left alone: the world's seed (a press copies the command that opens this exact world), the page's own sound and its volume, pause, the bird, music, tilt.

**A world** is its seed: `aimeros fly open 1234`, or `plugin:fly/fly?seed=1234` as a pane's target. Without a seed the last world goes on from where it was, in this browser.

## Music

The **music** button opens its control: on or off, the style, the volume. Ten styles in four groups, the same as Infinitary's picker (Space: Star cruise, Deep drift, Infinitary; Pirate: Quiet cove, Tavern embers, Moonlit deck; Nautical: Harbor dawn, Fair winds; Island: Wayfinder night, Island morning). On, in Infinitary, at 40% until you change it; what you choose is remembered in this browser.

- Every sound is an oscillator or noise made in the page. Nothing is downloaded and nothing is recorded.
- It plays **alongside** the page's own wind, water and wing beats, which drop to 55% under it. The page's chimes rest while the music plays: they are in C, and each style has a key of its own.
- Where Infinitary's music follows how many of its crew are working, here it follows the flight: over the cloud sea and at night it is the style's quiet version; skimming the ground, in a flock or while you steer, its whole rhythm and tune come in; otherwise the middle.
- Pause pauses it. A pane behind another, or a hidden window, fades it out and stops the flight; closing the pane ends it.

## What is here

```
plugin.json  SKILL.md  README.md  THIRD_PARTY.md  LICENSES/
views/
  fly.html, fly.css   Fly With Me's page, with the music's control and the tilt buttons added
  host.js             memory through the bridge, held keys, tilt, the pane's visibility, the music's control
  tilt.js             a phone's angles → a turn and a climb
  fly-with-me/        Kun Chen's engine (src/) and scenery library (library/); src/main.js changed where marked [aimeros]
  music/              Infinitary's player, composer, instruments and styles as plain modules; ambient.js is the plugin's
  vendor/three/       three.js 0.185.1, the WebGPU build (it falls back to WebGL2) and the two addons the engine uses
```

There is no backend: nothing of the plugin runs in the AimerOS server. The view asks for one device permission, `motion`, in its manifest (docs/plugins.md, "Device permissions").

## Left out

- **Fly With Me's address bar.** A sandboxed frame cannot rewrite its address, so the seed is in the pane's target and "share this world" became the seed button.
- **The arrow keys' nudge.** Upstream an arrow gives a turn that fades over a few seconds; here a key steers exactly while it is held.
- **Infinitary's own styles** (a style a person describes and the app writes: `own.ts`, `balance.ts`, `loudness.ts`), its cues for a card and a merge, the moving bars of its button, the hush for a microphone and the pause when nobody is at the computer. They belong to Infinitary's app, not to its music.
- Fly With Me's tests, benchmarks and capture tools.

## Tests

`node --test test/plugin-fly.test.js` (the manifest, tilt, every style composing, the licences, nothing remote) and `node --test test/e2e/plugin-fly.e2e.js` (the page in a headless Chrome, on WebGL2).
