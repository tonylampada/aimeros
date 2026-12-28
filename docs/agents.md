# AimerOS for agents

The user sees your terminal in a space with conversations and panes. Run `aimeros space show` to see the folder, tabs, child terminals and panes. A child started with `hc run` inherits its parent's space. While you are running, the user gets no sound, notice, unseen mark or push about that child's status: it reports to you, so pass on what matters with `aimeros say` or `aimeros notify`. Use `--space <id or name>` or `AIMEROS_SPACE` to override `HC_TERMINAL_ID`. Names work with or without the leading emoji.

## Set up voice for the user

Follow [voice-setup.md](../skill/voice-setup.md) for service discovery, installation and a verified round trip with `aimeros voice status` and `aimeros voice test`. For changing a voice or restoring inheritance, read [settings.md](../skill/settings.md) before using `aimeros settings get` or `aimeros settings set`.

## Show work beside the conversation

Read [panes.md](../skill/panes.md) for live files, framing and pane lifetime. Use `aimeros pane open <target> --title <name>` and add `--background` for unsolicited material. Use `pane list`, `pane switch <id>` and `pane close <id>` to manage the space's panes.

## Plugins

Read [plugins.md](../skill/plugins.md). A plugin adds views and `aimeros <command> <verb>` commands; the user turns each one on in Settings → Plugins. `aimeros plugins` lists them, `aimeros plugins skill <id>` prints an enabled plugin's own notes. With the GitHub plugin on, `aimeros gh pr <url | owner/repo#n | n>` opens a pull request beside the conversation. To build one for the user, follow `docs/plugins.md`.

## Schedules

Read [schedules.md](../skill/schedules.md). A schedule is `.aimeros/schedules/<name>.sh` or `<name>.md` in the space's folder, with `every:` in its header. Use `aimeros schedule ls|run|pause|resume|runs <name>`, and `aimeros run fail "<reason>"` inside a run to mark it failed.

## Fork a conversation

`aimeros conv fork` opens a new tab in your space where the same agent starts on a copy of your conversation so far, and prints the new terminal's address; yours goes on as it is. Name another terminal to fork that one: `aimeros conv fork <terminal>`. Claude Code and Codex fork; Antigravity and a shell do not, and a conversation with no first message has nothing to copy. The user has the same in a conversation's ⋯ menu. Talk to the fork with `hc send <terminal> "…"`.

## Messages

Use `aimeros say "The export finished in 24 seconds."` for a result, blocker or decision. The user can pin this highlighted message. It goes to your terminal unless you pass `--to <terminal>`.

Use `aimeros notify "Export finished: 50k images in 28 s"` to push to the user's phone while they are away. AimerOS already pushes on its own for a blocked conversation, a long turn ending and a failed schedule: do not duplicate those. Never for a reply to what they just asked. A tap opens your conversation. Read [notify.md](../skill/notify.md).

## Running the CLI

`AIMEROS_URL` defaults to http://127.0.0.1:7330. AimerOS opens only for paired devices; on its own machine the CLI reads that machine's key from AimerOS's state folder, so there is nothing to set up (elsewhere, set `AIMEROS_KEY`). When the user asks for a pairing code for a phone or another computer, run `aimeros pair` and give them the code and the link; `aimeros open` opens AimerOS in this computer's browser, already paired; `aimeros devices` lists the paired devices. Add `--json` to pane and space commands for structured output. Empty lists produce a note on stderr. Exit 1 indicates a failed request or test, exit 2 a usage error.

`aimeros skill install` copies the complete skill into `~/.claude/skills/aimeros/`, and the notes of each enabled plugin into `~/.claude/skills/aimeros-<id>/`, so a plugin is found by what the user asks for; run it again after a plugin is turned on. Pass `--dir <skills directory>` for another agent. For plain terminal access, run `aimeros --skill voice-setup`, `aimeros --skill settings`, `aimeros --skill panes`, `aimeros --skill schedules` or `aimeros --skill plugins`.
