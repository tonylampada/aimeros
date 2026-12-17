# AimerOS browser extension

A Chrome extension (Manifest V3) for AimerOS. Plain JS, no build step, standard `chrome.*` APIs, so it can move to a Safari Web Extension later.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** → pick this `extension/` folder.
3. The options page opens. Type the AimerOS address (for example `http://127.0.0.1:7330`, or your `https://` address) and press **Connect**. It shows whether AimerOS answers and how many live conversations it sees.

After a `git pull`, press the reload arrow on the extension's card in `chrome://extensions`.

Shortcuts are set at `chrome://extensions/shortcuts` (the options page links there). Chrome may leave one unset when another extension already uses its key.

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

Each site can be turned off in the options page (**Sites**: Slack, WhatsApp, GitHub, all on by default; `chrome.storage.local` `sites`, e.g. `{slack: false}`). Off, that site gets no button and a selection there is sent as on any other page (text, URL, title). Open tabs follow at once: turned off, the buttons go; turned back on, they return without a reload.

Slack builds its toolbar on hover: a `MutationObserver` (at most once a frame) finds new toolbars and adds the button once per toolbar. When a site's markup changes and a selector no longer matches, no button is added and the extra fields are left out; the text, URL and title still go.

### Theme

The send panel and the options page wear the user's AimerOS theme: the colours of `public/next/themes.js` (read from `/assets/themes.js`) and the active theme from `GET /api/state` (`theme`, and each space's `theme`). They are kept in `chrome.storage.local` (`themeCache`), so a page opens in the right colours before the server answers; before the first connection it is AimerOS's default dark theme. The send panel takes the theme of the space it is sending to, as the app does per space. The type is AimerOS's Inter, from the server, and the controls are the app's: the quote as a chat blockquote, the composer's box and round send button, Settings' grouped cards.

### Read aloud

Select text and press `Alt+R`, or right-click → **Read aloud with AimerOS**. It uses the AimerOS voice (`POST /api/tts/speech`, Settings → Voice) and plays from an offscreen document. Press `Alt+R` again, or `Esc` in the page, to stop. It reads selections inside frames too, the AimerOS browser pane included.

### Unlock sites in the browser pane

Many sites refuse to be shown inside another page (`X-Frame-Options`, CSP `frame-ancestors`). In the AimerOS browser pane such a site gets a card: "*example.com* won't open here", with **Unlock example.com**. One click adds the domain and the pane reloads with the site in it.

- The extension removes `X-Frame-Options` and `Content-Security-Policy` from that domain's responses, only for frames (`sub_frame`) whose initiator is the AimerOS host or the unlocked domain itself (so links followed inside the frame keep working). Elsewhere the site is untouched.
- A domain covers its subdomains. Nothing is unlocked by default.
- The options page lists the unlocked domains, each with × to lock it again, and can add one by hand.
- The pane knows a site refuses from AimerOS's own check of its headers. The extension also tells the page when the browser itself refused a frame, which catches sites that answer the browser differently.
- Without the extension the card offers **Open in a tab**.

## Permissions

- **Access to all sites.** The content script runs in every frame, to read the selection and to stop speech on `Esc`; and Chrome changes a site's headers only for an extension with access to that site, which unlock needs for any domain you pick. A per-domain grant does not work here: Chrome counts the content script's match as access, answers the request at once without granting it, and the header rule stays off. If you limit the extension's site access in Chrome, **Connect** asks for the AimerOS address, but unlock works only on sites it can reach.
- `declarativeNetRequest` (the unlock rule), `webNavigation` (frames that failed, and which frame holds the selection), `offscreen` (audio), `contextMenus`, `storage`.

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
| `background.js` | the service worker: menus, shortcuts, capture, read aloud, unlock rules, failed-frame relay |
| `lib/shared.js` | pure logic (message, rules, domains, destinations, header stripping, Slack/WhatsApp/GitHub parsing, themes, speech chunks), tested by `test/extension.test.js` |
| `lib/theme.js` | the pages' theme: kept, applied, refreshed from the server |
| `sites.js` | the per-site rules: Slack, WhatsApp Web, GitHub |
| `capture.js`, `content.js`, `buttons.js` | the content scripts: the selection and what the site tells, `Esc`, the bridge to the AimerOS page, the AimerOS button on messages |
| `send.html/js` | the send panel and its destination picker |
| `options.html/js` | address, theme, shortcuts, unlocked domains |
| `ui.css` | the pages' look, after `public/next/css` |
| `offscreen.html/js` | plays the PCM stream from `/api/tts/speech` |

## Tests

- `node --test test/extension.test.js` (part of `npm test`): the pure logic (header stripping, Slack thread links and channels, WhatsApp senders, GitHub code links, the theme table read against the app's own, the theme fetch, cache and fallbacks), and the origin guard.
- `node --test test/e2e/extension.e2e.js` (part of `npm run e2e`): loads this folder in Playwright's Chromium (branded Chrome no longer loads unpacked extensions from the command line) against a scratch AimerOS, and checks the options page, capture and the button on made-up Slack, WhatsApp and GitHub fixtures (`test/fixtures/extension/`, served at the sites' addresses), the panel's theme (default, the user's, the destination space's), turning a site off and on in open tabs, the picker with the keyboard, sending to a live conversation, read aloud and `Esc`, and unlocking a framed site. It skips when no Playwright Chromium is installed (`npx playwright-core install chromium`). With `EXT_SHOTS=<folder>` it saves screenshots of the panel (480×600), the picker, the options page and the Slack toolbar.

## The page bridge

On the AimerOS page only (the top frame whose origin is the address you set), the content script sets `data-aimeros-extension` on `<html>` and talks with `public/next/features/panes.js` through `window.postMessage`, accepting only messages the page posts to itself, so a site inside a pane cannot unlock anything:

- page → extension: `{aimeros: 'page', type: 'hello'}`, `{aimeros: 'page', type: 'unlock', domain}`
- extension → page: `{aimeros: 'ext', type: 'state', version, unlocked}`, `{type: 'blocked', url}`, `{type: 'unlocked', domain, ok, error?}`
