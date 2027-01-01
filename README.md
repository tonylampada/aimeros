# AimerOS

**[aimeros.dev](https://aimeros.dev)** · [Try the demo in your browser](https://aimeros.dev/demo.html) · Say "Aimer-OS".

## Sit next to your agents.

AimerOS is the interface I made for the agents I already use, Claude Code and Codex. You talk on one side, and the work happens in front of you both on the other: a page being built, a plan, a pull request, a browser the agent drives.

https://github.com/user-attachments/assets/a23adeb4-6e3a-4fff-ace6-a0adab7a24c1

It is opinionated about one thing: **one space, one aim.** AimerOS is a window onto [herdr](https://herdr.dev): its spaces, terminals, and the agents running in them. Each space is one aim, the problem you're focused on. The conversation runs on one side, and the panes you watch sit on the other. Agents open, switch and close those panes alongside you, and the panes stay with the space as you move between conversations.

It runs on your machine, and it is the same on a desk, a tablet and a phone. You can type or dictate, and it can read the replies aloud.

The rest of your process lives in your repos, like how leads, workers or a chief of staff behave. AimerOS doesn't care which.

![A space in AimerOS: spaces on the left, an agent's conversation in the middle, the plan it is working from as a pane on the right](docs/screenshots/desktop.png)

<table><tr>
<td width="62%"><img src="docs/screenshots/schedules.png" alt="The Schedules pane: scripts and prompts that run on their own in this space"></td>
<td><img src="docs/screenshots/phone.png" alt="The same conversation on a phone"></td>
</tr><tr>
<td>Schedules: scripts and prompts that run on their own, each run a new tab.</td>
<td>The same space on a phone.</td>
</tr></table>

Open a space at `/` to pick a theme and switch between chat and the live terminal. Panes stay with the space as you move between conversations. From a herdr terminal, run `bin/aimeros pane open README.md` to show this file in that space, or `bin/aimeros --skill` for the CLI manual.

## Run it

AimerOS does not run terminals itself: it is a window onto **herdr**. You need:

- **[herdr-core](https://github.com/herdrdev/herdr-core)** (`hc`) on the same machine. It runs the terminals and keeps the spaces and tabs AimerOS shows. Without it AimerOS has nothing to show. Install it with:

  ```sh
  curl -fsSL https://releases.herdr.dev/core/install.sh | sh
  hc --version   # check that it is on your PATH
  ```

- **Node 22.9** or newer.
- **[Claude Code](https://claude.com/claude-code)** or Codex, for agent conversations. Plain shells work without them.

Then:

```sh
git clone https://github.com/tonylampada/aimeros && cd aimeros
npm install
mkdir -p ~/.local/bin && ln -sf "$PWD/bin/aimeros" ~/.local/bin/aimeros   # the `aimeros` command, for you and your agents
npm start
```

On Linux `npm install` compiles node-pty, so it needs python3, make and g++.

`npm start` keeps running in its terminal. The first time, it prints a link there: open it, and this computer's browser is paired. AimerOS opens only for devices paired with it; any other browser that reaches it gets a page that asks for a pairing code (see [Devices and pairing](#devices-and-pairing)).

Any time later, in another terminal:

```sh
aimeros open
```

It opens AimerOS in this computer's browser, already paired. If the shell answers `aimeros: command not found`, `~/.local/bin` is not on your PATH: add it, or run `bin/aimeros open` from the AimerOS folder.

**An agent installing this for someone**: start it so that it keeps running after your turn ends, make the `aimeros` link above, then run `aimeros open`. If no browser can be opened from where you run, it prints a link instead: give them that link, not the bare address, which only asks for a pairing code.

## Configure

It listens on loopback by default. To change that, copy `.env.example` to `.env` and edit it:

```sh
AIMEROS_HOST=127.0.0.1
AIMEROS_PORT=7330
```

Set `AIMEROS_HOST` to your Tailscale IP to reach it from your phone, or keep loopback and put `tailscale serve` in front of it for an `https://` address. `.env.example` lists the other variables.

## Devices and pairing

AimerOS gives whoever opens it your terminals and your agents, so it opens only for devices you paired. A paired device holds a long random key; the server keeps only its hash.

- **This computer's browser**: `bin/aimeros open`.
- **Another device** (a phone, another computer): open AimerOS there. It shows **Pair this device** and asks for a six-digit code. Get the code on the computer where AimerOS runs:

  ```sh
  bin/aimeros pair                             # prints the code, a link and (in a terminal) its QR code
  bin/aimeros pair --url https://your-address  # the link and the QR code for that address
  ```

  Type the code on the device, or scan the QR code with it. An agent on that computer can run `aimeros pair` for you. A code is good for five minutes and for one device; wrong codes are held back with a growing wait.
- **From a device that is already paired**: **Settings → Devices → Pair new** shows a code and its QR code.
- **No paired device at hand** (a new phone, and AimerOS is how you reach that computer): get to the computer another way, over ssh or at its own keyboard, and run `aimeros pair` there.

**Settings → Devices** lists the paired devices with when each was paired and last seen. Rename one, **Revoke** it (it is back on the pairing page at once, and what it had open stops), or **Sign out this device**. From a terminal: `aimeros devices`, `aimeros devices revoke <id>`.

The CLI, agents and other programs on AimerOS's own computer use that computer's key, which the server writes on its first start to `~/.local/state/aimeros/local.key`, readable by you only. Nothing has to be set up: `aimeros pane open …` works as before. A program on another machine sets `AIMEROS_KEY`.

Over the network, use `https://` or a Tailscale address. Plain `http://` from any other address is refused with a page that says so, because the key would travel in the clear. `http://localhost` works on the computer itself. Requests that `tailscale serve` passes on arrive from this machine, and still need a key: no address is trusted without one.

To turn all of this off, start AimerOS with `AIMEROS_AUTH=off` (in `.env`, or in the service's environment). Then anyone who reaches it gets in, as before pairing existed. Use it to get back in if pairing locks you out, not as a way to run.

The sidebar's menu shows how much of Claude's and Codex's limits you have used, and **Usage by space**: what each space's conversations would cost at API list prices over the last 7, 14 or 30 days, workers counted in their lead's space.

A conversation's ⋯ menu has **Fork conversation**: a new tab in the same space where the same agent (Claude Code or Codex) goes on from a copy of the conversation so far, so you can try another way without losing this one. On a phone it is also on a held tab. Agents have it as `aimeros conv fork`.

Configure dictation and spoken replies in **Settings → Voice**, globally or for one space. Empty service URLs turn them off. With no speech server, choose **Browser voice** there: replies are spoken by each device's own browser, with its voices (not in the Android app; in the iPhone app, a call is spoken only while AimerOS is on the screen). The [voice setup guide](skill/voice-setup.md) covers local Whisper and VoxCPM services and the CLI; for the services themselves, see [whisper_server](https://github.com/tonylampada/whisper_server) (dictation) and [voxbench](https://github.com/tonylampada/voxbench) (VoxCPM2, read aloud). Microphone access requires HTTPS or localhost. On Tailscale, `tailscale serve` gives you HTTPS.

Press **?** for the keyboard shortcuts: a quick switcher (⌘K, or Alt+K on Windows and Linux), tabs and spaces, the blocked card's 1–9, Esc to interrupt, and push-to-talk (hold Right ⌥, or Ctrl+Space). They work from inside the terminal, and keys that are no shortcut still reach your shell. Change or turn off any of them, per device, in **Settings → Keyboard**.

Push notifications from agents (`aimeros notify`) need HTTPS too, and on iPhone the Home Screen web app: see [notifications](docs/notifications.md), then **Settings → Notifications → Enable**.

## Plugins

A plugin adds panes, server routes and `aimeros` commands. These come with AimerOS, and each is off until you turn it on in **Settings → Plugins**. Nothing is downloaded. An enabled plugin's backend runs on your machine as you, so enable only what you trust.

### GitHub

Say "open PR 482" and it opens beside the conversation, with the diff, the checks and the threads. One click hands a comment to the agent.

![A pull request in a pane, with its checks, its reviews and the conversation](docs/screenshots/plugins/github-wide.webp)

- It uses the `gh` CLI you are already signed in to. There is no token to set up.
- A pull request shows its description, checks, review threads and comments, and you write the review there: comments on lines, approve, request changes.
- The diff is unified or side by side, with what changed inside a line marked word by word. Unchanged code opens 20 lines at a time.
- A click on a github.com link to a pull request or an issue opens it in the pane (Cmd or Ctrl+click still goes to GitHub). Agents use `aimeros gh pr 123`.
- It works the same on a phone.

### Slack

Threads, channels and your inbox. An agent can leave a reply ready, and it waits there until you press Send.

![A Slack thread in a pane, with a reply written and not sent yet](docs/screenshots/plugins/slack-wide.webp)

- It reads Slack with the token of a Slack app you create in your own workspace. Settings → Plugins has the steps, and the token never reaches a browser.
- A pane shows a thread, a channel as a live conversation, your inbox (mentions, unread direct messages, bookmarks) or Slack's search.
- A click on a Slack permalink opens the thread beside the conversation, and a channel's link or name opens the channel.
- An agent leaves a draft with `aimeros slack draft <permalink | channel> "<text>"`. Only you post it, after reading it as Slack will show it.
- A draft is Markdown, posted with real formatting. `@name` becomes a real mention (a person or a user group), typing `@` lists who to pick from, and the pane says who is notified before you send. `@channel` and `@here` stay text.
- A draft can carry files: paste a screenshot in its box, drop a file on the pane or pick one, and they go with the words as one message. An agent adds one with `--file <path>`.
- Reactions are yours to tap. "Investigate" hands a message to the agent, and "Follow" notifies you of new replies.

### Agent browser

A real Chrome that your agent drives while you watch. Take over when you want. The passwords are yours to type.

![The agent's browser in a pane, stopped at a sign-in form](docs/screenshots/plugins/browser-wide.webp)

- It needs Chrome or Chromium on the machine. It runs headless, and the pane shows it live.
- You can click, type, scroll, paste and switch tabs in the pane, on a phone too. Sign in yourself and let the agent go on.
- Agents drive it through its debugging port: `aimeros browser open [url]`, `aimeros browser endpoint`.
- The profile is the plugin's own, or a copy of one of yours.

### Fly

An endless calm world with music, for when a build takes too long.

![A bird over green hills and the sea, in a pane](docs/screenshots/plugins/fly-wide.webp)

- Steer with the arrows or WASD, or by tilting the phone. The page composes the music.
- There is nothing to set up.
- It is based on [Fly With Me](https://github.com/kunchenguid/fly-with-me) and the music of [Infinitary](https://github.com/infinitary-labs/infinitary-apps), both by Kun Chen.

### Yours

When one is missing, ask an agent to make it ("make me a recipes plugin"). It lives in a tab like the others.

![A recipes plugin in a pane: fish tacos for four, with the quantities and the steps](docs/screenshots/plugins/recipes-wide.webp)

- A plugin is a folder. Yours live in `~/.aimeros/plugins/`, outside this repo.
- The guide the agent follows is [docs/plugins.md](docs/plugins.md), and `plugins/examples/hello` is a complete small one.
- A view can ask for the device's location, tilt, camera, voice and a screen that stays on, each named in its manifest.

## Browser extension

`extension/` is a Chrome extension (Manifest V3, plain JS). Load it unpacked from `chrome://extensions` (Developer mode → Load unpacked → the `extension` folder), then open AimerOS's **Settings → Extension** and click **Connect this browser** (or set the AimerOS address on the extension's options page). Its settings (sites on or off, unlocked sites) are in **Settings → Extension** and are shared by every browser you connect. It adds:

- **Send to AimerOS** (right-click, or `Alt+Shift+S`): the selection, the page and, on Slack, the message's author and link go to a live agent conversation or start a new Claude or Codex one in a space, with your prompt on top.
- **Read aloud** (`Alt+R`, or right-click): the selection in the AimerOS voice. Press it again, or `Esc`, to stop. Works inside frames, the browser pane included.
- **Unlock** for the browser pane: a site that refuses to be framed gets an "Unlock" button there; the extension then drops that domain's framing headers in AimerOS's frames only.

[extension/README.md](extension/README.md) has the details and the limits.
