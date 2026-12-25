---
description: Show a Slack thread, the user's Slack inbox or a Slack search in a pane, and leave a draft reply for the user to send. Use when the user asks to open, see or answer a Slack message or thread ("open that thread beside me", "abre essa thread do Slack", "draft a reply to this"), or sends you a Slack message to investigate.
---

# Slack plugin

Shows Slack in a pane beside the conversation, read as the user (their own token, kept on the server). The pane is for the user; you never get the token.

```sh
aimeros slack thread https://acme.slack.com/archives/C0123ABCD/p1700000000123456   # a message's thread
aimeros slack draft  https://acme.slack.com/archives/C0123ABCD/p1700000000123456 "Thanks, fixed in #482."
aimeros slack inbox                                 # mentions, unread direct messages, bookmarked messages
aimeros slack search "in:#deploys from:@ines after:2031-03-01 timeout"
```

- **`draft` never posts.** It leaves your text in the reply box of the thread's pane and opens the pane. The user reads it, changes it and sends it themselves, after a confirmation. You cannot send a reply, and there is no way around that: do not look for one. Say in the chat that a draft is waiting.
- A draft replaces the one that was waiting in that thread. Write it as the user would say it, in their language, plain text (Slack turns a bare address into a link).
- The permalink is what Slack's "Copy link" gives. A reply's link (`…?thread_ts=…`) opens its thread on that reply.
- A link to a Slack message that you write in the chat opens in this pane when the user clicks it.
- **Investigate**: the user can press a button on a message to hand it to you. It arrives as a message of theirs that ends with `<pane-ref … url="the permalink">the message's words</pane-ref>`. Open the thread with `aimeros slack thread <that url>` if they should see it beside you.
- Each prints the pane id. `--background` opens it without taking the user away from what they look at; `--space <s>` picks another space.
- "no Slack token yet", "Slack refused the token", a missing scope: the user fixes it in Settings → Plugins → Slack, which has the steps ("How to set this up").
