// THE GOOD SIDE — official 12-character roster + one-command
// "CREATE EPISODE:" production parser (pure module: no Node/DOM APIs, so the
// browser Studio, the server renderer, the AI Director and the CLI runner
// all share exactly the same roster, parser, continuity rules, screenplay
// generator, storyboard builder and folder-tree spec).
//
// Official ensemble (alphabetical — the show-bible order):
//   Ames, Caleb, Duke, Gabriel, Grace, James, Josh, Karen, Kev, Miles,
//   Noah, Pastor Mike
// Ames / James / Josh / Karen / Kev / Miles are flagged
// "PROPOSED / NOT CANON" until explicitly approved (--approve-proposed in
// the CLI, or an approvedCastIds list passed to these helpers). Gabriel
// (left) and Duke (right) are Noah's shoulder spirits and anchor ONLY to
// Noah — never to whoever happens to be on stage.
import {seasonOneEpisode} from './sitcom-season.mjs';
import {composeWorld} from './sitcom-world.mjs';
import {parseBeatTag, parseSceneHeader} from './sitcom-action.mjs';
import {visemeForLip, fallbackLip} from './lip-envelope.mjs';
import {directDialogueBeat, validateDirectedPanels} from './hybrid-director.mjs';

export const GOOD_SIDE_SHOW_NAME = 'THE GOOD SIDE';
export const PROPOSED_CAST_STATUS = 'PROPOSED / NOT CANON';
export const CANON_CAST_STATUS = 'CANON';

const canon = (entry) => Object.freeze({...entry, canonStatus: CANON_CAST_STATUS, status: CANON_CAST_STATUS});
const proposed = (entry) => Object.freeze({...entry, canonStatus: PROPOSED_CAST_STATUS, status: PROPOSED_CAST_STATUS});

export const GOOD_SIDE_ROSTER = Object.freeze([
  proposed({id: 'AMES', name: 'Ames', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#38BDF8', portrait: '', voice: 'am_puck', edgeVoice: 'en-US-AndrewNeural', sapiVoices: Object.freeze(['Andrew', 'David', 'Mark']), speed: 0, pitch: 1}),
  canon({id: 'CALEB', name: 'Caleb', role: '18 · Walking Disaster', personality: 'Walking disaster with golden-retriever energy. Trips over kindness on his way to help.', outfit: 'Backwards cap, hoodie, scuffed sneakers', color: '#06B6D4', portrait: '', voice: 'am_michael', edgeVoice: 'en-US-GuyNeural', sapiVoices: Object.freeze(['Guy', 'Christopher', 'Eric', 'David']), speed: 15, pitch: 1.12, teen: true}),
  canon({id: 'DUKE', name: 'Duke', role: 'Little Shoulder Devil', personality: "Noah's little shoulder devil. Tempts with snacks, shortcuts and zero regrets.", outfit: 'Tiny red cape, little horns, mischievous grin', color: '#FB923C', portrait: '😈', voice: 'am_fenrir', edgeVoice: 'en-GB-RyanNeural', sapiVoices: Object.freeze(['Ryan', 'Daniel', 'George', 'David']), speed: 5, pitch: 0.85, shoulderSlot: 'right', anchorCastId: 'NOAH'}),
  canon({id: 'GABRIEL', name: 'Gabriel', role: 'Little Shoulder Angel', personality: "Noah's little shoulder angel. Sweet, earnest, and dangerously sincere.", outfit: 'Tiny white robe, golden halo, little wings', color: '#FACC15', portrait: '😇', voice: 'bf_emma', edgeVoice: 'en-GB-SoniaNeural', sapiVoices: Object.freeze(['Sonia', 'Aria', 'Jenny', 'Libby']), speed: 15, pitch: 1.12, teen: true, shoulderSlot: 'left', anchorCastId: 'NOAH'}),
  canon({id: 'GRACE', name: 'Grace', role: '17 · Sarcastic Realist', personality: 'Dry, sarcastic realist with a soft center. Sees through every scheme in half a second.', outfit: 'Denim jacket, ponytail, eye-roll-ready', color: '#34D399', portrait: '', voice: 'af_sarah', edgeVoice: 'en-US-AriaNeural', sapiVoices: Object.freeze(['Aria', 'Jenny', 'Sara', 'Zira']), speed: 15, pitch: 1.12, teen: true}),
  proposed({id: 'JAMES', name: 'James', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#A78BFA', portrait: '', voice: 'am_liam', edgeVoice: 'en-AU-WilliamNeural', sapiVoices: Object.freeze(['William', 'Daniel', 'David']), speed: 0, pitch: 0.97}),
  proposed({id: 'JOSH', name: 'Josh', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#4ADE80', portrait: '', voice: 'am_onyx', edgeVoice: 'en-US-EricNeural', sapiVoices: Object.freeze(['Eric', 'Guy', 'Christopher', 'David']), speed: 10, pitch: 1.05}),
  proposed({id: 'KAREN', name: 'Karen', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#E8798B', portrait: '', voice: 'af_nicole', edgeVoice: 'en-US-AvaNeural', sapiVoices: Object.freeze(['Ava', 'Jenny', 'Zira']), speed: 5, pitch: 1.08}),
  proposed({id: 'KEV', name: 'Kev', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#C084FC', portrait: '', voice: 'am_echo', edgeVoice: 'en-US-DavisNeural', sapiVoices: Object.freeze(['Davis', 'Guy', 'Mark']), speed: 8, pitch: 1.02}),
  proposed({id: 'MILES', name: 'Miles', role: 'Proposed ensemble member', personality: 'PROPOSED / NOT CANON — character details pending approval.', outfit: 'TBD pending approval', color: '#2DD4BF', portrait: '', voice: 'am_santa', edgeVoice: 'en-US-JasonNeural', sapiVoices: Object.freeze(['Jason', 'David', 'Daniel']), speed: -5, pitch: 0.9}),
  canon({id: 'NOAH', name: 'Noah', role: '17 · The Overthinker', personality: 'Anxious, kind-hearted overthinker. Rehearses conversations in his head, then blurts out the honest version.', outfit: 'Flannel over a band tee, messy hair, glasses', color: '#F59E0B', portrait: '', voice: 'am_adam', edgeVoice: 'en-US-ChristopherNeural', sapiVoices: Object.freeze(['Christopher', 'Guy', 'Eric', 'David', 'Mark']), speed: 15, pitch: 1.12, teen: true}),
  canon({id: 'PASTORMIKE', name: 'Pastor Mike', role: '42 · Relatable Youth Pastor', personality: 'Relatable youth pastor who speaks fluent teen. Dad jokes, real talk, zero judgment.', outfit: 'Button-down with rolled sleeves, warm smile', color: '#F472B6', portrait: '', voice: 'am_eric', edgeVoice: 'en-US-BrianNeural', sapiVoices: Object.freeze(['Brian', 'David', 'Mark', 'Daniel']), speed: 0, pitch: 1}),
]);

// Aliases accepted in [TAG]s and prose mentions, mapped to roster IDs.
export const GOOD_SIDE_TAG_ALIASES = Object.freeze({
  PASTORMIKE: 'PASTORMIKE', PASTORMIKE2: 'PASTORMIKE',
  KEV: 'KEV', KEVIN: 'KEV',
  NOAH: 'NOAH', GRACE: 'GRACE', CALEB: 'CALEB', GABRIEL: 'GABRIEL', DUKE: 'DUKE',
  AMES: 'AMES', JAMES: 'JAMES', JOSH: 'JOSH', KAREN: 'KAREN', MILES: 'MILES',
});

export const GOOD_SIDE_CAST_IDS = Object.freeze(GOOD_SIDE_ROSTER.map((m) => m.id));
export const OFFICIAL_CAST_IDS = GOOD_SIDE_CAST_IDS;
export const CANON_CAST_IDS = Object.freeze(GOOD_SIDE_ROSTER.filter((m) => m.canonStatus === CANON_CAST_STATUS).map((m) => m.id));
export const PROPOSED_CAST_IDS = Object.freeze(GOOD_SIDE_ROSTER.filter((m) => m.canonStatus === PROPOSED_CAST_STATUS).map((m) => m.id));
export const SHOULDER_LEFT_CAST_ID = 'GABRIEL';
export const SHOULDER_RIGHT_CAST_ID = 'DUKE';
export const SHOULDER_ANCHOR_CAST_ID = 'NOAH';

const ROSTER_BY_ID = new Map(GOOD_SIDE_ROSTER.map((m) => [m.id, m]));
export function rosterMemberById(id) {
  return ROSTER_BY_ID.get(String(id ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '')) ?? null;
}
export function isOfficialCastId(id) { return Boolean(rosterMemberById(id)); }
export function isCanonCastId(id) { return rosterMemberById(id)?.canonStatus === CANON_CAST_STATUS; }
export function isProposedCastId(id) { return rosterMemberById(id)?.canonStatus === PROPOSED_CAST_STATUS; }
export function isShoulderCastId(id) {
  const member = rosterMemberById(id);
  return Boolean(member?.shoulderSlot);
}

// Canonical cast ID for any speaker tag / name spelling: "PASTOR MIKE",
// "Pastor-Mike", "pastormike" and "Pastor Mike" all resolve to PASTORMIKE;
// "Kevin" resolves to KEV; first names resolve to their roster member.
export function canonicalCastIdForTag(tag) {
  const slug = String(tag ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  if (!slug) return '';
  if (GOOD_SIDE_TAG_ALIASES[slug]) return GOOD_SIDE_TAG_ALIASES[slug];
  if (ROSTER_BY_ID.has(slug)) return slug;
  const byFirstName = GOOD_SIDE_ROSTER.find((m) => m.name.toUpperCase().replace(/[^A-Z0-9]+/g, '') === slug);
  return byFirstName?.id ?? slug;
}

export function mentionedCastIds(text) {
  const t = String(text ?? '');
  const hits = [];
  const pushAt = (id, at) => { if (id && at >= 0 && !hits.some((h) => h.id === id)) hits.push({id, at}); };
  for (const member of GOOD_SIDE_ROSTER) {
    const names = member.id === 'PASTORMIKE'
      ? ['Pastor Mike', 'Pastor']
      : member.id === 'KEV' ? ['Kev', 'Kevin'] : [member.name];
    for (const name of names) {
      const at = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').exec(t)?.index ?? -1;
      if (at >= 0) pushAt(member.id, at);
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.id);
}

export function normalizeApprovedCastIds(value) {
  const raw = Array.isArray(value)
    ? value.flatMap((v) => String(v ?? '').split(/[,\s]+/))
    : String(value ?? '').split(/[,\s]+/);
  const approved = new Set();
  for (const token of raw) {
    const id = canonicalCastIdForTag(token);
    if (isProposedCastId(id)) approved.add(id);
  }
  return [...approved];
}

// ---------------------------------------------------------------------------
// "CREATE EPISODE:" command parser.
//   CREATE EPISODE: The Good Side — Episode 2 — <Premise>
//   CREATE EPISODE: Episode 2 — <Premise>
//   CREATE EPISODE: The Good Side - S01E02 - <Premise> [--approve-proposed]
// ---------------------------------------------------------------------------
export function parseCreateEpisodeCommand(text) {
  const raw = String(text ?? '');
  const match = /CREATE\s+EPISODE\s*[:\-—–]\s*([^\n\r]+)/i.exec(raw);
  if (!match) return null;
  let rest = match[1].trim().replace(/^["“”']+|["“”']+$/g, '').trim();
  // Inline approval flags ride at the end / in brackets: --approve-proposed,
  // --approved=Ames,Kev, [approved: Ames, Kev]
  const approvedCastIds = new Set();
  const approveAll = /--approve-proposed\b/i.test(rest) || /\[approved\s*:\s*all\]/i.test(rest);
  const approvedList = /--approved[=\s:]+([A-Za-z,\s]+?)(?:\s+--|\s*\]|\s*$)/i.exec(rest)?.[1]
    ?? /\[approved\s*:\s*([^\]]+)\]/i.exec(rest)?.[1] ?? '';
  if (approvedList && !/all/i.test(approvedList)) {
    for (const id of normalizeApprovedCastIds(approvedList)) approvedCastIds.add(id);
  }
  rest = rest
    .replace(/--approve-proposed\b/gi, '')
    .replace(/--approved[=\s:]+[A-Za-z,\s]+?(?=\s+--|\s*\]|\s*$)/i, '')
    .replace(/\[approved\s*:\s*[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[—–-]\s*$/, '')
    .trim();
  let season = 1;
  let episodeNumber = null;
  let premise = rest;
  const seasonEp = /^(?:the\s+good\s+side\s*(?:[—–\-:]\s*)?)?s(\d{1,2})e(\d{1,3})\s*(?:[—–\-:]\s*)?(.*)$/i.exec(rest);
  const episodeOnly = /^(?:the\s+good\s+side\s*(?:[—–\-:]\s*)?)?(?:season\s+(\d{1,2})\s+)?episode\s+(\d{1,3})\s*(?:[—–\-:]\s*)?(.*)$/i.exec(rest);
  if (seasonEp) {
    season = clampInt(seasonEp[1], 1, 20, 1);
    episodeNumber = clampInt(seasonEp[2], 1, 999, 1);
    premise = seasonEp[3]?.trim() ?? '';
  } else if (episodeOnly) {
    season = clampInt(episodeOnly[1], 1, 20, 1);
    episodeNumber = clampInt(episodeOnly[2], 1, 999, 1);
    premise = episodeOnly[3]?.trim() ?? '';
  } else {
    premise = rest.replace(/^the\s+good\s+side\s*(?:[—–\-:]\s*)?/i, '').trim();
  }
  const explicitEpisodeNumber = episodeNumber !== null;
  if (episodeNumber === null) episodeNumber = 1;
  if (!premise) premise = seasonOneEpisode(episodeNumber)?.logline ?? '';
  const premiseTitle = cleanSpaces(premise).slice(0, 160);
  const approved = approveAll ? [...PROPOSED_CAST_IDS] : [...approvedCastIds];
  return Object.freeze({
    command: 'CREATE EPISODE',
    raw: raw.trim(),
    showName: GOOD_SIDE_SHOW_NAME,
    season,
    episodeNumber,
    explicitEpisodeNumber,
    code: `S${String(season).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`,
    premise: premiseTitle,
    title: `THE GOOD SIDE — Episode ${episodeNumber} — ${premiseTitle || `Episode ${episodeNumber}`}`,
    approvedCastIds: normalizeApprovedCastIds(approved),
    approveProposed: approveAll,
  });
}

export function isCreateEpisodeCommand(text) {
  return parseCreateEpisodeCommand(text) !== null;
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function cleanSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Continuity validation against the official 12-character ensemble.
// Proposed members are warnings ("PROPOSED / NOT CANON") unless approved;
// speakers outside the official 12 are errors; Gabriel/Duke without Noah
// on stage is an error (they anchor only to Noah's shoulders).
// ---------------------------------------------------------------------------
export function parseSpeakersFromScript(scriptText) {
  const speakers = [];
  for (const line of String(scriptText ?? '').split(/\r?\n/)) {
    const match = /^\s*\[([^\]]+)\]\s*(.+)$/.exec(line);
    if (!match) continue;
    const tag = parseBeatTag(match[1]);
    const speaker = canonicalCastIdForTag(tag?.speaker ?? match[1]);
    if (speaker && speaker !== 'SFX' && !speakers.includes(speaker)) speakers.push(speaker);
  }
  return speakers;
}

export function validateContinuity({scriptText = '', premise = '', approvedCastIds = [], speakers: speakersInput} = {}) {
  const approved = new Set(normalizeApprovedCastIds(approvedCastIds));
  const scriptSpeakers = Array.isArray(speakersInput) && speakersInput.length
    ? speakersInput.map((s) => canonicalCastIdForTag(s))
    : parseSpeakersFromScript(scriptText);
  const premiseSpeakers = mentionedCastIds(premise);
  const speakers = [...new Set([...scriptSpeakers, ...premiseSpeakers])];
  const issues = [];
  const canonSpeakers = [];
  const proposedSpeakers = [];
  const approvedProposedSpeakers = [];
  const unknownSpeakers = [];
  for (const speaker of speakers) {
    const member = rosterMemberById(speaker);
    if (!member) {
      unknownSpeakers.push(speaker);
      issues.push({severity: 'error', code: 'UNKNOWN_SPEAKER', speaker, status: 'NOT IN OFFICIAL 12', message: `${speaker} is not in the official 12-character ensemble (Ames, Caleb, Duke, Gabriel, Grace, James, Josh, Karen, Kev, Miles, Noah, Pastor Mike).`});
    } else if (member.canonStatus === PROPOSED_CAST_STATUS) {
      proposedSpeakers.push(speaker);
      if (approved.has(speaker)) {
        approvedProposedSpeakers.push(speaker);
      } else {
        issues.push({severity: 'warning', code: 'PROPOSED_NOT_CANON', speaker, status: PROPOSED_CAST_STATUS, message: `${member.name} is ${PROPOSED_CAST_STATUS} — approve this character before treating them as canon (CLI: --approve-proposed or --approved=${member.id}).`});
      }
    } else {
      canonSpeakers.push(speaker);
    }
  }
  const hasShoulder = speakers.includes(SHOULDER_LEFT_CAST_ID) || speakers.includes(SHOULDER_RIGHT_CAST_ID);
  if (hasShoulder && !speakers.includes(SHOULDER_ANCHOR_CAST_ID)) {
    issues.push({severity: 'error', code: 'SHOULDER_WITHOUT_NOAH', speaker: speakers.includes(SHOULDER_LEFT_CAST_ID) ? SHOULDER_LEFT_CAST_ID : SHOULDER_RIGHT_CAST_ID, status: 'ANCHOR MISSING', message: `Gabriel and Duke anchor only to Noah's shoulders, but Noah never speaks/appears in this episode.`});
  }
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return Object.freeze({
    ok: errors.length === 0,
    passed: errors.length === 0,
    errors,
    warnings,
    issues,
    speakers,
    canonSpeakers,
    proposedSpeakers,
    approvedProposedSpeakers,
    unknownSpeakers,
    approvedCastIds: [...approved],
    rosterSize: GOOD_SIDE_ROSTER.length,
    ensemble: GOOD_SIDE_CAST_IDS.join(', '),
  });
}
export const validateContinuityAgainstRoster = validateContinuity;

// ---------------------------------------------------------------------------
// Deterministic premise-faithful screenplay (6 scenes, cold open → shoulder
// debate → Pastor Mike tag). Locations follow the places the premise names
// first, then a New Hope rotation; mentioned cast always speak.
// ---------------------------------------------------------------------------
const LOCATION_RULES = [
  [/noah'?s bedroom|\bbedroom\b/i, 'bedroom', "Noah's Bedroom"],
  [/high school hallway|\bhallway\b/i, 'hallway', 'New Hope High School Hallway'],
  [/coffee shop|coffee|caf[eé]|grind/i, 'coffeeShop', 'Grind Coffee Shop'],
  [/car interior|inside (?:the )?car|back ?seat|road trip/i, 'carInterior', 'Car Interior'],
  [/youth room|youth group/i, 'youthRoom', 'Church Youth Room'],
  [/town square|main street/i, 'townSquare', 'New Hope Town Square'],
  [/church|sanctuary|chapel/i, 'churchSanctuary', 'Church Sanctuary'],
  [/kitchen/i, 'kitchen', 'Kitchen'],
  [/living room/i, 'livingRoom', 'Living Room'],
  [/library/i, 'library', 'Library'],
  [/mall|food court/i, 'mall', 'Mall'],
  [/arcade/i, 'arcade', 'Arcade'],
  [/woods|campground|campsite|\btent\b|forest/i, 'campground', 'Woods Campground'],
  [/beach|boardwalk/i, 'beach', 'Beach Boardwalk'],
  [/porch|front steps|driveway/i, 'houseExterior', 'Front Porch'],
  [/classroom|school/i, 'hallway', 'New Hope High School Hallway'],
  [/park\b/i, 'park', 'Park'],
  [/diner|booth\b/i, 'dinerBooth', 'Diner Booth'],
  [/gym/i, 'gym', 'Gymnasium'],
  [/farm|\bbarn\b/i, 'farm', 'Farm'],
];
const LOCATION_ROTATION = [
  ['bedroom', "Noah's Bedroom"],
  ['coffeeShop', 'Grind Coffee Shop'],
  ['hallway', 'New Hope High School Hallway'],
  ['youthRoom', 'Church Youth Room'],
  ['townSquare', 'New Hope Town Square'],
  ['houseExterior', 'Front Porch'],
  ['library', 'Library'],
  ['park', 'Park'],
];
const SCENE_TIMES = ['Morning', 'Later That Morning', 'Afternoon', 'Golden Hour', 'Evening', 'Nightfall'];
const BEAT_POSES = ['gesturing', 'leaning', 'holdingCup', 'sitting', 'standing', 'walking'];

function locationsForPremise(premise) {
  const hits = [];
  for (const [pattern, preset, label] of LOCATION_RULES) {
    const at = pattern.exec(premise)?.index ?? -1;
    if (at >= 0 && !hits.some((h) => h.preset === preset)) hits.push({preset, label, at});
  }
  hits.sort((a, b) => a.at - b.at);
  const out = hits.map(({preset, label}) => ({preset, label}));
  for (const [preset, label] of LOCATION_ROTATION) {
    if (out.length >= 6) break;
    if (!out.some((l) => l.preset === preset)) out.push({preset, label});
  }
  return out.slice(0, 6);
}

function shortTopic(premise) {
  const text = cleanSpaces(premise).replace(/\s+/g, ' ').trim();
  if (!text) return 'a brand-new New Hope problem';
  const firstSentence = text.split(/(?<=[.!?])\s+/)[0].replace(/[.!?]+$/, '');
  return (firstSentence.length > 110 ? `${firstSentence.slice(0, 107).trim()}…` : firstSentence);
}

export function buildCreateEpisodeScreenplay({episodeNumber = 1, premise = '', approvedCastIds = []} = {}) {
  const n = clampInt(episodeNumber, 1, 999, 1);
  const seasonEp = seasonOneEpisode(n);
  const effectivePremise = cleanSpaces(premise) || seasonEp?.logline || 'Noah faces a brand-new New Hope problem and chooses the brave, honest version.';
  const topic = shortTopic(effectivePremise);
  const titlePremise = effectivePremise.length > 90 ? `${effectivePremise.slice(0, 87).trim()}…` : effectivePremise;
  const title = `THE GOOD SIDE — Episode ${n} — ${titlePremise}`;
  const mentioned = mentionedCastIds(effectivePremise);
  const core = ['NOAH', 'GRACE', 'CALEB'];
  const pool = [...new Set([...mentioned, ...core])].filter((id) => id !== 'GABRIEL' && id !== 'DUKE');
  const locations = locationsForPremise(effectivePremise);
  const pick = (sceneIdx, offset) => pool[(sceneIdx + offset) % pool.length] ?? 'NOAH';
  const nameOf = (id) => rosterMemberById(id)?.name ?? id;
  const scenes = [];
  const lines = [`TITLE: ${title}`, ''];
  locations.forEach((loc, sceneIdx) => {
    const heading = `SCENE ${sceneIdx + 1}: ${loc.label} - ${SCENE_TIMES[sceneIdx % SCENE_TIMES.length]}`;
    const shoulderScene = sceneIdx === 2;
    const finalScene = sceneIdx === locations.length - 1;
    const castIds = [...new Set([
      'NOAH',
      ...(shoulderScene ? ['GABRIEL', 'DUKE'] : []),
      pick(sceneIdx, 1),
      ...(finalScene ? ['PASTORMIKE'] : []),
      ...mentioned.filter((id) => sceneIdx === 0 || id === pick(sceneIdx, 1)),
    ])].filter((id, i, arr) => arr.indexOf(id) === i);
    const sceneLines = [];
    const say = (speaker, text, extra = {}) => {
      const pose = extra.pose ?? BEAT_POSES[(sceneIdx + sceneLines.length) % BEAT_POSES.length];
      const emotion = extra.emotion ?? (speaker === 'GABRIEL' ? 'sincere' : speaker === 'DUKE' ? 'smug' : 'nervous');
      const eyeLine = extra.eyeLine ?? (speaker === 'GABRIEL' ? 'shoulder-left' : speaker === 'DUKE' ? 'shoulder-right' : 'partner');
      sceneLines.push({speaker, text, pose, prop: extra.prop ?? 'none', emotion, eyeLineTarget: eyeLine});
    };
    if (sceneIdx === 0) {
      say('NOAH', `Okay. Deep breath. “${topic}” — normal-human mode: engaged.`, {emotion: 'nervous'});
      const other = pick(sceneIdx, 1);
      say(other, `${nameOf('NOAH')}, you rehearsed that face in the mirror. I saw the whole performance.`, {emotion: 'smug', eyeLine: 'NOAH'});
      say(mentioned.find((id) => id !== 'NOAH' && id !== other) ?? pick(sceneIdx, 2), 'Kindness first — and the honest version out loud this time.', {emotion: 'sincere'});
    } else if (shoulderScene) {
      say('NOAH', 'Both shoulders, full volume. Okay — talk me through it.');
      say('GABRIEL', `Be brave, Noah. Tell the truth kindly about ${topic.toLowerCase()}.`, {emotion: 'sincere'});
      say('DUKE', 'Or fake a phone call, grab a snack, and let tomorrow-Noah handle it. He loves that job.', {emotion: 'smug'});
      say('GABRIEL', 'Tomorrow-Noah also loves you. That is the whole point.', {emotion: 'sincere'});
      say('DUKE', 'Fine. But I get credit if the snack idea saves the day.', {emotion: 'smug'});
      say('NOAH', 'Kindness it is. Brave face on — mostly.', {emotion: 'determined'});
    } else if (finalScene) {
      say(pick(sceneIdx, 2) === 'NOAH' ? 'GRACE' : pick(sceneIdx, 2), `So the plan is just… doing the kind thing, out loud, in public?`, {emotion: 'skeptical'});
      say('NOAH', 'Yep. No detours, no snack-based escape routes.', {emotion: 'determined'});
      say('PASTORMIKE', 'That is the whole sermon in one sentence, Noah. Kindness first — even when it takes a deep breath.', {emotion: 'sincere', eyeLine: 'camera'});
      say('GRACE', 'See? Even the tagline got here on time.', {emotion: 'smug', eyeLine: 'NOAH'});
    } else {
      const middleBank = [
        [`Wait — so ${topic.toLowerCase()} is really the plan now?`, 'Really real. Budget, patience, and one (1) rehearse-out-loud moment.', 'Bold. Honest. Slightly terrifying. I am in.'],
        ['Hold on, hold on — kindness-first AND honest-out-loud? Both?', 'Both. Radical, I know. Bring the brave face and the notebook.', 'I brought backup snacks. For morale. And me.'],
        [`Okay, real talk: ${topic.toLowerCase()} needs a team, not a solo act.`, 'Team it is. Roles first, panic second, snacks third.', 'Screenshot that. Framing it. Possibly.'],
        ['New rule: nobody overthinks alone anymore. Group effort.', 'Deal. Overthinking is now a team sport with better snacks.', 'And the group chat stays kind. Non-negotiable. Even Duke agreed.'],
      ];
      const bank = middleBank[sceneIdx % middleBank.length];
      say(pick(sceneIdx, 0), bank[0], {emotion: 'shocked'});
      say(pick(sceneIdx, 1), bank[1], {emotion: 'sincere', eyeLine: 'NOAH'});
      say(pick(sceneIdx, 2), bank[2], {emotion: sceneIdx % 2 ? 'happy' : 'smug'});
      const missingMentioned = mentioned.find((id) => !castIds.includes(id) && id !== 'GABRIEL' && id !== 'DUKE'
        && sceneLines.at(-1)?.speaker !== id);
      if (missingMentioned) {
        castIds.push(missingMentioned);
        say(missingMentioned, `Okay, New Hope — let us actually do this one properly.`, {emotion: 'determined'});
      }
    }
    // Any mentioned member who still has no line this episode speaks in scene 1.
    if (sceneIdx === 0) {
      for (const id of mentioned) {
        if (id === 'GABRIEL' || id === 'DUKE' || sceneLines.some((l) => l.speaker === id)) continue;
        if (!castIds.includes(id)) castIds.push(id);
        say(id, `${nameOf(id)} reporting in — let us handle “${topic}” the honest way by lunch.`, {emotion: 'determined'});
      }
    }
    scenes.push({
      index: sceneIdx + 1,
      name: loc.label,
      heading,
      backdropPreset: loc.preset,
      backdropPrompt: `${loc.label} — ${topic}`,
      castIds,
      lines: sceneLines,
    });
    lines.push(heading);
    for (const l of sceneLines) {
      lines.push(`[${l.speaker} pose=${l.pose} prop=${l.prop === 'none' ? 'none' : `"${l.prop}"`} emotion=${l.emotion} eyeLine=${l.eyeLineTarget}] ${l.text}`);
    }
    lines.push('');
  });
  const scriptText = lines.join('\n').trim();
  const continuity = validateContinuity({scriptText, premise: effectivePremise, approvedCastIds});
  const speakers = continuity.speakers;
  return Object.freeze({
    episodeNumber: n,
    season: 1,
    code: `S01E${String(n).padStart(2, '0')}`,
    title,
    premise: effectivePremise,
    topic,
    scriptText,
    scenes,
    speakers,
    approvedCastIds: normalizeApprovedCastIds(approvedCastIds),
    continuity,
  });
}

// ---------------------------------------------------------------------------
// Storyboard + scene list (per dialogue beat: shot, pose, emotion, eye-line).
// ---------------------------------------------------------------------------
export function shotForStoryboardBeat({indexInScene = 0, speaker = '', previousSpeaker = null, presentCount = 1} = {}) {
  const spk = String(speaker ?? '').toUpperCase();
  const prev = previousSpeaker ? String(previousSpeaker).toUpperCase() : null;
  if (indexInScene <= 0) return 'wide-establishing';
  if (spk === 'GABRIEL' || spk === 'DUKE') {
    if (prev === 'NOAH' || prev === 'GABRIEL' || prev === 'DUKE') return 'medium-two-shot';
  }
  if (!spk) return presentCount > 1 ? 'medium-two-shot' : 'wide-establishing';
  if (presentCount <= 1) return 'close-up';
  return indexInScene % 2 === 1 ? 'medium-two-shot' : 'close-up';
}

export function parseGoodSideScript(scriptText) {
  const blocks = [];
  let current = {heading: '', sceneName: '', dialogue: []};
  blocks.push(current);
  let title = '';
  for (const rawLine of String(scriptText ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const titleMatch = /^TITLE:\s*(.+)$/i.exec(line);
    if (titleMatch && !title) { title = titleMatch[1].trim(); continue; }
    const sceneHeader = parseSceneHeader(line);
    if (sceneHeader) {
      current = {heading: sceneHeader.heading, sceneName: sceneHeader.location, time: sceneHeader.time, framing: sceneHeader.framing, dialogue: []};
      blocks.push(current);
      continue;
    }
    if (/^(SCENE\s*\d*\s*:|INT\.|EXT\.)/i.test(line) && !line.startsWith('[')) {
      const sceneName = line.replace(/^SCENE\s*\d*\s*:\s*/i, '').replace(/^(INT\.|EXT\.)\s*/i, '').split(' - ')[0].trim();
      current = {heading: line, sceneName, dialogue: []};
      blocks.push(current);
      continue;
    }
    const match = /^\[([^\]]+)\]\s*(.+)$/.exec(line);
    if (match) {
      const tag = parseBeatTag(match[1]);
      if (tag) {
        current.dialogue.push({
          speaker: canonicalCastIdForTag(tag.speaker),
          text: match[2].trim(),
          pose: tag.pose ?? '',
          prop: tag.prop ?? '',
          emotion: tag.emotion ?? '',
          eyeLineTarget: tag.eyeLineTarget ?? '',
        });
      }
    }
  }
  return {title, blocks: blocks.filter((b) => b.heading || b.dialogue.length)};
}

export function buildStoryboard(scriptText) {
  const parsed = parseGoodSideScript(scriptText);
  const panels = [];
  const sceneList = [];
  parsed.blocks.forEach((block, blockIdx) => {
    const world = composeWorld({name: block.sceneName || 'Opening', backdropPrompt: block.heading || block.sceneName, backdropPreset: ''});
    const speakers = [...new Set(block.dialogue.map((d) => d.speaker))];
    const nonShoulder = speakers.filter((id) => !isShoulderCastId(id));
    const castIds = [...new Set([...nonShoulder, ...(speakers.some(isShoulderCastId) && !nonShoulder.includes('NOAH') ? ['NOAH'] : [])])];
    const words = block.dialogue.reduce((sum, d) => sum + d.text.split(/\s+/).filter(Boolean).length, 0);
    sceneList.push({
      index: blockIdx + 1,
      name: block.sceneName || `Scene ${blockIdx + 1}`,
      heading: block.heading,
      time: block.time ?? '',
      framing: block.framing ?? '',
      backdropPreset: world.archetype,
      backdropPrompt: block.heading,
      backdropLabel: world.label,
      seating: world.seating,
      castIds,
      speakers,
      shoulderLeftId: speakers.includes('GABRIEL') || castIds.includes('NOAH') ? 'GABRIEL' : '',
      shoulderRightId: speakers.includes('DUKE') || castIds.includes('NOAH') ? 'DUKE' : '',
      dialogueLines: block.dialogue.length,
      estimatedSeconds: Number((words / 2.4 + block.dialogue.length * 0.4 + 2).toFixed(1)),
    });
    block.dialogue.forEach((line, lineIdx) => {
      const previousSpeaker = block.dialogue[lineIdx - 1]?.speaker ?? '';
      const direction = directDialogueBeat({line, index: lineIdx, previousSpeaker, presentCount: Math.max(1, speakers.length)});
      panels.push({
        panel: panels.length + 1,
        sceneIndex: blockIdx + 1,
        sceneName: block.sceneName,
        heading: block.heading,
        speaker: line.speaker,
        speakerName: rosterMemberById(line.speaker)?.name ?? line.speaker,
        text: line.text,
        shot: lineIdx === 0 && block.framing
          ? block.framing
          : shotForStoryboardBeat({indexInScene: lineIdx, speaker: line.speaker, previousSpeaker: block.dialogue[lineIdx - 1]?.speaker ?? null, presentCount: Math.max(1, speakers.length)}),
        pose: line.pose ?? '',
        prop: line.prop ?? '',
        emotion: line.emotion ?? '',
        eyeLineTarget: line.eyeLineTarget || (line.speaker === 'GABRIEL' ? 'shoulder-left' : line.speaker === 'DUKE' ? 'shoulder-right' : 'partner'),
        cameraPlan: direction.shot,
        gesture: direction.gesture,
        performanceIntensity: direction.performanceIntensity,
        deliveryStyle: direction.deliveryStyle,
        pauseAfterMs: direction.pauseAfterMs,
        reactionHoldMs: direction.reactionHoldMs,
        lightingCue: direction.lightingCue,
        continuityKey: direction.continuityKey,
        directorReviewContract: direction.reviewContract,
        backdropPreset: world.archetype,
        backdropLabel: world.label,
        width: 1920,
        height: 1080,
      });
    });
  });
  const directorQc = validateDirectedPanels(panels);
  return {title: parsed.title, panels, sceneList, panelCount: panels.length, sceneCount: sceneList.length, directorQc};
}
export const buildSceneList = (scriptText) => buildStoryboard(scriptText).sceneList;

// ---------------------------------------------------------------------------
// Lip-sync cues: Rhubarb phoneme TSV when available, otherwise the measured
// amplitude envelope (or the deterministic syllable fallback) per frame.
// ---------------------------------------------------------------------------
const RHUBARB_VISEME = Object.freeze({
  A: 'wideOpen', B: 'closed', C: 'small', D: 'small', E: 'wide', F: 'small',
  G: 'small', H: 'open', I: 'wide', J: 'open', K: 'small', O: 'pursed', P: 'closed',
  Q: 'pursed', R: 'open', S: 'small', T: 'small', U: 'pursed', V: 'small', W: 'pursed', X: 'closed',
});

export function parseRhubarbTsv(tsv, {speaker = '', startFrame = 0, fps = 30} = {}) {
  const cues = [];
  for (const rawLine of String(tsv ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const [timeRaw, phonemeRaw] = line.split(/\t/).map((s) => s.trim());
    const timeSeconds = Number(timeRaw);
    const phoneme = String(phonemeRaw ?? '').toUpperCase();
    if (!Number.isFinite(timeSeconds) || !phoneme) continue;
    cues.push({
      frame: Math.round(startFrame + timeSeconds * (Number(fps) || 30)),
      timeSeconds: Number(timeSeconds.toFixed(3)),
      speaker: canonicalCastIdForTag(speaker),
      phoneme,
      viseme: RHUBARB_VISEME[phoneme] ?? 'open',
      source: 'rhubarb',
    });
  }
  return cues;
}

function speakerPhase(speaker) {
  let h = 0;
  for (const ch of String(speaker ?? '')) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return h / 97;
}

export function buildLipSyncCues(lines = [], {fps = 30, envelopes = []} = {}) {
  const frameRate = Math.max(1, Number(fps) || 30);
  const cues = [];
  (lines ?? []).forEach((line, lineIdx) => {
    const speaker = canonicalCastIdForTag(line?.speaker ?? '');
    const startFrame = Math.max(0, Math.round(Number(line?.startFrame) || 0));
    const envelope = Array.isArray(envelopes?.[lineIdx]) ? envelopes[lineIdx] : (Array.isArray(line?.lipEnvelope) ? line.lipEnvelope : []);
    const estimatedFrames = Math.max(1, Math.round(((line?.endFrame ?? line?.startFrame ?? 0) - (line?.startFrame ?? 0)) || (line?.durationSeconds ? line.durationSeconds * frameRate : 45)));
    const frameCount = envelope.length || estimatedFrames;
    const phase = speakerPhase(speaker);
    for (let f = 0; f < frameCount; f += 3) {
      const amplitude = envelope.length
        ? Math.min(1, Math.max(0, Number(envelope[Math.min(envelope.length - 1, f)]) || 0))
        : fallbackLip(f, phase);
      cues.push({
        frame: startFrame + f,
        speaker,
        lineIndex: lineIdx,
        viseme: visemeForLip(amplitude, f, phase),
        amplitude: Number(amplitude.toFixed(3)),
        source: envelope.length ? 'amplitude-envelope' : 'syllable-fallback',
      });
    }
  });
  return cues;
}

// ---------------------------------------------------------------------------
// Automated QC evaluation (pure part — the production runner supplies the
// ffprobe/blackdetect measurements).
// ---------------------------------------------------------------------------
export function parseBlackDetectCount(logText) {
  return (String(logText ?? '').match(/black_start:/g) ?? []).length;
}

export function evaluateFinalExportQc({probeInfo = null, expectedWidth = 1920, expectedHeight = 1080, blackFrameCount = null, blackDetectLog = ''} = {}) {
  const video = (probeInfo?.streams ?? []).find((s) => s.codec_type === 'video') ?? null;
  const audio = (probeInfo?.streams ?? []).find((s) => s.codec_type === 'audio') ?? null;
  const blackCount = blackFrameCount !== null && blackFrameCount !== undefined
    ? Math.trunc(Number(blackFrameCount) || 0)
    : (blackDetectLog ? parseBlackDetectCount(blackDetectLog) : null);
  const checks = [
    {
      name: 'resolution',
      label: `Video is ${expectedWidth}x${expectedHeight}`,
      passed: Boolean(video && Number(video.width) === expectedWidth && Number(video.height) === expectedHeight),
      detail: video ? `${video.width}x${video.height} (${video.codec_name ?? 'video'})` : 'no video stream found',
    },
    {
      name: 'audio-stream',
      label: 'MP4 has an audio stream',
      passed: Boolean(audio),
      detail: audio ? `${audio.codec_name ?? 'audio'}${audio.channels ? ` ${audio.channels}ch` : ''}` : 'no audio stream found',
    },
    {
      name: 'zero-black-frames',
      label: 'Zero black frames',
      passed: blackCount === 0,
      detail: blackCount === null ? 'blackdetect not measured' : `${blackCount} black segment(s) detected`,
    },
    {
      name: 'duration',
      label: 'Positive duration',
      passed: Number(probeInfo?.format?.duration) > 0,
      detail: probeInfo?.format?.duration ? `${Number(probeInfo.format.duration).toFixed(3)}s` : 'unknown duration',
    },
  ];
  return Object.freeze({
    passed: checks.every((c) => c.passed),
    checks,
    width: video ? Number(video.width) || null : null,
    height: video ? Number(video.height) || null : null,
    hasAudio: Boolean(audio),
    blackFrameCount: blackCount,
    durationSeconds: Number(probeInfo?.format?.duration) || null,
  });
}

// ---------------------------------------------------------------------------
// Master folder tree (shared spec — the production runner scaffolds it).
// ---------------------------------------------------------------------------
export const GOOD_SIDE_ROOT_DIR = 'THE_GOOD_SIDE';
export const GOOD_SIDE_TOP_LEVEL_DIRS = Object.freeze([
  'SERIES_BIBLE',
  'CHARACTER_DATABASE',
  'CHARACTER_REFERENCES',
  'VOICE_LIBRARY',
  'BACKGROUNDS',
  'PROPS',
  'MUSIC',
  'SOUND_EFFECTS',
  'SEASON_01',
]);
export const GOOD_SIDE_BACKGROUND_SOURCE_DIRS = Object.freeze(['PAINTED_1920x1080', 'KRITA_SOURCES', 'OPENTOONZ', 'BLENDER']);
export const GOOD_SIDE_EPISODE_SUBDIRS = Object.freeze([
  'SCREENPLAY',
  'STORYBOARD',
  'BACKGROUNDS',
  'VOICES',
  'LIP_SYNC',
  'ANIMATION',
  'MUSIC_MIX',
  'QC',
  'FINAL_EXPORT',
]);

export function goodSideEpisodeDirName(episodeNumber) {
  return `EPISODE_${String(clampInt(episodeNumber, 1, 999, 1)).padStart(2, '0')}`;
}
export function goodSideEpisodeRelPath(episodeNumber, season = 1) {
  return `${GOOD_SIDE_ROOT_DIR}/SEASON_${String(clampInt(season, 1, 99, 1)).padStart(2, '0')}/${goodSideEpisodeDirName(episodeNumber)}`;
}
export function goodSideFinalExportRelPath(episodeNumber, season = 1) {
  return `${goodSideEpisodeRelPath(episodeNumber, season)}/FINAL_EXPORT`;
}

export function goodSideFolderTree() {
  const dirs = new Set();
  for (const dir of GOOD_SIDE_TOP_LEVEL_DIRS) dirs.add(`${GOOD_SIDE_ROOT_DIR}/${dir}`);
  for (const sub of GOOD_SIDE_BACKGROUND_SOURCE_DIRS) dirs.add(`${GOOD_SIDE_ROOT_DIR}/BACKGROUNDS/${sub}`);
  for (const member of GOOD_SIDE_ROSTER) {
    dirs.add(`${GOOD_SIDE_ROOT_DIR}/CHARACTER_REFERENCES/${member.id}`);
    dirs.add(`${GOOD_SIDE_ROOT_DIR}/VOICE_LIBRARY/${member.id}`);
  }
  for (let ep = 1; ep <= 12; ep++) {
    const rel = goodSideEpisodeRelPath(ep, 1);
    dirs.add(rel);
    for (const sub of GOOD_SIDE_EPISODE_SUBDIRS) dirs.add(`${rel}/${sub}`);
  }
  return [...dirs].sort();
}

export const CREATE_EPISODE_STEPS = Object.freeze([
  Object.freeze({step: 1, id: 'screenplay', name: 'Write multi-scene screenplay'}),
  Object.freeze({step: 2, id: 'continuity', name: 'Validate continuity against the official 12-character ensemble'}),
  Object.freeze({step: 3, id: 'storyboard', name: 'Generate scene list and storyboard'}),
  Object.freeze({step: 4, id: 'backgrounds', name: 'Load reusable Krita/painted 1920x1080 backgrounds'}),
  Object.freeze({step: 5, id: 'voices', name: 'Synthesize distinct Kokoro/SAPI/Edge voices'}),
  Object.freeze({step: 6, id: 'lip-sync', name: 'Compute Rhubarb/amplitude lip-sync cues'}),
  Object.freeze({step: 7, id: 'animation', name: 'Animate characters, expressions and camera cuts at 1920x1080'}),
  Object.freeze({step: 8, id: 'audio-mix', name: 'Mix background music and scene stingers with auto-ducking'}),
  Object.freeze({step: 9, id: 'qc-export', name: 'Run automated QC and export MP4 + 1280x720 thumbnail to FINAL_EXPORT'}),
]);

// One full plan object for the Studio Director, the CLI and the tests.
export function buildCreateEpisodePlan(commandOrParsed, {approvedCastIds = [], premise: premiseOverride, episodeNumber: episodeOverride} = {}) {
  const parsed = typeof commandOrParsed === 'string'
    ? parseCreateEpisodeCommand(commandOrParsed)
    : commandOrParsed;
  if (!parsed || typeof parsed !== 'object') throw new Error('Expected a "CREATE EPISODE: The Good Side — Episode <N> — <Premise>" command.');
  const episodeNumber = clampInt(episodeOverride ?? parsed.episodeNumber, 1, 999, 1);
  const premise = cleanSpaces(premiseOverride ?? parsed.premise ?? '');
  const approved = normalizeApprovedCastIds([...(parsed.approvedCastIds ?? []), ...normalizeApprovedCastIds(approvedCastIds)]);
  const screenplay = buildCreateEpisodeScreenplay({episodeNumber, premise, approvedCastIds: approved});
  const storyboard = buildStoryboard(screenplay.scriptText);
  const speakers = screenplay.speakers;
  const voicePlan = speakers.map((id) => {
    const member = rosterMemberById(id);
    return member ? {
      id: member.id,
      name: member.name,
      canonStatus: member.canonStatus,
      edgeVoice: member.edgeVoice,
      sapiVoices: [...member.sapiVoices],
      sapiVoice: member.sapiVoices[0] ?? '',
      kokoroVoice: member.voice,
      speed: member.speed,
      pitch: member.pitch,
    } : null;
  }).filter(Boolean);
  const scenes = storyboard.sceneList.map((scene, idx) => ({
    name: scene.name,
    backdropPreset: scene.backdropPreset,
    backdropPrompt: scene.backdropPrompt || scene.name,
    camera: 'wide-establishing',
    shoulderLeftId: scene.castIds.includes('NOAH') ? 'GABRIEL' : '',
    shoulderRightId: scene.castIds.includes('NOAH') ? 'DUKE' : '',
    placeCharacters: scene.castIds.map((castId, i) => ({
      castId,
      x: scene.castIds.length <= 1 ? 50 : Math.round(14 + (i * 72) / Math.max(1, scene.castIds.length - 1)),
      y: 88,
      scale: 1,
    })),
    _index: idx,
  }));
  const castAdd = speakers.map((id) => rosterMemberById(id)).filter(Boolean).map((m) => ({...m, sapiVoices: [...m.sapiVoices]}));
  return Object.freeze({
    showName: GOOD_SIDE_SHOW_NAME,
    season: parsed.season ?? 1,
    episodeNumber,
    code: `S${String(parsed.season ?? 1).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`,
    title: screenplay.title,
    premise: screenplay.premise,
    approvedCastIds: approved,
    scriptText: screenplay.scriptText,
    screenplayScenes: screenplay.scenes,
    speakers,
    castAdd,
    scenesAdd: scenes,
    scenes,
    continuity: screenplay.continuity,
    storyboard,
    sceneList: storyboard.sceneList,
    voicePlan,
    steps: CREATE_EPISODE_STEPS.map((s) => ({...s})),
    folders: {
      root: GOOD_SIDE_ROOT_DIR,
      episode: goodSideEpisodeRelPath(episodeNumber, parsed.season ?? 1),
      finalExport: goodSideFinalExportRelPath(episodeNumber, parsed.season ?? 1),
    },
    format: 'episode',
    width: 1920,
    height: 1080,
    fps: 30,
    thumbnail: {width: 1280, height: 720},
  });
}

export function castCardForRosterMember(member) {
  const roster = rosterMemberById(member?.id ?? member?.name);
  return {
    ...member,
    ...(roster ? {
      canonStatus: roster.canonStatus,
      status: roster.status,
      shoulderSlot: roster.shoulderSlot ?? member?.shoulderSlot ?? '',
      anchorCastId: roster.anchorCastId ?? '',
    } : {}),
  };
}
