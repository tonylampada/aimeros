## Schedules: work that runs on its own

A schedule is a file in the space's folder. AimerOS checks every 30 seconds and runs what is due as a new tab in that space, with a clock on it. Create one by writing the file; nothing else registers it.

```
<space folder>/.aimeros/schedules/<name>.sh   a script, run with `bash <file>` in the space folder
<space folder>/.aimeros/schedules/<name>.md   a prompt, run by Claude Code in a new terminal
```

A shell schedule keeps its settings in comments at the top:

```sh
#!/bin/bash
# description: Back up the database to the NAS
# every: weekdays 09:00
# timeout: 10m
./scripts/backup.sh && echo "backup ok"
```

A Claude schedule keeps them in frontmatter, and the body is the first message:

```md
---
description: "Summarise the open issues by area"
every: "mondays 08:00"
timeout: 30m
notify: on-fail
---
Read the open issues, group them by area and write a summary to notes/issues.md.
Never close or edit an issue.
```

| Setting | Values | Default |
|---|---|---|
| `description` | one line: what it does and why | the first comment (`.sh`) or the prompt's first line (`.md`) |
| `every` | `09:00` · `09:00, 13:00` · `weekdays 09:00` · `weekends 10:00` · `mondays 08:00` · `monday and thursday 8:00` · `every 2h` · `every 30m` · a 5-field cron like `*/15 * * * *` (local time) | required |
| `timeout` | `30m`, `2h`, `45s`; a bare number is minutes | `30m` |
| `notify` | `on-fail`, `always`, `never` | `on-fail` |
| `paused` | `true` or `false` | `false` |

- **Always write a one-line `description`.** It is shown under the name everywhere the schedule is listed (the Schedules sheet, the space's Schedules pane, the run's tab and `aimeros schedule ls`), and the fallback is rarely a good one.
- **Pass or fail.** A script passes on exit 0. A Claude run passes when its turn ends done; it fails on an error, on the timeout (blocked on a question counts), or when the agent runs `aimeros run fail "<reason>"`. In a Claude schedule, tell the agent when to call it.
- **What the user sees.** A passing run's tab closes itself after about 10 seconds. A failing one stays open with a red dot until the user closes it, and the sidebar's Menu button counts it, as Schedules does inside that menu. Each run's last line (the script's last output line, or the agent's last message) is its summary.
- **Missed runs.** If the machine was off at the due time, the schedule runs once on the next check. If the previous run is still going, the new one is skipped.
- **The space owns it by folder.** When the space is closed the schedule pauses and shows as "no space". A new space on the same folder takes it back.
- **History.** The last 200 runs per schedule are kept, with the shell output or the Claude transcript.

```sh
aimeros schedule ls                    # every schedule: name, space, when, next or state, last result
aimeros schedule run backup            # run now, as a tab; prints the run id and terminal
aimeros schedule pause backup          # writes "paused: true" into the file; resume writes false
aimeros schedule runs backup [--json]  # id, start, result, duration, exit code, summary
aimeros run fail "Gmail token expired" # inside a run: mark it failed
aimeros pane open schedules            # the space's Schedules pane: a card per schedule, its script, its runs
```

The user sees them in the sidebar's Schedules sheet (every space) and in the space's Schedules pane (the pane adder's first entry, or `aimeros pane open schedules`). Both show each schedule's script or prompt and an Edit button that opens the file as a pane. The pane's New schedule form writes the same file you would.

A name in two spaces' folders needs `--space`. Editing the file is always fine: the file is the only source of truth, and AimerOS re-reads it when it changes.
