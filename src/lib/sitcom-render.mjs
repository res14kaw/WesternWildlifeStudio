// Sitcom Studio 2.0 — real 1080p MP4 rendering for THE GOOD SIDE.
//
// Connects the browser studio (src/app/obsidian-studio.jsx) to the existing
// Remotion + FFmpeg pipeline: expressive neural dialogue is synthesized per
// character (Edge neural voices, then natural Windows SAPI/OneCore voices,
// then local Kokoro WAV fallback — src/lib/sitcom-voices.mjs), the animated
// stage is rendered with the
// SitcomEpisode/SitcomShort Remotion compositions (src/video/sitcom.jsx via
// src/video/index.jsx, bundled by the same serveBundle() the wildlife
// renderer uses), and FFmpeg then muxes the soundtrack and stamps the
// Copyright & Anti-Theft Shield MP4 metadata (copyright, artist, episode
// title and a unique episode ID) alongside the burned-in corner watermark
// bug. A ready-to-upload YouTube pack (title, description, chapter
// timestamps, tags, copyright notice, subtitles, thumbnail, receipt) is
// saved next to the finished 1080p MP4 — no manual folder setup anywhere.
import {createHash, randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {copyFile, mkdir, mkdtemp, rename, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {renderMedia, selectComposition} from '@remotion/renderer';
import {balanceProgram, binaries, probe, run} from './media.mjs';
import {chromePath, serveBundle} from './renderer.mjs';
import {withDesktopRenderMedia} from './desktop-render-media.mjs';
import {fileDigest} from './render-checkpoints.mjs';
import {KOKORO_VOICES} from './universal-audio.mjs';
import {backdropCacheKey, generateSitcomBackdrop, SITCOM_BACKDROP_IMAGE_MODEL} from './sitcom-backdrop-art.mjs';
import {
  buildSceneVideoPrompt, generateSceneVideoClip, normalizeRenderMode, resolveGoogleVideoConfig,
} from './veo-video.mjs';
import {lipEnvelopeFromPcm} from './lip-envelope.mjs';
import {composeWorld, canonicalWorldPreset, WORLD_ARCHETYPE_KEYS} from './sitcom-world.mjs';
import {auditSitcomDialogue, pauseAfterLine, repairShowDontTellLine} from './sitcom-dialogue.mjs';
import {deriveStageAction, expressionForEmotion, hasSpriteArt, parseBeatTag, parseSceneHeader, sanitizeBeatEmotion, sanitizeEyeLineTarget, sanitizeStagePose} from './sitcom-action.mjs';
import {keySpritePixels} from './sprite-key.mjs';
import {edgeProfileForCast, edgeVoiceForCast, sanitizeEdgeVoice, sapiProfileForCast, sapiVoiceForCast} from './sitcom-voice-catalog.mjs';
import {synthesizeSitcomLines} from './sitcom-voices.mjs';
import {canonicalCastIdForTag} from './good-side.mjs';

export {GOOD_SIDE_ROSTER, GOOD_SIDE_CAST_IDS, CANON_CAST_IDS, PROPOSED_CAST_IDS, PROPOSED_CAST_STATUS, parseCreateEpisodeCommand, isCreateEpisodeCommand, validateContinuity, buildCreateEpisodePlan, buildCreateEpisodeScreenplay, buildStoryboard} from './good-side.mjs';

export {normalizeRenderMode};
export {composeWorld, canonicalWorldPreset} from './sitcom-world.mjs';
export {auditDialogueLine, auditSitcomDialogue, pauseAfterLine, repairShowDontTellLine, SHOW_DONT_TELL_RULES} from './sitcom-dialogue.mjs';
export {deriveStageAction, sanitizeStagePose, sanitizeBeatEmotion, sanitizeEyeLineTarget, expressionForEmotion, parseBeatTag, STAGE_POSES, BEAT_EMOTIONS, EYE_LINE_TARGETS, facingToward, conversationFacing, flipScaleAt, mouthSpriteForMember, hasSpriteArt, TALKING_WIDE_LIP_THRESHOLD} from './sitcom-action.mjs';
export {EDGE_VOICES, CAST_EDGE_VOICES, CAST_SAPI_VOICES, sapiProfileForCast, sapiProfileForLine, sapiVoiceForCast} from './sitcom-voice-catalog.mjs';
export {blinkAmount, fallbackLip, lipAmplitudeAt, lipEnvelopeFromPcm} from './lip-envelope.mjs';

export const SITCOM_FPS = 30;
export const SITCOM_FORMATS = Object.freeze({
  episode: Object.freeze({key: 'episode', label: 'Main Episode', width: 1920, height: 1080, compositionId: 'SitcomEpisode', targetSeconds: 360, sceneCount: Object.freeze([6, 8])}),
  short: Object.freeze({key: 'short', label: 'Comedy Sketch / Short', width: 1080, height: 1920, compositionId: 'SitcomShort', targetSeconds: 60, sceneCount: Object.freeze([1, 2])}),
  news: Object.freeze({key: 'news', label: 'New Hope Evening News', width: 1920, height: 1080, compositionId: 'SitcomEpisode', targetSeconds: 180, sceneCount: Object.freeze([2, 4])}),
});
// Widescreen default: absent/unknown formats are Main Episodes at
// 1920×1080 (16:9) so every episode preview and render lays the full cast
// across a wide set. The vertical Short master is reached only by an
// explicit 'short' format or an enabled best-short clip.
export const WIDESCREEN_WIDTH = 1920;
export const WIDESCREEN_HEIGHT = 1080;
export const DEFAULT_SITCOM_FORMAT = 'episode';
const WIDESCREEN_FORMAT_ALIASES = new Set(['16:9', '1920x1080', '1920×1080', 'widescreen', 'wide', 'horizontal', 'landscape', 'main', 'main-episode', 'full-episode']);
export function normalizeSitcomFormat(value) {
  if (SITCOM_FORMATS[value]) return value;
  const raw = String(value ?? '').trim().toLowerCase();
  if (WIDESCREEN_FORMAT_ALIASES.has(raw)) return 'episode';
  if (raw === '9:16' || raw === 'vertical' || raw === 'portrait') return 'short';
  return DEFAULT_SITCOM_FORMAT;
}
// A main episode is a 6-minute, 6–8-scene sitcom: ~45–60s per location cut.
export const EPISODE_TARGET_SECONDS = 360;
export const EPISODE_SCENE_COUNT = Object.freeze([6, 8]);
// Seconds of screen time each location cut aims for when a target runtime is
// divided into scenes (360s ÷ 7 scenes ≈ 51s — comfortably inside 45–60s).
export const EPISODE_SECONDS_PER_SCENE = 52;
// How long a clean sitcom establishing location card holds at a scene change.
export const SCENE_LOCATION_CARD_SECONDS = 2;
// TV sitcom audio bed + scene-transition stingers (Batch 2): a gentle
// procedural music loop ducks under dialogue (sidechain) while short
// guitar/synth stingers punch between scenes.
export const SITCOM_MUSIC_BED_LOOP_SECONDS = 16;
export const SITCOM_STINGER_SECONDS = 1.4;
export const SITCOM_STINGER_VARIANTS = 3;
// 1-click 9:16 YouTube Shorts clipper band: extract the highest-punchline
// 25–40s window (hard band 20–45s, target 30s) and render it vertical.
export const BEST_SHORT_MIN_SECONDS = 20;
export const BEST_SHORT_MAX_SECONDS = 45;
export const BEST_SHORT_TARGET_SECONDS = 30;
// Auto-thumbnail master (standard YouTube 16:9).
export const SITCOM_THUMBNAIL_WIDTH = 1280;
export const SITCOM_THUMBNAIL_HEIGHT = 720;

// Duration scaling for a format: break the target runtime into the format's
// scene band at ~52s per location. A 6-minute (360s) main episode therefore
// plans 7 scenes (range 6–8) of ~51s each; a 60s short plans 1–2; the
// 3-minute evening news plans 3 of its 2–4. An explicit sceneCount is honored
// but always clamped into the format's band, and an explicit targetSeconds
// (a custom runtime) rescales the same way.
export function episodePacingFor({format = 'episode', targetSeconds, sceneCount} = {}) {
  const fmt = normalizeSitcomFormat(format);
  const spec = SITCOM_FORMATS[fmt];
  const target = clamp(Math.round(Number(targetSeconds) || spec.targetSeconds), 15, 7200);
  const [minScenes, maxScenes] = spec.sceneCount;
  const wanted = Number.isFinite(Number(sceneCount)) && Number(sceneCount) > 0
    ? Math.round(Number(sceneCount))
    : Math.round(target / EPISODE_SECONDS_PER_SCENE);
  const scenes = clamp(wanted, minScenes, maxScenes);
  const secondsPerScene = Number((target / scenes).toFixed(1));
  return {
    format: fmt,
    targetSeconds: target,
    sceneCount: scenes,
    minScenes,
    maxScenes,
    secondsPerScene,
    secondsPerSceneRange: Object.freeze([45, 60]),
    framesPerScene: Math.round((target / scenes) * SITCOM_FPS),
  };
}

// Measure a locked timeline against its format pacing: how many location
// cuts it actually contains, how long each one runs, and whether both land
// in the format's band (6–8 scenes / ~45–60s for a main episode). Recorded
// on the render receipt so a 6-minute episode is auditable, not implied.
export function assessEpisodePacing(segments = [], format = 'episode') {
  const pacing = episodePacingFor({format});
  const durations = (segments ?? []).map((segment) => {
    const fromSeconds = Number(segment?.endSeconds) - Number(segment?.startSeconds);
    if (Number.isFinite(fromSeconds) && fromSeconds > 0) return Number(fromSeconds.toFixed(3));
    const fromFrames = ((Number(segment?.endFrame) || 0) - (Number(segment?.startFrame) || 0)) / SITCOM_FPS;
    return Number(Math.max(0, fromFrames).toFixed(3));
  });
  const totalSeconds = Number(durations.reduce((sum, d) => sum + d, 0).toFixed(3));
  return {
    ...pacing,
    actualSeconds: totalSeconds,
    actualSceneCount: durations.length,
    secondsPerSceneActual: durations,
    averageSecondsPerScene: durations.length ? Number((totalSeconds / durations.length).toFixed(1)) : 0,
    withinSceneRange: durations.length >= pacing.minScenes && durations.length <= pacing.maxScenes,
    withinSceneSeconds: durations.every((d) => d >= 40 && d <= 65),
  };
}

const VOICE_IDS = new Set(KOKORO_VOICES.map((voice) => voice.id));
// Younger teen voices: the teen cast speaks at 1.15x tempo (Kokoro rate +15)
// with a +2-semitone pitch lift (2^(2/12) ≈ 1.12, applied by the FFmpeg
// asetrate/atempo pitch shift below). Pastor Mike (and Duke/Deacon) keep
// their warm adult settings untouched.
export const TEEN_VOICE_CAST_IDS = Object.freeze(['NOAH', 'GRACE', 'CALEB', 'GABRIEL']);
// Legacy pre-roster Ezekiel keeps the teen profile in payload normalization
// so saved Season 1 scripts still play young; he is not official cast.
const LEGACY_TEEN_VOICE_CAST_IDS = new Set(['EZEKIEL']);
export const TEEN_VOICE_PROFILE = Object.freeze({speed: 15, pitch: 1.12, tempo: 1.15, semitones: 2});
// Render modes: Google AI Motion generates one MP4 clip per scene segment
// (Gemini Omni / Vertex Veo 3.1, see src/lib/veo-video.mjs) which is chained
// through the same Remotion composition; Fast 2D Stage is the clean local
// Remotion stage and the automatic fallback whenever Google AI is offline,
// unconfigured or out of quota.
export const RENDER_MODE_GOOGLE_AI_MOTION = 'google-ai-motion';
export const RENDER_MODE_FAST_2D = 'fast-2d';
export const GOOGLE_AI_RENDER_MODE = RENDER_MODE_GOOGLE_AI_MOTION;
export const FAST_2D_RENDER_MODE = RENDER_MODE_FAST_2D;
const TEEN_VOICE_ID_SET = new Set(TEEN_VOICE_CAST_IDS);
export function isTeenVoiceCast(id) {
  return TEEN_VOICE_ID_SET.has(String(id ?? '').toUpperCase());
}
// Infinite world: canonical keys are the composer's archetypes
// (src/lib/sitcom-world.mjs). Any other preset/scene text infers an archetype
// from its keywords — there is no closed shortlist anymore; unknown places
// compose a novel layered set and keep 'custom' only as the archetype name.
const BACKDROP_KEYS = new Set(WORLD_ARCHETYPE_KEYS);
const BACKDROP_ALIASES = {
  grindCoffee: 'cafe', grindCoffeeShop: 'cafe', coffee: 'cafe', coffeeShop: 'cafe',
  highSchoolHallway: 'hallway', schoolHallway: 'hallway',
  noahsBedroom: 'bedroom', noahBedroom: 'bedroom',
  mainStreet: 'townSquare', townsquare: 'townSquare', town: 'townSquare', bigCity: 'street',
  restaurant: 'dinerBooth', diner: 'dinerBooth', roadsideDiner: 'dinerBooth',
  highSchool: 'school', nationalPark: 'campground', boardwalk: 'beach', courthouse: 'townSquare',
};
export function canonicalBackdropPreset(value, hintText = '') {
  const raw = String(value ?? '').trim();
  if (BACKDROP_ALIASES[raw]) return BACKDROP_ALIASES[raw];
  if (BACKDROP_KEYS.has(raw) && raw !== 'custom') return raw;
  return canonicalWorldPreset(raw, hintText);
}
const CAMERA_KEYS = new Set([
  'wide', 'wide-establishing', 'medium', 'medium-two-shot', 'close-up',
  'over-shoulder', 'aerial', 'dramatic-zoom', 'gabriel-duke-split',
]);
const EXPRESSION_KEYS = new Set(['default', 'talking', 'shocked', 'smug', 'frustrated']);
const WEATHER_KEYS = new Set(['clear', 'sunny', 'rain', 'snow', 'night', 'sunset', 'fog']);
// Valid data:image/... URIs are first-class render media: uploaded base64
// cast sprites (png/jpeg/webp/gif/avif/bmp) and procedural SVG painted
// backgrounds (base64 or percent-encoded utf8 svg). They are materialized
// into local files under public/cache/sitcom-runtime/<episode>/ before the
// desktop render-media validation runs, so a data URI never reaches the
// validator (and a materialized .svg/.gif plate validates instead of
// failing with "needs a verified local media file in the project cache").
export const MAX_DATA_IMAGE_CHARS = 12000000;
const DATA_IMAGE = /^data:image\/(png|jpeg|jpg|webp|gif|avif|bmp|svg\+xml);base64,([\s\S]+)$/i;
const DATA_SVG_TEXT_IMAGE = /^data:image\/svg\+xml(?:;[^;,]*)?,([\s\S]+)$/i;
const MAX_IMAGE_CHARS = MAX_DATA_IMAGE_CHARS;
const DATA_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'webp', 'gif', 'avif', 'bmp', 'svg']);
const DATA_IMAGE_MIME_BY_EXT = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
// Explicitly calibrated sprite face anchor (percent 0–100, or 0–1 fraction); null when absent — never guessed.
const sanitizeFaceAnchor = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  if (v > 0 && v <= 1) return Math.round(v * 1000) / 10;
  if (v > 1 && v <= 100) return Math.round(v * 10) / 10;
  return null;
};
const cleanLine = (value, max) => String(value ?? '').replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (value) => cleanLine(value, 80).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '') || 'episode';

export function formatTimestamp(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function srtTimecode(seconds) {
  const ms = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

// Same [SPEAKER] script grammar the live stage uses, plus TITLE:/SCENE
// headings so the render can switch backdrops exactly where the script does.
export function parseSitcomScript(text) {
  let title = '';
  const blocks = [];
  let current = {heading: 'Opening', sceneName: '', dialogue: []};
  blocks.push(current);
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const titleMatch = /^TITLE:\s*(.+)$/i.exec(line);
    if (titleMatch && !title) { title = titleMatch[1].trim().slice(0, 160); continue; }
    const sceneHeader = parseSceneHeader(line);
    if (sceneHeader) {
      current = {heading: line, sceneName: sceneHeader.location, sceneTime: sceneHeader.time, sceneFraming: sceneHeader.framing, dialogue: []};
      blocks.push(current);
      continue;
    }
    if (/^(SCENE\s*\d*\s*:|INT\.|EXT\.)/i.test(line) && !/^\[/.test(line)) {
      const sceneName = line.replace(/^SCENE\s*\d*\s*:\s*/i, '').replace(/^(INT\.|EXT\.)\s*/i, '').split(' - ')[0].trim();
      current = {heading: line, sceneName, dialogue: []};
      blocks.push(current);
      continue;
    }
    const match = /^\[([^\]]+)\]\s*(.+)$/.exec(line);
    if (match) {
      // Speaker tag may carry per-beat blocking metadata
      // ([NOAH pose=sitting prop="Coffee cup" emotion=nervous eyeLine=GRACE]);
      // parseBeatTag strips it from the spoken text and sanitizes each field,
      // and legacy plain [SPEAKER] tags keep working with empty metadata.
      const tag = parseBeatTag(match[1]);
      if (tag) {
        current.dialogue.push({
          // Official-roster tag canonicalization: [Kevin] -> KEV,
          // [Pastor Mike] -> PASTORMIKE, [Miles] -> MILES, etc.
          speaker: canonicalCastIdForTag(tag.speaker),
          text: match[2].trim().slice(0, 500),
          pose: tag.pose,
          prop: tag.prop,
          emotion: tag.emotion,
          eyeLineTarget: tag.eyeLineTarget,
        });
      }
    }
  }
  const cleaned = blocks.filter((b) => b.heading !== 'Opening' || b.dialogue.length);
  return {
    title,
    blocks: cleaned,
    dialogue: cleaned.flatMap((b) => b.dialogue.map((d) => ({...d, sceneName: b.sceneName, heading: b.heading, sceneTime: b.sceneTime ?? '', sceneFraming: b.sceneFraming ?? ''}))),
  };
}

// Cinematic camera cutting, one shot per dialogue beat: every scene opens
// on a Wide Establishing Shot, then the camera alternates between a Medium
// Two-Shot (speaker + scene partner, shoulders beside Noah) and a Close-Up
// on the active speaker. Pure and exportable so the live stage, the AI
// Director and the tests all cut the episode the same way.
export function shotForDialogueBeat({indexInScene = 0, speaker = '', previousSpeaker = null, presentCount = 1} = {}) {
  const spk = String(speaker ?? '').toUpperCase();
  const prev = previousSpeaker ? String(previousSpeaker).toUpperCase() : null;
  if (indexInScene <= 0) return 'wide-establishing';
  if (!spk || spk === 'NARRATOR') return presentCount > 1 ? 'medium-two-shot' : 'wide-establishing';
  const isShoulder = spk === 'GABRIEL' || spk === 'DUKE';
  if (isShoulder && (prev === 'NOAH' || prev === 'GABRIEL' || prev === 'DUKE')) return 'medium-two-shot';
  if (presentCount <= 1) return 'close-up';
  return indexInScene % 2 === 1 ? 'medium-two-shot' : 'close-up';
}

// Scene-accurate casting for one segment: only the characters who actually
// speak in this scene block are on stage (plus Noah as the shoulder anchor
// and Gabriel/Duke popping in beside him), never the whole cast in a lineup.
export function presentCastIdsForSegment(segmentLines = [], scene = null, castIds = []) {
  const castSet = new Set(castIds.map((id) => String(id).toUpperCase()));
  const speakers = [...new Set((segmentLines ?? [])
    .map((line) => String(line?.speaker ?? '').toUpperCase())
    .filter((id) => id && id !== 'NARRATOR' && castSet.has(id)))];
  const present = [...speakers];
  const placed = (scene?.placements ?? []).map((p) => String(p?.castId ?? '').toUpperCase());
  if ((present.includes('GABRIEL') || present.includes('DUKE')) && castSet.has('NOAH') && !present.includes('NOAH')) {
    present.unshift('NOAH');
  }
  for (const id of [scene?.shoulderLeftId, scene?.shoulderRightId]) {
    const shoulderId = String(id ?? '').toUpperCase();
    if (shoulderId && castSet.has(shoulderId) && present.includes('NOAH') && !present.includes(shoulderId)) present.push(shoulderId);
  }
  if (!present.length && placed.length) return placed.filter((id) => castSet.has(id));
  return present;
}

// One Google AI video job per timeline segment (scene): the scene object,
// only the cast actually present in that segment (their portrait/sprite
// images become the character-consistency references), the segment's
// dialogue beats, and the ready-made stylized-animation prompt. The render
// generates these clips, stitches each one to its segment's exact frame
// span with FFmpeg, and chains them through the Remotion composition;
// any failed clip drops the whole episode back to the Fast 2D Stage.
export function buildGoogleAiClipJobs(project = {}, segments = [], lines = []) {
  const cast = Array.isArray(project.cast) ? project.cast : [];
  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  const castIds = cast.map((m) => m.id);
  return (segments ?? []).map((segment, index) => {
    const scene = scenes.find((s) => s.id === segment.sceneId) ??
      scenes.find((s) => s.name === segment.sceneName) ?? scenes[0] ?? null;
    const segmentLines = (lines ?? []).filter((l) =>
      (segment.startFrame === undefined || (l.startFrame ?? 0) >= segment.startFrame) &&
      (segment.endFrame === undefined || (l.startFrame ?? 0) < segment.endFrame));
    const presentIds = segment.castIds?.length
      ? segment.castIds
      : presentCastIdsForSegment(segmentLines, scene, castIds);
    const presentSet = new Set(presentIds.map((id) => String(id).toUpperCase()));
    const presentCast = cast.filter((m) => presentSet.has(String(m.id).toUpperCase()));
    const durationSeconds = segment.endSeconds !== undefined && segment.startSeconds !== undefined
      ? Math.max(0.5, Number(segment.endSeconds) - Number(segment.startSeconds))
      : Math.max(0.5, ((segment.endFrame ?? 0) - (segment.startFrame ?? 0)) / SITCOM_FPS);
    return {
      index,
      sceneId: scene?.id ?? segment.sceneId ?? '',
      sceneName: scene?.name ?? segment.sceneName ?? `Scene ${index + 1}`,
      scene,
      segment,
      castIds: presentIds,
      cast: presentCast,
      lines: segmentLines,
      speakers: [...new Set(segmentLines.map((l) => String(l?.speaker ?? '').toUpperCase()).filter(Boolean))],
      durationSeconds: Number(durationSeconds.toFixed(3)),
      prompt: buildSceneVideoPrompt(scene, {
        cast: project.cast, castIds: presentIds, lines: segmentLines, segment,
        format: project.format, durationSeconds: Math.min(8, durationSeconds),
      }),
    };
  });
}
export const buildAiSceneClipJobs = buildGoogleAiClipJobs;
export const buildGoogleAiVideoJobs = buildGoogleAiClipJobs;
export const buildAiVideoClipJobs = buildGoogleAiClipJobs;

// Lay synthesized line durations onto the 30fps timeline with an expressive
// breath of silence between lines, and group consecutive lines into scene
// segments. gapSeconds may be a number, a per-line array, or a
// (line, nextLine, index) => seconds function (the renderer's pacing comes
// from pauseAfterLine in sitcom-dialogue.mjs).
export function buildSitcomTimings(dialogue, durationsSeconds, {fps = SITCOM_FPS, gapSeconds = 0.4} = {}) {
  const gapFor = (index) => {
    const raw = typeof gapSeconds === 'function'
      ? gapSeconds(dialogue[index], dialogue[index + 1] ?? null, index)
      : Array.isArray(gapSeconds) ? gapSeconds[index] : gapSeconds;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, n) : 0.4;
  };
  const lines = [];
  let cursor = 0;
  // Speakers per contiguous scene run drive the per-beat camera shot.
  const runSpeakers = dialogue.map((entry, index) => {
    const key = entry?.sceneName || '';
    const run = [entry];
    for (let j = index + 1; j < dialogue.length && (dialogue[j]?.sceneName || '') === key; j++) run.push(dialogue[j]);
    for (let j = index - 1; j >= 0 && (dialogue[j]?.sceneName || '') === key; j--) run.unshift(dialogue[j]);
    return [...new Set(run.map((e) => String(e?.speaker ?? '').toUpperCase()).filter(Boolean))];
  });
  let lastSceneKey = null;
  let runCounter = 0;
  dialogue.forEach((entry, index) => {
    const duration = Math.max(0.2, Number(durationsSeconds?.[index]) || 1.5);
    const startSeconds = cursor;
    const endSeconds = cursor + duration;
    const sceneKey = entry?.sceneName || '';
    if (sceneKey !== lastSceneKey) { runCounter = 0; lastSceneKey = sceneKey; }
    const indexInScene = runCounter;
    runCounter++;
    const presentCount = Math.max(1, runSpeakers[index].filter((id) => id !== 'NARRATOR').length);
    lines.push({
      ...entry,
      startSeconds: Number(startSeconds.toFixed(3)),
      endSeconds: Number(endSeconds.toFixed(3)),
      durationSeconds: Number(duration.toFixed(3)),
      startFrame: Math.round(startSeconds * fps),
      endFrame: Math.max(Math.round(startSeconds * fps) + 1, Math.round(endSeconds * fps)),
      indexInScene,
      shot: indexInScene === 0 && ['wide-establishing', 'medium-two-shot', 'close-up'].includes(entry?.sceneFraming)
        ? entry.sceneFraming
        : shotForDialogueBeat({indexInScene, speaker: entry?.speaker, previousSpeaker: dialogue[index - 1]?.speaker ?? null, presentCount}),
    });
    cursor = endSeconds + gapFor(index);
  });
  const totalSeconds = lines.length ? lines.at(-1).endSeconds : 0;
  const segments = [];
  for (const line of lines) {
    const key = line.sceneName || '';
    const last = segments.at(-1);
    if (last && last.sceneName === key) {
      last.endFrame = line.endFrame;
      last.endSeconds = line.endSeconds;
    } else {
      segments.push({
        sceneName: key,
        startFrame: segments.length ? segments.at(-1).endFrame : 0,
        endFrame: line.endFrame,
        startSeconds: segments.length ? segments.at(-1).endSeconds : 0,
        endSeconds: line.endSeconds,
      });
    }
  }
  // Segments must tile the whole timeline without gaps (scene switches land
  // on the first frame of the next spoken line).
  segments.forEach((segment, i) => {
    segment.startFrame = i === 0 ? 0 : segments[i - 1].endFrame;
    if (i > 0) segment.startSeconds = segment.startFrame / fps;
  });
  return {lines, segments, totalSeconds, totalFrames: Math.max(1, Math.round(totalSeconds * fps))};
}

export function buildYouTubePack({title, format = 'episode', segments = [], episodeId = '', copyrightHolder = 'Western Wildlife Studio', year = new Date().getFullYear()} = {}) {
  const cleanTitle = cleanLine(title, 100) || 'THE GOOD SIDE — New Hope Episode';
  const youtubeTitle = (cleanTitle.includes('GOOD SIDE') ? cleanTitle : `${cleanTitle} | THE GOOD SIDE`).slice(0, 100);
  const chapters = (segments ?? []).filter((s, i, arr) => s && (i === 0 || s.sceneName !== arr[i - 1]?.sceneName))
    .map((s, i) => ({startSeconds: Math.round(Number(s.startSeconds) || 0), label: cleanLine(s.sceneName, 80) || `Part ${i + 1}`}));
  if (!chapters.length) chapters.push({startSeconds: 0, label: cleanTitle});
  chapters[0].startSeconds = 0;
  const copyrightNotice = `© ${year} ${cleanLine(copyrightHolder, 80) || 'Western Wildlife Studio'}. All rights reserved. THE GOOD SIDE and all characters, artwork and dialogue in this video are original works protected by copyright. Unauthorized copying, redistribution or re-upload is prohibited.`;
  const formatLine = format === 'short'
    ? 'A 9:16 comedy sketch short from THE GOOD SIDE — New Hope’s favorite animated teens, their church dog, and one very opinionated shoulder angel (and devil).'
    : format === 'news'
      ? 'Welcome to the New Hope Evening News — Pastor Mike, Grace, Caleb, Noah and friends bring you the day in New Hope: weather, school news, and responsibly sourced gossip.'
      : 'A THE GOOD SIDE main episode from New Hope: Noah the overthinker, Grace the sarcastic realist, Caleb the walking disaster, Ezekiel and his whiteboard, Pastor Mike, Deacon the church dog — plus Gabriel and Duke arguing on Noah’s shoulders.';
  const description = [
    youtubeTitle,
    '',
    formatLine,
    '',
    'Chapters:',
    ...chapters.map((c) => `${formatTimestamp(c.startSeconds)} ${c.label}`),
    '',
    copyrightNotice,
    '',
    'Voices: expressive neural text-to-speech (Edge neural voices per character, natural Windows voices, then local Kokoro WAV fallback). Animation: Western Wildlife Studio 2.0 · Sitcom Studio infinite-world stage. Made locally with NO manual folder setup.',
    episodeId ? `\nEpisode ID: ${episodeId}` : '',
  ].join('\n').trim() + '\n';
  const tags = ['THE GOOD SIDE', 'Western Wildlife Studio', 'New Hope', 'cartoon sitcom', 'animated comedy', 'youth group', 'Gabriel vs Duke', 'shoulder angel', ...(format === 'short' ? ['shorts', '9:16', 'funny sketch'] : []), ...(format === 'news' ? ['evening news', 'fake news'] : [])];
  return {title: youtubeTitle, description, chapters, copyrightNotice, tags};
}

// ---------------------------------------------------------------------------
// Stage 1 — Hand-Painted 2D Theatrical Scene Backgrounds.
//
// Every scene in an episode (coffee shop, pine woods, moving car interior,
// school hallway, restaurant booth, church sanctuary, living room, bedroom,
// or any custom location a script names) gets its OWN 1920x1080 painted
// background before the render. The living stage in src/video/sitcom.jsx
// composites the cast over this empty set with a subtle cinematic pan/zoom,
// so the painting must contain zero people/characters.
// ---------------------------------------------------------------------------
export const PAINTED_BACKGROUND_WIDTH = WIDESCREEN_WIDTH;
export const PAINTED_BACKGROUND_HEIGHT = WIDESCREEN_HEIGHT;
export const PAINTED_BACKGROUND_PROMPT_STYLE = 'hand-painted 2D theatrical animated film background art, rich painterly lighting, detailed environment, empty background set with zero people or characters';
const PAINTED_TIME_PHRASES = [
  [/night|midnight|evening stars/i, 'under cozy theatrical night lighting with warm practical lamps glowing'],
  [/sunset|dusk|golden hour/i, 'in rich golden-hour sunset light with long painterly shadows'],
  [/neon/i, 'under colorful neon theatrical evening light'],
  [/morning|sunrise/i, 'in fresh morning light with soft golden window beams'],
  [/evening/i, 'in warm theatrical evening light'],
  [/rain/i, 'in moody rain-slicked theatrical light'],
  [/snow/i, 'in soft snowy theatrical daylight'],
  [/fog|mist/i, 'in misty theatrical dawn light'],
  [/day|sunny|bright|afternoon/i, 'in bright warm daylight with rich painterly sunlight'],
];

function paintedCleanText(value, max = 300) {
  return cleanLine(value, max).replace(/\s+/g, ' ').trim();
}

export function paintedLocationText(location, scene = null) {
  const parts = [];
  const visit = (value, depth = 0) => {
    if (value == null || depth > 4) return;
    if (typeof value === 'string') { parts.push(value); return; }
    if (Array.isArray(value)) { value.forEach((entry) => visit(entry, depth + 1)); return; }
    if (typeof value === 'object') {
      visit(value.customPlace, depth + 1);
      visit(value.locationText, depth + 1);
      visit(value.backdropPrompt, depth + 1);
      visit(value.name, depth + 1);
      const cityLine = [value.city, value.state, value.country, value.settingLabel].filter(Boolean).join(', ');
      if (cityLine) parts.push(cityLine);
      visit(value.world?.label, depth + 1);
      visit(value.label, depth + 1);
      visit(value.location, depth + 1);
    }
  };
  visit(location);
  visit(scene);
  const seen = new Set();
  const unique = parts.map((part) => paintedCleanText(part, 160)).filter((part) => {
    const key = part.toLowerCase();
    if (!part || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.join(' — ').slice(0, 320) || 'a warm small-town theatrical set';
}

function paintedTimePhrase(timeOfDay) {
  const raw = paintedCleanText(timeOfDay, 60);
  for (const [pattern, phrase] of PAINTED_TIME_PHRASES) {
    if (pattern.test(raw)) return phrase;
  }
  return raw ? `in ${raw} light` : 'in bright warm daylight with rich painterly sunlight';
}

export function paintedBackgroundSeed({location = '', timeOfDay = 'day', mood = '', sceneIndex = 0, seed} = {}) {
  if (seed !== undefined && seed !== null && seed !== '' && Number.isFinite(Number(seed))) {
    return Math.abs(Math.trunc(Number(seed))) % 1000000000;
  }
  const material = [paintedLocationText(location), String(timeOfDay ?? 'day'), String(mood ?? ''), `scene-${Math.max(0, Math.trunc(Number(sceneIndex) || 0))}`].join('|');
  return Number.parseInt(createHash('sha256').update(material).digest('hex').slice(0, 8), 16) % 1000000000;
}
export const paintedSeedFor = paintedBackgroundSeed;

export function buildPaintedBackgroundPrompt({location = '', timeOfDay = 'day', mood = '', scene = null, sceneIndex = 0} = {}) {
  const place = paintedLocationText(location, scene);
  const moodText = paintedCleanText(mood, 120);
  void sceneIndex;
  return [
    `${place}, ${paintedTimePhrase(timeOfDay)}${moodText ? `, ${moodText} mood` : ', warm cheerful animated-sitcom mood'}.`,
    PAINTED_BACKGROUND_PROMPT_STYLE + '.',
    'Wide 16:9 theatrical establishing background plate, layered foreground, midground and background set dressing, rich texture and depth, a clear empty floor area in the lower centre where animated characters will be composited, no text, no signs, no logos, no watermark.',
  ].join(' ').replace(/\s+/g, ' ').trim();
}
export const paintedBackgroundPrompt = buildPaintedBackgroundPrompt;
export const buildScenePaintedBackgroundPrompt = buildPaintedBackgroundPrompt;

function escapeXmlText(value) {
  return String(value ?? '').replace(/[<>&"']/g, (ch) => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[ch]));
}

function paintedRand(seed) {
  let state = (Math.abs(Math.trunc(Number(seed) || 1)) % 2147483646) + 1;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

// High-detail local procedural painterly fallback: a deterministic seeded
// 1920x1080 SVG painting (gradient wash, layered silhouettes, location
// motifs, brush-stroke texture, light beams and a vignette) used whenever
// Pollinations is offline or rate-limited, so a render never stalls on art.
export function proceduralPainterlyBackgroundSvg({location = '', timeOfDay = 'day', mood = '', scene = null, sceneIndex = 0, seed} = {}) {
  const place = paintedLocationText(location, scene);
  const resolvedSeed = paintedBackgroundSeed({location: place, timeOfDay, mood, sceneIndex, seed});
  const rand = paintedRand(resolvedSeed + Math.max(0, Number(sceneIndex) || 0) * 7919);
  const lower = place.toLowerCase();
  const timeRaw = String(timeOfDay ?? 'day').toLowerCase();
  const isNight = /night|midnight/.test(timeRaw);
  const isSunset = /sunset|dusk|golden/.test(timeRaw);
  const isNeon = /neon/.test(timeRaw);
  const palette = isNight
    ? {top: '#141A3D', bot: '#3A3260', floor: '#4A3A28', accent: '#F5C542', mid: '#2C3558'}
    : isSunset
      ? {top: '#7C4A8C', bot: '#F6A96B', floor: '#7A5638', accent: '#FFD75E', mid: '#8C5A54'}
      : isNeon
        ? {top: '#1B1035', bot: '#4A2B6B', floor: '#33254A', accent: '#F472B6', mid: '#34265E'}
        : {top: '#8FC7EE', bot: '#FDEBD2', floor: '#A9713F', accent: '#E4572E', mid: '#7FA8B8'};
  const ink = '#1F2430';
  const kind = /car|vehicle|driving|windshield|back ?seat|passenger/.test(lower) ? 'car'
    : /church|sanctuary|chapel|pew/.test(lower) ? 'church'
    : /coffee|caf[eé]|espresso|bakery/.test(lower) ? 'cafe'
    : /diner|restaurant|booth/.test(lower) ? 'diner'
    : /school|hallway|corridor|locker|classroom/.test(lower) ? 'school'
    : /bedroom|\bbed\b/.test(lower) ? 'bedroom'
    : /living room|sofa|couch/.test(lower) ? 'living'
    : /woods|forest|pine|campground|campsite|tent|park|trail/.test(lower) ? 'woods'
    : /beach|boardwalk|ocean|sea/.test(lower) ? 'beach'
    : /kitchen/.test(lower) ? 'kitchen'
    : 'town';
  const motif = (name) => {
    switch (name) {
      case 'car': return `<polygon points="0,700 1920,700 1920,1080 0,1080" fill="#3A3F4A"/><polygon points="760,700 1160,700 1400,1080 520,1080" fill="#4A505E"/><path d="M0 760 Q960 660 1920 760 L1920 1080 L0 1080Z" fill="#26303E" opacity="0.92"/><circle cx="960" cy="920" r="105" fill="none" stroke="${ink}" stroke-width="22"/><rect x="700" y="650" width="520" height="120" rx="30" fill="#BFE3F2" stroke="${ink}" stroke-width="10" opacity="0.9"/><g fill="#2F6B33">${[80, 420, 1420, 1720].map((x) => `<polygon points="${x},700 ${x + 70},540 ${x + 140},700"/>`).join('')}</g>`;
      case 'church': return `<g stroke="${ink}" stroke-width="9">${[360, 960, 1560].map((x, i) => `<path d="M${x - 110} 520 L${x - 110} 280 Q${x} 150 ${x + 110} 280 L${x + 110} 520Z" fill="${['#7FB2E5', '#F28B82', '#F5C542'][i]}" opacity="0.88"/>`).join('')}</g><g fill="#8A5A33" stroke="${ink}" stroke-width="9">${[0, 1].map((row) => [120, 1080].map((x) => `<rect x="${x}" y="${650 + row * 130}" width="720" height="44"/><rect x="${x}" y="${712 + row * 130}" width="720" height="36"/>`).join('')).join('')}</g><g stroke="${ink}" stroke-width="12" stroke-linecap="round"><line x1="960" y1="250" x2="960" y2="430"/><line x1="880" y1="320" x2="1040" y2="320"/></g>`;
      case 'cafe':
      case 'diner': return `<g stroke="${ink}" stroke-width="9"><rect x="220" y="250" width="520" height="300" rx="18" fill="#2F5D46"/><rect x="1180" y="250" width="520" height="300" rx="18" fill="#2F5D46"/></g><g stroke="#FFF7E6" stroke-width="10" stroke-linecap="round"><line x1="280" y1="340" x2="680" y2="340"/><line x1="280" y1="410" x2="620" y2="410"/><line x1="1240" y1="340" x2="1640" y2="340"/><line x1="1240" y1="410" x2="1580" y2="410"/></g><g fill="#F5C542" stroke="${ink}" stroke-width="8">${[420, 960, 1500].map((x) => `<polygon points="${x - 80},120 ${x + 80},120 ${x + 45},230 ${x - 45},230"/>`).join('')}</g><g stroke="${ink}" stroke-width="10"><rect x="360" y="620" width="1200" height="130" fill="#7C4A21"/><rect x="320" y="590" width="1280" height="42" fill="#A9713F"/></g>`;
      case 'school': return `<g stroke="${ink}" stroke-width="9">${[0, 1, 2, 3].map((i) => `<rect x="${110 + i * 170}" y="300" width="140" height="430" fill="${i % 2 ? '#2F7D8C' : '#B5533C'}"/><rect x="${1130 + i * 170}" y="300" width="140" height="430" fill="${i % 2 ? '#B5533C' : '#2F7D8C'}"/>`).join('')}</g><g stroke="${ink}" stroke-width="10"><rect x="800" y="300" width="160" height="430" fill="#8A5A33"/><rect x="970" y="300" width="160" height="430" fill="#8A5A33"/></g><polygon points="110,1080 810,730 1110,730 1810,1080" fill="#E4C98C" opacity="0.55"/>`;
      case 'bedroom': return `<g stroke="${ink}" stroke-width="9"><rect x="140" y="170" width="520" height="520" fill="#7FB2E5"/><line x1="400" y1="170" x2="400" y2="690"/><rect x="1320" y="210" width="300" height="220" fill="#FFF7E6"/><circle cx="1470" cy="300" r="55" fill="#F59E0B"/></g><g stroke="${ink}" stroke-width="9"><rect x="760" y="560" width="620" height="50" fill="#8A5A33"/><rect x="790" y="620" width="40" height="200" fill="#8A5A33"/><rect x="1290" y="620" width="40" height="200" fill="#8A5A33"/><rect x="790" y="510" width="560" height="70" rx="20" fill="#F5EFE0"/><rect x="750" y="580" width="600" height="150" fill="#C94F38"/></g><path d="M0 110 Q960 230 1920 100" fill="none" stroke="${ink}" stroke-width="8"/>`;
      case 'living': return `<g stroke="${ink}" stroke-width="9"><rect x="140" y="210" width="330" height="260" fill="#F5EFE0"/><rect x="1450" y="260" width="360" height="240" fill="#1F2430"/><rect x="1475" y="285" width="310" height="190" fill="#7FB2E5"/></g><g fill="#7A9B76" stroke="${ink}" stroke-width="10"><rect x="560" y="610" width="800" height="200" rx="60"/><rect x="480" y="660" width="170" height="170" rx="50"/><rect x="1270" y="660" width="170" height="170" rx="50"/></g><ellipse cx="960" cy="930" rx="620" ry="95" fill="${palette.accent}" opacity="0.75" stroke="${ink}" stroke-width="8"/>`;
      case 'woods': return `<g fill="#2F6B33" stroke="${ink}" stroke-width="8">${[60, 380, 760, 1120, 1480].map((x) => `<polygon points="${x},730 ${x + 140},260 ${x + 280},730"/><rect x="${x + 122}" y="700" width="36" height="110" fill="#6B4A2F"/>`).join('')}</g><g stroke="${ink}" stroke-width="10"><polygon points="650,730 960,430 1270,730" fill="${palette.accent}"/><polygon points="880,730 960,590 1040,730" fill="#7C2D12"/></g><ellipse cx="960" cy="880" rx="210" ry="55" fill="#8A6642" stroke="${ink}" stroke-width="8"/><path d="M900 850 Q960 740 1020 850 Q990 880 960 850 Q930 880 900 850Z" fill="#F59E0B"/>`;
      case 'beach': return `<rect y="560" width="1920" height="220" fill="#2E9DB4"/><path d="M0 690 Q240 640 480 690 T960 690 T1440 690 T1920 690" fill="none" stroke="#BDEFF7" stroke-width="18"/><rect y="770" width="1920" height="310" fill="#F2D492"/><g stroke="${ink}" stroke-width="10"><line x1="420" y1="850" x2="540" y2="620"/><polygon points="280,660 800,660 540,500" fill="#EF4444"/></g>`;
      case 'kitchen': return `<g stroke="${ink}" stroke-width="9"><rect x="140" y="180" width="450" height="300" fill="#8A5A33"/><rect x="1330" y="180" width="450" height="300" fill="#8A5A33"/><rect x="740" y="160" width="440" height="340" fill="#BFE3F2"/><line x1="960" y1="160" x2="960" y2="500"/></g><rect x="100" y="600" width="1720" height="45" fill="#8A5A33"/><rect x="140" y="645" width="1640" height="190" fill="#A9713F" stroke="${ink}" stroke-width="9"/>`;
      default: return `<g fill="#FFFFFF" opacity="0.75"><ellipse cx="360" cy="190" rx="190" ry="55"/><ellipse cx="1350" cy="150" rx="230" ry="65"/></g><g stroke="${ink}" stroke-width="9">${[120, 620, 1240].map((x, i) => `<rect x="${x}" y="${330 + (i % 2) * 70}" width="430" height="400" fill="${['#F2C57C', '#FFF7E6', '#BFE3F2'][i]}"/><polygon points="${x - 25},${335 + (i % 2) * 70} ${x + 215},${215 + (i % 2) * 70} ${x + 455},${335 + (i % 2) * 70}" fill="${palette.accent}"/>`).join('')}</g><g fill="#3E7C43" stroke="${ink}" stroke-width="8"><rect x="760" y="520" width="40" height="220"/><circle cx="780" cy="470" r="130"/><rect x="1150" y="540" width="36" height="200"/><circle cx="1168" cy="495" r="110"/></g>`;
    }
  };
  const strokes = Array.from({length: 170}, () => {
    const x = Math.round(rand() * 1920);
    const y = Math.round(rand() * 1080);
    const w = Math.round(50 + rand() * 210);
    const h = Math.round(6 + rand() * 24);
    const rot = Math.round(-24 + rand() * 48);
    const fill = [palette.accent, '#FFFFFF', palette.mid, '#F2D492', '#2F6B33'][Math.floor(rand() * 5) % 5];
    const opacity = (0.05 + rand() * 0.13).toFixed(3);
    return `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${fill}" opacity="${opacity}" transform="rotate(${rot} ${x} ${y})"/>`;
  }).join('');
  const planks = Array.from({length: 13}, (_, i) => {
    const x = i * 160;
    return `<line x1="${x}" y1="1080" x2="${x + 180}" y2="790" stroke="${ink}" stroke-width="5" opacity="0.28"/>`;
  }).join('');
  const overlay = isNight
    ? '<rect width="1920" height="1080" fill="#080C2A" opacity="0.30"/>'
    : isSunset
      ? '<rect width="1920" height="1080" fill="#FB923C" opacity="0.18"/>'
      : isNeon
        ? '<rect width="1920" height="1080" fill="#2B1055" opacity="0.24"/>'
        : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080" role="img" aria-label="${escapeXmlText(place)}"><title>${escapeXmlText(place)} — hand-painted theatrical background</title><defs><linearGradient id="paint-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${palette.top}"/><stop offset="1" stop-color="${palette.bot}"/></linearGradient><radialGradient id="paint-glow" cx="0.5" cy="0.38" r="0.75"><stop offset="0" stop-color="#FFE9A8" stop-opacity="0.55"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient><radialGradient id="paint-vignette" cx="0.5" cy="0.5" r="0.78"><stop offset="0.62" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.34"/></radialGradient></defs><rect width="1920" height="1080" fill="url(#paint-sky)"/><circle cx="1640" cy="170" r="82" fill="#FFD75E" stroke="${ink}" stroke-width="9" opacity="0.92"/><rect y="790" width="1920" height="290" fill="${palette.floor}"/><rect y="790" width="1920" height="10" fill="${ink}" opacity="0.55"/>${motif(kind)}${planks}<polygon points="300,0 760,0 560,790 160,790" fill="#FFF3B0" opacity="0.13"/><polygon points="1200,0 1620,0 1420,790 1060,790" fill="#FFF3B0" opacity="0.10"/>${strokes}${overlay}<rect width="1920" height="1080" fill="url(#paint-glow)"/><rect width="1920" height="1080" fill="url(#paint-vignette)"/></svg>`;
}
export const paintedBackgroundFallbackSvg = proceduralPainterlyBackgroundSvg;
export function proceduralPainterlyBackgroundDataUrl(options = {}) {
  return `data:image/svg+xml;base64,${Buffer.from(proceduralPainterlyBackgroundSvg(options), 'utf8').toString('base64')}`;
}
export const paintedBackgroundFallbackDataUrl = proceduralPainterlyBackgroundDataUrl;

function paintedContentType(response) {
  try {
    const headers = response?.headers;
    if (!headers) return '';
    if (typeof headers.get === 'function') return String(headers.get('content-type') ?? headers.get('Content-Type') ?? '');
    return String(headers['content-type'] ?? headers['Content-Type'] ?? '');
  } catch { return ''; }
}

async function paintedResponseBuffer(response) {
  if (!response) return Buffer.alloc(0);
  if (typeof response.arrayBuffer === 'function') {
    const value = await response.arrayBuffer();
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  }
  if (typeof response.buffer === 'function') {
    const value = await response.buffer();
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  }
  if (typeof response.blob === 'function') {
    const blob = await response.blob();
    if (typeof blob?.arrayBuffer === 'function') return Buffer.from(await blob.arrayBuffer());
  }
  if (typeof response.text === 'function') return Buffer.from(await response.text(), 'utf8');
  return Buffer.alloc(0);
}

function paintedImageExtension(buffer, contentType = '') {
  if (buffer?.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return {ext: 'png', mimeType: 'image/png'};
  if (buffer?.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return {ext: 'jpg', mimeType: 'image/jpeg'};
  if (buffer?.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return {ext: 'webp', mimeType: 'image/webp'};
  if (buffer?.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) return {ext: 'gif', mimeType: 'image/gif'};
  if (/image\/png/i.test(contentType)) return {ext: 'png', mimeType: 'image/png'};
  if (/image\/webp/i.test(contentType)) return {ext: 'webp', mimeType: 'image/webp'};
  if (/image\/gif/i.test(contentType)) return {ext: 'gif', mimeType: 'image/gif'};
  return {ext: 'jpg', mimeType: 'image/jpeg'};
}

function paintedAttemptSignal(signal, timeoutMs) {
  const timeoutSignal = timeoutMs && Number.isFinite(timeoutMs) && timeoutMs > 0 && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : null;
  if (signal && timeoutSignal && typeof AbortSignal.any === 'function') {
    try { return AbortSignal.any([signal, timeoutSignal]); } catch { return timeoutSignal; }
  }
  return timeoutSignal || signal || undefined;
}

// The live painted-background endpoint: prompt path-encoded on
// pollinations.ai at exactly 1920x1080, no logo, deterministic seed — the
// one URL shape every painted plate in the studio fetches through.
export function paintedBackgroundUrl(prompt, seed) {
  return `https://pollinations.ai/${encodeURIComponent(String(prompt ?? ''))}?width=${PAINTED_BACKGROUND_WIDTH}&height=${PAINTED_BACKGROUND_HEIGHT}&nologo=true&seed=${seed}`;
}
export const pollinationsPaintedBackgroundUrl = paintedBackgroundUrl;

// Online painted backgrounds are tried in this order (see
// generateScenePaintedBackground): (1) Gemini image generation with the
// Gemini API key saved in the AI Brain Vault, (2) the free Pollinations
// endpoint above, (3) the local procedural painterly SVG. The Gemini step
// uses the same Imagen-class image model as the illustrated backdrops
// (gemini-2.5-flash-image via generateContent); an explicit imagen-* model
// override is sent to the Imagen predict endpoint instead. The key travels
// only in the x-goog-api-key header and never appears in a returned URL.
export const PAINTED_BACKGROUND_GEMINI_MODEL = SITCOM_BACKDROP_IMAGE_MODEL;
export function geminiPaintedBackgroundEndpoint(model = PAINTED_BACKGROUND_GEMINI_MODEL) {
  const name = String(model ?? '').trim() || PAINTED_BACKGROUND_GEMINI_MODEL;
  return name.toLowerCase().includes('imagen')
    ? `https://generativelanguage.googleapis.com/v1beta/models/${name}:predict`
    : `https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`;
}
export const paintedBackgroundGeminiUrl = geminiPaintedBackgroundEndpoint;
export const geminiPaintedImageEndpoint = geminiPaintedBackgroundEndpoint;

function geminiPaintedImageFromAnswer(answer) {
  const candidates = [];
  const parts = answer?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      const inline = part?.inlineData ?? part?.inline_data;
      if (inline?.data) candidates.push({data: inline.data, mimeType: inline.mimeType ?? inline.mime_type ?? ''});
    }
  }
  const predictions = answer?.predictions;
  if (Array.isArray(predictions)) {
    for (const prediction of predictions) {
      const data = prediction?.bytesBase64Encoded ?? prediction?.bytes_base64_encoded
        ?? prediction?.image?.bytesBase64Encoded ?? prediction?.image?.bytes_base64_encoded;
      if (data) candidates.push({data, mimeType: prediction?.mimeType ?? prediction?.mime_type ?? prediction?.image?.mimeType ?? ''});
    }
  }
  for (const candidate of candidates) {
    if (typeof candidate.data !== 'string' || !candidate.data.length || candidate.data.length > 14000000) continue;
    let buffer;
    try { buffer = Buffer.from(candidate.data, 'base64'); } catch { continue; }
    if (!buffer?.length) continue;
    const looksLikeImage = buffer.length >= 8 && (
      (buffer[0] === 0x89 && buffer[1] === 0x50) || (buffer[0] === 0xff && buffer[1] === 0xd8)
      || (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')
      || /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6)));
    if (!looksLikeImage && !/^image\//i.test(candidate.mimeType)) continue;
    const {ext, mimeType} = paintedImageExtension(buffer, candidate.mimeType);
    return {buffer, ext, mimeType};
  }
  return null;
}

// One Gemini image-generation attempt for a painted background. Resolves to
// {buffer, ext, mimeType, endpoint, model} or throws a plain Error the
// caller converts into the Pollinations/SVG fallback chain — quota, timeout
// and malformed-payload failures never escape as render failures.
export async function tryGeminiPaintedBackground({prompt = '', geminiApiKey = '', model, fetchImpl = globalThis.fetch, signal, timeoutMs} = {}) {
  const key = String(geminiApiKey ?? '').trim();
  if (!key || typeof fetchImpl !== 'function') throw new Error('no Gemini API key saved');
  const resolvedModel = String(model ?? '').trim() || PAINTED_BACKGROUND_GEMINI_MODEL;
  const endpoint = geminiPaintedBackgroundEndpoint(resolvedModel);
  const isImagenPredict = endpoint.endsWith(':predict');
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
    signal: paintedAttemptSignal(signal, Math.max(Number(timeoutMs) || 0, 45000)),
    body: JSON.stringify(isImagenPredict
      ? {instances: [{prompt: String(prompt ?? '')}], parameters: {sampleCount: 1, aspectRatio: '16:9'}}
      : {
        contents: [{role: 'user', parts: [{text: String(prompt ?? '')}]}],
        generationConfig: {responseModalities: ['IMAGE'], imageConfig: {aspectRatio: '16:9'}},
      }),
  });
  const status = Number(response?.status ?? (response?.ok === false ? 500 : 200));
  if (!response || response.ok === false || status >= 400) {
    throw new Error(`Gemini image generation returned HTTP ${status || 'error'}`);
  }
  let answer;
  try { answer = await response.json(); } catch { throw new Error('Gemini image generation returned a non-JSON response'); }
  const image = geminiPaintedImageFromAnswer(answer);
  if (!image) throw new Error('Gemini image generation returned no image (quota, timeout or model unavailable)');
  return {...image, endpoint, model: resolvedModel};
}
export const generateGeminiPaintedBackground = tryGeminiPaintedBackground;

// Generate (or fall back to) one scene's 1920x1080 hand-painted background.
// Provider order, each saved into jobDir: (1) Gemini image generation with
// the saved Gemini API key (`settings.gemini`, `geminiApiKey`/`geminiKey`/
// `apiKey`, or `gemini` in the options), (2) the free Pollinations endpoint
// https://pollinations.ai/<encodedPrompt>?width=1920&height=1080&nologo=true&seed=<seed>
// (retried once on a transient error), (3) a high-detail procedural SVG data
// URL (also saved as a .svg file) when offline or rate-limited — so the
// caller always gets a usable painting, never a thrown network error.
export async function generateScenePaintedBackground({location: locationArg, timeOfDay: timeOfDayArg, mood: moodArg, jobDir: jobDirArg, sceneIndex: sceneIndexArg, ...options} = {}, maybeOptions = {}) {
  const merged = {...(options ?? {}), ...(maybeOptions ?? {})};
  const scene = merged.scene && typeof merged.scene === 'object' ? merged.scene : null;
  const locationInput = merged.location ?? locationArg ?? scene?.name ?? scene?.backdropPrompt ?? '';
  const location = paintedLocationText(locationInput, scene);
  const timeOfDay = String(merged.timeOfDay ?? timeOfDayArg ?? scene?.timeOfDay ?? 'day');
  const mood = String(merged.mood ?? moodArg ?? scene?.mood ?? '');
  const sceneIndex = Math.max(0, Math.trunc(Number(merged.sceneIndex ?? merged.index ?? sceneIndexArg ?? 0) || 0));
  const seed = paintedBackgroundSeed({location, timeOfDay, mood, sceneIndex, seed: merged.seed});
  const prompt = String(merged.prompt ?? '').trim() || buildPaintedBackgroundPrompt({location, timeOfDay, mood, scene, sceneIndex});
  const fetchImpl = typeof merged.fetchImpl === 'function' ? merged.fetchImpl : globalThis.fetch;
  const offline = merged.offline === true;
  const timeoutMs = Number(merged.timeoutMs ?? merged.timeout ?? 60000);
  const vaultSettings = merged.settings && typeof merged.settings === 'object' ? merged.settings : null;
  const geminiApiKey = String(
    merged.geminiApiKey ?? merged.geminiKey ?? merged.apiKey
      ?? vaultSettings?.geminiApiKey ?? vaultSettings?.gemini ?? merged.gemini ?? '',
  ).trim();
  const geminiImageModel = String(
    merged.geminiImageModel ?? merged.imageModel ?? vaultSettings?.geminiImageModel ?? vaultSettings?.imageModel ?? '',
  ).trim() || undefined;
  const signal = merged.signal;
  const emit = typeof merged.emit === 'function' ? merged.emit : () => {};
  const jobDir = (merged.jobDir ?? jobDirArg) ? path.resolve(String(merged.jobDir ?? jobDirArg)) : path.join(process.cwd(), 'public', 'cache', 'sitcom-painted-backgrounds');
  await mkdir(jobDir, {recursive: true});
  const baseName = `scene-${sceneIndex}-painted-background-${seed}`;
  const url = paintedBackgroundUrl(prompt, seed);
  let attempts = 0;
  let lastReason = offline ? 'studio is offline' : '';
  if (!offline && geminiApiKey && typeof fetchImpl === 'function') {
    attempts = 1;
    try {
      emit(47, `Painting hand-painted background for scene ${sceneIndex + 1} (${location}) with Gemini image generation…`);
      const gemini = await tryGeminiPaintedBackground({
        prompt, geminiApiKey, model: geminiImageModel, fetchImpl, signal, timeoutMs,
      });
      const geminiFileName = `${baseName}.${gemini.ext}`;
      const geminiFilePath = path.join(jobDir, geminiFileName);
      await writeFile(geminiFilePath, gemini.buffer);
      const geminiDataUrl = `data:${gemini.mimeType};base64,${gemini.buffer.toString('base64')}`;
      return {
        sceneIndex, location, timeOfDay, mood, seed, prompt, url: gemini.endpoint, geminiUrl: gemini.endpoint,
        imageUrl: geminiDataUrl, backdropImageUrl: geminiDataUrl, paintedBackgroundUrl: geminiDataUrl, dataUrl: geminiDataUrl,
        fileName: geminiFileName, filePath: geminiFilePath, path: geminiFilePath, imagePath: geminiFilePath,
        ext: gemini.ext, mimeType: gemini.mimeType, source: 'gemini', provider: 'gemini', model: gemini.model,
        width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT,
        bytes: gemini.buffer.length, attempts, reason: null,
      };
    } catch (error) {
      signal?.throwIfAborted?.();
      lastReason = `Gemini image generation unavailable (${error?.message || String(error)}) — trying the free Pollinations painted background`;
      emit(47, `${lastReason} for scene ${sceneIndex + 1} (${location})…`);
    }
  }
  if (!offline && typeof fetchImpl === 'function') {
    for (let attempt = 1; attempt <= 2; attempt++) {
      attempts += 1;
      try {
        emit(47, `Painting hand-painted background for scene ${sceneIndex + 1} (${location})…`);
        const response = await fetchImpl(url, {
          headers: {Accept: 'image/*'},
          signal: paintedAttemptSignal(signal, timeoutMs),
        });
        const status = Number(response?.status ?? (response?.ok === false ? 500 : 200));
        if (!response || response.ok === false || status >= 400) {
          throw new Error(`Pollinations returned HTTP ${status || 'error'}`);
        }
        const contentType = paintedContentType(response);
        if (/text\/html|application\/json/i.test(contentType)) throw new Error('Pollinations returned a non-image response');
        const buffer = await paintedResponseBuffer(response);
        if (!buffer?.length) throw new Error('Pollinations returned an empty image');
        const {ext, mimeType} = paintedImageExtension(buffer, contentType);
        const fileName = `${baseName}.${ext}`;
        const filePath = path.join(jobDir, fileName);
        await writeFile(filePath, buffer);
        const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
        return {
          sceneIndex, location, timeOfDay, mood, seed, prompt, url, imageUrl: dataUrl,
          backdropImageUrl: dataUrl, paintedBackgroundUrl: dataUrl, dataUrl,
          fileName, filePath, path: filePath, imagePath: filePath,
          ext, mimeType, source: 'pollinations', provider: 'pollinations',
          width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT,
          bytes: buffer.length, attempts, reason: null,
        };
      } catch (error) {
        signal?.throwIfAborted?.();
        lastReason = error?.message || String(error);
        if (attempt >= 2) break;
        emit(47, `Hand-painted background attempt ${attempt} for scene ${sceneIndex + 1} hit a transient error (${lastReason}) — retrying once…`);
      }
    }
  }
  const svg = proceduralPainterlyBackgroundSvg({location, timeOfDay, mood, scene, sceneIndex, seed});
  const fileName = `${baseName}.svg`;
  const filePath = path.join(jobDir, fileName);
  await writeFile(filePath, svg, 'utf8');
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  return {
    sceneIndex, location, timeOfDay, mood, seed, prompt, url, imageUrl: dataUrl,
    backdropImageUrl: dataUrl, paintedBackgroundUrl: dataUrl, dataUrl,
    fileName, filePath, path: filePath, imagePath: filePath,
    ext: 'svg', mimeType: 'image/svg+xml', source: 'procedural-svg-fallback', provider: 'procedural-svg',
    width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT,
    bytes: Buffer.byteLength(svg), attempts, reason: lastReason || 'Pollinations unavailable — procedural painterly fallback used.',
  };
}
export const generatePaintedSceneBackground = generateScenePaintedBackground;
export const generateScenePaintedBackdrop = generateScenePaintedBackground;

function paintedLocationForScene(scene) {
  const parts = [
    scene?.name,
    scene?.backdropPrompt,
    scene?.locationText,
    scene?.world?.label,
    scene?.world?.locationText,
    scene?.backdropPreset,
  ];
  const seen = new Set();
  return parts.map((part) => paintedCleanText(part, 120)).filter((part) => {
    const key = part.toLowerCase();
    if (!part || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(' — ') || 'a warm small-town theatrical set';
}

function paintedMoodForScene(scene) {
  const time = scene?.timeOfDay || 'day';
  const weather = scene?.weatherOverlay && scene.weatherOverlay !== 'clear' ? ` with ${scene.weatherOverlay} weather` : '';
  return `warm cheerful animated-sitcom${weather} (${time})`;
}

// Lightweight data-URI validation (no decode): base64 payloads may carry
// whitespace/newlines from encoders; svg utf8 payloads carry raw or
// percent-encoded markup. Returns true only for a renderable image type.
function isValidDataImageUri(text) {
  const base64 = DATA_IMAGE.exec(text);
  if (base64) {
    const payload = base64[2].replace(/\s+/g, '');
    return Boolean(payload) && /^[A-Za-z0-9+/]+={0,2}$/.test(payload);
  }
  const svgText = DATA_SVG_TEXT_IMAGE.exec(text);
  if (svgText) return /<svg|%3csvg/i.test(svgText[1].slice(0, 4096));
  return false;
}

// Decode a valid data:image/... URI into bytes + the local file extension
// it materializes to (.svg for svg+xml, .jpg for jpeg, ...). Returns null
// for anything that is not a supported image data URI.
export function parseDataImageUri(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > MAX_IMAGE_CHARS) return null;
  const base64 = DATA_IMAGE.exec(text);
  if (base64) {
    const subtype = base64[1].toLowerCase();
    const payload = base64[2].replace(/\s+/g, '');
    if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
    const ext = subtype === 'svg+xml' ? 'svg' : subtype === 'jpeg' || subtype === 'jpg' ? 'jpg' : subtype;
    if (!DATA_IMAGE_EXTENSIONS.has(ext)) return null;
    const buffer = Buffer.from(payload, 'base64');
    if (!buffer.length) return null;
    if (ext === 'svg' && !buffer.toString('utf8', 0, Math.min(buffer.length, 8192)).includes('<svg')) return null;
    return {mimeType: DATA_IMAGE_MIME_BY_EXT[ext], ext, subtype, buffer, base64: payload};
  }
  const svgText = DATA_SVG_TEXT_IMAGE.exec(text);
  if (svgText) {
    let svg;
    try { svg = decodeURIComponent(svgText[1]); } catch { return null; }
    if (!svg.includes('<svg')) return null;
    const buffer = Buffer.from(svg, 'utf8');
    if (!buffer.length) return null;
    return {mimeType: 'image/svg+xml', ext: 'svg', subtype: 'svg+xml', buffer, svgText: svg};
  }
  return null;
}
export const parseDataImage = parseDataImageUri;

function sanitizeBackdropImageUrl(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || text.length > MAX_IMAGE_CHARS) return '';
  if (isValidDataImageUri(text)) return text;
  if (/^https:\/\//i.test(text)) return text;
  if (/^\/cache\/[A-Za-z0-9/_.\-]+$/.test(text)) return text;
  return '';
}

function sanitizeSprite(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || text.length > MAX_IMAGE_CHARS) return '';
  // Uploaded sprites arrive as data:image/... URIs (materialized to local
  // runtime-cache files in renderSitcom); a verified /cache/ file or an
  // https URL is likewise passed through rather than dropped.
  if (isValidDataImageUri(text)) return text;
  if (/^https:\/\//i.test(text)) return text;
  if (/^\/cache\/[A-Za-z0-9/_.\-]+$/.test(text)) return text;
  return '';
}

// Corner flood-fill background removal for uploaded character sprites in
// the 2D render: the backdrop colour is sampled from the four image
// corners, then only near-matching pixels connected to the image border
// are cleared (with a soft feather band), so light clothing/highlights
// inside the character survive. Mutates `data` (RGBA) in place and returns
// how many pixels were fully cleared. Already-transparent corners (a cutout
// sprite) short-circuit to 0.
export function clearCornerBackgroundPixels(data, width, height, {soft = 110, hard = 55} = {}) {
  if (!data || width < 2 || height < 2 || data.length < width * height * 4) return 0;
  const span = Math.max(2, Math.round(Math.min(width, height) * 0.04));
  const cornerAverage = (x0, y0) => {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let y = y0; y < Math.min(height, y0 + span); y++) {
      for (let x = x0; x < Math.min(width, x0 + span); x++) {
        const i = (y * width + x) * 4;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; n++;
      }
    }
    return n ? [r / n, g / n, b / n, a / n] : [255, 255, 255, 255];
  };
  const corners = [
    cornerAverage(0, 0), cornerAverage(width - span, 0),
    cornerAverage(0, height - span), cornerAverage(width - span, height - span),
  ];
  const bg = [0, 1, 2, 3].map((c) => corners.reduce((sum, corner) => sum + corner[c], 0) / corners.length);
  if (bg[3] < 128) return 0;
  const distance = (i) => Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);
  const visited = new Uint8Array(width * height);
  const stack = [];
  const seed = (x, y) => {
    const p = y * width + x;
    if (!visited[p]) { visited[p] = 1; stack.push(p); }
  };
  for (let x = 0; x < width; x++) { seed(x, 0); seed(x, height - 1); }
  for (let y = 0; y < height; y++) { seed(0, y); seed(width - 1, y); }
  let cleared = 0;
  while (stack.length) {
    const p = stack.pop();
    const i = p * 4;
    const d = distance(i);
    if (d <= soft) {
      if (d < hard) {
        if (data[i + 3] > 0) cleared++;
        data[i + 3] = 0;
      } else {
        data[i + 3] = Math.min(data[i + 3], Math.round(((soft - d) / Math.max(1, soft - hard)) * 255));
      }
      const x = p % width, y = (p - x) / width;
      if (x > 0 && !visited[p - 1]) { visited[p - 1] = 1; stack.push(p - 1); }
      if (x < width - 1 && !visited[p + 1]) { visited[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && !visited[p - width]) { visited[p - width] = 1; stack.push(p - width); }
      if (y < height - 1 && !visited[p + width]) { visited[p + width] = 1; stack.push(p + width); }
    }
  }
  return cleared;
}
export const removeCornerBackgroundPixels = clearCornerBackgroundPixels;

export function normalizeSitcomPayload(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Sitcom render needs a project object.');
  // Default widescreen: missing/unknown formats render as the 1920×1080
  // Main Episode (an enabled best-short clip below still forces 'short').
  const format = normalizeSitcomFormat(input.format);
  const title = cleanLine(input.title, 160) || 'THE GOOD SIDE — New Hope Episode';
  const rawCast = Array.isArray(input.cast) ? input.cast.slice(0, 100) : [];
  if (!rawCast.length) throw new Error('Add at least one character before rendering.');
  const seenIds = new Set();
  const cast = rawCast.map((raw, index) => {
    const name = cleanLine(raw?.name, 40) || `Character ${index + 1}`;
    let id = String(raw?.id ?? name).toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 24) || `CHAR${index + 1}`;
    let suffix = 2;
    while (seenIds.has(id)) id = `${String(raw?.id ?? name).toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 20) || 'CHAR'}${suffix++}`;
    seenIds.add(id);
    const spriteUrl = sanitizeSprite(raw?.spriteUrl ?? raw?.portraitUrl ?? '');
    const talkingOpenSprite = sanitizeSprite(raw?.talkingOpenSprite ?? raw?.talkingOpenUrl ?? '');
    const talkingWideSprite = sanitizeSprite(raw?.talkingWideSprite ?? raw?.talkingWideUrl ?? '');
    return {
      id,
      name,
      role: cleanLine(raw?.role, 80),
      personality: cleanLine(raw?.personality, 240),
      outfit: cleanLine(raw?.outfit, 160),
      color: typeof raw?.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : '#F59E0B',
      portrait: typeof raw?.portrait === 'string' ? [...raw.portrait].slice(0, 2).join('') : '',
      spriteUrl,
      // Uploaded art always renders: presence of ANY sprite slot (base or
      // talking mouth frames) forces the original PNGs onto stage/render —
      // the vector rig is only the no-sprite fallback, never a replacement.
      useSpriteArt: Boolean(spriteUrl || talkingOpenSprite || talkingWideSprite),
      preferSpriteArt: Boolean(spriteUrl || talkingOpenSprite || talkingWideSprite),
      // Optional multi-mouth talking slots: open-mouth frame while speaking,
      // wide-open frame on loud vowels/exclamations (selected by measured lip
      // amplitude on stage). Empty = the base sprite animates as before.
      talkingOpenSprite,
      talkingWideSprite,
      talkingOpenWidth: clamp(Math.round(Number(raw?.talkingOpenWidth) || 0), 0, 10000),
      talkingOpenHeight: clamp(Math.round(Number(raw?.talkingOpenHeight) || 0), 0, 10000),
      talkingWideWidth: clamp(Math.round(Number(raw?.talkingWideWidth) || 0), 0, 10000),
      talkingWideHeight: clamp(Math.round(Number(raw?.talkingWideHeight) || 0), 0, 10000),
      // Recorded sprite size drives waist-up vs full-body normalization on
      // stage (dropping it rendered bust PNGs as giant full-height heads);
      // the face anchor is explicitly-calibrated-only, never guessed.
      spriteWidth: clamp(Math.round(Number(raw?.spriteWidth) || 0) || Math.round(Number(raw?.talkingOpenWidth) || 0), 0, 10000),
      spriteHeight: clamp(Math.round(Number(raw?.spriteHeight) || 0) || Math.round(Number(raw?.talkingOpenHeight) || 0), 0, 10000),
      faceAnchorX: sanitizeFaceAnchor(raw?.faceAnchorX ?? raw?.spriteFaceAnchorX ?? raw?.faceX),
      faceAnchorY: sanitizeFaceAnchor(raw?.faceAnchorY ?? raw?.spriteFaceAnchorY ?? raw?.faceY),
      voice: VOICE_IDS.has(raw?.voice) ? raw.voice : 'af_heart',
      // Expressive neural voice (Edge TTS) is primary; the Kokoro `voice`
      // above remains the offline fallback. Distinct per cast member.
      edgeVoice: sanitizeEdgeVoice(raw?.edgeVoice, edgeVoiceForCast({...raw, id}, VOICE_IDS.has(raw?.voice) ? raw.voice : 'af_heart')),
      // Preferred installed Windows SAPI/OneCore voice (middle tier between
      // Edge neural and the Kokoro WAV fallback); defaults to casting.
      sapiVoice: cleanLine(raw?.sapiVoice, 40) || sapiVoiceForCast(id),
      // Teen cast always gets the younger-teen profile (1.15x tempo, +2
      // semitones); everyone else keeps their clamped per-character settings.
      speed: (TEEN_VOICE_ID_SET.has(id) || LEGACY_TEEN_VOICE_CAST_IDS.has(id)) ? TEEN_VOICE_PROFILE.speed : clamp(Math.round(Number(raw?.speed) || 0), -20, 20),
      pitch: (TEEN_VOICE_ID_SET.has(id) || LEGACY_TEEN_VOICE_CAST_IDS.has(id)) ? TEEN_VOICE_PROFILE.pitch : clamp(Math.round((Number(raw?.pitch) || 1) * 100) / 100, 0.8, 1.3),
    };
  });
  const rawScenes = Array.isArray(input.scenes) ? input.scenes.slice(0, 40) : [];
  if (!rawScenes.length) throw new Error('Build at least one scene before rendering.');
  const scenes = rawScenes.map((raw, index) => {
    const sceneName = cleanLine(raw?.name, 80) || `Scene ${index + 1}`;
    const scenePrompt = cleanLine(raw?.backdropPrompt ?? raw?.locationText ?? '', 300);
    // Infinite world: the composed set spec travels with the scene so the
    // Remotion stage can draw ANY location (campground, car interior, mall…)
    // procedurally, with the scene's seating driving sitting poses.
    const world = composeWorld({
      name: sceneName,
      backdropPreset: canonicalBackdropPreset(raw?.backdropPreset, `${sceneName} ${scenePrompt}`),
      backdropPrompt: scenePrompt,
      location: raw?.location ?? raw?.locationText ?? '',
      timeOfDay: ['day', 'sunset', 'night', 'neon'].includes(raw?.timeOfDay) ? raw.timeOfDay : 'day',
    });
    return {
    id: `scene-${index}`,
    name: sceneName,
    backdropPreset: world.archetype,
    backdropPrompt: scenePrompt,
    world,
    seating: world.seating,
    locationText: world.locationText,
    timeOfDay: world.timeOfDay,
    weatherOverlay: ['clear', 'rain', 'snow', 'fog'].includes(raw?.weatherOverlay) ? raw.weatherOverlay : 'clear',
    backdropImageUrl: sanitizeBackdropImageUrl(raw?.backdropImageUrl ?? raw?.paintedBackgroundUrl ?? raw?.paintedBackdropUrl ?? ''),
    paintedBackgroundUrl: sanitizeBackdropImageUrl(raw?.paintedBackgroundUrl ?? raw?.backdropImageUrl ?? raw?.paintedBackdropUrl ?? ''),
    paintedBackdropUrl: sanitizeBackdropImageUrl(raw?.paintedBackdropUrl ?? raw?.paintedBackgroundUrl ?? raw?.backdropImageUrl ?? ''),
    paintedBackdropSeed: Number.isFinite(Number(raw?.paintedBackdropSeed ?? raw?.paintedSeed ?? raw?.seed)) && (raw?.paintedBackdropSeed !== undefined || raw?.paintedSeed !== undefined || raw?.seed !== undefined)
      ? Math.abs(Math.trunc(Number(raw?.paintedBackdropSeed ?? raw?.paintedSeed ?? raw?.seed))) : null,
    paintedBackdropSource: cleanLine(raw?.paintedBackdropSource ?? raw?.paintedSource, 40),
    camera: CAMERA_KEYS.has(raw?.camera) ? raw.camera : 'wide',
    cameraShot: CAMERA_KEYS.has(raw?.cameraShot) ? raw.cameraShot : (CAMERA_KEYS.has(raw?.camera) ? raw.camera : 'wide'),
    weather: WEATHER_KEYS.has(raw?.weather) ? raw.weather : 'clear',
    props: (Array.isArray(raw?.props) ? raw.props : []).slice(0, 80).map((p, i) => ({
      id: String(p?.id ?? `prop-${i}`),
      name: cleanLine(p?.name, 40) || 'Prop',
      icon: typeof p?.icon === 'string' && p.icon ? [...p.icon].slice(0, 2).join('') : '📦',
      x: clamp(Number(p?.x) || 50, 2, 98),
      y: clamp(Number(p?.y) || 74, 8, 96),
      scale: clamp(Number(p?.scale) || 1, 0.4, 3),
    })),
    placements: (Array.isArray(raw?.placements) ? raw.placements : []).slice(0, 80)
      .filter((p) => p?.castId && seenIds.has(String(p.castId).toUpperCase()))
      .map((p) => ({
        castId: String(p.castId).toUpperCase(),
        x: clamp(Number(p.x) || 50, 2, 98),
        y: clamp(Number(p.y) || 78, 8, 96),
        scale: clamp(Number(p.scale) || 1, 0.4, 2.5),
        expression: EXPRESSION_KEYS.has(p.expression) ? p.expression : '',
        // Authored body-language pose (standing/sitting/kneeling/…)
        pose: sanitizeStagePose(p.pose ?? p.action),
      })),
    shoulderLeftId: seenIds.has(String(raw?.shoulderLeftId ?? '').toUpperCase()) ? String(raw.shoulderLeftId).toUpperCase() : '',
    shoulderRightId: seenIds.has(String(raw?.shoulderRightId ?? '').toUpperCase()) ? String(raw.shoulderRightId).toUpperCase() : '',
    };
  });
  const watermarkCorner = ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(input.watermarkCorner) ? input.watermarkCorner : 'top-right';
  const renderMode = normalizeRenderMode(
    input.renderMode ?? input.videoRenderMode ?? input.motionMode ?? input.videoMode ??
    ((input.googleAiMotion === true || input.useGoogleAiVideo === true || input.aiVideo === true)
      ? RENDER_MODE_GOOGLE_AI_MOTION : undefined),
  );
  // Comedy mixer (sent by the studio soundboard): drives the procedural
  // music bed gain, dialogue ducking depth and stinger level in the mux.
  const rawMixer = (input.mixer && typeof input.mixer === 'object') ? input.mixer : {};
  const clamp01Default = (value, fallback) => (Number.isFinite(Number(value)) ? clamp(Number(value), 0, 1) : fallback);
  const mixer = {
    musicVolume: clamp01Default(rawMixer.musicVolume, 0.3),
    sfxVolume: clamp01Default(rawMixer.sfxVolume, 0.85),
    dialogVolume: clamp01Default(rawMixer.dialogVolume, 1),
    autoDuck: rawMixer.autoDuck !== false,
    duckAmount: clamp01Default(rawMixer.duckAmount, 0.7),
  };
  // 1-click best-short extraction: {enabled|minSeconds,maxSeconds,targetSeconds}
  // (also accepted as input.bestShort === true). Normalized into the 20–45s
  // band so a clip can never come out as a 3-minute or 4-second vertical.
  const rawShortClip = (input.shortClip && typeof input.shortClip === 'object') ? input.shortClip : {};
  const shortClipEnabled = input.bestShort === true || rawShortClip.enabled === true || input.shortClip === true;
  const shortMin = clamp(Math.round(Number(rawShortClip.minSeconds) || BEST_SHORT_MIN_SECONDS), 15, 30);
  const shortMax = clamp(Math.round(Number(rawShortClip.maxSeconds) || BEST_SHORT_MAX_SECONDS), shortMin + 5, 60);
  const shortClip = {
    enabled: shortClipEnabled,
    minSeconds: shortMin,
    maxSeconds: shortMax,
    targetSeconds: clamp(Math.round(Number(rawShortClip.targetSeconds) || BEST_SHORT_TARGET_SECONDS), shortMin, shortMax),
  };
  return {
    format: shortClipEnabled ? 'short' : format,
    renderMode,
    mixer,
    shortClip,
    title,
    watermarkText: cleanLine(input.watermarkText, 120) || 'THE GOOD SIDE™ • Western Wildlife Studio',
    watermarkCorner,
    copyrightHolder: cleanLine(input.copyrightHolder, 80) || 'Western Wildlife Studio',
    narratorVoice: VOICE_IDS.has(input.narratorVoice) ? input.narratorVoice : 'af_heart',
    narratorEdgeVoice: sanitizeEdgeVoice(input.narratorEdgeVoice, edgeVoiceForCast('NARRATOR')),
    cast,
    scenes,
    // Full-length scripts: no character cap — 6,000+ word episodes paste
    // and render whole (the desktop IPC budget is the only ceiling).
    scriptText: String(input.scriptText ?? ''),
  };
}

// ---------------------------------------------------------------------------
// TV sitcom audio bed, auto-ducking & scene-transition stingers.
// The bed is a gentle procedural loop (C–Am–F–G pads, plucked synth arp and
// a soft root bass) synthesized as 48kHz stereo PCM — no licensed music, no
// network. The mix sidechains the bed under the dialogue track so it ducks
// automatically whenever anyone speaks, and a short guitar-flavoured synth
// sting lands on every scene transition (at the location-card moment).
// ---------------------------------------------------------------------------
const clamp01 = (value, fallback) => (Number.isFinite(Number(value)) ? clamp(Number(value), 0, 1) : fallback);

function encodeWavPcm16(samples, sampleRate = 48000, channels = 2) {
  const frames = Math.floor(samples.length / channels);
  const dataSize = frames * channels * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frames * channels; i++) {
    const v = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    buffer.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buffer;
}

const midiFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
// I–vi–IV–V in C major (60=C4 root nearest): warm sitcom-pop bed chords.
const SITCOM_BED_CHORDS = Object.freeze([
  Object.freeze([48, 52, 55, 60]), // C
  Object.freeze([45, 48, 52, 57]), // Am
  Object.freeze([41, 45, 48, 53]), // F (F2 root voiced low)
  Object.freeze([43, 47, 50, 55]), // G
]);

export function sitcomMusicBedSamples({loopSeconds = SITCOM_MUSIC_BED_LOOP_SECONDS, sampleRate = 48000} = {}) {
  const seconds = Math.max(2, Number(loopSeconds) || SITCOM_MUSIC_BED_LOOP_SECONDS);
  const sr = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const frames = Math.round(seconds * sr);
  const samples = new Float32Array(frames * 2);
  const barSeconds = 2;
  // Pad envelope inside one bar: eased in/out so chord changes never click
  // and the 16s loop point is seamless.
  const padEnv = (local) => {
    const attack = Math.min(1, local / 0.35);
    const release = Math.min(1, Math.max(0, (barSeconds - local) / 0.35));
    return Math.min(attack, release);
  };
  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    const bar = Math.floor(t / barSeconds) % SITCOM_BED_CHORDS.length;
    const chord = SITCOM_BED_CHORDS[bar];
    const local = t % barSeconds;
    let mono = 0;
    const env = padEnv(local);
    for (const midi of chord) {
      const f = midiFreq(midi);
      mono += Math.sin(2 * Math.PI * f * t) * 0.055 * env;
      mono += Math.sin(2 * Math.PI * f * 2 * t) * 0.016 * env;
    }
    // Soft root bass pulse on each bar.
    const bassEnv = Math.exp(-2.2 * local) * Math.min(1, local / 0.05);
    mono += Math.sin(2 * Math.PI * midiFreq(chord[0] + 12) * t) * 0.10 * bassEnv;
    // Plucked synth arp: eighth notes cycling the chord an octave up.
    const step = Math.floor(local / 0.25);
    const stepLocal = local - step * 0.25;
    const arpFreq = midiFreq(chord[step % chord.length] + 24);
    const arpEnv = Math.exp(-5 * stepLocal);
    mono += (Math.sin(2 * Math.PI * arpFreq * t) + 0.35 * Math.sin(4 * Math.PI * arpFreq * t)) * 0.065 * arpEnv;
    const soft = Math.tanh(mono * 1.6) * 0.8;
    samples[i * 2] = soft;
    samples[i * 2 + 1] = soft * (step % 2 ? 0.97 : 1);
  }
  return samples;
}

export function sitcomMusicBedWav(options = {}) {
  const sr = Math.max(8000, Math.round(Number(options.sampleRate) || 48000));
  return encodeWavPcm16(sitcomMusicBedSamples({...options, sampleRate: sr}), sr, 2);
}

export function sitcomStingerSamples({variant = 0, seconds = SITCOM_STINGER_SECONDS, sampleRate = 48000} = {}) {
  const sr = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const total = Math.max(0.4, Number(seconds) || SITCOM_STINGER_SECONDS);
  const frames = Math.round(total * sr);
  const samples = new Float32Array(frames * 2);
  // Bright ascending guitar-flavoured riff (E G B E B) then a strummed
  // C-major chord; variants transpose the whole sting for variety.
  const transpose = [-2, 0, 2][Math.abs(Math.trunc(Number(variant) || 0)) % SITCOM_STINGER_VARIANTS];
  const riff = [64, 67, 71, 76, 71].map((m) => transpose + m);
  const strumAt = 0.55;
  const strum = [60, 64, 67, 72].map((m) => transpose + m);
  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    let v = 0;
    const step = Math.floor(t / 0.11);
    if (step < riff.length && t < strumAt) {
      const local = t - step * 0.11;
      const f = midiFreq(riff[step]);
      const env = Math.exp(-6 * local);
      v += (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.22 * Math.sin(6 * Math.PI * f * t)) * 0.20 * env;
    }
    if (t >= strumAt) {
      strum.forEach((midi, idx) => {
        const local = t - strumAt - idx * 0.035;
        if (local < 0) return;
        const f = midiFreq(midi);
        v += (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t)) * 0.11 * Math.exp(-3.2 * local);
      });
    }
    // Gentle fade-out tail so the sting never clicks into the next line.
    const tail = Math.min(1, Math.max(0, (total - t) / 0.18));
    const soft = Math.tanh(v * 1.4) * 0.85 * tail;
    samples[i * 2] = soft;
    samples[i * 2 + 1] = soft * 0.96;
  }
  return samples;
}

export function sitcomStingerWav(options = {}) {
  const sr = Math.max(8000, Math.round(Number(options.sampleRate) || 48000));
  return encodeWavPcm16(sitcomStingerSamples({...options, sampleRate: sr}), sr, 2);
}

// Pure mix plan: dialogue duck windows (every timed line), music-bed gain /
// duck settings from the studio mixer, and one stinger per scene transition
// (segments[1..] start exactly where the location card lands).
export function buildSitcomAudioPlan({lines = [], segments = [], totalSeconds = 0, mixer = {}} = {}) {
  const musicVolume = clamp01(mixer?.musicVolume, 0.3);
  const sfxVolume = clamp01(mixer?.sfxVolume, 0.85);
  const duckAmount = clamp01(mixer?.duckAmount, 0.7);
  const total = Math.max(0.5, Number(totalSeconds) || 0);
  const musicEnabled = musicVolume > 0.01;
  const duckEnabled = musicEnabled && mixer?.autoDuck !== false;
  return {
    totalSeconds: Number(total.toFixed(3)),
    dialogueGain: Number(clamp01(mixer?.dialogVolume, 1).toFixed(3)),
    music: {
      enabled: musicEnabled,
      // Gentle bed: even a 100% mixer setting keeps it under the dialogue.
      gain: Number((musicVolume * 0.55).toFixed(3)),
      loopSeconds: SITCOM_MUSIC_BED_LOOP_SECONDS,
      duckEnabled,
      duckAmount,
      duckRatio: Number((2 + duckAmount * 10).toFixed(1)),
    },
    stingerGain: Number((0.25 + 0.75 * sfxVolume).toFixed(3)),
    stingerSeconds: SITCOM_STINGER_SECONDS,
    stingers: (segments ?? []).slice(1).map((segment, i) => ({
      segmentIndex: i + 1,
      atSeconds: Number(Math.max(0, Number(segment?.startSeconds) || 0).toFixed(3)),
      durationSeconds: SITCOM_STINGER_SECONDS,
      variant: i % SITCOM_STINGER_VARIANTS,
    })),
    duckWindows: (lines ?? [])
      .map((line) => ({startSeconds: Number(line?.startSeconds) || 0, endSeconds: Number(line?.endSeconds) || 0}))
      .filter((w) => w.endSeconds > w.startSeconds),
  };
}

// FFmpeg filter_complex for dialogue + ducked bed + stingers. Input layout:
// 0=video, 1=dialogue, 2=bed (only when plan.music.enabled), then one input
// per stinger. Returns the filter string plus the input indexes used.
export function buildSitcomAudioFilter(plan = {}) {
  const total = Math.max(0.5, Number(plan.totalSeconds) || 0.5);
  const music = plan.music ?? {};
  const bedEnabled = music.enabled === true;
  const duckEnabled = bedEnabled && music.duckEnabled === true;
  const dialogueGain = clamp01(plan.dialogueGain, 1);
  const stingGain = clamp01(plan.stingerGain, 0.85);
  const parts = [];
  if (duckEnabled) parts.push(`[1:a]volume=${dialogueGain.toFixed(3)},asplit=2[dialogue][sidechain]`);
  else parts.push(`[1:a]volume=${dialogueGain.toFixed(3)}[dialogue]`);
  let nextInput = 1;
  let bedInputIndex = null;
  if (bedEnabled) {
    bedInputIndex = ++nextInput;
    parts.push(`[${bedInputIndex}:a]atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,volume=${Math.max(0, Number(music.gain) || 0).toFixed(3)},lowpass=f=4200,aresample=48000[bed]`);
    if (duckEnabled) {
      const ratio = Math.max(1, Number(music.duckRatio) || 8);
      parts.push(`[bed][sidechain]sidechaincompress=threshold=0.03:ratio=${ratio}:attack=70:release=380:makeup=1:mix=0.9[ducked]`);
    } else {
      parts.push('[bed]anull[ducked]');
    }
  }
  const stingInputIndexes = [];
  for (const sting of (plan.stingers ?? [])) {
    const inputIndex = ++nextInput;
    stingInputIndexes.push(inputIndex);
    const delayMs = Math.max(0, Math.round((Number(sting?.atSeconds) || 0) * 1000));
    const dur = Math.max(0.2, Number(sting?.durationSeconds) || SITCOM_STINGER_SECONDS);
    parts.push(`[${inputIndex}:a]atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${delayMs}:all=1,volume=${stingGain.toFixed(3)},aresample=48000[sting${stingInputIndexes.length - 1}]`);
  }
  const mixLabels = ['[dialogue]', ...(bedEnabled ? ['[ducked]'] : []), ...stingInputIndexes.map((_, i) => `[sting${i}]`)];
  parts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=longest:normalize=0,alimiter=limit=0.95[outa]`);
  return {filter: parts.join(';'), bedInputIndex, stingInputIndexes, duckEnabled};
}

// ---------------------------------------------------------------------------
// 1-click 9:16 YouTube Shorts clipper: find the highest-punchline timed
// window inside the 20–45s band (target ~30s). Scoring rewards exclamation /
// question energy, punch words, laughter, rapid speaker alternation,
// Gabriel-vs-Duke debates and a punchy final line; windows hugging the
// target length win ties. Pure and exportable for the studio/tests.
// ---------------------------------------------------------------------------
const SHORT_PUNCH_WORDS = /\b(wait|seriously|oh no|no way|forever|breaking|headline|record|tonight|snacks?|never|everybody|listen|stop|run)\b/i;
function shortLineEnergy(text) {
  const t = String(text ?? '');
  let energy = 0;
  energy += Math.min(9, (t.match(/!/g) ?? []).length * 3);
  energy += Math.min(6, (t.match(/\?/g) ?? []).length * 2);
  if (SHORT_PUNCH_WORDS.test(t)) energy += 3;
  if (/\b(ha|haha|heh|lol|funny|hilarious)\b/i.test(t)) energy += 3;
  return energy;
}

export function findBestShortSegment(lines = [], {minSeconds = BEST_SHORT_MIN_SECONDS, maxSeconds = BEST_SHORT_MAX_SECONDS, targetSeconds = BEST_SHORT_TARGET_SECONDS} = {}) {
  const min = Math.max(5, Math.min(Number(minSeconds) || BEST_SHORT_MIN_SECONDS, Number(maxSeconds) || BEST_SHORT_MAX_SECONDS));
  const max = Math.max(min, Number(maxSeconds) || BEST_SHORT_MAX_SECONDS);
  const target = Math.max(min, Math.min(max, Number(targetSeconds) || BEST_SHORT_TARGET_SECONDS));
  const timed = (lines ?? []).map((line, index) => ({line, index})).filter(({line}) =>
    Number.isFinite(Number(line?.startSeconds)) && Number.isFinite(Number(line?.endSeconds)) && Number(line.endSeconds) > Number(line.startSeconds));
  if (!timed.length) return null;
  const whole = Number(timed.at(-1).line.endSeconds) - Number(timed[0].line.startSeconds);
  let best = null;
  const consider = (startPos, endPos) => {
    const win = timed.slice(startPos, endPos + 1);
    const startSeconds = Number(win[0].line.startSeconds);
    const endSeconds = Number(win.at(-1).line.endSeconds);
    const durationSeconds = endSeconds - startSeconds;
    const speakers = [...new Set(win.map(({line}) => String(line?.speaker ?? '').toUpperCase()).filter(Boolean))];
    let energy = 0;
    for (const {line} of win) energy += shortLineEnergy(line?.text);
    energy = Math.min(30, energy);
    let alternations = 0;
    for (let i = 1; i < win.length; i++) {
      if (String(win[i].line?.speaker ?? '') !== String(win[i - 1].line?.speaker ?? '')) alternations++;
    }
    let score = energy;
    score += Math.min(16, alternations * 4);
    if (speakers.length >= 2) score += 8;
    if (speakers.includes('GABRIEL') && speakers.includes('DUKE')) score += 18;
    if (/news|headline|breaking/i.test(win.map(({line}) => `${line?.sceneName ?? ''} ${line?.text ?? ''}`).join(' '))) score += 8;
    const lastEnergy = shortLineEnergy(win.at(-1).line?.text);
    score += Math.min(12, lastEnergy * 1.5);
    score -= Math.abs(durationSeconds - target) * 0.5;
    if (win.length < 3) score -= 6;
    const punchEntry = [...win].reverse().find(({line}) => /[!?]/.test(String(line?.text ?? '')) || SHORT_PUNCH_WORDS.test(String(line?.text ?? ''))) ?? win.at(-1);
    const candidate = {
      startLineIndex: win[0].index,
      endLineIndex: win.at(-1).index,
      startSeconds: Number(startSeconds.toFixed(3)),
      endSeconds: Number(endSeconds.toFixed(3)),
      startFrame: Number.isFinite(Number(win[0].line.startFrame)) ? Math.round(Number(win[0].line.startFrame)) : Math.round(startSeconds * SITCOM_FPS),
      endFrame: Number.isFinite(Number(win.at(-1).line.endFrame)) ? Math.round(Number(win.at(-1).line.endFrame)) : Math.round(endSeconds * SITCOM_FPS),
      durationSeconds: Number(durationSeconds.toFixed(3)),
      score: Math.max(0, Math.min(100, Math.round(score))),
      speakers,
      punchline: String(punchEntry.line?.text ?? '').trim(),
      punchSpeaker: String(punchEntry.line?.speaker ?? ''),
    };
    if (!best || candidate.score > best.score) best = candidate;
  };
  for (let s = 0; s < timed.length; s++) {
    for (let e = s; e < timed.length; e++) {
      const dur = Number(timed[e].line.endSeconds) - Number(timed[s].line.startSeconds);
      if (dur > max) break;
      if (dur >= min) consider(s, e);
    }
  }
  if (!best) consider(0, timed.length - 1);
  void whole;
  return best;
}

// ---------------------------------------------------------------------------
// Auto-thumbnail generator (1280×720): scene backdrop (embedded data image or
// a time-of-day gradient set), 2–3 expressive cast sprites along the bottom,
// and bold stroked episode-title type that stays readable at thumbnail size.
// ---------------------------------------------------------------------------
function thumbnailSpriteSrc(member) {
  for (const key of ['talkingWideSprite', 'spriteUrl', 'talkingOpenSprite']) {
    const value = member?.[key];
    if (typeof value === 'string' && isValidDataImageUri(value.trim())) {
      // Base64 payloads ride inside an XML href attribute: drop encoder
      // whitespace so the embedded <image> stays well-formed.
      return value.includes(';base64,') ? value.replace(/\s+/g, '') : value;
    }
  }
  return '';
}

export function buildSitcomThumbnailSvg({title = '', showName = 'THE GOOD SIDE', scene = null, castMembers = []} = {}) {
  const cleanTitle = cleanLine(title, 120) || 'THE GOOD SIDE — New Hope Episode';
  const cleanShow = cleanLine(showName, 40) || 'THE GOOD SIDE';
  const tod = ['day', 'sunset', 'night', 'neon'].includes(scene?.timeOfDay) ? scene.timeOfDay : 'day';
  const palettes = {
    day: {top: '#8FC7EE', bot: '#FDEBD2', floor: '#A9713F', sun: '#FFD75E', glow: '#FFE9A8'},
    sunset: {top: '#7C4A8C', bot: '#F6A96B', floor: '#7A5638', sun: '#FFD75E', glow: '#FB923C'},
    night: {top: '#141A3D', bot: '#3A3260', floor: '#4A3A28', sun: '#F5C542', glow: '#7FB2E5'},
    neon: {top: '#1B1035', bot: '#4A2B6B', floor: '#33254A', sun: '#F472B6', glow: '#22D3EE'},
  };
  const pal = palettes[tod];
  const backdropSrc = sanitizeBackdropImageUrl(scene?.backdropImageUrl ?? scene?.paintedBackgroundUrl ?? '');
  const backdropIsData = /^data:image\//.test(backdropSrc);
  const sprites = (Array.isArray(castMembers) ? castMembers : [])
    .map((member) => ({member, src: thumbnailSpriteSrc(member)}))
    .filter((entry) => entry.src)
    .slice(0, 3);
  // Title wrap sized for the left text column (sprites own the right/bottom).
  const fontSize = cleanTitle.length > 64 ? 62 : cleanTitle.length > 40 ? 74 : 88;
  const maxChars = Math.max(10, Math.floor(720 / (fontSize * 0.58)));
  const titleLines = [];
  let current = '';
  for (const word of cleanTitle.split(/\s+/).filter(Boolean)) {
    const trial = current ? `${current} ${word}` : word;
    if (trial.length > maxChars && current) { titleLines.push(current); current = word; }
    else current = trial;
    if (titleLines.length >= 3) break;
  }
  if (current && titleLines.length < 3) titleLines.push(current);
  const titleSvg = titleLines.slice(0, 3).map((line, i) => (
    `<text x="56" y="${248 + i * (fontSize + 14)}" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#10131C" stroke-width="12" paint-order="stroke" stroke-linejoin="round">${escapeXmlText(line)}</text>`
  )).join('');
  const spritePos = [
    {x: 880, y: 150, w: 360, h: 510},
    {x: 640, y: 240, w: 300, h: 420},
    {x: 1080, y: 280, w: 240, h: 380},
  ];
  const spritesSvg = sprites.map((entry, i) => {
    const pos = spritePos[i] ?? spritePos[0];
    return `<g><ellipse cx="${pos.x + pos.w / 2}" cy="662" rx="${pos.w * 0.36}" ry="16" fill="#000000" opacity="0.35"/><image href="${entry.src}" x="${pos.x}" y="${pos.y}" width="${pos.w}" height="${pos.h}" preserveAspectRatio="xMidYMax meet"/></g>`;
  }).join('');
  const sceneName = cleanLine(scene?.name, 80);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SITCOM_THUMBNAIL_WIDTH}" height="${SITCOM_THUMBNAIL_HEIGHT}" viewBox="0 0 ${SITCOM_THUMBNAIL_WIDTH} ${SITCOM_THUMBNAIL_HEIGHT}" role="img" aria-label="${escapeXmlText(cleanTitle)} — YouTube thumbnail"><title>${escapeXmlText(cleanTitle)}</title><defs><linearGradient id="thumb-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.top}"/><stop offset="1" stop-color="${pal.bot}"/></linearGradient><linearGradient id="thumb-shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000000" stop-opacity="0.45"/><stop offset="0.55" stop-color="#000000" stop-opacity="0.12"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></linearGradient></defs>${backdropIsData ? `<image href="${backdropSrc}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ''}<rect width="1280" height="720" fill="url(#thumb-sky)" ${backdropIsData ? 'opacity="0"' : ''}/><circle cx="1140" cy="110" r="52" fill="${pal.sun}" stroke="#10131C" stroke-width="6" opacity="0.95"/><g fill="#FFFFFF" opacity="0.8"><ellipse cx="250" cy="96" rx="120" ry="34"/><ellipse cx="640" cy="70" rx="90" ry="26"/></g><rect y="560" width="1280" height="160" fill="${pal.floor}" stroke="#10131C" stroke-width="6"/>${spritesSvg}<rect width="1280" height="720" fill="url(#thumb-shade)"/><rect x="48" y="46" width="330" height="52" rx="10" fill="#F59E0B" stroke="#10131C" stroke-width="5"/><text x="213" y="84" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="27" font-weight="900" letter-spacing="2" fill="#10131C">${escapeXmlText(cleanShow.toUpperCase().slice(0, 24))}</text>${sceneName ? `<text x="56" y="140" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="800" fill="#FFE9A8" stroke="#10131C" stroke-width="6" paint-order="stroke">${escapeXmlText(sceneName)}</text>` : ''}${titleSvg}<rect x="0" y="660" width="1280" height="60" fill="#C2410C"/><text x="48" y="702" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="900" letter-spacing="3" fill="#FFFFFF">▶ NEW EPISODE — THE GOOD SIDE</text></svg>`;
}

export async function renderSitcomThumbnail(input = {}, {outputPath} = {}) {
  const title = cleanLine(input?.title ?? input?.episodeTitle, 120) || 'THE GOOD SIDE — New Hope Episode';
  const showName = cleanLine(input?.showName ?? input?.show?.name, 40) || 'THE GOOD SIDE';
  const scene = (input?.scene && typeof input.scene === 'object') ? input.scene : (Array.isArray(input?.scenes) ? input.scenes[0] : null);
  const castMembers = (Array.isArray(input?.cast) ? input.cast : []).slice(0, 12);
  const svg = buildSitcomThumbnailSvg({title, showName, scene, castMembers});
  const sharpModule = await import('sharp').catch(() => null);
  const sharp = sharpModule?.default || sharpModule;
  let buffer;
  let format = 'svg';
  if (typeof sharp === 'function') {
    buffer = await sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
    format = 'png';
  } else {
    buffer = Buffer.from(svg, 'utf8');
  }
  const ext = format === 'png' ? 'png' : 'svg';
  const fileName = `${slug(title)}-thumbnail-1280x720.${ext}`;
  if (outputPath) await writeFile(outputPath, buffer);
  return {
    format,
    width: SITCOM_THUMBNAIL_WIDTH,
    height: SITCOM_THUMBNAIL_HEIGHT,
    title,
    showName,
    svg,
    buffer,
    bytes: buffer.length,
    fileName,
    filePath: outputPath || null,
    dataUrl: `data:image/${format === 'png' ? 'png' : 'svg+xml'};base64,${buffer.toString('base64')}`,
    spriteCount: castMembers.filter((m) => thumbnailSpriteSrc(m)).length,
  };
}

function matchSceneIndex(scenes, sceneName, heading, fallbackIndex) {
  const wanted = String(sceneName ?? '').toLowerCase();
  const head = String(heading ?? '').toLowerCase();
  const byName = scenes.findIndex((s) => wanted && (s.name.toLowerCase() === wanted || s.name.toLowerCase().includes(wanted) || wanted.includes(s.name.toLowerCase())));
  if (byName >= 0) return byName;
  const byHeading = scenes.findIndex((s) => head.includes(s.name.toLowerCase()));
  if (byHeading >= 0) return byHeading;
  return clamp(fallbackIndex, 0, scenes.length - 1);
}

async function writeDataImage(cacheDir, baseName, dataUrl) {
  const parsed = parseDataImageUri(dataUrl);
  if (!parsed) return null;
  const fileName = `${baseName}.${parsed.ext}`;
  await mkdir(cacheDir, {recursive: true});
  await writeFile(path.join(cacheDir, fileName), parsed.buffer);
  return fileName;
}

// Materialize a valid data:image/... URI into a local file under the given
// runtime cache directory (renderSitcom passes
// public/cache/sitcom-runtime/<episodeId>) and return its file name.
// This runs BEFORE any desktop media-path validation, so uploaded base64
// sprites and procedural SVG painted backgrounds are always verified local
// files by the time the renderer registers them.
export async function materializeDataImageUri(cacheDir, baseName, dataUrl) {
  return writeDataImage(cacheDir, baseName, dataUrl);
}
export const materializeSitcomDataImage = materializeDataImageUri;

// Edge-key a sprite file already written into the runtime cache with the
// same strict keyer the stage uses (src/lib/sprite-key.mjs: only pure
// near-white / chroma-green border-connected backdrop is cleared, so skin,
// hair and outlines survive crisp). Best-effort via sharp, keeping the
// original file untouched on failure.
async function keySpriteFileInCache(cacheDir, baseName, fileName) {
  try {
    const sharpModule = await import('sharp').catch(() => null);
    const sharp = sharpModule?.default || sharpModule;
    if (typeof sharp === 'function') {
      const originalPath = path.join(cacheDir, fileName);
      const {data, info} = await sharp(originalPath)
        .resize({width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true})
        .ensureAlpha().raw().toBuffer({resolveWithObject: true});
      if (keySpritePixels(data, info.width, info.height).cleared > 0) {
        const cutoutName = `${baseName}.png`;
        const cutoutTmp = path.join(cacheDir, `${cutoutName}.tmp`);
        await sharp(data, {raw: {width: info.width, height: info.height, channels: 4}}).png().toFile(cutoutTmp);
        await rename(cutoutTmp, path.join(cacheDir, cutoutName));
        return cutoutName;
      }
    }
  } catch { /* keep the original sprite file */ }
  return fileName;
}

// Write one sprite slot (base / talking-open / talking-wide) to the cache
// and corner-key its solid backdrop away.
async function writeKeyedSpriteFile(cacheDir, baseName, dataUrl) {
  const fileName = await writeDataImage(cacheDir, baseName, dataUrl);
  if (!fileName) return null;
  return keySpriteFileInCache(cacheDir, baseName, fileName);
}

export async function renderSitcom(input, {emit = () => {}, signal, settings = {}, offline = false, fetchImpl} = {}) {
  const root = process.cwd();
  const desktopApp = process.env.WWS_DESKTOP_APP === '1';
  const project = normalizeSitcomPayload(input);
  const fmt = SITCOM_FORMATS[project.format];
  const parsed = parseSitcomScript(project.scriptText);
  const effectiveTitle = parsed.title && project.title === 'THE GOOD SIDE — New Hope Episode' ? parsed.title : project.title;
  project.title = effectiveTitle;
  const castById = Object.fromEntries(project.cast.map((m) => [m.id, m]));
  const playable = [];
  const unknown = new Set();
  // Show-don't-tell enforcement: audit every line, repair clunky first-person
  // stage narration into in-scene reactions, and record what was fixed in the
  // receipt so the rule is auditable, not implied.
  const dialogueAudit = auditSitcomDialogue(parsed.dialogue);
  const dialogueRepairs = [];
  for (const line of parsed.dialogue) {
    const repair = repairShowDontTellLine(line.text, {speaker: line.speaker});
    const cleanText = repair.repaired ? repair.text : line.text;
    if (repair.repaired) dialogueRepairs.push({speaker: line.speaker, original: repair.original, repaired: repair.text});
    const cleanLine = {...line, text: cleanText};
    if (cleanLine.speaker === 'NARRATOR') {
      const profile = edgeProfileForCast('NARRATOR');
      const sapi = sapiProfileForCast('NARRATOR');
      playable.push({
        ...cleanLine, voice: project.narratorEdgeVoice, kokoroVoice: project.narratorVoice,
        rate: profile.rate, pitchHz: profile.pitchHz, pitch: 1,
        sapiVoice: sapi.voicePreferences.join(';'), sapiRate: sapi.rate, sapiPitchSemitones: sapi.pitchSemitones,
      });
    } else if (castById[cleanLine.speaker]) {
      const member = castById[cleanLine.speaker];
      const profile = edgeProfileForCast(member.id);
      const sapi = sapiProfileForCast(member.id);
      playable.push({
        ...cleanLine,
        voice: member.edgeVoice || edgeVoiceForCast(member),
        kokoroVoice: member.voice,
        rate: profile.rate,
        pitchHz: profile.pitchHz,
        pitch: member.pitch,
        kokoroRate: member.speed,
        // Windows tier: the member's chosen voice first, then show-bible prefs.
        sapiVoice: [member.sapiVoice, ...sapi.voicePreferences].filter(Boolean).join(';'),
        sapiRate: sapi.rate,
        sapiPitchSemitones: sapi.pitchSemitones,
      });
    } else unknown.add(cleanLine.speaker);
  }
  if (!playable.length) throw new Error('The script has no playable [SPEAKER] dialogue lines for the known cast. Add lines like [NOAH] Hello! or tag them with a cast member.');
  // No line-count cap: full 6,000+ word scripts render whole (Kokoro is
  // synthesized in rate-grouped chunks either way).

  const stamp = new Date().toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 19);
  const episodeId = `TGS-${stamp.replace(/-/g, '').slice(0, 8)}-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
  const work = await mkdtemp(path.join(root, 'data', 'work', 'sitcom-')).catch(async () => {
    await mkdir(path.join(root, 'data', 'work'), {recursive: true});
    return mkdtemp(path.join(root, 'data', 'work', 'sitcom-'));
  });
  // Runtime media (materialized data-URI sprites/backdrops, painted plates,
  // AI clips) lives in public/cache/sitcom-runtime/<episodeId>/ — inside the
  // verified project cache the desktop renderer serves, and written before
  // any media-path validation runs.
  const cacheRel = `sitcom-runtime/${episodeId.toLowerCase()}`;
  const cacheDir = path.join(root, 'public', 'cache', cacheRel);
  try {
    emit(8, `Synthesizing ${playable.length} expressive neural dialogue lines (Edge neural voices per character, then natural Windows voices, local Kokoro WAV fallback)${unknown.size ? ` (skipping unknown: ${[...unknown].join(', ')})` : ''}${dialogueRepairs.length ? ` — repaired ${dialogueRepairs.length} show-don\'t-tell violation(s)` : ''}`);
    const rawWavs = new Array(playable.length);
    const lineProviders = new Array(playable.length).fill('kokoro');
    let voiceEngine = 'kokoro';
    let voiceFallbacks = 0;
    for (let i = 0; i < playable.length; i += 20) {
      const chunkIdx = playable.map((_, idx) => idx).slice(i, i + 20);
      const result = await synthesizeSitcomLines(
        chunkIdx.map((idx) => ({...playable[idx], rate: playable[idx].rate})),
        {offline, emit: (message) => emit(12, message)},
      );
      if (i === 0) voiceEngine = result.provider;
      else if (result.provider !== voiceEngine) voiceEngine = 'mixed';
      chunkIdx.forEach((idx, j) => {
        rawWavs[idx] = Buffer.from(result.lines[j].wavBase64, 'base64');
        lineProviders[idx] = result.lines[j].provider;
        if (result.lines[j].provider !== 'edge-tts') voiceFallbacks++;
      });
      emit(10 + Math.round((chunkIdx.at(-1) / playable.length) * 22), 'Neural dialogue generated');
    }
    signal?.throwIfAborted();

    // Normalize every line to 48kHz stereo (pitch-shifted where the character
    // asks for it), measure it, then join with breaths of silence.
    const {ffmpeg} = binaries();
    const readyPaths = [];
    const durations = [];
    for (const [index, line] of playable.entries()) {
      const rawPath = path.join(work, `line-${String(index).padStart(3, '0')}.wav`);
      const readyPath = path.join(work, `line-${String(index).padStart(3, '0')}-ready.wav`);
      await writeFile(rawPath, rawWavs[index]);
      // Edge lines and Windows SAPI lines already carry their character pitch
      // lift natively (Edge pitchHz / SSML prosody); only Kokoro fallback
      // lines get the FFmpeg playback pitch-shift.
      const pitch = (lineProviders[index] === 'edge-tts' || lineProviders[index] === 'windows-sapi') ? 1 : clamp(Number(line.pitch) || 1, 0.8, 1.3);
      const filters = pitch === 1
        ? 'aresample=48000,aformat=channel_layouts=stereo'
        : `asetrate=24000*${pitch.toFixed(3)},aresample=48000,atempo=${(1 / pitch).toFixed(4)},aformat=channel_layouts=stereo`;
      await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', rawPath, '-af', filters, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', readyPath]);
      durations.push(Number((await probe(readyPath)).format.duration) || 1);
      readyPaths.push(readyPath);
    }
    // Measured lip-sync: decode every normalized line to mono PCM and
    // reduce it to a per-frame (30fps) RMS amplitude envelope. The
    // Remotion stage drives each speaker's mouth (and gesture punch) from
    // these values, so mouths open on the actual vowels of the muxed
    // Kokoro audio instead of a generic sine flap. Any decode failure
    // leaves an empty envelope and the composition's fallback bounce.
    const lipEnvelopes = [];
    for (const readyPath of readyPaths) {
      try {
        const {stdout} = await run(ffmpeg, [
          '-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', readyPath,
          '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
        ], {maxBuffer: 64 * 1024 * 1024});
        lipEnvelopes.push(lipEnvelopeFromPcm(stdout, {sampleRate: 8000, channels: 1, fps: SITCOM_FPS}));
      } catch { lipEnvelopes.push([]); }
    }
    // Expressive neural pacing: the silence between lines follows the
    // dialogue (ellipsis beats, question hangs, scene-turn air) — the same
    // pauseAfterLine values the timeline builder lays out below, so picture,
    // subtitles and audio stay sample-locked.
    const gapsSeconds = playable.map((line, i) => pauseAfterLine(line, playable[i + 1] ?? null));
    const silenceByDuration = new Map();
    const silenceFor = async (seconds) => {
      const key = seconds.toFixed(2);
      if (!silenceByDuration.has(key)) {
        const p = path.join(work, `gap-${key}.wav`);
        await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=cl=stereo:r=48000', '-t', key, '-c:a', 'pcm_s16le', p]);
        silenceByDuration.set(key, p);
      }
      return silenceByDuration.get(key);
    };
    const concatList = [];
    for (let i = 0; i < readyPaths.length; i++) {
      concatList.push(`file '${readyPaths[i].replace(/\\/g, '/')}'`);
      if (i < readyPaths.length - 1) concatList.push(`file '${(await silenceFor(gapsSeconds[i])).replace(/\\/g, '/')}'`);
    }
    const listPath = path.join(work, 'dialogue-list.txt');
    await writeFile(listPath, concatList.join('\n') + '\n', 'utf8');
    const rawMix = path.join(work, 'dialogue-raw.wav');
    await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath.replace(/\\/g, '/'), '-c:a', 'pcm_s16le', rawMix]);
    emit(38, 'Balancing dialogue loudness to −14 LUFS');
    const dialoguePath = await balanceProgram(rawMix, work).catch(() => rawMix);

    const timings = buildSitcomTimings(
      playable.map((line, i) => {
        const sceneIndex = matchSceneIndex(project.scenes, line.sceneName, line.heading, Math.min(i, project.scenes.length - 1));
        return {
          speaker: line.speaker,
          speakerName: line.speaker === 'NARRATOR' ? 'NARRATOR' : (castById[line.speaker]?.name ?? line.speaker),
          text: line.text,
          pose: line.pose ?? '',
          prop: line.prop ?? '',
          emotion: line.emotion ?? '',
          eyeLineTarget: line.eyeLineTarget ?? '',
          sceneName: project.scenes[sceneIndex]?.name ?? line.sceneName,
          sceneId: project.scenes[sceneIndex]?.id ?? 'scene-0',
          sceneFraming: line.sceneFraming ?? '',
        };
      }),
      durations,
      {fps: SITCOM_FPS, gapSeconds: gapsSeconds},
    );
    timings.lines.forEach((line, index) => {
      line.lipEnvelope = lipEnvelopes[index] ?? [];
      line.voiceProvider = lineProviders[index] ?? 'kokoro';
      // Body language for this beat: derived from the (repaired) line text,
      // the speaker's authored placement pose and the scene's seating, so
      // the stage sits/sips/kneels exactly when the dialogue is about it.
      const scene = project.scenes.find((sc) => sc.id === line.sceneId) ?? null;
      const placement = scene?.placements?.find((p) => String(p.castId).toUpperCase() === String(line.speaker).toUpperCase());
      const action = deriveStageAction({
        text: line.text,
        placementPose: placement?.pose ?? '',
        seating: scene?.seating ?? scene?.world?.seating ?? '',
        propNames: (scene?.props ?? []).map((p) => p.name),
      });
      // Explicit per-beat blocking metadata (from the script tag) wins over
      // the derived pose/prop; untagged lines keep the derived behaviour.
      const beatPose = sanitizeStagePose(line.pose);
      const beatProp = String(line.prop ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      line.pose = beatPose || action.pose;
      line.prop = beatProp || (action.heldProp?.name ?? '');
      line.heldProp = (line.pose === 'holdingCup' || line.pose === 'eating')
        ? (beatProp || action.heldProp?.name || '')
        : (beatPose ? '' : (action.heldProp?.name ?? ''));
      line.emotion = sanitizeBeatEmotion(line.emotion);
      line.expression = expressionForEmotion(line.emotion) || (placement?.expression ?? '');
      line.eyeLineTarget = sanitizeEyeLineTarget(line.eyeLineTarget)
        || (line.speaker === 'GABRIEL' ? 'shoulder-left'
          : line.speaker === 'DUKE' ? 'shoulder-right'
            : line.speaker === 'NARRATOR' ? 'camera' : 'partner');
    });
    // 1-click 9:16 best-short extraction: slice the locked timeline to the
    // highest-punchline 20–45s window (target ~30s), rebase it to frame 0 and
    // trim the dialogue track to the same span. Everything downstream
    // (segments, camera cuts, captions, painted sets, the vertical 1080×1920
    // master) then renders only the clip — bold centered portrait captions
    // come from the SitcomShort composition.
    let effectiveDialoguePath = dialoguePath;
    let shortClipInfo = null;
    if (project.shortClip?.enabled) {
      const best = findBestShortSegment(timings.lines, project.shortClip);
      if (best) {
        shortClipInfo = {...best};
        const sliced = timings.lines.slice(best.startLineIndex, best.endLineIndex + 1).map((line) => ({
          ...line,
          startSeconds: Number((Number(line.startSeconds) - best.startSeconds).toFixed(3)),
          endSeconds: Number((Number(line.endSeconds) - best.startSeconds).toFixed(3)),
          startFrame: Math.max(0, Math.round(Number(line.startFrame) - best.startFrame)),
          endFrame: Math.max(1, Math.round(Number(line.endFrame) - best.startFrame)),
        }));
        const clipGroups = [];
        for (const line of sliced) {
          const last = clipGroups.at(-1);
          if (last && last.sceneId === line.sceneId) {
            last.endFrame = line.endFrame;
            last.endSeconds = line.endSeconds;
          } else {
            clipGroups.push({sceneName: line.sceneName, sceneId: line.sceneId, startFrame: line.startFrame, endFrame: line.endFrame, startSeconds: line.startSeconds, endSeconds: line.endSeconds});
          }
        }
        clipGroups.forEach((group, i) => {
          group.startFrame = i === 0 ? 0 : clipGroups[i - 1].endFrame;
          group.startSeconds = group.startFrame / SITCOM_FPS;
        });
        timings.lines = sliced;
        timings.segments = clipGroups;
        timings.totalSeconds = Number((sliced.at(-1).endSeconds || 0).toFixed(3));
        timings.totalFrames = Math.max(1, Math.round(timings.totalSeconds * SITCOM_FPS));
        const clipDialoguePath = path.join(work, 'dialogue-short.wav');
        await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-ss', String(best.startSeconds), '-i', dialoguePath, '-t', String(best.durationSeconds), '-c:a', 'pcm_s16le', clipDialoguePath]);
        effectiveDialoguePath = clipDialoguePath;
        project.title = `${project.title} — Best 30s Short`.slice(0, 160);
        emit(40, `Best 30s Short locked: ${best.durationSeconds}s punchline segment (score ${best.score}/100, “${best.punchline}”) rendering as a vertical 1080×1920 master`);
      }
    }
    const segments = timings.segments.map((s) => {
      const sceneId = project.scenes.find((sc) => sc.name === s.sceneName)?.id ?? 'scene-0';
      const scene = project.scenes.find((sc) => sc.id === sceneId) ?? null;
      const segmentLines = timings.lines.filter((l) => l.startFrame >= s.startFrame && l.startFrame < s.endFrame);
      return {
        ...s,
        sceneId,
        castIds: presentCastIdsForSegment(segmentLines, scene, project.cast.map((m) => m.id)),
        // Clean sitcom establishing card shown at this scene transition:
        // the location name over the wide-establishing shot for ~2s.
        locationCard: scene?.name ?? s.sceneName ?? '',
        locationCardSeconds: SCENE_LOCATION_CARD_SECONDS,
        shotSequence: [...new Set(segmentLines.map((l) => l.shot).filter(Boolean))],
      };
    });
    emit(45, `Timeline locked: ${timings.totalSeconds.toFixed(1)}s at ${SITCOM_FPS}fps (${fmt.width}×${fmt.height})`);

    await mkdir(cacheDir, {recursive: true});

    // ---- Google AI Motion: one generated MP4 clip per scene segment ------
    // Generated with the present cast's portrait/sprite images as character
    // references (Gemini Omni or Vertex Veo 3.1), then normalized by FFmpeg
    // to each segment's exact frame span/size and chained through the same
    // Remotion composition that burns the clean lower-third subtitles and
    // the THE GOOD SIDE™ watermark while the teen-tuned Kokoro dialogue
    // track stays in sync underneath. Any failure (offline, unconfigured,
    // quota) leaves aiSegmentFiles empty and the render uses the clean
    // local 2D stage instead.
    let renderModeUsed = RENDER_MODE_FAST_2D;
    let aiFallbackReason = '';
    let aiClipResults = [];
    const aiSegmentFiles = new Map();
    if (project.renderMode === RENDER_MODE_GOOGLE_AI_MOTION) {
      const jobs = buildGoogleAiClipJobs(project, segments, timings.lines);
      const googleConfig = resolveGoogleVideoConfig(settings);
      if (offline) {
        aiFallbackReason = 'Google AI Motion skipped while the studio is offline — using the Fast 2D Stage.';
      } else if (!googleConfig.configured) {
        aiFallbackReason = `Google AI Motion unavailable (${googleConfig.reason}) — using the Fast 2D Stage.`;
      } else if (!jobs.length) {
        aiFallbackReason = 'Google AI Motion has no scene segments to generate — using the Fast 2D Stage.';
      } else {
        emit(46, `Google AI Motion (${googleConfig.provider} · ${googleConfig.model}): generating ${jobs.length} scene clip(s) with character-consistency references…`);
        const generated = [];
        let failedReason = '';
        for (const [jobIndex, job] of jobs.entries()) {
          signal?.throwIfAborted();
          const clip = await generateSceneVideoClip({
            scene: job.scene, cast: job.cast, castIds: job.castIds, lines: job.lines,
            segment: job.segment, format: project.format, prompt: job.prompt, settings,
            durationSeconds: Math.min(8, Math.max(2, job.durationSeconds || 8)),
            outputPath: path.join(work, `ai-scene-${jobIndex}.mp4`),
            fetchImpl, signal, offline,
            emit: (_percent, message) => emit(46, message),
          }).catch(() => null);
          if (!clip?.filePath) {
            failedReason = `no clip returned for “${job.sceneName}” (quota, timeout or provider error)`;
            break;
          }
          generated.push({...clip, jobIndex, job});
          emit(46, `Google AI Motion clip ${jobIndex + 1}/${jobs.length} ready for “${job.sceneName}”`);
        }
        if (!failedReason && generated.length === jobs.length) {
          try {
            for (const clip of generated) {
              signal?.throwIfAborted();
              const segment = segments[clip.jobIndex];
              const frames = Math.max(1, (segment.endFrame ?? 0) - (segment.startFrame ?? 0));
              const fileName = `ai-scene-${clip.jobIndex}.mp4`;
              await run(ffmpeg, [
                '-hide_banner', '-nostdin', '-v', 'error', '-y', '-stream_loop', '-1', '-i', clip.filePath,
                '-vf', `scale=${fmt.width}:${fmt.height}:force_original_aspect_ratio=increase,crop=${fmt.width}:${fmt.height},fps=${SITCOM_FPS},setsar=1,trim=end_frame=${frames},setpts=PTS-STARTPTS`,
                '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
                path.join(cacheDir, fileName),
              ], {timeout: 300000});
              aiSegmentFiles.set(clip.jobIndex, fileName);
            }
            renderModeUsed = RENDER_MODE_GOOGLE_AI_MOTION;
            aiClipResults = generated.map((clip) => ({
              sceneName: clip.job.sceneName, provider: clip.provider, model: clip.model,
              bytes: clip.bytes, file: aiSegmentFiles.get(clip.jobIndex),
            }));
            emit(48, 'Google AI Motion clips stitched to the timeline — teen Kokoro voices, clean subtitles and the watermark are added in the edit');
          } catch (error) {
            aiSegmentFiles.clear();
            aiClipResults = [];
            aiFallbackReason = `Google AI Motion stitching failed (${error.message}) — using the Fast 2D Stage.`;
          }
        } else {
          aiFallbackReason = `Google AI Motion unavailable: ${failedReason || 'clip generation failed'} — using the Fast 2D Stage.`;
        }
      }
      if (renderModeUsed !== RENDER_MODE_GOOGLE_AI_MOTION && aiFallbackReason) emit(46, aiFallbackReason);
    }

    const spriteFiles = new Map();
    for (const member of project.cast) {
      // Base sprite plus the optional multi-mouth talking slots — each is
      // written and corner-keyed the same way so mouth frames composite as
      // cleanly as the neutral frame.
      const slots = [
        ['', member.spriteUrl, `sprite-${member.id.toLowerCase()}`],
        [':open', member.talkingOpenSprite, `sprite-${member.id.toLowerCase()}-talking-open`],
        [':wide', member.talkingWideSprite, `sprite-${member.id.toLowerCase()}-talking-wide`],
      ];
      for (const [suffix, dataUrl, baseName] of slots) {
        if (!dataUrl) continue;
        // Materialize BEFORE validation: data:image/... uploads become
        // local runtime-cache files; a verified /cache/ sprite is copied
        // alongside them (https sprites pass through untouched below).
        let fileName = null;
        if (dataUrl.startsWith('data:')) {
          fileName = await writeKeyedSpriteFile(cacheDir, baseName, dataUrl).catch(() => null);
        } else if (dataUrl.startsWith('/cache/')) {
          const publicDir = path.resolve(path.join(root, 'public'));
          const sourcePath = path.resolve(path.join(publicDir, dataUrl.slice(1)));
          const ext = path.extname(sourcePath).toLowerCase().replace('.', '');
          if (sourcePath.startsWith(publicDir) && DATA_IMAGE_EXTENSIONS.has(ext) && existsSync(sourcePath)) {
            const copiedName = `${baseName}.${ext}`;
            await copyFile(sourcePath, path.join(cacheDir, copiedName)).catch(() => {});
            if (existsSync(path.join(cacheDir, copiedName))) {
              fileName = await keySpriteFileInCache(cacheDir, baseName, copiedName);
            }
          }
        }
        if (fileName) spriteFiles.set(member.id + suffix, fileName);
      }
    }
    const backdropFiles = new Map();
    for (const [index, scene] of project.scenes.entries()) {
      if (!scene.backdropImageUrl?.startsWith('data:')) continue;
      // Procedural SVG painted backgrounds (and any other data:image plate)
      // materialize here, before validation, as backdrop-<n>.svg/.png/...
      const fileName = await writeDataImage(cacheDir, `backdrop-${index}`, scene.backdropImageUrl).catch(() => null);
      if (fileName) backdropFiles.set(scene.id, fileName);
    }
    // Stage 1 — Hand-Painted 2D Theatrical Scene Backgrounds: EVERY scene
    // actually used in this episode gets its own 1920x1080 painted plate
    // (a user-approved painting supplied on the scene is reused as-is;
    // otherwise Gemini image generation with the saved Gemini key paints it
    // first, the free Pollinations endpoint second, and the procedural
    // painterly SVG last when offline or rate-limited).
    const paintedBackgrounds = [];
    const paintedFallbackIds = new Set();
    if (renderModeUsed !== RENDER_MODE_GOOGLE_AI_MOTION) {
      const usedIds = new Set(segments.map((s) => s.sceneId));
      const targetScenes = project.scenes.filter((scene) => !usedIds.size || usedIds.has(scene.id));
      for (const scene of targetScenes) {
        signal?.throwIfAborted();
        const sceneIndex = project.scenes.findIndex((sc) => sc.id === scene.id);
        if (backdropFiles.has(scene.id)) {
          paintedBackgrounds.push({sceneId: scene.id, sceneName: scene.name, source: scene.paintedBackdropSource || 'supplied-image', file: backdropFiles.get(scene.id), seed: scene.paintedBackdropSeed ?? null, width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT});
          continue;
        }
        const suppliedUrl = scene.backdropImageUrl || scene.paintedBackgroundUrl || '';
        if (suppliedUrl.startsWith('https://')) {
          paintedBackgrounds.push({sceneId: scene.id, sceneName: scene.name, source: 'supplied-url', file: null, url: suppliedUrl, seed: scene.paintedBackdropSeed ?? null, width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT});
          continue;
        }
        if (suppliedUrl.startsWith('/cache/')) {
          const publicDir = path.resolve(path.join(root, 'public'));
          const sourcePath = path.resolve(path.join(publicDir, suppliedUrl.slice(1)));
          const ext = path.extname(sourcePath).toLowerCase() || '.jpg';
          const fileName = `backdrop-${sceneIndex}${ext}`;
          if (sourcePath.startsWith(publicDir) && existsSync(sourcePath)) {
            await copyFile(sourcePath, path.join(cacheDir, fileName)).catch(() => {});
            if (existsSync(path.join(cacheDir, fileName))) {
              backdropFiles.set(scene.id, fileName);
              paintedBackgrounds.push({sceneId: scene.id, sceneName: scene.name, source: scene.paintedBackdropSource || 'painted-cache', file: fileName, seed: scene.paintedBackdropSeed ?? null, width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT});
              continue;
            }
          }
        }
        try {
          emit(47, `Painting a hand-painted 2D theatrical background for “${scene.name}”…`);
          const painted = await generateScenePaintedBackground({
            location: paintedLocationForScene(scene),
            timeOfDay: scene.timeOfDay,
            mood: paintedMoodForScene(scene),
            jobDir: cacheDir,
            sceneIndex,
            seed: scene.paintedBackdropSeed ?? undefined,
            fetchImpl, offline, signal, timeoutMs: 30000,
            // Saved Gemini key from the vault settings (server-side only):
            // Gemini image generation first, Pollinations second, SVG last.
            geminiApiKey: typeof settings?.gemini === 'string' ? settings.gemini.trim() : '',
            settings,
            emit: (_percent, message) => emit(47, message),
          });
          backdropFiles.set(scene.id, painted.fileName);
          if (painted.source === 'procedural-svg-fallback') paintedFallbackIds.add(scene.id);
          paintedBackgrounds.push({sceneId: scene.id, sceneName: scene.name, source: painted.source, file: painted.fileName, seed: painted.seed, width: painted.width, height: painted.height});
        } catch (error) {
          signal?.throwIfAborted();
          emit(47, `Painted background for “${scene.name}” unavailable (${error.message}) — using the layered illustrated set.`);
        }
      }
    }
    // Gemini-illustrated backdrops for the scenes actually used, cached
    // locally by content hash so re-renders never regenerate the same set.
    // Any failure (no saved key, offline, quota) falls back to the rich
    // layered SVG sets built into the composition. The painted-background
    // step above already tried live Gemini generation first and Pollinations
    // second; this pass only upgrades a scene that still sits on the
    // procedural SVG fallback (preferring the on-disk Gemini cache), while
    // supplied/Gemini/Pollinations paintings are kept as-is.
    const geminiKey = typeof settings?.gemini === 'string' ? settings.gemini.trim() : '';
    if (geminiKey && !offline && renderModeUsed !== RENDER_MODE_GOOGLE_AI_MOTION) {
      const sharedDir = path.join(root, 'public', 'cache', 'sitcom-backdrops');
      const usedSceneIds = [...new Set(segments.map((s) => s.sceneId))].slice(0, 8);
      for (const sceneId of usedSceneIds) {
        signal?.throwIfAborted();
        const sceneIndex = project.scenes.findIndex((sc) => sc.id === sceneId);
        const scene = project.scenes[sceneIndex];
        if (!scene || (backdropFiles.has(scene.id) && !paintedFallbackIds.has(scene.id)) || (scene.backdropImageUrl && !paintedFallbackIds.has(scene.id))) continue;
        const cacheKey = backdropCacheKey(scene, {format: project.format});
        const cachedPath = ['png', 'jpg', 'webp']
          .map((ext) => path.join(sharedDir, `${cacheKey}.${ext}`))
          .find((candidate) => existsSync(candidate));
        if (cachedPath) {
          const fileName = `backdrop-${sceneIndex}${path.extname(cachedPath)}`;
          await mkdir(sharedDir, {recursive: true}).catch(() => {});
          await copyFile(cachedPath, path.join(cacheDir, fileName)).catch(() => {});
          if (existsSync(path.join(cacheDir, fileName))) {
            backdropFiles.set(scene.id, fileName);
            paintedFallbackIds.delete(scene.id);
            const entry = paintedBackgrounds.find((item) => item.sceneId === scene.id);
            if (entry) { entry.source = 'gemini-cache'; entry.file = fileName; }
          }
          continue;
        }
        emit(47, `Generating Gemini backdrop for “${scene.name}”`);
        const art = await generateSitcomBackdrop(scene, {apiKey: geminiKey, offline, fetchImpl}).catch(() => null);
        if (!art) continue;
        try {
          await mkdir(sharedDir, {recursive: true});
          await writeFile(path.join(sharedDir, `${cacheKey}.${art.ext}`), art.buffer);
        } catch { /* episode-local copy below still renders this run */ }
        const fileName = `backdrop-${sceneIndex}.${art.ext}`;
        await writeFile(path.join(cacheDir, fileName), art.buffer).catch(() => {});
        if (existsSync(path.join(cacheDir, fileName))) {
          backdropFiles.set(scene.id, fileName);
          paintedFallbackIds.delete(scene.id);
          const entry = paintedBackgrounds.find((item) => item.sceneId === scene.id);
          if (entry) { entry.source = 'gemini'; entry.file = fileName; }
          else paintedBackgrounds.push({sceneId: scene.id, sceneName: scene.name, source: 'gemini', file: fileName, seed: scene.paintedBackdropSeed ?? null, width: PAINTED_BACKGROUND_WIDTH, height: PAINTED_BACKGROUND_HEIGHT});
        }
      }
    }
    // Registration must never fail a render: every media path reaching this
    // point was materialized into public/cache/sitcom-runtime/ above, and if
    // the desktop validator ever rejects a file anyway (unknown extension,
    // path shape) we degrade to the original data:/https//cache/ source —
    // which Chromium renders directly — instead of aborting the episode
    // with "needs a verified local media file in the project cache".
    const urlFor = (register, relative, fallback = '') => {
      if (!register) return `http://127.0.0.1:3456/api/media/${relative}`;
      try { return register(relative); } catch { return fallback || ''; }
    };
    const passThroughUrl = (value) => {
      const text = typeof value === 'string' ? value.trim() : '';
      return text.startsWith('data:image/') || text.startsWith('https://') || text.startsWith('/cache/') ? text : '';
    };

    const buildProps = (register) => ({
      title: project.title,
      format: project.format,
      episodeId,
      durationInFrames: timings.totalFrames,
      watermark: {text: project.watermarkText, corner: project.watermarkCorner},
      cast: project.cast.map((member) => {
        const slotUrl = (suffix, original) => {
          const fileName = spriteFiles.get(member.id + suffix);
          const fallback = passThroughUrl(original);
          return fileName ? urlFor(register, `${cacheRel}/${fileName}`, fallback) : fallback;
        };
        // Uploaded sprites travel to the composition unconditionally: any
        // present slot renders the original PNG (the stage treats
        // hasSpriteArt as authoritative; these flags keep legacy consumers
        // honest too).
        return {...member, useSpriteArt: hasSpriteArt(member), preferSpriteArt: hasSpriteArt(member), spriteUrl: slotUrl('', member.spriteUrl), talkingOpenSprite: slotUrl(':open', member.talkingOpenSprite), talkingWideSprite: slotUrl(':wide', member.talkingWideSprite)};
      }),
      scenes: project.scenes.map((scene) => {
        const fileName = backdropFiles.get(scene.id);
        const supplied = scene.backdropImageUrl || scene.paintedBackgroundUrl || scene.paintedBackdropUrl || '';
        const paintedUrl = fileName
          ? urlFor(register, `${cacheRel}/${fileName}`, passThroughUrl(supplied))
          : passThroughUrl(supplied);
        return {...scene, backdropImageUrl: paintedUrl, paintedBackgroundUrl: paintedUrl, paintedBackdropUrl: paintedUrl};
      }),
      segments: segments.map((segment, index) => {
        const fileName = aiSegmentFiles.get(index);
        if (!fileName) return segment;
        const videoUrl = urlFor(register, `${cacheRel}/${fileName}`);
        return {...segment, videoUrl, clipUrl: videoUrl};
      }),
      lines: timings.lines.map(({speaker, speakerName, text, startFrame, endFrame, shot, sceneId, lipEnvelope, pose, prop, heldProp, emotion, expression, eyeLineTarget, voiceProvider}) => ({speaker, speakerName, text, startFrame, endFrame, shot: shot ?? 'wide-establishing', sceneId: sceneId ?? '', pose: pose ?? '', prop: prop ?? '', heldProp: heldProp ?? '', emotion: emotion ?? '', expression: expression ?? '', eyeLineTarget: eyeLineTarget ?? '', voiceProvider: voiceProvider ?? '', lipEnvelope: Array.isArray(lipEnvelope) ? lipEnvelope : []})),
    });

    const visualPath = path.join(work, 'visual.mp4');
    const renderVisual = async (register) => {
      const props = buildProps(register);
      const serveUrl = await serveBundle();
      const base = {inputProps: props, browserExecutable: chromePath(), logLevel: 'warn', timeoutInMilliseconds: 120000};
      const composition = await selectComposition({serveUrl, id: fmt.compositionId, ...base});
      if (composition.width !== fmt.width || composition.height !== fmt.height || composition.fps !== SITCOM_FPS || composition.durationInFrames !== timings.totalFrames) {
        throw new Error(`The ${fmt.compositionId} composition did not match the ${fmt.width}×${fmt.height} ${SITCOM_FPS}fps timeline.`);
      }
      emit(50, `Rendering ${fmt.width}×${fmt.height} Remotion picture (backdrop, props, sprites, captions, watermark bug)`);
      await renderMedia({
        serveUrl, composition, ...base, codec: 'h264', outputLocation: visualPath, muted: true,
        pixelFormat: 'yuv420p', crf: 18, x264Preset: 'fast',
        concurrency: Math.min(3, Math.max(1, Math.floor(os.availableParallelism() / 3))),
        onProgress: ({progress}) => emit(50 + Math.round(progress * 32), 'Rendering the animated stage'),
      });
    };
    if (desktopApp) await withDesktopRenderMedia(path.join(root, 'public', 'cache'), renderVisual);
    else await renderVisual(null);
    signal?.throwIfAborted();

    // Anti-Theft Shield: FFmpeg MP4 container metadata (copyright, artist,
    // episode title, unique episode ID) burned into the file itself.
    const copyrightNotice = `© ${new Date().getFullYear()} ${project.copyrightHolder}. All rights reserved.`;
    const finalPath = path.join(work, 'final.mp4');
    // TV sitcom audio: gentle procedural music bed sidechained (ducked) under
    // the dialogue plus a guitar/synth stinger on every scene transition.
    // Any failure falls back to the plain dialogue track so a render never
    // stalls on the bed.
    const audioPlan = buildSitcomAudioPlan({lines: timings.lines, segments, totalSeconds: timings.totalSeconds, mixer: project.mixer});
    let mixedAudioPath = null;
    if (audioPlan.music.enabled || audioPlan.stingers.length) {
      try {
        emit(83, `Mixing sitcom music bed${audioPlan.music.duckEnabled ? ' (auto-ducking under dialogue)' : ''} + ${audioPlan.stingers.length} scene-transition stinger(s)…`);
        const bedPath = path.join(work, 'sitcom-music-bed.wav');
        if (audioPlan.music.enabled) await writeFile(bedPath, sitcomMusicBedWav({loopSeconds: audioPlan.music.loopSeconds}));
        const stingPathsByVariant = new Map();
        const stingInputs = [];
        for (const sting of audioPlan.stingers) {
          if (!stingPathsByVariant.has(sting.variant)) {
            const stingPath = path.join(work, `sitcom-stinger-${sting.variant}.wav`);
            await writeFile(stingPath, sitcomStingerWav({variant: sting.variant, seconds: SITCOM_STINGER_SECONDS}));
            stingPathsByVariant.set(sting.variant, stingPath);
          }
          stingInputs.push(stingPathsByVariant.get(sting.variant));
        }
        const {filter} = buildSitcomAudioFilter(audioPlan);
        mixedAudioPath = path.join(work, 'mixed-audio.wav');
        const mixArgs = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', visualPath, '-i', effectiveDialoguePath];
        if (audioPlan.music.enabled) mixArgs.push('-stream_loop', '-1', '-i', bedPath);
        for (const stingPath of stingInputs) mixArgs.push('-i', stingPath);
        mixArgs.push('-filter_complex', filter, '-map', '[outa]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', mixedAudioPath);
        await run(ffmpeg, mixArgs, {timeout: 300000});
      } catch (error) {
        emit(83, `Sitcom music-bed mix unavailable (${error.message}) — muxing the dialogue track alone.`);
        mixedAudioPath = null;
      }
    }
    emit(84, 'Muxing dialogue, stamping copyright metadata and packaging the MP4');
    await run(ffmpeg, [
      '-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', visualPath, '-i', mixedAudioPath || effectiveDialoguePath,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-t', String(timings.totalSeconds),
      '-metadata', `copyright=${copyrightNotice}`,
      '-metadata', `artist=${project.copyrightHolder}`,
      '-metadata', `title=${project.title}`,
      '-metadata', `description=${copyrightNotice} THE GOOD SIDE — Western Wildlife Studio. Episode ${episodeId}.`,
      '-metadata', `comment=Episode ID: ${episodeId}`,
      '-metadata', 'album=THE GOOD SIDE',
      '-metadata', 'genre=Cartoon Sitcom',
      '-movflags', '+faststart', finalPath,
    ], {timeout: 720000});
    const info = await probe(finalPath);
    const video = info.streams?.find((s) => s.codec_type === 'video');
    const audio = info.streams?.find((s) => s.codec_type === 'audio');
    if (!video || video.width !== fmt.width || video.height !== fmt.height || !audio) {
      throw new Error('The final MP4 failed verification (picture/audio streams missing or wrong size).');
    }
    const sha256 = await fileDigest(finalPath);
    const durationSeconds = Number((Number(info.format.duration) || timings.totalSeconds).toFixed(3));
    const youtube = buildYouTubePack({title: project.title, format: project.format, segments, episodeId, copyrightHolder: project.copyrightHolder});
    const srt = timings.lines.map((l, i) => `${i + 1}\n${srtTimecode(l.startSeconds)} --> ${srtTimecode(l.endSeconds)}\n${l.speakerName}: ${l.text}\n`).join('\n');

    const exportsDir = process.env.WWS_EXPORTS_DIR ? path.resolve(process.env.WWS_EXPORTS_DIR) : path.join(root, 'exports');
    await mkdir(exportsDir, {recursive: true});
    const folderBase = `${stamp}-${slug(project.title)}`.slice(0, 100);
    let directory = path.join(exportsDir, folderBase);
    for (let n = 2; existsSync(directory); n++) directory = path.join(exportsDir, `${folderBase} (${n})`);
    await mkdir(directory, {recursive: true});
    const files = {
      directory,
      video: path.join(directory, 'video.mp4'),
      thumbnail: path.join(directory, 'thumbnail.png'),
      title: path.join(directory, 'title.txt'),
      description: path.join(directory, 'description.txt'),
      tags: path.join(directory, 'tags.txt'),
      metadata: path.join(directory, 'YouTube upload copy.txt'),
      subtitles: path.join(directory, 'subtitles.srt'),
      receipt: path.join(directory, 'render receipt.json'),
    };
    await copyFile(finalPath, files.video);
    await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-ss', String(Math.min(1.2, Math.max(0.1, timings.totalSeconds / 4))), '-i', files.video, '-frames:v', '1', '-threads', '1', files.thumbnail]).catch(() => {});
    const receipt = {
      episodeId,
      title: project.title,
      format: project.format,
      renderMode: project.renderMode,
      renderModeUsed,
      googleAiMotion: {
        requested: project.renderMode === RENDER_MODE_GOOGLE_AI_MOTION,
        used: renderModeUsed === RENDER_MODE_GOOGLE_AI_MOTION,
        fallbackReason: renderModeUsed === RENDER_MODE_GOOGLE_AI_MOTION ? null : (aiFallbackReason || null),
        clips: aiClipResults,
      },
      width: fmt.width,
      height: fmt.height,
      fps: SITCOM_FPS,
      durationSeconds,
      totalFrames: timings.totalFrames,
      dialogueLines: timings.lines.length,
      voiceEngine,
      voiceFallbackLines: voiceFallbacks,
      voiceCasting: Object.fromEntries(project.cast.map((m) => [m.id, {edgeVoice: m.edgeVoice, sapiVoice: m.sapiVoice, kokoroVoice: m.voice}])),
      targetSeconds: fmt.targetSeconds ?? null,
      sceneCountTarget: fmt.sceneCount ?? null,
      pacing: assessEpisodePacing(segments, project.format),
      scenesUsed: segments.length,
      worlds: project.scenes.map((s) => ({name: s.name, archetype: s.world?.archetype ?? s.backdropPreset, label: s.world?.label ?? s.name, seating: s.seating ?? 'none'})),
      paintedBackgrounds,
      dialogueAudit: {issues: dialogueAudit.issues, repairs: dialogueRepairs},
      sha256,
      mp4Metadata: {
        copyright: copyrightNotice,
        artist: project.copyrightHolder,
        title: project.title,
        album: 'THE GOOD SIDE',
        genre: 'Cartoon Sitcom',
        description: `${copyrightNotice} THE GOOD SIDE — Western Wildlife Studio. Episode ${episodeId}.`,
        comment: `Episode ID: ${episodeId}`,
      },
      watermark: {text: project.watermarkText, corner: project.watermarkCorner},
      audioBed: {
        music: audioPlan.music,
        dialogueGain: audioPlan.dialogueGain,
        stingerGain: audioPlan.stingerGain,
        stingers: audioPlan.stingers,
        duckWindows: audioPlan.duckWindows.length,
        mixed: Boolean(mixedAudioPath),
      },
      shortClip: shortClipInfo,
      youtube,
      files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, path.basename(v)])),
      videoPath: files.video,
      outputDirectory: directory,
      renderedAt: new Date().toISOString(),
    };
    await Promise.all([
      writeFile(files.title, `${youtube.title}\n`, 'utf8'),
      writeFile(files.description, youtube.description, 'utf8'),
      writeFile(files.tags, `${youtube.tags.join(', ')}\n`, 'utf8'),
      writeFile(files.metadata, `${youtube.title}\n\n${youtube.description}\n\nTags\n${youtube.tags.join(', ')}\n`, 'utf8'),
      writeFile(files.subtitles, srt, 'utf8'),
      writeFile(files.receipt, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8'),
    ]);
    const publicVideo = path.join(cacheDir, 'final.mp4');
    await copyFile(finalPath, publicVideo).catch(() => {});
    emit(100, 'Render complete — 1080p MP4 with Anti-Theft Shield metadata saved');
    return {
      episodeId,
      title: project.title,
      format: project.format,
      renderMode: project.renderMode,
      renderModeUsed,
      aiFallbackReason: renderModeUsed === RENDER_MODE_GOOGLE_AI_MOTION ? null : (aiFallbackReason || null),
      aiClips: aiClipResults,
      paintedBackgrounds,
      width: fmt.width,
      height: fmt.height,
      fps: SITCOM_FPS,
      durationSeconds,
      totalFrames: timings.totalFrames,
      pacing: assessEpisodePacing(segments, project.format),
      lines: timings.lines.length,
      voiceEngine,
      voiceFallbackLines: voiceFallbacks,
      dialogueRepairs: dialogueRepairs.length,
      sha256,
      youtube,
      metadata: receipt.mp4Metadata,
      watermark: receipt.watermark,
      audioBed: receipt.audioBed,
      shortClip: shortClipInfo,
      // Measured per-frame lip envelopes (amplitude lip-sync cues source for
      // the CREATE EPISODE pipeline's LIP_SYNC step / Rhubarb cross-check).
      lipSyncLines: timings.lines.map((l) => ({
        speaker: l.speaker,
        speakerName: l.speakerName,
        startSeconds: l.startSeconds,
        endSeconds: l.endSeconds,
        startFrame: l.startFrame,
        endFrame: l.endFrame,
        shot: l.shot ?? '',
        lipEnvelope: Array.isArray(l.lipEnvelope) ? l.lipEnvelope : [],
      })),
      files,
      // The one canonical on-disk location of the finished MP4 (the UI
      // shows this exact path and the Download / Open Video Folder
      // actions operate on it — no second guessed exports folder).
      videoPath: files.video,
      outputDirectory: directory,
      videoPublicUrl: existsSync(publicVideo) ? `/cache/${cacheRel}/final.mp4` : null,
    };
  } finally {
    await rm(work, {recursive: true, force: true}).catch(() => {});
  }
}
