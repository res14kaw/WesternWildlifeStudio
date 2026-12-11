# Western Wildlife Studio

## Use Studio from your iPhone

The Windows app can run a private phone companion through Tailscale Serve. The companion uses the same project queue on this PC. In **Studio settings → Phone access**, choose **Enable phone access**. Studio verifies your connected Tailscale account and uses a separate HTTPS service on port 8443. The local listener is available while the Windows app is open and the PC is awake.

Connect Tailscale on the iPhone using the same account. Open the private link shown in Studio in Safari. Use **Share → Add to Home Screen → Open as Web App**, then open the new icon. Choose **Pair a phone** in Windows Studio and enter the one-time code on the iPhone.

From the phone you can submit a prompt, follow the render queue, and play or download the exact completed MP4. Use **Revoke phone access** in Windows Studio to end a phone session or **Turn off** to disable the private service.

Install **Western Wildlife Studio** with its Windows MSI and open it from Start. On a PC upgraded from the browser version, point any existing desktop shortcut to the installed executable under `%LOCALAPPDATA%\Programs\western-wildlife-studio`. The installed app loads its interface locally and uses a desktop worker. It does not need a permanent localhost server, Node.js, Chrome, or Python installed separately.

If this Windows profile already has a Studio library under `%USERPROFILE%\WesternWildlifeStudio`, the desktop app opens it in place. Fresh installations use `%LOCALAPPDATA%\WesternWildlifeStudio\library`. Saved exports keep their existing paths. The YouTube connection uses the same Windows-protected store. Close the old browser-based Studio server before opening its library in the desktop app.

1. Describe a subject, setting, mood and format. Try **make a humming bird video short based in ohio**, **bioluminescent deep sea creatures ambient short**, or **thunderstorm over desert canyon 10 mins**.
2. Choose **Create video** to search, assemble and export in one job, or **Build preview** to review the selected media first. The plan shows search queries and actual source locations. From the preview, select **Render final MP4** to export.
3. Universal Studio saves each H.264 MP4, PNG thumbnail, and YouTube metadata and credits in a timestamped folder under **exports** in the library. The receipt records the MP4 SHA-256, Remotion composition, and source used in each cut. Wildlife sessions save to **Western Wildlife Exports** on the Desktop.

Choose **Use offline illustrations and on-device narration** in Creation options. Studio prefers the installed Kokoro neural voice and shows the selected engine and any fallback in Review. To reuse previously verified photos, clips, and audio offline, render an already prepared project with its cached files present. Online media searches and YouTube transfers require internet. Remotion uses a temporary local media listener during rendering. Google sign-in uses a separate temporary loopback callback.

## Kids Story

In Create, choose **Kids Story** and describe an episode with Pip and Luma. Try **Pip and Luma help a thirsty seed grow in the woodland garden** or **Pip and Luma count three lanterns**. The initial cast and sets support counting from one to five with lanterns, stones, stars, or berries, plus stories about growing a seed, sharing berries, and putting away blocks.

The mode builds a widescreen animated story with an original score. Kokoro makes dialogue and Rhubarb times the characters’ mouths on the PC. If a local Ollama model is available, it can polish a closing line. The story can run with the supported on-device scripts and timing even when that model is unavailable. Preview and listen before using **Render final MP4**. The export includes a media verification receipt and stays local.

On the configured PC, the voice and lip-sync runtime lives in `%LOCALAPPDATA%\WesternWildlifeStudio\kids-runtime`. Set `WWS_KIDS_RUNTIME` to use a provisioned runtime in another folder. On a new Windows computer, the installed app includes `resources\app\scripts\Setup-KidsRuntime.ps1`. Run it once with Python 3.12 and pip available for the initial download and verification. Kids Story reports a missing setup before creating a project.

Universal Studio defaults to a two-minute landscape export at 1080p30 when you omit the duration. Use “short,” “Reels,” or “TikTok” for portrait, or request “1080p60” for 60 fps landscape. It renders longer programs in chapters and joins them into one MP4. Wildlife Shorts and long listening sessions retain their channel-specific formats and soundtrack workflow.

The studio verifies commercial reuse terms, media and source credits before using assets. In Auto, prompts such as **Create a 42-second Coyote Short in California** use the wildlife pipeline. A named wildlife Short or a brief asking for recorded animal calls requires a matching recording. The app pauses if it cannot verify one. Wildlife videos may pair visuals with a separately sourced recording. General prompts use a separate visual and sound search. Illustrative imagery is labeled. Review the final picture and sound before release.

## THE GOOD SIDE — one-command CREATE EPISODE

Type `CREATE EPISODE: The Good Side — Episode <N> — <Premise>` in the Studio Director input, or run it headless:

```powershell
npm.cmd run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat"
npm.cmd run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>" --plan-only
npm.cmd run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — Miles joins the youth group" --approve-proposed
```

The 9-step pipeline writes the multi-scene screenplay, validates continuity against the official 12-character ensemble (Ames, Caleb, Duke, Gabriel, Grace, James, Josh, Karen, Kev, Miles, Noah, Pastor Mike — with Ames/James/Josh/Karen/Kev/Miles flagged **PROPOSED / NOT CANON** until approved), builds the scene list/storyboard, loads reusable Krita/painted 1920x1080 backgrounds from `THE_GOOD_SIDE/BACKGROUNDS/`, synthesizes distinct Kokoro/SAPI/Edge voices, computes lip-sync cues, renders the 1920x1080 widescreen episode with ducked music/stingers, runs QC (resolution, audio stream, zero black frames), and exports the MP4 + 1280x720 thumbnail to `THE_GOOD_SIDE/SEASON_01/EPISODE_<NN>/FINAL_EXPORT/`. The master folder tree (`SERIES_BIBLE`, `CHARACTER_DATABASE`, `CHARACTER_REFERENCES/<ID>/`, `VOICE_LIBRARY/<ID>/`, `BACKGROUNDS/`, `PROPS`, `MUSIC`, `SOUND_EFFECTS`, `SEASON_01/EPISODE_01..12`) is scaffolded automatically (`--scaffold-only`); drop painted plates, edge-keyed sprites, or OpenToonz/Blender sources in and they are picked up on the next run.

## Review and plan releases

**Build preview** opens the cached photos or footage, audio, source credits and license before rendering. Open the scene or source selector to check the match. A prepared project can replace one visual when it has another verified match. Older projects may show saved references for only part of the video. Their exact MP4 remains the reference for what appeared on screen.

After rendering, **Review** plays the exact MP4 next to its thumbnail and contains a phone preview and playback markers. Technical checks and the named listening, visual, transition and rights review are recorded separately. Review completion is tied to the file hash. Releases require a saved current review and the separate YouTube Studio copyright check.

The seven-day **Posting calendar** in Publishing lets you plan two Shorts and one full video per day in your chosen time zone. Planning stays local. Only a confirmed YouTube receipt fills a scheduled release slot. Open a planned project to review it or choose its release options.

If a long Universal render stops after completing a chapter, reopen the project and select **Resume render**. For chaptered renders over three minutes, the app matches the render inputs and settings, validates the saved chapter files, and re-encodes any missing or changed parts.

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

## Build the installer

From a developer checkout on Windows:

```powershell
npm.cmd ci
npm.cmd run desktop:make
```

The build writes the per-user MSI to `dist-installer/windows-release/`. Project files, caches, exports, and OAuth credentials stay outside the installer. The local build is unsigned. A PC that enforces enterprise code signing requires an approved installer and application binary.

## Developer verification

The older Next.js interface remains available for development. Use the **Wildlife Studio** tasks in VS Code or run `scripts/Workspace.ps1 Start` to start that test server explicitly, then `npm.cmd run verify:open` to render both local example prompts. Run `npm.cmd test` for renderer, media, and simulated YouTube protocol checks.

The developer CLI can generate and verify a universal MP4 locally:

```powershell
Set-Location -LiteralPath "$env:USERPROFILE\WesternWildlifeStudio"
npm.cmd run generate:universal -- "How deep-sea jellyfish hunt in the midnight zone for 45 seconds"
```

The command starts the local server when needed and prints the export paths, dimensions, frame rate, duration, and SHA-256. It saves locally by default. Use `--illustrated` for original local graphics. An explicit `--publish` with the audience and disclosure choices stages the export privately. Add `--dry-run` to verify the upload protocol offline.

Run `npm.cmd run check:setup` to verify Chrome, FFmpeg, FFprobe, and Python. Install the pinned Edge narration tools with `python -m pip install -r requirements.txt` in the Studio virtual environment. The optional `local-neural-voice` and `alignment` groups add Kokoro and faster-whisper. Set `WWS_WHISPER_MODEL` to a local model directory for word alignment or `WWS_OFFLINE_TTS=1` before starting Studio for offline speech.

Local illustrations work without a provider. To use an existing ComfyUI installation for illustrated scenes, start it on `127.0.0.1:8188`, set `WWS_COMFYUI_WORKFLOW` to an API-format local workflow JSON, and set `WWS_COMFYUI_CLIP_NODE` to the positive prompt node ID. Use local model and output nodes. Studio checks the returned image and uses its own illustration if generation fails. Factual diagrams use the local illustration renderer.

Optional OpenRouter prompts use zero-priced routes. Enable automatic Groq or Gemini storyboard requests only for confirmed free projects using `WWS_GROQ_FREE_TIER=1` or `WWS_GEMINI_FREE_TIER=1` and your locally configured key.

The example uses `--publish --dry-run` to exercise private upload offline. For a real Private upload, use `--publish` with your audience and realistic synthetic media choices. For example, a general-audience illustrated explainer may use `--not-made-for-kids --no-synthetic`. In Studio, select **Universal Studio** and **Upload privately after media QA**. Open the resulting Private video in Review for any later release decision.

The learner saves recent generation and QA records under `data/studio-memory.json`. It uses verified search, style, and voice results from similar projects. For new Universal exports, the audit checks visual cuts, encoded speech, black frames, and the Remotion receipt and MP4 hash before transfer.

On the configured Windows PC, the **Western Wildlife Studio GitHub Backup** task starts the Studio auditor at sign-in. After 20 seconds without source edits, the auditor runs local checks, commits the verified snapshot on `main`, and confirms the matching commit on the existing private GitHub repository. View the last result in `.vscode/audit-report.md`. Credentials, caches, and exported media stay local.

If GitHub is temporarily unreachable, the auditor keeps the verified commit locally and retries the push every minute while the task is running.
