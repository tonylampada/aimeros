# Set up voice for the user

## 1. Find the services

For “set up voice for me”, configure global defaults and verify the caller's space. If the user asks for only this space, use `--space <id>` throughout. Check existing settings first so working URLs and voice choices survive.

```sh
aimeros settings get --global voice
aimeros settings get voice
aimeros voice status
ss -ltnp
docker ps --format '{{.Names}} {{.Image}} {{.Ports}}'
systemctl --user list-units --type=service --all | grep -Ei 'whisper|voxcpm|speech|stt|tts'
```

Run discovery on the host running AimerOS. Loopback URLs resolve there. If a tool is missing, use the other checks. Probe the discovered ports and these common defaults even when both settings are empty.

```sh
stt=http://127.0.0.1:8878
tts=http://127.0.0.1:8883
curl -fsS --max-time 5 "$stt/health"
curl -fsS --max-time 5 "$stt/openapi.json" | grep -Eo '"/(transcribe|v1/audio/transcriptions)"'
curl -fsS --max-time 5 "$tts/v1/voices"
```

- **Dictation** uses faster-whisper to turn audio into text. Look for multipart POST `/transcribe` with `file` and optional `language`. For an OpenAI-compatible server, set `stt` to its full `/v1/audio/transcriptions` URL. The proxy sends model `whisper-1`. A missing OpenAPI document alone says little. Verify by transcribing audio in step 3.
- **Read aloud** uses VoxCPM to turn text into speech. Check for a voice list and POST `/v1/audio/speech`. Set `tts` to the base before `/v1`. Pick a listed ID matching the user's language, using `langs` when available. Preserve an existing valid choice. If the engine has only a default voice, use `null`.
- **Missing service** — check for a stopped matching user unit or container and start it if appropriate. If absent, install one: [voice-install.md](voice-install.md) (`aimeros --skill voice-install`) points to ready-made servers, [whisper_server](https://github.com/tonylampada/whisper_server) for dictation and [voxbench](https://github.com/tonylampada/voxbench) (VoxCPM2) for read aloud, which match the default ports above. Repeat the probes until the endpoints respond. Use trusted services since they receive microphone audio or message text.

## 2. Save the working endpoints

Replace the example IDs with IDs from the list: one voice whose `langs` has `pt`, one with `en` (a voice with no `langs` can fill either). Omit fields already configured correctly. Leave language automatic unless the user requested a language. The last two fields tune VoxCPM and can be omitted for other engines.

The voice settings, all under `voice.`:

| Setting | Value | A space can override |
| --- | --- | --- |
| `stt.url`, `tts.url` | service URL, `''` turns it off | no |
| `stt.language` | a code like `pt`, or `null` for automatic | yes |
| `tts.voices.pt`, `tts.voices.en` | a listed voice ID, or `null` for the engine's default | yes |
| `tts.speed.pt`, `tts.speed.en` | `1`, `1.2`, `1.5` or `2`: how fast that voice is played, pitch kept. `1` when never set | yes |
| `tts.params.cfg_value`, `tts.params.inference_timesteps` | VoxCPM tuning | no |
| `tts.engine` | `server` (default) or `browser`: replies spoken by each device's browser, with no speech server | no |

**No speech server, and the user does not want one:** `aimeros settings set --global voice.tts.engine browser`. Read-aloud then works at once in any browser that has speech synthesis, with that device's voices (picked in Settings → Voice on each device). Inside the AimerOS app the phone itself speaks, also in a call with the screen locked. Tell the user its limits: the voices are the device's and are usually plainer than a speech server's, and a language the device has no voice for is not spoken there (Settings → Voice says which; on Android the voice is added in the system's text-to-speech settings, on the iPhone in Settings, Accessibility, Spoken Content, Voices). An app from before this has to be updated to speak. `aimeros voice test` does not test it: it asks the server.

Set a speed only when the user asks for one (say, English slower than Portuguese): `aimeros settings set --global voice.tts.speed.pt 1.5`.

```sh
pt_voice='replace-with-a-listed-pt-id' en_voice='replace-with-a-listed-en-id'
aimeros settings set --global voice.stt.url "$stt" voice.tts.url "$tts" \
  voice.tts.voices.pt "$pt_voice" voice.tts.voices.en "$en_voice" voice.tts.params.cfg_value 2 voice.tts.params.inference_timesteps 14
```

## 3. Verify from the user's space

```sh
aimeros voice status
aimeros voice test "olá, tudo bem?"
```

Use a short phrase in the selected voice's language. Require both `ok` values and compare `spoken` with `transcribed`, allowing punctuation and case. The CLI feeds generated audio straight into transcription. It does not play sound or exercise browser permissions.

If global probes pass but the space fails, inspect `aimeros space show --json` and [settings.md](settings.md) for stale overrides. If a probe fails, check the URL, port and service logs. If the text differs, check the voice ID and language, then repeat the test. Report any remaining failure specifically.

Once verified, tell the user what you found and configured, which voice you chose, and to refresh AimerOS. For dictation, use HTTPS or localhost and allow microphone access.
