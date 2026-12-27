# AimerOS browser extension

A Chrome extension (Manifest V3) for AimerOS. Plain JS, no build step, standard `chrome.*` APIs, so it can move to a Safari Web Extension later.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.
3. Connect it to your AimerOS, either way:
   - In AimerOS, open **Settings → Extension** and click **Connect this browser**. The extension opens a tab of its own that asks "Connect to *that address*?"; press **Connect** there.
   - Or, on the options page that opened, type the AimerOS address (for example `http://127.0.0.1:7330`, or your `https://` address) and press **Connect**. It shows whether AimerOS answers and how many live conversations it sees.

After a `git pull`, press the reload arrow on the extension's card in `chrome://extensions`.

AimerOS also serves this folder as a zip (**Settings → Extension → Download**), for a browser on another machine.

## Settings

The extension's settings are in AimerOS, **Settings → Extension**, and are kept on the server (`settings.extension`, global), so every browser you connect has the same ones:

- **Sites**: Slack, WhatsApp, GitHub, each on or off.
- **Unlocked sites**: the domains that may open in the browser pane; add one, or × to lock it again.
- **Shortcuts**: shown as this browser has them, read-only. They are set at `chrome://extensions/shortcuts`, per browser; Chrome may leave one unset when another extension already uses its key.

From a terminal: `aimeros settings set --global extension.sites.slack false`, `aimeros settings set --global extension.unlocked "example.com,docs.example.org"`, `aimeros settings get --global extension`.

**Pairing.** AimerOS opens only for paired devices, and the extension is paired apart from the browser's pages (a page's cookie does not travel with an extension's requests). When the address is set and AimerOS answers that it wants a paired device, the options page shows **Pair this extension** (a browser whose pages are already paired with that address may not be asked: Chrome sends their cookie with the extension's requests): type a six-digit code from `aimeros pair` on AimerOS's computer, or from **Settings → Devices → Pair new** in AimerOS. The extension then appears in Settings → Devices as "Browser extension", where it is revoked like any device. Its key is kept in `chrome.storage.local` (`keys`, one per address) and sent as `Authorization: Bearer` with every request.

The options page keeps only the connection (the address, the key, and whether AimerOS answers) and a link to those settings.

**How the extension follows them.** The service worker reads `GET /api/extension` (`{version, settings: {sites, unlocked, set}}`) when the browser starts, when the address is set, when a Slack, WhatsApp or GitHub tab opens (at most once in 30 s), and once a minute (`chrome.alarms`). When AimerOS is open in a tab of the same browser, the page hears a change on its socket and tells the extension, which reads at once. What it read is kept in `chrome.storage.local` (`sites`, `unlocked`): the content scripts and the unlock rule follow that copy, so open tabs change without a reload, and everything keeps working while AimerOS is away. So a change made in the same browser applies at once, and one made elsewhere within a minute.

**From before 1.2.0.** Until 1.2.0 each browser kept its own sites and unlocked domains. On its first read after the update a browser that had any sends them up, once (`POST /api/extension/migrate`): a server with nothing set takes them whole; a server that already has settings keeps them and adds that browser's unlocked domains. After that the server's settings are the browser's.

## What it does

### Send to an agent

Right-click a selection (or a page, a link, a frame) → **Send to AimerOS**, press `Alt+Shift+S`, click the toolbar button, or click the AimerOS mark on a message (below). A small panel shows what was captured and asks:

- **To**: a picker drawn like the app's sidebar. Each space with its emoji and name, in its own theme; its live top-level agent conversations (no sub-agents), the most recent first, with their agent icon and status (working, blocked, done). A space with one conversation is a single row (the space, the conversation's title beside it); a space with none is not listed. It works with the keyboard: `↓`, `Enter` or any letter opens it, typing filters, `↑`/`↓` move, `Enter` picks, `Esc` closes it (a second `Esc` closes the panel). The last choice is remembered.
- **Prompt**: what the agent should do with it. `Ctrl+Enter` sends.

The agent receives the prompt, then the selection as a quote, then a `Source:` block: the page title and URL, and what the site tells (below).

The conversation gets it typed in (`POST /api/send`; mid-turn it waits in the agent's queue).

### Slack, WhatsApp and GitHub

The rules for each site are in `sites.js`, in one place: what to read, and where the button goes.

| Site | A selection tells | The AimerOS button |
|---|---|---|
| Slack | the author, the permalink (with `thread_ts` for a reply in a thread), the channel or DM. When the selection took in the sender's name and time, the quote drops them. | In the toolbar Slack shows on hover over a message (reactions, reply, forward, save, ⋮), before ⋮, with Slack's own button classes; the mark is AimerOS gold (`#f3bf60`). One click sends the whole message: its text without the name and time, the author, the permalink, the channel. |
| WhatsApp Web | the sender, the chat (contact or group), the time. WhatsApp has no permalinks: the Source block says so, and the chat name stands in for one. | Beside the hovered message, a small floating button of the extension's own, the gold mark on dark. WhatsApp's own hover menu (the bubble's ⌄) is built from obfuscated class names and opens in a React portal, so a button inside it would break with any WhatsApp release; the floating one depends only on the message's `data-pre-plain-text` and sits outside WhatsApp's DOM. |
| GitHub | in a comment: its author and permalink (`#issuecomment-…`, `#discussion_r…`). In code (a pull request diff, or a file view): the file path, the line range and the commit or ref, with a `blob/…#Lx-Ly` link. The issue or pull request number and title, as before. | In each comment's header, before its "…" menu (the classic timeline and the React issue view). One click sends the comment's text, author and permalink. |

Each site can be turned off in AimerOS (**Settings → Extension → Sites**: Slack, WhatsApp, GitHub, all on by default; see [Settings](#settings)). Off, that site gets no button and a selection there is sent as on any other page (text, URL, title). Open tabs follow: turned off, the buttons go; turned back on, they return without a reload.

Slack builds its toolbar on hover: a `MutationObserver` (at most once a frame) finds new toolbars and adds the button once per toolbar. When a site's markup changes and a selector no longer matches, no button is added and the extra fields are left out; the text, URL and title still go.

### Theme

The send panel and the options page wear the user's AimerOS theme: the colours of `public/next/themes.js` (read from `/assets/themes.js`) and the active theme from `GET /api/state` (`theme`, and each space's `theme`). They are kept in `chrome.storage.local` (`themeCache`), so a page opens in the right colours before the server answers; before the first connection it is AimerOS's default dark theme. The send panel takes the theme of the space it is sending to, as the app does per space. The type is AimerOS's Inter, from the server, and the controls are the app's: the quote as a chat blockquote, the composer's box and round send button, Settings' grouped cards.

### Read aloud

Select text and press `Alt+R`, or right-click → **Read aloud with AimerOS**. It uses the AimerOS voice (`POST /api/tts/speech`, Settings → Voice) and plays from an offscreen document. Press `Alt+R` again, or `Esc` in the page, to stop. It reads selections inside frames too, the AimerOS browser pane included.

### Unlock sites in the browser pane

Many sites refuse to be shown inside another page (`X-Frame-Options`, CSP `frame-ancestors`). In the AimerOS browser pane such a site gets a card: "*example.com* won't open here", with **Unlock example.com**. One click adds the domain and the pane reloads with the site in it.

- The extension removes `X-Frame-Options` and `Content-Security-Policy` from that domain's responses, only for frames (`sub_frame`) whose initiator is the AimerOS host or the unlocked domain itself (so links followed inside the frame keep working). Elsewhere the site is untouched.
- A domain covers its subdomains. Nothing is unlocked by default.
- The domain is kept on the server (`POST /api/extension/unlock`), so it is unlocked in every connected browser. AimerOS's **Settings → Extension** lists the unlocked domains, each with × to lock it again, and can add one by hand.
- The pane knows a site refuses from AimerOS's own check of its headers. The extension also tells the page when the browser itself refused a frame, which catches sites that answer the browser differently.
- Without the extension the card offers **Open in a tab**.

## Permissions

- **Access to all sites.** The content script runs in every frame, to read the selection and to stop speech on `Esc`; and Chrome changes a site's headers only for an extension with access to that site, which unlock needs for any domain you pick. A per-domain grant does not work here: Chrome counts the content script's match as access, answers the request at once without granting it, and the header rule stays off. If you limit the extension's site access in Chrome, **Connect** asks for the AimerOS address, but unlock works only on sites it can reach.
- `declarativeNetRequest` (the unlock rule), `webNavigation` (frames that failed, and which frame holds the selection), `offscreen` (audio), `alarms` (reading the settings once a minute), `contextMenus`, `storage`.

The extension talks only to the address you set. AimerOS accepts writes from browser extension origins (`chrome-extension://`, `safari-web-extension://`, `moz-extension://`) and from its own page; other websites get a 403 on every write and on its websockets.

## Limits

- **Logged-out sites.** An unlocked site with a login may look logged out inside the pane: the browser treats its cookies there as third-party. Not handled in v1; open it in a tab.
- **The rule matches the AimerOS host, not its port.** Chrome's rules have no port, so another page served from the same host (say, a dev server on `127.0.0.1`) could also frame an unlocked domain.
- **Unlock removes the whole CSP** of the framed page, not only `frame-ancestors`: Chrome's rules cannot edit one directive.
- **Slack, WhatsApp and GitHub** are read from their web clients' markup (`sites.js`). When a site changes it, the button is not added and the author, link and chat are left out; the text, URL and title still go.
- **GitHub refs with a slash** (`feature/x`) cannot be told from the path in a file view's address: the first segment is taken as the ref.
- **Safari**: the code avoids Chrome-only APIs except `chrome.offscreen` (audio) and `chrome.action.openPopup`, which falls back to a small window. A Safari port needs another place to play audio.

## Files

| File | What |
|---|---|
| `manifest.json` | permissions, the content script, the shortcuts |
| `background.js` | the service worker: menus, shortcuts, capture, read aloud, the settings read from the server, unlock rules, a page's request to connect, failed-frame relay |
| `lib/shared.js` | pure logic (message, rules, domains, destinations, header stripping, Slack/WhatsApp/GitHub parsing, the server's settings against the kept copy, themes, speech chunks), tested by `test/extension.test.js` |
| `lib/theme.js` | the pages' theme: kept, applied, refreshed from the server |
| `sites.js` | the per-site rules: Slack, WhatsApp Web, GitHub |
| `capture.js`, `content.js`, `buttons.js` | the content scripts: the selection and what the site tells, `Esc`, the bridge to the AimerOS page, the AimerOS button on messages |
| `send.html/js` | the send panel and its destination picker |
| `options.html/js` | the address, the question when a page asks to connect, the link to AimerOS's Settings → Extension |
| `ui.css` | the pages' look, after `public/next/css` |
| `offscreen.html/js` | plays the PCM stream from `/api/tts/speech` |

## Tests

- `node --test test/extension.test.js` (part of `npm test`): the pure logic (header stripping, Slack thread links and channels, WhatsApp senders, GitHub code links, the server's settings against the kept copy, the theme table read against the app's own, the theme fetch, cache and fallbacks), and the origin guard.
- `node --test test/extension-settings.test.js` (part of `npm test`): the settings on the server (defaults, a site off, the unlocked list, unlock and lock, what a browser brings up once) and their CLI keys.
- `node --test test/e2e/extension.e2e.js` (part of `npm run e2e`): loads this folder in Playwright's Chromium (branded Chrome no longer loads unpacked extensions from the command line) against a scratch AimerOS, and checks the options page, capture and the button on made-up Slack, WhatsApp and GitHub fixtures (`test/fixtures/extension/`, served at the sites' addresses), the panel's theme (default, the user's, the destination space's), a browser's own settings going up once and the server's winning after, a site turned off and on in the app reaching open tabs, a domain unlocked in the app getting its rule, the shortcuts shown in the app, the picker with the keyboard, sending to a live conversation, read aloud and `Esc`, unlocking a framed site, and connecting to a page that asks (no click, no question; nothing set until Connect is pressed in the extension's tab). It skips when no Playwright Chromium is installed (`npx playwright-core install chromium`). With `EXT_SHOTS=<folder>` it saves screenshots of the panel (480×600), the picker, the options page (and its connect question), the app's Settings → Extension and the Slack toolbar.

## The page bridge

The content script talks with the page it is on through `window.postMessage`, in the top frame only, accepting only messages the page posts to itself (a site inside a pane is another window, so it cannot unlock anything).

On the AimerOS page (the page whose origin is the address you set) it sets `data-aimeros-extension` on `<html>` and speaks for the extension, with `public/next/features/panes.js` and `settings.js`:

- page → extension: `{aimeros: 'page', type: 'hello'}`, `{type: 'unlock', domain}` (from a pane's card: the rule goes in, the server keeps the domain), `{type: 'sync'}` (the server's settings changed: read them now)
- extension → page: `{aimeros: 'ext', type: 'state', version, unlocked, shortcuts}` (`unlocked` is what this browser's rule covers now; `shortcuts` is `[{name, description, shortcut}]` for `send` and `read`), `{type: 'blocked', url}`, `{type: 'unlocked', domain, ok, error?}`

On any other page it answers one thing, and passes one on:

- `{aimeros: 'page', type: 'hello'}` → `{aimeros: 'ext', type: 'present', version}`: the extension is installed. Nothing else is told: not the address it is connected to, not the settings.
- `{aimeros: 'page', type: 'connect'}` → the request to connect, below; the page hears `{type: 'connecting', ok, asked?, error?}`.

## Connect this browser

AimerOS's **Settings → Extension** shows **Connect this browser** when the extension is installed but this address is not the one it is connected to (never set, or set to another). The page cannot set the address; it can only ask:

1. The page posts `connect` from the click. The content script passes it on only while the page has a user's gesture (`navigator.userActivation.isActive`), so a script cannot ask on its own.
2. The service worker takes the origin from where the message came from (the tab's top frame), never from what the page says, and keeps the request for ten minutes (`chrome.storage.session` `pair`). It saves nothing else.
3. It opens the options page, or brings the open one to the front, with the question: "Connect to *origin*?", and the address it would leave when there is one. The Connect button is held for a moment after the question appears, so a click meant for the page cannot land on it.
4. Only **Connect**, pressed there, sets the address (and asks the browser for access to it, when site access was limited). **Not now** drops the request. After Connect the tab that asked comes back to the front, already connected: no reload.

Any site can make that request after a click on it. What it gets is a tab of the extension showing its own address and a question; nothing changes until Connect is pressed. Connect only to an AimerOS you run: what you send from the browser goes there, and it chooses the sites the browser lets it frame.
