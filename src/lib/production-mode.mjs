const authentic = /\b(?:authentic|actual|genuine|real|unedited)\b.{0,28}\b(?:sounds?|calls?|audio|recordings?|footage|photos?|photographs?)\b|\bfield recordings?\b|\bno (?:synthesi[sz]ed|synthetic|generated|ai[ -]generated)\b/i;
const creative = /\b(?:animat(?:e|ed|ion)|cartoon|motion graphics?|animated explainer|fiction(?:al)?|imagin(?:e|ary)|storybook|illustrat(?:e|ed|ion)|fantasy|how to|tutorial|explainer|step[ -]by[ -]step)\b/i;
const scripted = /\b(?:stories|story|storyline|screenplays?|comedy|comedies|comedic|stand[ -]up|jokes?|skits?|parody|satire|funny|humorous|explain(?:s|ed|ing)?|why|how|what (?:is|are)|walkthrough|history of|lessons?|recipes?|product demos?|reviews?|interviews?|news reports?|football|basketball|baseball|hockey|fighter (?:jets?|planes?)|sports? teams?|business presentations?|compare|comparison|versus|vs\.?|analysis|case studies|case study|narrat(?:e|ed|ion)|voice[ -]?over|top[ -]?(?:\d+|three|five|ten|fifteen|twenty)|ranked|countdown|facts? (?:about|on)|(?:\d+|three|five|ten) facts|rock band|live concert|music video)\b/i;
const people = /\b(?:babies|infants?|newborns?|toddlers?|children|people|humans?|baby (?:laughing|giggling|cooing|clapping|crying))\b/i;
const wildSubject = /\b(?:wildlife|wild animals?|wilderness|birds?|eagles?|hawks?|owls?|loons?|songbirds?|hummingbirds?|gorillas?|coyotes?|wolves?|fox(?:es)?|bears?|deer|bison|dogs?|cats?|mice|wild cats?|lions?|otters?|whales?|dolphins?|butterfl(?:y|ies)|beetles?|animal calls?|marine (?:life|animals?)|deep[ -]sea creatures?|jellyfish)\b/i;
const naturalSetting = /\b(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|canyons?|rivers?|creeks?|waterfalls?|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|wind|snow(?:fall)?|blizzard|nature)\b/i;
const natureSubject = /^(?:(?:open|quiet|misty|summer|winter|snowy|tropical|gentle|heavy|light|soft) )*(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|canyons?|rivers?|creeks?|waterfalls?|ocean waves|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|wind|snow(?:fall)?|blizzard|nature)(?:\s+(?:sound|sounds|scenery|recordings?|soundscape|ambience))?$/i;
const scenicTime = /\s+(?:at|during)\s+(?:the\s+)?(?:dusk|dawn|sunrise|sunset|night|twilight|golden hour|blue hour)$/i;
const ambientIntent = /\b(?:ambien(?:t|ce)|asmr|soundscapes?|field recordings?|sounds?|calls?|chirps?|scenery|sights|quiet nature|livestreams?|live stream|sleep|relax(?:ing|ation)?)\b/i;
const natureLive = /\b(?:livestreams?|live stream|streaming|broadcasts?)\b/i;
const humanScene = /\b(?:caf[eé]s?|coffee shops?|cities|city|streets?|offices?|rooms?|shops?|restaurants?|indoor|jazz|music|record collections?)\b/i;
const documentary = /\b(?:documentary|documentaries|document[ -]style)\b/i;
const rawDocumentary = /\b(?:ambien(?:t|ce)|asmr|soundscapes?|field recordings?|real calls?|(?:no|without) narration)\b/i;
const noNarration = /\b(?:no|without(?: a)?)\s+(?:narration|voice[ -]?over|speech|talking)\b/gi;
const maleDeer = /\b(?:male\s+(?:(?:white[- ]tailed|mule|red)\s+)?deer|stags?\s+deer|(?:deer|white[- ]tailed|mule deer)\s+bucks?|bucks?\s+deer)\b/i;
const fieldDeer = /\b(?:calls|grunts?|vocalizations?|sounds?|recorded audio|instrumental only|ambience only)\b/i;

export const WILDLIFE_YOUTUBE = 'wildlife_youtube';
export const UNIVERSAL_STUDIO = 'universal_studio';

export function maleDeerSubjectName(value) {
  return typeof value==='string' ? value.match(maleDeer)?.[0] : undefined;
}

export function isMaleDeerSubject(value) {
  return Boolean(maleDeerSubjectName(value));
}

export function hasRecordedWildlifeIntent(prompt) {
  return rawDocumentary.test(prompt) || fieldDeer.test(prompt) || Boolean(prompt.match(noNarration));
}

export function isScriptedPrompt(prompt, subject = prompt) {
  const natureBrief = wildSubject.test(subject) || naturalSetting.test(subject);
  return creative.test(prompt) || scripted.test(prompt.replace(noNarration,'')) || people.test(subject) ||
    (isMaleDeerSubject(prompt) && !hasRecordedWildlifeIntent(prompt)) ||
    (documentary.test(prompt) && !(natureBrief && rawDocumentary.test(prompt)));
}

export function inferProductionMode({prompt,primarySubject,subject,setting,species}) {
  const focus=primarySubject || subject || prompt;
  if (isScriptedPrompt(prompt,focus)) return UNIVERSAL_STUDIO;
  if (species) return WILDLIFE_YOUTUBE;
  const scene=[focus,setting,prompt].filter(Boolean).join(' ');
  const fieldSubject=wildSubject.test(scene)||naturalSetting.test(scene);
  return !humanScene.test(scene) && (natureSubject.test(focus.replace(scenicTime,'')) ||
    (fieldSubject&&(hasRecordedWildlifeIntent(prompt)||ambientIntent.test(prompt)||natureLive.test(prompt))) ||
    (/\b(?:sounds|calls|field recording)\b/i.test(prompt)&&!people.test(scene)))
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
  if (authentic.test(prompt)) return 'recorded';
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
  return /\b(?:sounds?|calls?|chirps?|singing|audio|recordings?|cooing|crying|roaring|howling|barking)\b/i.test(prompt);
}
