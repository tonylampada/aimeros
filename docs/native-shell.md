# Native shell

AimerOS can run inside a native app that does what a page cannot: hold a voice call with a conversation while the screen is locked. The app has the microphone, the headphones and the sound. AimerOS draws everything the user sees of the call (`public/next/features/call.js`, `css/call.css`), so the app never has to know the page. In a plain browser there is no shell and none of it exists.

The app defines `window.aimerosShell` before the page's scripts run:

```js
window.aimerosShell = {
  call: true,          // it can hold a call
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

## App to page

One message, sent whole after every change:

```js
{ type: 'call', active: true, terminal: 't7', title: 'Selma', phase: 'ready', hands: false, refs: ['Field notes'], message: null }
```

`phase` is `connecting`, `ready`, `listening` (hands-free), `recording`, `sending`, `working`, `speaking`, `blocked` or `reconnecting`. `message` is a problem to show, also after the call ended.

## What the user sees

The phone button in the conversation's header, on an agent's conversation. During a call `#call` has one of three faces (`data-face`): `panel` in the composer's place, `bar` over the composer while typing, `island` over a pane or a terminal. The page's own voices, the voice island and the composer's microphone are off until it ends.

## Pairing

The app's web view is a browser like any other to AimerOS: the first time, it shows the pairing page, and the key is kept as a cookie in the web view's default data store, which lasts between launches. The app needs no code of its own for it. The app's call server is a program on AimerOS's machine and sends that machine's key (`docs/internals.md`, "Pairing").

## What the page cannot do in the app

Known limits of the page inside the app's web view, as the app is today. They matter to a plugin's view that uses the device (`docs/plugins.md`, "Device permissions"); Safari has none of them.

- **No position.** The app does not declare the use of the location to iOS (`NSLocationWhenInUseUsageDescription`), so `navigator.geolocation` in its web view gives none, and `A.position` in a view reports an error. A map plugin opens, but cannot show where this phone is.
- **The screen may go dark.** The app does not hold the screen on (`isIdleTimerDisabled`), and whether its web view grants `navigator.wakeLock` is not known; a view that asks through `A.wakeLock` is told whether it is held.
- **During a call the page is mute and deaf**: the app suspends the page's audio and video and refuses it the microphone and the camera, since the call has them. `A.say` in a view answers `false` then; what must be said is said by the agent.
