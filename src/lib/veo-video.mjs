// Google AI scene-to-video generation for Sitcom Studio 2.0.
//
// Two interchangeable providers, both treating the active cast's uploaded
// portrait/sprite images as character-consistency references:
//
//   (a) Gemini Developer API — model `gemini-omni-1.2-flash` on the
//       Interactions API (`POST /v1beta/interactions`, `background: true`),
//       authenticated with the Gemini key saved in the AI Brain Vault
//       (`settings.gemini`). The interaction is polled with
//       `GET /v1beta/interactions/{id}` until it completes, then the MP4 is
//       downloaded locally.
//   (b) Vertex AI — Veo 3.1 (`veo-3.1-generate-001` /
//       `veo-3.1-fast-generate-001`) via `:predictLongRunning`, authenticated
//       with the Vertex project + OAuth access token configured in Settings
//       (`settings.vertexProject` + `settings.vertexAccessToken`, location in
//       `settings.vertexLocation`). The long-running operation is polled
//       until `done`, then the MP4 (inline base64 or a signed URI) is
//       downloaded locally.
//
// Every failure mode the caller can reasonably recover from — offline studio,
// no credentials configured, quota/429, timeout, malformed provider payloads,
// download errors — resolves to `null` so src/lib/sitcom-render.mjs can fall
// back gracefully to the clean local Remotion 2D stage. Keys and tokens are
// sent only as request headers to Google and are never logged or returned.
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export const GOOGLE_AI_VIDEO_STYLE =
  'warm stylized 3D/2D animated family sitcom in the style of The Chosen Adventures, expressive character acting, smooth camera motion, vibrant lighting';
export const SITCOM_VIDEO_STYLE = GOOGLE_AI_VIDEO_STYLE;
export const GOOGLE_AI_VIDEO_PROMPT_STYLE = GOOGLE_AI_VIDEO_STYLE;

export const GEMINI_OMNI_MODEL = 'gemini-omni-1.2-flash';
export const GEMINI_OMNI_FLASH_MODEL = GEMINI_OMNI_MODEL;
export const GEMINI_VIDEO_MODEL = GEMINI_OMNI_MODEL;
export const VEO_MODEL = 'veo-3.1-generate-001';
export const VEO_FAST_MODEL = 'veo-3.1-fast-generate-001';
export const VEO_3_1_MODEL = VEO_MODEL;
export const VEO_3_1_FAST_MODEL = VEO_FAST_MODEL;
export const VEO_MODELS = Object.freeze([VEO_MODEL, VEO_FAST_MODEL]);

export const RENDER_MODE_GOOGLE_AI_MOTION = 'google-ai-motion';
export const RENDER_MODE_FAST_2D = 'fast-2d';
export const GOOGLE_AI_MOTION = RENDER_MODE_GOOGLE_AI_MOTION;
export const FAST_2D_STAGE = RENDER_MODE_FAST_2D;

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

const cleanText = (value, max = 300) =>
  String(value ?? '').replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const slug = (value) =>
  cleanText(value, 60).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'scene';

function settingValue(source, names) {
  if (!source || typeof source !== 'object') return '';
  for (const name of names) {
    const value = source[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function envValue(names) {
  const env = typeof process !== 'undefined' ? process.env : {};
  for (const name of names) {
    if (typeof env?.[name] === 'string' && env[name].trim()) return env[name].trim();
  }
  return '';
}

function firstSetting(settings, overrides, names) {
  return settingValue(overrides, names) || settingValue(settings, names);
}

// Normalise every spelling the UI/tests use for the two render modes:
// 'google-ai-motion' | 'google-ai' | 'gemini-omni' | 'veo' | 'ai-motion'
// all mean Google AI Motion; 'fast-2d' | '2d' | 'local-2d' (and anything
// unknown, including undefined) means the clean local 2D stage.
export function normalizeRenderMode(value) {
  const raw = cleanText(value, 60).toLowerCase();
  if (!raw) return RENDER_MODE_FAST_2D;
  if (raw.includes('2d')) return RENDER_MODE_FAST_2D;
  if (raw.includes('google') || raw.includes('gemini') || raw.includes('omni') ||
      raw.includes('veo') || raw.includes('vertex') || raw.includes('ai-motion') ||
      raw.includes('ai motion') || raw === 'ai') {
    return RENDER_MODE_GOOGLE_AI_MOTION;
  }
  return RENDER_MODE_FAST_2D;
}
export const normalizeVideoRenderMode = normalizeRenderMode;
export function isGoogleAiRenderMode(value) {
  return normalizeRenderMode(value) === RENDER_MODE_GOOGLE_AI_MOTION;
}
export const isGoogleAiMotionMode = isGoogleAiRenderMode;

// Map free-form provider spellings onto 'vertex' | 'gemini-omni' | null.
export function normalizeVideoProvider(value) {
  const raw = cleanText(value, 60).toLowerCase();
  if (!raw || raw === 'auto') return null;
  if (raw.includes('vertex') || raw.includes('veo') || raw.includes('aiplatform')) return 'vertex';
  if (raw.includes('gemini') || raw.includes('omni') || raw.includes('developer')) return 'gemini-omni';
  return null;
}
export const normalizeGoogleVideoProvider = normalizeVideoProvider;

/**
 * Resolve which Google AI video provider a render should use.
 *
 * Preference: an explicit provider/model override, then the Settings video
 * provider, then auto — Vertex AI when a project + access token are
 * configured in Settings (an explicit extra setup), otherwise Gemini Omni
 * with the saved Gemini API key. Returns `configured: false` (with a
 * human-readable `reason`) when neither path is usable, so the caller can
 * fall back to the 2D stage without attempting any network call.
 */
export function resolveGoogleVideoConfig(settings = {}, overrides = {}) {
  const geminiApiKey = firstSetting(settings, overrides, [
    'geminiApiKey', 'gemini', 'googleApiKey', 'googleGeminiApiKey', 'apiKey',
  ]) || envValue(['WWS_GEMINI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GEMINI_API_KEY', 'GOOGLE_API_KEY']);
  const vertexProject = firstSetting(settings, overrides, [
    'vertexProject', 'googleCloudProject', 'gcpProject', 'projectId', 'vertexProjectId',
  ]) || envValue(['WWS_VERTEX_PROJECT', 'VERTEX_PROJECT', 'GOOGLE_CLOUD_PROJECT', 'GCP_PROJECT']);
  const vertexLocation = firstSetting(settings, overrides, [
    'vertexLocation', 'googleCloudLocation', 'cloudLocation', 'location',
  ]) || envValue(['WWS_VERTEX_LOCATION', 'VERTEX_LOCATION', 'GOOGLE_CLOUD_LOCATION']) || 'us-central1';
  const vertexAccessToken = firstSetting(settings, overrides, [
    'vertexAccessToken', 'vertexToken', 'googleAccessToken', 'accessToken', 'oauthToken',
  ]) || envValue(['WWS_VERTEX_ACCESS_TOKEN', 'VERTEX_ACCESS_TOKEN', 'GOOGLE_ACCESS_TOKEN', 'GOOGLE_CLOUD_ACCESS_TOKEN']);
  const requestedModel = firstSetting(settings, overrides, [
    'model', 'veoModel', 'vertexModel', 'videoModel', 'googleAiModel', 'geminiOmniModel', 'geminiVideoModel',
  ]);
  const explicitProvider =
    normalizeVideoProvider(firstSetting(settings, overrides, ['videoProvider', 'googleAiProvider', 'provider', 'vertexProvider'])) ||
    (requestedModel && VEO_MODELS.includes(requestedModel) ? 'vertex' : null) ||
    (requestedModel && requestedModel.startsWith('gemini-omni') ? 'gemini-omni' : null);
  const vertexConfigured = Boolean(vertexProject && vertexAccessToken);
  const geminiConfigured = Boolean(geminiApiKey);
  const provider = explicitProvider || (vertexConfigured ? 'vertex' : geminiConfigured ? 'gemini-omni' : null);
  const fast = /fast/i.test(requestedModel || '') ||
    overrides.fast === true || settings?.veoFast === true || settings?.videoFast === true;
  const model = provider === 'vertex'
    ? (VEO_MODELS.includes(requestedModel) ? requestedModel : fast ? VEO_FAST_MODEL : VEO_MODEL)
    : GEMINI_OMNI_MODEL;
  return {
    configured: Boolean(provider),
    provider,
    model,
    geminiApiKey,
    vertexProject,
    vertexLocation: /^[a-z0-9-]+$/i.test(vertexLocation) ? vertexLocation : 'us-central1',
    vertexAccessToken,
    accessToken: vertexAccessToken,
    veoModel: model,
    reason: provider ? '' : 'no Google AI video credentials configured (save a Gemini key, or a Vertex project + access token, in Settings)',
  };
}
export const resolveVideoSettings = resolveGoogleVideoConfig;
export const getGoogleVideoConfig = resolveGoogleVideoConfig;
export const resolveGoogleAiVideoConfig = resolveGoogleVideoConfig;

// --- prompt + character references -----------------------------------------

function locationText(scene = {}) {
  const loc = scene?.location;
  if (!loc || typeof loc !== 'object') return '';
  return [loc.customPlace, loc.city, loc.state, loc.country, loc.settingLabel]
    .map((part) => cleanText(part, 60)).filter(Boolean).join(', ');
}

function linesFromContext(context = {}) {
  const candidates = [
    context.segmentLines, context.lines, context.dialogue, context.segment?.lines, context.scene?.lines,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.length) return candidate;
  }
  return [];
}

export function activeCastMembers(cast = [], context = {}) {
  const members = (Array.isArray(cast) ? cast : []).filter(Boolean);
  const wanted = context.castIds || context.presentCastIds || context.activeCastIds || context.segment?.castIds;
  if (Array.isArray(wanted) && wanted.length) {
    const wantedSet = new Set(wanted.map((id) => String(id).toUpperCase()));
    const picked = members.filter((m) => wantedSet.has(String(m?.id ?? '').toUpperCase()));
    if (picked.length) return picked;
  }
  const lines = linesFromContext(context);
  if (lines.length) {
    const speakers = new Set(lines.map((l) => String(l?.speaker ?? '').toUpperCase()).filter(Boolean));
    const picked = members.filter((m) => speakers.has(String(m?.id ?? '').toUpperCase()));
    if (picked.length) return picked;
  }
  const placements = context.scene?.placements || context.placements;
  if (Array.isArray(placements) && placements.length) {
    const placed = new Set(placements.map((p) => String(p?.castId ?? '').toUpperCase()));
    const picked = members.filter((m) => placed.has(String(m?.id ?? '').toUpperCase()));
    if (picked.length) return picked;
  }
  return members;
}

function memberLooksLikeObject(member) {
  return Boolean(member && typeof member === 'object');
}

export function collectCharacterReferences(cast = [], context = {}, {limit = 3} = {}) {
  const members = activeCastMembers(cast, context);
  const references = [];
  for (const member of members) {
    if (!memberLooksLikeObject(member)) continue;
    const raw = member.spriteUrl || member.portraitUrl || member.imageUrl || member.sprite || member.portrait;
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const text = raw.trim();
    const dataMatch = DATA_IMAGE.exec(text);
    if (dataMatch) {
      references.push({
        castId: String(member.id ?? '').toUpperCase(),
        name: cleanText(member.name || member.id, 40),
        mimeType: dataMatch[1],
        data: dataMatch[2],
        dataUrl: text,
        source: 'sprite',
      });
    } else if (/^https:\/\//i.test(text)) {
      references.push({
        castId: String(member.id ?? '').toUpperCase(),
        name: cleanText(member.name || member.id, 40),
        mimeType: text.toLowerCase().includes('.png') ? 'image/png' : 'image/jpeg',
        uri: text,
        url: text,
        source: 'sprite',
      });
    }
    // Emoji-only portraits (e.g. "🐶") are not usable image references; the
    // character is still named in the prompt text below.
    if (references.length >= Math.max(1, limit)) break;
  }
  return references;
}
export const collectCharacterReferenceImages = collectCharacterReferences;
export const characterReferences = collectCharacterReferences;

/**
 * Build the text-to-video prompt for one scene segment: the exact house
 * style line first, then the set, the active characters (consistent with
 * their reference portraits/sprites), the camera and the dialogue beats as
 * acting direction. The generated clip is silent picture only — Kokoro
 * voices, clean lower-third subtitles and the THE GOOD SIDE™ watermark are
 * added by the Remotion/FFmpeg edit, so the prompt forbids burned-in text.
 */
export function buildSceneVideoPrompt(scene = {}, context = {}) {
  const cast = Array.isArray(context.cast) ? context.cast : [];
  const lines = linesFromContext(context);
  const active = activeCastMembers(cast, context);
  const format = cleanText(context.format || scene?.format || '', 20).toLowerCase();
  const aspectRatio = context.aspectRatio || (format === 'short' || context.portrait ? '9:16' : '16:9');
  const duration = clamp(Number(context.durationSeconds) || 8, 2, 16);
  const place = locationText(scene) || cleanText(scene?.name, 80);
  const setDescription = [
    place ? `Setting: ${place}.` : '',
    cleanText(scene?.backdropPrompt, 300) ? `Set dressing: ${cleanText(scene.backdropPrompt, 300)}.` : '',
    scene?.backdropPreset ? `Location look: ${cleanText(scene.backdropPreset, 40).replace(/([a-z])([A-Z])/g, '$1 $2')}.` : '',
    scene?.timeOfDay ? `Lighting: ${cleanText(scene.timeOfDay, 20)}.` : scene?.weather && scene.weather !== 'clear' ? `Weather: ${cleanText(scene.weather, 20)}.` : '',
    scene?.camera || scene?.cameraShot ? `Camera: ${cleanText(scene.cameraShot || scene.camera, 40).replace(/-/g, ' ')}.` : '',
  ].filter(Boolean).join(' ');
  const props = (Array.isArray(scene?.props) ? scene.props : [])
    .map((p) => cleanText(p?.name, 40)).filter(Boolean).slice(0, 8);
  const characterLines = active.filter(memberLooksLikeObject).map((member) => {
    const bits = [cleanText(member.name || member.id, 40)];
    const descriptors = [member.role, member.outfit, member.personality]
      .map((v) => cleanText(v, 160)).filter(Boolean);
    if (descriptors.length) bits.push(`(${descriptors.join(' · ')})`);
    return bits.join(' ');
  }).filter(Boolean);
  const referenceNote = collectCharacterReferences(cast, context).length
    ? 'Keep every named character visually consistent with their reference portrait/sprite image (same face, hair, outfit and colors) for the whole clip.'
    : 'Keep every named character visually consistent across the whole clip.';
  const beats = lines.slice(0, 12).map((line) => {
    const who = cleanText(line?.speakerName || line?.speaker, 40).toUpperCase();
    const what = cleanText(line?.text, 200);
    return who && what ? `${who} acts out: “${what}”` : '';
  }).filter(Boolean);
  return [
    GOOGLE_AI_VIDEO_STYLE + '.',
    `A ${aspectRatio} cinematic animated clip of about ${duration} seconds for one sitcom scene${scene?.name ? ` (“${cleanText(scene.name, 80)}”)` : ''}.`,
    setDescription,
    props.length ? `On set: ${props.join(', ')}.` : '',
    characterLines.length ? `Characters in this scene: ${characterLines.join('; ')}.` : '',
    referenceNote,
    beats.length ? `Action beats in order — expressive acting, lip movement matching the moment, natural reactions from the other characters: ${beats.join(' ')}` : 'Animate the characters with expressive sitcom acting and a gentle camera move.',
    'The clip is silent picture only (no spoken dialogue, no music, no sound) — voices are recorded separately. No subtitles, captions, watermarks, logos, labels or readable text anywhere in the frame; clean lower-third subtitles and the show watermark are added later in the edit.',
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}
export const buildSitcomSceneVideoPrompt = buildSceneVideoPrompt;
export const sceneVideoPrompt = buildSceneVideoPrompt;
export const buildGoogleAiVideoPrompt = buildSceneVideoPrompt;

// --- provider response handling ----------------------------------------------

function statusOf(payload) {
  return String(
    payload?.status ?? payload?.state ?? payload?.interaction?.status ??
    payload?.operation?.status ?? payload?.response?.status ?? '',
  ).toLowerCase();
}

function isFailedPayload(payload) {
  if (!payload || typeof payload !== 'object') return true;
  if (payload.error && typeof payload.error === 'object') return true;
  return ['failed', 'failure', 'error', 'cancelled', 'canceled'].includes(statusOf(payload));
}

function isDonePayload(payload) {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.done === true) return true;
  return ['completed', 'complete', 'succeeded', 'success', 'done'].includes(statusOf(payload));
}

// Deep-search a provider payload for a video result: inline base64
// (`bytesBase64Encoded` / `data` with a video mime type) or a downloadable
// URI (`uri`, GCS URI, `fileUri`, `url`). Handles the Gemini Interactions
// step/content shapes and the Vertex Veo `generatedSamples` shape alike.
export function findVideoCandidate(value, hint = false, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 14) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findVideoCandidate(entry, hint, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const mimeType = String(value.mimeType ?? value.mime_type ?? '');
  const typeText = String(value.type ?? '');
  const inline = value.bytesBase64Encoded ?? value.bytes_base64_encoded ??
    ((mimeType.includes('video') || typeText === 'video') && typeof value.data === 'string' ? value.data : null);
  if (typeof inline === 'string' && inline.length >= 16 && /^[A-Za-z0-9+/=\s]+$/.test(inline.slice(0, 128))) {
    return {base64: inline.replace(/\s+/g, ''), mimeType: mimeType || 'video/mp4'};
  }
  const uri = value.gcsUri ?? value.fileUri ?? value.file_uri ?? value.uri ?? value.url;
  if (typeof uri === 'string' && uri.trim() &&
      (hint || mimeType.includes('video') || typeText === 'video' || typeText === 'file' ||
       /\.mp4($|\?)/i.test(uri) || uri.startsWith('gs://'))) {
    return {uri: uri.trim(), mimeType: mimeType || 'video/mp4'};
  }
  for (const [key, child] of Object.entries(value)) {
    const childHint = hint || ['video', 'videos', 'generatedSamples', 'generated_samples', 'fileData', 'file_data'].includes(key);
    const found = findVideoCandidate(child, childHint, depth + 1);
    if (found) return found;
  }
  return null;
}
export const extractVideoCandidate = findVideoCandidate;

function progressOf(options, percent, message, extra = {}) {
  try { options?.emit?.(percent, message); } catch { /* progress is best-effort */ }
  try { options?.onProgress?.({progress: percent, percent, message, stage: message, ...extra}); } catch { /* best-effort */ }
}

async function sleepFor(options, ms, signal) {
  if (typeof options?.sleepImpl === 'function') await options.sleepImpl(ms);
  else await delay(Math.max(0, ms));
  signal?.throwIfAborted?.();
}

async function fetchJson(fetchImpl, url, {method = 'GET', headers = {}, body = null, signal, timeoutMs = 60000} = {}) {
  const requestSignal = signal || AbortSignal.timeout(Math.max(1000, timeoutMs));
  const response = await fetchImpl(url, {
    method,
    redirect: method === 'GET' ? 'follow' : 'error',
    signal: requestSignal,
    headers,
    ...(body ? {body: JSON.stringify(body)} : {}),
  });
  const payload = response?.json ? await response.json().catch(() => null) : null;
  if (!response?.ok) {
    const error = new Error(`Google AI video request failed (HTTP ${response?.status ?? 'unknown'}).`);
    error.status = response?.status;
    throw error;
  }
  return payload;
}

async function downloadBuffer(fetchImpl, uri, headers, signal) {
  if (typeof uri !== 'string' || uri.startsWith('gs://')) return null;
  const response = await fetchImpl(uri, {
    method: 'GET', redirect: 'follow', signal: signal || AbortSignal.timeout(120000), headers,
  });
  if (!response?.ok) return null;
  if (typeof response.arrayBuffer === 'function') {
    return Buffer.from(new Uint8Array(await response.arrayBuffer()));
  }
  if (typeof response.text === 'function') {
    const textBody = await response.text();
    return Buffer.from(textBody, typeof response?.headers?.get === 'function' && /base64/i.test(response.headers.get('content-type') ?? '') ? 'base64' : 'utf8');
  }
  return null;
}

async function bufferFromCandidate(candidate, fetchImpl, downloadHeaders, signal) {
  if (!candidate) return null;
  if (candidate.base64) {
    try {
      const buffer = Buffer.from(candidate.base64, 'base64');
      return buffer.length ? buffer : null;
    } catch { return null; }
  }
  if (candidate.uri) return downloadBuffer(fetchImpl, candidate.uri, downloadHeaders, signal);
  return null;
}

// Poll until the provider reports completion/failure or the deadline passes.
// Returns the last payload seen (which may still be in-progress on timeout —
// the caller treats "no video found" as a graceful failure).
async function pollUntilDone({initial, pollOnce, options, signal, timeoutMs, pollIntervalMs, label}) {
  let payload = initial;
  if (isDonePayload(payload) || isFailedPayload(payload)) return payload;
  if (findVideoCandidate(payload) && isDonePayload(payload)) return payload;
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  while (Date.now() < deadline) {
    await sleepFor(options, pollIntervalMs, signal);
    signal?.throwIfAborted?.();
    payload = await pollOnce();
    if (!payload) continue;
    if (isFailedPayload(payload)) return payload;
    if (isDonePayload(payload)) return payload;
    if (findVideoCandidate(payload) && (payload.done === true || statusOf(payload) === 'completed')) return payload;
    progressOf(options, options?._progressBase ?? 50, `${label} still rendering…`);
  }
  return payload;
}

async function generateWithGeminiOmni(config, prompt, references, options, _aspectRatio) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const headers = {'Content-Type': 'application/json', 'x-goog-api-key': config.geminiApiKey, 'Api-Revision': '2026-05-20'};
  const input = [{type: 'text', text: prompt}];
  for (const ref of references) {
    if (ref.data) input.push({type: 'image', data: ref.data, mime_type: ref.mimeType});
    else if (ref.uri) input.push({type: 'image', uri: ref.uri, mime_type: ref.mimeType});
  }
  progressOf(options, options._progressBase ?? 46, `Gemini Omni (${GEMINI_OMNI_MODEL}) is generating the scene clip…`, {provider: 'gemini-omni', model: config.model});
  const created = await fetchJson(fetchImpl, GEMINI_INTERACTIONS_URL, {
    method: 'POST', headers, signal: options.signal,
    body: {
      model: config.model,
      input,
      background: true,
      store: true,
      response_format: {type: 'video', mime_type: 'video/mp4'},
    },
  });
  if (!created || isFailedPayload(created)) return null;
  const interactionId = created.id || created.interactionId || created.interaction?.id;
  let payload = created;
  if (!isDonePayload(created) && interactionId) {
    payload = await pollUntilDone({
      initial: created,
      pollOnce: () => fetchJson(fetchImpl, `${GEMINI_INTERACTIONS_URL}/${encodeURIComponent(String(interactionId))}`, {headers, signal: options.signal}),
      options, signal: options.signal,
      timeoutMs: options.timeoutMs ?? 600000,
      pollIntervalMs: options.pollIntervalMs ?? 5000,
      label: 'Gemini Omni',
    });
  }
  if (!payload || isFailedPayload(payload)) return null;
  const candidate = findVideoCandidate(payload);
  const buffer = await bufferFromCandidate(candidate, fetchImpl, {'x-goog-api-key': config.geminiApiKey}, options.signal);
  if (!buffer?.length) return null;
  return {buffer, provider: 'gemini-omni', model: config.model, operationId: interactionId ? String(interactionId) : null};
}

async function generateWithVertexVeo(config, prompt, references, options, aspectRatio) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const host = `${config.vertexLocation}-aiplatform.googleapis.com`;
  const modelPath = `projects/${config.vertexProject}/locations/${config.vertexLocation}/publishers/google/models/${config.model}`;
  const headers = {'Content-Type': 'application/json', Authorization: `Bearer ${config.vertexAccessToken}`};
  const referenceImages = references.filter((ref) => ref.data).slice(0, 3).map((ref) => ({
    image: {mimeType: ref.mimeType, bytesBase64Encoded: ref.data},
    referenceType: 'asset',
  }));
  progressOf(options, options._progressBase ?? 46, `Vertex AI Veo (${config.model}) is generating the scene clip…`, {provider: 'vertex', model: config.model});
  const created = await fetchJson(fetchImpl, `https://${host}/v1/${modelPath}:predictLongRunning`, {
    method: 'POST', headers, signal: options.signal,
    body: {
      instances: [{
        prompt,
        ...(referenceImages.length ? {referenceImages} : {}),
      }],
      parameters: {
        sampleCount: 1,
        aspectRatio,
        resolution: '1080p',
        durationSeconds: clamp(Number(options.durationSeconds) || 8, 4, 8),
        personGeneration: 'allowAll',
        generateAudio: false,
        enhancePrompt: false,
        negativePrompt: 'subtitles, captions, watermark, logo, readable text, deformed hands, low quality',
      },
    },
  });
  if (!created || isFailedPayload(created)) return null;
  const operationName = created.name || created.operation?.name;
  let payload = created;
  if (!isDonePayload(created) && operationName) {
    payload = await pollUntilDone({
      initial: created,
      pollOnce: () => fetchJson(fetchImpl, `https://${host}/v1/${operationName}`, {headers, signal: options.signal}),
      options, signal: options.signal,
      timeoutMs: options.timeoutMs ?? 600000,
      pollIntervalMs: options.pollIntervalMs ?? 5000,
      label: 'Vertex AI Veo',
    });
  }
  if (!payload || isFailedPayload(payload)) return null;
  const candidate = findVideoCandidate(payload);
  const buffer = await bufferFromCandidate(candidate, fetchImpl, {Authorization: `Bearer ${config.vertexAccessToken}`}, options.signal);
  if (!buffer?.length) return null;
  return {buffer, provider: 'vertex', model: config.model, operationId: operationName ? String(operationName) : null};
}

async function saveClipBuffer(buffer, {outputPath, outputDir, scene, index}) {
  if (outputPath) {
    const resolved = path.resolve(String(outputPath));
    await mkdir(path.dirname(resolved), {recursive: true});
    await writeFile(resolved, buffer);
    return resolved;
  }
  if (outputDir) {
    const dir = path.resolve(String(outputDir));
    await mkdir(dir, {recursive: true});
    const name = `ai-${String(index ?? 0).padStart(2, '0')}-${slug(scene?.name || scene?.id || 'scene')}.mp4`;
    const filePath = path.join(dir, name);
    await writeFile(filePath, buffer);
    return filePath;
  }
  return null;
}

/**
 * Generate one scene MP4 clip (Gemini Omni or Vertex Veo) and download it
 * locally. Accepts a single bag:
 *   {scene, cast, lines|segmentLines, segment, castIds, format,
 *    settings, provider, model, apiKey/geminiApiKey,
 *    vertexProject, vertexLocation, vertexAccessToken,
 *    outputPath|outputDir, durationSeconds, fetchImpl, signal, offline,
 *    pollIntervalMs, timeoutMs, sleepImpl, emit|onProgress}
 * or the two-argument form `generateSceneVideoClip(scene, context)`.
 *
 * Resolves to {filePath, path, buffer, bytes, provider, model, prompt,
 * sceneId, sceneName, operationId} on success, or `null` on any failure
 * (offline, unconfigured, quota, timeout) so the caller can fall back to
 * the local 2D stage. Pass `{throwOnError: true}` to get the error instead.
 */
export async function generateSceneVideoClip(input = {}, maybeContext = {}) {
  const merged = (input && typeof input === 'object' && (input.scene || input.backdropPreset || input.name || input.id))
    ? {...(maybeContext && typeof maybeContext === 'object' ? maybeContext : {}), ...input, scene: input.scene || input}
    : {...input, ...(maybeContext && typeof maybeContext === 'object' ? maybeContext : {})};
  const options = merged;
  const scene = merged.scene && typeof merged.scene === 'object' ? merged.scene : {};
  const settings = {...(merged.settings && typeof merged.settings === 'object' ? merged.settings : {})};
  const offline = merged.offline === true || settings.offline === true;
  try {
    if (offline) return null;
    const config = resolveGoogleVideoConfig(settings, merged);
    if (!config.configured) return null;
    options.signal?.throwIfAborted?.();
    const cast = Array.isArray(merged.cast) ? merged.cast : [];
    const context = {
      cast,
      castIds: merged.castIds || merged.presentCastIds || merged.segment?.castIds,
      segment: merged.segment,
      lines: linesFromContext(merged),
      segmentLines: merged.segmentLines,
      format: merged.format,
      aspectRatio: merged.aspectRatio,
      durationSeconds: merged.durationSeconds,
      portrait: merged.format === 'short',
      scene,
    };
    const prompt = cleanText(merged.prompt, 6000) || buildSceneVideoPrompt(scene, context);
    const references = Array.isArray(merged.references) && merged.references.length
      ? merged.references
      : collectCharacterReferences(cast, context);
    const aspectRatio = merged.aspectRatio || (merged.format === 'short' || merged.portrait ? '9:16' : '16:9');
    const generated = config.provider === 'vertex'
      ? await generateWithVertexVeo(config, prompt, references, options, aspectRatio)
      : await generateWithGeminiOmni(config, prompt, references, options, aspectRatio);
    if (!generated?.buffer?.length) return null;
    const filePath = await saveClipBuffer(generated.buffer, {
      outputPath: merged.outputPath || merged.outputFile || merged.filePath,
      outputDir: merged.outputDir || merged.dir || merged.directory,
      scene,
      index: merged.index,
    });
    progressOf(options, options._progressBase ?? 48, `Google AI scene clip ready (${generated.provider} · ${generated.model})`, {provider: generated.provider, model: generated.model});
    return {
      filePath,
      path: filePath,
      outputPath: filePath,
      buffer: generated.buffer,
      bytes: generated.buffer.length,
      mimeType: 'video/mp4',
      provider: generated.provider,
      model: generated.model,
      prompt,
      sceneId: cleanText(scene.id || merged.sceneId, 80),
      sceneName: cleanText(scene.name || merged.sceneName, 80),
      operationId: generated.operationId,
      interactionId: generated.provider === 'gemini-omni' ? generated.operationId : undefined,
      operationName: generated.provider === 'vertex' ? generated.operationId : undefined,
      source: 'google-ai-motion',
    };
  } catch (error) {
    if (options.throwOnError) throw error;
    return null; // quota / offline / timeout / malformed payload → 2D fallback
  }
}
export const generateGoogleAiVideoClip = generateSceneVideoClip;
export const generateVeoVideoClip = generateSceneVideoClip;
export const generateSceneVideo = generateSceneVideoClip;
export const createSceneVideoClip = generateSceneVideoClip;

/**
 * Generate clips for a list of scene jobs sequentially (providers are
 * long-running; parallel calls would just burn quota). `jobs` is an array
 * of per-scene bags like generateSceneVideoClip's input, or a single bag
 * with a `jobs`/`scenes`/`segments` array plus shared options. Resolves to
 * an array aligned with the jobs, with `null` for each failed scene.
 */
export async function generateSceneVideoClips(jobsOrInput = {}, maybeOptions = {}) {
  const shared = (jobsOrInput && !Array.isArray(jobsOrInput) && typeof jobsOrInput === 'object')
    ? {...jobsOrInput, ...(maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {})}
    : {...(maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {})};
  const jobs = Array.isArray(jobsOrInput)
    ? jobsOrInput
    : (shared.jobs || shared.scenes || shared.segments || []);
  const clips = [];
  for (let index = 0; index < jobs.length; index++) {
    const job = jobs[index] && typeof jobs[index] === 'object' ? jobs[index] : {};
    const clip = await generateSceneVideoClip({
      ...shared,
      ...job,
      scene: job.scene || job,
      cast: job.cast || shared.cast,
      lines: job.lines || job.segmentLines || job.dialogue || shared.lines,
      segment: job.segment || shared.segment,
      index: job.index ?? index,
      outputDir: job.outputDir || shared.outputDir,
      outputPath: job.outputPath,
    }).catch(() => null);
    clips.push(clip);
  }
  return clips;
}
export const generateGoogleAiVideoClips = generateSceneVideoClips;
export const generateVeoClips = generateSceneVideoClips;
export const generateSceneVideos = generateSceneVideoClips;
