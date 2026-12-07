# Protected wildlife pipeline

The original source remains at its installed paths. Electron, the browser and rendering share several modules, so the protection boundary tracks the original Git tree in place. Cartoon Studio has its own package, launch command, asset library, output and checkpoint databases. It does not import the wildlife code or write to its projects, caches, exports or dependencies.

| Ownership | Existing paths |
| --- | --- |
| Desktop and project routing | `desktop/main.mjs`, `desktop/worker.mjs`, `src/lib/studio-requests.mjs`, `src/lib/studio.mjs`, `src/lib/production-mode.mjs`, `src/lib/universal-intent.mjs` |
| Species identification and licensing | `src/lib/wildlife.mjs`, `src/lib/taxon.mjs`, `src/lib/geography.mjs`, `src/lib/asset-engine.mjs`, `src/lib/cache-media.mjs` |
| Wildlife audio and source timing | `src/lib/media.mjs`, `src/lib/field-short.mjs`, `src/lib/synchronized-field.mjs` |
| Remotion composition and export | `src/video/compositions.jsx`, `src/lib/renderer.mjs`, `src/lib/render-checkpoints.mjs`, existing Python media audit and uploader |
| Existing data | Ignored `data/`, `public/cache/`, `exports/`, Desktop wildlife exports, credential stores and installed Studio libraries |

`python -m legacy_animal_module.verify` compares the checkout with the pre-cartoon commit. It reports changes outside the two new packages and the cartoon guide. It makes no file changes. The pilot can read existing FFmpeg and the installed local voice runtime as external tools.
