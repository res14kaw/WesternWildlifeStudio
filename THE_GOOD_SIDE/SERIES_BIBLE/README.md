# THE GOOD SIDE — Series Bible

One-command episode production:

```powershell
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>"
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>" --plan-only
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>" --approve-proposed
```

The same command works in the Studio Director input. It writes the screenplay,
validates continuity against the official 12-character ensemble, builds the
scene list/storyboard, loads reusable painted backgrounds, synthesizes distinct
Kokoro/SAPI/Edge voices, computes lip-sync cues, animates at 1920x1080, mixes
ducked music + stingers, runs QC (resolution, audio stream, zero black frames)
and exports the MP4 + 1280x720 thumbnail to `SEASON_01/EPISODE_<NN>/FINAL_EXPORT/`.

## Official 12-character ensemble

| Character | Cast ID | Canon status | Edge voice | Kokoro voice |
|---|---|---|---|---|
| Ames | AMES | PROPOSED / NOT CANON | en-US-AndrewNeural | am_puck |
| Caleb | CALEB | CANON | en-US-GuyNeural | am_michael |
| Duke | DUKE | CANON | en-GB-RyanNeural | am_fenrir |
| Gabriel | GABRIEL | CANON | en-GB-SoniaNeural | bf_emma |
| Grace | GRACE | CANON | en-US-AriaNeural | af_sarah |
| James | JAMES | PROPOSED / NOT CANON | en-AU-WilliamNeural | am_liam |
| Josh | JOSH | PROPOSED / NOT CANON | en-US-EricNeural | am_onyx |
| Karen | KAREN | PROPOSED / NOT CANON | en-US-AvaNeural | af_nicole |
| Kev | KEV | PROPOSED / NOT CANON | en-US-DavisNeural | am_echo |
| Miles | MILES | PROPOSED / NOT CANON | en-US-JasonNeural | am_santa |
| Noah | NOAH | CANON | en-US-ChristopherNeural | am_adam |
| Pastor Mike | PASTORMIKE | CANON | en-US-BrianNeural | am_eric |

Ames, James, Josh, Karen, Kev and Miles are **PROPOSED / NOT CANON** until
approved. Gabriel (left) and Duke (right) anchor only to Noah's shoulders.

## Asset pickup (drop files in, they are used automatically)

- Background plates (export from Krita at 1920x1080 PNG): `BACKGROUNDS/PAINTED_1920x1080/`
  (also scanned: `BACKGROUNDS/` recursively). Krita `.kra` sources belong in
  `BACKGROUNDS/KRITA_SOURCES/` — they are inventoried; export the plate to PNG.
- OpenToonz scenes: `BACKGROUNDS/OPENTOONZ/` · Blender scenes: `BACKGROUNDS/BLENDER/`
  (inventoried as reusable source projects).
- Character sprites (edge-keyed clean PNGs): `CHARACTER_REFERENCES/<CAST_ID>/`
  (+ optional `-talking-open` / `-talking-wide` mouth frames).
- Props: `PROPS/` · Music beds: `MUSIC/` · SFX/stingers: `SOUND_EFFECTS/` ·
  Voice references: `VOICE_LIBRARY/<CAST_ID>/`.
