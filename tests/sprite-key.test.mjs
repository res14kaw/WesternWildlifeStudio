import assert from 'node:assert/strict';
import test from 'node:test';
import {isGreenScreenPixel, isNearWhitePixel, keySpritePixels} from '../src/lib/sprite-key.mjs';
import {visemeForLip} from '../src/lib/lip-envelope.mjs';

function makeImage(width, height, pixelAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelAt(x, y);
      const i = (y * width + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  return data;
}
const px = (data, w, x, y) => data[(y * w + x) * 4 + 3];

test('pixel classifiers recognize white, near-white and chroma green only', () => {
  assert.equal(isNearWhitePixel(255, 255, 255), true);
  assert.equal(isNearWhitePixel(250, 246, 238), true);
  assert.equal(isNearWhitePixel(200, 200, 200), false);
  assert.equal(isNearWhitePixel(255, 120, 120), false);
  assert.equal(isGreenScreenPixel(0, 255, 0), true);
  assert.equal(isGreenScreenPixel(0, 177, 64), true);
  assert.equal(isGreenScreenPixel(40, 180, 60), true);
  assert.equal(isGreenScreenPixel(100, 130, 95), false); // weakly green clothing stays
  assert.equal(isGreenScreenPixel(255, 255, 255), false);
});

test('solid white backdrop keys out but the white shirt inside the outline survives', () => {
  const w = 40, h = 40;
  // White studio backdrop; centered figure: red torso, white shirt inside it.
  const data = makeImage(w, h, (x, y) => {
    const inFigure = x >= 14 && x < 26 && y >= 10 && y < 32;
    const inShirt = x >= 17 && x < 23 && y >= 16 && y < 26;
    if (inShirt) return [250, 250, 250, 255];
    if (inFigure) return [200, 40, 40, 255];
    return [255, 255, 255, 255];
  });
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, true);
  assert.equal(result.background.white, true);
  assert.equal(px(data, w, 0, 0), 0, 'corner backdrop cleared');
  assert.equal(px(data, w, 39, 39), 0, 'corner backdrop cleared');
  assert.equal(px(data, w, 19, 20), 255, 'interior white shirt survives (not border-connected)');
  assert.equal(px(data, w, 15, 12), 255, 'figure body survives');
});

test('near-white / off-white studio backdrop keys out', () => {
  const w = 32, h = 32;
  const data = makeImage(w, h, (x, y) => (
    x >= 12 && x < 20 && y >= 8 && y < 26 ? [30, 60, 160, 255] : [248, 244, 232, 255]
  ));
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, true);
  assert.equal(px(data, w, 2, 2), 0);
  assert.equal(px(data, w, 16, 14), 255);
});

test('chroma-green backdrop keys out and green fringe next to the cut is despilled', () => {
  const w = 40, h = 40;
  // Green screen; figure edge pixel row is green-contaminated (mixed edge).
  const data = makeImage(w, h, (x, y) => {
    if (x >= 14 && x < 26 && y >= 10 && y < 32) {
      if (x === 14) return [120, 175, 90, 255]; // fringe pixel touching the key
      return [180, 90, 40, 255];
    }
    return [0, 255, 0, 255];
  });
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, true);
  assert.equal(result.background.green, true);
  assert.equal(px(data, w, 0, 0), 0, 'green screen cleared');
  const fringe = (20 * w + 14) * 4; // x=14,y=20
  assert.ok(data[fringe + 3] > 0, 'fringe pixel itself survives the key');
  assert.ok(data[fringe + 1] < 175, `fringe green despilled, got ${data[fringe + 1]}`);
  assert.equal(px(data, w, 20, 20), 255, 'figure interior untouched');
});

test('already-transparent cut-outs are left completely alone', () => {
  const w = 24, h = 24;
  const data = makeImage(w, h, (x, y) => (
    x >= 8 && x < 16 && y >= 6 && y < 20 ? [255, 255, 255, 255] : [0, 0, 0, 0]
  ));
  const before = [...data];
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, false);
  assert.equal(result.reason, 'already-transparent');
  assert.deepEqual([...data], before, 'even the white figure is not touched');
});

test('non-uniform corners (a photo, not a backdrop) are never keyed', () => {
  const w = 32, h = 32;
  const data = makeImage(w, h, (x, y) => {
    if (y < h / 2) return x < w / 2 ? [240, 240, 240, 255] : [20, 20, 120, 255];
    return x < w / 2 ? [120, 60, 20, 255] : [40, 140, 60, 255];
  });
  const before = [...data];
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, false);
  assert.equal(result.reason, 'non-uniform');
  assert.deepEqual([...data], before);
});

test('invalid buffers are rejected without throwing', () => {
  assert.equal(keySpritePixels(null, 10, 10).keyed, false);
  assert.equal(keySpritePixels(new Uint8ClampedArray(8), 10, 10).keyed, false);
  assert.equal(keySpritePixels(new Uint8ClampedArray(4), 1, 1).keyed, false);
});

test('classifiers reject skin, blue hair, shadows and sub-#F5 greys', () => {
  assert.equal(isNearWhitePixel(245, 245, 245), true); // #F5F5F5 lower bound
  assert.equal(isNearWhitePixel(255, 255, 255), true);
  assert.equal(isNearWhitePixel(240, 240, 240), false); // below #F5
  assert.equal(isNearWhitePixel(246, 199, 155), false); // skin tone
  assert.equal(isNearWhitePixel(37, 99, 235), false); // blue hair / jacket
  assert.equal(isNearWhitePixel(190, 195, 200), false); // cast shadow grey
  assert.equal(isNearWhitePixel(35, 32, 43), false); // dark outline
  assert.equal(isGreenScreenPixel(246, 199, 155), false);
  assert.equal(isGreenScreenPixel(37, 99, 235), false);
});

test('white key never eats skin/blue-hair/shadow/outline pixels touching the backdrop', () => {
  const w = 40, h = 40;
  const edgeColumns = [
    [246, 199, 155, 255], // skin at the silhouette edge
    [37, 99, 235, 255], // blue hair
    [170, 175, 185, 255], // shadowed cloth
    [35, 32, 43, 255], // dark outline
    [200, 40, 40, 255], // torso interior
  ];
  const data = makeImage(w, h, (x, y) => {
    if (x >= 14 && x < 19 && y >= 10 && y < 32) return edgeColumns[x - 14];
    if (x >= 19 && x < 26 && y >= 10 && y < 32) return [200, 40, 40, 255];
    return [255, 255, 255, 255];
  });
  const result = keySpritePixels(data, w, h);
  assert.equal(result.keyed, true);
  assert.equal(px(data, w, 0, 0), 0, 'white backdrop cleared');
  for (let i = 0; i < edgeColumns.length; i++) {
    assert.equal(px(data, w, 14 + i, 20), 255, `edge column ${i} fully survives`);
  }
});

test('non-pure backdrops (pale blue, sub-#F5 grey) are never keyed at all', () => {
  for (const backdrop of [[200, 220, 245, 255], [232, 232, 232, 255]]) {
    const w = 32, h = 32;
    const data = makeImage(w, h, (x, y) => (
      x >= 12 && x < 20 && y >= 8 && y < 26 ? [37, 99, 235, 255] : backdrop
    ));
    const before = [...data];
    const result = keySpritePixels(data, w, h);
    assert.equal(result.keyed, false);
    assert.equal(result.reason, 'unsupported-background');
    assert.deepEqual([...data], before, 'blue hair and backdrop untouched');
  }
});

test('visemeForLip picks distinct mouth shapes across the amplitude range', () => {
  assert.equal(visemeForLip(0, 10, 0), 'closed');
  assert.equal(visemeForLip(0.05, 10, 0), 'closed');
  assert.equal(visemeForLip(0.15, 10, 0), 'small');
  assert.equal(visemeForLip(0.95, 10, 0), 'wideOpen');
  assert.equal(visemeForLip(-1, 10, 0), 'closed');
  assert.equal(visemeForLip(2, 10, 0), 'wideOpen');
  // Mid-amplitude syllables cycle through multiple shapes, deterministically.
  const shapes = new Set(Array.from({length: 120}, (_, f) => visemeForLip(0.5, f, 1.3)));
  assert.ok(shapes.size >= 3, `expected shape cycling, got ${[...shapes].join(',')}`);
  assert.ok(shapes.has('pursed'));
  assert.ok(shapes.has('open'));
  assert.deepEqual(
    Array.from({length: 10}, (_, f) => visemeForLip(0.5, f, 1.3)),
    Array.from({length: 10}, (_, f) => visemeForLip(0.5, f, 1.3)),
  );
});
