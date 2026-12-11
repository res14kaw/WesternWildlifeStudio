// Educational Field Guide metadata + narration scripting for Wild Calls of
// North America. Pure data/logic (no Node or DOM APIs) so the same module
// runs in the renderer, the studio backend and the browser UI.
//
// Every species brief — wild birds, elk, wolves, owls, frogs and domestic
// farm animals alike — resolves to a Field Guide card carrying the Common
// Name, Scientific Name, Habitat/Range, Call Type & Behavioral Meaning and a
// 'Listen & Identify' quiz prompt. fieldGuideScript() turns that card into
// short Kokoro narration lines and planFieldGuideAudio() lays those lines
// *between* isolated, fully ducked animal calls on the program timeline, so
// the voice never talks over the recording it is teaching the viewer to hear.

const folded = (value) => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Signature call type + behavioral meaning per species (keyed by folded
// scientific name). Meaning is one or two plain factual sentences: what the
// call is for, and how a listener can tell it apart in the field.
const CALL_INFO = Object.freeze({
  'haliaeetus leucocephalus': {callType: 'Thin Descending Whistle', distinguishing: 'a thin, descending whistle that sounds surprisingly weak for such a large bird', meaning: 'Bald eagles whistle to keep contact with a mate and to defend a feeding territory over open water.'},
  'ursus arctos': {callType: 'Huff, Breath and Rustle', meaning: 'Grizzlies huff and chuff as a warning when they feel crowded; most of what you hear is breath, brush and moving weight rather than roaring.'},
  'ursus arctos horribilis': {callType: 'Huff, Breath and Rustle', meaning: 'Grizzlies huff and chuff as a warning when they feel crowded; most of what you hear is breath, brush and moving weight rather than roaring.'},
  'canis lupus': {callType: 'Long Night Howl', distinguishing: 'a long, steady howl that rises and holds, nothing like a coyote yip', meaning: 'Wolves howl to hold the pack together across distance and to announce territory; one voice can sound like several.'},
  'cervus canadensis': {callType: 'Elk Bugle', distinguishing: 'a bugle that climbs from a low grunt into a bright whistle and falls back to a grunt', meaning: 'Bulls bugle in the rut to attract cows and challenge rivals; cows answer with shorter calls of their own.'},
  'bison bison': {callType: 'Deep Bellow and Breath', meaning: 'Bison bellow and grunt to stay in contact within the herd; in the rut, bulls bellow rolled-wallowing calls across the prairie.'},
  'puma concolor': {callType: 'Rare Yowl and Whistle', distinguishing: 'mostly silence — a yowl or whistle stands out precisely because mountain lions so rarely call', meaning: 'Mountain lions are quiet lone hunters; yowls and whistles carry only in mating season or when a mother calls her kittens.'},
  'ovis canadensis': {callType: 'Horn Clash, Snort and Bleat', meaning: 'Rams clash horns to settle dominance in the rut; ewes and lambs keep contact with soft bleats and snorts on the rocks.'},
  'bubo virginianus': {callType: 'Deep Territory Hoot', distinguishing: 'deep, stuttered hoots — who cooks for you — quite unlike a barred owl', meaning: 'Great horned owls hoot to claim territory and keep pair contact after dark; the male and female duet on still nights.'},
  'buteo jamaicensis': {callType: 'Descending Scream', meaning: 'The red-tailed hawk screaming rasp carries over open country as a territorial alarm from a high perch.'},
  'odocoileus hemionus': {callType: 'Soft Contact Grunt', meaning: 'Mule deer grunt and snort to stay in contact at the forest edge; a stomping snort warns of a predator nearby.'},
  'odocileus hemionus': {callType: 'Soft Contact Grunt', meaning: 'Mule deer grunt and snort to stay in contact at the forest edge; a stomping snort warns of a predator nearby.'},
  'antilocapra americana': {callType: 'Short Snort-Wheeze', meaning: 'Pronghorn snort-wheeze in alarm and use soft contact calls to keep the band together across the sagebrush.'},
  'canis latrans': {callType: 'Yip Chorus and Howl', distinguishing: 'rapid yips and barks that build into a chorus bigger than the number of coyotes present', meaning: 'Coyote yips, barks and howls hold a pair or family group together and warn neighbors away from their territory.'},
  'falco peregrinus': {callType: 'Sharp Kak', meaning: 'Peregrines kak sharply and repeatedly to defend the cliff eyrie and drive other birds away.'},
  'alces alces': {callType: 'Wetland Grunt and Moo', meaning: 'Cows moose-call with a long moaning moo to attract bulls; bulls answer with grunts and splashing through the shallows.'},
  'archilochus colubris': {callType: 'Sharp Chitter', distinguishing: 'a rapid chitter, with a wing hum underneath that is flight sound, not voice', meaning: 'Ruby-throated hummingbirds chitter while chasing rivals from flowers and feeders; the left-right buzz is wings, not a call.'},
  'vulpes vulpes': {callType: 'Sharp Bark and Scream', meaning: 'Foxes bark to warn and locate cubs; the eerie vixen scream carries through winter nights in the breeding season.'},
  'bos taurus': {callType: 'Pasture Moo and Low Bellow', distinguishing: 'a low moo that swells and falls, answered from across the pasture', meaning: 'Cattle moo to keep contact with the herd; a cow and her calf recognize each other by voice and answer back.'},
  'equus caballus': {callType: 'Rising Neigh and Whinny', meaning: 'Horses neigh and whinny to locate herd mates they cannot see; each horse has an individual voice its companions recognize.'},
  'ovis aries': {callType: 'Hillside Bleat', meaning: 'Sheep bleat to stay with the flock and call lambs; a ewe and her lamb answer each other in individual voices.'},
  'gallus gallus': {callType: 'Dawn Crow', meaning: 'A rooster crows at dawn to announce his territory and advertise to hens; the crow repeats through the morning, not only at sunrise.'},
  'turdus migratorius': {callType: 'Whistled Song Phrases', meaning: 'Robins sing clear whistled phrases from first light to claim a garden territory and attract a mate.'},
  'anas platyrhynchos': {callType: 'Female Quack', meaning: 'The loud quack is mostly the female mallard calling the flock together; drakes make a quieter, rasping note.'},
  'branta canadensis': {callType: 'Far-Carrying Honk', meaning: 'Canada geese honk to keep the skein together in flight and to warn on the ground; the whole flock answers at once.'},
  'meleagris gallopavo': {callType: 'Dawn Gobble', meaning: 'Male wild turkeys gobble at dawn in spring to attract hens; hens answer with softer yelps and clucks.'},
  'lithobates catesbeianus': {callType: 'Jug-o-Rum Croak', distinguishing: 'a deep jug-o-rum croak from the largest North American frog', meaning: 'Male bullfrogs give the deep jug-o-rum croak from the pond edge to claim a breeding territory on warm nights.'},
  'grygryllus campestris': {callType: 'Night Chirp', meaning: 'Male field crickets chirp by rubbing their wings together; warmer nights make the chirps faster.'},
  'gryllus campestris': {callType: 'Night Chirp', meaning: 'Male field crickets chirp by rubbing their wings together; warmer nights make the chirps faster.'},
  'procyon lotor': {callType: 'Night Churr and Growl', meaning: 'Raccoons churr, grunt and growl along creeks at night; mothers call kits with soft churring notes.'},
  'sciurus carolinensis': {callType: 'Barking Alarm Call', meaning: 'Gray squirrels bark from the canopy to warn of a predator below; the tail flicks with every bark.'},
});

function cleanText(value, limit = 220) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function resolveSpecies(input) {
  if (!input || typeof input !== 'object') return null;
  if (input.species && typeof input.species === 'object') return input.species;
  if (input.common || input.scientific) return input;
  return null;
}

export function fieldGuideFor(input = {}) {
  const species = resolveSpecies(input);
  const commonName = cleanText(species?.common || input.subject || input.primarySubject || input.title || 'Wildlife', 80)
    .replace(/[.!?]+$/u, '') || 'Wildlife';
  const scientificName = cleanText(species?.scientific || '', 60) || null;
  const habitat = cleanText(input?.location?.habitat || species?.habitat || input.setting || '', 120);
  const region = cleanText(species?.region || (input?.location?.requested ? input.location.label : '') || '', 80);
  const habitatRange = [habitat, region && folded(region) !== folded(habitat) && !folded(habitat).includes(folded(region)) ? region : '']
    .filter(Boolean).join(' · ') || 'North American habitat';
  const info = scientificName ? CALL_INFO[folded(scientificName)] : undefined;
  const callType = cleanText(info?.callType || input?.listeningCue?.callNoun || 'Field Call', 70);
  const behavioralMeaning = cleanText(info?.meaning || species?.note || species?.clue || '', 260)
    || `Listen for the ${callType.toLowerCase()} and how it changes as the scene unfolds.`;
  const quizPrompt = cleanText(
    info?.distinguishing
      ? `Listen & identify: pick out ${info.distinguishing} in this recording.`
      : `Listen & identify: which ${callType.toLowerCase()} did you hear first, and how many times?`,
    180);
  return Object.freeze({
    commonName,
    scientificName,
    habitat,
    region: region || null,
    habitatRange,
    callType,
    behavioralMeaning,
    quizPrompt,
    // Rendered lower-third line, e.g. "Gray Wolf · Canis lupus".
    cardTitle: scientificName ? `${commonName} · ${scientificName}` : commonName,
  });
}

export function fieldGuideScript(project = {}) {
  const guide = fieldGuideFor(project);
  const spokenName = guide.commonName.replace(/^Domestic\s+/i, (match) => match);
  const intro = `Field guide. The ${spokenName}${guide.scientificName ? `, ${guide.scientificName}` : ''}. Look for it in ${guide.habitatRange.replace(/·/g, 'and')}.`;
  const nomination = `Listen for the ${guide.callType.toLowerCase()}. ${guide.behavioralMeaning}`;
  const habitatLine = `${spokenName} habitat. ${guide.habitatRange}. ${cleanText(project?.species?.note || '', 160)}`
    .replace(/\s+/g, ' ').trim();
  const quiz = `${guide.quizPrompt} Count the ${guide.callType.toLowerCase()}s out loud as they come.`;
  const closing = `One last listen. ${guide.quizPrompt}`;
  if (project?.format === 'long') {
    return Object.freeze([
      Object.freeze({id: 'intro', label: 'Species', text: intro}),
      Object.freeze({id: 'identify', label: 'Call type', text: nomination}),
      Object.freeze({id: 'meaning', label: 'Behavioral meaning', text: `${guide.callType}. ${guide.behavioralMeaning}`}),
      Object.freeze({id: 'habitat', label: 'Habitat & range', text: habitatLine}),
      Object.freeze({id: 'quiz', label: 'Listen & Identify', text: closing}),
    ]);
  }
  return Object.freeze([
    Object.freeze({id: 'intro', label: 'Species', text: intro}),
    Object.freeze({id: 'call', label: 'Call type', text: nomination}),
    Object.freeze({id: 'quiz', label: 'Listen & Identify', text: quiz}),
  ]);
}

// Lay Kokoro narration segments between isolated animal-call excerpts.
// Shorts: intro narration -> call -> meaning -> call replay -> quiz.
// Long-form: narration beats are spread across the runtime, each followed
// by an isolated call, with extra call-only replays filling the gaps.
// narrationDurations are measured from the synthesized WAVs; if the plan
// would overrun the program duration, pauses and call excerpts shrink and
// the final quiz line is trimmed to fit — events never overlap and the
// last event always ends inside the program.
export function planFieldGuideAudio({durationSeconds, format = 'short', narrationDurations = [], callClipSeconds = 4} = {}) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Field-guide audio planning needs a positive duration.');
  const narrations = (Array.isArray(narrationDurations) ? narrationDurations : [])
    .map((value) => Number(value)).filter((value) => Number.isFinite(value) && value > 0).slice(0, 5);
  const requestedCall = Number.isFinite(Number(callClipSeconds)) && Number(callClipSeconds) > 0 ? Number(callClipSeconds) : 4;
  const isLong = format === 'long';
  const events = [];
  const push = (event) => { events.push(Object.freeze(event)); };

  if (!isLong) {
    let pause = 0.5;
    let callDuration = Math.min(requestedCall, 6);
    const build = () => {
      const list = [];
      let cursor = 0.3;
      const at = (item) => { list.push(item); cursor = item.startSeconds + item.durationSeconds; };
      const narration = (index, start) => ({type: 'narration', narrationIndex: index, startSeconds: round3(start), durationSeconds: round3(narrations[index])});
      const call = (start) => ({type: 'call', startSeconds: round3(start), durationSeconds: round3(callDuration)});
      if (narrations[0]) { at(narration(0, cursor)); cursor += pause; }
      at(call(cursor)); cursor += pause;
      if (narrations[1]) { at(narration(1, cursor)); cursor += pause; }
      at(call(cursor)); cursor += pause;
      if (narrations[2]) at(narration(2, cursor));
      return list;
    };
    let plan = build();
    const overflow = () => (plan.at(-1).startSeconds + plan.at(-1).durationSeconds) - (duration - 0.4);
    while (overflow() > 0 && callDuration > 1.4) { callDuration = Math.max(1.4, callDuration - 0.6); plan = build(); }
    while (overflow() > 0 && pause > 0.18) { pause = Math.max(0.18, pause - 0.12); plan = build(); }
    if (overflow() > 0) {
      const last = plan.at(-1);
      const fit = Math.max(0.4, duration - 0.4 - last.startSeconds);
      plan = [...plan.slice(0, -1), {...last, durationSeconds: round3(fit)}];
    }
    for (const event of plan) push(event);
  } else {
    const beats = Math.max(1, narrations.length);
    const slot = duration / beats;
    let callDuration = Math.min(requestedCall, 10);
    narrations.forEach((narrationDuration, index) => {
      let start = 0.8 + index * slot;
      if (start + narrationDuration > duration - 2) start = Math.max(0.8, duration - 2 - narrationDuration);
      push({type: 'narration', narrationIndex: index, startSeconds: round3(start), durationSeconds: round3(narrationDuration)});
      const callStart = start + narrationDuration + 0.6;
      const fit = Math.min(callDuration, (index + 1) * slot - narrationDuration - 1.2, duration - 0.6 - callStart);
      if (fit >= 1.1 && callStart < duration - 1.5) {
        push({type: 'call', startSeconds: round3(callStart), durationSeconds: round3(Math.max(1.1, fit))});
      }
    });
    // Call-only replays in the gaps between narration beats so long videos
    // keep returning to clean, isolated sound.
    for (let at = 95; at < duration - 12; at += 100) {
      const overlaps = events.some((event) => at < event.startSeconds + event.durationSeconds + 2.5 && at + callDuration + 2.5 > event.startSeconds);
      if (!overlaps) push({type: 'call', startSeconds: round3(at), durationSeconds: round3(Math.min(callDuration, 8))});
    }
    events.sort((a, b) => a.startSeconds - b.startSeconds);
    // Guarantee quiz beat fits: drop any event that would end past the program tail.
    for (let index = events.length - 1; index >= 0; index--) {
      if (events[index].startSeconds + events[index].durationSeconds > duration - 0.4) events.splice(index, 1);
    }
  }

  const calls = events.filter((event) => event.type === 'call');
  return Object.freeze({
    events: Object.freeze(events),
    callCount: calls.length,
    narrationCount: events.filter((event) => event.type === 'narration').length,
    firstCallSeconds: calls[0]?.startSeconds ?? null,
  });
}

function round3(value) { return Math.round(Number(value) * 1000) / 1000; }
