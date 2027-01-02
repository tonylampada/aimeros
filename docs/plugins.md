# Plugins

A plugin is a folder that adds to AimerOS: views that open as panes, routes on the server, verbs of the `aimeros` command, and notes for agents. AimerOS stays small; a GitHub view, a board game or a dashboard is a plugin.

This page is the whole contract. An agent can follow it to build one ("make me a chess plugin"): read "Build one" and copy `plugins/examples/hello`.

## Where plugins live, and when they run

| Folder | What |
|---|---|
| `plugins/<id>/` in the AimerOS repository | Built in. Ships with AimerOS. |
| `plugins/examples/<id>/` | Examples for this guide. |
| `~/.aimeros/plugins/<id>/` | Yours. `AIMEROS_PLUGINS` names another folder. |

- A plugin is **off until the user turns it on** in **Settings → Plugins**. That section is a list of every plugin found, one line each: its name, what it does, whether it is on, and the switch. The ones that are on come first. A line opens that plugin's page: its status, a form for its settings, its commands, its views and its folder. While a plugin is off its settings are shown but cannot be changed. Nobody else can turn one on: not an agent, not the CLI.
- While it is off, nothing of it runs: its backend is not loaded, its routes and view files answer 404, its verbs are refused.
- Nothing is downloaded or installed. A plugin is the files in its folder, and it has no dependencies of its own to fetch: a backend uses Node's standard library and the programs on the machine.
- What is on, and each plugin's settings, are kept in the server's state (`state.jsonl`), so they survive a restart and are the same on every device.
- If a built-in plugin and one of yours have the same id, the built-in wins and yours is listed with an error.

## Trust

Read this before enabling a plugin you did not write.

- **A backend is code that runs inside the AimerOS server, as you.** It can read your files and run programs. An enabled plugin with a backend is as trusted as any program you start. Settings → Plugins asks before it enables one of your own plugins that has a backend.
- **A view is boxed in.** It runs in a sandboxed iframe with an origin of its own: it cannot read the app's page, its storage or cookies, and it cannot call the app's API. It reaches AimerOS only through the bridge below, and the app answers each call for the plugin the pane belongs to: a view cannot call another plugin's routes or name another plugin's files.
- **A view of a file reads and writes that one file**, and nothing else on disk. Which file it is bound to is said by whoever opens the pane: the user, an agent, the CLI or the plugin's backend. A view cannot open a view of a file itself.
- **A view uses nothing of the device it did not ask for.** No camera, no microphone, no location, no motion sensors, unless its manifest names it under the view's `permissions` and AimerOS knows the name. Today: `motion`, `geolocation`, `wake-lock`, `speech`, `camera` and `clipboard` (see "Device permissions"). Settings → Plugins says what each view asked for.
- A view can still load things from the internet and open links, like any web page. It can put text in your composer, and it can send a message to the agent only after you confirm it in a dialog.
- **Routes** of a plugin sit behind the same access as the rest of AimerOS: only a paired device reaches them, and a page of another site cannot write through them. A view reaches its own plugin's routes and files by the signature in its address (see "Addresses"), and nothing else.
- **A backend can type into an agent's conversation** (`ctx.tell`): one line, sent as if the user had typed it. Only into a terminal an agent runs in, and only the agent that called the plugin's verb or opened one of its panes; never into a shell, never over a dialog. A view cannot do it by itself: it asks its backend's route, or uses `A.notifyAgent`, which asks the user first.
- **A backend can send you a notification** (`ctx.notify`): a push to your devices, like `aimeros notify`. A muted space stays quiet.
- **Secrets** stay on the server. A setting marked `"secret": true` is never sent to a browser; the backend reads it. Prefer a credential the machine already has (the GitHub plugin runs the logged-in `gh` and never sees a token).

## The folder

```
~/.aimeros/plugins/chess/
  plugin.json        the manifest (required)
  views/             the pages a pane can show; only this folder is served to the browser
    board.html
    board.js
  backend.js         optional: routes and CLI verbs
  lib/, vendor/      optional: more code of the backend's (`require('./lib/game')`), a library copied in with its licence
  SKILL.md           optional: notes for agents
```

## `plugin.json`

```json
{
  "id": "chess",
  "name": "Chess",
  "version": "0.1.0",
  "description": "A chess board in a pane: you move, the agent answers.",
  "help": "SETUP.md",
  "settings": {
    "side": { "type": "select", "label": "You play", "options": ["white", "black"], "default": "white" }
  },
  "contributes": {
    "views": {
      "board": { "title": "Chess", "icon": "shapes", "file": true, "description": "A game kept in a file" }
    },
    "links": [{ "match": "https://chess.example/game/:id/*", "view": "game", "params": { "id": ":id" } }],
    "backend": "backend.js",
    "cli": { "verbs": { "play": { "view": "board", "args": ["file"], "description": "Open a game file as a board" } } },
    "skill": "SKILL.md"
  }
}
```

| Key | Meaning |
|---|---|
| `id` | Required. 2 to 32 of `a-z 0-9 -`, starting with a letter. **The folder has the same name.** |
| `name`, `version`, `description` | Shown in Settings → Plugins and in `aimeros plugins`. |
| `icon` | One of the app's icons (the list under `contributes.views`), beside the name in Settings → Plugins. |
| `help` | A Markdown file in the folder (`.md`) that says how to set the plugin up: where to get a key, what to install. Settings → Plugins shows it on the plugin's page under "How to set this up", folded, before the plugin is on too. See "Setup notes". |
| `settings` | A form for Settings → Plugins. Each key is a field: `type` (`string`, `number`, `boolean` or `select`), `label`, `description`, `default`, `placeholder`; `options` for a select (values, or `{ "value", "label" }`); `secret: true` on a string that must not reach a browser; `readonly: true` on a setting that is shown and cannot be changed. A select may be `dynamic: true` (its choices come from the backend) and may have `custom` (one more choice, which takes a value the user types): see "A select the backend fills". |
| `contributes.views` | The panes. Each key is a view's name (`a-z 0-9 -`). `title`; `entry`: its page inside `views/` (default `<name>.html`); `icon`: one of the app's (`file`, `code`, `chat`, `branch`, `globe`, `folder`, `shapes`, `chart`, `clock`, `radar`, `search`, `edit`, `tool`, `plug`, `puzzle`, …); `description`; `launcher: true` puts a tile for it among the new-pane choices; `file: true` binds the pane to a file (see "A view of a file"); `permissions`: what the view may use of the device, by name (see "Device permissions"). |
| `contributes.links` | Web addresses that are one of the plugin's views: a click on one opens the view in a pane. See "Links". |
| `contributes.backend` | A Node module inside the folder. See "The backend". |
| `contributes.cli` | `command`: the word after `aimeros` (default: the id; not one of aimeros's own commands). `verbs`: each has `description`, and either `view` (+ `args`: the names its words take as the view's params) or is answered by the backend's `cli()`. `usage` overrides the line shown in help. |
| `contributes.skill` | A Markdown file for agents: when to use the plugin and its commands. `aimeros plugins skill <id>` prints it, and `aimeros skill install` makes it a skill of the agent's own. See "The skill". |

A manifest that does not hold is listed in Settings → Plugins with what is wrong, and cannot be enabled. AimerOS reads `plugin.json` again each time the list is shown, so fix it and look again.

### Setup notes

A plugin that needs something from the user before it works (a token, a program, an account) says how in a Markdown file named by `"help"`, and not in chat: the steps are where the field is. Settings → Plugins shows the file on the plugin's page, right under its status, as a folded "How to set this up".

- Plain Markdown: headings, numbered steps, tables, links (they open in the browser), code. **A fenced block gets a Copy button**, so put what the user must paste somewhere (a manifest, a command) in one block of its own.
- No images, forms or HTML of your own: the page keeps the text and drops the rest.
- Write it for someone who has never seen the other site: name each button as it is labelled, say which of several tokens is the right one, and what goes wrong when a step is skipped.
- It is read while the plugin is off, so it must not depend on the backend. What is wrong *now* (no token, a refused one, a missing scope) is the job of `exports.status`, which shows just above it.
- `GET /api/plugin/help?id=<id>` is what the page asks: `{ id, text }`, or 404 when the plugin has none.

## A view

A view is an HTML page in `views/`. Pages, scripts, styles and images beside it load by relative path, and must: see "Addresses" below. Start from this:

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chess</title>
<link rel="stylesheet" href="/assets/aimeros-plugin.css">
</head>
<body>
<h1 id="line">…</h1>
<script src="/assets/aimeros-plugin.js"></script>
<script>
(async () => {
  const A = window.aimeros;
  const { params, settings, space } = await A.ready;
  document.getElementById('line').textContent = (await A.get('/greet', { name: params.name })).line;
})();
</script>
</body>
</html>
```

`/assets/aimeros-plugin.js` is the bridge, `window.aimeros`:

| Call | What it does |
|---|---|
| `await A.ready` | Resolves once the app answered, with `{ plugin, view, params, settings, theme, textScale, space, pane, phone, visible, link }`. The same values stay current on `A.params`, `A.settings`, … |
| `A.params` | The pane target's query, as strings: `plugin:chess/board?game=7` → `{ game: "7" }`. |
| `A.settings` | The plugin's settings, without the secret ones. |
| `A.theme` | `{ key, name, light, vars, ansi }`. The bridge already sets `vars` on `:root`; `ansi` is the theme's 16 terminal colours, for a view that colours code. The theme is the space's, and light or dark is the app's: a view has no theme switch of its own. |
| `A.textScale` | The text size the user chose on this device (Settings → Appearance): `1` is the default, from `0.8` to `1.6`. The bridge already sets it on `:root` as `--ts`; see the rule on text sizes below. |
| `A.link` | The web address that opened this pane, when a link did (see "Links"), else `null`. |
| `A.space`, `A.pane` | `{ id, name, folder }` and `{ id, title, file }`. |
| `A.conv` | The conversation on screen beside the pane, when it is one of this pane's space: `{ terminal, title }`, else `null`. It is who the user is talking to now; a view sends `A.conv.terminal` to its backend to tell *that* agent (see "Telling the agent"). |
| `A.phone`, `A.visible` | Whether the app is in its phone layout; whether this pane is the one showing. |
| `A.on(name, fn)` | `theme`, `textScale` (the number; `--ts` is already set when it arrives, so a view that measures text measures again here), `settings`, `visible` (stop timers while hidden), `file` (the bound file changed on disk), `link` (`{ url }`: a link to this pane was clicked while it was open), `conv` (the user went to another conversation: `A.conv` changed). Returns a function that removes the listener. |
| `await A.get(path, query)` | `GET /api/plugins/<id><path>` on the plugin's own backend → the JSON. Throws an `Error` with `.status` on a refusal. |
| `await A.post(path, body)` | The same with `POST`. |
| `await A.fetch(path, { method, body })` | `GET`, `POST`, `PUT`, `PATCH` or `DELETE` → `{ ok, status, data }`; does not throw on a refusal. |
| `A.stream(path, body, fn)` | A route that keeps talking: `POST /api/plugins/<id><path>` with the body, answered by the backend's `ctx.stream(res)`; each thing it sends comes to `fn` as it is sent. → `{ close(), done }`: `close()` ends it, `done` resolves when it is over with `{ ok, status, error }` and never rejects. See "A stream". |
| `await A.openPane(view, params, { title, background })` | Opens another view of this plugin as a pane, or a web page when `view` is an `http(s)` address. |
| `await A.openLink(url)` | Opens a web address the way the app does: as a pane when a plugin that is on takes it → `true`; else nothing happened → `false`, and the view opens it itself (`window.open`). |
| `A.setPane({ title, link, params })` | Names this pane's handle; `link` is where "open in the browser" leads. `params` says what the pane shows now (a search, a filter, a tab): the pane's target becomes this view with them, the frame stays as it is, `A.params` follows, and a page loaded again starts the view there. Refused when another pane of the space already shows that, and for a view of a file. |
| `A.url(path)` | The address of one of this plugin's routes, for what the view asks for by itself: `<img src>`, a link, a download, a map's tiles, its own `fetch`. `A.url('/file?id=7')` is `GET /api/plugins/<id>/file?id=7`. See "Addresses". Works before `A.ready`. |
| `A.toast(text)` | A short notice in the app. |
| `await A.store.get(key)`, `A.store.set(key, value)` | Small values kept in this browser, per plugin (a view has no `localStorage` of its own). |
| `await A.file.read()`, `A.file.write(text, version)` | A view of a file. See below. |
| `await A.position.start({ highAccuracy })`, `A.position.stop()` | The device's position, read by the app's page and handed to the view as `position` events (`{ lat, lon, accuracy, heading, speed, altitude, at }`; what the device does not say is `null`) while this pane is the one showing; `positionError` says `{ code: 'denied' \| 'unavailable' \| 'timeout' }`. Needs `geolocation`. See "Device permissions". In the iPhone app the reading goes on with the screen locked, for the backend: see "The position behind the screen". |
| `await A.wakeLock.request()`, `A.wakeLock.release()` | The screen stays on while this pane is showing → `true` when it is held now. A `wakeLock` event says when that changes. Needs `wake-lock`. |
| `await A.say(text)` | Reads a short line aloud in the app's own voice (the space's) → `false` when it will not be heard, as during a call. Needs `speech`. |
| `await A.camera.start({ facing, size, every, quality })`, `A.camera.stop()` | The device's camera, opened by the app's page and handed to the view as still pictures: a `frame` event `{ jpeg, width, height, at }` every `every` ms while this pane is the one showing → `true` when it is open now. A `camera` event says when that changes; `cameraError` says `{ code: 'denied' \| 'unavailable' }`. Needs `camera`. See "Device permissions". |
| `await A.clipboard.read()` | The text on the device's clipboard, read by the app's page → a string. Call it from the press that asks for it. Throws when the browser or the user refuses (`.status` 403) or the browser gives a page no clipboard (501). Needs `clipboard`. |
| `A.refFor = (el) => …` | Yours to set: what a thing in the view is, when the user points at it. See "What the user points at". |
| `A.sendToConversation(text)` | Puts text in the composer of the open conversation. The user sends it. |
| `await A.notifyAgent(text)` | Sends text to the agent after the user confirmed in a dialog → `true` or `false`. |

Rules for a view that feels part of the app:

- **Colours are the theme's.** Use the CSS variables, not a literal colour: `--bg`, `--bg-2`, `--surface`, `--surface-2`, `--surface-3`, `--fg`, `--fg-2`, `--fg-3`, `--hi`, `--acc`, `--acc-ink`, `--acc-soft`, `--acc-line`, `--ok`, `--warn`, `--bad`, `--line`, `--line-2`. They change when the user changes theme, with no reload. The one exception is a thing that has its colour by nature (a chess piece is black or white in every theme): keep that literal, and mix what surrounds it from the variables (`color-mix(in oklab, var(--acc) 15%, #f1eee4)`), so it reads in a light theme and in a dark one.
- **Text sizes follow the user's.** Write a size of text as `font-size: calc(13px * var(--ts, 1))`, never a bare `13px`: `--ts` is the user's text size, and it changes with no reload. `/assets/aimeros-plugin.css` already does it for everything it styles, so a view that sets no size of its own follows for free. Scale what holds text with it (a column of line numbers, a `line-height` in px); leave icons, borders and touch targets alone. Check the view at 160% on a 360 px pane: text wraps, nothing scrolls sideways. A canvas or a terminal reads `A.textScale`.
- `/assets/aimeros-plugin.css` gives the base: the app's font, headings, links, `button`, `button.pri` and `button.bad`, inputs, `code` and `pre`, and `.card`, `.row`, `.pill` (`.ok`, `.warn`, `.bad`, `.acc`), `.dim`.
- **A pane is narrow, and on a phone it is the whole screen.** Lay out for 360 px first. Nothing scrolls sideways; touch targets are at least 36 px; nothing depends on hover.
- The page is sandboxed: no `localStorage`, no cookies, no `fetch` to `/api`. Use `A.store` and `A.get`, and `A.url()` for what the page loads by itself. A `<form>` works; `alert`, `confirm` and `prompt` work.
- A pane can be opened twice (two devices, two spaces). Keep what matters in the backend or in a file, not in the page.

### Addresses

AimerOS opens only for paired devices, and a view's frame is sandboxed: it has an origin of its own and sends no cookie. So the frame is opened at an address that starts with a signature AimerOS made for this device and this plugin:

```
/v/<signature>/plugins/<id>/<your page>
```

The signature opens this plugin's view files and this plugin's routes, and nothing else: not another plugin's, not the app's. It holds while the device is paired. What follows from it:

- **A file beside the page: a relative address.** `<script src="board.js">`, `<img src="img/piece.svg">`, `import './lib.js'`, `url(font.woff2)` in a stylesheet. A relative address keeps the signature. `/plugins/<id>/board.js` written out in full does not, and is refused.
- **A route of the plugin, asked for by the view itself: `A.url()`.** An `<img>`, a link the user opens in a new tab, a tile layer, a `fetch`:

  ```js
  img.src = A.url('/thumb?id=7');                          // GET /api/plugins/<id>/thumb?id=7
  const tiles = `${A.url('/tile')}/{z}/{x}/{y}.png`;
  ```

  `/api/plugins/<id>/thumb` written out in full is refused. `A.url('/api/plugins/<id>/thumb')` and `A.url('/plugins/<id>/x.js')` are accepted too, for code that had the whole path.
- **`A.get`, `A.post`, `A.fetch` and `A.stream` need nothing**: the app's page makes those requests for the view.
- **The bridge and its stylesheet stay absolute**: `/assets/aimeros-plugin.js`, `/assets/aimeros-plugin.css` and `/inter.woff2` are open to any frame.
- **Do not send the address anywhere.** It is this device's way into this plugin. Views are served with `Referrer-Policy: no-referrer`, so another site a view loads from does not see it.

## Device permissions

A view's frame gets nothing of the device by default. A view that needs something asks for it by name in the manifest, and only what is listed is given:

```json
"views": { "fly": { "title": "Fly", "launcher": true, "permissions": ["motion"] } }
```

| Name | What the view may do | What the frame gets |
|---|---|---|
| `motion` | Read the tilt of the device: `deviceorientation` and `devicemotion` events. | `allow="accelerometer *; gyroscope *; magnetometer *"` |
| `geolocation` | Know where the device is: `A.position.start()` and the `position` events. | `allow="geolocation *"`, and the bridge's `A.position` |
| `wake-lock` | Keep the screen on while its pane shows: `A.wakeLock.request()`. | `allow="screen-wake-lock *"`, and the bridge's `A.wakeLock` |
| `speech` | Say a line aloud in the app's voice: `A.say(text)`. | Nothing on the frame; the bridge's `A.say` |
| `camera` | See through the device's camera, as still pictures: `A.camera.start()` and the `frame` events. | Nothing on the frame; the bridge's `A.camera` |
| `clipboard` | Read the text on the device's clipboard when the user has just pressed something: `A.clipboard.read()`. | Nothing on the frame; the bridge's `A.clipboard` |

- A name AimerOS does not know is an error in Settings → Plugins, and the view is not offered. There is no way to ask for "everything".
- The page in Settings → Plugins shows it beside the view ("Reads the device's tilt", "Sees through the device's camera"), before the plugin is turned on.
- The browser still has the last word. On an iPhone the view must call `DeviceOrientationEvent.requestPermission()` from a tap, and the person answers once; do it on the button that starts the thing (a "Begin"), never on load. Where the call does not exist (Android, a desktop) the events just arrive, or never do: treat silence as "no sensor" and keep another way to steer.
- The allowance is `*` because a view's origin is opaque (the sandbox) and no list of origins matches an opaque one. It follows the frame, so a view that sends its own frame to another site hands that site the same sensors: do not navigate the frame away.
- A reading is in the device's axes, not the screen's: turn it by `screen.orientation.angle` (`plugins/fly/views/tilt.js` does, and measures a lean from a neutral hold).

### The position, the screen and the voice come through the app

A view's frame has an opaque origin, and no browser promises a permission prompt, a remembered answer or a screen lock to one. So for these three the frame's `allow` is given too, but **the way that works everywhere is the bridge**: the app's own page asks the browser, once, under the app's address, and passes the result to the views that asked for it.

```js
await A.position.start();                       // the browser's prompt, if it was never answered, is for the AimerOS site
A.on('position', (fix) => draw(fix));           // { lat, lon, accuracy, heading, speed, altitude, at }
A.on('positionError', ({ code }) => say(code)); // 'denied' | 'unavailable' | 'timeout'
const held = await A.wakeLock.request();        // the screen stays on while this pane shows
const heard = await A.say('In 300 metres, turn left.');
```

- **Only for a view that asked.** A call from a view without the name in its `permissions` throws: `this view did not ask for "geolocation" (views.<name>.permissions in plugin.json)`.
- **Only while its pane is the one showing.** The app keeps one `watchPosition` for all the views that asked and drops it the moment none of them is on screen (another pane in front, another space, the phone on the chat, the tab in the background); it starts again when one shows. Nothing is read for a pane nobody sees, and there is no reading in the background: a locked phone sends no position. The iPhone app is the exception, on purpose: see "The position behind the screen".
- **A fix is the device's own words.** `heading` and `speed` are `null` on most desktops and while standing still; a view that needs them works them out from two fixes.
- **The position needs HTTPS** (or `localhost`): a browser gives none to a page served over plain HTTP, and `A.position.start()` throws with status 501 when the browser has no geolocation at all.
- **The screen lock is the page's, not the view's.** It is taken when a view that asked is showing, let go when none is, and taken again when the page comes back from the background (a browser drops it then). `A.wakeLock.request()` answers `false` where the browser has none or refuses it (low battery, a power-saving mode); the `wakeLock` event says when it changes.
- **`A.say` is the app's voice, with the app's rules**: the voice and speed of the pane's space, in the app's queue, at most 400 characters. It answers `false` when nothing will be heard: during a call held by the iPhone app the page is mute, so the view should fall back to something else (for example, tell the agent, which is the one speaking then). It is for a line now and then, not for reading a page.
- **In the iPhone app** the app reads the position, not the page, and `A.position` is the same for the view: see the next section.

### The position behind the screen

A page stops when the phone's screen locks, and a browser gives a hidden page no position. So in a browser a map knows where the phone is only while it is looked at. The iPhone app does better (`docs/native-shell.md`, "The position"): when a view calls `A.position.start()` there, the app itself reads the position, and goes on reading it with the screen locked or another app in front. A view needs no change for it:

- **The view** hears `position` events as in a browser, while its pane is the one showing. It hears nothing while it is hidden, and nothing at all while the screen is locked: its page is frozen then.
- **The backend** is what gets the position behind the screen. The app posts each fix to AimerOS (one a second at most, the latest only), and AimerOS hands it to the backend of the plugin whose view asked, as a call to `exports.position`:

  ```js
  // position(fix, ctx): a fix the iPhone app sent, because a view of this plugin asked for the position on that
  // phone. fix: { lat, lon, accuracy, heading, speed, altitude, at, device: { id, name } }; what the phone did not
  // say is null. Return false when the plugin has no use for the next one: see "When it stops".
  exports.position = (fix, ctx) => {
    latest = fix;                 // in memory. Never write a position to a file or to the log.
    return following();           // false: nobody is being guided, so the phone may stop reading
  };
  ```

  So what must happen while nobody looks (a turn told to the agent, an arrival) is the backend's to do, from these fixes, and not the view's. It may return a promise.
- **Only a plugin that may.** A fix goes to the plugins whose views asked on that phone, and of those only to one that is on, has a view with `geolocation` in its `permissions`, and exports `position`. AimerOS keeps no fix itself: none is stored, written to disk or logged.
- **When it stops.** The phone stops reading when the view says so (`A.position.stop()`), when its pane is closed or its plugin turned off, and when the user takes the permission away. Behind the screen it also stops as soon as no backend wants the position: every `exports.position` that was called returned `false`. And it stops by itself 8 hours after the page last asked, whatever the backends say, so a pane somebody forgot does not empty the battery. With the app in front it reads for as long as a view wants it, as a browser does. It starts again when the app is in front and a view still wants it; a backend cannot start it, and nothing can while the phone is locked. So return `false` only when you really are done, and say so to whoever relies on it.
- **A view that also posts the fixes it hears to its backend** (a map that works in a browser too) gets the same position twice while its pane shows in the app: let the backend prefer the app's while it is fresh.
- Anywhere else (a browser, a phone's Safari, the Home Screen icon) there is no app: `exports.position` is never called, and the position is the view's while its pane shows.

### The camera comes through the app too

A view never holds the camera. The app's page opens it, draws a still picture from it every so often, and hands that picture to the view. So the camera is open only while the app says so, and the view gets pictures, not a film and never sound.

```js
const on = await A.camera.start({ facing: 'environment', size: 1280, every: 1000 });   // from a tap: the user turns it on
A.on('frame', ({ jpeg, width, height, at }) => { img.src = jpeg; });   // a data: address of a JPEG, taken at `at`
A.on('camera', (on) => light(on));               // open now, or not (the pane went behind another)
A.on('cameraError', ({ code }) => say(code));    // 'denied' | 'unavailable': it is off, ask again from a tap
await A.camera.stop();
```

- **Only for a view that asked**, like the rest: `this view did not ask for "camera" (views.<name>.permissions in plugin.json)`.
- **Start it from something the user pressed, and show that it is on.** Nothing in AimerOS turns a camera on by itself, and a view should not either: a button, off each time the view loads, with a mark that stays on screen while pictures are taken. The browser shows its own camera mark too.
- **Only while its pane is the one showing.** With another pane in front, another space, the phone on the chat or the page in the background, the camera is closed (the device's camera light goes out), and the view hears `camera` → `false`. It opens again by itself when the pane shows, for a view that has not called `A.camera.stop()`.
- **`facing`**: `'environment'` (the rear camera, the default) or `'user'`. A device with one camera gives that one.
- **`size`** is the picture's longer side in pixels, 160 to 1920 (default 1280); **`every`** is the time between two pictures, 250 ms at least (default 1000); **`quality`** is the JPEG's, 0.3 to 0.95 (default 0.7). A picture is at most 700 KB as a `data:` address, so it fits in what a view may post to its own route (`A.post`, 1 MB of JSON); the quality is lowered to make it fit.
- **A picture is of now, or it is not sent.** `at` is when it was taken. When the camera gives nothing new (the page's videos are held still, as the iPhone app does during a call on a phone whose browser cannot take a picture straight from the camera), no `frame` comes: a view that needs "now" looks at `at`.
- **A refusal throws** from `A.camera.start()`: status 403 when the user or the browser said no, 503 when there is no camera to open, 501 when the browser has none to give (a page served over plain HTTP gets none). It is not remembered: the next call asks the device again.
- **What the view does with a picture is the plugin's to answer for.** Keep the latest one only, where the user expects it, and say so in the plugin's notes. The GPS plugin's camera button is the model: the picture goes to the plugin's backend when an agent asks to look, replaces the one before, and is deleted when the camera goes off.

### The clipboard comes through the app too

A browser gives a sandboxed frame no clipboard to read. The app's page reads it for a view that asked, and hands over the text.

```js
pasteButton.onclick = async () => {
  try { use(await A.clipboard.read()); }        // the browser's question, the first time, is for the AimerOS site
  catch { openAFieldToPasteInto(); }             // refused, or no clipboard: the user pastes by hand
};
```

- **Only for a view that asked**, like the rest: `this view did not ask for "clipboard" (views.<name>.permissions in plugin.json)`.
- **Only from a press, and only while its pane is the one showing.** The page refuses a read when the user has not just pressed something (status 403), so a view cannot look at the clipboard at a time of its choosing. Call it straight from the button's handler.
- **It is text, and it may be a password.** The page keeps none of it and writes none of it anywhere. The view should do the same. Send it where the user meant it to go, and put it in no log, toast, store or pane state.
- **Always have another way.** A browser that gives the clipboard only to the page the press was made in refuses the read (403). Chrome counts a press in the frame as one for the page; Safari and the iPhone app were not tried, so expect a refusal there. Over plain HTTP a browser has no clipboard for a page at all (501). A user can also say no. The Browser plugin's pane opens a box for the system's own paste then (`plugins/browser/views/live.js`).

## What the user points at

The address line of every pane has a target (◎). The user turns it on and points at a thing in the pane, with a mouse (the outline follows the pointer, a click picks) or a finger (drag to aim, let go, then Use), and a reference to that thing lands in the chat's composer. The agent receives it at the end of the message as one line:

```html
<pane-ref pane="PR #482" src="plugin:github/pr?n=482&repo=kestrel-labs/courier" kind="diff line" label="PR #482 · src/queue/retry.ts · line 12 (+)" url="https://github.com/…/pull/482/files#diff-…R12">const delay = backoffDelay(policy, attempt);</pane-ref>
```

A view gets this with nothing to do: AimerOS adds the picker to the page it serves, and with no word from the view the reference is the block of text under the pointer (`kind="paragraph"`, `"list item"`, `"table row"`, `"button"`…, and the headings above it in `at`). That is rarely enough in a view: "list item · Retry with backoff" does not say which pull request. So **say what your things are**. A description has four fields, all optional:

| Field | What it is |
|---|---|
| `kind` | What sort of thing: `"diff line"`, `"check"`, `"square"`. Default `"item"`. |
| `label` | One line that reads on its own, away from the screen: `"PR #482 · src/queue/retry.ts · line 12 (+)"`. It is what the user sees on the chip and what the agent reads first. Up to 200 characters. |
| `text` | The words of the thing: the line of code, the comment. Default: the element's own text. Up to 600 characters, on one line. |
| `url` | Its address on the web, `http(s)` only: the agent can open it, or use it with a CLI. |

Two ways to give it, and they mix:

- **Mark the element.** `data-aimeros-ref` holds the description as JSON, or just the label as plain text. A pointer anywhere inside the element picks it, and the outline is drawn around it. Right for a handful of things you draw anyway.

  ```html
  <li data-aimeros-ref='{"kind":"boat","label":"Harbour · berth 4 · Skiff","url":"https://harbour.example/boats/skiff"}'><b>Skiff</b> berth 4</li>
  <li data-aimeros-ref="Harbour · berth 9 · Ketch">Ketch</li>
  ```

- **Answer for the element.** Set `A.refFor` to a function. It is called with the element under the pointer (the innermost one: a `<span>` in a line, a `<path>` in an SVG) and returns a description, with `el` for the element to outline, or nothing when it has no idea. Right for thousands of things (the lines of a diff) and for what is not in the markup (a square of a board, from the game's state). It runs on every move of the pointer: look things up, do not fetch.

  ```js
  A.refFor = (el) => {
    const line = el.closest('.line[data-n]');
    return line ? { el: line, kind: 'log line', label: `Build 31 · line ${line.dataset.n}`, text: line.textContent } : null;
  };
  ```

`A.refFor` is asked first, then the nearest ancestor with `data-aimeros-ref`, then the block of text. `src` in the reference is the pane's target (`plugin:<id>/<view>?…`), or the file of a view of a file. While the target is on, clicks and touches do not reach the view. An html page in a pane (not a plugin) can mark elements the same way.

Write a label for someone who cannot see the pane: name the whole path to the thing (which pull request, which file, which line), not "this row". The GitHub plugin's are in `plugins/github/views/lib.js` (`point`), and its `A.refFor` in `app.js`.

## A view of a file

The pattern for a game, a board, a tool: **the pane shows a file, and the agent edits the file.** It is how Excalidraw diagrams work in AimerOS. The file is the whole state, so the user and the agent work on the same thing with no protocol between them: the user moves a piece in the pane and the view writes the file; the agent reads the file, edits it, and the open view takes the change.

Mark the view `"file": true`. Its pane is then opened for a file:

```sh
aimeros chess play game.json                 # with the verb above; a relative path is the caller's
aimeros pane open "plugin:chess/board?file=/home/you/games/game.json"
```

A file that does not exist is made empty. In the view:

```js
const A = window.aimeros;
await A.ready;                                 // A.pane.file is the path
let version;
async function load() {
  const f = await A.file.read();               // { text, version, editable }
  version = f.version;
  draw(f.text ? JSON.parse(f.text) : newGame());
}
async function save(game) {
  try { ({ version } = await A.file.write(JSON.stringify(game, null, 2) + '\n', version)); }
  catch (e) {
    if (e.status !== 409) throw e;             // 409: the file changed since we read it
    await load();                              // take what is on disk, then let the user move again
  }
}
A.on('file', load);                            // someone else wrote the file
load();
```

- `A.openPane` refuses a `file: true` view. To let the user pick or start a game from a view, give the plugin a backend route that calls `ctx.openPane({ space }, 'board', { file })` with the `A.space.id` the view sent, or tell them the command.
- `version` is a hash of the bytes. Pass the one you read: a write on top of someone else's change is refused with 409, never silently lost.
- Keep the file readable and small (JSON, one move per line, Markdown). The agent edits it with its ordinary file tools.
- Say in `SKILL.md` what the file holds and what the agent may change. That file is the agent's whole knowledge of your format.
- `plugins/examples/hello/views/counter.html` is this pattern in 40 lines.

**When the file has rules** (a game: only legal moves, whose turn it is), let the backend be its only writer. The view sends the move to a route with the file's path (`A.post('/move', { file: A.pane.file, from, to })`), the agent sends its move with a verb (`aimeros chess move game.pgn Nf3`), and both go through the same check. The view draws what `GET /game?file=…` returns and asks again on the `file` event; it never calls `A.file.write`. A route that takes a path takes it from anyone who can open the app, so check it: absolute, the extension you expect, a file that already is one of yours or is empty. Tell the agent in `SKILL.md` not to edit the file by hand.

## The backend

Optional. A CommonJS module, loaded with `require` when the plugin is enabled and let go when it is turned off.

```js
// routes(router, ctx): mounted at /api/plugins/<id>/
exports.routes = (router, ctx) => {
  router.get('/games/:id', async ({ params, query }) => {
    const r = await ctx.exec('git', ['log', '-1', '--format=%s'], { cwd: ctx.dir });
    if (r.code !== 0) throw ctx.fail(502, r.stderr.trim());
    return { id: params.id, last: r.stdout.trim() };
  });
  router.post('/games', ({ body }) => ({ made: body.name }));
};

// cli(verb, { args, cwd, who }, ctx): what `aimeros <command> <verb> …` does. It may be async.
exports.cli = (verb, { args }) => {
  if (verb === 'play') return { open: { view: 'board', params: { file: args[0] }, title: 'Chess' }, out: 'your move' };
};

// status(ctx): one line for Settings → Plugins: { ok, text, detail? }. When not ok, `title` and `detail` say what
// is wrong and `hint` is the command that fixes it (shown with Copy and "Open a terminal"), or a web address.
exports.status = async (ctx) => ({ ok: true, text: 'Ready' });

// options(key, ctx): the choices of a `dynamic` select, asked each time Settings shows it: [{ value, label }].
exports.options = (key, ctx) => (key === 'board' ? boards().map((b) => ({ value: b.id, label: b.name })) : null);

// position(fix, ctx): the user's position, from the iPhone app, while a view of this plugin wants it there.
// Return false when the next one is not needed. See "The position behind the screen".
exports.position = (fix, ctx) => {};

// configured(ctx): a setting was changed. For a backend that holds something a setting decides (a connection,
// a program it started): act on it now. Most backends just read ctx.settings() at their next call.
exports.configured = (ctx) => {};

// dispose(ctx): the plugin was turned off or reloaded. Stop timers, close what you opened.
exports.dispose = () => {};
```

- **Routes.** `router.get`, `post`, `put`, `patch`, `delete`. A path part `:name` takes one segment; a last `*` takes the rest (`params['*']`). The handler gets `{ query, body, params, url, req, res }` and returns what to send as JSON. `throw ctx.fail(status, message)` is a refusal: the view sees `{ error: message }` with that status. A `GET` must not change anything.
- **`ctx`**

| | |
|---|---|
| `ctx.id`, `ctx.dir` | The plugin's id and folder. |
| `ctx.settings()` | The settings now, defaults filled in, secrets included. Call it each time; do not keep the result. |
| `ctx.dataDir` | A folder of the plugin's own in the server's state, made on first use. Keep caches and small data here, not in the plugin's folder. |
| `ctx.log.info / warn / error` | To the server's log, with the plugin's name. Never log a credential. |
| `await ctx.exec(cmd, args, { cwd, timeout, input, env })` | Runs a program with its arguments, never a shell → `{ code, stdout, stderr }`. It rejects when the program is not there (`.code === 'ENOENT'`) or ran past `timeout` (default 30 s). |
| `ctx.fail(status, message)` | An error to throw. |
| `ctx.spaceFor(who)` | The space of a caller (`who` is what `cli()` gets) → `{ id, name, folder, … }`. |
| `await ctx.openPane(who, view, params, { title, background })` | Opens one of the plugin's views in the caller's space → `{ id, existed }`, the pane. `who` is what `cli()` gets, or `{ space: <id> }` (a view sends its `A.space.id`). |
| `await ctx.agent(who)` | The agent behind a caller → `{ terminal, name, title, agent, status }` (`name`: "Claude Code"; `title`: the conversation's; `agent`: `claude-code`, `codex`, `antigravity`…; `status`: `idle`, `working`, `blocked` or `null`), or `null` when there is none. `who` is what `cli()` gets (`{ terminal }`), or `{ pane: <id> }`: one of this plugin's panes, which stands for the agent that opened it. |
| `await ctx.tell(who, text)` | Types the text into that agent's conversation and sends it → the agent, as `ctx.agent` gives it. See "Telling the agent". |
| `ctx.stream(res)` | Answers the request as a stream of messages for the view's `A.stream` → `{ send(data), pending, closed, onClose(fn), close() }`. See "A stream". |
| `await ctx.notify({ title, body, space, url })` | A push notification to the user's devices ([notifications.md](notifications.md)), the way `aimeros notify` sends one → `{ sent, … }`. `space` (an id) names the space it is about: a tap goes there, and a muted space sends nothing. It rejects with 404 when that space is gone. For what happens while nobody is looking (a reply arrived, a build ended); never for what the user just did themselves. |

- **`cli()`** returns `{ open: { view, params, title } }` to open a view in the caller's space, `{ out }` to print a line or lines, both, or nothing to let the manifest's verb do its default (its words become the params named in `args`). It may return a promise. `cwd` is where the command ran; `who` is the caller: `{ terminal }` (the terminal the command ran in, when it ran in one) and `{ space }` when `--space` named one. Throw `ctx.fail(400, 'aimeros chess play <file>')` for wrong words: the command prints the message (it may have several lines) and exits 1, which is how an agent learns to try again.
- **After you change a backend**, run `aimeros plugins reload <id>` (or Reload in Settings → Plugins): the module is read again. A view file needs nothing: reload the pane.
- A backend that throws while loading shows its error in Settings → Plugins, and the plugin's routes answer 503 until it is fixed and reloaded.
- No `npm install`: AimerOS has no dependencies to lend and a plugin folder has none. Use Node's standard library, `ctx.exec` and plain `fetch`. A library you need is copied into the folder, one file where it can be, with its licence beside it (`vendor/chess.js`, `vendor/LICENSE-chess.js.txt`), and the backend requires it by relative path. Everything the backend requires from its own folder is read again on a reload. Only `views/` reaches the browser: a library the page needs sits there.

### A stream

For what a view must hear as it happens, many times a second or once an hour: a picture that changes, a log that grows, a job's progress. A view cannot open a connection of its own (it reaches nothing but the bridge), so the app holds one for it.

```js
// backend.js
router.post('/log', ({ body, req, res }) => {
  const s = ctx.stream(res);                        // the answer is now a stream; return nothing
  const off = tail(body.file, (line) => s.send({ line }));
  s.onClose(off);                                   // the pane was closed, hidden or reloaded
});
// the view
const s = A.stream('/log', { file: 'build.log' }, (m) => add(m.line));
A.on('visible', (v) => { if (!v) s.close(); });     // and open it again when it shows
s.done.then(({ ok, status, error }) => …);          // over: closed here, ended there, or refused (status)
```

- **It is a `POST`**, so it carries a body and the browser's `Origin`. A stream of something private checks it like any write (`if (!req.headers.origin) throw ctx.fail(403, …)`): the `aimeros` command and a script send none.
- `s.send(data)` takes anything JSON holds; the view gets the same value. On the wire it is server-sent events (`text/event-stream`), with a comment line every 20 seconds so that nothing in between takes a quiet stream for a dead one.
- **Something heavy and frequent skips when the browser is behind**: `s.pending` is how many bytes it has not taken yet. The Browser plugin sends a picture only while that is low, so a slow phone gets fewer pictures, never older ones.
- The app ends a view's streams when its frame goes away or loads again, and when the view calls `close()`. A view keeps four open at most. Each is a request the browser holds open, and over plain HTTP a browser holds only six to one server: close a stream the user is not looking at (`A.on('visible')`).
- A refusal (`throw ctx.fail(…)` before `ctx.stream`) reaches the view as `done` with that `status` and `error`.
- There is no stream the other way: what the view has to say goes by `A.post`, in order (`plugins/browser/views/live.js` keeps a line of events and sends one batch at a time).

### A select the backend fills

A setting whose choices are not known when the manifest is written (the boards of an account, the profiles on this machine) is a select marked `dynamic`:

```json
"profile": { "type": "select", "label": "Profile", "dynamic": true, "options": [{ "value": "own", "label": "A new one" }], "default": "own",
             "custom": "New profile…", "customPrompt": "A name for the new profile" }
```

- While the plugin is on, Settings asks the backend's `exports.options(key, ctx)` for the choices, each time the page is shown. It is not awaited: answer from what you have. Off, the manifest's own `options` are shown (they may be empty).
- `custom` adds one more choice with that label. Choosing it asks the user for a value (`customPrompt` is the question) and stores what they typed.
- Either way the stored value is a line of text the backend makes sense of: a `dynamic` or `custom` select takes any short line, not only a listed one. Whatever is stored is always among the choices shown, so the select never shows something else than what is set.
- `exports.configured(ctx)` is called after any setting of the plugin changed.

### Telling the agent

A view is where the user acts; the agent is in the conversation beside it. `ctx.tell` joins the two: the user does something in the pane, and the agent is told, with no "your turn" typed by anyone.

```js
// The agent ran `aimeros chess new`: cli() got it as `who`. Keep who plays this file.
exports.cli = async (verb, { args, who }, ctx) => {
  if (verb === 'new') { remember(args[0], who.terminal); return { open: { view: 'board', params: { file: args[0] } } }; }
};
// The user moved on the board: the view posted here. Write the move, then tell that agent.
exports.routes = (router, ctx) => {
  router.post('/move', async ({ body }) => {
    const san = play(body.file, body.from, body.to);
    ctx.tell({ terminal: playerOf(body.file) }, `♟ The user played ${san} (game ${body.file}). Your move: aimeros chess move ${body.file} <move>`)
      .catch((e) => ctx.log.warn(e.message));          // not awaited: see below
    return position(body.file);
  });
};
```

- **Who is told.** `{ terminal }` from `cli()`'s `who`, kept by the backend (in `ctx.dataDir`, so a restart does not lose it), or `{ pane }`: the id the view sends (`A.pane.id`), which stands for the agent whose command opened that pane. A pane the user opened has nobody behind it. For a thing the user does in a pane they opened themselves ("hand this to the agent"), the view sends `A.conv.terminal`, the conversation on screen in that space, and the backend tells `{ terminal }`: check `ctx.agent` first and say so in the view when there is nobody ("open a conversation with an agent first").
- **It is refused**, with a message to show the user, when there is no agent to tell (`409`: a shell, a conversation that ended, a pane the user opened), when the agent is showing a dialog or a menu (`409`: the user answers it first), when the pane is another plugin's (`404`), and for an empty text or one past 4000 characters (`400`).
- **It can take a while.** The line is typed the way `hc send` types it: it waits while a person has an unfinished draft in that terminal (up to a minute). An agent in the middle of a turn takes the line when the turn ends. So do not make the user's own action wait for it: answer the route, tell in the background, and give the view a way to learn how it went (a second route it awaits).
- **Write the line for an agent that knows nothing**: what happened, and the exact command to answer with. It arrives as a message of the user's, so it works with any agent, with or without the plugin's skill.
- **`ctx.agent(who)`** says who would be told without telling: use it to name the agent in the view ("waiting for Claude Code…") and to see whether it is `working`.

## The skill

`SKILL.md` is what an agent knows of the plugin: when to use it, its commands, the format of a file it may touch. An agent meets it in two ways.

- `aimeros plugins skill <id>` prints it. An agent runs that when it already suspects a plugin can help.
- **`aimeros skill install`** makes it a skill of the agent's own: beside the `aimeros` skill it writes `aimeros-<id>/SKILL.md` for each enabled plugin that has notes. The agent then finds the plugin by what the user asks for ("let's play chess"), without the user naming it. Run it again after a plugin is turned on or off, or its `SKILL.md` changes; `--dir <skills directory>` is for an agent that keeps its skills elsewhere (default `~/.claude/skills`).

Open the file with front matter that says **when to reach for the plugin**, in the user's own words; without it the manifest's `description` is used, which is written for a person choosing a plugin and matches worse.

```md
---
description: Play chess against the user on a board in a pane. Use when the user wants to play chess ("let's play chess", "vamos jogar xadrez"). Do not draw a board in text: run `aimeros chess new`.
---

# Chess

`aimeros chess new` starts a game and opens the board. …
```

## Panes and the CLI

A view's pane has a target, like a file's path or a page's URL:

```
plugin:<id>/<view>?<key>=<value>&…
```

```sh
aimeros pane open "plugin:chess/board?file=/home/you/game.json"
aimeros chess play game.json            # the plugin's own verb
aimeros plugins                         # every plugin found; commands and views of the enabled ones
aimeros plugins skill chess             # its notes for agents
aimeros plugins reload chess            # read its backend again
```

- A plugin pane is a pane like any other: it belongs to the space, stays across reloads and devices, is listed by `aimeros pane list`, and closes with `aimeros pane close`.
- Opening the same target twice switches to the pane that is open.
- A verb prints what `cli()` said, then the pane's id. `--space <s>`, `--background` and `--title <t>` work as for `aimeros pane open`.
- When the plugin is turned off, its panes stay and say so, with a way to Settings → Plugins.

## Links

A plugin can say that some web addresses are its views. While it is on, a plain click on such an address opens the view in a pane of the space, instead of leaving for the browser.

```json
"settings": { "here": { "type": "boolean", "label": "Open chess.example links here", "default": true } },
"contributes": {
  "views": { "game": { "title": "Game" } },
  "links": [
    { "match": "https://chess.example/game/:id/*", "view": "game", "params": { "id": ":id" }, "when": "here" },
    { "match": "https://{settings.host}/u/:name", "view": "player" }
  ]
}
```

| Key | Meaning |
|---|---|
| `match` | An address, `https://host/path`. A path part `:name` takes one segment; `:n(\\d+)` takes one that fits the expression (no brackets inside); a closing `/*` takes whatever follows, or nothing. `{settings.key}` is that setting's value (a host or a name: letters, digits, `.`, `-`, `_`, `~`, and a `:port`). The host matches with or without `www.`, in any case; the query and the fragment never count. |
| | A host that opens with `*.` is any host under it: `https://*.chat.example/archives/:room` takes `acme.chat.example` and `eu.acme.chat.example`, not `chat.example` itself and not `chat.example.evil.io`. For a service where each customer has a host of their own. Only the manifest can say it (a setting cannot), and the name after it has a dot (`*.com` is refused). |
| `view` | The view to open. Not a view of a file. |
| `params` | The pane's params, as text with `:name` filled in: `{ "repo": ":owner/:repo" }`. Left out, every name is a param. |
| `when` | A boolean setting: the link is taken only while it is on. Give the user this switch. |

- **The pane is named by its params, not by the address.** `…/game/7` and `…/game/7/moves#m12` are the same pane. The view gets the whole address as `A.link` when the click opened it, and as a `link` event (`{ url }`) when the pane was already open: read the rest of the path and the fragment there to land on the right place.
- **Where a click is caught:** the chat, a markdown pane, an html pane (the page in the sandbox tells the app only the address), a plugin's view (the bridge does it: a plain `<a href>` is enough), the terminal (an address on the screen is a link) and a notice.
- **What is left to the browser:** Cmd or Ctrl+click (also Shift, Alt, the middle button); an address no pattern matches; a link inside an element with `data-outside`; everything while the plugin is off or its `when` setting is. A site shown in a browser pane is not AimerOS's page, so its links are its own.
- The first pattern that matches wins, plugins in the order they were found. A pattern that cannot be read is an error in Settings → Plugins.
- **Give every view a way out**: a button that opens the address on its own site (`window.open(url, '_blank', 'noopener')`), and `A.setPane({ link })` so the pane's "open in the browser" leads there.

## Build one

1. Make the folder `~/.aimeros/plugins/<id>/` and write `plugin.json`. Start by copying `plugins/examples/hello`.
2. Write the view in `views/`. Include the stylesheet and the bridge. Use the theme's variables.
3. If the state can be a file, make it a view of a file and skip the backend.
4. Add a backend only for what a page cannot do: a credential, a program to run, data shared by all devices.
5. Write `SKILL.md`: front matter with when an agent should use the plugin, then its commands, and the format of any file it may edit.
6. Ask the user to turn it on in Settings → Plugins. You cannot do this for them. Then run `aimeros skill install`, so agents find the plugin by what the user asks for.
7. Check it: `aimeros plugins` lists it as enabled with no error; open a view (`aimeros <id> <verb>` or `aimeros pane open "plugin:<id>/<view>"`); look at it narrow and wide, and in a light theme.

When something is wrong: Settings → Plugins shows a manifest's errors and a backend's load error; the browser's console shows a view's; the server's log has what `ctx.log` wrote.

## Testing one

A plugin's rules are plain Node: keep them in a file of their own (`lib/game.js`) and test them with `node --test`, with no AimerOS.

The whole plugin is tested on AimerOS's own harness, which starts a scratch herdr-core and a server of its own (nothing of the user's is touched) and a headless Chrome (`test/e2e/harness.js` in the AimerOS repository; `test/e2e/plugin-tell.e2e.js` is a short example):

```js
const { open, PHONE } = require('/path/to/aimeros/test/e2e/harness');
const t = await open({ spaces: [{ name: 'Games', tabs: 1, argv: [process.execPath, '/path/to/standin/claude', out] }] });
fs.symlinkSync(myPluginFolder, path.join(t.pluginsDir, 'chess'));    // the server's plugins folder is t.pluginsDir
await t.api('/api/plugin/enable', { id: 'chess' });                  // a test may; an agent, on the user's server, may not
const frame = t.page.frameLocator('#view .pane.on.plugin iframe');   // the view
```

- Run the plugin's verbs as the agent would: `bin/aimeros` with `env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal }` and `cwd: t.folder`.
- **A stand-in agent** is a script whose file is named `claude` (that name is how AimerOS knows a terminal runs an agent): it reads the lines typed into it, which is what `ctx.tell` sends, and answers by running the plugin's verb. `test/fixtures/plugins/claude` only records them.
- The target: `#addr [data-target]` turns it on, a click in the frame picks, and `AM.on('pane.ref', fn)` in the page hears the reference (`test/e2e/pick-plugin.e2e.js`).
- Inside a view on an emulated phone, a synthesized `click` lands off target: use pointer events in the view for anything fine (a board's squares), and `locator.click()` on its buttons.

## The example

`plugins/examples/hello` uses every part in about 150 lines:

| File | Shows |
|---|---|
| `plugin.json` | Two settings, two views (one of a file), two verbs, a skill. |
| `backend.js` | A route that reads the settings, `ctx.exec`, `cli()`, `status()`. |
| `views/hello.html` | `A.ready`, `A.get`, `A.openPane`, the `settings` event. |
| `views/counter.html` | A view of a file: read, write with a version, the 409 retry, the `file` event, `A.sendToConversation`. |
| `SKILL.md` | What an agent needs to know. |

Turn it on in Settings → Plugins, then:

```sh
aimeros hello greet Ann
aimeros hello counter count.json     # then edit count.json and watch the pane
```

## A plugin of the user's: chess

Not in this repository: it was built in `~/.aimeros/plugins/chess/` by following this page, and it is the pattern for anything the user does in a pane while an agent answers in the conversation.

- The game is a `.pgn` file; `aimeros chess new` (run by the agent) makes it and opens the board, `aimeros chess show <file>` prints the position for an agent that cannot see the board, `aimeros chess move <file> <move>` plays the agent's move and refuses an illegal one with the legal ones.
- The backend is the file's only writer ("When the file has rules"); the rules are a library copied into `vendor/`.
- The user's move on the board is told to the agent by `ctx.tell`, with the command to answer with; the board says "waiting for Claude…" from `ctx.agent`, and follows the agent's move through the `file` event.
- Its `SKILL.md` has the front matter above, so "let's play chess" finds it once `aimeros skill install` ran.
- A square pointed at with the target goes to the chat as the square and its piece (`A.refFor`, from the game's state: "Xadrez · e4 · cavalo branco").

## The GitHub plugin

Built in, off by default. It reads and writes GitHub through the `gh` CLI that is logged in on the machine that runs AimerOS, so there is no login to do in AimerOS and no token in its hands. Settings → Plugins says who `gh` is logged in as, or the command to run when it is not (`gh auth login`).

```sh
aimeros gh pr 123                       # a number: the repository of the folder you are in, else the space's
aimeros gh pr owner/repo#123            # or named
aimeros gh pr https://github.com/owner/repo/pull/123
aimeros gh issue 45
aimeros gh prs                          # yours, the ones waiting for your review, the repository's open ones
aimeros gh prs --search "org:acme author:app/acme-bot"   # one list across repositories: a search of GitHub's
aimeros gh prs --search "org:acme author:app/acme-bot label:bot-deps"
```

The views (`plugins/github/views`, one page for the three):

- **A pull request**: the header (state, branches, `+` and `−` counting only the files written by hand; lock files, generated files and large ones are counted apart), checks and reviewers at a glance, then three tabs. *Conversation*: commits, comments, reviews with their threads, a box to comment. *Files*: the list as a tree or flat, with what is left to view; the diff, unified or split (two columns only when the diff has about 760 px, whatever the device: a narrow pane is always unified, and it changes as the pane is resized), folded lines that open, lock, generated and large files that load when asked; a comment on a line or a dragged range, kept pending for the review or posted now; replies; resolve; "Mark viewed". *Checks*: the failing ones open on the step that broke, with the end of its log.
- **Send to chat** on a thread or a failing check puts it, with its code or its log, in the composer of the conversation: the user sends it to the agent. It is `A.sendToConversation`, not `ctx.tell`, on purpose: the user adds what they want done before it goes.
- **The review** asks before it is sent: it says who it posts as, how many comments go with it, and that it cannot be unsent.
- **Labels** of a pull request or an issue are under its title, each a tint of its GitHub colour; they wrap on a phone.
- **Merge.** Under the checks and the reviews a tile says where the pull request stands, from GitHub's own `mergeStateStatus`: "Ready to merge", "This is a draft", "Conflicts with main", "A required check is failing" (and which), "A review is required", "Changes were requested", "Behind main", "Auto-merge is on". GitHub says "blocked" without saying by what, so the reviews and the checks the branch requires are read for it. There is a button only for what can be done: **Merge…**, **Ready for review…** on a draft, **Enable auto-merge…** when it waits on checks or a review and the repository allows it, **Disable auto-merge…** once it is on. Each opens a sheet that asks, in the review's two steps: the method (only the ones the repository allows; the one you used last is picked), the commit's title and message as GitHub would write them, to edit, and "Delete the branch" (ticked and fixed when the repository deletes branches itself); then what will happen, said in full, with the one button that does it. A merge goes with the head commit you saw: after a push GitHub refuses it, the sheet says so and its button waits, so the new commits are looked at before the sheet is opened again. Afterwards the view says Merged, and a list of pull requests shown again says so too, before GitHub's search has heard. A repository with a merge queue is sent to GitHub.
- **Only you merge.** `POST /pr/merge`, `/pr/ready` and `/pr/automerge` refuse a call that does not say it was confirmed (`428`) and one that does not come from a browser (`403`): the `aimeros` command and a script send no `Origin`. There is no verb for any of them, so an agent cannot merge, mark ready or set auto-merge; it can open the pane and you press the button. (As for a Slack reply: it guards against an agent or a script doing it by habit or by mistake. A program on the machine that sets out to pass for the browser, or runs `gh` itself, is not stopped by it.)
- **On a phone** the diff is one file at a time: swipe or the arrows for the next, tap a line (and another for a range) to comment, and "Viewed" moves on to the next file not viewed. The bar at the bottom is previous, Files, Viewed, Review, next; Files lists them and leads back to the pull request. On its side, or on a tablet, the same screen shows two columns when the setting is Split.
- **Long names.** In a list a folder wraps after a `/` and a name at a `.`, `-`, `_` or a capital, never inside a word, and nothing is cut. Above a diff the path is one line (two on a phone: the folder, then the name alone): what does not fit is measured and cut, the folder at its start and then the name in its middle so that its end stays (`.test.tsx`), again when the width or the font changes. A click or a tap on it shows the whole path, to copy or to open on GitHub.
- **Keys** in the diff: `j` `k` file, `n` `p` comment, `v` viewed, `u` `s` unified or split, `r` review, `Esc` closes.
- **An issue** and **the list** (review requests, yours, the repository's open ones). Each list is a search on GitHub, fifty at a time: its header says how many there are in all ("50 of 512"), and "Load more" at its end asks for the next page by the cursor of the one before (`GET /prs/page`), each page cached on its own. The field at the top is added to that search, once the typing pauses or on Enter: words, and GitHub's own qualifiers (`author:`, `label:`, `draft:false`); the filter in force is shown under it, with Clear. With a repository picked, yours and the review requests are searched inside it too, so the counts are of what is shown.
- **A search across repositories.** With words in the field and no repository picked there is a third list, **All**: the words alone, as GitHub's own search takes them (`org:acme author:app/acme-bot`, `label:bot-deps`, `is:merged`), in any repository. It adds only what a list of pull requests assumes when the words do not say: `is:pr`, `is:open` (unless they have `is:open|closed|merged|unmerged` or `state:`) and `sort:updated-desc` (unless they have `sort:`). `aimeros gh prs --search "<query>"` opens the list on it. The search is the pane's `q` (`plugin:github/prs?q=…`): the field shows it, typing in the field changes it (`A.setPane({ params })`), and a page loaded again finds the list on it.
- **Labels.** Every row of every list shows the pull request's labels (the first ten, asked in the same search), each a tint of its GitHub colour so it reads on a dark theme and on a light one; they wrap under the row. A click on one adds `label:<name>` to the search. A row says its repository with the owner (`acme/rocket#12`) when the list spans more than one, and "Merged" or "Closed" when a search asked for those.
- **Pointing at a thing** (the target in the address line; "What the user points at") names it in full, with its address on GitHub: a line of the diff is "PR #482 · src/queue/retry.ts · line 12 (+)" and its code; a comment of a thread is the file and line, who wrote it and what; a check is its name, its state, the step that failed and the address of its log; a file, a commit, a comment, a review and the description say whose and of which pull request or issue; a row of the list, a linked card and a title are "owner/repo#N · title". Anything else is the block of text, as in any pane.
- Every view has "Open on GitHub".

**Links.** With the plugin on, a click on a `github.com` address of a pull request, an issue or a list of pull requests opens the view here: `…/pull/7/files#diff-…R12` lands on that file and line, `#discussion_r…` on that thread, `#issuecomment-…` on that comment. A repository, code, a commit, Actions and the rest still go to GitHub, and so does Cmd or Ctrl+click. The setting "Open GitHub links here" turns it off.

Its settings: the diff layout when the pane is wide, whether generated and lock files are folded, more patterns to treat as generated, how many changed lines make a file large, "Open GitHub links here", and `host` for a GitHub Enterprise host. Its backend caches a pull request for 20 seconds and a diff for as long as the head commit stays; before a merge the pull request is always read again. What was marked viewed and the comments that wait for a review are kept on the machine that runs AimerOS, so the phone and the desk see the same.

## The Fly plugin

Built in, off by default, and the pattern for a view that is a whole page of someone else's: a game, a canvas, a WebGL scene. It is [Fly With Me](https://github.com/kunchenguid/fly-with-me), a bird over an endless procedural world, with the ambient music of [Infinitary](https://github.com/infinitary-labs/infinitary-apps); both by Kun Chen, both MIT, both kept with their notices (`plugins/fly/THIRD_PARTY.md`, `plugins/fly/LICENSES/`). Its own page for people is `plugins/fly/README.md`.

```sh
aimeros fly open            # the last world, from where it was
aimeros fly open 1234       # the world with that seed: plugin:fly/fly?seed=1234
```

- **No backend.** Everything is in `views/`: the page, the engine and its scenery library as upstream has them, three.js copied in (`views/vendor/three/`, the WebGPU build, which falls back to WebGL2), and the music as plain modules. Nothing is fetched from a CDN, and a test reads every file for a remote address.
- **A page that expects `localStorage` and its own address bar.** A view has neither. `views/host.js` reads the page's records from `A.store` before it imports the engine, and hands the engine a store of the same shape; the seed lives in the pane's target instead of the address. The engine was changed only where a comment says `[aimeros]`.
- **Keys.** Arrows and W A S D steer while held, Space pauses. A plugin's frame is another document: while it has the focus the app's page hears no key at all, so AimerOS's shortcuts cannot fire over the flight, and they are back the moment the focus leaves the pane. A click on the canvas takes the focus (`canvas.focus()` on `pointerdown`); a view that wants keys needs something focusable and that one line.
- **Tilt** is the `motion` permission above: asked on Begin, a neutral hold taken from the first reading, a dead zone, smoothing, "recenter", a switch in the view and one in the plugin's settings. Touch-drag stays.
- **Sound.** Two `AudioContext`s, both started by the Begin click: the page's own wind, water, wing beats and chimes, and the music. One Sound panel in the view is over both: a master volume and mute; the music's switch, volume, style and intensity (Calm, Lively, Full, Follow the flight: the player's crew level, chosen here since a flight has no crew); and a volume and a mute for each of the page's four sounds, which the engine was given a gain node apiece for (`setMix`, marked `[aimeros]`). It is one record in `A.store` (`fly-sound`; `views/sound.js` has its numbers, which node tests). The page's own mute and volume are hidden: two masters would be one too many.
- **A choice in the view and in the plugin's settings.** A view cannot write a setting, so the music's switch, style and intensity are held together from the view's side: it keeps what it last saw of those settings, takes one that changed since, and leaves its own choices alone otherwise (`takeSettings`).
- **The pane's visibility is not the page's.** A pane behind another is still a visible document to the browser. The view listens to `A.on('visible')` and stops its frame loop and fades its sound itself; closing the pane takes the frame, and with it both contexts.
- **For a test**, `window.__flyHost.debug()` in the view says what is held, what the tilt reads, what the engine is told and what the music does, and the engine's own `__fly.step(dt)` advances the flight without drawing, so a headless Chrome on a software renderer can check steering on the simulation instead of the clock (`test/e2e/plugin-fly.e2e.js`).

Its settings: "Tilt to steer", "Lean forward to dive", "Music", "Music style", "Music intensity", and the renderer (automatic, or WebGL2 always).

## The Slack plugin

Built in, off by default. It reads Slack as the user, with the **user token** (`xoxp-…`) of a Slack app the user creates in their own workspace: there is no shared app, no bot in the channels, and nothing between the machine and Slack. The token is a secret setting: it stays on the server, is sent only to Slack (in the `Authorization` header) and is never logged. "How to set this up" on its page in Settings → Plugins has the steps and the app manifest to paste (`plugins/slack/SETUP.md`), and the status line says "Connected as <user> in <team>", or what is wrong: no token, a bot token, a token Slack refuses, or the scopes it lacks.

```sh
aimeros slack thread <permalink>           # a thread, or one message, in a pane
aimeros slack channel <name | id | link>   # a channel (or a direct message) as a conversation
aimeros slack draft <permalink> "<text>"   # leaves a reply as a draft in that thread's pane. It never posts.
aimeros slack draft <channel> "<text>"     # the same for a message to the channel. The text is Markdown.
aimeros slack draft <…> "<text>" --file shot.png   # with a picture or a PDF (--file may repeat). Still never posts.
aimeros slack inbox                        # mentions, unread direct messages, bookmarks
aimeros slack search in:#deploys timeout   # Slack's own search
```

The views (`plugins/slack/views`, one page for the four):

- **A thread**: who wrote what and when (names and pictures), Slack's mrkdwn as text (bold, italic, strike, code, quotes, mentions and channels by name, links, the common emoji), pictures and files, reactions (yours marked), a bot's attachments, and "Open in Slack". A permalink of a reply opens its thread on that reply. A message nobody answered is a thread of one.
- **A channel** (public, private, a direct message, a group message): its messages in time order, the newest at the bottom, read with `conversations.history`, so what was said a moment ago is there (search knows of a message only once Slack indexed it). Going up loads the page before (forty at a time); while the pane is on screen it asks for the newest page every 12 seconds and shows what is new by itself, and a pane at the newest stays there ("New messages" leads there when it is not). A hidden pane asks nothing, two panes of one channel are one call, and ↻ asks now. Replies stay in their threads: a message says "N replies", and that opens the thread as a pane of its own. The header has the name, the topic and "Open in Slack". Every message is pointable and has Investigate, as in a thread. **Nothing is marked as read.** It opens with `aimeros slack channel`, a click on the channel's address, a click on a `#channel` in a message, on the channel of a row of the inbox or of search, or on the channel's name over a thread. A name is found among the channels the user is in (`users.conversations`), then among all the public ones (`conversations.list`), both kept for five minutes; an id asks nothing.
- **A message to the channel** works as a reply does: the box under the channel holds a draft, an agent leaves one with `aimeros slack draft <channel> "<text>"`, **Send…** asks and **Post message** posts (`chat.postMessage` with no thread), behind the same two guards.
- **Who wrote a message** is the person Slack names in `user`, even when an app carried it (a message posted with a user's token also has the app's `bot_id` and `bot_profile`): only a message with no user is the app's own, with the APP mark.
- **Reactions**: a tap on one puts the user's own on it or takes it back, and "add a reaction" opens a list (the last ones used, the common ones, the workspace's own; a search by name). It shows at once and goes back if Slack refuses. It is `reactions.add` and `reactions.remove` behind `POST /react`, which, like posting, takes only a request with a browser behind it; it asks no confirmation, because the same tap undoes it. No verb reacts: an agent cannot.
- **The workspace's own emoji** (`:its-own:`) are pictures: `emoji.list` says which names are (asked once an hour, aliases followed), and a picture comes through the backend by name (`GET /emoji?name=…`), fetched once from where Slack keeps it, without the token, and kept. Without the `emoji:read` scope the names stay as text and nothing fails; the status says the scope is missing.
- **Pictures and files come through the backend** (`GET /file?id=F…`): the view names a file by its id and never sees an address of Slack's. Only a png, jpeg, gif or webp is shown in place; anything else is a download, served as a file and never as a page. A file kept outside Slack (a Google Doc) is a link to it, and is never fetched with the token.
- **Pointing at a message** (the target in the address line) gives "Slack · #channel · author · time", its words and its permalink. A row of the inbox or of a search is pointable too.
- **A reply is posted only by the user.** The box under the thread holds a draft, kept on the server (`ctx.dataDir`). An agent can leave one with `aimeros slack draft`: the pane opens, says the draft is the agent's, and waits. **Send…** asks first ("Post this reply in #channel as you?"), and only **Post reply** posts it (`chat.postMessage` in the thread, as the user). The route refuses a call that does not say it was confirmed, and one that does not come from a browser, so no verb and no script posts. Changing the text after Send takes the question away. (It guards against an agent or a script posting by habit or by mistake. A program on the machine that sets out to pass for the browser is not stopped by it: it runs as the user, like the server, and could read the token itself.)
- **A draft is written in Markdown, and posted as Slack's formatted text.** `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, a block of code, a quote, `[label](address)`, and lists with sub-lists by indentation (`lib/markdown.js`) go to `chat.postMessage` as one `rich_text` block (a sub-list is a `rich_text_list` of its own with `indent` 1), with the same words in Slack's mrkdwn as `text`, for a notification. Words with no formatting in them go as they always did: as `text`, with `&`, `<` and `>` escaped. A person is named with `@` and their name or handle, or `<@U…>` with their id: it is looked up in `users.list` (kept ten minutes) and posted as a `user` element, a real mention; the preview answers with who is notified (`pings`) and each `@` that stays text and why (`notes`: two people answer to it, nobody does, or it is `@channel`, `@here`, `@everyone`, which a draft never turns into a mention). A `<!channel>` is those characters. `*x*` is Markdown's italic, not Slack's bold.
- **Typing `@` in the box lists the people it may be** (`GET /people?q=`: by the start of a name or of a word of it, eight at most, names and pictures only). ↑ ↓ move, Enter, Tab or a press writes the one picked as `@` and the first of their names that only they answer to (`<@U…>` when none is theirs alone), so a name two people share still notifies the one who was meant.
- **A group of people is named as a person is.** The workspace's user groups (`usergroups.list`, scope `usergroups:read`) answer to their handle and their name: `@courier-team` goes as a `usergroup` element (`<!subteam^S…>` in the notification text), the list under `@` offers them with how many they are, and the pane and the verb say "a group of N" among who is notified. Without the scope no group is named and the name stays text. `@channel`, `@here` and `@everyone` still stay text.
- **The box shows what will be posted.** When the words have formatting, Write and Preview appear over the box, and Preview draws the words in the box's place from the blocks a post would carry (`POST /preview`, which keeps nothing and tells Slack nothing). A draft that arrives (the agent's, or one kept on the server) opens on Preview, since it is to be read first; typing never leaves Write; Send… asks its question over the preview. A message that has a list is drawn from its blocks in the thread and in the channel too, so a sub-item reads as one (`SL.rich` in `views/lib.js`); any other message is drawn from its text, as before.
- **A draft can have files.** In the box of a thread or of a channel: paste a picture (a screenshot in the clipboard), drop a file anywhere on the pane, or pick one with the paperclip (the way on a phone). Each shows beside the words, a picture as itself and anything else as its name, with a ✕ that takes it off. Ten files a draft, 20 MB each; one over that says so and the others still go. The bytes go to the backend a piece at a time (`POST /attach`, 700 KB a piece: a view's request is 1 MB of JSON), and wait in `ctx.dataDir/files` under a name made there, readable only by the user (`0600`). A browser gets one back only as the picture of the draft it shows (`GET /attached`, a png, jpeg, gif or webp by its first bytes, never anything else), so the phone and the desk show the same draft. They are deleted when the draft is sent or the file is taken off, and tidied when the plugin starts and four times a day: a file no draft names, and the files of a draft nobody touched for thirty days (its words stay).
- **The words and the files go as one message.** Send… asks "Post this reply with 2 files in #channel as you?", and the post is Slack's upload in three steps, as the user: `files.getUploadURLExternal` for each file, its bytes to the address that gives (no token goes there: the address is the ticket, and only Slack's own file host is written to), then one `files.completeUploadExternal` with `channel_id`, `thread_ts` for a reply, and the words as they would go alone: as `blocks` (the same `rich_text` block, so formatting and mentions are what the preview showed) when there is formatting or a person named in them, else as `initial_comment`. Never both: Slack ignores the blocks when there is a comment. The request names the files the pane showed, and is refused (`409`) when the draft's are no longer those, so a file added from another device is never sent unseen. The same two guards as any post: the confirmation, and a browser behind the request.
- **An agent's draft can carry a picture**: `aimeros slack draft <permalink | channel> "<text>" --file <path>` (it may repeat; the text may be left out). The server reads the path as the agent's terminal names it (it runs as the user, on that machine), and takes only a picture or a PDF by its first bytes, 20 MB at most. An agent's next draft replaces its own files and leaves the user's. `POST /attach` takes only a request from a pane, so an agent attaches nothing else and still sends nothing.
- **Files need the `files:write` scope.** A token without it does everything else as before; attaching a file (in the pane or with `--file`) says the scope is missing and how to add it, before anything is kept, and the status in Settings names it.
- **Follow** on a thread: the backend asks Slack for its new replies now and then (the "Check followed threads every" setting; it backs off when Slack says to slow down), and a new reply from someone else is a notification (`ctx.notify`): "Slack · #channel" and who said what. No agent is involved. An open pane of that thread shows the reply by itself.
- **Investigate** on a message sends it to the conversation on screen in that space (`A.conv`, `ctx.tell`), as one line: the words of the "Investigate prompt" setting, then the message as a reference with its text and permalink. Only on that press. With no agent there, the view says so.
- **The inbox**: mentions of the user, unread direct messages and the messages the user marked with a reaction (🔖 `:bookmark:` unless the "Inbox reaction" setting names another), in one list, newest first, with filters; "Load more" asks each list for its next page, and a tap opens the thread on that message. Unread channels are not listed.
- **Search**: Slack's own, with its operators (`in:#channel`, `from:@name`, `after:2031-03-01`, `has:link`…), newest first or by relevance, twenty at a time.
- **A GitHub link** to a pull request or an issue is a chip, and a plain link: with the GitHub plugin on, a click opens its view.

**Links.** With the plugin on, a click on `https://<workspace>.slack.com/archives/<channel>/p<ts>` opens the thread here, and one on `https://<workspace>.slack.com/archives/<channel>` (or the web app's `https://app.slack.com/client/<team>/<channel>`) the channel, in any workspace (the `*.` host); Cmd or Ctrl+click and "Open Slack links here" off leave it to the browser. The workspace's own address comes from the token, so there is nothing to configure.

**What it asks of Slack** (`plugins/slack/lib/api.js`): `auth.test`, `conversations.replies`, `conversations.info`, `conversations.history`, `conversations.list`, `users.conversations`, `users.info`, `search.messages`, `files.info`, `emoji.list`, and to write: `chat.postMessage` for a reply or a message, `files.getUploadURLExternal` and `files.completeUploadExternal` for one with files, `reactions.add` and `reactions.remove`. Fifteen user scopes, the ones in the manifest of `SETUP.md`, and the status check names any that are missing. Names are kept for an hour, a thread for fifteen seconds and a page of a channel for eight, in memory; the drafts, their files and the followed threads are in `ctx.dataDir`, readable only by the user. Nothing Slack said goes to the log.

**Its tests** run on a stand-in for Slack's Web API (`test/fixtures/slack/fake-slack.js`, the workspace "acme"; it refuses `blocks` whose shape is not in Slack's reference for a `rich_text` block, so a test that posts formatting checks its shape; it takes a file in Slack's three steps and refuses an argument the reference does not list, bytes that are not the length that was said, and a file completed twice): `AIMEROS_SLACK_API` names where Slack is, `AIMEROS_SLACK_POLL_MS` how often followed threads are asked, `AIMEROS_SLACK_CHANNEL_MS` how often a channel's pane asks for what is new. The real Slack is never called by a test.

## The Browser plugin

Built in, off by default. One real Chrome runs headless on the machine that runs AimerOS. Agents drive it through its debugging port (the Chrome DevTools Protocol, on 127.0.0.1); the user watches the same page live in a pane and takes over with the mouse, the keyboard or a finger. It is the pattern for a view that shows something that changes many times a second (`A.stream`), and for a setting whose choices the backend knows (`dynamic`).

```sh
aimeros browser open [url]      # the pane, beside the conversation; with a url, the browser goes there first
aimeros browser endpoint        # the CDP address, e.g. http://127.0.0.1:9333 (starts Chrome when needed)
aimeros browser status          # running or not, the profile, the tabs
```

- **The browser** (`plugins/browser/lib/chrome.js`). The first found of Chrome, Chromium, Brave, Edge and the Chromium Playwright downloaded (or the path in "Chrome program"), started with `--headless=new`, `--remote-debugging-port` (the "Debugging port" setting, 9333) and a user-data-dir of the plugin's own. It starts when the plugin is turned on ("Start with AimerOS") or at first use, is started again when it dies (a little later each time it fails), and stops when the plugin is turned off. A Chrome of the plugin's left running by a server that went away is taken back; a browser of somebody else's already on that port is used and never stopped. A page gets exactly the "Page size" (the height Chrome keeps for itself is measured once).
- **Agents** connect their own tool to the address: Playwright MCP with `--cdp-endpoint`, agent-browser with `--cdp`, Chrome DevTools MCP with `--browser-url`, a script with `connectOverCDP`. `SKILL.md` tells them how, and the rules: they never type the user's passwords or codes, and ask the user to log in in the pane.
- **The pane** (`views/live.js`). `A.stream('/watch')` makes a viewer: a protocol session of its own on the tab it shows, `Page.startScreencast` at the pane's size (JPEG; "Pictures a second" is held by when each picture is acknowledged), and each picture sent down the stream unless the browser is behind. Two panes of two sizes each have their own. A page that stands still sends nothing, and a hidden pane closes its stream, so Chrome draws for nobody.
- **The user's hands.** Mouse (move, press, drag, wheel, right button), keys (text, Enter, Tab, Backspace, shortcuts; a Mac's Command is Control on a browser that runs elsewhere), paste (Ctrl+V: this device's clipboard, typed whole), and on a phone: a tap is a click, a drag scrolls and coasts, two fingers zoom the picture on that device only, and the keyboard button opens the phone's keyboard on a field out of sight (a word being composed is corrected in the page as it changes). They go to `POST /input` in batches, one at a time, in the page's own coordinates (`views/lib.js` has the arithmetic, which node tests).
- **The paste button**, for a phone, which has no Ctrl+V. One press reads this device's clipboard and puts the text in the page's focused field (`Input.insertText`, the same `text` event a typed word is). The view asks its own frame first where the browser allows a frame to ask, then the app's page (`A.clipboard.read()`, the view's `clipboard` permission). When neither gives the text (an iPhone, plain HTTP, a "no"), a box opens in the pane: the user pastes into it with the system's own paste and presses "Paste into page". A read the browser never answers is given up by a second press, which opens the box. The box shows dots until "Show" is pressed and is emptied when the text is sent, when it is closed, when the pane is hidden and when the pane moves to another tab. The text goes to the page and nowhere else: no log, no toast, no store, no pane state, nothing to the conversation.
- **Who is driving.** "You're driving" for four seconds after the user's last press, key, wheel or tap, on every pane; otherwise "Agent driving", with a dot that beats while the page changes. Nobody is ever locked out.
- **Tabs.** The button lists them; the address field goes somewhere (words that are no address are searched for); back, forward, reload, new tab, close. "Follow agent" (on by default) shows the tab where something last happened: one made, or one that went somewhere. Choosing a tab by hand turns it off. Chrome tells of a tab's title only when it navigates, so titles are asked for while a pane is watching.
- **Pointing** (the target in the address line). The picture is one element, so the view asks Chrome what is under the point (`DOM.getNodeForLocation`, then the element's role and name from the accessibility tree, its text, a CSS selector and its box), lays a box where the element is, and tells the target to look again. The reference is "Browser · <page title> · button "Pay now"", the element's text with `selector: …`, and the page's address. A password field's value is never read.
- **A page that asks** (`alert`, `confirm`, `prompt`) is shown as a bar with OK and Cancel: a headless browser draws no box for it, and the page waits.
- **The profile** (`lib/profiles.js`, the "Profile" setting). "AimerOS (new, dedicated)" is the default, in the plugin's data folder; "New profile…" makes another by name. The profiles of this machine's Chrome, Chromium, Brave and Edge are listed by name and e-mail (read from each `Local State` and its `Default` / `Profile N` folders; nothing else of them is read): one is used as **a copy**, made the first time it is chosen (the profile's folder and `Local State`, without caches), run with the browser it came from when that is installed. In place is offered only for a browser older than 136, and refused while that browser is open: Chrome locks a profile to one browser, and since 136 it ignores remote debugging in its own profile folder. Changing the profile restarts the plugin's Chrome. A dedicated profile keeps its cookies without the system keyring (`--password-store=basic`); a copy needs the keyring its cookies were written with.
- **Safety.** The port is bound to 127.0.0.1. `/watch`, `/input`, `/pick`, `/nav`, `/tab`, `/tabs/*`, `/follow`, `/size`, `/dialog` and `/start` refuse a request without a browser's `Origin`: an agent has the debugging port and gets nothing more through the pane's routes. Nothing a page shows and nothing typed or pasted is logged. The profile keeps the logins made in it.

**Its tests** (`test/plugin-browser.test.js`, `test/e2e/plugin-browser.e2e.js`) start a real headless Chrome on a port of their own (`AIMEROS_BROWSER_PORT`, `AIMEROS_BROWSER_BIN`), drive it with Playwright over CDP as an agent would, and open only pages the test serves. They paste two made-up passwords, one from the clipboard and one through the box, and then look for them in the server's log, the state sent to browsers, the plugin's state, the command's output, the agent's terminal, the consoles, the pane and every file under the server's state folder. `AIMEROS_BROWSER_PROFILES` names stand-in profile folders ("chrome=/a/dir:brave=/b/dir"); under a test with none named, no profile of the user's is looked for at all.

