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

**The line at the bottom** dims when left alone: the world's seed (a press copies the command that opens this exact world), pause, the bird, sound, tilt.

**A world** is its seed: `aimeros fly open 1234`, or `plugin:fly/fly?seed=1234` as a pane's target. Without a seed the last world goes on from where it was, in this browser.

## Sound

The **sound** button on the line (it says the style that plays, or "sound off") opens the Sound panel. Everything in it is remembered in this browser. Esc, the button again or a press on the picture closes it; closed, it takes no key, so the arrows and Space are the flight's.

| | |
|---|---|
| All sound | One volume and one mute over everything: the music and the page's own sound. Muted, the music's clock stops too. |
| Music | On or off, and its volume: 40% until you change it, as in Infinitary. |
| Intensity | How busy the music is. **Calm** (where it starts) is Infinitary with nobody working: the style's pad, its main instrument and its bass, with no drums. **Lively** brings the style's soft drum, **Full** the rest of its rhythm and its tune. **Follow the flight** changes by itself: calm over the cloud sea and at night; full while you skim the ground, fly in a flock or steer; lively otherwise. |
| Style | Ten styles in four groups, the same as Infinitary's picker (Space: Star cruise, Deep drift, Infinitary; Pirate: Quiet cove, Tavern embers, Moonlit deck; Nautical: Harbor dawn, Fair winds; Island: Wayfinder night, Island morning). Infinitary until you pick another; a pick while the music is off turns it on. |
| Wind, Water, Wings, Chimes | Fly With Me's own sounds, each with a volume from 0 to 100% and a mute. Wind, water and wings start at 55%. The chimes rest while the music plays (they are in C, and each style has a key of its own) until you unmute them, and ring when it does not. |

- Every sound is an oscillator or noise made in the page. Nothing is downloaded and nothing is recorded.
- A slider that is moved is heard: it lifts its own mute.
- Pause pauses all of it. A pane behind another, or a hidden window, fades the music out and stops the flight; closing the pane ends it.
- Settings → Plugins → Fly has the music's switch, its style and its intensity too. A change there is taken by the view; a change in the panel stays the panel's, in this browser.

### Held against Infinitary

The music is Infinitary's player, composer, instruments and ten styles, the same files with their types removed (`views/music/`). So the notes, each layer's level in dB, the compressor, the 11 kHz cut, the reverb and the echo are its own, and a test renders every style the way Infinitary measures loudness and holds the result to Infinitary's own numbers (`balance.js`, `loudness.js`). It is played as `ambient.ts` plays it: an audio context at 24 kHz, a new seed each time, the volume a fraction of the player's own full level, three seconds to rise from silence, 0.6 s to fade when it ends. With Intensity on Calm, the master at 100% and the page's own sounds muted, what you hear is what Infinitary plays with nobody working.

What is not the same:

- **The level is chosen, not the crew's.** Infinitary counts who is working (none, one or two, three or more); here Intensity says it.
- **The page's own wind, water and wings play with it**, at 55% until you move or mute them. Infinitary plays nothing else.
- **A master volume** multiplies the music's. At 100% it changes nothing.
- **A pause.** Infinitary has none: its button is the switch. Here a pause, a hidden pane or a muted master fades the music over about a third of a second and stops its clock; it comes back as quickly, on the bar where it was, where Infinitary would start a new player and rise over three seconds.
- **No cues.** The waiting chime for a card nobody has seen and the sparks for a merge have no moment here.
- **No hush for a microphone, no stop when nobody is at the computer, no moving bars on the button.** They follow Infinitary's app, not its music. The bars' analyser is left out of the path; it changes no sound.
- **A browser that will not open a context at 24 kHz** plays at its own rate, where Infinitary would not start: the same notes through the same filters, at a rate Infinitary never plays them at.
- **The balance of a style of your own** (`balanceOwn`): there are no such styles here. The ten shipped styles never passed through it in Infinitary either; their levels are in their data.

## What is here

```
plugin.json  SKILL.md  README.md  THIRD_PARTY.md  LICENSES/
views/
  fly.html, fly.css   Fly With Me's page, with the Sound panel and the tilt buttons added
  host.js             memory through the bridge, held keys, tilt, the pane's visibility, the Sound panel
  sound.js            the panel's numbers: what is kept, what each part plays at, the intensities
  tilt.js             a phone's angles → a turn and a climb
  fly-with-me/        Kun Chen's engine (src/) and scenery library (library/); src/main.js changed where marked [aimeros]
  music/              Infinitary's player, composer, instruments, styles and loudness meter as plain modules; ambient.js is the plugin's
  vendor/three/       three.js 0.185.1, the WebGPU build (it falls back to WebGL2) and the two addons the engine uses
```

There is no backend: nothing of the plugin runs in the AimerOS server. The view asks for one device permission, `motion`, in its manifest (docs/plugins.md, "Device permissions").

## Left out

- **Fly With Me's address bar.** A sandboxed frame cannot rewrite its address, so the seed is in the pane's target and "share this world" became the seed button.
- **The arrow keys' nudge.** Upstream an arrow gives a turn that fades over a few seconds; here a key steers exactly while it is held.
- **Fly With Me's own mute and volume.** They are on the page still, hidden: the Sound panel's master is both, and the page plays at its own level under it.
- **Infinitary's own styles** (a style a person describes and the app writes: `own.ts`, and the half of `balance.ts` that balances one), its cues for a card and a merge, the moving bars of its button, the hush for a microphone and the pause when nobody is at the computer. They belong to Infinitary's app, not to its music.
- Fly With Me's tests, benchmarks and capture tools.

## Tests

`node --test test/plugin-fly.test.js` (the manifest, tilt, every style composing with Infinitary's levels, the loudness meter, the Sound panel's numbers, the licences, nothing remote) and `node --test test/e2e/plugin-fly.e2e.js` (the page in a headless Chrome, on WebGL2: the Sound panel, each slider on its own gain, the intensities, what is remembered, and every style's loudness against Infinitary's).
