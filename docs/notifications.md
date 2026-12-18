# Push notifications

AimerOS pushes on its own when an agent you talk to waits for you, its long task finishes or a schedule fails, and only when no AimerOS window is in front of you; and when Claude or Codex passes 90% of a usage limit. Agents can also push with `aimeros notify "text"`. A tap opens the conversation.

## Turn it on

1. **Serve AimerOS over https.** Browsers give push only to a secure page (`http://localhost` counts, a LAN address does not). Any https front works, a reverse proxy or a tunnel.
2. **On iPhone or iPad, add it to the Home Screen.** Open the https URL in Safari, tap Share → Add to Home Screen, and open AimerOS from that icon. iOS (16.4 or later) offers push only to a Home Screen web app. In a Safari tab, Settings says so.
3. **Settings → Notifications → Enable.** The system asks for permission. Each device enables itself; the server keeps one subscription per device.
4. **Send a test.** The button sends a notification to this device only. From a terminal, `aimeros notify "hello"` sends to every device.

**Per space.** In a space's scope, Settings → Notifications shows only one switch: whether that space may push. It inherits the "From every space" switch of All spaces (default on) until the user sets it. The device list is global and shows only in All spaces.

**Automatic.** In All spaces, Settings → Notifications has a switch for each automatic push and the length of a long task (see "Automatic pushes"). All on by default; with all of them off only `aimeros notify` pushes.

Disable removes this device. A device whose push service answers 404 or 410 (the user revoked permission, removed the app) is dropped on the next send.

## How it works

- `public/sw.js`, served at `/sw.js`, handles `push` and `notificationclick` and nothing else. It has no fetch handler and caches nothing.
- `lib/webpush.js` sends Web Push with VAPID (RFC 8291 encryption, RFC 8292 headers) using Node's `crypto`, no dependency. The key pair is made on first use in `$AIMEROS_STATE/vapid.json`. Deleting it makes every subscription invalid: each device has to enable again.
- Subscriptions live in `$AIMEROS_STATE/push.json`. The VAPID subject is the project URL; set `AIMEROS_VAPID_SUBJECT` (`mailto:` or `https:`) to change it.

| Route | Body | Returns |
|---|---|---|
| `GET /sw.js` | | the service worker |
| `GET /api/push/key` | | `{key, devices}`: the VAPID public key (base64url) and how many devices are subscribed |
| `POST /api/push/subscribe` | `{subscription, device, label?}`: `subscription` is `PushSubscription.toJSON()`, `device` an id the page keeps | `{devices}` |
| `POST /api/push/unsubscribe` | `{endpoint}` | `{removed, devices}` |
| `POST /api/notify` | `{body, title?, terminal?, space?, url?, endpoint?}` | `{sent, failed, removed, devices, title, url}`, plus `muted: true` when the space is muted |
| `PATCH /api/settings` | `{push: {on?, blocked?, long?, schedule?, usage?, longMin?}}` | the global settings; `on` is the default for every space |
| `GET /api/presence` | | `{looking, pages: [{visible, focus, conv, at}]}` |
| `PATCH /api/space/push` | `{space, push: {on} \| null}`; `{on: null}` or `null` inherits; a space overrides only `on` | `{space, push}` |

`/api/notify` sends to every device, or only to `endpoint`. The tap opens `url`, else `/#/s/<space>/<terminal>`: `space` names a space (404 when unknown), else the terminal's own space is used. The writes refuse a foreign `Origin` like every route.

A muted space (its `push.on` is false, or it inherits a false global one) sends nothing and answers `{sent: 0, muted: true}`; `aimeros notify` says so on stderr. A notify with no space, and the Settings test (`endpoint`), are never muted. `lib/push.js` holds the switch: `push.of(settings, space).on`. The global value is `settings.push` (GET /api/settings returns the effective `push` for `?space=`/`?terminal=`); a space's override is the store op `space.push` (`spaces[].push` in the state).

Every push carries a `tag`: its conversation, else its space. A new push with the same tag replaces the one still showing (`renotify`), so a conversation has one notification at a time.

## Automatic pushes

The principle: push only what matters, and only when nobody is looking. A reply to what the user just asked never pushes.

**Presence.** Each open page (`public/next/features/presence.js`) sends `{type: "presence", visible, focus, conv}` on `/live`: on `visibilitychange`, focus, blur, a conversation change, a reconnect, and every 25 s. `lib/presence.js` drops a page when its socket closes or after 75 s without a word. **Someone is looking** when any page is visible: the phone with AimerOS in front, a desktop tab in front. Then no automatic push goes out; the in-app sounds and their notices cover that case, and a conversation that ended unseen keeps a mark in the sidebar until it is opened (docs/internals.md, "Unseen").

**Triggers.** `lib/autopush.js`, a pure rule engine, reads the terminal list every second (`lib/routes/push-auto.js`) and the runner's `notify` event:

| Trigger | Switch | When | Body |
|---|---|---|---|
| Waiting for you | `push.blocked` | a conversation turns `blocked` and is still blocked 20 s later | `Waiting for you` |
| A long task ended | `push.long` | `working` → `done`/`idle`, the turn having lasted `push.longMin` minutes (default 2) or more, counted from its first `working`; a stop at `blocked` stays inside the turn | the start of the agent's last reply (160 chars), else `finished` |
| A schedule failed | `push.schedule` | a run ends `fail` or `timeout`, unless its schedule says `notify: never` | `<name> failed: <summary>` |

**Workers.** A conversation an agent started with `hc run` is a worker while that agent's terminal is live (its `parent` is in the terminal list and not `finished`; `lib/worker.js`). A worker that blocks or ends a long turn pushes nothing: hc tells the agent that started it, and that agent is the one the user talks to. The same rule keeps a worker out of the in-app sounds, their notices and the unseen marks (docs/internals.md, "Unseen"). Once the parent has finished or is gone the worker is an orphan and pushes like any other conversation. What an agent sends on purpose is not filtered: `aimeros notify` and `aimeros say` from a worker reach the user as from anyone. A schedule's failure is the schedule's, so it pushes whatever started the run's terminal.

The title is the space and conversation name. All three honor the space mute (`push.of(settings, space).on`) and presence, and go through `ctx.notify` (the same path as `POST /api/notify`). `aimeros notify` is not filtered by presence: the agent decided; the mute still applies.

**A usage limit.** `lib/usage.js` (docs/internals.md, "Usage limits") knows how much of the 5-hour and the weekly window Claude and Codex have used. When one is at 90% or more, one push goes out: title `Usage limit`, body `Claude: 5-hour limit at 92%, resets in 1h07`. Once per window: `$AIMEROS_STATE/usage.json` remembers it until that window resets, so neither a figure that keeps climbing nor a restart sends it again. The switch is `push.usage`, under the global `push.on`; with it off nothing is remembered, so turning it on tells a window still over the line. This push is the account's, not a conversation's: it has no space to mute it, a tap opens AimerOS, and it goes out even while a page is in front, since nothing else in the app announces it.

Settings: `aimeros settings set --global push.long false push.longMin 5` (`push.blocked`, `push.long`, `push.schedule`, `push.usage`, `push.longMin` are global only).
