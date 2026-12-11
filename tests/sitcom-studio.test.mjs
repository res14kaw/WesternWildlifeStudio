import assert from 'node:assert/strict';
import {mkdtemp, readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  SITCOM_FORMATS,
  SITCOM_STINGER_SECONDS,
  SITCOM_THUMBNAIL_HEIGHT,
  SITCOM_THUMBNAIL_WIDTH,
  TEEN_VOICE_PROFILE,
  assessEpisodePacing,
  buildSitcomAudioFilter,
  buildSitcomAudioPlan,
  buildSitcomThumbnailSvg,
  buildSitcomTimings,
  buildYouTubePack,
  episodePacingFor,
  findBestShortSegment,
  formatTimestamp,
  generateScenePaintedBackground,
  normalizeSitcomPayload,
  paintedBackgroundUrl,
  parseSitcomScript,
  presentCastIdsForSegment,
  renderSitcomThumbnail,
  shotForDialogueBeat,
  sitcomMusicBedWav,
  sitcomStingerWav,
} from '../src/lib/sitcom-render.mjs';
import {conversationFacing, facingToward, flipScaleAt, hasSpriteArt, mouthSpriteForMember} from '../src/lib/sitcom-action.mjs';
import {seasonOneOutline, planSeasonOne} from '../src/lib/sitcom-season.mjs';
import {
  backdropCacheKey,
  backdropImagePrompt,
  generateSitcomBackdrop,
} from '../src/lib/sitcom-backdrop-art.mjs';
import {blinkAmount, fallbackLip, lipAmplitudeAt, lipEnvelopeFromPcm} from '../src/lib/lip-envelope.mjs';

const SCRIPT = `TITLE: THE GOOD SIDE — Pilot

SCENE 1: Gossip Coffee Shop - Morning
[NARRATOR] Welcome to New Hope.
[NOAH] Okay. Deep breath.
[GABRIEL] Be brave, Noah.
[DUKE] Or fake a phone call and run.

SCENE 2: Youth Group Room - Wednesday Night
[PASTORMIKE] Alright, everybody.
[GRACE] Just say the thing, Noah.`;

test('script parser keeps titles, scene names and speaker tags', () => {
  const parsed = parseSitcomScript(SCRIPT);
  assert.equal(parsed.title, 'THE GOOD SIDE — Pilot');
  assert.equal(parsed.blocks.length, 2);
  assert.equal(parsed.blocks[0].sceneName, 'Gossip Coffee Shop');
  assert.equal(parsed.blocks[1].sceneName, 'Youth Group Room');
  assert.deepEqual(parsed.dialogue.map((d) => d.speaker), ['NARRATOR', 'NOAH', 'GABRIEL', 'DUKE', 'PASTORMIKE', 'GRACE']);
});

test('timings lay lines out at 30fps with gaps and contiguous segments', () => {
  const parsed = parseSitcomScript(SCRIPT);
  const timings = buildSitcomTimings(parsed.dialogue, [2, 2, 2, 2, 2, 2], {fps: 30, gapSeconds: 0.5});
  assert.equal(timings.totalFrames, Math.round((6 * 2 + 5 * 0.5) * 30));
  assert.equal(timings.lines[0].startFrame, 0);
  assert.equal(timings.lines[1].startFrame, Math.round(2.5 * 30));
  assert.equal(timings.segments.length, 2);
  assert.equal(timings.segments[0].startFrame, 0);
  assert.equal(timings.segments[1].startFrame, timings.segments[0].endFrame);
  assert.equal(timings.segments.at(-1).endFrame, timings.totalFrames);
});

test('painted background URL is the live 1920x1080 Pollinations endpoint shape', () => {
  assert.equal(
    paintedBackgroundUrl('coffee shop at sunset', 4242),
    `https://pollinations.ai/${encodeURIComponent('coffee shop at sunset')}?width=1920&height=1080&nologo=true&seed=4242`,
  );
});

test('6-minute episode pacing breaks 360s into 6-8 scenes of ~45-60s', () => {
  const sixMinute = episodePacingFor({format: 'episode', targetSeconds: 360});
  assert.equal(sixMinute.targetSeconds, 360);
  assert.ok(sixMinute.sceneCount >= 6 && sixMinute.sceneCount <= 8);
  assert.ok(sixMinute.secondsPerScene >= 45 && sixMinute.secondsPerScene <= 60);
  // Default episode target is the full 6 minutes.
  assert.equal(episodePacingFor().targetSeconds, 360);
  assert.deepEqual([...SITCOM_FORMATS.episode.sceneCount], [6, 8]);
  assert.equal(SITCOM_FORMATS.episode.targetSeconds, 360);
  // Explicit counts clamp into the format band; other formats scale too.
  assert.equal(episodePacingFor({format: 'episode', sceneCount: 99}).sceneCount, 8);
  assert.equal(episodePacingFor({format: 'episode', sceneCount: 2}).sceneCount, 6);
  assert.equal(episodePacingFor({format: 'short'}).sceneCount, 1);
  assert.equal(episodePacingFor({format: 'news'}).sceneCount, 3);
  assert.equal(episodePacingFor({format: 'bogus'}).format, 'episode');

  const segments = Array.from({length: 7}, (_, i) => ({
    startSeconds: i * 51.4, endSeconds: (i + 1) * 51.4,
  }));
  const assessed = assessEpisodePacing(segments, 'episode');
  assert.equal(assessed.actualSceneCount, 7);
  assert.equal(assessed.withinSceneRange, true);
  assert.equal(assessed.actualSeconds, 359.8);
  assert.equal(assessed.averageSecondsPerScene, 51.4);
});

test('season 1 outlines give 12 episodes of 6-8 sequential locations', () => {
  const plan = planSeasonOne();
  assert.equal(plan.episodes.length, 12);
  assert.equal(plan.target.runtimeSeconds, 360);
  for (const ep of plan.episodes) {
    assert.equal(ep.runtimeSeconds, 360);
    assert.ok(ep.scenes.length >= 6 && ep.scenes.length <= 8, `${ep.code} has ${ep.scenes.length} scenes`);
    assert.ok(ep.secondsPerScene >= 45 && ep.secondsPerScene <= 60);
  }
  const outline = seasonOneOutline(6);
  assert.equal(outline.code, 'S01E06');
  assert.equal(outline.runtimeSeconds, 360);
  assert.ok(outline.locationBeats.length >= 6);
  assert.match(outline.locationBeats.map((b) => b.name).join(' '), /Back seat parliament/);
  assert.ok(outline.shoulderDebate.includes('Duke:'));
  assert.ok(outline.tag.length > 0);
  assert.equal(seasonOneOutline(13), null);
});

test('formats map to the right 1080p masters and compositions', () => {
  assert.deepEqual([SITCOM_FORMATS.episode.width, SITCOM_FORMATS.episode.height], [1920, 1080]);
  assert.deepEqual([SITCOM_FORMATS.short.width, SITCOM_FORMATS.short.height], [1080, 1920]);
  assert.equal(SITCOM_FORMATS.short.compositionId, 'SitcomShort');
  assert.equal(SITCOM_FORMATS.news.compositionId, 'SitcomEpisode');
});

test('payload normalization clamps voices, placements and shoulder slots', () => {
  const normalized = normalizeSitcomPayload({
    format: 'short',
    title: '  Gabriel vs. Duke  ',
    narratorVoice: 'not-a-voice',
    cast: [
      {id: 'noah', name: 'Noah', voice: 'am_adam', speed: 99, pitch: 9, spriteUrl: 'data:image/png;base64,iVBORw0KGgo='},
      {id: 'gabriel', name: 'Gabriel', voice: 'bf_emma'},
      {id: 'pastormike', name: 'Pastor Mike', voice: 'am_eric', speed: 99, pitch: 9},
    ],
    scenes: [{
      name: 'Gossip Coffee Shop', backdropPreset: 'coffeeShop', camera: 'close-up', weather: 'rain',
      props: [{name: 'Coffee cup', icon: '☕', x: 500, y: -1, scale: 99}],
      placements: [{castId: 'NOAH', x: 500, y: 0, scale: 1}, {castId: 'GHOST', x: 10, y: 10, scale: 1}],
      shoulderLeftId: 'GABRIEL', shoulderRightId: 'NOAH',
    }],
    scriptText: SCRIPT,
  });
  assert.equal(normalized.format, 'short');
  assert.equal(normalized.narratorVoice, 'af_heart');
  // Teen cast always gets the younger-teen profile (1.15x tempo = Kokoro
  // rate +15, +2 semitones = pitch ×1.12) whatever was saved; the warm
  // adult (Pastor Mike) keeps the plain clamped settings.
  assert.equal(normalized.cast[0].speed, TEEN_VOICE_PROFILE.speed);
  assert.equal(normalized.cast[0].pitch, TEEN_VOICE_PROFILE.pitch);
  assert.equal(normalized.cast[1].speed, 15);
  assert.equal(normalized.cast[1].pitch, 1.12);
  assert.equal(normalized.cast[2].speed, 20);
  assert.equal(normalized.cast[2].pitch, 1.3);
  assert.match(normalized.cast[0].spriteUrl, /^data:image\/png;base64,/);
  assert.equal(normalized.scenes[0].props[0].x, 98);
  assert.equal(normalized.scenes[0].placements.length, 1);
  assert.equal(normalized.scenes[0].shoulderLeftId, 'GABRIEL');
});

test('camera cuts per dialogue beat: establishing, two-shot, close-up on the speaker', () => {
  assert.equal(shotForDialogueBeat({indexInScene: 0, speaker: 'NOAH', presentCount: 3}), 'wide-establishing');
  assert.equal(shotForDialogueBeat({indexInScene: 1, speaker: 'GRACE', previousSpeaker: 'NOAH', presentCount: 3}), 'medium-two-shot');
  assert.equal(shotForDialogueBeat({indexInScene: 2, speaker: 'NOAH', previousSpeaker: 'GRACE', presentCount: 3}), 'close-up');
  assert.equal(shotForDialogueBeat({indexInScene: 3, speaker: 'CALEB', previousSpeaker: 'NOAH', presentCount: 3}), 'medium-two-shot');
  assert.equal(shotForDialogueBeat({indexInScene: 2, speaker: 'GABRIEL', previousSpeaker: 'NOAH', presentCount: 2}), 'medium-two-shot');
  assert.equal(shotForDialogueBeat({indexInScene: 4, speaker: 'NOAH', previousSpeaker: 'NOAH', presentCount: 1}), 'close-up');

  const parsed = parseSitcomScript(SCRIPT);
  const timings = buildSitcomTimings(parsed.dialogue, [2, 2, 2, 2, 2, 2], {fps: 30, gapSeconds: 0.5});
  assert.equal(timings.lines[0].shot, 'wide-establishing');
  assert.equal(timings.lines[2].shot, 'medium-two-shot'); // Gabriel answered Noah — two-shot
  assert.equal(timings.lines[4].shot, 'wide-establishing'); // second scene re-opens wide
  assert.equal(timings.lines[5].shot, 'medium-two-shot');
});

test('segment casting is scene-accurate: speakers plus Noah-anchored shoulders, never the full lineup', () => {
  const castIds = ['NOAH', 'GRACE', 'CALEB', 'EZEKIEL', 'PASTORMIKE', 'DEACON', 'GABRIEL', 'DUKE'];
  const scene = {
    placements: castIds.map((id) => ({castId: id, x: 50, y: 88, scale: 1})),
    shoulderLeftId: 'GABRIEL',
    shoulderRightId: 'DUKE',
  };
  const coffeeLines = [
    {speaker: 'NARRATOR'}, {speaker: 'NOAH'}, {speaker: 'GABRIEL'}, {speaker: 'DUKE'},
  ];
  assert.deepEqual(presentCastIdsForSegment(coffeeLines, scene, castIds), ['NOAH', 'GABRIEL', 'DUKE']);
  const withShoulders = presentCastIdsForSegment(
    [{speaker: 'GABRIEL'}, {speaker: 'DUKE'}], scene, castIds,
  );
  assert.deepEqual(withShoulders, ['NOAH', 'GABRIEL', 'DUKE']);
  const youthLines = [{speaker: 'PASTORMIKE'}, {speaker: 'GRACE'}];
  assert.deepEqual(presentCastIdsForSegment(youthLines, scene, castIds), ['PASTORMIKE', 'GRACE']);
});

test('payload normalization accepts the hero sets and per-beat shot names', () => {
  const normalized = normalizeSitcomPayload({
    cast: [{id: 'NOAH', name: 'Noah', voice: 'am_adam'}],
    scenes: [{
      name: "Noah's Bedroom", backdropPreset: 'noahsBedroom', camera: 'medium-two-shot', weather: 'clear',
      placements: [{castId: 'NOAH', x: 50, y: 88, scale: 1, expression: 'shocked'}],
    }],
    scriptText: SCRIPT,
  });
  assert.equal(normalized.scenes[0].backdropPreset, 'bedroom');
  assert.equal(normalized.scenes[0].camera, 'medium-two-shot');
  assert.equal(normalized.scenes[0].cameraShot, 'medium-two-shot');
  assert.equal(normalized.scenes[0].placements[0].expression, 'shocked');
});

test('Gemini backdrop prompts describe warm 16:9 sets and the generator parses image parts', async () => {
  const prompt = backdropImagePrompt({name: "Noah's Bedroom", backdropPreset: 'bedroom', timeOfDay: 'sunset'});
  assert.match(prompt, /16:9/);
  assert.match(prompt, /Noah's Bedroom/);
  assert.match(prompt, /No people/);
  // Cache key is stable per scene and changes with the set dressing.
  const a = backdropCacheKey({name: 'X', backdropPreset: 'coffeeShop'}, {format: 'episode'});
  assert.equal(a, backdropCacheKey({name: 'X', backdropPreset: 'coffeeShop'}, {format: 'episode'}));
  assert.notEqual(a, backdropCacheKey({name: 'X', backdropPreset: 'hallway'}, {format: 'episode'}));

  assert.equal(await generateSitcomBackdrop({backdropPreset: 'hallway'}, {apiKey: '', fetchImpl: async () => { throw new Error('must not call'); }}), null);
  assert.equal(await generateSitcomBackdrop({backdropPreset: 'hallway'}, {apiKey: 'k', offline: true, fetchImpl: async () => { throw new Error('must not call'); }}), null);

  const pngBase64 = Buffer.from('89504e470d0a1a0a' + '00'.repeat(2048), 'hex').toString('base64');
  const seen = [];
  const art = await generateSitcomBackdrop({name: 'Grind', backdropPreset: 'coffeeShop'}, {
    apiKey: 'fixture-key',
    fetchImpl: async (url, init) => {
      seen.push({url, key: init.headers['x-goog-api-key']});
      return {ok: true, json: async () => ({candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: pngBase64}}]}}]})};
    },
  });
  assert.equal(art.ext, 'png');
  assert.ok(art.buffer.length > 1024);
  assert.equal(seen[0].key, 'fixture-key');
  assert.match(seen[0].url, /gemini-2\.5-flash-image:generateContent/);

  const failed = await generateSitcomBackdrop({backdropPreset: 'hallway'}, {
    apiKey: 'k',
    fetchImpl: async () => ({ok: false, status: 429, json: async () => ({})}),
  });
  assert.equal(failed, null);
});

test('hand-painted scene backgrounds fetch a 1920x1080 Pollinations plate, retry once, and save locally', async () => {
  const jobDir = await mkdtemp(path.join(os.tmpdir(), 'wws-painted-'));
  const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(2048), 'hex');
  const seen = [];
  let calls = 0;
  const result = await generateScenePaintedBackground({
    location: 'coffee shop',
    timeOfDay: 'sunset',
    mood: 'warm and cozy',
    jobDir,
    sceneIndex: 2,
    seed: 4242,
    fetchImpl: async (url) => {
      calls++;
      seen.push(url);
      if (calls === 1) throw new Error('transient network blip');
      return {
        ok: true,
        status: 200,
        headers: {get: () => 'image/png'},
        arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
      };
    },
  });
  assert.equal(calls, 2); // one transient failure, exactly one retry
  assert.match(seen[0], /^https:\/\/pollinations\.ai\//);
  assert.match(seen[0], /\?width=1920&height=1080&nologo=true&seed=4242$/);
  const prompt = decodeURIComponent(seen[0].split('?')[0].replace('https://pollinations.ai/', ''));
  assert.match(prompt, /hand-painted 2D theatrical animated film background art, rich painterly lighting, detailed environment, empty background set with zero people or characters/);
  assert.match(prompt, /coffee shop/);
  assert.equal(result.source, 'pollinations');
  assert.equal(result.width, 1920);
  assert.equal(result.height, 1080);
  assert.equal(result.attempts, 2);
  assert.equal(result.fileName, 'scene-2-painted-background-4242.png');
  assert.deepEqual(await readFile(result.filePath), png);
  assert.match(result.dataUrl, /^data:image\/png;base64,/);
});

test('hand-painted backgrounds fall back to a procedural painterly SVG when offline or rate-limited', async () => {
  const jobDir = await mkdtemp(path.join(os.tmpdir(), 'wws-painted-fallback-'));
  const offline = await generateScenePaintedBackground({
    location: 'pine woods campground',
    timeOfDay: 'night',
    jobDir,
    sceneIndex: 0,
    offline: true,
    fetchImpl: async () => { throw new Error('must not call while offline'); },
  });
  assert.equal(offline.source, 'procedural-svg-fallback');
  assert.equal(offline.attempts, 0);
  assert.match(offline.filePath, /\.svg$/);
  assert.match(offline.dataUrl, /^data:image\/svg\+xml;base64,/);
  const svg = await readFile(offline.filePath, 'utf8');
  assert.match(svg, /width="1920" height="1080"/);
  assert.match(svg, /<ellipse/); // painterly brush strokes

  let calls = 0;
  const limited = await generateScenePaintedBackground({
    location: 'church sanctuary',
    timeOfDay: 'day',
    jobDir,
    sceneIndex: 3,
    fetchImpl: async () => {
      calls++;
      return {ok: false, status: 429, headers: {get: () => 'application/json'}, arrayBuffer: async () => new ArrayBuffer(0)};
    },
  });
  assert.equal(calls, 2); // tried, retried once, then fell back gracefully
  assert.equal(limited.source, 'procedural-svg-fallback');
  assert.match(limited.dataUrl, /^data:image\/svg\+xml;base64,/);
  assert.match(await readFile(limited.filePath, 'utf8'), /1920/);
});

test('payload normalization carries a generated painted background onto the scene', () => {
  const normalized = normalizeSitcomPayload({
    cast: [{id: 'NOAH', name: 'Noah', voice: 'am_adam'}],
    scenes: [{
      name: 'School Hallway', backdropPreset: 'hallway',
      paintedBackgroundUrl: '/cache/sitcom-painted-backgrounds/scene-0-painted-background-7.jpg',
      paintedBackdropSeed: 7, paintedBackdropSource: 'pollinations',
      placements: [{castId: 'NOAH', x: 50, y: 88, scale: 1}],
    }],
    scriptText: SCRIPT,
  });
  assert.equal(normalized.scenes[0].backdropImageUrl, '/cache/sitcom-painted-backgrounds/scene-0-painted-background-7.jpg');
  assert.equal(normalized.scenes[0].paintedBackgroundUrl, '/cache/sitcom-painted-backgrounds/scene-0-painted-background-7.jpg');
  assert.equal(normalized.scenes[0].paintedBackdropSeed, 7);
  assert.equal(normalized.scenes[0].paintedBackdropSource, 'pollinations');
});

test('lip envelope measures per-frame audio amplitude from PCM', () => {
  // 1s mono 8kHz: silent first half, loud constant second half.
  const samples = new Int16Array(8000);
  for (let i = 4000; i < 8000; i++) samples[i] = 16000;
  const envelope = lipEnvelopeFromPcm(Buffer.from(samples.buffer), {sampleRate: 8000, channels: 1, fps: 30});
  assert.equal(envelope.length, 30);
  assert.equal(envelope[0], 0);
  assert.ok(envelope[10] < 0.05, `silent passage stays closed, got ${envelope[10]}`);
  assert.ok(envelope[25] > 0.5, `loud passage opens the mouth, got ${envelope[25]}`);
  assert.ok(envelope.every((v) => v >= 0 && v <= 1));
  // Pure silence never opens the mouth.
  assert.ok(lipEnvelopeFromPcm(Buffer.alloc(16000), {fps: 30}).every((v) => v === 0));
  // Lookup clamps to the envelope bounds.
  assert.equal(lipAmplitudeAt(envelope, -5), envelope[0]);
  assert.equal(lipAmplitudeAt(envelope, 9999), envelope.at(-1));
  assert.equal(lipAmplitudeAt([], 3), 0);
  assert.equal(lipAmplitudeAt(null, 3), 0);
});

test('puppet blink and fallback lip curves stay in range and actually blink', () => {
  const frames = Array.from({length: 300}, (_, f) => blinkAmount(f, 0.7));
  assert.ok(frames.some((v) => v > 0.9), 'a full blink happens within ~10s');
  assert.ok(frames.filter((v) => v === 0).length > 250, 'eyes are open most of the time');
  assert.ok(frames.every((v) => v >= 0 && v <= 1));
  // Different characters (phase) do not blink on the identical frame.
  assert.notDeepEqual(
    Array.from({length: 120}, (_, f) => blinkAmount(f, 0)),
    Array.from({length: 120}, (_, f) => blinkAmount(f, 1.37)),
  );
  for (let f = 0; f < 200; f += 7) {
    const v = fallbackLip(f, 1.3);
    assert.ok(v >= 0 && v <= 1);
  }
});

test('payload normalization preserves sprite size and calibrated-only face anchors', () => {
  const normalized = normalizeSitcomPayload({
    cast: [
      {id: 'GRACE', name: 'Grace', voice: 'af_sarah', spriteUrl: 'data:image/png;base64,iVBORw0KGgo=', spriteWidth: 480, spriteHeight: 520, faceAnchorX: 50, faceAnchorY: 30},
      {id: 'NOAH', name: 'Noah', voice: 'am_adam', spriteUrl: 'data:image/png;base64,iVBORw0KGgo=', spriteWidth: 400, spriteHeight: 800, faceAnchorX: 999},
    ],
    scenes: [{
      name: 'Grind Coffee Shop', backdropPreset: 'coffeeShop',
      placements: [{castId: 'GRACE', x: 50, y: 88, scale: 1}, {castId: 'NOAH', x: 30, y: 88, scale: 1}],
    }],
    scriptText: SCRIPT,
  });
  const grace = normalized.cast.find((m) => m.id === 'GRACE');
  const noah = normalized.cast.find((m) => m.id === 'NOAH');
  // Recorded size must survive to the stage so busts normalize to
  // waist-up height instead of rendering as full-height giant heads.
  assert.equal(grace.spriteWidth, 480);
  assert.equal(grace.spriteHeight, 520);
  assert.equal(grace.faceAnchorX, 50);
  assert.equal(grace.faceAnchorY, 30);
  assert.equal(noah.faceAnchorX, null, 'out-of-range anchor axis is dropped, never guessed');
  assert.equal(noah.faceAnchorY, null);
});

test('stages draw no fixed-percentage mouth/eye overlay on custom sprites and anchor shoulders only to Noah', async () => {
  const [video, studio] = await Promise.all([
    readFile(new URL('../src/video/sitcom.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/app/obsidian-studio.jsx', import.meta.url), 'utf8'),
  ]);
  for (const source of [video, studio]) {
    assert.ok(!source.includes('spriteMouth'), 'no overlay sprite mouth');
    assert.ok(!source.includes('mouthY'), 'no fixed-percentage mouth anchor');
    assert.ok(!source.includes('spriteBrows'), 'no overlay sprite brows');
    assert.ok(!source.includes('spriteLids'), 'no overlay sprite lids');
    assert.ok(source.includes('SPRITE_WAIST_UP_FRACTION'), 'uniform waist-up sprite normalization present');
  }
  assert.ok(!video.includes('figureById.NOAH ?? figures[0]'), 'render shoulders never fall back to another character');
  assert.ok(video.includes('noahShoulder'), 'render shoulders use Noah live shoulder point');
  assert.ok(!studio.includes('?? stagePlacements.find((p) => castById[p.castId] && !shoulderIds.includes(p.castId))'), 'live shoulders never fall back to another character');
  assert.ok(studio.includes('noahPlacement'), 'live shoulders anchor to Noah placement only');
});

test('youtube pack carries chapters, tags and the copyright shield notice', () => {
  const pack = buildYouTubePack({
    title: 'Gabriel vs. Duke',
    format: 'short',
    episodeId: 'TGS-20261208-ABC123',
    copyrightHolder: 'Western Wildlife Studio',
    segments: [
      {sceneName: 'Gossip Coffee Shop', startSeconds: 0},
      {sceneName: 'Youth Group Room', startSeconds: 65},
    ],
  });
  assert.match(pack.title, /Gabriel vs\. Duke/);
  assert.match(pack.title, /THE GOOD SIDE/);
  assert.equal(pack.chapters.length, 2);
  assert.match(pack.description, /0:00 Gossip Coffee Shop/);
  assert.match(pack.description, /1:05 Youth Group Room/);
  assert.match(pack.description, /All rights reserved/);
  assert.match(pack.description, /TGS-20261208-ABC123/);
  assert.ok(pack.tags.includes('shorts'));
  assert.equal(formatTimestamp(65), '1:05');
  assert.equal(formatTimestamp(3661), '1:01:01');
});

test('conversation auto-flip faces the current speaker and sweeps smoothly between beats', () => {
  assert.equal(facingToward(30, 70), 1);
  assert.equal(facingToward(70, 30), -1);
  assert.equal(facingToward(50, 50, -1), -1, 'equal positions keep the fallback side');
  assert.equal(facingToward(50, 50), 1);
  // Listener turns toward whoever is speaking; speaker faces their partner.
  assert.equal(conversationFacing({selfX: 20, speakerX: 80}), 1);
  assert.equal(conversationFacing({selfX: 80, speakerX: 20}), -1);
  assert.equal(conversationFacing({selfX: 80, speaking: true, partnerX: 20}), -1);
  assert.equal(conversationFacing({selfX: 20}), 1, 'idle figures face centre stage');
  assert.equal(conversationFacing({selfX: 80}), -1);
  // Smooth flip: scaleX sweeps through 0 instead of popping sign.
  assert.equal(flipScaleAt(1, -1, 0), 1);
  assert.equal(flipScaleAt(1, -1, 0.5), 0);
  assert.equal(flipScaleAt(1, -1, 1), -1);
  assert.equal(flipScaleAt(-1, -1, 0.25), -1, 'no turn needed when the side is unchanged');
  assert.equal(flipScaleAt(1, -1, 5), -1, 'progress clamps to the finished flip');
});

test('multi-mouth sprite slots ride the measured lip amplitude with graceful fallbacks', () => {
  const member = {spriteUrl: 'base.png', talkingOpenSprite: 'open.png', talkingWideSprite: 'wide.png'};
  assert.deepEqual(mouthSpriteForMember(member, {speaking: false, lip: 0.9}), {slot: 'base', src: 'base.png'});
  assert.deepEqual(mouthSpriteForMember(member, {speaking: true, lip: 0.2}), {slot: 'open', src: 'open.png'});
  assert.deepEqual(mouthSpriteForMember(member, {speaking: true, lip: 0.8}), {slot: 'wide', src: 'wide.png'});
  // Only an open slot uploaded: loud lines reuse it; listening uses base.
  const openOnly = {spriteUrl: 'base.png', talkingOpenSprite: 'open.png', talkingWideSprite: ''};
  assert.equal(mouthSpriteForMember(openOnly, {speaking: true, lip: 0.95}).slot, 'open');
  // No base sprite: an open slot alone still animates the character.
  const slotOnly = {spriteUrl: '', talkingOpenSprite: 'open.png', talkingWideSprite: ''};
  assert.equal(mouthSpriteForMember(slotOnly, {speaking: false}).src, '');
  assert.equal(mouthSpriteForMember(slotOnly, {speaking: true, lip: 0.1}).src, 'open.png');
  assert.ok(hasSpriteArt(slotOnly));
  assert.ok(!hasSpriteArt({spriteUrl: '', talkingOpenSprite: '', talkingWideSprite: ''}));
});

test('payload normalization carries mouth slots, mixer settings and the best-short band', () => {
  const normalized = normalizeSitcomPayload({
    format: 'episode',
    shortClip: {enabled: true, minSeconds: 1, maxSeconds: 999, targetSeconds: 999},
    mixer: {musicVolume: 9, sfxVolume: -1, autoDuck: false, duckAmount: 0.5},
    cast: [{
      id: 'NOAH', name: 'Noah', voice: 'am_adam',
      spriteUrl: 'data:image/png;base64,iVBORw0KGgo=',
      talkingOpenSprite: 'data:image/png;base64,iVBORw0KGgo=',
      talkingWideSprite: 'not-an-image',
      talkingOpenWidth: 100, talkingOpenHeight: 200,
    }],
    scenes: [{name: 'Grind Coffee Shop', backdropPreset: 'coffeeShop', placements: [{castId: 'NOAH', x: 50, y: 88, scale: 1}]}],
    scriptText: SCRIPT,
  });
  assert.equal(normalized.format, 'short', 'an enabled best-short clip always renders the vertical master');
  assert.equal(normalized.shortClip.enabled, true);
  assert.ok(normalized.shortClip.minSeconds >= 15 && normalized.shortClip.minSeconds <= 30);
  assert.ok(normalized.shortClip.maxSeconds > normalized.shortClip.minSeconds);
  assert.equal(normalized.shortClip.targetSeconds, normalized.shortClip.maxSeconds, 'target clamps into the band');
  assert.equal(normalized.mixer.musicVolume, 1);
  assert.equal(normalized.mixer.sfxVolume, 0);
  assert.equal(normalized.mixer.autoDuck, false);
  assert.equal(normalized.mixer.duckAmount, 0.5);
  assert.match(normalized.cast[0].talkingOpenSprite, /^data:image\/png;base64,/);
  assert.equal(normalized.cast[0].talkingWideSprite, '', 'invalid mouth-slot art is dropped, never guessed');
  assert.equal(normalized.cast[0].talkingOpenWidth, 100);
});

test('sitcom audio plan ducks the bed under dialogue and stings every scene transition', () => {
  const lines = [
    {startSeconds: 0, endSeconds: 4},
    {startSeconds: 4.5, endSeconds: 9},
    {startSeconds: 60, endSeconds: 65},
  ];
  const segments = [
    {startSeconds: 0}, {startSeconds: 55}, {startSeconds: 110},
  ];
  const plan = buildSitcomAudioPlan({lines, segments, totalSeconds: 120, mixer: {musicVolume: 0.4, sfxVolume: 0.8, autoDuck: true, duckAmount: 0.7}});
  assert.equal(plan.music.enabled, true);
  assert.equal(plan.music.duckEnabled, true);
  assert.ok(plan.music.gain > 0 && plan.music.gain <= 0.55, 'bed stays gentle even at high mixer settings');
  assert.equal(plan.duckWindows.length, 3);
  assert.deepEqual(plan.stingers.map((s) => s.atSeconds), [55, 110]);
  assert.deepEqual(plan.stingers.map((s) => s.durationSeconds), [SITCOM_STINGER_SECONDS, SITCOM_STINGER_SECONDS]);
  const {filter, bedInputIndex, stingInputIndexes} = buildSitcomAudioFilter(plan);
  assert.equal(bedInputIndex, 2);
  assert.deepEqual(stingInputIndexes, [3, 4]);
  assert.match(filter, /sidechaincompress/);
  assert.match(filter, /adelay=55000/);
  assert.match(filter, /adelay=110000/);
  assert.match(filter, /amix=inputs=4/);
  assert.match(filter, /\[outa\]/);
  // Music bed off: no bed input, stingers shift down, dialogue passes plain.
  const noMusic = buildSitcomAudioFilter(buildSitcomAudioPlan({lines, segments, totalSeconds: 120, mixer: {musicVolume: 0}}));
  assert.equal(noMusic.bedInputIndex, null);
  assert.deepEqual(noMusic.stingInputIndexes, [2, 3]);
  assert.ok(!noMusic.filter.includes('sidechaincompress'));
});

test('procedural sitcom bed and stingers synthesize bounded non-silent WAV audio', () => {
  const bed = sitcomMusicBedWav({loopSeconds: 16, sampleRate: 48000});
  assert.equal(bed.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bed.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bed.length, 44 + 16 * 48000 * 2 * 2);
  let peak = 0;
  for (let i = 44; i < bed.length; i += 2) peak = Math.max(peak, Math.abs(bed.readInt16LE(i)));
  assert.ok(peak > 1000, 'the bed is audible, not silence');
  assert.ok(peak <= 32767);
  const sting = sitcomStingerWav({variant: 1, seconds: SITCOM_STINGER_SECONDS, sampleRate: 48000});
  assert.equal(sting.toString('ascii', 0, 4), 'RIFF');
  assert.equal(sting.length, 44 + Math.round(SITCOM_STINGER_SECONDS * 48000) * 2 * 2);
  let stingPeak = 0;
  for (let i = 44; i < sting.length; i += 2) stingPeak = Math.max(stingPeak, Math.abs(sting.readInt16LE(i)));
  assert.ok(stingPeak > 1000);
  const stingAlt = sitcomStingerWav({variant: 2, seconds: SITCOM_STINGER_SECONDS, sampleRate: 48000});
  assert.notDeepEqual(stingAlt.subarray(44, 2000), sting.subarray(44, 2000), 'variants transpose the riff');
});

test('best-short finder extracts the punchiest 20-45s window ending on the punchline', () => {
  const lines = [];
  let t = 0;
  const push = (speaker, text, secs) => { lines.push({speaker, text, startSeconds: t, endSeconds: t + secs, startFrame: Math.round(t * 30), endFrame: Math.round((t + secs) * 30)}); t += secs + 0.4; };
  for (let i = 0; i < 5; i++) push('NOAH', `Calm setup line number ${i} about the youth group picnic planning.`, 4);
  push('GRACE', 'Wait — did you just book the church van for a snack run?!', 4);
  push('GABRIEL', 'Be brave, Noah. Kindness first!', 3);
  push('DUKE', 'Or steal the van and run forever! Snacks!', 3);
  push('NOAH', 'Okay okay okay — we are NOT doing that. Probably!', 4);
  push('GRACE', 'Seriously?! Everyone is staring!', 3);
  for (let i = 0; i < 6; i++) push('CALEB', `Slow closing scene line ${i} about cleanup duty and folding chairs.`, 4);
  const best = findBestShortSegment(lines);
  assert.ok(best, 'a clip was found');
  assert.ok(best.durationSeconds >= 20 && best.durationSeconds <= 45, `clip is inside the band, got ${best.durationSeconds}s`);
  assert.ok(best.endLineIndex >= 5 && best.endLineIndex <= 9, `clip ends on the punchline cluster, got line ${best.endLineIndex}`);
  assert.ok(best.score >= 40, `punchline window scores high, got ${best.score}`);
  assert.ok(best.speakers.includes('GABRIEL') && best.speakers.includes('DUKE'));
  // A tiny episode shorter than the band still yields its whole runtime.
  const tiny = findBestShortSegment([
    {speaker: 'NOAH', text: 'Hi!', startSeconds: 0, endSeconds: 3},
    {speaker: 'GRACE', text: 'Hey!', startSeconds: 3.4, endSeconds: 6},
  ]);
  assert.equal(tiny.startLineIndex, 0);
  assert.equal(tiny.endLineIndex, 1);
  assert.equal(findBestShortSegment([]), null);
});

test('auto-thumbnail is a true 1280x720 PNG with backdrop, expressive sprites and bold title', async () => {
  const sprite = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a' + '00'.repeat(256), 'hex').toString('base64')}`;
  const svg = buildSitcomThumbnailSvg({
    title: 'Gabriel vs Duke: The Snack Van Scandal!',
    showName: 'THE GOOD SIDE',
    scene: {name: 'Grind Coffee Shop', timeOfDay: 'day'},
    castMembers: [
      {id: 'NOAH', spriteUrl: sprite},
      {id: 'GRACE', talkingWideSprite: sprite},
      {id: 'CALEB', talkingOpenSprite: sprite},
      {id: 'DUKE', spriteUrl: sprite},
    ],
  });
  assert.match(svg, /width="1280" height="720"/);
  assert.match(svg, /Gabriel vs Duke/);
  assert.match(svg, /Grind Coffee Shop/);
  assert.equal((svg.match(/<image href="data:image\/png/g) ?? []).length, 3, 'at most 3 cast sprites are composited');
  const rendered = await renderSitcomThumbnail({
    title: 'Gabriel vs Duke: The Snack Van Scandal!',
    showName: 'THE GOOD SIDE',
    scene: {name: 'Grind Coffee Shop', timeOfDay: 'sunset'},
    cast: [{id: 'NOAH', spriteUrl: sprite}, {id: 'GRACE', talkingWideSprite: sprite}],
  });
  assert.equal(rendered.width, SITCOM_THUMBNAIL_WIDTH);
  assert.equal(rendered.height, SITCOM_THUMBNAIL_HEIGHT);
  assert.equal(rendered.format, 'png');
  assert.equal(rendered.spriteCount, 2);
  assert.deepEqual([...rendered.buffer.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG magic bytes');
  assert.match(rendered.dataUrl, /^data:image\/png;base64,/);
});

test('stage sources carry auto-flip, mouth slots, best-short export and thumbnail save actions', async () => {
  const [video, studio] = await Promise.all([
    readFile(new URL('../src/video/sitcom.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/app/obsidian-studio.jsx', import.meta.url), 'utf8'),
  ]);
  for (const needle of ['mouthSpriteForMember', 'flipScaleAt', 'conversationFacing', 'hasSpriteArt']) {
    assert.ok(video.includes(needle), `render stage includes ${needle}`);
  }
  for (const needle of ['talkingOpenSprite', 'talkingWideSprite', 'Export Best 30s Short (9:16)', 'Save Thumbnail', 'sitcom/thumbnail', 'conversationFacing']) {
    assert.ok(studio.includes(needle), `studio includes ${needle}`);
  }
});
