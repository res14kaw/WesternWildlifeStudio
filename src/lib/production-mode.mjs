const authentic = /\b(?:authentic|actual|genuine|real|unedited)\b.{0,28}\b(?:sounds?|calls?|audio|recordings?|footage|photos?|photographs?)\b|\bfield recordings?\b|\bno (?:synthesi[sz]ed|synthetic|generated|ai[ -]generated)\b/i;
const creative = /\b(?:animat(?:e|ed|ion)|cartoon|motion graphics?|animated explainer|fiction(?:al)?|imagin(?:e|ary)|storybook|illustrat(?:e|ed|ion)|fantasy|how to|tutorial|explainer|step[ -]by[ -]step)\b/i;
const scripted = /\b(?:stories|story|storyline|comedy|comedies|comedic|stand[ -]up|jokes?|skits?|parody|satire|funny|humorous|explain(?:s|ed|ing)?|why|how (?:does|did|do)|what (?:is|are)|walkthrough|documentary about|history of|lessons?|recipes?|product demos?|reviews?|interviews?|news reports?|football|basketball|baseball|hockey|fighter (?:jets?|planes?)|sports? teams?|business presentations?)\b/i;
const people = /\b(?:babies|infants?|newborns?|toddlers?|children|people|humans?|baby (?:laughing|giggling|cooing|clapping|crying))\b/i;
const wildSubject = /\b(?:wildlife|wild animals?|wilderness|birds?|eagles?|hawks?|owls?|loons?|songbirds?|hummingbirds?|gorillas?|coyotes?|wolves?|fox(?:es)?|bears?|deer|bison|wild cats?|lions?|otters?|whales?|dolphins?|butterfl(?:y|ies)|beetles?|animal calls?|marine (?:life|animals?)|deep[ -]sea creatures?|jellyfish)\b/i;
const naturalSetting = /\b(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|canyons?|rivers?|creeks?|waterfalls?|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|wind|snow(?:fall)?|blizzard|nature)\b/i;
const natureSubject = /^(?:(?:open|quiet|misty|summer|winter|snowy|tropical|gentle|heavy|light|soft) )*(?:forests?|rainforests?|woods|woodlands?|jungles?|mountains?|meadows?|canyons?|rivers?|creeks?|waterfalls?|ocean waves|oceans?|lakes?|seas?|beaches?|coastlines?|shoreline|surf|waves|rain(?:fall|storm)?|storms?|thunder(?:storms?)?|wind|snow(?:fall)?|blizzard|nature)(?:\s+(?:sound|sounds|scenery|recordings?|soundscape|ambience))?$/i;
const scenicTime = /\s+(?:at|during)\s+(?:the\s+)?(?:dusk|dawn|sunrise|sunset|night|twilight|golden hour|blue hour)$/i;
const ambientIntent = /\b(?:ambien(?:t|ce)|asmr|soundscapes?|field recordings?|sounds?|scenery|sights|quiet nature|sleep|relax(?:ing|ation)?)\b/i;
const humanScene = /\b(?:caf[eé]s?|coffee shops?|cities|city|streets?|offices?|rooms?|shops?|restaurants?|indoor|jazz|music|record collections?)\b/i;

export const WILDLIFE_YOUTUBE = 'wildlife_youtube';
export const UNIVERSAL_STUDIO = 'universal_studio';

export function isScriptedPrompt(prompt, subject = prompt) {
  return creative.test(prompt) || scripted.test(prompt) || (people.test(subject) && !wildSubject.test(subject));
}

export function inferProductionMode({prompt,primarySubject,subject,setting,species}) {
  const focus=primarySubject || subject || prompt;
  if (isScriptedPrompt(prompt,focus)) return UNIVERSAL_STUDIO;
  if (species || wildSubject.test(focus)) return WILDLIFE_YOUTUBE;
  const scene=[focus,setting,prompt].filter(Boolean).join(' ');
  return !humanScene.test(scene) &&
    (natureSubject.test(focus.replace(scenicTime,'')) || (naturalSetting.test(scene) && ambientIntent.test(prompt)))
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
