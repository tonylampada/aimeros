---
description: Show a Slack thread, a Slack channel, the user's Slack inbox or a Slack search in a pane, and leave a draft reply or message for the user to send. Use when the user asks to open, see or answer a Slack message, thread or channel ("open #deploys", "abre o canal X", "open that thread beside me", "abre essa thread do Slack", "draft a reply to this"), or sends you a Slack message to investigate.
---

# Slack plugin

Shows Slack in a pane beside the conversation, read as the user (their own token, kept on the server). The pane is for the user; you never get the token.

```sh
aimeros slack channel deploys                       # a channel as a conversation: the newest messages, live
aimeros slack channel https://acme.slack.com/archives/C0123ABCD    # by its link, or by its id (C…, D… for a direct message)
aimeros slack thread https://acme.slack.com/archives/C0123ABCD/p1700000000123456   # a message's thread
aimeros slack draft  https://acme.slack.com/archives/C0123ABCD/p1700000000123456 "Thanks, fixed in #482."   # a reply in that thread
aimeros slack draft  deploys "Shipping v2.4.3 at noon."            # a message to the channel
aimeros slack draft  deploys "$(cat update.md)"                    # a longer one, written in Markdown in a file
aimeros slack draft  deploys "The graph after the fix:" --file p95.png   # with a picture; --file may repeat
aimeros slack inbox                                 # mentions, unread direct messages, bookmarked messages
aimeros slack search "from:@ines after:2031-03-01 timeout"
```

- **To show a channel, use `channel`, not `search in:#channel`.** The channel view reads the channel itself, so a message sent a moment ago is there, and new ones show by themselves; search only knows what Slack has indexed, which lags. Use `search` to find something across channels.
- A channel's name goes without the `#` (`deploys`), or quoted (`"#deploys"`): a bare `#` starts a comment in a shell. A name is found among the public channels and the private ones the user is in; a direct message or a group message is named by its id or its link.
- **`draft` never posts.** It leaves your text in the box of the pane (the thread's for a permalink, the channel's for a channel) and opens the pane. The user reads it, changes it and sends it themselves, after a confirmation. You cannot send a reply or a message, and there is no way around that: do not look for one. Say in the chat that a draft is waiting.
- **You cannot react.** Reactions are the user's own taps in the pane; there is no verb for them.
- A draft replaces the one that was waiting there. Write it as the user would say it, in their language.
- **A picture with a draft: `--file <path>`**, once per file (`--file a.png --file b.pdf`), ten at most. It goes with the text as one message when the user sends it, and the pane shows it beside the text, with a ✕ to take it off.
  - Only a picture (png, jpeg, gif, webp) or a PDF, 20 MB at most each. It is read when you run the verb, from the path as your terminal sees it (relative to where you are), and a copy waits with the draft: the file can change or go afterwards.
  - Your next draft there replaces your files as it replaces your text: name again the ones that should stay. Files the user attached themselves stay.
  - A draft can be files alone: `aimeros slack draft deploys --file shot.png`.
  - "the token lacks the scope files:write": the user adds that scope to their Slack app (Settings → Plugins → Slack says how). Leave the draft without the file and tell them.
- **Write a draft in Markdown.** It is posted as Slack's own formatted text, and the pane shows the user how it will look before they send it.
  - `**bold**`, `*italic*` or `_italic_`, `~~strike~~`, `` `code` ``, a block of code between two ` ``` ` lines, a quote (`> ` at the start of a line).
  - A link with a name is `[the runbook](https://…)`. A bare address is a link too, and a `:shortcode:` is its emoji, the workspace's own included.
  - A list is `- ` or `* ` (or `1. `) at the start of a line. A sub-item sits under its item, indented by two spaces or more.
  - `*x*` is italic, as in Markdown. Slack's own marks are text here: for bold write `**x**`, for a link `[label](address)`, never `<address|label>`.
  - Slack has no headings and no tables. Use a bold line and a list.
  - To name a person, write `@` and their name as Slack shows it (`@Ines Calder`), their handle, or `<@U…>` with their id. It becomes a real mention: they are notified when the user sends it, and the pane shows who before that. A first name works when only one person has it; the verb's answer says which names it found and which stayed text (two people answer to it, or nobody does). Name only people who need to act.
  - A group of people is named the same way, by its handle (`@courier-team`): everyone in it is notified when the user sends it, and the verb's answer says it is a group and of how many. Name a group only when the user asked for the group.
  - `@channel`, `@here` and `@everyone` stay text and notify no one.
  - Line breaks are real line breaks: a quoted string of several lines, or `"$(cat file.md)"`. A typed `\n` stays `\n`.
- The permalink is what Slack's "Copy link" gives. A reply's link (`…?thread_ts=…`) opens its thread on that reply.
- A link to a Slack message or channel that you write in the chat opens in this pane when the user clicks it.
- Opening a channel marks nothing as read.
- **Investigate**: the user can press a button on a message to hand it to you. It arrives as a message of theirs that ends with `<pane-ref … url="the permalink">the message's words</pane-ref>`. Open the thread with `aimeros slack thread <that url>` if they should see it beside you.
- Each prints the pane id. `--background` opens it without taking the user away from what they look at; `--space <s>` picks another space.
- "no Slack token yet", "Slack refused the token", a missing scope: the user fixes it in Settings → Plugins → Slack, which has the steps ("How to set this up").
