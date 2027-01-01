# Native shell

AimerOS can run inside a native app that does what a page cannot: hold a voice call with a conversation while the screen is locked, know where the phone is while it is, and speak with the phone's own voices. The app has the microphone, the headphones, the sound, the position and the speech synthesizer. AimerOS draws everything the user sees of the call (`public/next/features/call.js`, `css/call.css`), so the app never has to know the page. In a plain browser there is no shell and none of it exists.

The app defines `window.aimerosShell` before the page's scripts run:

```js
window.aimerosShell = {
  call: true,          // it can hold a call
  save: true,          // it can save a file to the phone
  position: true,      // it reads the position itself, also with the screen locked
  speech: true,        // it speaks with the phone's own synthesizer ("Speech")
  post(message) {},    // page to app
  receive(message) {}, // app to page: the page puts its own function here, then posts `ready`
}
```

The page's side of it is `public/next/shell.js`: `shell` (or `null` in a browser) and `onShell(type, fn)`, which hands each message of the app to the features that listen for its `type`. An app from before one of these has no such field, and the page does without: every one of them is looked at before it is used.

## Page to app

| `type` | Fields | |
|---|---|---|
| `ready` | | the page is listening: send the state |
| `call.start` | `terminal`, `title` | call this conversation |
| `call.move` | `terminal`, `title` | the call goes on with this one |
| `call.end` | | |
| `call.press` | `count` | 1: talk, send or interrupt. 2: repeat the last reply |
| `call.hands` | `on` | hands-free |
| `call.ref` | `line`, `label` | something pointed at in a pane, to go with the next words: the `<pane-ref>` line, and a few words to show |
| `call.unref` | | forget what was pointed at |
| `call.read` | | the user dismissed `message` |
| `settings` | | a long press on the call button: show the app's own settings |
| `position.start` | `high`, `for` | a view wants the position: start reading it, or go on. `high`: as exact as the phone can. `for`: a list of names that is the page's business; the app sends it back with every fix. Sent again each time the page is in front |
| `position.stop` | | no view wants it any more |
| `save` | `url`, `name` | save this file of AimerOS to the phone: the app fetches it, as the paired device, and shows the system's share sheet (`public/next/save.js`) |
| `speech.voices` | | list the phone's voices: the answer is the `speech.voices` below |
| `speech.say` | `id`, `text`, `voice`, `lang`, `rate` | say this piece, in place of whatever is being said. `voice`: a voice's `id`, or none for the phone's own pick; `lang`: its language tag; `rate`: 1 is normal, 2 twice as fast |
| `speech.stop` | `id` | stop saying that piece |
| `speech.use` | `voices` | `{ pt: <id or null>, en: … }`: the voice that reads each language on this phone, for what the app says with no page to ask (a call) |

## App to page

The call, as one message, sent whole after every change:

```js
{ type: 'call', active: true, terminal: 't7', title: 'Selma', phase: 'ready', hands: false, refs: ['Field notes'], message: null }
```

`phase` is `connecting`, `ready`, `listening` (hands-free), `recording`, `sending`, `working`, `speaking`, `blocked` or `reconnecting`. `message` is a problem to show, also after the call ended.

The position, while the page asked for it:

```js
{ type: 'position', fix: { lat: -0.0123, lon: 0.0456, accuracy: 6, heading: 181, speed: 5.2, altitude: 30, at: 1700000000000 } }
{ type: 'position.error', code: 'denied', message: 'Location is off for AimerOS' }
```

Metres, degrees from north, metres a second, milliseconds; what the phone does not know is `null`. `code` is `denied` (the user said no, or the location is off) or `unavailable`.

The voice, when the page asked ("Speech"):

```js
{ type: 'speech.voices', voices: [{ id: 'pt-br-x-afs-local', name: 'Portuguese (Brazil) afs', lang: 'pt-BR', local: true, default: false }] }
{ type: 'speech.state', id: 'p7', state: 'ended' }
{ type: 'speech.state', id: 'p7', state: 'failed', error: 'This phone has no Portuguese voice: add one in Android\'s settings, under text-to-speech output.' }
```

`local: false` is a voice that needs the network; `default` the one the phone itself would read that accent with. A piece that was stopped, or that another one took the place of, gets no `speech.state`.

## The call socket

The call itself does not go through the page, because iOS freezes the page when the screen locks. The app opens a WebSocket of its own to `/call` at AimerOS's address (`wss://` where the page is `https://`), with the device's key (below). The server side is `lib/call/` (`docs/internals.md`, "Calls").

Text messages are JSON with a `type`. Binary messages are audio: 16-bit mono PCM, 16 kHz from the phone's microphone, and from the server at the rate its last `audio` message gave.

| Phone to server | Fields | |
|---|---|---|
| `hello` | `call`, `terminal`, `title`, `version`, `hands`, `keeps`, `speaks` | first, on every connection. `call` is an id the phone made up: the same one comes back to the same call within 90 seconds. `keeps: true`: this phone goes on recording while it has no connection ("A phone with no connection"). `speaks: true`: with the browser voice, this phone says the replies itself ("Speech") |
| `live` | `cut?` | the phone has sent what it kept while it had no connection: what comes now is said now. `cut: true`: it had no more room, so what it sent stops short of what was said |
| `press` | `count`, `source` | 1: talk, send or interrupt. 2: repeat. 3: skip what is being said |
| `switch` | `terminal`, `title` | the call goes on with this conversation |
| `hands` | `on` | hands-free |
| `ref`, `unref` | `line`, `label` | something pointed at, to go with the next words; forget them |
| `mic` | `open`, `error?` | the microphone is as the server asked, or could not be |
| `interrupted` | | something else took the audio, or gave it back |
| `said` | `id`, `error?` | the phone has said what `say` asked, to its end; or could not, and `error` is why, in words for the person |
| `log` | `text` | a line for the server's log |
| `hangup` | | |

| Server to phone | Fields | |
|---|---|---|
| `heard` | `bytes`, `limit?` | to a phone that `keeps`: how many bytes of its microphone have arrived since the call began. First thing after every `hello`, with `limit` (the most it may keep, in bytes), then about twice a second while audio arrives |
| `state` | `state` | the `phase` the page shows |
| `talking` | `terminal`, `title` | the conversation the call is with |
| `mic` | `open` | open or close the microphone |
| `sound` | `name`, `notes`, `volume` | play these notes: `[Hz, ms]`, 0 Hz is a pause |
| `audio` | `rate` | the sample rate of the binary messages that follow |
| `flush` | | drop what is playing and what has not played yet, and stop what the phone itself is saying |
| `say` | `id`, `runs` | to a phone that `speaks`, in place of audio: say these pieces in order, `[{ text, lang, speed }]`, each a few sentences of one language (`pt`, `en`) at that speed, then answer `said` |
| `refs` | `labels` | what is waiting to go with the next words |
| `transcript` | `text` | what was heard and sent |
| `reply` | `text` | the agent's reply, as written |
| `notice` | `message` | a problem to show; an empty one takes the last away |
| `bye` | | the agent hung up: end the call |

The server pings every 10 seconds and drops a phone that does not answer.

### A phone with no connection

A tunnel cuts the socket while the person talks. A phone that says nothing of it in `hello` loses what is said until it is back: the server sends the agent what it had, with a line that says the message was cut. A phone that says `keeps: true` goes on recording, and the message goes whole:

- **One stream, counted by both.** The microphone's audio of a call is one run of bytes from the call's start, over all its sockets. The server counts what arrives and says so (`heard`); the phone keeps every byte until a `heard` covers it. Audio sent into a socket that was already dying may or may not have arrived, and the count settles it.
- **The server holds the take.** When the socket of a phone that `keeps` goes, a take in progress (the press-to-talk recording, or what the hands-free detector holds) is neither sent nor dropped.
- **Back.** The server answers `hello` with `heard`. The phone sends, in order: the audio it kept from that byte on; `press` (count 1) at the place where the person pressed to end the take while offline, if they did; then `live`. Until `live` the server plays nothing, neither a sound nor a reply, and hands-free listens to all of it, since it was said before. After it the take goes on, or was already submitted by that press. A phone that says nothing for 10 seconds is taken as caught up.
- **Not back.** After the 90 seconds the server keeps the call, a held take goes to the agent as far as the server had it, with the line that says it was cut, and the call ends.
- **No more room.** The phone keeps `limit` bytes at most (the longest message the server takes, four minutes). Past that it stops recording, and sends `live` with `cut: true`: the take ends there, with the same line.
- **What the person hears** is the phone's own: the two falling notes when the connection goes, as before; one note when a press ends the take offline; a low note for any other press; two low notes when there is no more room. Back, the server's `sent` (if the take was submitted) and `ready`.

## Speech

With "Browser voice" in Settings → Voice (`tts.engine` is `browser`; `docs/internals.md`, "Browser voice") replies are spoken by each device, with no speech server. In a browser that is `speechSynthesis`. Inside the app it is the app, with the phone's own synthesizer (Android's `TextToSpeech`, iOS's `AVSpeechSynthesizer`), for two reasons: Android's web view has no `speechSynthesis` at all, and on the iPhone a page is frozen when the screen locks, so it cannot be the one that speaks a call. An app that can says `speech: true` in the shell and `speaks: true` in the call's `hello`.

- **For the page**: read-aloud, auto-read, Settings' previews and Test, the voice island, a plugin's `A.say`. `features/browser-voice.js` has the app as a second backend: it lists the app's voices (`speech.voices`) where it would list the browser's, and sends one piece at a time (`speech.say`) where it would make an utterance, waiting for `speech.state`. Everything above that is the same code as in a browser: which voice reads a language (the one chosen on this device, kept in the page's `localStorage['aimeros.voices']` by its `id`, else the pick), the speed of each language, the cut into pieces, stop. A voice's `id` is the platform's own (Android: the voice's name; iOS: its identifier, which is also what WebKit gives as `voiceURI`, so a choice made in an iPhone app from before still holds).
- **For a call**: the server sends the reply's text over `/call` (`say`) in place of audio, and the app says it and answers `said`; nothing goes through the page, so it is heard with the screen locked. A piece names a language and no voice: the app uses the voice the page last told it reads that language (`speech.use`, sent whenever the page lists the voices or the choice changes, and kept by the app), else its own pick by the same rule. `flush` stops it. On Android the synthesizer plays as the call's sound (voice-communication usage: the same way out and volume as the audio); on iOS it only makes the sound, which the call's own player plays, so the route, the echo cancelling and the audio session are the call's.
- **A language with no voice** (the Portuguese pack was never fetched) is said plainly, not met with silence: the app lists only voices that can speak now, so Settings shows "This device has no Portuguese voice" on that language's row, read-aloud toasts it, and in a call `said` carries the app's reason, which the server shows as the call's notice, once, with the `error` sound.
- **Speed.** Android takes the speed as it is. iOS's rate goes from 0 to 1 with 0.5 as normal, so a speed is mapped the way Safari maps a page's rate: 1 is 0.5, 2 is the fastest.
- **An app from before this** has neither field: its page speaks with `speechSynthesis` where its web view has one (the iPhone: a call is then spoken only while AimerOS is on the screen) and says it cannot where it has none (Android); Settings → Voice says which, and to update the app. **An AimerOS from before this** ignores both fields and asks the page, as it did.
- During a call the page's own voice is held (`AM.speech.hold`), and the app refuses a `speech.say` (`failed`): the call is the one that speaks.

## The position

A page is frozen when the screen locks, and iOS gives a hidden web view no position. So the app reads the position itself (Core Location) and sends it to AimerOS itself, the way it holds the call itself. To the page it is `navigator.geolocation` by another road: `features/plugins.js` asks the app in the browser's place when `shell.position` is there, for a plugin's view that called `A.position.start()` (`docs/plugins.md`, "The position behind the screen").

- **Start.** On `position.start` the app asks iOS for the location "While Using the App" the first time, then reads it. That permission is enough: iOS lets an app that began reading in front go on behind, with the screen locked, when it declares the `location` background mode. It cannot begin while it is behind. The app never asks for "Always".
- **Each fix** goes two ways, one a second at most and only the latest: to the page as a `position` message, when the page is alive, and to AimerOS as

  ```
  POST /api/device/position      Authorization: Bearer <the device's key>
  { "fix": { "lat", "lon", "accuracy", "heading", "speed", "altitude", "at" }, "for": ["gps"] }
  → { "keep": true }
  ```

  `for` is what the page gave with `position.start`, sent back as it came: the app reads nothing into it. To AimerOS it is the plugins whose views asked. The fix is handed to their backends and kept nowhere (`lib/routes/position.js`). A fix that could not be sent (a tunnel) is dropped: the next one is newer.
- **Stop.** The app stops reading on `position.stop` (a few seconds later, so a page that loads again does not stop and start it); when AimerOS answers `keep: false` while the app is behind (nobody there wants the position; in front, the page decides); when AimerOS answers 401 (the phone is no longer paired); when the user takes the permission away; and, while the app is behind, 8 hours after the last `position.start`, whatever anybody answers. After a stop that was not the page's (`position.stop`), the app starts reading again by itself when it comes to the front, and counts its hours from then; the page also sends `position.start` again each time it is shown.
- **Where it goes.** To the AimerOS the app is paired with, and nowhere else. The app keeps no fix: not in a file, not in its log.

## What the user sees

The phone button in the conversation's header, on an agent's conversation. During a call `#call` has one of three faces (`data-face`): `panel` in the composer's place, `bar` over the composer while typing, `island` over a pane or a terminal. The page's own voices, the voice island and the composer's microphone are off until it ends.

## Files

A web view that follows a link to a bare picture or PDF shows it with nothing around it and no way back, so the page never sends the app there: a picture or a video of the conversation opens over the page (`features/lightbox.js`), and every Save goes through `save.js`. The app, for its part, never lets its web view leave AimerOS's page for a file: a main-frame answer that is a picture, a PDF or a video opens in a second web view over the app, with Done and Share, and any other, like any link with `download`, is fetched and shown with Quick Look. A link of AimerOS's own host that asks for a new window opens in that second web view too. It is on the same cookies, so it is paired, where Safari would land on the pairing page.

## Pairing

The app's web view is a browser like any other to AimerOS: a device with no key gets the pairing page, and the key is kept as a cookie in the web view's default data store, which lasts between launches.

The app ships with no address. On its first screen the camera reads a pairing code's QR (`aimeros pair`, or Settings → Devices → Pair new), which holds the link `<address>/pair#<code>`. The app keeps the link's origin as AimerOS's address and opens the link in the web view, so the pairing page pairs it with no typing. The address and the six digits can be typed instead; with no code the address itself opens.

The call needs the same key. The app reads the `aimeros_key` cookie from that data store (`WKWebsiteDataStore.default().httpCookieStore`; native code sees an `HttpOnly` cookie) each time it connects, and sends it as `Authorization: Bearer <key>`. A device that is not paired, or no longer is, gets 401.

## What the page cannot do in the app

Known limits of the page inside the app's web view, as the app is today. They matter to a plugin's view that uses the device (`docs/plugins.md`, "Device permissions"); Safari has none of them.

- **The position** comes from the app, not from the page ("The position" above). An app from before that has no `shell.position`: the page asks its web view's `navigator.geolocation` as in a browser, which stops when the pane is hidden and when the screen locks.
- **The screen may go dark.** The app does not hold the screen on (`isIdleTimerDisabled`), and whether its web view grants `navigator.wakeLock` is not known; a view that asks through `A.wakeLock` is told whether it is held.
- **During a call the page is mute and deaf**: the app suspends the page's audio and video and refuses it the microphone, since the call has it. `A.say` in a view answers `false` then; what must be said is said by the agent.
- **A call spoken by the browser voice** is said by the app, not by the page ("Speech" above), also with the screen locked. An app from before that has no `speaks`: the server then asks the page, over the page's own `/live` socket, to say each reply with `speechSynthesis` (`docs/internals.md`, "Calls"). On the iPhone that works only while the page runs (iOS suspends the web view's process when the app goes behind or the screen locks; the server notices that nobody took the reply, plays the `error` sound through the app, shows a notice, and the replies are said when the page is back); in the Android app of before not at all, since its web view has no `speechSynthesis`.
- **The camera, during a call**: the app gives the page the camera alone (never with the microphone) when AimerOS's own page asks, so a view's `A.camera` can be turned on while talking. Because the page's videos are held still then, a picture can only be taken straight from the camera (`ImageCapture.grabFrame()`, in the iOS versions that have it; it does in the iOS 27 simulator, with the camera turned on before the call or during it); where it cannot, no `frame` comes during the call, and they come again when it ends. An app from before this refuses the camera during a call: `A.camera.start()` throws with status 403.
