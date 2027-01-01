# Voice settings and inheritance

`aimeros settings get` shows effective settings for the current terminal. Use `--space <name or id>` for a particular space, or `--global` for defaults shared by all spaces. Outside a terminal with no space selected, the default is global. Check `aimeros space show --json` for the raw `voice` override.

```sh
aimeros settings get --global voice
aimeros settings get voice.tts.voices
aimeros voice status
aimeros settings set --global voice.tts.voices.pt "$pt_voice_id" voice.tts.voices.en "$en_voice_id"
aimeros settings set --space Research voice.tts.voices.en "$voice_id" voice.stt.language pt
aimeros settings set --global voice.stt.language en voice.tts.params.cfg_value 2 voice.tts.params.inference_timesteps 14
aimeros settings set --global voice.tts.speed.pt 1.5 voice.tts.speed.en 1
```

**What a space can override:** the read-aloud voice of each language (`voice.tts.voices.pt`, `voice.tts.voices.en`) and its speed (`voice.tts.speed.pt`, `voice.tts.speed.en`), the dictation language (`voice.stt.language`), the theme, the sounds and push (`push.on`). The servers (`voice.stt.url`, `voice.tts.url`), who speaks (`voice.tts.engine`) and the engine parameters (`voice.tts.params.*`) are global only: in a space the CLI and `PATCH /api/space/voice` refuse them, so pass `--global`. "Auto-read new replies" is a setting of each device, not of a space.

**A voice per language.** Read-aloud picks the voice by language: the server splits the text into paragraphs, detects Portuguese or English in each (`lib/lang.js`, function words and accented letters, no model), and reads each run of one language with `voice.tts.voices.pt` or `voice.tts.voices.en`. A paragraph it cannot tell (short, or code) takes the language of the one before; the first falls back to `voice.stt.language`, then `pt`. This covers the app and the browser extension's read-aloud alike. A request that names a voice uses it for everything.

Choose each `voice_id` from the status response's `tts.voices`, by its `langs` (`["pt"]` or `["en"]`; a voice with no `langs` speaks both). Each write changes only the named fields. Other fields continue to inherit future global changes. Values persist in AimerOS state and update connected clients.

- `voice.stt.url` and `voice.tts.url` take HTTP(S) service URLs. Use an empty string (`''`) to turn either off. Read [voice-setup.md](voice-setup.md) to discover and verify endpoints.
- `voice.stt.language` accepts a language code like `pt` or `null` for automatic detection. `voice.tts.voices.pt null` (or `.en`) delegates that language's voice to the engine. The old single `voice.tts.voice` is gone: AimerOS moves a stored one into the slot of the language its voice speaks (both, when the engine gives no `langs`) as soon as the engine lists its voices.
- `voice.tts.speed.pt` and `voice.tts.speed.en` are how fast each language's voice is played in the app: `1`, `1.2`, `1.5` or `2` (anything else is refused), `1` when never set. The page speeds the audio up as it plays and keeps the pitch; the engine is not asked for anything different, so `aimeros voice test` and the browser extension's read-aloud are not affected. A reply in both languages plays each part at its own speed.
- `voice.tts.engine` is who speaks a reply: `server` (the default: the engine at `voice.tts.url`) or `browser` ("Browser voice" in Settings → Voice: each device's browser speaks with its own speech synthesis, and no speech server is needed). Global only. With `browser` the voice of each language is picked on each device, in its Settings → Voice, and is kept in that browser: `voice.tts.voices.*` are the server's and are not used; the speeds still apply. `aimeros voice test` and the extension's read-aloud still go to the server. Inside the AimerOS app (Android, iPhone) the phone itself speaks, with its own voices, also in a call with the screen locked; a language the phone has no voice for is said so in Settings → Voice and in the call. An app from before that cannot (Android) or speaks a call only while AimerOS is on the screen (iPhone): Settings → Voice says to update it.
- `voice.tts.params.cfg_value` is numeric. `voice.tts.params.inference_timesteps` is a positive integer.
- `aimeros settings set --space Research voice null` clears the space's voice and language overrides. Use it when the user wants the global configuration back.

## Sounds

Short sounds the page plays while AimerOS is open (not push). Off by default. `sounds.on` (`true`/`false`), `sounds.volume` (0–1), and one sound per event: `sounds.reply` (an agent finished its turn), `sounds.blocked` (waiting for the user), `sounds.error` (an agent stopped on an error), `sounds.say`, `sounds.run` (a schedule passed), `sounds.fail` (a schedule failed). A sound is `ding`, `ping`, `pop`, `chime`, `knock`, `soft` or `none`. Each sound that plays also shows a small notice naming the space and the conversation; `sounds.toast false` (global) turns the notices off. In a space, `sounds.on false` silences it and `sounds null` brings the global ones back; set voice, sounds and push in separate calls there.

```sh
aimeros settings set --global sounds.on true sounds.reply chime
aimeros settings set --space Research sounds.on false
```

## Push

`push.on` (default `true`) says whether agents in a space can send push notifications (`aimeros notify`). Globally it is the default for every space; in a space, `push.on false` mutes that space, `push.on true` keeps it on whatever the global default says, and `push.on null` inherits again. A notify with no space is never muted. A muted space also gets no automatic push. The automatic pushes are global only, all on by default: `push.blocked` (a conversation waiting for the user), `push.long` (a long turn ended), `push.schedule` (a schedule failed), `push.usage` (Claude or Codex passed 90% of its 5-hour or weekly limit; once per window), and `push.longMin` (minutes a turn must last to count as long, 1 to 120, default 2). See [notify.md](notify.md).

```sh
aimeros settings set --space Research push.on false
aimeros settings set --global push.on true
aimeros settings set --global push.longMin 5 push.schedule false
```

## Browser extension

The browser extension's settings are global and shared by every browser connected to this AimerOS (the user also sees them in Settings → Extension). `extension.sites.slack`, `extension.sites.whatsapp`, `extension.sites.github` (`true`/`false`, default `true`): whether that site gets the AimerOS button on its messages and its own capture (author, link, chat). `extension.unlocked`: the domains that may open in the browser pane even when they refuse to be framed, as one comma-separated list that replaces the stored one (`''` empties it); a domain covers its subdomains. A connected browser follows a change within a minute, at once when AimerOS is open in it.

```sh
aimeros settings get --global extension
aimeros settings set --global extension.sites.slack false
aimeros settings set --global extension.unlocked "example.com,docs.example.org"
```
