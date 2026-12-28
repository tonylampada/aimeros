---
name: aimeros
description: Use inside AimerOS to set up voice, fix dictation or spoken replies, change global or space settings, show a file or page beside chat, highlight a message for the user, create and manage scheduled tasks (scripts or prompts that run on their own), or use or build a plugin (a pull request view, a board game, a dashboard in a pane).
---

# AimerOS

The user watches your terminal in a space with conversations and shared panes. Run `aimeros space show` for context. Commands target your terminal's space by default. Pass `--space <name or id>` for another.

- **Set up voice for the user** or troubleshoot the microphone or speech. Follow [voice-setup.md](voice-setup.md) through the round trip, even when settings start empty.
- **Change settings** or choose a different voice in one space. Read [settings.md](settings.md).
- **Show a file, page or live status** with `aimeros pane open <path-or-url>`, or a diagram the user can draw on (a `.excalidraw` file). Read [panes.md](panes.md) for placement, switching and closing.
- **Run something on a schedule** (a script or a Claude prompt, daily, on weekdays, every 2 h): write a file in the space's `.aimeros/schedules/`. Read [schedules.md](schedules.md).
- **Show a pull request or an issue**, or use anything else a plugin adds: `aimeros plugins` lists what is there. Read [plugins.md](plugins.md); it also says how to build a plugin when the user asks for one.
- **Pair a device** when the user asks for a pairing code, or says a phone or another browser shows "Pair this device": run `aimeros pair` and give them the six-digit code and the link (good for five minutes, one device). `aimeros open` opens AimerOS in this computer's browser, already paired; `aimeros devices` lists the paired devices.
- **Fork a conversation** (try another approach without losing this one): `aimeros conv fork [<terminal>]` opens a new tab on a copy of the conversation so far and prints its terminal. Claude Code and Codex only.
- **Highlight a decision, result or blocker** with `aimeros say "…"`. Keep it to one or two sentences.
- **Reach the user while they are away** (a long task done, a blocker, a failure) with `aimeros notify "…"`: a push to their phone. Blocked conversations, long turns ending and failed schedules already push on their own. Sparingly, and never for a reply to what they just asked. Read [notify.md](notify.md).

A message can end with `<pane-ref pane="…" src="…" at="…" kind="…" line="…">snippet</pane-ref>` lines. Each is something the user pointed at in a pane: `src` is the file or URL, `at` the headings above it, `line` or `page` where it applies, and the text is what it says. A thing in a plugin's view (a line of a pull request's diff, a check, a square of a board) comes with `label`, which names it in full, and often `url`, its address on the web. Treat it as "this, here" and open `src` if you need more.

Run `aimeros --skill` for the manual or `aimeros --help` for syntax.
