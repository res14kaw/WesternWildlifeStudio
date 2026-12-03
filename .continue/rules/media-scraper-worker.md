---
name: Studio Media
description: Maintain dynamic public media providers and verified real wildlife recordings.
globs: ["src/lib/**","src/app/api/**"]
alwaysApply: false
---

## Mission

Maintain provider adapters for Xeno-canto, iNaturalist, Wikimedia Commons, Internet Archive, Openverse, Pexels and Pixabay where their current official APIs and terms allow. Use API clients rather than scraping authenticated or restricted pages.

## Retrieval and evidence

- Resolve the animal and geography from the prompt. Search dynamic taxonomy and provider metadata; do not route only a fixed list of animals.
- Public access and free licensing are separate checks. Pexels/Pixabay and current Xeno-canto API access can require keys. Mark unavailable credentials and quota failures accurately; never invent a key or substitute an unrelated species.
- Verify identity, download type, duration and decodeability. For every selected item preserve source URL, creator, license, license URL and actual recording or photography location when known.
- Require rights compatible with the intended commercial export. Reject unclear, noncommercial or non-derivative licenses where the planned use is incompatible. Carry attribution into the export receipt.
- Keep source geography distinct from requested habitat focus. Do not label an out-of-state recording as locally recorded.
- Use timeouts, bounded retries, backoff, cache boundaries and descriptive provider errors. Do not download arbitrary private addresses or execute downloaded files.
- Test adapter response parsing, bad metadata, denied access, timeouts, mismatched species and missing licenses using fixtures. A real provider probe is separate from a deterministic unit test.
