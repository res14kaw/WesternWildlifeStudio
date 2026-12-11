// Sitcom backdrop art: Gemini-illustrated 16:9 2D animated-TV backgrounds
// for THE GOOD SIDE sets, generated with the Gemini key already saved in the
// AI Brain Vault and cached on disk by content hash (see sitcom-render.mjs).
//
// One generation attempt per set, hard timeout, and every failure mode
// (no key, offline studio, quota, timeout, malformed image part) resolves to
// `null` so the render falls back to the rich layered SVG sets drawn inline
// in src/video/sitcom.jsx / src/app/obsidian-studio.jsx. The key is sent only
// as the `x-goog-api-key` header to Google's image model and is never logged.
import {createHash} from 'node:crypto';
import {composeWorld, describeWorld} from './sitcom-world.mjs';

export {composeWorld, describeWorld} from './sitcom-world.mjs';

export const SITCOM_BACKDROP_IMAGE_MODEL = 'gemini-2.5-flash-image';
const IMAGE_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${SITCOM_BACKDROP_IMAGE_MODEL}:generateContent`;

// The six hero locations from the show bible, keyed by backdrop preset.
export const SITCOM_BACKDROP_LOCATIONS = Object.freeze({
  bedroom: 'Noah\'s Bedroom — a cozy teen bedroom at golden hour: rumpled bed with a plaid blanket, desk with a lamp and open notebook, posters, string lights, a chair with a flannel draped over it, warm afternoon window light, wooden floorboards',
  hallway: 'High School Hallway — brick-and-glass school corridor with rows of lockers in warm reds and teals, classroom doors, a bulletin board covered in colorful flyers, tall windows spilling late-tone daylight, polished floor with soft reflections',
  coffeeShop: 'Grind Coffee Shop — a warm neighborhood coffee shop: wooden counter with a pastry case, hanging pendant lamps, chalkboard menu, small round tables with mugs, bookshelves, big sunny storefront windows, plants on the sill',
  youthRoom: 'Church Youth Room — a welcoming church youth room at night: comfy couch circle, warm string lights, a whiteboard with doodles, guitar leaning by the wall, bookshelves, soft lamp glow, wooden floor, a simple wooden cross on the wall',
  townSquare: 'New Hope Town Square — a storybook small-town square at golden hour: gazebo centerpiece, oak trees, park benches, a small church with a white steeple and a red pickup parked by the curb, flower beds, warm sunset sky',
  newsStudio: 'Evening News Studio — a cheerful local TV news studio: curved anchor desk with glowing trim, big screen backdrop with soft blue gradients (no readable text), studio lights on stands, warm rim light, camera silhouettes at the edges',
});

// Friendly prompt fragment per preset, used to build the image prompt even
// for presets without a hero-location description above.
const PRESET_PROMPTS = {
  school: 'the exterior of New Hope High School in warm late-afternoon light',
  newsDesk: 'a cheerful local TV evening news studio set with a curved anchor desk',
  suburban: 'a quiet small-town suburban street with porches and oak trees at golden hour',
  kitchen: 'a warm family kitchen with wooden cabinets and a sunny window',
  livingRoom: 'a cozy living room with a couch, rug and warm lamplight',
  patio: 'a backyard patio with string lights at dusk',
  street: 'a small-town main street at golden hour',
  forest: 'a sunlit forest clearing',
  park: 'a green town park with big trees and a bench in warm sunlight',
  beach: 'a beach boardwalk in warm afternoon sun',
  office: 'a bright office with big windows',
  diner: 'a retro roadside diner interior with red booths and pendant lights',
  classroom: 'a warm classroom with a chalkboard and rows of desks',
  garage: 'a cluttered garage workshop in warm light',
  mountainRoad: 'a mountain road at sunset',
  cutaway1849: 'an 1849 western town street with a saloon and hotel at golden hour',
};

export function backdropImagePrompt(scene = {}) {
  const custom = String(scene.backdropPrompt ?? '').trim();
  const place = String(scene.name ?? '').trim();
  const hero = SITCOM_BACKDROP_LOCATIONS[scene.backdropPreset]
    ?? (scene.backdropPreset === 'newsDesk' ? SITCOM_BACKDROP_LOCATIONS.newsStudio : null);
  const presetText = PRESET_PROMPTS[scene.backdropPreset] ?? hero ?? 'a warm small-town setting';
  const timeOfDay = {day: 'in bright warm daylight', sunset: 'in golden-hour sunset light', night: 'at cozy night with warm practical lamps on', neon: 'under colorful neon evening light'}[scene.timeOfDay] ?? '';
  // Infinite world: for any non-hero place, the procedural composer
  // (sitcom-world.mjs) describes the exact layered set — architecture,
  // furniture, props, seating, lighting — so ANY location a script names
  // generates a matching backdrop prompt instead of a generic one.
  const world = composeWorld(scene);
  const worldLine = `${world.label}: ${world.motifs.join(', ')}; furniture ${world.furniture.join(', ') || 'none'}; props ${world.props.map((p) => p.name).join(', ')}; seating ${world.seating}`;
  const locationLine = hero
    ? hero
    : `${place ? `${place} — ` : ''}${custom || presetText}. Composed set: ${worldLine}.`;
  return [
    'Wide 16:9 background illustration for a warm, hand-drawn 2D animated television sitcom (painterly cartoon style like a modern prime-time cartoon).',
    `Scene: ${locationLine}. ${timeOfDay}.`,
    describeWorld(scene) ? `Set dressing: ${worldLine}.` : '',
    'Rich layered set dressing in foreground, midground and background: furniture, props, windows, plants and wall details with soft shadows and a clear floor area in the lower centre where characters will stand.',
    'No people, no characters, no animals, no readable text, signs or logos. Cozy cinematic color grading, gentle depth of field, empty stage ready for animation.',
  ].join(' ').replace(/\s+/g, ' ').trim();
}

export function backdropCacheKey(scene = {}, {format = 'episode'} = {}) {
  const material = [
    scene.backdropPreset || 'custom',
    backdropImagePrompt(scene),
    scene.timeOfDay || 'day',
    format === 'short' ? '9:16' : '16:9',
  ].join('|');
  return createHash('sha256').update(material).digest('hex').slice(0, 24);
}

const MIME_BY_TYPE = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp'};

// Generate one backdrop with the saved Gemini key. Resolves to
// {buffer, ext, mimeType} or null (→ caller's layered SVG fallback).
export async function generateSitcomBackdrop(scene = {}, {apiKey = '', offline = false, fetchImpl = globalThis.fetch, timeoutMs = 45000} = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key || offline || typeof fetchImpl !== 'function') return null;
  const portrait = false; // backdrops are always generated 16:9; the stage crops
  void portrait;
  let response;
  try {
    response = await fetchImpl(IMAGE_ENDPOINT, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      body: JSON.stringify({
        contents: [{role: 'user', parts: [{text: backdropImagePrompt(scene)}]}],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: {aspectRatio: '16:9'},
        },
      }),
    });
  } catch {
    return null; // network/timeout — layered fallback set takes over
  }
  if (!response?.ok) return null;
  let answer;
  try { answer = await response.json(); } catch { return null; }
  const parts = answer?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    const inline = part?.inlineData ?? part?.inline_data;
    const mimeType = inline?.mimeType ?? inline?.mime_type;
    const data = inline?.data;
    const ext = MIME_BY_TYPE[mimeType];
    if (!ext || typeof data !== 'string' || !data.length || data.length > 14_000_000) continue;
    try {
      const buffer = Buffer.from(data, 'base64');
      if (buffer.length < 1024) continue;
      return {buffer, ext, mimeType};
    } catch { /* try the next part */ }
  }
  return null;
}
