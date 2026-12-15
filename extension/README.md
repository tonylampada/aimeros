# aimeros browser extension

A Chrome extension (Manifest V3) for aimeros. Plain JS, no build step, standard `chrome.*` APIs, so it can move to a Safari Web Extension later.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.
3. The options page opens. Type the aimeros address (for example `http://127.0.0.1:7330`, or your `https://` address) and press **Connect**. It shows whether aimeros answers and how many live conversations it sees.

After a `git pull`, press the reload arrow on the extension's card in `chrome://extensions`.

Shortcuts are set at `chrome://extensions/shortcuts` (the options page links there). Chrome may leave one unset when another extension already uses its key.

## What it does

### Send to an agent

Right-click a selection (or a page, a link, a frame) → **Send to aimeros**, press `Alt+Shift+S`, or click the toolbar button. A small panel shows what was captured and asks:

- **To**: a live agent conversation, grouped by space with the most recent first, or **New Claude / New Codex conversation** in a space. The last choice is remembered.
- **Prompt**: what the agent should do with it. `Ctrl+Enter` sends.

The agent receives the prompt, then the selection as a quote, then a `Source:` block: the page title and URL, and when the page tells, the Slack message's author and permalink, or the GitHub issue or pull request number and title.

A live conversation gets it typed in (`POST /api/send`; mid-turn it waits in the agent's queue). A new one starts with it as its first message (`POST /api/tab/new` with `prompt`).

### Read aloud

Select text and press `Alt+R`, or right-click → **Read aloud with aimeros**. It uses the aimeros voice (`POST /api/tts/speech`, Settings → Voice) and plays from an offscreen document. Press `Alt+R` again, or `Esc` in the page, to stop. It reads selections inside frames too, the aimeros browser pane included.

### Unlock sites in the browser pane

Many sites refuse to be shown inside another page (`X-Frame-Options`, CSP `frame-ancestors`). In the aimeros browser pane such a site gets a card: "*example.com* won't open here", with **Unlock example.com**. One click adds the domain and the pane reloads with the site in it.

- The extension removes `X-Frame-Options` and `Content-Security-Policy` from that domain's responses, only for frames (`sub_frame`) whose initiator is the aimeros host or the unlocked domain itself (so links followed inside the frame keep working). Elsewhere the site is untouched.
- A domain covers its subdomains. Nothing is unlocked by default.
- The options page lists the unlocked domains, each with × to lock it again, and can add one by hand.
- The pane knows a site refuses from aimeros's own check of its headers. The extension also tells the page when the browser itself refused a frame, which catches sites that answer the browser differently.
- Without the extension the card offers **Open in a tab**.

## Permissions

- **Access to all sites.** The content script runs in every frame, to read the selection and to stop speech on `Esc`; and Chrome changes a site's headers only for an extension with access to that site, which unlock needs for any domain you pick. A per-domain grant does not work here: Chrome counts the content script's match as access, answers the request at once without granting it, and the header rule stays off. If you limit the extension's site access in Chrome, **Connect** asks for the aimeros address, but unlock works only on sites it can reach.
- `declarativeNetRequest` (the unlock rule), `webNavigation` (frames that failed, and which frame holds the selection), `offscreen` (audio), `contextMenus`, `storage`.

The extension talks only to the address you set. aimeros accepts writes from browser extension origins (`chrome-extension://`, `safari-web-extension://`, `moz-extension://`) and from its own page; other websites get a 403 on every write and on its websockets.

## Limits

- **Logged-out sites.** An unlocked site with a login may look logged out inside the pane: the browser treats its cookies there as third-party. Not handled in v1; open it in a tab.
- **The rule matches the aimeros host, not its port.** Chrome's rules have no port, so another page served from the same host (say, a dev server on `127.0.0.1`) could also frame an unlocked domain.
- **Unlock removes the whole CSP** of the framed page, not only `frame-ancestors`: Chrome's rules cannot edit one directive.
- **Slack** is read from its web client's markup (sender name, timestamp link). When Slack changes it, the author and link are left out; the text, URL and title still go.
- **Safari**: the code avoids Chrome-only APIs except `chrome.offscreen` (audio) and `chrome.action.openPopup`, which falls back to a small window. A Safari port needs another place to play audio.

## Files

| File | What |
|---|---|
| `manifest.json` | permissions, the content script, the shortcuts |
| `background.js` | the service worker: menus, shortcuts, capture, read aloud, unlock rules, failed-frame relay |
| `lib/shared.js` | pure logic (message, rules, domains, destinations, speech chunks), tested by `test/extension.test.js` |
| `capture.js`, `content.js` | the content script: the selection, Slack's author and link, `Esc`, the bridge to the aimeros page |
| `send.html/js` | the send panel |
| `options.html/js` | address, shortcuts, unlocked domains |
| `offscreen.html/js` | plays the PCM stream from `/api/tts/speech` |

## Tests

- `node --test test/extension.test.js` (part of `npm test`): the pure logic, the origin guard and `tab/new` with a prompt.
- `node --test test/e2e/extension.e2e.js` (part of `npm run e2e`): loads this folder in Playwright's Chromium (branded Chrome no longer loads unpacked extensions from the command line) against a scratch aimeros, and checks the options page, Slack capture on a fixture, sending to a new and a live conversation, read aloud and `Esc`, and unlocking a framed site. It skips when no Playwright Chromium is installed (`npx playwright-core install chromium`).

## The page bridge

On the aimeros page only (the top frame whose origin is the address you set), the content script sets `data-aimeros-extension` on `<html>` and talks with `public/next/features/panes.js` through `window.postMessage`, accepting only messages the page posts to itself, so a site inside a pane cannot unlock anything:

- page → extension: `{aimeros: 'page', type: 'hello'}`, `{aimeros: 'page', type: 'unlock', domain}`
- extension → page: `{aimeros: 'ext', type: 'state', version, unlocked}`, `{type: 'blocked', url}`, `{type: 'unlocked', domain, ok, error?}`
