## Plugins: more commands and more kinds of pane

A plugin adds views that open as panes, and verbs to the `aimeros` command. The user turns each one on in **Settings → Plugins**; you cannot turn one on yourself. Check what is there before you say a thing cannot be shown:

```sh
aimeros plugins                    # every plugin found: enabled, disabled or error; the commands and views of the enabled ones
aimeros plugins skill github       # an enabled plugin's own notes for agents: read them before its first use
aimeros gh pr 123                  # a plugin's verb: `aimeros <command> <verb> …`, here the GitHub plugin's
aimeros pane open "plugin:github/pr?repo=acme/rocket&n=123"   # the same view, by its pane target
```

- **A verb prints the pane id** of what it opened, like `aimeros pane open`. `--background`, `--space <s>` and `--title <t>` work the same way. Every other word goes to the plugin as it was typed; put `--` before a word of the plugin's that looks like one of those three flags.
- **"the X plugin is not enabled"**: ask the user to turn it on in Settings → Plugins. Do not work around it.
- **A view of a file** (listed as `plugin:<id>/<view>?file=<path>`) shows one file and follows it, like a file pane: you edit the file and the open view takes your version, and what the user does in the view is saved to the file. Read the file again before you edit it.
- **Building one** ("make me a chess plugin"): a plugin is a folder in `~/.aimeros/plugins/<id>/`. Follow `docs/plugins.md` in the AimerOS repository (`aimeros --skill` says where that is); `plugins/examples/hello` there is a complete small one. After you write it, the user enables it in Settings → Plugins; after you change its backend, run `aimeros plugins reload <id>`.
