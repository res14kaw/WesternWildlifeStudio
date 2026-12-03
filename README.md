# Western Wildlife Studio

Open **Western Wildlife Studio** from the Desktop. It opens the app in Chrome at http://localhost:3456. Use the project folder in VS Code for editing and the **Wildlife Studio** tasks for building, previewing and running the Ohio verification.

1. Enter a brief such as **make a humming bird video short based in ohio** or **15 min relaxing grizzly bear sounds in montana**.
2. Select **Prepare**. Review the selected species, habitat focus, actual recording location and picture sources. Use the waveform to seek. Swap the first photograph when an alternate is available.
3. Select **Render & Open Output Folder**. The Desktop’s **Western Wildlife Exports** folder gets a new package with a verified H.264 MP4, PNG thumbnail, title, description, tags and a render receipt. The receipt includes the exact SHA-256, Remotion composition ID, source locations and technical checks.

The keyless production path uses the local intent parser, public taxonomy and media sources, real field recordings and original Remotion compositions. Source coverage and licenses vary by species. An Ohio habitat focus can use separately credited licensed media from another location. The export labels the actual locations. Listen to the exact final file before publication.

Shorts support 30–58 seconds. Landscape sessions support 10–20 minutes using the 90-second Remotion visual master and continuous mixed audio. The app uses hardware encoding when supported by Remotion and the installed runtime. It targets −14 LUFS and measures the final AAC track after rendering.

## Sources and optional services

- Wikimedia Commons, iNaturalist, Internet Archive, GBIF and verified NPS sources are queried without keys when public access allows.
- Xeno-canto current recording searches use v3 and an optional key. Grade A and compatible licenses are required for selected Xeno-canto assets.
- Pexels, Pixabay and Freesound accept optional keys under their provider terms. Freesound API use needs appropriate permission for commercial work.
- **Refine brief** uses the local parser when a supported optional provider does not return a usable result. Optional keys support Groq GPT-OSS 20B, Gemini 3.5 Flash-Lite and OpenRouter’s Free Models Router. Use a free-tier project for Groq and Gemini. Pollinations requires a secret key and the app only attempts it if the model catalog advertises a zero-priced text model. Optional OpenAI API refinement is selected separately. **Open Free ChatGPT** opens a user-editable web prompt.
- The Trends panel refreshes every eight hours while the app runs. Public YouTube feeds work without a key. The optional official Data API key expands the sample to recent search and video metadata. Private click-through rate, retention and edit timelines are unavailable from these sources.

## Developer commands

From this workspace use `scripts/Workspace.ps1 Start` for a production build and server on port 3456. `scripts/Workspace.ps1 Preview` runs Remotion Studio on port 3457. With the production server running, `scripts/Workspace.ps1 Verify` runs the Ohio hummingbird workflow through final decode and Desktop output validation. The same commands are available as VS Code tasks.
