const authentic = /\b(?:authentic|actual|genuine|real|unedited)\b.{0,28}\b(?:sounds?|calls?|audio|recordings?|footage|photos?|photographs?)\b|\bfield recordings?\b|\bno (?:synthesi[sz]ed|synthetic|generated|ai[ -]generated)\b/i;
const excludedSource = /\b(?:claims?\s+(?:about|of)\s+|(?:no|without|avoid|never\s+use)\s+)(?:any\s+)?(?:authentic|actual|genuine|real|unedited)\s+(?:audio|footage|photos?|photographs?|sounds?|calls?|recordings?)\b/gi;
const creative = /\b(?:animat(?:e|ed|ion)|cartoon|motion graphics?|animated explainer|fiction(?:al)?|imagin(?:e|ary)|storybook|illustrat(?:e|ed|ions?)|fantasy|how to|tutorial|explainer|step[ -]by[ -]step)\b/i;
const scripted = /\b(?:stories|story|storyline|screenplays?|comedy|comedies|comedic|stand[ -]up|jokes?|skits?|parody|satire|funny|humorous|explain(?:s|ed|ing)?|why|how|what (?:is|are)|walkthrough|history of|lessons?|recipes?|product demos?|reviews?|interviews?|news reports?|football|basketball|baseball|hockey|fighter (?:jets?|planes?)|sports? teams?|business presentations?|compare|comparison|versus|vs\.?|analysis|case studies|case study|narrat(?:e|ed|ion)|voice[ -]?over|top[ -]?(?:\d+|three|five|ten|fifteen|twenty)|ranked|countdown|facts? (?:about|on)|(?:\d+|three|five|ten) facts|rock band|live concert|music video)\b/i;
const people = /\b(?:babies|infants?|newborns?|toddlers?|children|people|humans?|baby (?:laughing|giggling|cooing|clapping|crying))\b/i;
const animalNames = String.raw`(?:bald |golden )?eagles?|(?:red[- ]tailed )?hawks?|(?:great horned |barred |barn |long[- ]eared |short[- ]eared )?owls?|(?:common )?loons?|birds?|songbirds?|hummingbirds?|robins?|bluebirds?|cardinals?|sparrows?|finches?|wrens?|herons?|cranes?|crows?|ravens?|jays?|woodpeckers?|chickadees?|nuthatch(?:es)?|titmice|titmouse|gorillas?|coyotes?|(?:(?:gray|grey) )?(?:wolves|wolf)|(?:red )?fox(?:es)?|(?:grizzly |brown |black )?bears?|(?:mule |white[- ]tailed )?deer|deers?|bucks?|stags?|(?:American )?bison|buffalo(?:es)?|elk|wapiti|moose|pronghorns?|bighorn sheep|sheep|ewes?|lambs?|mountain lions?|cougars?|(?:peregrine )?falcons?|lions?|tigers?|otters?|beavers?|raccoons?|skunks?|squirrels?|chipmunks?|rabbits?|hares?|whales?|dolphins?|seals?|walruses?|butterfl(?:y|ies)|moths?|beetles?|bees?|wasps?|ants?|jellyfish|cows?|cattle|bulls?|steers?|oxen|horses?|ponies|pony|mares?|stallions?|foals?|roosters?|chickens?|hens?|chicks?|ducks?|ducklings?|geese|goslings?|turkeys?|goats?|kid goats?|pigs?|hogs?|sows?|boars?|frogs?|toads?|tadpoles?|salamanders?|snakes?|lizards?|turtles?|crickets?|grasshoppers?|cicadas?|katydids?|dogs?|pupp(?:y|ies)|cats?|kittens?|mice|rats?|bats?|bears?`;
const wildSubject = new RegExp(String.raw`\b(?:${animalNames}|wildlife|wild animals?|wilderness|dogs?|cats?|mice|animal (?:calls?|sounds?|vocali[sz]ations?)|marine (?:life|animals?)|deep[ -]sea creatures?)\b`, 'i');
const animalSubject = new RegExp(String.raw`^(?:wild )?(?:${animalNames})$`, 'i');
const naturalSetting = /\b(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|prairies?|pastures?|canyons?|rivers?|creeks?|streams?|ponds?|marsh(?:es)?|wetlands?|waterfalls?|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|lightning|wind|snow(?:fall)?|blizzard|tundra|savanna|nature|backyard|garden)\b/i;
const natureSubject = /^(?:(?:open|quiet|misty|summer|winter|snowy|tropical|gentle|heavy|light|soft) )*(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|prairies?|pastures?|canyons?|rivers?|creeks?|streams?|ponds?|marsh(?:es)?|wetlands?|waterfalls?|ocean waves|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|lightning|wind|snow(?:fall)?|blizzard|nature)(?:\s+(?:sound|sounds|scenery|recordings?|soundscape|ambience))?$/i;
const scenicTime = /\s+(?:at|during)\s+(?:the\s+)?(?:dusk|dawn|sunrise|sunset|night|twilight|golden hour|blue hour)$/i;
const ambientIntent = /\b(?:ambien(?:t|ce)|asmr|soundscapes?|field recordings?|sounds?|calls?|chirps?|scenery|sights|quiet nature|livestreams?|live stream|sleep|relax(?:ing|ation)?)\b/i;
const natureLive = /\b(?:livestreams?|live stream|streaming|broadcasts?)\b/i;
const chooseWildlifeSubject = /\b(?:(?:choose|pick|select)\s+(?:any\s+)?(?:bird|animal)|(?:any|random|the)?\s*(?:bird|animal)s?\s+(?:of\s+)?(?:your|our|my)\s+choice)\b/i;
const humanScene = /\b(?:caf[eé]s?|coffee shops?|cities|city|streets?|offices?|rooms?|shops?|restaurants?|indoor|jazz|music|record collections?)\b/i;
const documentary = /\b(?:documentary|documentaries|document[ -]style)\b/i;
const rawDocumentary = /\b(?:ambien(?:t|ce)|asmr|soundscapes?|field recordings?|real calls?|(?:no|without) narration)\b/i;
const noNarration = /\b(?:no|without(?: a)?)\s+(?:narration|voice[ -]?over|speech|talking)\b/gi;
const maleDeer = /\b(?:male\s+(?:(?:white[- ]tailed|mule|red)\s+)?deer|stags?\s+deer|(?:deer|white[- ]tailed|mule deer)\s+bucks?|bucks?\s+deer)\b/i;
const vocalizations = String.raw`calls?|calling|vocali[sz]ations?|howl(?:s|ed|ing)?|yip(?:s|ped|ping)?|yelp(?:s|ed|ing)?|chirp(?:s|ed|ing)?|hoot(?:s|ed|ing)?|grunt(?:s|ed|ing)?|growl(?:s|ed|ing)?|roar(?:s|ed|ing)?|bark(?:s|ed|ing)?|singing|sings?|song|crowing|crows?|crowed|bugl(?:e|es|ed|ing)|bellows?|bellowing|squeaks?|squeaking|moo(?:s|ed|ing)?|moos|neigh(?:s|ed|ing)?|neighing|whinn(?:y|ies|ied|ying|hing)|bleat(?:s|ed|ing)?|baa(?:s|ed|ing)?|cluck(?:s|ed|ing)?|quack(?:s|ed|ing)?|honk(?:s|ed|ing)?|oink(?:s|ed|ing)?|croak(?:s|ed|ing)?|ribbit(?:s|ed|ing)?|snort(?:s|ed|ing)?|chorus(?:es)?|chattering|chitter(?:s|ed|ing)?|trilling|warbling|buzzing|humming`;
const animalSound = new RegExp(String.raw`\b(?:${vocalizations})\b`, 'i');
const unqualifiedSound = /\b(?:sounds?|field recordings?|recorded audio|synchroni[sz]ed audio)\b/i;

const sameTake = /\b(?:synchroni[sz](?:e|ed|ing|ation)|sync(?:ed|ing)|in[ -]sync|same[ -](?:take|capture|recording|clip)|match(?:ing|es)? (?:the )?(?:(?:actual|real|authentic|original|animal|wildlife) )*(?:calls?|sounds?|audio)|(?:original|native) (?:camera |video |clip )?audio|(?:captured|recorded) (?:with|in) (?:the )?(?:footage|video|clip))\b/i;
const captureClause = /\s+(?:with\s+)?(?:the\s+)?(?:animal\s+)?(?:audio|soundtrack|sounds?|calls?)\s+(?:that (?:was|were)\s+)?(?:captured|recorded)\s+(?:with|in)\s+(?:the\s+)?(?:footage|video|clip)\s*$/i;
const explicitRecording = /\b(?:authentic|actual|genuine|real|field|on-location|recorded)\b/i;
const noAnimalSound = new RegExp(String.raw`\b(?:no|without)\s+(?:(?:any|the|animal)\s+)*(?:${vocalizations}|sounds?|audio|recordings?)\b`, 'i');
const instrumentalOnly = /\b(?:ambient sound|ambience|music|instrumental) only\b/i;
const fieldAudioSuffix = new RegExp(String.raw`(?:\s+(?:with\s+)?(?:the\s+)?(?:(?:authentic|actual|genuine|real|recorded|synchroni[sz]ed|synced|matching|original|native|same[ -]take|animal|wildlife)\s+)*(?:${vocalizations}|sounds?|(?:field )?recordings?|audio))+\s*$`, 'i');

export const WILDLIFE_YOUTUBE = 'wildlife_youtube';
export const UNIVERSAL_STUDIO = 'universal_studio';

export function maleDeerSubjectName(value) {
  return typeof value==='string' ? value.match(maleDeer)?.[0] : undefined;
}

export function isMaleDeerSubject(value) {
  return Boolean(maleDeerSubjectName(value));
}

export function withoutFieldAudioSuffix(value) {
  return value.replace(captureClause, '').replace(fieldAudioSuffix, '').trim();
}

export function isAnimalSubject(subject) {
  return animalSubject.test(subject);
}

export function requiresSynchronizedWildlife(prompt, subject = prompt) {
  if(creative.test(prompt)&&!explicitRecording.test(prompt)) return false;
  return sameTake.test(prompt) && !noAnimalSound.test(prompt) && !instrumentalOnly.test(prompt) &&
    (wildSubject.test(subject) || wildSubject.test(prompt)) && (animalSound.test(prompt) ||
      unqualifiedSound.test(prompt) || /\b(?:audio|soundtrack)\b/i.test(prompt));
}

export function wantsAnimalRecording(prompt, subject = prompt) {
  return !noAnimalSound.test(prompt) && !instrumentalOnly.test(prompt) && (wildSubject.test(subject)||wildSubject.test(prompt)) &&
    (animalSound.test(prompt) || unqualifiedSound.test(prompt));
}

// Scripted/explainer language keeps a brief in Universal Studio (narration
// about animals), but an explicit animal/nature *sound* brief — mooing cows,
// neighing horses, crowing roosters, frog chorus, cricket chirps, rain and
// thunder, a forest waterfall — is a field-recording request and routes to
// wildlife_youtube even when a scripted-sounding word is present.
const explainerIntent = /\b(?:explain\w*|why|what (?:is|are)|how (?:do|does|did|can|are|is)|facts?\b|top\s+(?:\d+|ten|five|three|twenty)|versus|vs\.?|stor(?:y|ies)|tale|narrat\w+|voice[ -]?over|comedy|jokes?|tutorial|how to|lesson|documentary|documentaries)\b/i;
const strongFieldWording = /\b(?:field recordings?|real (?:animal |nature )?(?:sounds?|calls?)|authentic (?:animal |nature )?(?:calls?|sounds?)|recorded (?:animal )?(?:sounds?|calls?))\b/i;

export function isAnimalOrNatureSoundPrompt(prompt = '', subject = '') {
  const source = String(prompt ?? '');
  const sceneText = [subject, source].filter(Boolean).join(' ');
  if (!source || noAnimalSound.test(source) || people.test(sceneText)) return false;
  if (creative.test(source) && !rawDocumentary.test(source)) return false;
  if (explainerIntent.test(source) && !(rawDocumentary.test(source) && strongFieldWording.test(source))) return false;
  const animalOrNature = wildSubject.test(sceneText) || naturalSetting.test(sceneText);
  const soundIntent = animalSound.test(source) || unqualifiedSound.test(source) ||
    /\b(?:sounds?|calls?|field recordings?|soundscapes?|ambience|ambient|asmr|chorus|recorded audio|sleep|relax\w*|quiet nature)\b/i.test(source);
  return animalOrNature && soundIntent;
}

export function requiresWildlifeSubjectAudio({prompt,primarySubject,species,format}, modeChoice) {
  if(noAnimalSound.test(prompt) || instrumentalOnly.test(prompt)) return false;
  return wantsAnimalRecording(prompt,primarySubject) ||
    Boolean(species && (wantsRecordedSound(prompt) || (modeChoice==='auto' && format==='short')));
}

export function hasRecordedWildlifeIntent(prompt) {
  return rawDocumentary.test(prompt) || wantsRecordedSound(prompt) || requiresSynchronizedWildlife(prompt) || instrumentalOnly.test(prompt) || Boolean(prompt.match(noNarration));
}

export function isScriptedPrompt(prompt, subject = prompt) {
  const natureBrief = wildSubject.test(prompt) || naturalSetting.test(subject);
  return creative.test(prompt) || scripted.test(prompt.replace(noNarration,'')) || people.test(subject) ||
    (isMaleDeerSubject(prompt) && !hasRecordedWildlifeIntent(prompt)) ||
    (documentary.test(prompt) && !(natureBrief && (rawDocumentary.test(prompt) || explicitlyRequestsAnimalRecording(prompt,subject)||requiresSynchronizedWildlife(prompt,subject))));
}

export function explicitlyRequestsAnimalRecording(prompt, subject) {
  return explicitRecording.test(prompt) && wantsAnimalRecording(prompt,subject);
}

export function inferProductionMode({prompt,primarySubject,subject,setting,species}) {
  const focus=primarySubject || subject || prompt;
  // Any clear animal or nature sound brief routes to wildlife_youtube first;
  // explainers, cartoons, stories and narration stay Universal (see helper).
  if (isAnimalOrNatureSoundPrompt(prompt,[focus,setting].filter(Boolean).join(' '))) return WILDLIFE_YOUTUBE;
  if (isScriptedPrompt(prompt,focus)) return UNIVERSAL_STUDIO;
  if (species) return WILDLIFE_YOUTUBE;
  const scene=[focus,setting,prompt].filter(Boolean).join(' ');
  // Open-ended wildlife requests still need a concrete animal. Let the wildlife
  // planner select from its curated roster instead of treating the phrase as a
  // generic narrated topic with an unrelated room-tone requirement.
  if (chooseWildlifeSubject.test(scene)) return WILDLIFE_YOUTUBE;
  const fieldSubject=wildSubject.test(scene)||naturalSetting.test(scene);
  const requestedSound=prompt.replace(noAnimalSound,' ');
  return !humanScene.test(scene) && (animalSubject.test(focus.replace(scenicTime,'')) || natureSubject.test(focus.replace(scenicTime,'')) ||
    (fieldSubject&&(hasRecordedWildlifeIntent(prompt)||ambientIntent.test(requestedSound)||natureLive.test(prompt))) ||
    (/\b(?:sounds|calls|field recording)\b/i.test(requestedSound)&&!people.test(scene)))
    ? WILDLIFE_YOUTUBE : UNIVERSAL_STUDIO;
}

export function requestedProductionMode(value='auto') {
  if (value==='auto' || value===WILDLIFE_YOUTUBE || value===UNIVERSAL_STUDIO) return value;
  throw new Error('Choose Auto, Wildlife YouTube, or Universal Studio.');
}

export function productionChoice(prompt, choice = 'auto') {
  if (!['auto', 'recorded', 'illustrated'].includes(choice)) {
    throw new Error('Choose Auto, Real sources only, or Illustrated.');
  }
  const sourceBrief=prompt.replace(excludedSource,' ');
  if (authentic.test(sourceBrief) || explicitlyRequestsAnimalRecording(sourceBrief,sourceBrief) || requiresSynchronizedWildlife(sourceBrief)) return 'recorded';
  if (choice !== 'auto') return choice;
  return creative.test(prompt) ? 'illustrated' : 'auto';
}

export function sourceMatchError(message) {
  return Object.assign(new Error(message), {code: 'SOURCE_MATCH_UNAVAILABLE'});
}

export function isMissingSource(error) {
  return error?.code === 'SOURCE_MATCH_UNAVAILABLE';
}

export function wantsRecordedSound(prompt) {
  return !noAnimalSound.test(prompt) && (animalSound.test(prompt) || /\b(?:sounds?|audio|recordings?|cooing|crying)\b/i.test(prompt));
}
