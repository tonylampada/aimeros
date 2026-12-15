# Push notifications

`aimeros notify "<text>" [--title <t>]` sends a push notification to every device where the user turned notifications on (Settings → Notifications). A tap opens your conversation. It prints `sent to N devices`, or a note on stderr when no device is subscribed.

- The title defaults to the space and conversation name. `--space <s>` opens that space instead of your conversation.
- Keep the text to one line the user can act on from a lock screen: `Export finished: 50k images in 28 s`, `Blocked: need the staging DB password`, `Tests fail on master after the merge`.

**Use it sparingly.** Only for what the user would want to hear while away from the screen:

- a long task finished,
- you are blocked and need the user,
- something failed that the user should know about.

Never notify for a reply to something the user just asked: they are looking at the chat. Never notify for progress, a step done, or to say you are starting. One notification per event, not one per step.
