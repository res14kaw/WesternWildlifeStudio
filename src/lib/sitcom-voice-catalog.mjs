// Expressive neural voice catalog for THE GOOD SIDE sits — pure data and
// mapping helpers shared by the browser studio (voice pickers), the server
// renderer (src/lib/sitcom-voices.mjs does the actual synthesis) and the AI
// Director. No Node APIs here, so the browser can import it directly.
//
// Primary engine: Microsoft Edge neural voices (edge-tts, scripts/
// edge_narration.py) with a distinct voice, rate and pitch lift per
// character. The local Kokoro catalogue (src/lib/universal-audio.mjs) stays
// the offline fallback per line; the renderer records which engine spoke
// every line in its receipt.
import {GOOD_SIDE_ROSTER} from './good-side.mjs';

export const EDGE_VOICE_PATTERN = /^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/;

export function isEdgeVoiceId(value) {
  return typeof value === 'string' && EDGE_VOICE_PATTERN.test(value);
}

// Real, widely-available Edge neural voices. Labels carry the character beat
// the voice sells so the dropdown reads like casting, not a parts list.
export const EDGE_VOICES = Object.freeze([
  {id: 'en-US-ChristopherNeural', label: 'Christopher — warm young male', gender: 'Male', language: 'American English'},
  {id: 'en-US-GuyNeural', label: 'Guy — upbeat young male', gender: 'Male', language: 'American English'},
  {id: 'en-US-EricNeural', label: 'Eric — bright teen male', gender: 'Male', language: 'American English'},
  {id: 'en-US-BrianNeural', label: 'Brian — warm adult male', gender: 'Male', language: 'American English'},
  {id: 'en-US-AriaNeural', label: 'Aria — dry teen female', gender: 'Female', language: 'American English'},
  {id: 'en-US-JennyNeural', label: 'Jenny — friendly narrator female', gender: 'Female', language: 'American English'},
  {id: 'en-US-SaraNeural', label: 'Sara — earnest teen female', gender: 'Female', language: 'American English'},
  {id: 'en-US-AnaNeural', label: 'Ana — soft young female', gender: 'Female', language: 'American English'},
  {id: 'en-GB-SoniaNeural', label: 'Sonia — sweet British female', gender: 'Female', language: 'British English'},
  {id: 'en-GB-RyanNeural', label: 'Ryan — cheeky British male', gender: 'Male', language: 'British English'},
  {id: 'en-AU-WilliamNeural', label: 'William — laid-back Australian male', gender: 'Male', language: 'Australian English'},
  {id: 'en-AU-NatashaNeural', label: 'Natasha — crisp Australian female', gender: 'Female', language: 'Australian English'},
  {id: 'en-US-AndrewNeural', label: 'Andrew — calm adult male (Ames, proposed)', gender: 'Male', language: 'American English'},
  {id: 'en-US-AvaNeural', label: 'Ava — expressive adult female (Karen, proposed)', gender: 'Female', language: 'American English'},
  {id: 'en-US-DavisNeural', label: 'Davis — quick young male (Kev, proposed)', gender: 'Male', language: 'American English'},
  {id: 'en-US-JasonNeural', label: 'Jason — deep relaxed male (Miles, proposed)', gender: 'Male', language: 'American English'},
]);

// Show-bible casting: one distinct neural voice per principal character —
// exactly the official 12-character ensemble (src/lib/good-side.mjs), with
// Ames/James/Josh/Karen/Kev/Miles PROPOSED / NOT CANON until approved.
export const CAST_EDGE_VOICES = Object.freeze(
  Object.fromEntries(GOOD_SIDE_ROSTER.map((member) => [member.id, member.edgeVoice])),
);
// Legacy pre-roster principals (Ezekiel, Deacon) stay playable for saved
// Season 1 scripts via fallback lookup, but they are NOT official cast and
// never appear in CAST_EDGE_VOICES / CAST_SAPI_VOICES above.
export const LEGACY_CAST_EDGE_VOICES = Object.freeze({
  EZEKIEL: 'en-US-EricNeural',
  DEACON: 'en-US-AnaNeural',
});

export const NARRATOR_EDGE_VOICE = 'en-US-JennyNeural';
// Official teen cast (Ezekiel is legacy-only now; kept on the teen profile
// inside edgeProfileForCast/sapiProfileForCast so saved scripts still play).
export const TEEN_EDGE_CAST_IDS = Object.freeze(['NOAH', 'GRACE', 'CALEB', 'GABRIEL']);
const TEEN_EDGE_SET = new Set(TEEN_EDGE_CAST_IDS);
const LEGACY_TEEN_EDGE_SET = new Set(['EZEKIEL']);

// Per-character expressive profile. Edge rate is a percent (-50..+100 in the
// service; our script clamps to -20..+20) and pitch is Hz in the bundled
// script's -12..+12 window, so teen lift is expressed there (+2 semitones
// ≈ +10–12 Hz over a teen base) and stays in range. The Kokoro fallback
// keeps its own speed/pitch fields untouched.
export function edgeProfileForCast(castIdOrMember) {
  const id = String(
    typeof castIdOrMember === 'string' ? castIdOrMember : castIdOrMember?.id ?? '',
  ).toUpperCase();
  if (TEEN_EDGE_SET.has(id) || LEGACY_TEEN_EDGE_SET.has(id)) return {rate: 15, pitchHz: 10};
  if (id === 'DUKE') return {rate: 8, pitchHz: -8};
  if (id === 'PASTORMIKE') return {rate: -2, pitchHz: -3};
  if (id === 'DEACON') return {rate: -5, pitchHz: -10};
  if (id === 'NARRATOR') return {rate: -2, pitchHz: 0};
  // Proposed-member defaults (until approved character bible sizes them).
  if (id === 'JOSH') return {rate: 10, pitchHz: 6};
  if (id === 'KEV') return {rate: 12, pitchHz: 4};
  if (id === 'KAREN') return {rate: 3, pitchHz: 5};
  if (id === 'AMES') return {rate: 0, pitchHz: -4};
  if (id === 'JAMES') return {rate: 2, pitchHz: -2};
  if (id === 'MILES') return {rate: -3, pitchHz: -7};
  return {rate: 0, pitchHz: 0};
}

export function edgeVoiceForCast(memberOrId, kokoroVoiceId = '') {
  if (memberOrId && typeof memberOrId === 'object') {
    if (isEdgeVoiceId(memberOrId.edgeVoice)) return memberOrId.edgeVoice;
    if (isEdgeVoiceId(memberOrId.voice)) return memberOrId.voice;
    const byId = CAST_EDGE_VOICES[String(memberOrId.id ?? '').toUpperCase()]
      ?? LEGACY_CAST_EDGE_VOICES[String(memberOrId.id ?? '').toUpperCase()];
    if (byId) return byId;
    return genderFallbackEdgeVoice(String(memberOrId.voice ?? kokoroVoiceId));
  }
  const id = String(memberOrId ?? '').toUpperCase();
  if (id === 'NARRATOR') return NARRATOR_EDGE_VOICE;
  return CAST_EDGE_VOICES[id] ?? LEGACY_CAST_EDGE_VOICES[id] ?? genderFallbackEdgeVoice(kokoroVoiceId);
}

export function genderFallbackEdgeVoice(kokoroVoiceId = '') {
  // Kokoro ids encode gender at index 1 (af_/am_…): keep the nearest neural
  // casting when a custom character has no explicit Edge voice.
  return String(kokoroVoiceId)[1] === 'f' ? 'en-US-SaraNeural' : 'en-US-GuyNeural';
}

export function sanitizeEdgeVoice(value, fallback = '') {
  return isEdgeVoiceId(value) ? value : fallback;
}

// ---------------------------------------------------------------------------
// Windows SAPI / OneCore tier (second in the chain: Edge neural first, then
// the natural installed Windows voices, then the local Kokoro WAV fallback).
// Windows 10/11 ships neural OneCore voices (Aria, Jenny, Guy, Christopher…)
// alongside the classic SAPI5 voices (David, Zira, Mark…); System.Speech
// enumerates both, so each character lists ordered installed-voice name
// preferences — the first installed match speaks the line, keeping one
// distinct, human-sounding voice per character on every Windows box.
// ---------------------------------------------------------------------------
// Exactly the official 12 (from GOOD_SIDE_ROSTER — one distinct first-pick
// Windows voice per character), legacy Ezekiel/Deacon kept separately below.
export const CAST_SAPI_VOICES = Object.freeze(
  Object.fromEntries(GOOD_SIDE_ROSTER.map((member) => [member.id, Object.freeze([...member.sapiVoices])])),
);
export const LEGACY_CAST_SAPI_VOICES = Object.freeze({
  EZEKIEL: Object.freeze(['Eric', 'Christopher', 'Guy', 'David']),
  DEACON: Object.freeze(['Ana', 'Aria', 'Jenny', 'Sonia']),
});
export const NARRATOR_SAPI_VOICES = Object.freeze(['Jenny', 'Aria', 'Sonia', 'Zira']);
const TEEN_SAPI_SET = new Set(TEEN_EDGE_CAST_IDS);

// Windows SAPI expressive profile per character: rate is on the SAPI scale
// (-10..10, ≈10% tempo per step) and pitch is semitones, applied as SSML
// prosody (System.Speech has no pitch property). Teens get the same lift as
// the Edge tier (faster, +2 semitones); Duke drops low; Pastor Mike stays
// warm and unhurried. Mirrors edgeProfileForCast's intent per engine.
export function sapiProfileForCast(castIdOrMember) {
  const id = String(
    typeof castIdOrMember === 'string' ? castIdOrMember : castIdOrMember?.id ?? '',
  ).toUpperCase();
  const prefs = id === 'NARRATOR'
    ? NARRATOR_SAPI_VOICES
    : (CAST_SAPI_VOICES[id] ?? LEGACY_CAST_SAPI_VOICES[id] ?? (String(castIdOrMember?.voice ?? '')[1] === 'f'
      ? CAST_SAPI_VOICES.GRACE
      : CAST_SAPI_VOICES.CALEB));
  let rate = 0;
  let pitchSemitones = 0;
  if (TEEN_SAPI_SET.has(id) || LEGACY_TEEN_EDGE_SET.has(id)) { rate = 2; pitchSemitones = 2; }
  else if (id === 'DUKE') { rate = 1; pitchSemitones = -1.5; }
  else if (id === 'PASTORMIKE') { rate = 0; pitchSemitones = -0.5; }
  else if (id === 'DEACON') { rate = -1; pitchSemitones = -2; }
  else if (id === 'JOSH') { rate = 1; pitchSemitones = 1; }
  else if (id === 'KEV') { rate = 2; pitchSemitones = 0.5; }
  else if (id === 'KAREN') { rate = 0; pitchSemitones = 1; }
  else if (id === 'AMES') { rate = 0; pitchSemitones = -0.5; }
  else if (id === 'JAMES') { rate = 0; pitchSemitones = -0.5; }
  else if (id === 'MILES') { rate = -1; pitchSemitones = -1.5; }
  return {rate, pitchSemitones, voicePreferences: [...prefs]};
}

// Resolve the SAPI profile for one synthesis line: an explicit sapiVoice /
// speaker / member id wins; otherwise the Edge voice id is reverse-mapped to
// its cast member so the Windows tier keeps the same character.
export function sapiProfileForLine(line = {}) {
  const explicit = typeof line?.sapiVoice === 'string' && line.sapiVoice.trim()
    ? line.sapiVoice.split(/[;|,]/).map((v) => v.trim()).filter(Boolean)
    : null;
  const speaker = String(line?.speaker ?? '').toUpperCase();
  const byEdge = Object.entries(CAST_EDGE_VOICES).find(([, voice]) => voice === line?.voice)?.[0];
  const profile = sapiProfileForCast(speaker && speaker !== 'NARRATOR' ? speaker : (byEdge ?? speaker));
  return explicit ? {...profile, voicePreferences: explicit} : profile;
}

export function sapiVoiceForCast(castIdOrMember) {
  return sapiProfileForCast(castIdOrMember).voicePreferences[0] ?? '';
}
