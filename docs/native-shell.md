# Native shell

AimerOS can run inside a native app that does what a page cannot: hold a voice call with a conversation while the screen is locked. The app has the microphone, the headphones and the sound. AimerOS draws everything the user sees of the call (`public/next/features/call.js`, `css/call.css`), so the app never has to know the page. In a plain browser there is no shell and none of it exists.

The app defines `window.aimerosShell` before the page's scripts run:

```js
window.aimerosShell = {
  call: true,          // it can hold a call
  save: true,          // it can save a file to the phone
  post(message) {},    // page to app
  receive(message) {}, // app to page: the page puts its own function here, then posts `ready`
}
```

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
| `save` | `url`, `name` | save this file of AimerOS to the phone: the app fetches it, as the paired device, and shows the system's share sheet (`public/next/save.js`) |

## App to page

One message, sent whole after every change:

```js
{ type: 'call', active: true, terminal: 't7', title: 'Selma', phase: 'ready', hands: false, refs: ['Field notes'], message: null }
```

`phase` is `connecting`, `ready`, `listening` (hands-free), `recording`, `sending`, `working`, `speaking`, `blocked` or `reconnecting`. `message` is a problem to show, also after the call ended.

## The call socket

The call itself does not go through the page, because iOS freezes the page when the screen locks. The app opens a WebSocket of its own to `/call` at AimerOS's address (`wss://` where the page is `https://`), with the device's key (below). The server side is `lib/call/` (`docs/internals.md`, "Calls").

Text messages are JSON with a `type`. Binary messages are audio: 16-bit mono PCM, 16 kHz from the phone's microphone, and from the server at the rate its last `audio` message gave.

| Phone to server | Fields | |
|---|---|---|
| `hello` | `call`, `terminal`, `title`, `version`, `hands` | first, on every connection. `call` is an id the phone made up: the same one comes back to the same call within 90 seconds |
| `press` | `count`, `source` | 1: talk, send or interrupt. 2: repeat. 3: skip what is being said |
| `switch` | `terminal`, `title` | the call goes on with this conversation |
| `hands` | `on` | hands-free |
| `ref`, `unref` | `line`, `label` | something pointed at, to go with the next words; forget them |
| `mic` | `open`, `error?` | the microphone is as the server asked, or could not be |
| `interrupted` | | something else took the audio, or gave it back |
| `log` | `text` | a line for the server's log |
| `hangup` | | |

| Server to phone | Fields | |
|---|---|---|
| `state` | `state` | the `phase` the page shows |
| `talking` | `terminal`, `title` | the conversation the call is with |
| `mic` | `open` | open or close the microphone |
| `sound` | `name`, `notes`, `volume` | play these notes: `[Hz, ms]`, 0 Hz is a pause |
| `audio` | `rate` | the sample rate of the binary messages that follow |
| `flush` | | drop what is playing and what has not played yet |
| `refs` | `labels` | what is waiting to go with the next words |
| `transcript` | `text` | what was heard and sent |
| `reply` | `text` | the agent's reply, as written |
| `notice` | `message` | a problem to show |
| `bye` | | the agent hung up: end the call |

The server pings every 10 seconds and drops a phone that does not answer.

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

- **No position.** The app does not declare the use of the location to iOS (`NSLocationWhenInUseUsageDescription`), so `navigator.geolocation` in its web view gives none, and `A.position` in a view reports an error. A map plugin opens, but cannot show where this phone is.
- **The screen may go dark.** The app does not hold the screen on (`isIdleTimerDisabled`), and whether its web view grants `navigator.wakeLock` is not known; a view that asks through `A.wakeLock` is told whether it is held.
- **During a call the page is mute and deaf**: the app suspends the page's audio and video and refuses it the microphone, since the call has it. `A.say` in a view answers `false` then; what must be said is said by the agent.
- **The camera, during a call**: the app gives the page the camera alone (never with the microphone) when AimerOS's own page asks, so a view's `A.camera` can be turned on while talking. Because the page's videos are held still then, a picture can only be taken straight from the camera (`ImageCapture.grabFrame()`, in the iOS versions that have it; it does in the iOS 27 simulator, with the camera turned on before the call or during it); where it cannot, no `frame` comes during the call, and they come again when it ends. An app from before this refuses the camera during a call: `A.camera.start()` throws with status 403.
