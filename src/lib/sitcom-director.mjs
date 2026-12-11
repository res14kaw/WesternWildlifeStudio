// Sitcom Studio AI Director.
//
// Turns a natural-language staging command ("put them outside on a city
// street with trees and a red pickup truck", "add a new character", "write a
// 3-scene episode") into a structured plan the workspace applies to its cast,
// scenes, props and script. Providers, in order: the local Ollama server
// (zero keys), then OpenRouter's free router using the AI Brain Vault key
// already configured in Studio settings (`settings.openRouter`). Keys never
// reach the browser: this runs server-side / over the desktop IPC bridge and
// only the resulting plan comes back. The client keeps a deterministic local
// "rules" director as an offline fallback, so the prompt bar always does
// something useful even when both providers are unreachable.
import {KOKORO_VOICES} from './universal-audio.mjs';
import {WORLD_PRESET_OPTIONS} from './sitcom-world.mjs';
import {SHOW_DONT_TELL_RULES} from './sitcom-dialogue.mjs';
import {BEAT_EMOTIONS, EYE_LINE_TARGETS, STAGE_POSES} from './sitcom-action.mjs';
import {CAST_SAPI_VOICES, EDGE_VOICES, CAST_EDGE_VOICES} from './sitcom-voice-catalog.mjs';
import {buildCreateEpisodePlan, parseCreateEpisodeCommand} from './good-side.mjs';

export {parseCreateEpisodeCommand} from './good-side.mjs';

// Infinite world: these keys seed the procedural composer; any other place
// named in backdropPrompt/name still composes a layered set, so the list is
// a starting vocabulary, never a shortlist ceiling.
const BACKDROP_PRESETS = WORLD_PRESET_OPTIONS.map((option) => option.key);
const CAMERAS = [
  'wide', 'wide-establishing', 'medium', 'medium-two-shot', 'close-up',
  'over-shoulder', 'aerial', 'dramatic-zoom', 'gabriel-duke-split',
];
const WEATHERS = ['clear', 'sunny', 'rain', 'snow', 'night', 'sunset', 'fog'];
// Younger teen voices: NOAH/GRACE/CALEB/GABRIEL always use Kokoro
// rate +15 (1.15x tempo) and pitch 1.12 (+2 semitones); Pastor Mike stays
// warm and adult (rate 0, pitch 1). (Legacy Ezekiel keeps the teen profile
// in the renderer/catalog fallbacks for saved scripts.)
export const TEEN_VOICE_CAST_IDS = Object.freeze(['NOAH', 'GRACE', 'CALEB', 'GABRIEL']);
export const TEEN_VOICE_PROFILE = Object.freeze({speed: 15, pitch: 1.12, tempo: 1.15, semitones: 2});

// --- Pasted-script fidelity + narrator ban ---------------------------------
// When the user pastes an actual episode (TITLE:/SCENE headings and/or
// [SPEAKER] dialogue) or an episode premise/title, that text is the show:
// the plan must reuse its exact title, scene order, characters and dialogue
// instead of substituting stock banter (the generic car/AUX lines) or
// invented locations. There is likewise no narrator character or voice in
// this show — narrator lines are stripped from every plan, pasted or invented.
export function stripNarratorLines(text) {
  if (typeof text !== 'string') return text;
  return text.split(/\r?\n/).filter((line) => {
    const match = /^\s*\[([^\]]+)\]/.exec(line);
    if (!match) return true;
    const speaker = match[1].trim().split(/\s+/)[0].toUpperCase().replace(/[^A-Z0-9]/g, '');
    return speaker !== 'NARRATOR';
  }).join('\n');
}

const HEADING_PRESET_RULES = [
  [/church youth|youth room|youth group/i, 'youthRoom'],
  [/church lobby|foyer|narthex/i, 'churchSanctuary'],
  [/car interior|inside (?:the )?car|back ?seat|passenger seat/i, 'carInterior'],
  [/bedroom/i, 'bedroom'],
  [/hallway|corridor/i, 'hallway'],
  [/coffee|caf[eé]|grind coffee/i, 'coffeeShop'],
  [/evening news|news desk|newsroom|news studio/i, 'newsDesk'],
  [/town square/i, 'townSquare'],
  [/high school|school exterior/i, 'school'],
  [/church|sanctuary|\bpews\b|chapel/i, 'churchSanctuary'],
  [/kitchen/i, 'kitchen'],
  [/living room/i, 'livingRoom'],
  [/backyard|patio|garden/i, 'patio'],
  [/library/i, 'library'],
  [/mall|food court/i, 'mall'],
  [/arcade/i, 'arcade'],
  [/classroom/i, 'classroom'],
  [/campground|campsite|\btent\b|woods/i, 'campground'],
  [/diner|restaurant booth/i, 'diner'],
  [/porch|front steps|driveway/i, 'houseExterior'],
  [/gym/i, 'gym'],
  [/theater|theatre|auditorium/i, 'theater'],
  [/farm|barn/i, 'farm'],
  [/park\b/i, 'park'],
  [/beach|boardwalk/i, 'beach'],
  [/office/i, 'office'],
  [/garage|workshop/i, 'garage'],
  [/forest|clearing/i, 'forest'],
  [/mountain|highway|road trip/i, 'mountainRoad'],
  [/1849|old west|saloon|western town/i, 'cutaway1849'],
  [/street|road|crosswalk/i, 'street'],
];

export function presetForHeading(heading) {
  const text = String(heading ?? '');
  const found = HEADING_PRESET_RULES.find(([pattern]) => pattern.test(text));
  const key = found?.[1] ?? 'custom';
  return BACKDROP_PRESETS.includes(key) ? key : 'custom';
}

export function headingSceneName(heading) {
  return String(heading ?? '')
    .replace(/^SCENE\s*\d*\s*:\s*/i, '')
    .replace(/^(INT\.|EXT\.)\s*/i, '')
    .split(' - ')[0]
    .trim();
}

export function titleFromPrompt(prompt) {
  const text = String(prompt ?? '');
  const titled = /\bTITLE\s*:\s*(.+)$/im.exec(text);
  if (titled?.[1]?.trim()) return titled[1].trim().slice(0, 80);
  const quoted = /["“]([^"”]{3,70})["”]/.exec(text);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const called = /\b(?:episode|story|script|sketch)\s+(?:called|named|titled)\s+([A-Z][A-Za-z0-9'& ]{2,60})/.exec(text)
    ?? /\bcalled\s+([A-Z][A-Za-z0-9'& ]{2,60})/.exec(text);
  if (called?.[1]?.trim()) return called[1].trim().replace(/\s+(about|where|when|with)\s+.*$/i, '').slice(0, 80);
  const afterEpisode = /\bepisode\b[^A-Z]{0,24}([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){1,5})/.exec(text);
  if (afterEpisode?.[1]?.trim()) return afterEpisode[1].trim().slice(0, 80);
  const bareTitle = /^["“]?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){1,5})["”]?\s*[:\-—]/.exec(text.trim());
  return bareTitle?.[1]?.trim().slice(0, 80) || '';
}

const DIALOGUE_LINE = /^\s*\[([A-Za-z][A-Za-z0-9_ ]*)\](?:\s+[A-Za-z]+=[^\]]*)?\s*(.+)$/;

export function extractPastedScript(prompt) {
  const text = String(prompt ?? '');
  const kept = [];
  const blocks = [];
  let current = null;
  let dialogueCount = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^TITLE\s*:/i.test(line)) {
      kept.push(line);
      continue;
    }
    if (/^(SCENE\s*\d*\s*:|INT\.|EXT\.)/i.test(line)) {
      kept.push(line);
      current = {heading: line, sceneName: headingSceneName(line) || 'Scene', speakers: []};
      blocks.push(current);
      continue;
    }
    const match = DIALOGUE_LINE.exec(line);
    if (!match) continue;
    const speaker = match[1].trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
    if (!speaker || speaker === 'SFX' || speaker === 'NARRATOR') continue;
    dialogueCount++;
    kept.push(`[${speaker}] ${match[2].trim()}`);
    if (!current) {
      current = {heading: '', sceneName: 'Opening', speakers: []};
      blocks.push(current);
    }
    if (!current.speakers.includes(speaker)) current.speakers.push(speaker);
  }
  if (!dialogueCount) return null;
  return {scriptText: kept.join('\n'), title: titleFromPrompt(text), blocks};
}

// One-command production: "CREATE EPISODE: The Good Side — Episode <N> —
// <Premise>" is deterministic — the 9-step plan (screenplay, continuity vs
// the official 12, storyboard, voices, lip-sync, 1920x1080 animation, ducked
// music/stingers, QC export) is built locally with no provider round-trip.
// Ames/James/Josh/Karen/Kev/Miles are flagged PROPOSED / NOT CANON in the
// summary unless approved inline (--approve-proposed / [approved: ...]).
export function createEpisodeDirectorPlan(prompt) {
  const parsed = parseCreateEpisodeCommand(prompt);
  if (!parsed) return null;
  const plan = buildCreateEpisodePlan(parsed);
  const proposedFlags = plan.continuity.warnings
    .filter((w) => w.code === 'PROPOSED_NOT_CANON')
    .map((w) => w.speaker);
  return {
    summary: `CREATE EPISODE ${plan.code}: wrote a ${plan.scenesAdd.length}-scene screenplay for “${plan.title}” (${plan.continuity.speakers.length} speakers, ${plan.storyboard.panelCount} storyboard panels, 1920x1080)[${proposedFlags.length ? ` — ${proposedFlags.join(', ')} PROPOSED / NOT CANON (not approved)` : ''}].`,
    castAdd: plan.castAdd.map((m) => ({
      id: m.id, name: m.name, role: m.role, personality: m.personality, outfit: m.outfit,
      color: m.color, portrait: m.portrait, voice: m.voice, edgeVoice: m.edgeVoice,
      sapiVoice: m.sapiVoices?.[0] ?? '', speed: m.speed, pitch: m.pitch,
      canonStatus: m.canonStatus, shoulderSlot: m.shoulderSlot ?? '',
    })),
    scenesAdd: plan.scenesAdd.map(({_index, ...scene}) => scene),
    showFormat: 'episode',
    episodeTitle: plan.title,
    activeSceneName: plan.scenesAdd[0]?.name,
    scriptText: plan.scriptText,
    createEpisode: {
      episodeNumber: plan.episodeNumber,
      season: plan.season,
      code: plan.code,
      premise: plan.premise,
      approvedCastIds: plan.approvedCastIds,
      continuity: plan.continuity,
      steps: plan.steps,
      finalExportDir: plan.folders.finalExport,
    },
  };
}

export function isEpisodePremisePrompt(prompt) {
  const text = String(prompt ?? '');
  if (extractPastedScript(text)) return true;
  return Boolean(titleFromPrompt(text))
    && (/\b(episode|premise|script|story|sketch|called|titled)\b/i.test(text) || text.trim().length >= titleFromPrompt(text).length);
}

function stripGenericCarBanter(text, prompt) {
  if (typeof text !== 'string') return text;
  if (/\b(car|drive|driving|road trip|aux|shotgun)\b/i.test(String(prompt ?? ''))) return text;
  return text.split(/\r?\n/).filter((line) => !/\b(aux cord|touch the aux|shotgun|scenic detour|moving car)\b/i.test(line)).join('\n');
}

// Deterministic guardrail applied to every provider plan: narrator lines are
// removed, and a pasted script/premise in the prompt wins verbatim over
// whatever generic scenes or banter the provider invented.
export function sanitizeDirectorPlan(rawPlan, prompt) {
  if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan)) return rawPlan;
  // One-command CREATE EPISODE wins over any provider-invented plan.
  const createEpisode = createEpisodeDirectorPlan(prompt);
  if (createEpisode) return {...rawPlan, ...createEpisode};
  const plan = {...rawPlan};
  if (typeof plan.scriptText === 'string') plan.scriptText = stripGenericCarBanter(stripNarratorLines(plan.scriptText), prompt);
  if (typeof plan.scriptAppend === 'string') plan.scriptAppend = stripGenericCarBanter(stripNarratorLines(plan.scriptAppend), prompt);
  const pasted = extractPastedScript(prompt);
  if (pasted) {
    plan.scriptText = pasted.scriptText;
    delete plan.scriptAppend;
    if (pasted.title) plan.episodeTitle = pasted.title;
    plan.scenesAdd = pasted.blocks.map((block) => {
      const shoulderLeftId = block.speakers.includes('GABRIEL') ? 'GABRIEL' : '';
      const shoulderRightId = block.speakers.includes('DUKE') ? 'DUKE' : '';
      const speakers = block.speakers.filter((id) => id !== 'GABRIEL' && id !== 'DUKE');
      return {
        name: block.sceneName,
        backdropPreset: presetForHeading(block.heading || block.sceneName),
        backdropPrompt: block.heading || block.sceneName,
        camera: 'wide-establishing',
        placeCharacters: speakers.map((castId, i) => ({
          castId,
          x: speakers.length <= 1 ? 50 : Math.round(14 + (i * 72) / Math.max(1, speakers.length - 1)),
          y: 88,
          scale: 1,
        })),
        shoulderLeftId,
        shoulderRightId,
      };
    });
    if (plan.scenesAdd[0]?.name) plan.activeSceneName = plan.scenesAdd[0].name;
    plan.summary = [String(plan.summary ?? '').trim(), 'Used your pasted episode script verbatim (exact scenes, characters and dialogue).'].filter(Boolean).join(' ');
  } else if (isEpisodePremisePrompt(prompt)) {
    const title = titleFromPrompt(prompt);
    if (title && !plan.episodeTitle) plan.episodeTitle = title;
  }
  return plan;
}

function saneOllamaBase(value) {
  try {
    const url = new URL(String(value ?? ''));
    // All loopback aliases target the one clean endpoint host, 127.0.0.1,
    // keeping the configured port (default Ollama 11434).
    if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
      return 'http://127.0.0.1:' + (url.port || '11434');
    }
  } catch { /* fall through to the default local endpoint */ }
  return 'http://127.0.0.1:11434';
}

function saneModel(value) {
  return typeof value === 'string' && /^[\w.:-]{2,80}$/u.test(value) && !/cloud/i.test(value) ? value : null;
}

async function postJson(fetchImpl, url, body, headers = {}, timeoutMs = 30000) {
  const reply = await fetchImpl(url, {
    method: 'POST', redirect: 'error',
    headers: {'Content-Type': 'application/json', ...headers},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!reply.ok) {
    const error = new Error('Provider request failed (HTTP ' + reply.status + ').');
    error.status = reply.status;
    throw error;
  }
  return reply.json();
}

async function getJson(fetchImpl, url, timeoutMs = 4000) {
  const reply = await fetchImpl(url, {redirect: 'error', signal: AbortSignal.timeout(timeoutMs)});
  if (!reply.ok) throw new Error('Provider request failed (HTTP ' + reply.status + ').');
  return reply.json();
}

function parsePlanJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('The provider returned no text.');
  const unfenced = raw.replace(/```(?:json)?/giu, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The provider did not return a JSON plan.');
  const parsed = JSON.parse(unfenced.slice(start, end + 1));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The provider returned a plan in the wrong shape.');
  }
  return parsed;
}

function directorMessages(input) {
  const system = [
    'You are the AI Director for a local sitcom studio app. The user gives a natural staging command.',
    'Reply with ONLY a JSON object, no prose, using exactly this plan shape (omit fields you do not need):',
    '{',
    ' "summary": "one short sentence describing what you changed",',
    ' "castAdd": [{"name":"Bea","role":"Neighbor (30s)","personality":"Nosy but kind","outfit":"Red jacket and jeans","color":"#E11D48","portrait":"👩","voice":"af_bella","edgeVoice":"en-US-AriaNeural","sapiVoice":"Aria","speed":0,"pitch":1}],',
    ' "castUpdate": [{"id":"MAYA","personality":"...","outfit":"...","voice":"af_nicole","edgeVoice":"en-US-SaraNeural","sapiVoice":"Sara","speed":5,"pitch":1.05}],',
    ' "scenesAdd": [{"name":"City Street","backdropPreset":"street","backdropPrompt":"city street at dusk","camera":"wide-establishing","weather":"sunset","props":[{"name":"Red pickup truck","icon":"🛻","x":72,"y":74,"scale":1.4}],"placeCharacters":[{"castId":"NOAH","x":40,"y":88,"scale":1,"pose":"standing"}]}],',
    ' "updateActiveScene": {"name":"City Street","backdropPreset":"street","camera":"medium-two-shot","weather":"rain","propsAdd":[{"name":"Tree","icon":"🌲","x":15,"y":70,"scale":1.2}],"placeCharacters":[{"castId":"NOAH","x":40,"y":88,"scale":1,"pose":"sitting"}],"shoulderLeftId":"GABRIEL","shoulderRightId":"DUKE"},',
    ' "showFormat": "episode|short|news",',
    ' "episodeTitle": "THE GOOD SIDE — ...",',
    ' "activeSceneName": "City Street",',
    ' "scriptText": "TITLE: ...\\n\\nSCENE 1: Kitchen - Morning\\n[PASTORMIKE pose=standing prop=none emotion=sincere eyeLine=camera] ...\\n[NOAH pose=sitting prop=\\"Coffee cup\\" emotion=nervous eyeLine=GRACE] Is that my third pancake, or are we sharing now?",',
    ' "scriptAppend": "SCENE 2: ...\\n[GRACE pose=leaning prop=none emotion=smug eyeLine=NOAH] ..."',
    '}',
    'Rules:',
    '- PASTED SCRIPT / PREMISE FIDELITY (highest priority — overrides the episode-shape and location-rotation rules below): if the command contains a pasted episode (TITLE:/SCENE headings and/or [SPEAKER] dialogue lines) or an episode premise/title, that text is the show. Reproduce it faithfully: keep the exact title, the exact scene headings in their exact order, the exact characters placed in each scene, and the exact dialogue wording (you may only normalise a speaker name to its cast ID and add/keep blocking metadata inside the tag). NEVER substitute stock or generic banter for the user\'s lines (no car/AUX/road-trip filler, no invented detour locations), and never add scenes, speakers or plot beats the user did not write. For a premise-only command (e.g. an episode called "The Holy Group Chat" about a prayer group chat), every scene, character and line must serve that premise and its named characters, with locations taken from the premise in the order named.',
    '- NO NARRATOR: there is no narrator character or voice in this show — never write a narrator speaker tag, never add a narrator cast member, and never write narration/weather-report intros. Characters speak for themselves.',
    '- backdropPreset must be one of: ' + BACKDROP_PRESETS.join(', ') + '.',
    '- camera must be one of: ' + CAMERAS.join(', ') + '. weather must be one of: ' + WEATHERS.join(', ') + '.',
    '- voice (Kokoro clean-WAV fallback) must be one of the availableVoices IDs; edgeVoice (primary expressive neural voice) must be one of the availableEdgeVoices IDs; sapiVoice is the preferred installed Windows SAPI/OneCore voice name for the middle tier (Edge neural first, then natural Windows voices, then Kokoro). Show-bible neural casting: ' + JSON.stringify(CAST_EDGE_VOICES) + '. Show-bible Windows-voice preferences: ' + JSON.stringify(CAST_SAPI_VOICES) + '.',
    '- INFINITE WORLD: the user may ask for ANY place (woods/campground, car interior, mall, arcade, church sanctuary, diner booth, porch, library, gym…). Set backdropPreset to the closest archetype key and always write a rich backdropPrompt naming the place, its furniture and props — the procedural composer builds layered sets from that text. Never refuse a location as unavailable.',
    '- EPISODE SHAPE: a main episode is 6 minutes across 6–8 scenes (~45–60s each). When writing a full episode, script 6–8 SCENE headings in distinct locations with a cold open, a Gabriel-vs-Duke shoulder debate beat, and a Pastor Mike tag; end each scene on a visual-gag button line.',
    '- RUNTIME SCALING: if the command names a runtime (e.g. "6-minute episode", "360 seconds", "90-second sketch"), divide it by ~52 seconds to pick the scene count, then clamp into the format band (main episode 6–8 scenes, news 2–4, short 1–2) and move sequentially through distinct locations that follow the story beats (church → parking lot → car → coffee shop/woods/school → porch → living room → bedroom). Each scene opens on a wide-establishing shot; the renderer cuts to medium-two-shot and close-up per dialogue beat and stamps a clean establishing location card at every scene change.',
    '- BODY LANGUAGE: placeCharacters entries may carry "pose": one of ' + [...STAGE_POSES, 'sipping'].join('|') + ' (e.g. sitting in a booth/pews/car seat, kneeling/bending to pick something up, sipping/holdingCup for coffee, eating from a plate). The stage handles eye-line tracking, lip-sync, blinking and brows automatically — cast seated poses in seated furniture scenes.',
    '- BEAT BLOCKING METADATA (every written line): annotate EACH script line inside its speaker tag with pose, prop, emotion and eyeLine, e.g. [NOAH pose=sitting prop="Coffee cup" emotion=nervous eyeLine=partner] Is that syrup mine or yours? pose is one of ' + [...STAGE_POSES, 'sipping'].join('|') + '; prop is the in-scene prop in hand (quote multi-word names) or none; emotion is one of ' + BEAT_EMOTIONS.join('|') + '; eyeLine is one of ' + EYE_LINE_TARGETS.join('|') + ' or a cast ID (GRACE, NOAH…). The named pose/prop/emotion/eye-line wins over placement defaults on stage; metadata is never spoken. Untagged legacy lines still play (pose derived from the line + furniture).',
    '- BANTER, NOT NARRATION: write the exchange the audience hears, not the stage directions — snappy teen/mentor back-and-forth with interruptions ("—wait—"), reactions to the prop in frame and callbacks, like a Family Guy / American Dad scene; never have a character announce their own movement, pose, eating or looking (see the DIALOGUE rules below, which are strict).',
    '- color is a hex color for the character avatar. portrait is a single emoji or empty string.',
    '- speed is an integer from -20 to 20 (Kokoro rate %). pitch is 0.8 to 1.3.',
    '- Teen cast — NOAH, GRACE, CALEB, GABRIEL — always use speed 15 (1.15x tempo) and pitch 1.12 (+2 semitones) for younger teen voices. Pastor Mike stays warm and adult at speed 0, pitch 1; never pitch the teens down or slow them.',
    '- prop/character x and y are percentages of the 16:9 stage (0-100 left-to-right, 0-100 top-to-bottom). y is where the character\'s feet stand (about 88). scale is 0.4 to 3.',
    '- Reuse existing cast IDs and scene names from the context instead of duplicating them. Only invent a scriptText when the user asks to write an episode/scene/script/dialogue; use [SPEAKERID] tags matching cast IDs. Never use a narrator tag — there is no narrator voice (see NO NARRATOR above).',
    '- When the user asks to add a character but gives no details, invent a fitting name, role, personality, outfit and voice.',
    '- SCENE-ACCURATE CASTING: a scene only ever shows the characters who are in it. Use placeCharacters listing just the mentioned characters (or just the speakers of that script scene) spread across the stage — NEVER place the whole cast in a lineup, and never set placeAllCast. Characters without a placement in a scene stay off stage for that scene.',
    '- Camera is cut per dialogue beat by the renderer (wide-establishing → medium-two-shot → close-up on the speaker); set the scene camera only when the user asks for a specific framing (wide-establishing to open wide, medium-two-shot for a two-person exchange, close-up for a reaction, gabriel-duke-split for a shoulder showdown).',
    '- Characters are full-body and identified by their look and the subtitles — never describe labels or captions as set dressing.',
    '- When the user moves characters somewhere, placeCharacters for just those characters and add the mentioned props.',
    '- This is THE GOOD SIDE in New Hope. Official 12-character ensemble — reuse these exact cast IDs: AMES, CALEB, DUKE, GABRIEL, GRACE, JAMES, JOSH, KAREN, KEV, MILES, NOAH (overthinker), PASTORMIKE. Gabriel is Noah\'s LEFT shoulder angel and Duke his RIGHT shoulder devil (anchored only to Noah). Ames, James, Josh, Karen, Kev and Miles are PROPOSED / NOT CANON until approved — flag them as such and never present them as established canon.',
    '- CREATE EPISODE commands ("CREATE EPISODE: The Good Side — Episode <N> — <Premise>") are handled deterministically by the local 9-step planner — script, continuity vs the official 12, storyboard, voices, lip-sync, 1920x1080 animation, ducked music/stingers and QC export — never invented by a provider.',
    '- Set showFormat: "short" for YouTube Shorts/9:16 sketches, "news" for a New Hope Evening News segment (backdropPreset newsDesk), otherwise "episode".',
    '- For shoulder-angel arguments, set shoulderLeftId "GABRIEL" and shoulderRightId "DUKE" on the scene (they pop in beside Noah\'s shoulders whenever Noah is on stage) and write alternating [GABRIEL]/[DUKE]/[NOAH] lines. Gabriel and Duke need no placeCharacters placement of their own.',
    '- Backdrops: bedroom = Noah\'s Bedroom, hallway = High School Hallway, coffeeShop = Grind Coffee Shop, youthRoom = Church Youth Room, townSquare = New Hope Town Square, newsStudio/newsDesk = Evening News Studio, school = New Hope High School exterior, suburban = Suburban Street. Write a rich warm illustrated backdropPrompt for the set.',
    ...SHOW_DONT_TELL_RULES.filter((rule) => !/\[NARRATOR\] is only/.test(rule)).map((rule) => '- DIALOGUE: ' + rule),
  ].join('\n');
  const context = input.context && typeof input.context === 'object' ? input.context : {};
  const slimCast = (Array.isArray(context.cast) ? context.cast : []).slice(0, 60).map((member) => ({
    id: member.id, name: member.name, role: member.role, voice: member.voice,
  }));
  const slimScenes = (Array.isArray(context.scenes) ? context.scenes : []).slice(0, 40).map((scene) => ({
    id: scene.id, name: scene.name, backdropPreset: scene.backdropPreset, camera: scene.camera, weather: scene.weather,
    shoulderLeftId: scene.shoulderLeftId ?? '', shoulderRightId: scene.shoulderRightId ?? '',
    placedCastIds: (Array.isArray(scene.placements) ? scene.placements : []).map((p) => p.castId).filter(Boolean),
  }));
  const pastedScript = extractPastedScript(input.prompt);
  const user = JSON.stringify({
    command: String(input.prompt ?? '').slice(0, 20000),
    // When the user pasted an episode, this is their exact script (scenes,
    // speakers, dialogue) — reproduce it verbatim; do not invent alternatives.
    pastedScriptVerbatim: pastedScript ? pastedScript.scriptText : null,
    pastedScriptTitle: pastedScript?.title || titleFromPrompt(input.prompt) || null,
    currentCast: slimCast,
    currentScenes: slimScenes,
    activeSceneId: context.activeSceneId ?? null,
    // Room for full 6,000+ word scripts (excerpts stay bounded for providers).
    scriptExcerpt: String(context.scriptText ?? '').slice(0, 60000),
    availableVoices: KOKORO_VOICES.map((voice) => voice.id),
    availableEdgeVoices: EDGE_VOICES.map((voice) => voice.id),
    showBibleEdgeCasting: CAST_EDGE_VOICES,
    showBibleSapiCasting: CAST_SAPI_VOICES,
    beatMetadata: {pose: [...STAGE_POSES, 'sipping'], emotion: BEAT_EMOTIONS, eyeLine: EYE_LINE_TARGETS},
    episodeTarget: '6 minutes, 6-8 scenes, ~45-60s per scene',
  });
  return [{role: 'system', content: system}, {role: 'user', content: user}];
}

async function ollamaPlan(messages, input, fetchImpl) {
  const base = saneOllamaBase(input.ollamaUrl);
  let model = saneModel(input.ollamaModel) || saneModel(process.env.WWS_OLLAMA_MODEL);
  if (!model) {
    // Pick an installed local model instead of assuming one name exists.
    const tags = await getJson(fetchImpl, base + '/api/tags');
    model = saneModel(tags?.models?.[0]?.name) || 'llama3.2:3b';
  }
  const data = await postJson(fetchImpl, base + '/api/chat', {
    model, messages, stream: false, format: 'json',
    options: {temperature: 0.3, num_predict: 1400},
  }, {}, 90000);
  return {raw: data?.message?.content ?? data?.response, model};
}

async function openRouterPlan(messages, input, settings, fetchImpl) {
  const key = typeof settings?.openRouter === 'string' ? settings.openRouter.trim() : '';
  if (!key) throw new Error('No OpenRouter key is configured in the AI Brain Vault & Settings.');
  const data = await postJson(fetchImpl, 'https://openrouter.ai/api/v1/chat/completions', {
    model: 'openrouter/free',
    provider: {max_price: {prompt: 0, completion: 0, request: 0}},
    messages, response_format: {type: 'json_object'},
    max_tokens: 1400, temperature: 0.3, stream: false,
  }, {Authorization: 'Bearer ' + key}, 45000);
  return {raw: data?.choices?.[0]?.message?.content, model: 'openrouter/free'};
}

/**
 * Run the sitcom AI Director. `provider` is 'auto' (Ollama, then OpenRouter),
 * 'ollama', 'openrouter' or 'local' handled by the caller. Throws an Error
 * listing each provider's failure when no provider produced a usable plan.
 */
export async function directSitcomScene(input = {}) {
  const prompt = String(input.prompt ?? '').trim();
  if (!prompt || prompt.length > 20000) throw new Error('Type a director command first (up to 20,000 characters).');
  const fetchImpl = input.fetchImpl || globalThis.fetch;
  // CREATE EPISODE is a deterministic local production command — never a
  // provider prompt (its screenplay/continuity must be exact, not invented).
  const createEpisodePlan = createEpisodeDirectorPlan(prompt);
  if (createEpisodePlan) return {plan: createEpisodePlan, provider: 'create-episode', model: '9-step deterministic plan'};
  const settings = input.settings || {};
  const preference = ['auto', 'ollama', 'openrouter'].includes(input.provider) ? input.provider : 'auto';
  const messages = directorMessages({...input, prompt});
  const order = preference === 'auto' ? ['ollama', 'openrouter'] : [preference];
  const attempts = [];
  for (const name of order) {
    if (name === 'openrouter' && input.offline) {
      attempts.push('openrouter: skipped while the studio is offline');
      continue;
    }
    try {
      const {raw, model} = name === 'ollama'
        ? await ollamaPlan(messages, input, fetchImpl)
        : await openRouterPlan(messages, input, settings, fetchImpl);
      return {plan: sanitizeDirectorPlan(parsePlanJson(raw), prompt), provider: name, model};
    } catch (error) {
      attempts.push(name + ': ' + (error?.status ? 'HTTP ' + error.status : error?.message || 'unavailable'));
    }
  }
  throw new Error('AI Director providers unavailable — ' + attempts.join('; ') + '.');
}
