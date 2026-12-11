// Clean sprite compositing: strip solid backdrops from uploaded character
// art so a sprite never lands on stage inside a white rectangle (or in front
// of a chroma-green screen).
//
// Pure pixel math over an RGBA buffer (Uint8ClampedArray, row-major) — no DOM,
// no Node APIs — so the Remotion composition (src/video/sitcom.jsx, which
// draws the sprite to a canvas at render time) and the node tests
// (tests/sprite-key.test.mjs) share exactly one implementation.
//
// How it decides: sample the four corners. A sprite that already has a
// transparent cut-out (transparent corners) or whose corners disagree
// (a photo/scene, not a solid backdrop) is left untouched. The corner
// colour must be a pure/near-white backdrop (#F5F5F5–#FFFFFF range) or a
// pure chroma-green screen — any other solid colour is never keyed. A
// tight border flood-fill then clears only pixels that (a) themselves
// classify as pure near-white or pure chroma green, (b) sit close to the
// sampled backdrop colour, and (c) connect to the image edge. Skin tones,
// blue hair/clothing, cast shadows and dark outlines fail (a)/(b), so the
// flood stops at the silhouette instead of eating patchy holes through
// the subject (the old wide 100px distance feather did exactly that).
// Interior pixels that merely share the backdrop colour (a white shirt
// inside a dark outline) also survive because the flood never reaches
// them. Remaining green-tinted fringe pixels next to cleared green
// screen are despilled so no green halo rides the silhouette.

// Chroma green screen: green strongly dominant and bright — #00FF00 and
// #00B140 style keys both qualify; muted green clothing does not (it needs
// a far bigger margin, and the keyer additionally requires closeness to
// the sampled screen colour, so green clothing never clears either).
export function isGreenScreenPixel(r, g, b) {
  return g >= 120 && g - r >= 45 && g - b >= 35 && g - Math.max(r, b) >= 45;
}

// Pure/near-white backdrop only: the brightest channel sits in the
// #F5F5F5–#FFFFFF band (245–255) and the pixel is near-neutral
// (channel spread ≤ 28). Skin tones (246,199,155), pale-blue hair/shadow
// (180,200,230) and studio greys below #F5 all fail — either the peak is
// darker than #F5 or the saturation spread is far wider than 28.
export function isNearWhitePixel(r, g, b) {
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  return hi >= 245 && hi - lo <= 28;
}

function cornerAverages(data, width, height) {
  const span = Math.max(1, Math.min(16, Math.round(Math.min(width, height) * 0.05)));
  const corners = [];
  const origins = [[0, 0], [width - span, 0], [0, height - span], [width - span, height - span]];
  for (const [x0, y0] of origins) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + span); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + span); x++) {
        const i = (y * width + x) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; n++;
      }
    }
    corners.push(n ? [r / n, g / n, b / n, a / n] : [255, 255, 255, 255]);
  }
  return corners;
}

/**
 * Key a solid backdrop out of an RGBA buffer in place.
 * Returns {keyed, cleared, reason, background:{r,g,b,green,white}} where
 * `cleared` counts pixels taken fully transparent. Buffers that are already
 * cut out, non-uniform, or too small are returned untouched.
 */
export function keySpritePixels(data, width, height, {maxDistance = 42, featherFrom = 20} = {}) {
  const w = Math.round(Number(width) || 0);
  const h = Math.round(Number(height) || 0);
  if (!data || w < 4 || h < 4 || data.length < w * h * 4) {
    return {keyed: false, cleared: 0, reason: 'invalid', background: null};
  }
  const corners = cornerAverages(data, w, h);
  const transparentCorners = corners.filter((c) => c[3] < 200).length;
  if (transparentCorners >= 3) {
    return {keyed: false, cleared: 0, reason: 'already-transparent', background: null};
  }
  const opaque = corners.filter((c) => c[3] >= 200);
  // Solid-backdrop check: all opaque corner averages must roughly agree.
  let maxCornerDistance = 0;
  for (let i = 1; i < opaque.length; i++) {
    maxCornerDistance = Math.max(maxCornerDistance, Math.hypot(
      opaque[i][0] - opaque[0][0], opaque[i][1] - opaque[0][1], opaque[i][2] - opaque[0][2],
    ));
  }
  if (maxCornerDistance > 110) {
    return {keyed: false, cleared: 0, reason: 'non-uniform', background: null};
  }
  const bg = [0, 1, 2].map((c) => opaque.reduce((sum, corner) => sum + corner[c], 0) / opaque.length);
  const greenBg = isGreenScreenPixel(bg[0], bg[1], bg[2]);
  const whiteBg = isNearWhitePixel(bg[0], bg[1], bg[2]);
  const background = {r: Math.round(bg[0]), g: Math.round(bg[1]), b: Math.round(bg[2]), green: greenBg, white: whiteBg};
  // Safety gate: ONLY pure near-white (#F5F5F5–#FFFFFF) or pure
  // chroma-green backdrops are ever keyed. Any other solid studio colour
  // (pale blue, grey, cream…) leaves the sprite untouched rather than
  // risking the subject — blue hair on a blue-ish backdrop must survive.
  if (!greenBg && !whiteBg) {
    return {keyed: false, cleared: 0, reason: 'unsupported-background', background};
  }

  // Tight tolerance caps: callers may narrow the feather, never widen it
  // past the pure-backdrop band (the old defaults of 42/100 feathered
  // straight through skin, pale-blue hair and shadow pixels that merely
  // happened to sit within 100 units of the backdrop colour).
  const effMaxDistance = Number.isFinite(Number(maxDistance)) ? Math.min(42, Math.max(8, Number(maxDistance))) : 42;
  const effFeatherFrom = Number.isFinite(Number(featherFrom))
    ? Math.min(Math.max(0, Number(featherFrom)), Math.max(0, effMaxDistance - 1))
    : 20;

  // How backdrop-like is one pixel, 0 (keep) .. 1 (fully key out)? A pixel
  // must BOTH classify as the backdrop family (pure near-white on a white
  // key, pure chroma green on a green key) AND sit close to the sampled
  // backdrop colour. Subject pixels — skin, blue hair, shadows, dark
  // outlines — fail the classification and score a hard 0, so the flood
  // can neither fade nor traverse them.
  const strengthAt = (i) => {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const classified = greenBg ? isGreenScreenPixel(r, g, b) : isNearWhitePixel(r, g, b);
    if (!classified) return 0;
    const dist = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
    if (dist <= effFeatherFrom) return 1;
    if (dist >= effMaxDistance) return 0;
    return 1 - (dist - effFeatherFrom) / (effMaxDistance - effFeatherFrom);
  };

  // Border flood-fill: only backdrop-connected pixels are ever touched, so
  // same-coloured clothing/highlights inside the silhouette survive.
  const total = w * h;
  const visited = new Uint8Array(total);
  const clearedMask = new Uint8Array(total);
  const stack = [];
  const seed = (p) => { if (!visited[p]) { visited[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  let cleared = 0;
  while (stack.length) {
    const p = stack.pop();
    const i = p * 4;
    const alpha = data[i + 3];
    // Already-transparent pixels carry the flood across gaps in the backdrop.
    const strength = alpha < 10 ? 1 : strengthAt(i);
    if (strength <= 0) continue;
    if (alpha >= 10) {
      const next = Math.round(alpha * (1 - strength));
      data[i + 3] = next;
      if (next === 0) { clearedMask[p] = 1; cleared++; }
    }
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0 && !visited[p - 1]) { visited[p - 1] = 1; stack.push(p - 1); }
    if (x < w - 1 && !visited[p + 1]) { visited[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && !visited[p - w]) { visited[p - w] = 1; stack.push(p - w); }
    if (y < h - 1 && !visited[p + w]) { visited[p + w] = 1; stack.push(p + w); }
  }

  // Despill: green fringe pixels hugging cleared chroma key lose most of
  // their green cast (they are backdrop colour bleeding into the edge).
  if (greenBg && cleared > 0) {
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      if (data[i + 3] === 0 || clearedMask[p]) continue;
      const x = p % w;
      const touchesCleared = (x > 0 && clearedMask[p - 1]) || (x < w - 1 && clearedMask[p + 1])
        || (p >= w && clearedMask[p - w]) || (p < total - w && clearedMask[p + w]);
      if (!touchesCleared) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const hi = Math.max(r, b);
      if (g > hi + 14) data[i + 1] = Math.round(hi + (g - hi) * 0.22);
    }
  }

  return {keyed: cleared > 0, cleared, reason: cleared > 0 ? 'keyed' : 'no-backdrop-match', background};
}
