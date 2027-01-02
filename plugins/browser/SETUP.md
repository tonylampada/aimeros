# Browser

A real Chrome runs on the machine that runs AimerOS, headless. Agents drive it; you watch it live in a pane and take over when you want: click, type, scroll, paste, switch tabs.

## Turn it on

1. Turn the plugin on (the switch above). Chrome starts by itself.
2. Open the pane: the **+** of the panes → **Browser**, or ask an agent, or run:

```sh
aimeros browser open https://example.com
```

It needs a Chrome, Chromium or Brave on this machine. The one Playwright downloaded counts. If none is found, the status above says so and this installs one:

```sh
npx playwright install chromium
```

## Pasting

On a computer, Ctrl+V (Cmd+V on a Mac) pastes into the page while the picture has the focus.

On a phone, tap the field in the page, then the clipboard button beside the keyboard button. Your browser may ask once whether AimerOS may read the clipboard. Where the browser gives a page no clipboard (an iPhone, mostly), a box opens instead. Press and hold in it, choose Paste, then press **Paste into page**. The box shows dots until you press Show, and it is emptied when the text is sent or the box is closed.

The button works on a computer too.

## Let your agents use it

Agents reach the browser through its debugging address (CDP), which this prints:

```sh
aimeros browser endpoint
```

**Playwright MCP** (Claude Code and others) has to be told to connect to it instead of starting a browser of its own. For Claude Code, once:

```sh
claude mcp remove playwright -s user; claude mcp add playwright -s user -- npx @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9333
```

That is one argument added to the server's line in `~/.claude.json`: `"args": ["@playwright/mcp@latest", "--cdp-endpoint", "http://127.0.0.1:9333"]`. To go back, run the same without `--cdp-endpoint http://127.0.0.1:9333`. With it set, Playwright's tools fail while this plugin is off or Chrome is stopped, so set it only if you keep the plugin on.

Other tools:

```sh
agent-browser --cdp 9333 open https://example.com
npx chrome-devtools-mcp@latest --browser-url=http://127.0.0.1:9333
```

Then `aimeros skill install`, so agents know the browser is there and what its rules are (they ask you to log in; they never type your passwords).

## The profile

The **Profile** setting says where this browser keeps its logins.

| Choice | What it is |
|---|---|
| **AimerOS (new, dedicated)** | A profile of the plugin's own, empty at first. The default. |
| **New profile…** | Another one of the plugin's own, with the name you give it: one for work, one for a client. |
| **Copy of Chrome · You (you@example.com)** | A copy of one of your profiles, made the first time you choose it, with its logins and cookies. It is a copy: what you do here does not go back to your browser, and what you log in to there later does not come here. |
| **…, in place** | That profile itself. Listed only for a browser older than version 136. |

What works in this version, and why:

- **Dedicated profiles** always work. What you log in to in the pane stays logged in, in a folder of the plugin's (the status line says where).
- **A copy** works with your own browser open or closed (closed is safer: an open browser may be in the middle of writing). The logins come along when this plugin runs the same browser the profile is from (it does, when that browser is installed) and that browser's key for cookies can be read: on Linux that key is in your desktop's keyring, which a server without a desktop session may not reach. If a site asks you to log in again, that is why; log in once in the pane and it stays. To copy afresh, delete the copy's folder (under the plugin's data folder, in `copies/`) and choose it again.
- **In place** does not work with a current browser, for two reasons that are Chrome's own: it locks a profile while your browser is open with it (one browser at a time), and since version 136 it refuses remote debugging in its own profile folder, whatever is open. So it is offered only for an older browser, and then only with that browser closed.

Changing the profile restarts this browser: its tabs close.

## Safety

- The debugging port listens on **127.0.0.1 only**. Whoever can reach it controls this browser, logged-in sites included: every program you run on this machine can, as it can read your files. Do not forward the port.
- The picture and your input go only between the pane and this server, and only a browser can ask for them: a command or a script is refused.
- Nothing a page shows and nothing you type or paste is written to a log.
- What you paste with the paste button goes to the page's field and nowhere else. AimerOS keeps no copy and sends none of it to a conversation. The page has it, as it has anything you type there.
- The profile keeps the logins you make here until you log out or delete its folder.
