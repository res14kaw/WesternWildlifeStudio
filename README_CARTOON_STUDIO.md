# Cartoon Studio

Cartoon Studio is available as a separate **Cartoon Studio** screen in the installed Western Wildlife Studio desktop app. It preserves the wildlife production paths and writes episode media under `%LOCALAPPDATA%\CartoonStudio\app-jobs`. Completed pilots and episodes play in the app. Interrupted renders can resume from the renderer's verified shot checkpoints.

The local animator uses articulated 2D or lit 3D character rigs, acting poses, camera moves, moving props and backgrounds, and Rhubarb mouth shapes timed to each spoken line. A separately configured local ComfyUI video graph can contribute generated motion.

The 20-second pilot runs locally. Full 25-minute episode planning uses the Gemini key already saved in Studio Settings and is enabled only when that project is marked free-tier. The app does not turn on billing. Full dialogue and lip sync require the separately provisioned local Kokoro/Rhubarb runtime.

## Run The Midnight Signal

From the repository root on this PC:

```powershell
& '.venv/Scripts/python.exe' -B -m cartoon_studio --pilot
```

The 20-second pilot has three shots and two speaking characters. Its default output is `%LOCALAPPDATA%\CartoonStudio\pilot`. Open the MP4 printed at completion. The directory also contains the screenplay, shot checkpoints, optional subtitles, technical receipt and the dialogue, foley and score stems. Long episodes use `%LOCALAPPDATA%\CartoonStudio\full-episode` by default. Use `--output` to choose a new episode folder and reuse that folder to resume.

```powershell
$pilot3d = Join-Path $env:LOCALAPPDATA 'CartoonStudio\pilot-3d'
& '.venv/Scripts/python.exe' -B -m cartoon_studio --pilot --style dimensional-3d --output $pilot3d
```

The local 3D renderer shades and depth-composites animated solid character geometry over the configured sets on the CPU.

For a fresh environment, install the isolated dependencies into a Python 3.12 virtual environment using `python -m pip install -r cartoon_studio/requirements.txt`. Install FFmpeg and FFprobe on your path or set `CARTOON_FFMPEG` and `CARTOON_FFPROBE` to absolute executable paths. On the configured PC, the command also finds the existing Studio media binaries.

The local voice pipeline uses the existing installed Kokoro and Rhubarb runtime at `%LOCALAPPDATA%\WesternWildlifeStudio\kids-runtime` as a read-only dependency. You can set `audio.runtime` in the cartoon config to an equivalent provisioned runtime directory. It must contain the pinned int8 Kokoro model, voice data, Python worker and Rhubarb binary. The underlying Studio includes the provisioning script at `scripts/Setup-KidsRuntime.ps1`.

## Launch Episode 1

Supply a vetted screenplay JSON with the same structure as the pilot screenplay or opt in to Gemini planning. The full planner validates three acts, 30–40 scenes, 180–250 shots, 3,500–4,000 spoken words and 25:00 exactly. Each shot declares its location and cast, camera, action, expressions, assigned dialogue, sound cues, score mood and duration in whole frames.

```powershell
& '.venv/Scripts/python.exe' -B -m cartoon_studio --full-episode --screenplay 'C:\Episodes\Episode1.json' --output 'C:\Episodes\Episode1'
```

For Gemini planning, make `CARTOON_GEMINI_API_KEY` available in your shell or process environment using a Google key from your own configured project. Keep the key out of the repo and the config. `--plan-only` saves the planned screenplay for review before recording or rendering.

```powershell
& '.venv/Scripts/python.exe' -B -m cartoon_studio --full-episode --llm --plan-only --output 'C:\Episodes\Episode1'
& '.venv/Scripts/python.exe' -B -m cartoon_studio --full-episode --output 'C:\Episodes\Episode1'
```

Use the same output folder and repeat the render command after an interruption. Cartoon Studio verifies each cached shot against its input fingerprint and file hash before reusing it. Changing a screenplay requires a new episode folder. Use `--memory` to share one continuity database between episodes saved under different parent directories. Planning records the episode summary and continuity notes, while the render receipt records completed media.

## Customize the cast, sets and voices

Copy `cartoon_studio/config.yaml` to an episode or series folder and pass it with `--config`. The sample uses JSON-compatible YAML. Set the character display name, `human` or `robot` rig, palette, personality and consistent voice ID. Keep the screenplay character IDs and voice IDs aligned with the config. Choose `painted-cel` for outlined rigs, `soft-dimensional` for softer 2D edge weights, or `dimensional-3d` for lit solid character geometry. The asset library records the visual identity hash, turnaround and expression sheets, and original location plates. Use a new bible or version when changing a recurring character's design.

Kokoro uses local voice IDs such as `af_heart` and `am_michael`. Optional ElevenLabs uses `audio.voice_provider: elevenlabs`, a mapping of `audio.elevenlabs_voice_ids`, the `ELEVENLABS_API_KEY` environment variable, and explicit `audio.allow_paid: true`. The pilot uses local Kokoro.

The score ducks under speech by up to 12 dB. The master targets −14 LUFS at 48 kHz stereo. Dialogue timing carries into the assembled film, and the screenplay can use short `prelap_ms` or `postlap_ms` controls for J-cuts and L-cuts. Use `--no-captions` to omit the selectable subtitle track.

## Optional local generated motion

With a running ComfyUI/Wan installation, set `motion.backend` to `comfyui` and supply an API-format workflow path; a loopback port; and the graph node IDs for `image_node`, `prompt_node`, `motion_node` and `output_node`. An optional `reference_nodes` map connects cast IDs to additional LoadImage reference inputs. The adapter sends the composed keyframe and any configured reference sheets with a stable shot seed. It validates output geometry, duration and visible frame changes. Silent shots can use the graph, and speaking shots use the local articulated rig with verified Rhubarb timelines. The provider protocol was tested on a mock loopback server. Generated Wan motion requires a running model installation. [ComfyUI server routes](https://docs.comfy.org/development/comfyui-server/comms_routes) · [WanImageToVideo](https://docs.comfy.org/built-in-nodes/WanImageToVideo)

## Check the wildlife boundary

```powershell
& '.venv/Scripts/python.exe' -B -m legacy_animal_module.verify
```

The wildlife app retains its original files, shared module layout, project library, and installed dependencies. Cartoon Studio writes to its own output folders. [Wildlife audit](legacy_animal_module/AUDIT.md)
