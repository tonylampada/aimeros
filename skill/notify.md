# Push notifications

`aimeros notify "<text>" [--title <t>]` sends a push notification to every device where the user turned notifications on (Settings → Notifications). A tap opens your conversation. It prints `sent to N devices`, or a note on stderr when no device is subscribed.

- The title defaults to the space and conversation name. `--space <s>` opens that space instead of your conversation.
- The user can mute push for a space (Settings → Notifications in that space's scope, or `aimeros settings set push.on false`). From a muted space nothing is sent: stdout stays empty and stderr says `not sent: push notifications are muted for this space`; `POST /api/notify` answers `{sent: 0, muted: true}`. Do not work around it, and do not unmute it yourself.
- Keep the text to one line the user can act on from a lock screen: `Export finished: 50k images in 28 s`, `Blocked: need the staging DB password`, `Tests fail on master after the merge`.

**aimeros already pushes on its own**, while the user is not looking: when a conversation is blocked on a permission or a question, when a turn of 2 minutes or more ends (with the start of your reply), and when a schedule fails. Do not duplicate those with `aimeros notify`: no "I need your input" when you are asking in the conversation, no "done" at the end of a long turn.

**Use it sparingly**, for what the automatic pushes miss. Only for what the user would want to hear while away from the screen:

- a result worth more than the start of your reply: put the outcome in the text (`Export finished: 50k images in 28 s`),
- something that ends outside your turn: a deploy, a CI run or a background job you were watching,
- a failure the user should hear about now, mid-turn.

Never notify for a reply to something the user just asked: they are looking at the chat. Never notify for progress, a step done, or to say you are starting. One notification per event, not one per step.
