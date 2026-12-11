import {isMaleDeerSubject,UNIVERSAL_STUDIO} from './production-mode.mjs';
import {apolloMissionConflict,apolloMissionIds,normalizeApolloMissionLabels} from './visual-identity.mjs';
import {broadcastVisualRejection} from './visual-quality.mjs';

export {broadcastVisualRejection} from './visual-quality.mjs';

const maxBytes = 24 * 1024 * 1024;
const maxArchiveBytes = 64 * 1024 * 1024;
const stockWatermark = /\b(?:watermark(?:ed|s)?|preview only|stock footage preview|comp image)\b/i;
// Keep in sync with WIKIMEDIA_USER_AGENT in asset-engine.mjs: every
// wikimedia.org request identifies the desktop wildlife pipeline.
const wikimediaHeaders = {'user-agent':'WildCallsOfNorthAmericaStudio/1.5.22 (Desktop Wildlife Pipeline; contact@wildcalls.local)'};
const commonsApi = 'https://commons.wikimedia.org/w/api.php';
const wikipediaApi = 'https://en.wikipedia.org/w/api.php';
const archiveApi = 'https://archive.org/advancedsearch.php';
const openverseApi = 'https://api.openverse.org/v1/images/';
const nasaApi = 'https://images-api.nasa.gov/search';
const inatApi = 'https://api.inaturalist.org/v1/observations';
const infantPhotoReferences = ['File:Sleeping newborn infant.jpg','File:Mother and newborn baby, Moscow, Russia.jpg'];
const cloudPhotoReferences = [
  'File:Wea03310 - Flickr - NOAA Photo Library.jpg',
  'File:Cumulonimbus Cloud over Africa (color).jpg',
  'File:LeftoverThunderstormCondensationBits.jpg',
];
const noaaRights='https://oceanexplorer.noaa.gov/about/media-kit/';
const enigmaPage='https://oceanexplorer.noaa.gov/multimedia/video-playlist-best-jellyfish/';
const enigmaJelly={
  source:'https://commons.wikimedia.org/wiki/File:Jellyfish_-_Deepwater_Exploration_of_the_Marianas_expedition_-_April_24,_2016.webm',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/c/c0/Jellyfish_-_Deepwater_Exploration_of_the_Marianas_expedition_-_April_24%2C_2016.webm',
  label:'Crossota at 3,700 m, Enigma Seamount, Marianas (April 24, 2016)',
  credit:'NOAA Ocean Exploration, 2016 Deepwater Exploration of the Marianas',
  license:'Public domain',licenseUrl:noaaRights,provider:'Wikimedia Commons',
  width:1920,height:1080,duration:42.961,archival:true,depthMeters:3700,location:'Enigma Seamount, Marianas',
  expectedHash:'27cee768935d3290713560278b1a05e2bfc05896c556e218aac154b4824135ee',
  observationSource:enigmaPage,
};
const enigmaStill={...enigmaJelly,
  source:'https://commons.wikimedia.org/wiki/File:Jellyfish_-_Flickr_-_NOAA_Ocean_Exploration_%5E_Research.jpg',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/1/15/Jellyfish_-_Flickr_-_NOAA_Ocean_Exploration_%5E_Research.jpg',
  label:'Crossota still from the Enigma Seamount observation at 3,700 m',
  license:'CC BY-SA 2.0',licenseUrl:'https://creativecommons.org/licenses/by-sa/2.0/',shareAlike:true,
  expectedHash:'c5e7a980a62ce99dff9f0fa74d484068746f18574f0e023d56e8468fc09ca635',
};
const ridgeJelly={
  source:'https://oceanexplorer.noaa.gov/multimedia/okeanos-explorations-22voyage-to-the-ridge-gallery-media-ex2205-dive02-jelly/',
  mediaUrl:'https://oceanexplorer.noaa.gov/wp-content/uploads/2022/07/ex2205-dive02-jelly-1280x720-1.mp4',
  label:'Crossota moving above the seafloor, Voyage to the Ridge 2022',
  credit:'NOAA Ocean Exploration, Voyage to the Ridge 2022',license:'Public domain',licenseUrl:noaaRights,
  provider:'NOAA Ocean Exploration',width:1280,height:720,duration:42.142,archival:true,
  expectedHash:'5698ce562f8bccd36d0b78d40901b013c5e5f96040191bac53d8bfc1d64a632f',
};
const puertoRicoJelly={
  source:'https://commons.wikimedia.org/wiki/File:Hydromedusa_genus_Crossota_Puerto_Rico_13_April_2025.png',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/d/d1/Hydromedusa_genus_Crossota_Puerto_Rico_13_April_2025.png',
  label:'Crossota tentacle rings, Puerto Rico NOAA observation (2015)',
  credit:'NOAA Ocean Exploration, Exploring Puerto Rico’s Seamounts, Trenches, and Troughs',
  license:'Public domain',licenseUrl:noaaRights,provider:'Wikimedia Commons',width:1719,height:966,archival:true,
  expectedHash:'619ce0f139c1c79660b97df43d3b4b5d16382219addd253a36a64a9f268e2ace',
};
// This image shows a bare torso; the file's generic sleeping-baby caption does not describe that crop.
const unsuitableInfantPhotos = new Set(["File:Sleeping baby, Baby's dreams, Moscow, Russia.jpg"]);
const excluded = /\b(?:ai[- ]generated|created with ai|generative ai|artificial intelligence|midjourney|dall[. -]?e|stable diffusion|clipart|rendering|animation|reconstruction|collage|wallpaper|mockup|tshirt|logo|specimen|taxidermy|artist.s impression)\b/i;
// Strict real-animal photo gate for wildlife subjects: reject any image
// whose title, description or categories match these pet/human/fake terms.
// Keep in sync with PET_OR_FAKE_PHOTO_TERMS in wildlife.mjs and
// asset-engine.mjs.
export const PET_OR_FAKE_PHOTO_TERMS = Object.freeze([
  'dog','puppy','canis lupus familiaris','pet','life jacket','lifejacket','vest',
  'collar','leash','costume','plush','toy','statue','sculpture','drawing',
  'illustration','logo','indoor',
]);
export const petOrFakePhotoPattern = /\b(?:dogs?|pupp(?:y|ies)|canis lupus familiaris|pets?|life jackets?|lifejackets?|vests?|collars?|leash(?:es)?|costumes?|plush|toys?|statues?|sculptures?|drawings?|illustrations?|logos?|indoors?)\b/i;
export function hasPetOrFakePhotoTerms(value) {
  return petOrFakePhotoPattern.test(norm(value));
}
// Exact common/wild names for wildlife photo searches (e.g. 'gray wolf',
// 'timber wolf') — never a bare genus word such as 'lupus' on its own.
export const WILD_PHOTO_NAME_ALIASES = Object.freeze({
  'canis lupus': Object.freeze(['gray wolf','timber wolf','grey wolf','gray wolves','timber wolves','grey wolves']),
  'canis latrans': Object.freeze(['coyote']),
});
const isExactWildWolfNameUniversal = (name) => /^(?:gray|grey|timber) wolves?$/.test(norm(name));
export function wildPhotoSearchNames(value) {
  const common = typeof value === 'string' ? value :
    String(value?.common ?? value?.subject ?? value?.primarySubject ?? value?.primary_subject ?? '');
  const scientific = typeof value === 'string'
    ? (norm(value) === 'canis lupus' ? 'Canis lupus' : '') : String(value?.scientific ?? '');
  const subjectKey = norm(common);
  const isWolfSubject = subjectKey !== 'canis lupus familiaris' && norm(scientific) !== 'canis lupus familiaris' &&
    (norm(scientific) === 'canis lupus' || subjectKey === 'lupus' || subjectKey === 'canis lupus' ||
      subjectKey === 'wolf' || subjectKey === 'wolves' || isExactWildWolfNameUniversal(common));
  const aliases = isWolfSubject ? WILD_PHOTO_NAME_ALIASES['canis lupus'] :
    (WILD_PHOTO_NAME_ALIASES[norm(scientific)] ?? []);
  const seen = new Map();
  // Wolf subjects search by their exact wild names only ('gray wolf',
  // 'timber wolf', ...): a bare common name such as 'Lupus'/'Wolf' (in any
  // case) is never emitted as a query term. The binomial stays last.
  const ordered = isWolfSubject
    ? [isExactWildWolfNameUniversal(common) ? common : '', ...aliases, scientific]
    : [common, ...aliases, scientific];
  for (const name of ordered) {
    const trimmed = String(name ?? '').trim();
    if (trimmed && norm(trimmed) !== 'lupus') seen.set(norm(trimmed), trimmed);
  }
  return [...seen.values()];
}
const documentaryDiagram=/\b(?:illustration|diagram|map showing)\b/i;
const unsuitable = /\b(?:screenshot|nsfw|gore|injured animal|held in hand|mist.netting|banding demonstration)\b/i;
const soundActions = /\b(?:babbling|cooing|chirping|hooting|howling|roaring|snoring)\b/gi;
const babyTerms = /\b(?:bab(?:y|ies)|infants?|newborns?)\b/i;
const smilingInfant = /\b(?:laugh\w*|giggl\w*|smil\w*|grinn\w*|joyful|cheerful)\b/i;
const nonBirdEagle = /\b(?:philadelphia eagles?|football|nfl|cheerleaders?|strike eagles?|f[ -]?15(?:e|ex)?|fighter (?:jet|aircraft)|squadrons?)\b/i;
const birdEagle = /\b(?:birds?|raptors?|bird of prey|aquila|haliaeetus|accipitridae|(?:bald|golden|harpy|martial|wedge.tail(?:ed)?|sea) eagles?|eagle species)\b/i;
const humanInfant = /\b(?:human|infants?|newborns?|baby (?:boy|girl|faces?)|family|mothers?|fathers?|parents?|caregivers?|toddler(?:s)?|cribs?|cradles?|bassinet(?:s)?|swaddl\w*|pacifiers?)\b/i;
const westernLowlandGorilla = /\b(?:western lowland gorillas?|gorilla g(?:orilla)?[. ]+gorilla)\b/i;
const unsuitableInfantScene = /\b(?:baby showers?|dolls?|toys?|baby (?:powder|shampoo|product)|nude|naked|nudity|medical procedure|hearing test|auditory technician|infant scales?|babies being weighed|size comparison|autopsy|dragged|abuse|abused|crying|injured|sick|terracotta|votive|statues?|statuettes?|engravings?|etchings?|paintings?|plaquettes?|nativity|advertisements?|out of focus|blur in photography)\b/i;
const infantClothing = /\b(?:clothed|fully dressed|baby clothing|dress|outfit|onesies?|swaddl\w*|wrapped in (?:a |the )?blanket)\b/i;
const animalInfant = /\b(?:animals?|gorillas?|monkeys?|apes?|dogs?|cats?|bears?|hippos?|elephants?|lions?|otters?|squirrels?|rabbits?|pupp(?:y|ies)|kittens?|cubs?|chicks?|hatchlings?|birds?)\b/i;
const deerSubject = /\b(?:deer|cervids?|cervus|odocoileus|dama dama|whitetails?)\b/i;
const maleDeerEvidence = /\b(?:male|males|bucks?|stags?|harts?)\b/i;
const nonDeerPhoto = /\b(?:etchings?|engravings?|paintings?|drawings?|illustrations?|line art|woodcuts?|prints?|statues?|sculptures?|skulls?|antler sheds?|stag beetles?|car emblems?|Pearson Scott Foresman)\b/i;
const deerTaxa = [
  {label:'White-tailed deer',match:/\b(?:white[ -]?tailed|white[ -]?tail|odocoileus virginianus)\b/i},
  {label:'Mule deer',match:/\b(?:mule deer|mule buck|odocoileus hemionus)\b/i},
  {label:'Red deer',match:/\b(?:red deer|red stag|cervus elaphus)\b/i},
  {label:'Fallow deer',match:/\b(?:fallow deer|fallow buck|dama dama)\b/i},
  {label:'Sika deer',match:/\b(?:sika deer|cervus nippon)\b/i},
];
const ignoredWords = new Set(['about','ambient','ambience','and','at','based','calming','cinematic','creature','footage',
  'for','from','in','make','nasa','nature','noaa','of','on','over','photo','photograph','relaxing','short','the','under','video','with','wildlife']);

function norm(value) {
  return String(value ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[_/-]/g, ' ').replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\bdeepwater\b/g, 'deep sea').replace(/\bdeep (?:water|ocean)\b/g, 'deep sea')
    .replace(/\bbioluminescen(?:ce|t)\b/g, 'bioluminescent').replace(/\bthunderstorms?\b/g, 'thunder storm')
    .replace(/\s+/g, ' ').trim();
}

function words(value) {
  return [...new Set(norm(value).split(' ').map(word => word.replace(/ies$/, 'y').replace(/(?<!s)s$/, ''))
    .filter(word => word.length > 2 && !ignoredWords.has(word)))];
}

function safeUrl(value, host) {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' && !url.port && !url.username && !url.password && (!host || url.hostname === host)) ? url : null;
  } catch {
    return null;
  }
}

function cleanCommonsMedia(value) {
  const url=safeUrl(value);
  if(!url || !['upload.wikimedia.org','thumb.wikimedia.org'].includes(url.hostname)) return null;
  for(const key of [...url.searchParams.keys()]){
    if(key.startsWith('utm_'))url.searchParams.delete(key);
  }
  return url.href;
}

function matchesAll(tokenSet, sample) {
  return tokenSet.length > 0 && tokenSet.every(token => sample.has(token));
}

export function requiresMaleDeerMedia(intent) {
  return [intent.primarySubject,intent.primary_subject,intent.subject,intent.prompt].some(isMaleDeerSubject);
}

function providerFailure(error) {
  const status=error?.providerStatus;
  if(Number.isInteger(status)&&status>=400&&status<=599) return 'HTTP '+status;
  if(['timed out','network error','redirect rejected','invalid API response'].includes(error?.providerReason)) {
    return error.providerReason;
  }
  return error?.name==='TimeoutError'||error?.name==='AbortError'?'timed out':'request failed';
}

export function describeVisualSearchFailure(discovery=[]) {
  const failures=[...new Set(discovery.flatMap(row=>[
    ...(row.failure?[row.provider+' '+row.failure]:[]),...(row.downloadFailures??[]),
  ]))];
  const sources=[...new Set(discovery.map(row=>row.provider))];
  return failures.length?'Provider errors: '+failures.join(', ')+'.'
    :sources.length?'Searched '+sources.join(', ')+' without enough verified subject media.':'No source results were returned.';
}

function queryProfile(intent, plain) {
  const rawSubject = plain(intent.primarySubject ?? intent.primary_subject ?? intent.subject ?? '');
  const setting = plain(intent.setting ?? intent.settingContext ?? intent.setting_context ?? '');
  const sourceQueries = intent.visualQueries?.length ? intent.visualQueries : (intent.searchQueries ?? intent.queries ?? []);
  const isBaby = babyTerms.test(rawSubject) && !animalInfant.test(rawSubject);
  const livelyInfant = isBaby && /\b(?:funny|laugh\w*|giggl\w*|smil\w*|grinn\w*)\b/i.test(rawSubject);
  const asVisual = value => {
    if (intent.species) return value;
    const withoutSound = value.replace(soundActions,' ').replace(/\s+/g,' ').trim();
    if (!isBaby) return withoutSound || value;
    return withoutSound.replace(livelyInfant?/\b(?:human|funny|laugh\w*|giggl\w*|smil\w*|grinn\w*)\b/gi:/\bhuman\b/gi,' ')
      .replace(/\s+/g,' ').trim() || value;
  };
  const maleDeer=requiresMaleDeerMedia(intent);
  const cloudFormation=/\b(?:cloud formation|how clouds? (?:form|come together|develop|are formed)|formation of clouds?)\b/i.test(
    [rawSubject,intent.prompt].filter(Boolean).join(' '));
  const jellyBrief=norm([rawSubject,intent.prompt].join(' '));
  const crossotaBrief=/\b(?:crossota|jellyfish|hydromedus\w*)\b/.test(jellyBrief)&&
    /\b(?:deep sea|midnight zone|enigma seamount|3\s?700|bathypelagic)\b/.test(jellyBrief);
  const deerTaxon=maleDeer?deerTaxa.find(taxon=>taxon.match.test([intent.prompt,rawSubject].join(' '))):null;
  const subject = maleDeer?(deerTaxon?deerTaxon.label+' male':'Male deer'):asVisual(rawSubject);
  const eagleIsBird = words(subject).includes('eagle') && !nonBirdEagle.test(rawSubject+' '+setting+' '+(intent.prompt ?? ''));
  // The reference recording for a general gorilla brief documents western lowland gorillas.
  const westernGorillaReference = /^gorillas?$/i.test(norm(subject)) && !/\b(?:eastern|mountain|cross river)\b/i.test(intent.prompt ?? '');
  const alternates = sourceQueries.map(value => asVisual(plain(typeof value === 'string' ? value : value.text ?? value.query)))
    .filter(query => query.length > 2);
  const infantPortrait = isBaby && coreInfantSubject(subject);
  // Exact wild names for the wolf (never bare 'lupus'), and a wildlife flag
  // that switches on the strict real-animal photo gate + iNaturalist-first
  // ranking in qualifies()/discovery below. The wolf is recognised however
  // the brief phrases it — 'Gray Wolf', 'wolf', 'wolves', 'Canis lupus' or a
  // bare 'Lupus', via the subject or the species record — so the pet/fake
  // gate and the exact-name Commons queries can never be bypassed by phrasing.
  // An explicitly domestic 'Canis lupus familiaris' brief is not a wild wolf.
  const speciesScientific = typeof intent.species === 'string' ? intent.species :
    String(intent.species?.scientific ?? '');
  const subjectText = [rawSubject,intent.subject,intent.primarySubject,intent.primary_subject,
    intent.species?.common,speciesScientific,subject].filter(Boolean).join(' ');
  const explicitDomesticDog = /\bcanis lupus familiaris\b/i.test(subjectText);
  const wolfSubject = !explicitDomesticDog && (norm(speciesScientific) === 'canis lupus' ||
    /\blupus\b/i.test(subjectText) ||
    /\b(?:gray|grey|timber)?\s*(?:wolves|wolf)\b/i.test(subjectText));
  const wildlifeSubject = Boolean(intent.species) || intent.productionMode === 'wildlife_youtube' || wolfSubject ||
    /\b(?:animals?|wildlife|wolves|wolf|canids?|coyotes?|deer|bucks?|stags?|bears?|eagles?|hawks?|falcons?|owls?|fox(?:es)?|bison|buffalo|elk|wapiti|moose|pronghorn|bighorn|mountain lions?|cougars?|gorillas?|monkeys?|apes?|jellyfish|frogs?|bullfrogs?|crickets?|robins?|hummingbirds?|mallards?|geese|goose|turkeys?|raccoons?|squirrels?|cows?|cattle|horses?|sheep|roosters?)\b/i
      .test(subjectText);
  const additions = maleDeer ? (deerTaxon?[subject,deerTaxon.label+' stag',deerTaxon.label+' buck']:
    ['male deer','stag deer','white-tailed deer buck','deer wildlife']) :
    wolfSubject ? ['gray wolf','timber wolf','grey wolf'] :
    eagleIsBird ? ['eagle bird of prey','eagle bird'] :
    westernGorillaReference ? ['western lowland gorilla','Gorilla gorilla gorilla'] :
      (livelyInfant ? ['smiling infant','laughing baby','happy baby portrait'] :
        infantPortrait ? ['baby infant','newborn baby photograph','sleeping newborn infant'] : []);
  const preferred=intent.productionMode===UNIVERSAL_STUDIO&&Array.isArray(intent.preferredVisualQueries)
    ? intent.preferredVisualQueries.slice(0,2).map(value=>asVisual(plain(value))) : [];
  // For a wild wolf, drop every inexact query form (bare 'lupus', 'wolf',
  // 'wolves' and the bare binomial): Commons and the other catalogs are only
  // ever queried with the exact wild names added above. For every other
  // subject the bare-'lupus' form is still dropped.
  const bareWolfQuery = value => {
    const key = norm(value);
    return key === 'lupus' || (wolfSubject && (key === 'canis lupus' || key === 'wolf' || key === 'wolves'));
  };
  const queries = [...new Map([...(maleDeer?[]:preferred),...additions,subject,...alternates].filter(Boolean).filter(value => !bareWolfQuery(value)).map(value => [norm(value), value])).values()].slice(0,7);
  const wordVariants = [subject,...queries].map(words).filter(list => list.length > 0);
  const core = words(subject);
  const location = intent.location?.label ?? '';
  const settingTokens=words(setting).filter(token=>!core.includes(token));
  return {subject, setting, settingTokens, location, queries, wordVariants, core, eagleIsBird, isBaby, infantPortrait, livelyInfant, westernGorillaReference,cloudFormation,wildlife:wildlifeSubject,animalSubject:wildlifeSubject,wolfSubject,scientific:speciesScientific,
    projectMissionTerms:[rawSubject,intent.prompt],
    crossotaBrief,kennedyBiography:kennedyBiography.test(rawSubject+' '+(intent.prompt??'')),
    retroEventRequested:kennedyRetrospective.test(norm(intent.prompt))||kennedyRelatives.test(norm(intent.prompt)),
    maleDeer,deerTaxon,
    illustrated:intent.productionMode===UNIVERSAL_STUDIO,
    explicitLight: /\bbioluminescen(?:ce|t)\b/i.test([subject, setting, intent.subject].join(' '))};
}

function coreInfantSubject(subject) {
  return words(subject).every(token=>['baby','infant','newborn'].includes(token));
}

function qualifies(candidate, profile) {
  const description = candidate.description ?? '';
  const detail=candidate.label+' '+description;
  const directIdentity=[candidate.label,candidate.source];
  const stableIdentity=apolloMissionIds(directIdentity).size?directIdentity:[...directIdentity,description.slice(0,220)];
  const intendedIdentity=profile.beatSearch?.missionTerms??profile.projectMissionTerms;
  if (!candidate.label || !candidate.credit || !safeUrl(candidate.source) || !safeUrl(candidate.mediaUrl) ||
      excluded.test(detail)||unsuitable.test(detail)||unrelatedKennedyDepiction(candidate,profile)||
      apolloMissionConflict(intendedIdentity,stableIdentity)||
      (profile.beatSearch?.preference!=='diagram'&&documentaryDiagram.test(detail))) return [];
  // Strict real-animal gate for wildlife subjects: title, description and
  // categories/keywords must carry no pet/human/fake terms. The gate also
  // switches on for any wolf/lupus subject or query, however the profile was
  // built, so a domestic pet, a dog in a life jacket, a costume, a statue or
  // an illustration can never qualify as a wild wolf photograph.
  const wildlifeGate = profile.wildlife || profile.wolfSubject ||
    /\b(?:canis\s+)?lupus\b|\bwolves?\b/i.test([profile.subject,...(profile.queries ?? [])].join(' '));
  if (wildlifeGate && hasPetOrFakePhotoTerms(detail + ' ' + (candidate.keywords ?? '') + ' ' + (candidate.categories ?? ''))) return [];
  if(profile.crossotaBrief&&/\b(?:ctenophor\w*|comb jell\w*|siphonophor\w*|atolla|sea gooseberr\w*)\b/i.test(candidate.label)&&
     !/\b(?:ctenophor\w*|comb jell\w*|siphonophor\w*|atolla|sea gooseberr\w*)\b/i.test(profile.beatSearch?.query??''))return [];
  const missionIdentity=[...apolloMissionIds(stableIdentity)].map(number=>'Apollo '+number).join(', ');
  if(missionIdentity)candidate={...candidate,missionIdentity};
  const lead = candidate.label + ' ' + description.split(/(?<=[.!?])\s+/)[0].slice(0,185);
  const metadata = [lead,description,candidate.keywords].join(' ');
  if(profile.beatSearch) return qualifyBeat(candidate,profile,candidate.label+' '+description.slice(0,480),metadata);
  if(profile.maleDeer) {
    const deer=norm(metadata);
    const location=norm(profile.location);
    const photographedAt=norm([candidate.location,lead,description].join(' '));
    if(!deerSubject.test(deer)||!maleDeerEvidence.test(deer)||nonDeerPhoto.test(deer+' '+candidate.credit)||
        (profile.deerTaxon&&!profile.deerTaxon.match.test(deer))||
        (location&&!(' '+photographedAt+' ').includes(' '+location+' '))) return [];
    const score=25+Number(maleDeerEvidence.test(lead))*18+Number(deerSubject.test(lead))*12+
      Number(Math.max(candidate.width,candidate.height)>=1920)*5+Number(!candidate.shareAlike)*10;
    return [{...candidate,score,visualMatch:'subject-matched'}];
  }
  const tokens = new Set(words(lead));
  const title = new Set(words(candidate.label));
  if (profile.eagleIsBird && (nonBirdEagle.test(lead) || !birdEagle.test(lead+' '+(candidate.keywords ?? '')))) return [];
  if (profile.westernGorillaReference && !westernLowlandGorilla.test(lead+' '+(candidate.keywords ?? ''))) return [];
  if (profile.isBaby) {
    if (!babyTerms.test(lead) || !humanInfant.test(lead+' '+(candidate.keywords ?? '')) ||
        unsuitableInfantPhotos.has(candidate.fileTitle) || unsuitableInfantScene.test(metadata) || animalInfant.test(lead) ||
        (profile.livelyInfant && !smilingInfant.test(metadata))) return [];
    if (profile.infantPortrait) {
      for (const token of profile.core) {
        tokens.add(token);
        if (babyTerms.test(candidate.label)) title.add(token);
      }
    }
  }
  const titleAnchors = new Set(profile.wordVariants.flat());
  const coreHits = profile.core.filter(token => tokens.has(token)).length;
  const titleHits = [...title].filter(token => titleAnchors.has(token)).length;
  const altMatches = profile.wordVariants.map(list => list.filter(token => tokens.has(token)));
  const alternate = altMatches.reduce((best, matched) => matched.length > best.length ? matched : best, []);
  const exact = matchesAll(profile.core, tokens);
  const exactTitle = matchesAll(profile.core, title);
  const altExact = profile.wordVariants.some(variant => variant.length >= 2 && matchesAll(variant, tokens));
  const relevant = exact || titleHits > 0 && (altExact || coreHits >= Math.max(2, Math.ceil(profile.core.length * 0.6)) ||
    alternate.length >= Math.max(2, Math.ceil(profile.core.length * 0.64)));
  if (!relevant) return [];
  const evidence = description + ' ' + candidate.label;
  const hasEvidence = /\b(?:(?:photograph(?:ed)?|record(ed|ing)?|captur(?:e|ed)|shows?)\b.{0,75}\bbioluminescen(?:ce|t)\b|bioluminescen(?:ce|t)\b.{0,60}\b(?:was photographed|was recorded|was captured|emissions?|flashes)|light emitted by)\b/i.test(evidence) &&
    !/\b(?:under (?:infrared|white|ultraviolet|(?:a )?(?:spot|flash)light)|shine a light|illuminated by|external light|artificial light|fluorescen(?:ce|t)|iridescen(?:ce|t)|known to|can produce|can emit)\b/i.test(evidence);
  if (profile.explicitLight && /\b(?:deep sea|ocean|marine|jellyfish)\b/.test(norm(profile.subject)) &&
    !/\b(?:fish|jelly|jellyfish|ctenophore|marine|ocean|squid|octopus|krill|seamount|sea animal)s?\b/.test(norm(lead))) return [];
  let score = (exact ? 25 : 0) + (exactTitle ? 15 : 0) + coreHits * 5 + alternate.length * 4 + titleHits * 8 + (altExact ? 3 : 0);
  // Wildlife photos: research-grade iNaturalist observations outrank
  // Wikimedia Commons and every other catalog at an equal subject match.
  if (profile.wildlife && candidate.provider === 'iNaturalist') score += 40;
  if (profile.isBaby && (infantPhotoReferences.includes(candidate.fileTitle) || infantClothing.test(metadata))) score += 20;
  if (profile.explicitLight && hasEvidence) score += 53;
  if (profile.location && norm(candidate.location).includes(norm(profile.location))) score += 13;
  const backedSetting=profile.settingTokens.filter(token=>tokens.has(token));
  const settingMatch=profile.settingTokens.length===0 || backedSetting.length===profile.settingTokens.length;
  score += backedSetting.length * 10;
  if (candidate.width >= 1920 && candidate.height >= 1080) score += 4;
  if (candidate.shareAlike) score -= 1;
  const visualMatch = profile.explicitLight
    ? (hasEvidence ? 'documented-light-emission' : 'related-scene')
    : (exact && settingMatch ? 'subject-matched' : 'related-scene');
  const visualNote = profile.explicitLight && !hasEvidence ? 'Related subject imagery. The source does not document visible self-emitted light.'
    : !settingMatch ? 'The source does not identify every requested scene detail.'
    : profile.isBaby ? (profile.illustrated?'This photograph illustrates the subject of the narration.':'The visual and the recorded sound were sourced separately.') : '';
  return [{...candidate, score, visualMatch, ...(visualNote ? {visualNote} : {})}];
}

export function clipPresentation(clip) {
  // The first two seconds of this original excerpt are mostly empty water.
  return clip.equivalence==='commons-video-QGFh3UNvuCQ' && clip.duration>42 && clip.duration<44
    ? {inPointSeconds:20,outPointSeconds:32.6,focusX:0.37,focusY:0.34}
    : {};
}

function dimensions(kind, width, height) {
  if (![width, height].every(Number.isFinite)) return false;
  return kind === 'photo'
    ? Math.max(width,height) >= 1920 && Math.min(width,height) >= 1080 && width * height <= 48_000_000
    : width >= 1920 && height >= 1080 && width * height <= 4096 * 2160;
}

function eligibleDimensions(kind,width,height,options) {
  if(!options.quality) return dimensions(kind,width,height);
  const reason=broadcastVisualRejection(width,height,options.archival) ??
    (width*height>(kind==='clip'?4096*2160:48_000_000)?'oversized':null);
  if(reason==='low-resolution') options.quality.lowResolutionRejected++;
  if(reason&&reason!=='low-resolution') options.quality.qualityRejected++;
  return !reason;
}

function markedStock(item,detail,options) {
  if(!options.quality) return false;
  const marked=item.watermarked===true||item.has_watermark===true||stockWatermark.test(detail);
  if(marked) options.quality.qualityRejected++;
  return marked;
}

function commonsLicense(metadata, source, openLicense) {
  const standard = openLicense(metadata.LicenseUrl?.value);
  if (standard) return standard;
  const categories = metadata.Categories?.value ?? '';
  if (/^public domain$/i.test(metadata.LicenseShortName?.value) &&
      /(?:^|\|)(?:PD(?:[- ]|$)|Public domain)/i.test(categories)) {
    return {license:'Public domain',licenseUrl:source,shareAlike:false};
  }
  return null;
}

function commonsPlace(description) {
  const explicit = description.match(/\b(?:location|photographed at|recorded at|filmed at)\s*:?\s+(.{3,130}?)(?:\s+(?:photo date|image id|date|credit|camera|copyright)\b|$)/i);
  const namedSite = description.match(/\b(?:while exploring|was observed (?:at|near)|was filmed (?:at|near))\s+(?:the informally named\s+)?["“]?([A-Z][\p{L}’' -]{2,63}\s(?:Seamount|Trench|Canyon|Reef|Basin|Bank|Ridge|Bay))\b/u);
  return explicit?.[1]?.trim() ?? namedSite?.[1]?.trim() ?? '';
}

// Wikimedia Commons (and Wikipedia lead-image) searches for a wild wolf must
// use an exact wild name: a bare 'lupus'/'wolf'/'Canis lupus' term — alone or
// inside a longer scene query — is rewritten to 'gray wolf', whose Commons
// results the strict pet/fake gate in qualifies() then re-checks.
function wildCommonsQuery(query, profile) {
  if (!query || !profile?.wolfSubject) return query;
  const key = norm(query);
  if (key === 'lupus' || key === 'lupu' || key === 'wolf' || key === 'wolves' || key === 'wolve' || key === 'canis lupus') return 'gray wolf';
  return String(query).replace(/\bcanis\s+lupus\b/gi,'gray wolf').replace(/\blupus\b/gi,'gray wolf');
}

async function commons(kind, query, profile, tools, options, referenceTitles) {
  const {getJson, plain, openLicense} = tools;
  const hdFilter=options.quality?(options.archival?' filew:>719 fileh:>719 fileres:>959':' filew:>1079 fileh:>1079 fileres:>1439'):'';
  const fileType=kind==='clip'?'video':options.diagram?'drawing':'bitmap';
  const searchQuery = wildCommonsQuery(query,profile);
  const selection = referenceTitles ? {titles:referenceTitles.join('|')} : {
    generator:'search',gsrnamespace:6,gsrlimit:options.archival?12:18,gsrsearch:searchQuery+' filetype:'+fileType+hdFilter,
  };
  const photoSize = kind === 'photo' && (profile.isBaby||profile.maleDeer||options.archival) ? {iiurlwidth:1920} : {};
  const body = await getJson(commonsApi,{
    action:'query',format:'json',formatversion:2,redirects:1,...selection,...photoSize,prop:'imageinfo',
    iiprop:'url|size|mime|extmetadata',
    iiextmetadatafilter:'LicenseUrl|LicenseShortName|Artist|Credit|ImageDescription|Restrictions|Categories|DateTimeOriginal',
  },{...options,headers:wikimediaHeaders});
  if(body.error) throw Object.assign(new Error('Commons rejected the media query.'),{providerReason:'invalid API response'});
  const selected = [...(body.query?.pages ?? [])].sort((a,b)=>(a.index ?? 99)-(b.index ?? 99)).flatMap(page => {
    const info = page.imageinfo?.[0], meta = info?.extmetadata;
    if (!meta || meta.Restrictions?.value || !eligibleDimensions(kind,info.width,info.height,options)) return [];
    const rasterizedDiagram=options.diagram&&info.mime==='image/svg+xml';
    if(kind==='photo'?!rasterizedDiagram&&!/^image\/(?:jpeg|png|webp)$/.test(info.mime):!/^video\/(?:mp4|webm|ogg)$/.test(info.mime)) return [];
    if (kind === 'clip' && info.duration && (info.duration < 2 || info.duration > 60)) return [];
    const source = info.descriptionurl;
    const thumbnail = kind === 'photo' && photoSize.iiurlwidth &&
      (options.archival?!broadcastVisualRejection(info.thumbwidth,info.thumbheight,true):dimensions(kind,info.thumbwidth,info.thumbheight))
      ? cleanCommonsMedia(info.thumburl) : null;
    // Keep ordinary dereferenceable originals. Use a derivative for files above the download cap.
    if(rasterizedDiagram&&(!thumbnail||!/\.png$/i.test(new URL(thumbnail).pathname)))return [];
    const useThumbnail=Boolean(thumbnail&&(rasterizedDiagram||info.size>maxBytes||!options.archival&&!profile.maleDeer));
    const mediaUrl=useThumbnail?thumbnail:cleanCommonsMedia(info.url);
    if (!safeUrl(source,'commons.wikimedia.org') || !mediaUrl) return [];
    const license = commonsLicense(meta,source,openLicense);
    if (!license) return [];
    const label = plain(page.title?.replace(/^File:/, '').replace(/\.[^.]+$/, '').replace(/_/g,' '));
    const description = plain(meta.ImageDescription?.value);
    if(markedStock(info,label+' '+description+' '+mediaUrl,options)) return [];
    const artist = plain(meta.Artist?.value || meta.Credit?.value);
    const credit = /^oceanexplorergov$/i.test(artist) ? 'NOAA Ocean Exploration' : artist;
    const clipReference = (meta.Credit?.value ?? '').match(/(?:watch\?v=|youtu\.be\/)([a-z0-9_-]{11})/i)?.[1];
    const fieldExcerpt=clipPresentation({equivalence:'commons-video-'+clipReference,duration:info.duration});
    return qualifies({...license,provider:'Wikimedia Commons',source,mediaUrl,credit,label,description,
      categories:plain(meta.Categories?.value ?? ''),
      keywords:plain([meta.Categories?.value,meta.DateTimeOriginal?.value].filter(Boolean).join(' ')),fileTitle:page.title,
      location:commonsPlace(description),...fieldExcerpt,
      width:useThumbnail?info.thumbwidth:info.width,height:useThumbnail?info.thumbheight:info.height,
      bytes:useThumbnail?undefined:info.size,duration:info.duration,
      ...(clipReference ? {equivalence:'commons-video-'+clipReference} : {}),
    },profile);
  });
  const direct = selected.filter(item => !item.bytes || item.bytes <= maxBytes);
  const large = selected.filter(item => item.bytes > maxBytes).sort((a,b)=>b.score-a.score).slice(0,2);
  if (kind === 'photo' || !large.length || direct.length >= 2) return direct;
  const variants = await getJson(commonsApi,{
    action:'query',format:'json',formatversion:2,prop:'videoinfo',viprop:'derivatives',titles:large.map(item => item.fileTitle).join('|'),
  },{...options,headers:wikimediaHeaders}).catch(()=> ({}));
  const smaller = (variants.query?.pages ?? []).flatMap(page => {
    const src = large.find(item => item.fileTitle === page.title);
    const available = (page.videoinfo?.[0]?.derivatives ?? []).filter(item => eligibleDimensions(kind,item.width,item.height,options) &&
      safeUrl(item.src,'upload.wikimedia.org') && /^video\/(?:mp4|webm|ogg)/.test(item.type));
    const best = available.sort((a,b) => a.bandwidth - b.bandwidth)[0];
    return src && best ? [{...src,mediaUrl:cleanCommonsMedia(best.src),width:best.width,height:best.height,
      bytes:Number.isFinite(best.bandwidth)&&Number.isFinite(src.duration)?Math.ceil(best.bandwidth*src.duration/8):undefined}] : [];
  });
  return [...direct,...smaller];
}

async function wikipediaLeadImages(query,profile,tools,options) {
  const terms=profile.maleDeer?(profile.deerTaxon?.label??'intitle:deer'):wildCommonsQuery(query,profile);
  const body=await tools.getJson(wikipediaApi,{
    action:'query',format:'json',formatversion:2,generator:'search',gsrsearch:terms,gsrnamespace:0,gsrlimit:8,
    prop:'pageimages',piprop:'name|thumbnail',pilicense:'free',pithumbsize:1280,pilimit:8,
  },{...options,headers:wikimediaHeaders});
  if(body.error) throw Object.assign(new Error('Wikipedia rejected the page-image query.'),{providerReason:'invalid API response'});
  // Wikipedia supplies a file reference. The Commons record supplies the license and the actual download URL.
  const files=[...new Set((body.query?.pages??[]).map(page=>page.pageimage).filter(file=>typeof file==='string'&&
    (/^[^|#<>\\\r\n]{1,210}\.(?:jpe?g|png|webp)$/i.test(file)||options.diagram&&/^[^|#<>\\\r\n]{1,210}\.svg$/i.test(file)))
    .map(file=>'File:'+file.replace(/_/g,' ')))];
  return files.length?commons('photo',query,profile,tools,options,files):[];
}

async function openverse(query, profile, tools, options) {
  const {getJson, plain, openLicense} = tools;
  let body;
  try {
    // 8-second timeout guard: a slow Openverse never aborts production; the
    // job simply contributes no candidates and other catalogs carry on.
    body = await getJson(openverseApi,{
      q:wildCommonsQuery(query,profile),page_size:16,license:'cc0,by,by-sa,pdm',...(options.diagram?{}:{category:'photograph'}),size:'large',mature:'false',
    },{...options,attempts:1,deadline:options.deadline??AbortSignal.timeout(8000)});
  } catch(error) {
    if(error?.name==='TimeoutError'||error?.name==='AbortError'||error?.providerReason==='timed out') return [];
    throw error;
  }
  return (body.results ?? []).flatMap(item => {
    const license = openLicense(item.license_url);
    const mediaUrl = safeUrl(item.url);
    if (!license || !mediaUrl || !['live.staticflickr.com','cdn.stocksnap.io','upload.wikimedia.org'].includes(mediaUrl.hostname) ||
        item.mature || (item.width && item.height && !eligibleDimensions('photo',item.width,item.height,options)) ||
        markedStock(item,plain(item.title)+' '+mediaUrl.pathname,options)) return [];
    // StockSnap's Openverse records may advertise the original dimensions for a 960px preview URL.
    const previewWidth = mediaUrl.hostname === 'cdn.stocksnap.io' && Number(mediaUrl.pathname.match(/^\/img-thumbs\/(\d+)w\//)?.[1]);
    if (previewWidth && previewWidth < 1080) return [];
    return qualifies({...license,provider:'Openverse / '+plain(item.provider),source:item.foreign_landing_url,
      mediaUrl:item.url,credit:plain(item.creator),label:plain(item.title),location:'',
      description:plain(item.description),categories:plain(item.categories),
      keywords:(item.tags ?? []).map(tag=>plain(tag.name)).join(' '),width:item.width,height:item.height,
    },profile);
  });
}

async function inaturalist(query, profile, tools, options) {
  const {getJson, plain, openLicense} = tools;
  const body = await getJson(inatApi,{
    q:query,quality_grade:'research',captive:'false',photos:'true',photo_license:'cc0,cc-by,cc-by-sa',
    geoprivacy:'open',per_page:12,
  },options);
  return (body.results ?? []).flatMap(obs => {
    if (obs.quality_grade !== 'research' || obs.captive || unsuitable.test(plain(obs.description))) return [];
    // Research-grade and captive:false are not enough on their own: the
    // observation text and its taxon (including a domestic subspecies such
    // as Canis lupus familiaris) must carry no pet/human/fake terms.
    if ((profile.wildlife || profile.wolfSubject) && hasPetOrFakePhotoTerms(
      plain(obs.description) + ' ' + plain(obs.taxon?.name) + ' ' + plain(obs.taxon?.preferred_common_name))) return [];
    return (obs.photos ?? []).flatMap(photo => {
      const license = openLicense(photo.license_code === 'cc0' ? 'cc0' :
        photo.license_code === 'cc-by' || photo.license_code === 'cc-by-sa'
          ? 'https://creativecommons.org/licenses/'+photo.license_code.slice(3)+'/4.0/' : '');
      const size = photo.original_dimensions ?? {};
      if (!license || !dimensions('photo',size.width,size.height) || photo.flags?.length || photo.hidden) return [];
      const credit = plain(photo.license_code === 'cc0' ? obs.user?.name || obs.user?.login :
        photo.attribution?.replace(/^\(c\)\s*/,'').replace(/\s*,\s*some rights reserved.*$/i,''));
      const label = plain(obs.taxon?.preferred_common_name || obs.taxon?.name);
      const image = photo.url?.replace(/\/(?:square|small|medium|large)\./,'/original.');
      const location = obs.obscured || obs.geoprivacy ? '' : plain(obs.place_guess)
        .split(',').map(part=>part.trim()).filter(part=>!/\d{2,}|\b(?:st|street|rd|road|lane|avenue|ave)\b/i.test(part)).join(', ');
      return qualifies({...license,provider:'iNaturalist',source:'https://www.inaturalist.org/photos/'+photo.id,
        mediaUrl:image,credit,label,location,description:plain(obs.description),
        keywords:plain(obs.taxon?.name) + ' ' + plain(obs.taxon?.preferred_common_name),width:size.width,height:size.height,
      },profile);
    });
  });
}

async function nasa(query, kind, profile, tools, options) {
  const {getJson, plain} = tools;
  const data = await getJson(nasaApi,{q:wildCommonsQuery(query,profile),media_type:kind==='clip'?'video':'image',page_size:12},options);
  const inspected = (data.collection?.items ?? []).flatMap(row => {
    const item = row.data?.[0];
    if (!item || !/^[a-z0-9_-]{3,96}$/i.test(item.nasa_id) || !item.center) return [];
    const label = plain(item.title), description = plain(item.description);
    const sourceCredit = plain(item.photographer || item.secondary_creator);
    if (!/\bNASA\b/i.test(sourceCredit + ' ' + description) ||
       /\b(?:all rights reserved|with permission|copyrighted|copyright protected|courtesy of (?!NASA\b)|space agency|ESA|JAXA|SpaceX|Getty|stock image|employee|portrait|persons?|astronauts?|family|children|logo|insignia)\b/i.test(label+' '+description+' '+sourceCredit)) return [];
    const source = 'https://images.nasa.gov/details/'+encodeURIComponent(item.nasa_id);
    const preview = row.links?.find(link=>link.rel==='preview' && safeUrl(link.href,'images-assets.nasa.gov'))?.href;
    if (!preview) return [];
    return qualifies({provider:'NASA Image and Video Library',source,mediaUrl:preview,credit:sourceCredit||'NASA / '+plain(item.center),
      label,description,location:'',keywords:(item.keywords ?? []).map(plain).join(' '),
      license:'NASA media usage guidelines',licenseUrl:'https://www.nasa.gov/nasa-brand-center/images-and-media/',id:item.nasa_id,
    },profile);
  }).sort((a,b)=>b.score-a.score).slice(0,2);
  const manifests = await Promise.allSettled(inspected.map(async item => {
    const assets = await getJson('https://images-api.nasa.gov/asset/'+encodeURIComponent(item.id),{},options);
    const urls = (assets.collection?.items ?? []).map(record=>record.href).filter(url=>safeUrl(url,'images-assets.nasa.gov'));
    const relevant = urls.filter(url=>kind==='photo' ? /\.(?:jpe?g|png)$/i.test(url) : /\.mp4$/i.test(url));
    const pick = kind==='photo' ? relevant.find(url=>/~large\./i.test(url)) ?? relevant.find(url=>/~orig\./i.test(url))
      : relevant.find(url=>/~(?:large|orig)\.mp4$/i.test(url));
    return pick ? [{...item,mediaUrl:pick}] : [];
  }));
  return manifests.flatMap(result=>result.status==='fulfilled'?result.value:[]);
}

async function pexels(query, kind, key, profile, tools, options) {
  const {getJson,plain}=tools;
  const broadcast=Boolean(options.quality);
  const data = await getJson(kind==='photo'?'https://api.pexels.com/v1/search':
    (broadcast&&!options.archival?'https://api.pexels.com/v1/videos/search':'https://api.pexels.com/videos/search'),
    {query:wildCommonsQuery(query,profile),per_page:10,...(kind==='clip'?{min_width:broadcast?1080:1920,min_height:1080,max_duration:60}:{size:'large'})},
    {...options,headers:{Authorization:key}});
  return (kind==='photo'?data.photos:data.videos)?.flatMap(item => {
    const isPhoto=kind==='photo';
    const label = plain(item.alt || safeUrl(item.url)?.pathname.replace(/^.*\/(video|photo)\//,'').replace(/-\d+\/?$/,'').replace(/-/g,' '));
    if(broadcast&&(!safeUrl(item.url,'www.pexels.com')||markedStock(item,label,options))) return [];
    const media = isPhoto ? {width:item.width,height:item.height,link:item.src?.original}
      : (item.video_files ?? []).filter(file=>file.file_type==='video/mp4' && eligibleDimensions(kind,file.width,file.height,options) &&
        !markedStock(file,file.link,options))
        .sort((a,b)=>a.width*a.height-b.width*b.height)[0];
    if (!media || (isPhoto&&!eligibleDimensions(kind,media.width,media.height,options)) ||
        (!isPhoto && (item.duration<2 || item.duration>60))) return [];
    if(broadcast&&(!/(?:^|\.)pexels\.com$/.test(safeUrl(media.link)?.hostname??'') || markedStock(media,media.link,options))) return [];
    return qualifies({provider:'Pexels',source:item.url,mediaUrl:media.link,credit:plain(item.photographer || item.user?.name),
      label,location:'',width:media.width,height:media.height,duration:item.duration,
      license:'Pexels License',licenseUrl:'https://www.pexels.com/license/',
    },profile);
  }) ?? [];
}

async function pixabay(query, kind, key, profile, tools, options) {
  const {getJson,plain}=tools;
  const broadcast=Boolean(options.quality);
  const request=broadcast?(tools.getPixabayJson??getJson):getJson;
  const data=await request(kind==='photo'?'https://pixabay.com/api/':'https://pixabay.com/api/videos/',{
    q:wildCommonsQuery(query,profile).slice(0,100),key,safesearch:'true',per_page:10,
    ...(kind==='photo'?{image_type:'photo',min_width:1080,min_height:1080}:{video_type:'film',min_width:broadcast?1080:1920,min_height:1080}),
  },options);
  return (data.hits ?? []).flatMap(item=>{
    if (item.isAiGenerated || item.ai_generated) return [];
    const isPhoto=kind==='photo';
    if(broadcast&&(!safeUrl(item.pageURL,'pixabay.com')||markedStock(item,plain(item.tags),options))) return [];
    const media=isPhoto?{url:item.largeImageURL,width:item.largeImageWidth ?? item.imageWidth,height:item.largeImageHeight ?? item.imageHeight}
      : Object.values(item.videos ?? {}).filter(file=>eligibleDimensions(kind,file.width,file.height,options) &&
          file.size <= maxBytes && !markedStock(file,file.url,options))
        .sort((a,b)=>a.size-b.size)[0];
    if (!media || (isPhoto&&!eligibleDimensions(kind,media.width,media.height,options)) ||
        (!isPhoto && (item.duration<2 || item.duration>60))) return [];
    if(broadcast&&(!/(?:^|\.)pixabay\.com$/.test(safeUrl(media.url)?.hostname??'') || markedStock(media,media.url,options))) return [];
    return qualifies({provider:'Pixabay',source:item.pageURL,mediaUrl:media.url,credit:plain(item.user),
      label:plain(item.tags),location:'',width:media.width,height:media.height,duration:item.duration,
      license:'Pixabay Content License',licenseUrl:'https://pixabay.com/service/license/',
    },profile);
  });
}

function rank(items) {
  const seen = new Set();
  return [...items].sort((a,b)=>b.score-a.score||(a.bytes??Infinity)-(b.bytes??Infinity)).filter(item=>{
    const id=item.mediaUrl;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const visualQueryNoise = /\b(?:video|clips?|footage|timelapse|time lapse|archival|photos?|photographs?|images?|pictures?|diagrams?|illustrations?|b roll|visuals?|animation|educational|scientific|real|color|archival|at|on|of|by|as|and|for|the)\b/g;
const archiveCustodian = /\b(?:national archives|us government|united states government|john f\.? kennedy presidential library|nara|fedflix|usgovfilms|universal ?newsreels?)\b/i;
const restrictedArchive = /\b(?:all rights reserved|used by permission|third party copyright|noncommercial|non commercial|not public domain|copyrighted material)\b/i;
const astroCloud=/\b(?:stellar|star formation|galactic|nebulae?|molecular cloud|interstellar|astrophysics|simulated star)\b/i;
const machineVapor=/\b(?:aircraft|f 14|tomcat|fly by|fighter jet|vapor cones?|vapour cones?|shock cones?|supersonic|aircraft carrier|launch pad|exhaust|rocket|space shuttle)\b/i;
const otherCycles=/\b(?:nitrogen cycle|carbon cycle|aquarium|cell cycle|life cycle|oxygen cycle|phosphorus cycle)\b/i;
const kennedyBiography=/\b(?:john(?: f\.?| fitzgerald)? kennedy|jfk)\b/i;
const kennedyRetrospective=/\b(?:digital archives? (?:launch|opening|event)|(?:museum|library|exhibit|memorial|statue) (?:launch|opening|unveiling|dedication|exhibit)|commemorations?|anniversary (?:events?|ceremon(?:y|ies)|tribute|memorial))\b/i;
const kennedyRelatives=/\b(?:caroline kennedy|edwin schlossberg|patrick kennedy|jack schlossberg|robert f kennedy jr)\b/i;

function unrelatedKennedyDepiction(candidate,profile) {
  if(!profile.kennedyBiography)return false;
  const label=norm(candidate.label);
  const openingCaption=norm(candidate.description).slice(0,230);
  const modernFamily=kennedyRelatives.test(label)&&/\b(?:19[7-9]\d|20\d{2})\b/.test(label+' '+openingCaption);
  return (kennedyRetrospective.test(label+' '+openingCaption)||modernFamily)&&!profile.retroEventRequested;
}

function beatVocabulary(value) {
  return words(normalizeApolloMissionLabels(norm(value)).replace(/\b(?:john (?:f|fitzgerald) kennedy|jfk)\b/g,'kennedy')
    .replace(/\b(?:inaugur\w*|sworn into office|sworn in|oath of office)\b/g,'inauguration').replace(/\bevaporat\w*\b/g,'evaporation')
    .replace(/\bcondens\w*\b/g,'condensation').replace(visualQueryNoise,' '));
}

function qualifyBeat(candidate,profile,lead,metadata) {
  if(profile.beatSearch.preference!=='diagram'&&/\b(?:diagram|illustration|reconstruction|stock footage of)\b/i.test(lead))return [];
  const query=profile.beatSearch.query;
  const context=norm(profile.subject+' '+query);
  const frame=norm(lead);
  const label=norm(candidate.label.replace(/([a-z])([A-Z])/g,'$1 $2'));
  if(/\b(?:water cycle|hydrologic\w* cycle)\b/i.test(query)&&
     !/\b(?:water cycle|hydrologic\w* cycle|cycl\w* de l eau|water cycling)\b/i.test(label))return [];
  if(/\b(?:clouds?|cumulus|cumulonimbus|orographic|water cycle)\b/i.test(context)&&
      (astroCloud.test(frame)&&!astroCloud.test(context)||machineVapor.test(label)&&!machineVapor.test(context)||
       otherCycles.test(label)&&!otherCycles.test(context)))return [];
  if(/\b(?:kennedy|jfk)\b/i.test(context)&&/\bkennedy|jfk\b/i.test(query)) {
    if(/^president (?:lyndon|dwight|richard|robert|jimmy|ronald|gerald)\b/.test(frame))return [];
    if(/\binaugur\w*\b/i.test(query)&&/\b(?:inaugural balls?|inaugural parade|inaugural luncheon|commemorative stamps?|envelopes?|memorial plaques?)\b/i.test(candidate.label))return [];
  }
  if(profile.beatSearch.preference==='diagram'&&/[-–](?:\s*)(?:br|pt|fr|ru|es|sv|zh|de|ja|it)$/i.test(candidate.label))return [];
  const tokens=beatVocabulary(query);
  const evidence=new Set(beatVocabulary(metadata));
  const prominent=new Set(beatVocabulary(lead));
  const anchor=tokens.filter(token=>!/^\d+$/.test(token));
  const numbers=tokens.filter(token=>/^\d{4}$/.test(token));
  if(!anchor.length||!anchor.every(token=>evidence.has(token))||!numbers.every(number=>evidence.has(number))||
      anchor.filter(token=>prominent.has(token)).length<Math.min(anchor.length,2))return [];
  const exact=profile.beatSearch.exact&&(!apolloMissionIds(profile.beatSearch.missionTerms).size||Boolean(candidate.missionIdentity));
  const score=65+anchor.filter(token=>prominent.has(token)).length*5+Number(!candidate.shareAlike)*8+
    anchor.filter(token=>beatVocabulary(candidate.label).includes(token)).length*12+
    Number(Math.max(candidate.width,candidate.height)>=1920)*5+Number(exact)*15+
    Number(profile.wildlife&&candidate.provider==='iNaturalist')*40;
  return [{...candidate,archival:true,score,visualMatch:exact?'subject-matched':'related-scene',
    ...(exact?{}:{visualNote:'Illustrative context. This source does not establish the exact event described in the narration.'})}];
}

async function internetArchiveVisuals(query,kind,profile,tools,options) {
  const safeTerms=beatVocabulary(query).filter(term=>/^[\p{L}\p{N}]+$/u.test(term)).slice(0,8);
  if(safeTerms.length<2)return [];
  const advanced=await tools.getJson(archiveApi,{
    q:'mediatype:'+(kind==='clip'?'movies':'image')+' AND (collection:universal_newsreels OR collection:FedFlix OR '+
      'collection:usgovfilms OR collection:nationalarchives OR collection:johnfkennedylibrary) AND '+
      safeTerms.map(term=>term==='inauguration'?'("inaugural" OR "inauguration" OR "sworn in")':'"'+term+'"').join(' AND '),
    fl:'identifier,title',output:'json',rows:6,page:1,
  },options);
  const items=await Promise.allSettled((advanced.response?.docs??[]).slice(0,5).map(async item=>{
    if(!/^[a-z0-9_.-]{2,100}$/i.test(item.identifier))return [];
    const identifier=encodeURIComponent(item.identifier);
    const record=await tools.getJson('https://archive.org/metadata/'+identifier,{},options);
    const {metadata={},files=[]}=record;
    const label=tools.plain(metadata.title);
    const description=tools.plain(metadata.description);
    const credit=tools.plain(metadata.creator);
    const rights=tools.plain(metadata.rights);
    const subject=tools.plain(metadata.subject);
    const institution=norm([credit,metadata.collection,metadata.publisher,metadata.contributor,rights].join(' '));
    const source='https://archive.org/details/'+identifier;
    const declared=tools.openLicense([metadata.licenseurl].flat()[0]);
    const explicitPD=/^public domain(?: in the united states)?\.?$/i.test(rights);
    if(!credit||[true,'true'].includes(metadata.accessrestricteditem)||restrictedArchive.test(rights+' '+description)||
        !archiveCustodian.test(institution)||!((declared&&/^(?:Public Domain Mark|CC0)/.test(declared.license))||explicitPD))return [];
    const license=declared&&/^(?:Public Domain Mark|CC0)/.test(declared.license)?declared:
      {license:'Public domain',licenseUrl:source,shareAlike:false};
    // The preserved issue starts with titles. This checked interval shows Kennedy at the podium.
    const excerpt=item.identifier==='UniversalNewsreelVolume34Issue801-23-1961'&&kind==='clip'
      ? {inPointSeconds:174,outPointSeconds:185,focusX:.45,focusY:.56}:{};
    return files.filter(file=>{
      if(typeof file.name!=='string'||/[\\/]/.test(file.name)||[true,'true'].includes(file.private)||
        !(Number(file.size)>1024&&Number(file.size)<=maxArchiveBytes)||
        !(kind==='clip'?/\.(?:mp4|webm)$/i:/\.(?:jpe?g|png|webp)$/i).test(file.name)) return false;
      const [width,height]=[Number(file.width),Number(file.height)];
      return !width||!height||eligibleDimensions(kind,width,height,options);
    })
      .sort((first,second)=>Number(first.source!=='original')-Number(second.source!=='original')||Number(first.size)-Number(second.size))
      .slice(0,3).flatMap(file=>qualifies({...license,source,credit,label,description,
        keywords:[subject,metadata.date].join(' '),provider:'Internet Archive',location:tools.plain(metadata.coverage),
        mediaUrl:'https://archive.org/download/'+identifier+'/'+encodeURIComponent(file.name),bytes:Number(file.size),
        width:Number(file.width)||undefined,height:Number(file.height)||undefined,...excerpt},profile));
  }));
  if(items.length&&items.every(item=>item.status==='rejected'))throw items[0].reason;
  return items.flatMap(item=>item.status==='fulfilled'?item.value:[]);
}

function sceneLookups(intent,kind) {
  const key=kind==='clip'?'videoSearchQueries':'imageFallbackQueries';
  const scenes=(intent.generatedPlan?.scenes??[]).filter(scene=>scene.sceneId&&Array.isArray(scene[key]));
  const order=[scenes[0],scenes.find(scene=>scene.beatType==='climax'),scenes[Math.floor(scenes.length/2)],scenes.at(-1),...scenes];
  const groups=new Map();
  for(const scene of order.filter(Boolean)) {
    const query=scene[key].find(value=>typeof value==='string'&&norm(value).length>2)?.slice(0,105).trim();
    if(!query) continue;
    const id=norm(query);
    if(groups.has(id)) groups.get(id).sceneIds.add(scene.sceneId);
    else if(groups.size<3) groups.set(id,{query,sceneIds:new Set([scene.sceneId])});
  }
  return [...groups.values()].map(group=>({...group,sceneIds:[...group.sceneIds]}));
}

async function broadcastCatalogRows(intent,profile,kind,settings,tools,skipSceneIds=new Set()) {
  const deadline=AbortSignal.timeout(8000);
  const options={attempts:1,deadline};
  const sourceJobs=[];
  function job(provider,query,find,sceneIds=[]) {
    if(query) sourceJobs.push({provider,query,find,sceneIds});
  }
  const primary=profile.queries[0]??(profile.wolfSubject?'gray wolf':profile.subject);
  const pexelsKey=settings.pexels??settings.pexelsKey??settings.pexelsApiKey;
  const pixabayKey=settings.pixabay??settings.pixabayKey??settings.pixabayApiKey;
  // Wildlife photos first: the research-grade iNaturalist job is queued (and
  // therefore requested) ahead of every Wikimedia Commons job below, and the
  // qualifies() bonus ranks its wild observations ahead of Commons results;
  // Commons only fills any remaining slots, under the strict pet/fake gate.
  if(kind==='photo'&&profile.wildlife) job('iNaturalist',primary,opts=>inaturalist(primary,profile,tools,opts));
  for(const {query,sceneIds} of profile.maleDeer?[]:sceneLookups(intent,kind)) {
    const pending=sceneIds.filter(id=>!skipSceneIds.has(id));
    if(!pending.length||norm(query)===norm(primary)) continue;
    const focused=queryProfile({...intent,primarySubject:query,visualQueries:[query],preferredVisualQueries:[],setting:''},tools.plain);
    job('Wikimedia Commons',query,opts=>commons(kind,query,focused,tools,opts),pending);
    if(kind==='clip'&&pexelsKey) job('Pexels',query,opts=>pexels(query,kind,pexelsKey,focused,tools,opts),pending);
  }
  // Wikimedia's search is also keyless for video. Openverse supplies photographs.
  const variants=profile.queries.slice(0,3).map(query=>query.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu,' ').trim()).filter(Boolean);
  if(profile.maleDeer) {
    for(const query of profile.queries.slice(0,4)) {
      const scopedQuery=profile.location?query+' '+profile.location:query;
      job('Wikimedia Commons',scopedQuery,opts=>commons(kind,scopedQuery,profile,tools,opts));
    }
  } else if(variants.length) {
    const query=variants.length===1?variants[0]:'('+variants.map(value=>'('+value+')').join(' OR ')+')';
    job('Wikimedia Commons',query,opts=>commons(kind,query,profile,tools,opts));
    const head=profile.core.at(-1);
    // For a wild wolf the exact-name variants above already cover the search;
    // the bare head token ('wolf', or the stemmed 'lupu' from 'Canis lupus')
    // must never become a Commons query of its own.
    if(kind==='clip'&&head&&!profile.wolfSubject&&!variants.includes(head)) {
      job('Wikimedia Commons',head,opts=>commons(kind,head,profile,tools,opts));
    }
  }
  if(kind==='photo') {
    job('Wikipedia PageImages',primary,opts=>wikipediaLeadImages(primary,profile,tools,opts));
    if(profile.infantPortrait&&!profile.livelyInfant&&!profile.settingTokens.length) {
      job('Wikimedia Commons','documented newborn infant portrait',
        opts=>commons(kind,primary,profile,tools,opts,infantPhotoReferences));
    }
    for(const query of [...new Set([primary,...profile.queries.slice(1,3)])]) {
      job('Openverse',query,opts=>openverse(query,profile,tools,opts));
    }
  }
  if(!profile.maleDeer)job('NASA Image and Video Library',primary,opts=>nasa(primary,kind,profile,tools,opts));
  if(pexelsKey)job('Pexels',primary,opts=>pexels(primary,kind,pexelsKey,profile,tools,opts));
  if(pixabayKey)job('Pixabay',primary,opts=>pixabay(primary,kind,pixabayKey,profile,tools,opts));
  return Promise.all(sourceJobs.map(async ({provider,query,find,sceneIds})=>{
    const quality={lowResolutionRejected:0,qualityRejected:0};
    try {
      const assets=(await find({...options,quality})).filter(asset=>
        ['subject-matched','documented-light-emission'].includes(asset.visualMatch));
      return {provider,kind,query,assets,sceneIds,state:'searched',...quality};
    } catch(error) {
      return {provider,kind,query,assets:[],sceneIds,state:'unavailable',failure:providerFailure(error),...quality};
    }
  }));
}

async function verifyBroadcastRows(rows,kind,tools,limit,timeout=kind==='clip'?22000:11000) {
  const attempts=new Map();
  const downloadFailures=new Map();
  const candidates=new Map();
  for(const row of rows) {
    for(const asset of row.assets) {
      const known=candidates.get(asset.mediaUrl);
      candidates.set(asset.mediaUrl,{...(known&&known.score>=asset.score?known:asset),
        sceneIds:[...new Set([...(known?.sceneIds??[]),...row.sceneIds])]});
    }
  }
  const ranked=rank([...candidates.values()]).slice(0,kind==='clip'?7:9);
  const selected=[];
  const covered=new Set();
  const deadline=AbortSignal.timeout(timeout);
  while(ranked.length&&selected.length<limit&&!deadline.aborted) {
    const next=ranked.findIndex(item=>item.sceneIds.some(id=>!covered.has(id)));
    const [candidate]=ranked.splice(Math.max(0,next),1);
    const verification=tools.validateVisual
      ? await tools.validateVisual(candidate,kind,deadline)
      : {asset:(await tools.validate([candidate],kind,1))[0],reason:'quality'};
    attempts.set(candidate.mediaUrl,verification.asset?'verified':verification.reason??'quality');
    if(verification.failure)downloadFailures.set(candidate.mediaUrl,verification.failure);
    if(!verification.asset) continue;
    candidate.sceneIds.forEach(id=>covered.add(id));
    const duplicate=selected.find(item=>item.sha256&&item.sha256===verification.asset.sha256);
    if(duplicate) duplicate.sceneIds=[...new Set([...duplicate.sceneIds,...candidate.sceneIds])];
    else selected.push({...verification.asset,sceneIds:candidate.sceneIds,
      ...(kind==='clip'?{durationSeconds:verification.asset.duration}: {})});
  }
  return {selected,covered,discovery:rows.map(({provider,query,assets,state,failure,lowResolutionRejected,qualityRejected})=>{
    const outcomes=[...new Set(assets.map(item=>item.mediaUrl))].map(url=>attempts.get(url));
    const downloadErrors=[...new Set(assets.map(item=>downloadFailures.get(item.mediaUrl)).filter(Boolean))];
    const verifiedMatches=outcomes.filter(value=>value==='verified').length;
    return {provider,kind,query,state,...(failure?{failure}:{}),...(downloadErrors.length?{downloadFailures:downloadErrors}:{}),possibleMatches:assets.length,
      verifiedMatches:verifiedMatches||(state==='searched'&&outcomes.every(value=>value&&value!=='unmeasured')?0:null),
      hdMatches:kind==='clip'?verifiedMatches:0,
      lowResolutionRejected:lowResolutionRejected+outcomes.filter(value=>value==='low-resolution').length,
      qualityRejected:qualityRejected+outcomes.filter(value=>value==='quality').length};
  })};
}

async function verifiedBroadcastPhotos(intent,settings,tools,profile,covered) {
  const photoRows=await broadcastCatalogRows(intent,profile,'photo',settings,tools,covered);
  return verifyBroadcastRows(photoRows,'photo',tools,4,profile.maleDeer?22000:11000);
}

async function discoverBroadcastVisuals(intent,settings,tools,profile) {
  // The keyless male-deer footage search often returns night traps and adjacent cuts
  // from the same yard. Use clearer field photographs for narrated briefs when available.
  const preferPhotos=profile.maleDeer&&!/\b(?:footage|trail cam(?:era)?|video clips?)\b/i.test(intent.prompt??'');
  const firstPhotos=preferPhotos?await verifiedBroadcastPhotos(intent,settings,tools,profile):null;
  if(firstPhotos?.selected.length>=3) return {photos:firstPhotos.selected,clips:[],discovery:firstPhotos.discovery};
  const clipRows=await broadcastCatalogRows(intent,profile,'clip',settings,tools);
  const clips=await verifyBroadcastRows(clipRows,'clip',tools,3);
  const hasCoverage=(intent.generatedPlan?.scenes??[]).every(scene=>clips.covered.has(scene.sceneId));
  if(!firstPhotos&&clips.selected.length>=3&&hasCoverage) return {clips:clips.selected,photos:[],discovery:clips.discovery};
  const photos=firstPhotos??await verifiedBroadcastPhotos(intent,settings,tools,profile,clips.covered);
  return {photos:photos.selected,clips:clips.selected,discovery:[...clips.discovery,...photos.discovery]};
}

function visualBeatGroups(intent) {
  const groups=new Map();
  for(const scene of intent.generatedPlan?.scenes??[]) {
    if(!scene.sceneId||scene.visualMode==='ai_illustration')continue;
    const sourceQueries=Array.isArray(scene.exactVisualEntities)&&scene.exactVisualEntities.length?scene.exactVisualEntities:[scene.exactVisualQuery];
    const exact=[...new Set(sourceQueries.filter(value=>typeof value==='string'&&beatVocabulary(value).length)
      .map(value=>norm(value).slice(0,125)))].slice(0,4);
    if(!exact.length)continue;
    const missionTerms=apolloMissionIds(exact).size?exact:[scene.narrationText,scene.caption];
    const preference=['video','archival_photo','diagram'].includes(scene.mediaPreference)?scene.mediaPreference:'archival_photo';
    const key=[preference,exact[0],[...apolloMissionIds(missionTerms)].join(',')].join('|');
    const group=groups.get(key)??{exact,fallback:new Set(),sceneIds:[],preference,missionTerms};
    const fallback=Array.isArray(scene.fallbackSearchTerms)?scene.fallbackSearchTerms:[scene.fallbackQuery];
    for(const term of fallback.slice(0,3)) {
      if(typeof term==='string'&&beatVocabulary(term).length&&!exact.includes(norm(term)))group.fallback.add(norm(term).slice(0,125));
    }
    group.sceneIds.push(scene.sceneId);
    groups.set(key,group);
  }
  return [...groups.values()];
}

function crossotaCut(scene) {
  if(scene.visualMode==='diagram'||scene.visualMode==='ai_illustration'||scene.mediaPreference==='diagram')return null;
  const query=norm(scene.exactVisualQuery??scene.exactVisualEntities?.[0]);
  if(/\b(?:comb jelly|atolla|siphonophore|ctenophore)\b/.test(query))return null;
  if(/\benigma seamount\b/.test(query)&&/\b3\s?700\b/.test(query))return {reference:enigmaJelly,kind:'clip',start:22.2,end:27.6,depth:true};
  if(/\benigma\b.*\bstill bell\b/.test(query))return {reference:enigmaJelly,kind:'clip',start:10.1,end:14.45};
  if(/\benigma\b.*\blong tentacles\b/.test(query))return {reference:enigmaStill,kind:'photo'};
  if(/\benigma\b.*\boriginal video\b/.test(query))return {reference:enigmaJelly,kind:'clip',start:14.6,end:20};
  if(/\bcrossota\b.*\btentacles spread\b/.test(query))return {reference:enigmaJelly,kind:'clip',start:27.7,end:32.15,contextual:true};
  if(/\bbell pulsing\b/.test(query))return {reference:ridgeJelly,kind:'clip',start:26,end:31.1};
  if(/\bdeep sea jellyfish in black open water\b/.test(query))return {reference:ridgeJelly,kind:'clip',start:16.2,end:21.65,contextual:true};
  if(/\bcrossota\b.*\btentacle rings\b/.test(query))return {reference:puertoRicoJelly,kind:'photo'};
  return null;
}

async function prepareCrossotaCuts(scenes,tools) {
  const chosen=scenes.flatMap(scene=>{
    const cut=crossotaCut(scene);
    return cut?[{...cut,sceneId:scene.sceneId}]:[];
  });
  const deadline=AbortSignal.timeout(50_000);
  const copies=new Map();
  const results=await Promise.all(chosen.map(async cut=>{
    const {reference,kind,sceneId,start,end,contextual}=cut;
    if(!copies.has(reference.mediaUrl))copies.set(reference.mediaUrl,tools.validateVisual?.(reference,kind,deadline)??
      tools.validate([reference],kind,1).then(([asset])=>({asset})));
    let validation=await copies.get(reference.mediaUrl);
    if(!validation.asset&&cut.depth)validation=await (tools.validateVisual?.(enigmaStill,'photo',deadline)??
      tools.validate([enigmaStill],'photo',1).then(([asset])=>({asset})));
    const asset=validation.asset;
    const row={provider:reference.provider,query:reference.label,kind,requestedSceneIds:[sceneId],
      possibleMatches:1,verifiedMatches:Number(Boolean(asset)),state:'searched',...(validation.failure?{downloadFailures:[validation.failure]}:{})};
    if(!asset)return {row};
    const isClip=asset.kind==='clip'||kind==='clip'&&asset.mediaUrl===reference.mediaUrl;
    const inRange=isClip&&Number.isFinite(start)&&Number.isFinite(end)&&Number(asset.duration??asset.durationSeconds)>=end;
    if(isClip&&!inRange)return {row:{...row,verifiedMatches:0}};
    return {kind:isClip?'clip':'photo',row,asset:{...asset,
      ...(isClip?{inPointSeconds:start,outPointSeconds:end}:{}),
      sceneIds:contextual?[]:[sceneId],contextSceneIds:contextual?[sceneId]:[],
      visualMatch:contextual?'related-scene':'subject-matched',
      ...(contextual?{visualNote:'Authentic Crossota footage illustrating the broader behavior discussed.'}:{}),
    }};
  }));
  return {results:results.filter(item=>item.asset),discovery:results.map(item=>item.row)};
}

async function limitedMap(values,limit,perform) {
  const results=new Array(values.length);
  let next=0;
  async function run() {
    while(next<values.length) {
      const index=next++;
      results[index]=await perform(values[index],index);
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,values.length)},run));
  return results;
}

const cloudConcept=/\b(?:cumulonimbus|cumulus|cirrus|lenticular|stratus|orographic|ground fog|water cycle)\b/i;

function fallbackVisualQuery(group,profile) {
  const specific=group.exact[0];
  const mission=apolloMissionIds(group.missionTerms);
  if(mission.size===1)return 'apollo '+[...mission][0]+' mission';
  if(profile.cloudFormation) {
    const concept=specific.match(cloudConcept)?.[0];
    if(concept)return /fog|water cycle/.test(concept)?concept:concept+' cloud';
    const meaningful=[...group.fallback].find(query=>query!=='cloud formation');
    return meaningful??'weather clouds';
  }
  if(beatVocabulary(profile.subject).includes('kennedy')) {
    if(/\bpt[- ]?109\b/.test(specific))return 'john f kennedy pt-109';
    if(/\binauguration\b/.test(specific))return 'john f kennedy inauguration 1961';
    if(/\bcuban missile crisis\b/.test(specific))return 'cuban missile crisis';
    if(/\brice university\b/.test(specific))return 'kennedy rice university';
  }
  return [...group.fallback][0];
}

async function searchVisualBeat(group,index,profile,settings,tools,deadline,lookupCache) {
  const discovery=[];
  const candidates=[];
  const preference=group.preference;
  const preferredKind=preference==='video'?'clip':'photo';
  const secondKind=preferredKind==='clip'?'photo':'clip';
  const pexelsKey=settings.pexels??settings.pexelsKey??settings.pexelsApiKey;
  const pixabayKey=settings.pixabay??settings.pixabayKey??settings.pixabayApiKey;
  const [primary,alternative]=group.exact;
  const fallbackQuery=fallbackVisualQuery(group,profile);
  const fallback=group.exact.includes(fallbackQuery)?null:fallbackQuery;
  if(deadline.aborted)return {group,discovery:[{provider:'Wikimedia Commons',kind:preferredKind,query:primary,
    requestedSceneIds:group.sceneIds,state:'unavailable',failure:'timed out',possibleMatches:0,verifiedMatches:0}],candidates};
  async function collect(provider,kind,query,exact,find,{diagram=preference==='diagram',archival=true}={}) {
    if(!query||deadline.aborted)return;
    const retroEventRequested=profile.retroEventRequested||kennedyRetrospective.test(primary)||kennedyRelatives.test(primary);
    const specific={...profile,retroEventRequested,beatSearch:{query,preference,exact,missionTerms:group.missionTerms}};
    const row={provider,kind,query,requestedSceneIds:group.sceneIds};
    const key=[provider,kind,query,exact,preference,diagram,archival,retroEventRequested,
      [...apolloMissionIds(group.missionTerms)].join(',')].join('|');
    if(!lookupCache.has(key)) {
      const quality={lowResolutionRejected:0,qualityRejected:0};
      const options={quality,deadline,attempts:1,archival,diagram};
      lookupCache.set(key,find(specific,options).then(matches=>({matches,quality})));
    }
    try {
      const {matches,quality}=await lookupCache.get(key);
      const record={...row,state:'searched',possibleMatches:matches.length,verifiedMatches:0,...quality};
      candidates.push(...matches.map(asset=>({kind,asset:{...asset,archival},record})));
      discovery.push(record);
    } catch(error) {
      discovery.push({...row,state:'unavailable',possibleMatches:0,verifiedMatches:0,failure:providerFailure(error)});
    }
  }
  const commonsBeat=(kind,query,exact,diagram)=>collect('Wikimedia Commons',kind,query,exact,
    (specific,options)=>commons(kind,query,specific,tools,options),{diagram});
  const checkArchive=index<16&&/archival|history|documentary/i.test(profile.genre??'')&&preference!=='diagram';
  const collectArchive=()=>collect('Internet Archive',preferredKind,primary,true,
    (specific,options)=>internetArchiveVisuals(primary,preferredKind,specific,tools,options));
  // Wildlife photo beats try research-grade iNaturalist wild observations
  // first; Wikimedia Commons (below) is only the fallback for beats
  // iNaturalist could not cover, and every candidate passes the strict
  // pet/fake gate in qualifies()/qualifyBeat() either way.
  if(profile.wildlife&&preferredKind==='photo') {
    await collect('iNaturalist','photo',primary,true,
      (specific,options)=>inaturalist(primary,specific,tools,options),{archival:false});
  }
  // All unique beats get an independent precise Commons search. Additional providers are
  // spent on unmatched beats and capped for long plans rather than fanned out 150 times.
  if(!candidates.length)await commonsBeat(preferredKind,primary,true);
  if(!candidates.length&&alternative)await commonsBeat(preferredKind,alternative,true);
  if(!candidates.length&&checkArchive&&preferredKind==='clip')await collectArchive();
  if(!candidates.length)await commonsBeat(preference==='diagram'?'photo':secondKind,primary,true,false);
  if(!candidates.length&&checkArchive&&preferredKind==='photo')await collectArchive();
  if(!candidates.length&&index<24) {
    await collect('Wikipedia PageImages','photo',primary,true,
      (specific,options)=>wikipediaLeadImages(primary,specific,tools,options));
  }
  if(!candidates.length&&index<24&&pexelsKey) {
    await collect('Pexels',preferredKind,primary,true,(specific,options)=>pexels(primary,preferredKind,pexelsKey,specific,tools,options),{archival:false});
  }
  if(!candidates.length&&index<24&&pixabayKey) {
    await collect('Pixabay',preferredKind,primary,true,(specific,options)=>pixabay(primary,preferredKind,pixabayKey,specific,tools,options),{archival:false});
  }
  if(!candidates.length&&fallback) {
    if(fallback==='john f kennedy inauguration 1961'&&fallback!==primary&&checkArchive) {
      await collect('Internet Archive','clip',fallback,false,
        (specific,options)=>internetArchiveVisuals(fallback,'clip',specific,tools,options));
    }
    if(!candidates.length)await commonsBeat('photo',fallback,false);
  }
  if(!candidates.length&&fallback&&index<14&&profile.cloudFormation) {
    await collect('NASA Image and Video Library','photo',fallback,false,
      (specific,options)=>nasa(fallback,'photo',specific,tools,options),{diagram:false});
  }
  if(!candidates.length&&fallback&&index<18) {
    await collect('Wikipedia PageImages','photo',fallback,false,
      (specific,options)=>wikipediaLeadImages(fallback,specific,tools,options));
  }
  if(!candidates.length&&index<12) {
    await collect('Openverse','photo',fallback??primary,!fallback,(specific,options)=>openverse(fallback??primary,specific,tools,options));
  }
  return {group,discovery,candidates:candidates.sort((a,b)=>b.asset.score-a.asset.score)};
}

async function referenceCloudPhotos(profile,tools) {
  const deadline=AbortSignal.timeout(12_000);
  const quality={lowResolutionRejected:0,qualityRejected:0};
  let assets=[];
  let failure;
  try {
    assets=await commons('photo','cloud',{
      ...profile,beatSearch:{query:'cloud',preference:'archival_photo',exact:true},
    },tools,{attempts:1,deadline,archival:true,quality},cloudPhotoReferences);
  } catch(error) {
    failure=providerFailure(error);
  }
  return verifyBroadcastRows([{provider:'Wikimedia Commons',query:'documented meteorological reference photographs',
    assets,sceneIds:[],state:failure?'unavailable':'searched',failure,...quality}],'photo',tools,3,20_000);
}

async function discoverBeatVisuals(intent,settings,tools,profile,groups) {
  const deadline=AbortSignal.timeout(150_000);
  profile={...profile,genre:intent.generatedPlan?.genre??intent.generatedPlan?.theme??intent.format??''};
  const references=profile.crossotaBrief?await prepareCrossotaCuts(intent.generatedPlan.scenes,tools):{results:[],discovery:[]};
  const covered=new Set(references.results.flatMap(({asset})=>[...asset.sceneIds,...asset.contextSceneIds]));
  const remaining=groups.filter(group=>!group.sceneIds.every(id=>covered.has(id)));
  const lookupCache=new Map();
  const searched=await limitedMap(remaining,5,(group,index)=>searchVisualBeat(group,index,profile,settings,tools,deadline,lookupCache));
  const saved=new Map(),cache=new Map();
  const verificationDeadline=AbortSignal.timeout(85_000);
  const maximumDistinct=64;
  let newDownloads=0;
  await limitedMap(searched,4,async ({group,candidates})=>{
    for(const {kind,asset:candidate,record} of candidates.slice(0,3)) {
      const key=candidate.mediaUrl;
      if(!cache.has(key)) {
        if(newDownloads>=maximumDistinct||verificationDeadline.aborted)continue;
        newDownloads++;
        const promise=tools.validateVisual?tools.validateVisual(candidate,kind,verificationDeadline):
          tools.validate([candidate],kind,1).then(([asset])=>({asset}));
        cache.set(key,promise);
      }
      const validation=await cache.get(key);
      if(!validation.asset) {
        if(validation.failure)record.downloadFailures=[...new Set([...(record.downloadFailures??[]),validation.failure])];
        continue;
      }
      record.verifiedMatches++;
      const asset=validation.asset;
      const exact=candidate.visualMatch==='subject-matched';
      const id=asset.sha256??candidate.mediaUrl;
      const prior=saved.get(id);
      const sceneIds=[...new Set([...(prior?.asset.sceneIds??[]),...(exact?group.sceneIds:[])])];
      const contextSceneIds=[...new Set([...(prior?.asset.contextSceneIds??[]),...(!exact?group.sceneIds:[])])];
      saved.set(id,{kind,asset:{...(prior?.asset??asset),sceneIds,contextSceneIds,
        ...(sceneIds.length?{visualMatch:'subject-matched',visualNote:''}:{visualMatch:'related-scene'})}});
      break;
    }
  });
  const visuals=[...references.results,...saved.values()];
  const discovery=[...references.discovery,...searched.flatMap(result=>result.discovery)];
  if(profile.cloudFormation&&visuals.filter(item=>item.asset.visualMatch==='subject-matched').length<3) {
    const references=await referenceCloudPhotos(profile,tools);
    discovery.push(...references.discovery);
    for(const asset of references.selected) {
      const duplicate=visuals.find(visual=>(visual.asset.sha256??visual.asset.url)===(asset.sha256??asset.url));
      if(duplicate) duplicate.asset.visualMatch='subject-matched';
      else visuals.push({kind:'photo',asset:{...asset,sceneIds:[],visualNote:'Meteorological reference photograph.'}});
    }
  }
  // A document still needs real, usable pictures when very specific moments lack imagery.
  // General subject pictures are never represented as exact images of an uncovered beat.
  if(visuals.length<3) {
    const context=await discoverBroadcastVisuals(intent,settings,tools,profile);
    discovery.push(...context.discovery);
    for(const kind of ['photo','clip']) {
      for(const asset of context[kind==='photo'?'photos':'clips']) {
        if(!visuals.some(visual=>(visual.asset.sha256??visual.asset.url)===(asset.sha256??asset.url)))visuals.push({kind,asset:{...asset,sceneIds:[]}});
      }
    }
  }
  return {photos:visuals.filter(item=>item.kind==='photo').map(item=>item.asset),
    clips:visuals.filter(item=>item.kind==='clip').map(item=>item.asset),discovery};
}

export async function discoverUniversalVisuals(intent, settings = {}, tools) {
  const profile = queryProfile(intent,tools.plain);
  if(intent.productionMode===UNIVERSAL_STUDIO) {
    const groups=profile.maleDeer?[]:visualBeatGroups(intent);
    return groups.length?discoverBeatVisuals(intent,settings,tools,profile,groups):discoverBroadcastVisuals(intent,settings,tools,profile);
  }
  const [primary = profile.wolfSubject ? 'gray wolf' : profile.subject] = profile.queries;
  const secondary = profile.queries.filter(query=>query !== primary).slice(0,6);
  const pexelsKey = settings.pexels ?? settings.pexelsKey ?? settings.pexelsApiKey;
  const pixabayKey = settings.pixabay ?? settings.pixabayKey ?? settings.pixabayApiKey;
  const formats=['photo','clip'];
  const discoveryDeadline = AbortSignal.timeout(16000);
  const options = {attempts:1, deadline:discoveryDeadline};
  const groups = [];
  // Small disjunctions keep each CirrusSearch expression valid while bounding lookup calls.
  for(let index=0; index<profile.queries.length; index+=3) {
    const variants=profile.queries.slice(index,index+3).map(norm).filter(Boolean);
    groups.push(variants.length===1 ? variants[0] : '('+variants.map(value=>'('+value+')').join(' OR ')+')');
  }
  const singleClipQuery=secondary.map(norm).sort((a,b)=>words(a).length-words(b).length || a.length-b.length)[0];
  const commonsJob=(kind,query,referenceTitles)=>({provider:'Wikimedia Commons',kind,query,
    find:()=>commons(kind,query,profile,tools,options,referenceTitles)});
  const commonsJobs = [
    ...(profile.infantPortrait && !profile.livelyInfant && !profile.settingTokens.length ? [commonsJob('photo','documented newborn infant portrait',infantPhotoReferences)] : []),
    ...(groups[0]?[commonsJob('photo',groups[0])]:[]),
    ...(singleClipQuery?[commonsJob('clip',singleClipQuery)]:[]),
    ...groups.flatMap((query,index)=>(index===0?formats.filter(kind=>kind==='clip'):formats).map(kind=>commonsJob(kind,query))),
  ];
  const jobs = [
    // Wildlife photos: iNaturalist research-grade observations first, ahead
    // of Openverse/Wikimedia Commons in the discovery order and ranking.
    {provider:'iNaturalist',kind:'photo',query:primary,find:()=>inaturalist(primary,profile,tools,options)},
    ...[primary,...secondary.slice(0,2)].map(query =>
      ({provider:'Openverse',kind:'photo',query,find:()=>openverse(query,profile,tools,options)})),
    ...formats.map(kind=>({provider:'NASA Image and Video Library',kind,query:primary,
      find:()=>nasa(primary,kind,profile,tools,options)})),
    ...(pexelsKey ? formats.map(kind=>({provider:'Pexels',kind,query:primary,
      find:()=>pexels(primary,kind,pexelsKey,profile,tools,options)})) : []),
    ...(pixabayKey ? formats.map(kind=>({provider:'Pixabay',kind,query:primary,
      find:()=>pixabay(primary,kind,pixabayKey,profile,tools,options)})) : []),
  ].filter(job=>job.query);
  const execute = async ({provider,kind,query,find})=>{
    try {
      return {provider,kind,query,assets:await find(),state:'searched'};
    } catch {
      return {provider,kind,query,assets:[],state:'unavailable'};
    }
  };
  const collectCommons = async ()=>{
    const results = [];
    for(const job of commonsJobs){
      if(discoveryDeadline.aborted)break;
      if(job.query&&!results.some(row=>row.kind===job.kind&&row.query===job.query)){
        results.push(await execute(job));
      }
    }
    return results;
  };
  // Wildlife photos: the research-grade iNaturalist job runs to completion
  // before any Wikimedia Commons request is issued; Commons and the other
  // catalogs then supply the fallback pool, and the qualifies() bonus ranks
  // iNaturalist wild observations ahead of that pool in validation order.
  let wikimedia;
  let independent;
  if(profile.wildlife) {
    const inatJob=jobs.find(job=>job.provider==='iNaturalist');
    const otherJobs=jobs.filter(job=>job!==inatJob);
    const inatRows=inatJob?[await execute(inatJob)]:[];
    [wikimedia,independent]=await Promise.all([collectCommons(),Promise.all(otherJobs.map(execute))]);
    independent=[...inatRows,...independent];
  } else {
    [wikimedia,independent]=await Promise.all([collectCommons(),Promise.all(jobs.map(execute))]);
  }
  const found=profile.wildlife?[...independent,...wikimedia]:[...wikimedia,...independent];
  const photos = rank(found.filter(entry=>entry.kind==='photo').flatMap(entry=>entry.assets)).slice(0,12);
  const clips = rank(found.filter(entry=>entry.kind==='clip').flatMap(entry=>entry.assets)).slice(0,3);
  const verifyClip=async ()=>{
    for(const candidate of clips){
      const verified=await tools.validate([candidate],'clip',1);
      if(verified.length)return verified;
    }
    return [];
  };
  const [verifiedPhotos,verifiedClips] = await Promise.all([
    tools.validate(photos,'photo',4),verifyClip(),
  ]);
  const checked={photo:new Set(photos.map(item=>item.mediaUrl)),clip:new Set(clips.map(item=>item.mediaUrl))};
  const verified={
    photo:new Set(verifiedPhotos.map(item=>item.mediaUrl)),
    clip:new Set(verifiedClips.map(item=>item.mediaUrl)),
  };
  const exhausted={photo:verifiedPhotos.length<4,clip:verifiedClips.length===0};
  return {photos:verifiedPhotos,clips:verifiedClips,
    discovery:found.map(({provider,kind,query,assets,state})=>{
      const hits=new Set(assets.filter(item=>verified[kind].has(item.mediaUrl)).map(item=>item.mediaUrl));
      // A result outside the bounded validation set has no measured outcome.
      const complete=state==='searched' && (!assets.length ||
        (exhausted[kind] && assets.every(item=>checked[kind].has(item.mediaUrl))));
      return {provider,kind,query,possibleMatches:assets.length,state,verifiedMatches:hits.size||(complete?0:null)};
    }),
  };
}

