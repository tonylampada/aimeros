# Push notifications

Agents can send a push notification with `aimeros notify "text"`. A tap opens the agent's conversation.

## Turn it on

1. **Serve aimeros over https.** Browsers give push only to a secure page (`http://localhost` counts, a LAN address does not). Any https front works, a reverse proxy or a tunnel.
2. **On iPhone or iPad, add it to the Home Screen.** Open the https URL in Safari, tap Share → Add to Home Screen, and open aimeros from that icon. iOS (16.4 or later) offers push only to a Home Screen web app. In a Safari tab, Settings says so.
3. **Settings → Notifications → Enable.** The system asks for permission. Each device enables itself; the server keeps one subscription per device.
4. **Send a test.** The button sends a notification to this device only. From a terminal, `aimeros notify "hello"` sends to every device.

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
| `POST /api/notify` | `{body, title?, terminal?, space?, url?, endpoint?}` | `{sent, failed, removed, devices, title, url}` |

`/api/notify` sends to every device, or only to `endpoint`. The tap opens `url`, else `/#/s/<space>/<terminal>`: `space` names a space (404 when unknown), else the terminal's own space is used. The writes refuse a foreign `Origin` like every route.
