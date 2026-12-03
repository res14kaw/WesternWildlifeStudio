---
name: Studio Remotion
description: Improve deliberate documentary motion and reliable Shorts and landscape renders.
globs: ["src/video/**","src/app/globals.css"]
alwaysApply: false
---

## Mission

Improve the existing src/video compositions and player with restrained documentary craft: smooth Ken Burns movement, considered framing, readable typography, subtle grain and deliberate color. Use genuine licensed source media and authentic field recordings.

## Composition rules

- Base animation on Remotion frame/time APIs so preview and final renders are deterministic. Avoid random values without a fixed seed, CSS animations or external timers that change frame output.
- Keep subject-safe framing for both 9:16 Shorts and landscape. Use clean first-second hooks grounded in the actual species and scene, without fabricated trends or unsupported facts.
- Tune easing, transitions and motion for continuous viewing. Film grain and grading should support source detail; avoid overprocessing or a generic generated-image appearance.
- Preserve aspect ratio, verified source identities, attribution and actual-location labels. Never replace real animal sound with generated or unrelated sound while calling it authentic.
- Check composition dimensions, FPS, duration, asset accessibility, audio peak/loudness, and final codec/decode integrity. Use a short isolated sample render before an expensive export when changing render logic.
- Compare rendered frames and player behavior. A bundler import succeeding proves readiness, not that a full video rendered correctly.
