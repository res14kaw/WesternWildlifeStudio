// "Show, don't tell" sitcom dialogue rules for THE GOOD SIDE.
//
// Animated sitcoms (Family Guy / American Dad pacing) never narrate the
// blocking: nobody says "I am walking to the movies" while the audience can
// see them walk. Lines react to what is physically happening — the cup being
// sipped, the booth seat, the scrolling road, the church pew — with snappy
// teen/mentor banter, interruption beats and button lines.
//
// This pure module is the single source of truth enforced everywhere:
//   * the AI Director system prompt (src/lib/sitcom-director.mjs) quotes
//     SHOW_DONT_TELL_RULES verbatim,
//   * the 1080p renderer (src/lib/sitcom-render.mjs) audits every script,
//     repairs clunky first-person stage narration into in-scene reactions,
//     and records the audit in the render receipt,
//   * the live studio's offline director writes from the same templates,
//   * line-to-line pauses (expressive neural-voice pacing) come from
//     pauseAfterLine().

export const SHOW_DONT_TELL_RULES = Object.freeze([
  'SHOW, DON\'T TELL — STRICT: never narrate physical action the audience can see. BANNED, in every person and contraction: "I am walking to the movies", "We are driving to the diner", "Now I am eating pancakes", "Now we are sitting down", "I\'m sipping my coffee", "We\'re heading to school", "I am looking at you", "now I see the car". The camera/stage already shows the movement, pose, prop and eye-line; the character REACTS to it in character instead of announcing it.',
  'Tie every line to a physical action or prop actually in the scene (the coffee being sipped, the plate being eaten from, the car seat, the pew, the locker being slammed) — name the object, dodge it, spill it, share it, steal a fry from it.',
  'Write natural TV-sitcom banter with Family Guy / American Dad pacing: short lines (roughly 4–18 words), interruptions ("—wait, wait—"), talking over each other, callbacks to earlier lines in the scene, and one button/punch line per exchange. Gabriel = sincere earnest; Duke = snack-fuelled shortcut temptation; Grace = dry sarcasm; Pastor Mike = warm dad-joke mentor.',
  'No exposition dumps and no narrator weather reports. [NARRATOR] is only a 6-second cold-open teaser ("New Hope, 8:47 AM — Noah is already late.") never a play-by-play of the blocking.',
  'Ask questions characters would actually ask in the moment ("Is that my third pancake or yours?") instead of announcing intentions ("I am going to eat a pancake").',
  'End scenes on a visual gag line that pays off the prop/action in frame, then cut.',
  'BLOCKING METADATA PER BEAT: tag every spoken line with its stage blocking inside the speaker tag — [NOAH pose=sitting prop="Coffee cup" emotion=nervous eyeLine=partner] — pose one of standing|walking|sitting|leaning|kneeling|bending|sipping|eating|gesturing, prop the in-scene prop in hand (or none), emotion the played feeling, eyeLine the look target (a cast ID, partner, camera, prop, shoulder-left or shoulder-right). The metadata drives the stage and is never spoken aloud.',
]);

// First-person / plural / omniscient narration of visible blocking, in every
// form a character might blurt it: "I am …", "I'm …", "We are …", "We're …",
// with an optional "now" before or after the subject ("Now I am eating …").
// Kept deliberately narrow (present-tense "<subject> <verb>ing …") so ordinary
// intentions, proposals and feelings ("I am going to choose the brave one",
// "Let's walk to the movies", "We are going to win this") survive untouched.
const SUBJECT = "(?:now\\s+)?(?:i\\s+am|i'm|we\\s+are|we're)(?:\\s+now)?";
const DESTINATION = "(?:to|toward|towards|into|over|downstairs|upstairs)\\s+(?:the\\s+|a\\s+|my\\s+|your\\s+)?[a-z]";
const BARE_PLACE = "(?:home|school|church|work|bed)\\b";
export const BANNED_NARRATION_PATTERNS = Object.freeze([
  {id: 'walking-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:walking|running|jogging|heading|coming|leaving)\\s+${DESTINATION}`, 'i'), reason: 'narrates visible movement'},
  {id: 'going-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+going\\s+(?:to|toward|towards|into|over)\\s+(?:the|a|my|your)\\s+[a-z]`, 'i'), reason: 'narrates visible movement'},
  {id: 'going-place-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:walking|running|jogging|heading|going|coming|leaving)\\s+to\\s+${BARE_PLACE}`, 'i'), reason: 'narrates visible movement to a bare place noun'},
  {id: 'sitting-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:sitting(?:\\s+down)?|standing|kneeling|leaning|bending)\\b`, 'i'), reason: 'narrates a visible pose'},
  {id: 'driving-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:driving|riding|in the car|in the passenger seat)\\b`, 'i'), reason: 'narrates visible travel'},
  {id: 'eating-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:eating|drinking|sipping|holding|carrying)\\b`, 'i'), reason: 'narrates a visible prop action'},
  {id: 'looking-narration', pattern: new RegExp(`\\b${SUBJECT}\\s+(?:looking at|staring at|watching)\\b`, 'i'), reason: 'narrates the eye-line the stage already shows'},
  {id: 'now-i-see', pattern: /\bnow\s+(?:i|we)(?:\s+can)?\s+see\b/i, reason: 'narrates what just entered frame'},
  {id: 'third-person-blocking', pattern: /\b(?:he|she|they) (?:walks?|runs?|sits?|stands?|drives?|eats?|drinks?|heads?|rides?) (?:to|down|into|over|up)\b/i, reason: 'third-person play-by-play of the blocking'},
]);

const PLACE_OR_OBJECT = /\b(?:to|toward|towards|into|over|at|in|from)\s+(?:the\s+|a\s+|my\s+|your\s+)?([a-z][a-z' -]{1,28}?)(?:\.|,|!|\?|$)/i;

export function auditDialogueLine(text) {
  const t = String(text ?? '');
  return BANNED_NARRATION_PATTERNS
    .filter(({pattern}) => pattern.test(t))
    .map(({id, reason}) => ({id, reason, text: t.slice(0, 160)}));
}

export function auditSitcomDialogue(lines = []) {
  const issues = [];
  (lines ?? []).forEach((line, index) => {
    for (const issue of auditDialogueLine(line?.text ?? line)) {
      issues.push({...issue, index, speaker: line?.speaker ?? null});
    }
  });
  return {issues, clean: issues.length === 0};
}

// Deterministic repair: convert banned first-person stage narration into a
// snappy in-scene reaction tied to the named place/object. Lines that are
// already clean pass through byte-for-byte.
export function repairShowDontTellLine(text, {speaker = ''} = {}) {
  const original = String(text ?? '').trim();
  if (!auditDialogueLine(original).length) return {text: original, repaired: false};
  const lower = original.toLowerCase();
  const place = PLACE_OR_OBJECT.exec(lower)?.[1]?.trim().replace(/\s+/g, ' ');
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  let repaired;
  if (/\b(sitting|standing|kneeling|leaning)\b/.test(lower)) {
    repaired = place ? `Okay — ${place}. New plan, same brave face.` : 'Okay. Deep breath. Brave face on.';
  } else if (/\b(driving|riding|in the car|passenger seat)\b/.test(lower)) {
    repaired = 'Shotgun rules apply — and yes, I called it before we even parked.';
  } else if (/\b(eating|drinking|sipping)\b/.test(lower)) {
    repaired = place ? `Wait — is that ${place} mine, or are we sharing now?` : 'Okay wait — whose is this? Asking before I take a bite.';
  } else if (/\b(holding|carrying)\b/.test(lower)) {
    repaired = place ? `Hands full, brain empty — somebody take the ${place}.` : 'Hands full — somebody take this before I drop it.';
  } else if (/\b(looking at|staring at|watching)\b/.test(lower)) {
    repaired = 'You\'re saying that like I wasn\'t just staring at it for nine minutes.';
  } else if (/\bnow i (?:see|can see)\b/.test(lower)) {
    repaired = 'Oh good, we\'re doing the obvious thing out loud now. Love that for us.';
  } else if (place) {
    repaired = `${cap(place)}? Right now? Okay — new plan, no rehearsing this time.`;
  } else {
    repaired = 'Okay. New plan — and this time I\'m saying it like I mean it.';
  }
  void speaker;
  return {text: repaired, repaired: true, original};
}

// Expressive pacing between neural-voice lines: ellipses and scene turns get
// air, questions hang a beat, exclamations get a hair less, rapid same-speaker
// continuations stay tight. Consumed by buildSitcomTimings via gapSeconds.
export function pauseAfterLine(line = {}, next = null) {
  const text = String(line?.text ?? '');
  let pause = 0.32;
  if (/\.\.\.|…/.test(text)) pause = 0.85;
  else if (/\?\s*$/.test(text)) pause = 0.55;
  else if (/!\s*$/.test(text)) pause = 0.4;
  else if (/[,;:]\s*$/.test(text)) pause = 0.5;
  // Trailing em-dash = the line was talked over; the next voice lands on top
  // of it (Family Guy / American Dad overlap pacing), so the breath shrinks.
  if (/[—–-]\s*$/.test(text) && !/\.\.\.\s*$/.test(text)) pause = Math.min(pause, 0.2);
  if (next && line?.speaker && next?.speaker && next.speaker !== line.speaker) pause += 0.08;
  if (next && line?.sceneName && next?.sceneName && next.sceneName !== line.sceneName) pause += 0.35;
  return Math.min(1.2, Math.max(0.22, Math.round(pause * 100) / 100));
}

// Snappy, prop-tied banter templates for the offline director. Each returns a
// line about something the audience can see the character doing/holding.
export function sceneBanterLines({archetype = 'custom', props = [], speakers = []} = {}) {
  const prop = (props.find((p) => p?.name)?.name ?? 'coffee').toLowerCase();
  const byArchetype = {
    carInterior: [
      'Shotgun was called. Them\'s the rules, I don\'t make them.',
      'If you touch the aux again I\'m walking. Slowly. In this moving car.',
      'Are we lost, or is this the scenic detour with the better snacks?',
    ],
    campground: [
      'Okay, who packed the tent and forgot the tent poles? Show yourself.',
      'That campfire is not a mood, it is a commitment. Marshmallow. Now.',
      'I heard a twig snap. Statistically that was either a raccoon or my dignity.',
    ],
    dinerBooth: [
      'Is that my third pancake or yours? Be honest, the syrup is right there.',
      'Trade you one fry for the good seat. Final offer.',
      'We do not talk about the milkshake incident. It is in the booth\'s past.',
    ],
    churchSanctuary: [
      'Whispering in the pews counts as cardio, right?',
      'That hymn had four verses and one mercy. We\'re on verse three.',
    ],
    mall: [
      'We have been in this mall for forty minutes and bought one pretzel. Growth.',
      'That store window is judging my shoes and it is CORRECT.',
    ],
    arcade: [
      'One more token. Winner gets bragging rights and the last token. Same thing.',
      'I finally beat your high score and I frame screenshots now.',
    ],
    classroom: [
      'You cannot open the textbook with your elbow. Watch me. —Ow. Worth it.',
      'The whiteboard says "pop quiz" like it shares custody of our Friday.',
    ],
  };
  const pool = [...(byArchetype[archetype] ?? [])];
  if (!pool.length && prop) {
    pool.push(
      `Okay, say it with the ${prop} still in your hand. Brave face.`,
      `Wait — the ${prop}?? We\'re really doing this thing right now?`,
      `New Hope rule: nobody handles the ${prop} alone. Teamwork. Messy teamwork.`,
    );
  }
  if (!pool.length) pool.push('Okay. Deep breath. New plan, same brave face.');
  const order = speakers && speakers.length ? speakers : ['NOAH'];
  return pool.map((text, i) => ({speaker: order[i % order.length], text}));
}
