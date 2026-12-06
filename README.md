# Western Wildlife Studio

Open **Western Wildlife Studio** from the Desktop. The app runs on this computer at http://localhost:3456.

1. Describe a subject, setting, mood and format. Try **make a humming bird video short based in ohio**, **bioluminescent deep sea creatures ambient short**, or **thunderstorm over desert canyon 10 mins**.
2. Choose **Create video** to search, assemble and export in one job, or **Prepare preview** to review the selected media first. The plan shows search queries and actual source locations.
3. The Desktop’s **Western Wildlife Exports** folder gets an H.264 MP4, PNG thumbnail, YouTube title, description and tags. The receipt records the exact SHA-256, Remotion composition ID, sources and technical checks.

Shorts run 30–58 seconds. Landscape sessions run 10–20 minutes and use a 90-second Remotion visual master over a continuous mastered soundtrack. Final exports are decoded and checked against the −14 LUFS target. The renderer uses detected hardware where supported.

The studio verifies commercial reuse terms, actual media and source credits before using assets. Exact species still go through the verified wildlife path. General prompts use a separate visual and sound search. When an isolated recording is missing, a labeled environmental soundtrack can carry the scene. The app pauses when it cannot verify a relevant licensed asset. Illustrative imagery is labeled. Review the actual final picture and sound before release.

## Free API & Keys Vault

**Settings → Auto-locate & test keys** checks supported Windows environment variable names and the single .env in this project. The vault records provider health without showing secrets. Keys pasted into Settings are stored in the local ignored data folder. Existing environment values are used in place.

- Wikimedia Commons, iNaturalist, Internet Archive, Openverse, NASA, GBIF, verified NPS sources and YouTube public feeds work without API keys when reachable. Wikipedia is a reference source.
- Xeno-canto recording search uses version 3 and an optional key. Optional Pexels, Pixabay, Freesound and Jamendo support licensed asset discovery. Enable commercial-use permission for Freesound or Jamendo only when your API agreement grants it.
- Optional AI keys support Groq GPT-OSS 20B, Gemini 3.5 Flash-Lite and the OpenRouter Free Models Router. The local engine handles unsupported responses and rate limits. Pollinations requires a secret key for generation. The studio queries its public model catalog and attempts text generation only when a model advertises zero pricing. The ChatGPT button copies an editable brief for a manual browser handoff.
- The Trends panel refreshes public feeds while the app runs. An optional official YouTube Data API key expands public research. Click-through rate and retention remain Studio metrics.

## Connect and upload to Quiet Interval

1. In **Settings → Quiet Interval YouTube**, open Google Cloud, select your project, enable **YouTube Data API v3**, and create or download a **Desktop app** OAuth client JSON.
2. Choose the downloaded JSON in the studio, or start the **Watch Downloads for OAuth export** option before downloading. The watcher has a 15-minute window and reads only newly saved matching Desktop OAuth files. It leaves the original download in place.
3. Complete the browser sign-in and explicitly allow access to the account that controls Quiet Interval. The studio verifies channel ID **UC0ylLr49b5EY8PB3Zy5uybg**. Windows DPAPI protects the local OAuth client and refresh token. Google controls expiry and revocation.
4. On a finished export, select the audience and disclosure and **Upload privately to YouTube**. The studio records the ID, checks processing and confirms the saved thumbnail. Review the exact video and audio, rights and copyright status in YouTube Studio before selecting Public, Unlisted, or Scheduled. The connector reuses the staged video ID and checks the saved visibility and time.

## Verify

Use the **Wildlife Studio** tasks in VS Code or run `scripts/Workspace.ps1 Start` for the production server, then `npm.cmd run verify:open` to render and verify both local example prompts. Run `npm.cmd test` for parser, waveform and simulated YouTube protocol checks.

With Western Wildlife Studio running, generate and verify a universal MP4 locally:

```powershell
Set-Location -LiteralPath "$env:USERPROFILE\WesternWildlifeStudio"
npm.cmd run generate:universal -- "Make a 30-second short explaining how a paper airplane glides" --publish --dry-run
```

The command prints the MP4 and PNG thumbnail paths, the Remotion composition, resolution, 60 fps, duration, and SHA-256. Use `--illustrated` when you want original graphics throughout. Run `npm.cmd run check:setup` to verify Chrome, FFmpeg, FFprobe and Python. Install the pinned Edge narration tools with `python -m pip install -r requirements.txt` in the Studio virtual environment. The optional `local-neural-voice` and `alignment` dependency groups in `pyproject.toml` add Kokoro and faster-whisper. Kokoro uses its cached model and `WWS_WHISPER_MODEL` points at a local faster-whisper model directory. Set `WWS_OFFLINE_TTS=1` before starting Studio to require local speech.

The example uses `--publish --dry-run` to exercise private upload offline. For a real Private upload, use `--publish` with your audience and realistic synthetic media choices. For example, a general-audience illustrated explainer may use `--not-made-for-kids --no-synthetic`. In Studio, select **Universal Studio** and **Upload privately after media QA**. Open the resulting Private video in Review for any later release decision.

The learner keeps recent generation and QA records in the local `data/studio-memory.json`. It uses verified search matches and passing voice and pacing records from similar projects. The media audit checks the Remotion receipt and MP4 hash before a real or simulated transfer.

On the configured Windows PC, the **Western Wildlife Studio GitHub Backup** task starts the Studio auditor at sign-in. After 20 seconds without source edits, the auditor runs local checks, commits the verified snapshot on `main`, and confirms the matching commit on the existing private GitHub repository. View the last result in `.vscode/audit-report.md`. Credentials, caches, and exported media stay local.

If GitHub is temporarily unreachable, the auditor keeps the verified commit locally and retries the push every minute while the task is running.
