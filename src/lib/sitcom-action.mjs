// Interactive body language for the 2D sitcom stage.
//
// deriveStageAction() turns a dialogue line, a placement's authored pose and
// the scene's furniture into a concrete stage action: the character sits in
// the diner booth, kneels to pick up the dropped notebook, leans in for the
// line, sips from the held coffee cup, or eats from the plate — instead of
// every figure standing in one neutral pose. The render composition
// (src/video/sitcom.jsx) and the live studio stage both consume this so
// previews and exports perform identically.
//
// Pure module: keyword rules over the line text (the audience can *see* the
// action the line is about), an authored placement pose always available as
// the fallback, then the scene's seating (booth/pews/car seats/sofa mean the
// cast is sitting unless the line says otherwise).

export const STAGE_POSES = Object.freeze([
  'standing', 'walking', 'sitting', 'leaning', 'kneeling', 'bending',
  'holdingCup', 'eating', 'gesturing',
]);

const POSE_SET = new Set(STAGE_POSES);

// Scene headers used by paste-ready sitcom screenplays. Keep this parser
// small and shared so the browser stage, script planner, and render packet
// agree on the location/time/framing attached to a scene.
export function parseSceneHeader(line) {
  const match = /^\[SCENE\s+(\d+)\s*\|\s*LOCATION:\s*([^|\]]+?)\s*\|\s*TIME:\s*([^|\]]+?)\s*\|\s*FRAMING:\s*([^\]]+?)\s*\]$/i.exec(String(line ?? '').trim());
  if (!match) return null;
  const location = match[2].trim();
  const time = match[3].trim();
  const framing = match[4].trim().toLowerCase().replace(/\s+/g, '-');
  if (!location || !time || !framing) return null;
  return Object.freeze({
    number: Number(match[1]),
    location,
    time,
    framing,
    heading: `SCENE ${Number(match[1])}: ${location} - ${time}`,
  });
}

// Writers/directors say "sipping"; the puppet rig calls the same beat holdingCup.
const POSE_ALIASES = Object.freeze({sipping: 'holdingCup', seated: 'sitting', standingUp: 'standing'});
export function sanitizeStagePose(value) {
  const v = String(value ?? '').trim();
  if (POSE_ALIASES[v]) return POSE_ALIASES[v];
  return POSE_SET.has(v) ? v : '';
}

// Per-beat blocking metadata a script line may carry inside its speaker tag:
// [NOAH pose=sitting prop="Coffee cup" emotion=nervous eyeLine=partner]
// pose comes from STAGE_POSES (+ the sipping alias), emotion from this played-
// feeling vocabulary, and eyeLineTarget names who/what the eyes land on.
export const BEAT_EMOTIONS = Object.freeze([
  'nervous', 'excited', 'happy', 'sincere', 'determined', 'embarrassed',
  'shocked', 'smug', 'frustrated', 'angry', 'sad', 'proud', 'sheepish', 'delighted',
]);
const BEAT_EMOTION_SET = new Set(BEAT_EMOTIONS);
export function sanitizeBeatEmotion(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return BEAT_EMOTION_SET.has(v) ? v : '';
}

// Map a played emotion onto the stage's expression keys; null = keep the
// text-derived expression (expressionForLineText) for that line.
const EMOTION_EXPRESSIONS = Object.freeze({
  nervous: 'shocked', embarrassed: 'shocked', shocked: 'shocked', sheepish: 'shocked',
  smug: 'smug', proud: 'smug',
  frustrated: 'frustrated', angry: 'frustrated', sad: 'frustrated',
  excited: 'talking', happy: 'talking', sincere: 'talking', determined: 'talking', delighted: 'talking',
});
export function expressionForEmotion(emotion) {
  return EMOTION_EXPRESSIONS[sanitizeBeatEmotion(emotion)] ?? '';
}

export const EYE_LINE_TARGETS = Object.freeze(['partner', 'camera', 'prop', 'shoulder-left', 'shoulder-right']);
const EYE_LINE_SET = new Set(EYE_LINE_TARGETS);
// An eye-line target is a named look target: a cast ID (GRACE), the scene
// partner, the camera, the held prop, or Noah's left/right shoulder.
export function sanitizeEyeLineTarget(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v || v.length > 24) return '';
  if (EYE_LINE_SET.has(v)) return v;
  return /^[a-z][a-z0-9_-]{1,23}$/.test(v) ? v.toUpperCase() : '';
}

// Parse the inside of a [SPEAKER ...] tag into speaker + beat metadata.
// Legacy tags ([NOAH], [PASTOR MIKE]) keep working: with no key=value pairs
// the whole tag is the speaker. Returns null for non-speaker tags ([SFX: …]).
export function parseBeatTag(inner) {
  const raw = String(inner ?? '').trim();
  if (!raw || raw.includes(':')) return null;
  const metaText = /=/.test(raw) ? raw : '';
  const speakerToken = metaText ? raw.split(/\s+/, 1)[0] : raw;
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(speakerToken)) {
    // Legacy spaced / hyphenated speaker tags ("PASTOR MIKE" / "Pastor-Mike"
    // -> PASTORMIKE) have no pairs; the official 12-name roster slugs the
    // same way (see canonicalCastIdForTag in good-side.mjs).
    if (metaText || !/^[A-Za-z][A-Za-z0-9_ -]*$/.test(raw)) return null;
    const legacy = raw.toUpperCase().replace(/[^A-Z0-9]+/g, '');
    return legacy ? {speaker: legacy, pose: '', prop: '', emotion: '', eyeLineTarget: ''} : null;
  }
  const speaker = speakerToken.toUpperCase();
  const fields = {speaker, pose: '', prop: '', emotion: '', eyeLineTarget: ''};
  if (!metaText) return fields;
  const pairs = raw.slice(speakerToken.length).match(/([A-Za-z]+)=("[^"]*"|[^\s]+)/g) ?? [];
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const key = pair.slice(0, eq).toLowerCase();
    const value = pair.slice(eq + 1).replace(/^"|"$/g, '').trim();
    if (key === 'pose') fields.pose = sanitizeStagePose(value);
    else if (key === 'prop') fields.prop = value && value.toLowerCase() !== 'none' ? value.replace(/\s+/g, ' ').slice(0, 40) : '';
    else if (key === 'emotion') fields.emotion = sanitizeBeatEmotion(value);
    else if (key === 'eyeline' || key === 'eyelinetarget') fields.eyeLineTarget = sanitizeEyeLineTarget(value);
  }
  return fields;
}

// Seat furniture in a composed world means placed characters are sitting.
export const SITTING_SEATING = Object.freeze([
  'booth', 'pews', 'carSeats', 'sofa', 'sofaCircle', 'cafeTables', 'desks',
  'kitchenTable', 'readingTables', 'newsDesk', 'mallBenches', 'bedEdge',
  'parkBench', 'patioChairs', 'beachChairs', 'arcadeStools',
]);

export function deriveStageAction({text = '', placementPose = '', seating = '', propNames = []} = {}) {
  const t = String(text ?? '').toLowerCase();
  const authored = sanitizeStagePose(placementPose);
  const propText = (propNames ?? []).join(' ').toLowerCase();
  const held = (name, icon) => ({name, icon});
  let heldProp = null;

  const poseFor = () => {
    if (/\b(kneel|kneeling|on my knees|get down on)\b/.test(t)) return 'kneeling';
    if (/\b(pick (?:it|that|this|the \w+) up|bend(?:ing)? down|lean(?:ing)? down|dropped|i dropped|fell on the|tie my shoe)\b/.test(t)) return 'bending';
    if (/\b(sip|coffee|latte|mug|cappuccino|espresso|tea cup|hot chocolate)\b/.test(t) || /\bcoffee cup\b/.test(propText) && /\b(sip|drink|coffee)\b/.test(t)) {
      heldProp = held('Coffee cup', '☕');
      return 'holdingCup';
    }
    if (/\b(eat|bite|pizza|burger|pancake|fries|snack|plate of|fork|breakfast|lunch|dinner|sandwich)\b/.test(t)) {
      heldProp = held(/\bpizza\b/.test(t) ? 'Pizza slice' : /\bpancake/.test(t) ? 'Plate of pancakes' : 'Plate', '🍽️');
      return 'eating';
    }
    if (/\b(sit|sits|sitting|seat|booth|pew|sofa|couch|chair)\b/.test(t)) {
      heldProp = /\bcoffee\b/.test(propText) ? held('Coffee cup', '☕') : null;
      return 'sitting';
    }
    if (/\b(lean|leans|leaning)\b/.test(t)) return 'leaning';
    if (/\b(walk|walks|walking|enter|entered|arrive|arrives|run (?:to|over)|hurry over)\b/.test(t)) return 'walking';
    if (authored) return authored;
    if (SITTING_SEATING.includes(seating)) {
      if (/\b(coffee|latte|mug)\b/.test(propText)) heldProp = held('Coffee cup', '☕');
      return seating === 'booth' || seating === 'cafeTables' || seating === 'kitchenTable' ? 'sitting' : 'sitting';
    }
    if (t && /[!?]$/.test(t.trim())) return 'gesturing';
    return 'standing';
  };

  const pose = poseFor();
  // A held cup/plate beats a generic authored pose when the line is about it,
  // but an explicitly authored *body* pose (kneeling, bending) still wins.
  if (authored && ['kneeling', 'bending', 'leaning', 'walking'].includes(authored) && !/\b(kneel|pick|bend|lean|walk|enter)\b/.test(t)) {
    return {pose: authored, heldProp};
  }
  return {pose, heldProp};
}

// Eye-line target for a listener: horizontal look toward the speaker (sign of
// x distance) and vertical look up at hovering shoulder characters. Returned
// in [-1, 1] units the puppet rigs scale into pupil/head offsets.
export function eyeLineToward({fromX = 50, toX = 50, speakerIsShoulder = false, speakerSpeaking = false} = {}) {
  const dx = Math.max(-1, Math.min(1, (Number(toX) - Number(fromX)) / 25));
  return {
    dx: speakerSpeaking || Number.isFinite(Number(toX)) ? dx : 0,
    dy: speakerIsShoulder ? -1 : 0,
  };
}

// --- Conversation auto-flip --------------------------------------------------
// A figure faces +1 (stage right) or -1 (stage left) toward whoever it is
// addressing: the active speaker while listening, and its scene partner
// while speaking. Equal/invalid positions keep the fallback side so a
// centre-stage figure never snaps randomly. Shared by the Remotion stage
// (src/video/sitcom.jsx) and the live studio preview so both perform the
// same turn.
export function facingToward(fromX, toX, fallback = 1) {
  const from = Number(fromX), to = Number(toX);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return fallback < 0 ? -1 : 1;
  return to > from ? 1 : -1;
}

export function conversationFacing({selfX = 50, speaking = false, speakerX = null, partnerX = null, idleX = null} = {}) {
  if (speaking) return facingToward(selfX, partnerX, selfX <= 50 ? 1 : -1);
  if (speakerX !== null && speakerX !== undefined) return facingToward(selfX, speakerX, selfX <= 50 ? 1 : -1);
  if (idleX !== null && idleX !== undefined) return facingToward(selfX, idleX, selfX <= 50 ? 1 : -1);
  return selfX <= 50 ? 1 : -1;
}

// Smooth a facing flip over the first frames of a new beat: the scaleX sign
// sweeps through 0 (a squash turn) instead of popping instantly when the
// active speaker changes. t is clamped 0..1 progress through the flip window.
export function flipScaleAt(previousFacing, currentFacing, t = 1) {
  const prev = previousFacing < 0 ? -1 : 1;
  const cur = currentFacing < 0 ? -1 : 1;
  const progress = Math.max(0, Math.min(1, Number(t) || 0));
  if (prev === cur || progress >= 1) return cur;
  return prev + (cur - prev) * progress;
}

// --- Multi-mouth sprite slots ------------------------------------------------
// Optional per-character talking art: `talkingOpenSprite` is the normal
// open-mouth frame while speaking; `talkingWideSprite` is the wide-open
// frame for loud vowels / exclamations. Selection rides the measured lip
// amplitude so the mouth slot changes with the actual syllables, and every
// slot falls back gracefully (wide -> open -> base sprite, open -> base ->
// wide) so a character with only one slot still animates.
export const TALKING_WIDE_LIP_THRESHOLD = 0.55;

export function mouthSpriteForMember(member = {}, {speaking = false, lip = 0} = {}) {
  const base = typeof member?.spriteUrl === 'string' ? member.spriteUrl : '';
  const open = typeof member?.talkingOpenSprite === 'string' ? member.talkingOpenSprite : '';
  const wide = typeof member?.talkingWideSprite === 'string' ? member.talkingWideSprite : '';
  if (!speaking) return {slot: base ? 'base' : '', src: base};
  const amplitude = Math.max(0, Math.min(1, Number(lip) || 0));
  if (amplitude >= TALKING_WIDE_LIP_THRESHOLD) {
    if (wide) return {slot: 'wide', src: wide};
    if (open) return {slot: 'open', src: open};
    return {slot: base ? 'base' : '', src: base};
  }
  if (open) return {slot: 'open', src: open};
  if (base) return {slot: 'base', src: base};
  return {slot: wide ? 'wide' : '', src: wide};
}

export function hasSpriteArt(member = {}) {
  return Boolean(member?.spriteUrl || member?.talkingOpenSprite || member?.talkingWideSprite);
}
