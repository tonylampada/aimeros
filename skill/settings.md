# Voice settings and inheritance

`aimeros settings get` shows effective settings for the current terminal. Use `--space <name or id>` for a particular space, or `--global` for defaults shared by all spaces. Outside a terminal with no space selected, the default is global. Check `aimeros space show --json` for the raw `voice` override.

```sh
aimeros settings get --global voice
aimeros settings get voice.tts.voice
aimeros voice status
aimeros settings set --space Research voice.tts.voice "$voice_id" voice.stt.language pt
aimeros settings set --global voice.stt.language en voice.tts.params.cfg_value 2 voice.tts.params.inference_timesteps 14
```

**What a space can override:** the read-aloud voice (`voice.tts.voice`), the dictation language (`voice.stt.language`), the theme, the sounds and push (`push.on`). The servers (`voice.stt.url`, `voice.tts.url`) and the engine parameters (`voice.tts.params.*`) are global only: in a space the CLI and `PATCH /api/space/voice` refuse them, so pass `--global`. "Auto-read new replies" is a setting of each device, not of a space.

Choose `voice_id` from the status response's `tts.voices`. Each write changes only the named fields. Other fields continue to inherit future global changes. Values persist in aimeros state and update connected clients.

- `voice.stt.url` and `voice.tts.url` take HTTP(S) service URLs. Use an empty string (`''`) to turn either off. Read [voice-setup.md](voice-setup.md) to discover and verify endpoints.
- `voice.stt.language` accepts a language code like `pt` or `null` for automatic detection. `voice.tts.voice null` delegates voice choice to the engine.
- `voice.tts.params.cfg_value` is numeric. `voice.tts.params.inference_timesteps` is a positive integer.
- `aimeros settings set --space Research voice null` clears the space's voice and language overrides. Use it when the user wants the global configuration back.

## Sounds

Short sounds the page plays while aimeros is open (not push). Off by default. `sounds.on` (`true`/`false`), `sounds.volume` (0–1), and one sound per event: `sounds.reply` (an agent finished its turn), `sounds.blocked` (waiting for the user), `sounds.say`, `sounds.run` (a schedule passed), `sounds.fail` (a schedule failed). A sound is `ding`, `ping`, `pop`, `chime`, `knock`, `soft` or `none`. In a space, `sounds.on false` silences it and `sounds null` brings the global ones back; set voice, sounds and push in separate calls there.

```sh
aimeros settings set --global sounds.on true sounds.reply chime
aimeros settings set --space Research sounds.on false
```

## Push

`push.on` (default `true`) says whether agents in a space can send push notifications (`aimeros notify`). Globally it is the default for every space; in a space, `push.on false` mutes that space, `push.on true` keeps it on whatever the global default says, and `push.on null` inherits again. A notify with no space is never muted. A muted space also gets no automatic push. The automatic pushes are global only, all on by default: `push.blocked` (a conversation waiting for the user), `push.long` (a long turn ended), `push.schedule` (a schedule failed), and `push.longMin` (minutes a turn must last to count as long, 1 to 120, default 2). See [notify.md](notify.md).

```sh
aimeros settings set --space Research push.on false
aimeros settings set --global push.on true
aimeros settings set --global push.longMin 5 push.schedule false
```
