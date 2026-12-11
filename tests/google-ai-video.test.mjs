import assert from 'node:assert/strict';
import {mkdtemp, readFile, stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  GOOGLE_AI_VIDEO_STYLE,
  GEMINI_OMNI_MODEL,
  VEO_MODEL,
  buildSceneVideoPrompt,
  collectCharacterReferences,
  generateSceneVideoClip,
  normalizeRenderMode,
  resolveGoogleVideoConfig,
} from '../src/lib/veo-video.mjs';
import {
  buildGoogleAiClipJobs,
  clearCornerBackgroundPixels,
  normalizeSitcomPayload,
  presentCastIdsForSegment,
} from '../src/lib/sitcom-render.mjs';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function sceneFixture() {
  return {
    id: 'scene-0',
    name: 'Grind Coffee Shop',
    backdropPreset: 'coffeeShop',
    backdropPrompt: 'warm coffee shop with a pastry case',
    camera: 'medium-two-shot',
    timeOfDay: 'day',
    props: [{id: 'p1', name: 'Coffee cup', icon: '☕', x: 20, y: 80, scale: 1}],
    placements: [
      {castId: 'NOAH', x: 35, y: 88, scale: 1},
      {castId: 'GRACE', x: 65, y: 88, scale: 1},
    ],
    shoulderLeftId: '', shoulderRightId: '',
  };
}
function castFixture() {
  return [
    {id: 'NOAH', name: 'Noah', role: '17 · The Overthinker', outfit: 'Flannel over a band tee', personality: 'Anxious overthinker', voice: 'am_adam', speed: 15, pitch: 1.12, color: '#F59E0B', spriteUrl: PNG_DATA_URL},
    {id: 'GRACE', name: 'Grace', role: '17 · Sarcastic Realist', outfit: 'Denim jacket', personality: 'Dry wit', voice: 'af_sarah', speed: 15, pitch: 1.12, color: '#34D399', spriteUrl: ''},
  ];
}
const LINES = [
  {speaker: 'NOAH', speakerName: 'Noah', text: 'Okay, deep breath, I can do this.'},
  {speaker: 'GRACE', speakerName: 'Grace', text: 'You have been rehearsing that for nine minutes.'},
];

test('render-mode spellings normalize to google-ai-motion vs fast-2d', () => {
  assert.equal(normalizeRenderMode('google-ai-motion'), 'google-ai-motion');
  assert.equal(normalizeRenderMode('Google AI Motion (Gemini Omni / Veo 3.1)'), 'google-ai-motion');
  assert.equal(normalizeRenderMode('veo'), 'google-ai-motion');
  assert.equal(normalizeRenderMode('fast-2d'), 'fast-2d');
  assert.equal(normalizeRenderMode('2D Stage'), 'fast-2d');
  assert.equal(normalizeRenderMode(undefined), 'fast-2d');
});

test('google video config prefers Vertex when configured, else Gemini Omni with the saved key', () => {
  const geminiOnly = resolveGoogleVideoConfig({gemini: 'gemini-key'});
  assert.equal(geminiOnly.provider, 'gemini-omni');
  assert.equal(geminiOnly.model, GEMINI_OMNI_MODEL);
  assert.equal(geminiOnly.configured, true);

  const both = resolveGoogleVideoConfig({gemini: 'gemini-key', vertexProject: 'proj-1', vertexAccessToken: 'token-1', vertexLocation: 'us-central1'});
  assert.equal(both.provider, 'vertex');
  assert.equal(both.model, VEO_MODEL);

  const explicit = resolveGoogleVideoConfig({gemini: 'k', vertexProject: 'p', vertexAccessToken: 't'}, {provider: 'gemini-omni'});
  assert.equal(explicit.provider, 'gemini-omni');

  const none = resolveGoogleVideoConfig({});
  assert.equal(none.configured, false);
  assert.match(none.reason, /no Google AI video credentials/i);
});

test('scene prompt carries the house style, active cast, set and dialogue beats', () => {
  const prompt = buildSceneVideoPrompt(sceneFixture(), {cast: castFixture(), lines: LINES, format: 'episode'});
  assert.ok(prompt.startsWith(GOOGLE_AI_VIDEO_STYLE));
  assert.match(prompt, /style of The Chosen Adventures/);
  assert.match(prompt, /Grind Coffee Shop/);
  assert.match(prompt, /Noah/);
  assert.match(prompt, /Flannel/);
  assert.match(prompt, /Coffee cup/);
  assert.match(prompt, /NOAH acts out/);
  assert.match(prompt, /No subtitles, captions, watermarks/);

  const refs = collectCharacterReferences(castFixture(), {lines: LINES});
  assert.equal(refs.length, 1);
  assert.equal(refs[0].castId, 'NOAH');
  assert.equal(refs[0].mimeType, 'image/png');
  assert.ok(refs[0].data.length > 10);
});

test('gemini-omni clip: interactions create + poll + local MP4 download', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wws-veo-gemini-'));
  const outPath = path.join(dir, 'scene.mp4');
  const mp4 = Buffer.from('0000ftypisom-fake-mp4-bytes-for-test');
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null});
    if (String(url).endsWith('/v1beta/interactions') && init.method === 'POST') {
      return {ok: true, status: 200, json: async () => ({id: 'interaction-1', status: 'in_progress'})};
    }
    if (String(url).includes('/v1beta/interactions/interaction-1')) {
      return {ok: true, status: 200, json: async () => ({id: 'interaction-1', status: 'completed', steps: [{type: 'model_output', content: [{type: 'video', uri: 'https://files.example.test/clip.mp4?sig=x', mime_type: 'video/mp4'}]}]})};
    }
    return {ok: true, status: 200, arrayBuffer: async () => mp4.buffer.slice(mp4.byteOffset, mp4.byteOffset + mp4.byteLength)};
  };
  const clip = await generateSceneVideoClip({
    scene: sceneFixture(), cast: castFixture(), lines: LINES, format: 'episode',
    settings: {gemini: 'saved-gemini-key'}, outputPath: outPath,
    fetchImpl, sleepImpl: async () => {}, pollIntervalMs: 0,
  });
  assert.ok(clip, 'clip generated');
  assert.equal(clip.provider, 'gemini-omni');
  assert.equal(clip.model, GEMINI_OMNI_MODEL);
  assert.equal(clip.filePath, outPath);
  assert.ok((await stat(outPath)).size > 0);
  assert.deepEqual(await readFile(outPath), mp4);

  const create = calls.find((c) => c.method === 'POST');
  assert.match(create.url, /\/v1beta\/interactions$/);
  assert.equal(create.headers['x-goog-api-key'], 'saved-gemini-key');
  assert.equal(create.body.model, GEMINI_OMNI_MODEL);
  assert.equal(create.body.background, true);
  assert.equal(create.body.input[0].type, 'text');
  assert.ok(create.body.input.some((part) => part.type === 'image' && part.data), 'sprite passed as character reference');
});

test('vertex veo clip: predictLongRunning + operation poll + inline MP4 saved', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wws-veo-vertex-'));
  const mp4 = Buffer.from('0000ftyp-veo-bytes');
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null});
    if (String(url).includes(':predictLongRunning')) {
      return {ok: true, status: 200, json: async () => ({name: 'projects/proj-1/locations/us-central1/operations/op-1'})};
    }
    if (String(url).includes('/operations/op-1')) {
      return {ok: true, status: 200, json: async () => ({name: 'projects/proj-1/locations/us-central1/operations/op-1', done: true, response: {generateVideoResponse: {generatedSamples: [{video: {bytesBase64Encoded: mp4.toString('base64'), mimeType: 'video/mp4'}}]}}})};
    }
    throw new Error(`unexpected URL ${url}`);
  };
  const clip = await generateSceneVideoClip({
    scene: sceneFixture(), cast: castFixture(), lines: LINES, format: 'episode',
    settings: {vertexProject: 'proj-1', vertexLocation: 'us-central1', vertexAccessToken: 'oauth-token'},
    outputDir: dir, fetchImpl, sleepImpl: async () => {}, pollIntervalMs: 0,
  });
  assert.ok(clip, 'clip generated');
  assert.equal(clip.provider, 'vertex');
  assert.equal(clip.model, VEO_MODEL);
  assert.ok(clip.filePath.endsWith('.mp4'));
  assert.deepEqual(await readFile(clip.filePath), mp4);

  const create = calls.find((c) => c.method === 'POST');
  assert.match(create.url, /aiplatform\.googleapis\.com\/v1\/projects\/proj-1\/locations\/us-central1\/publishers\/google\/models\/veo-3\.1-generate-001:predictLongRunning/);
  assert.equal(create.headers.Authorization, 'Bearer oauth-token');
  assert.equal(create.body.instances[0].referenceImages.length, 1);
  assert.equal(create.body.instances[0].referenceImages[0].referenceType, 'asset');
  assert.equal(create.body.parameters.aspectRatio, '16:9');
});

test('quota failure, offline and missing credentials all resolve to null (2D fallback)', async () => {
  const base = {scene: sceneFixture(), cast: castFixture(), lines: LINES, sleepImpl: async () => {}, pollIntervalMs: 0};
  assert.equal(await generateSceneVideoClip({...base, settings: {gemini: 'k'}, offline: true, fetchImpl: async () => { throw new Error('must not call'); }}), null);
  assert.equal(await generateSceneVideoClip({...base, settings: {}, fetchImpl: async () => { throw new Error('must not call'); }}), null);
  assert.equal(await generateSceneVideoClip({...base, settings: {gemini: 'k'}, fetchImpl: async () => ({ok: false, status: 429, json: async () => ({error: {message: 'quota'}})})}), null);
  // Failed background interaction (async quota) also falls back.
  const asyncQuota = async (url, init = {}) => (init.method === 'POST'
    ? {ok: true, status: 200, json: async () => ({id: 'i1', status: 'in_progress'})}
    : {ok: true, status: 200, json: async () => ({id: 'i1', status: 'failed', errors: [{code: 'RESOURCE_EXHAUSTED'}]})});
  assert.equal(await generateSceneVideoClip({...base, settings: {gemini: 'k'}, fetchImpl: asyncQuota}), null);
});

test('corner flood-fill clears only border-connected background pixels', () => {
  // 20x20 white canvas with a red centre block and one enclosed white pixel.
  const size = 20;
  const px = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const centre = x >= 7 && x <= 12 && y >= 7 && y <= 12 && !(x === 9 && y === 9);
    px.push(...(centre ? [220, 40, 40, 255] : [255, 255, 255, 255]));
  }
  const data = new Uint8Array(px);
  const cleared = clearCornerBackgroundPixels(data, size, size);
  assert.ok(cleared >= 300, `cleared ${cleared}`);
  assert.equal(data[(9 * size + 10) * 4 + 3], 255, 'red centre survives');
  assert.equal(data[(9 * size + 9) * 4 + 3], 255, 'enclosed white pixel survives (not border-connected)');
  assert.equal(data[3], 0, 'corner cleared');
});

test('payload keeps a full 6,000-word script and the google-ai render mode', () => {
  const longScript = Array.from({length: 6000}, (_, i) => `word${i}`).join(' ') +
    '\n[NOAH] A very long episode indeed.';
  const normalized = normalizeSitcomPayload({
    format: 'episode', renderMode: 'Google AI Motion (Gemini Omni / Veo 3.1)',
    cast: [{id: 'NOAH', name: 'Noah', voice: 'am_adam'}],
    scenes: [{name: 'Grind', backdropPreset: 'coffeeShop', placements: [{castId: 'NOAH', x: 50, y: 88, scale: 1}]}],
    scriptText: longScript,
  });
  assert.equal(normalized.renderMode, 'google-ai-motion');
  assert.ok(normalized.scriptText.length > 20000, 'script is not truncated at 20k chars');
  assert.match(normalized.scriptText, /word5999/);

  const fast = normalizeSitcomPayload({
    cast: [{id: 'NOAH', name: 'Noah', voice: 'am_adam'}],
    scenes: [{name: 'Grind', backdropPreset: 'coffeeShop'}],
    scriptText: '[NOAH] Hi.',
  });
  assert.equal(fast.renderMode, 'fast-2d');
});

test('ai clip jobs are per scene segment with only the present cast', () => {
  const project = normalizeSitcomPayload({
    format: 'episode', renderMode: 'google-ai-motion',
    cast: castFixture().map((m) => ({...m, spriteUrl: m.spriteUrl})),
    scenes: [sceneFixture()],
    scriptText: 'TITLE: T\n\nSCENE 1: Grind Coffee Shop - Morning\n[NOAH] Hi Grace.\n[GRACE] Hi Noah.',
  });
  const lines = [
    {speaker: 'NOAH', speakerName: 'Noah', text: 'Hi Grace.', startFrame: 0, endFrame: 60, sceneId: 'scene-0'},
    {speaker: 'GRACE', speakerName: 'Grace', text: 'Hi Noah.', startFrame: 60, endFrame: 120, sceneId: 'scene-0'},
  ];
  const segments = [{sceneId: 'scene-0', sceneName: 'Grind Coffee Shop', startFrame: 0, endFrame: 120, startSeconds: 0, endSeconds: 4, castIds: presentCastIdsForSegment(lines, project.scenes[0], ['NOAH', 'GRACE'])}];
  const jobs = buildGoogleAiClipJobs(project, segments, lines);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].castIds.sort(), ['GRACE', 'NOAH']);
  assert.match(jobs[0].prompt, /Chosen Adventures/);
  assert.match(jobs[0].prompt, /Hi Grace/);
});
