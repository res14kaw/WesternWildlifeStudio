import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {clipPresentation,discoverUniversalVisuals,requiresMaleDeerMedia} from './universal-visuals.mjs';
import {broadcastVisualRejection} from './visual-quality.mjs';
import {discoverUniversalAudio} from './universal-audio.mjs';
import {isMissingSource,productionChoice,sourceMatchError,UNIVERSAL_STUDIO} from './production-mode.mjs';
import {illustrationArtwork} from './local-illustration.mjs';
import {generateGeminiSceneArtwork} from './gemini-scene-art.mjs';
import {configuredLocalComfyUI} from './local-comfyui.mjs';
import {clipWindow} from '../video/subject-media.mjs';
import {synchronizedFieldSource} from './synchronized-field.mjs';
import {fieldGuideFor} from './field-guide.mjs';

const exec = promisify(execFile);
// Compliant Wikimedia identity: every wikimedia.org request (Commons API,
// upload.wikimedia.org media and Wikipedia PageImages) sends this exact
// User-Agent identifying the desktop wildlife pipeline and its contact.
export const WIKIMEDIA_USER_AGENT = 'WildCallsOfNorthAmericaStudio/1.5.22 (Desktop Wildlife Pipeline; contact@wildcalls.local)';
export const WIKIMEDIA_THROTTLE_MS = 500;
const userAgent = WIKIMEDIA_USER_AGENT;
export const isWikimediaHost = (hostname) => /(^|\.)wikimedia\.org$/i.test(String(hostname??'')) || /(^|\.)wikipedia\.org$/i.test(String(hostname??''));
// Sequential gate for Wikimedia: requests start one at a time, spaced at
// least 500ms apart, so parallel candidate validation can never burst the
// Commons API into HTTP 429 responses.
let wikimediaChain = Promise.resolve();
let wikimediaLastStartedAt = 0;
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || !(ms > 0)) { resolve(); return; }
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); resolve(); };
    signal?.addEventListener?.('abort', onAbort, {once: true});
  });
}
async function waitForWikimediaSlot(signal) {
  const run = async () => {
    const wait = wikimediaLastStartedAt + WIKIMEDIA_THROTTLE_MS - Date.now();
    if (wait > 0) await sleep(wait, signal);
    wikimediaLastStartedAt = Date.now();
  };
  const queued = wikimediaChain.then(run, run);
  wikimediaChain = queued.catch(() => {});
  await queued;
}
function wikimediaBackoffMs(response, attempt) {
  const retryAfter = response?.headers?.get?.('retry-after');
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(5000, Math.max(WIKIMEDIA_THROTTLE_MS, seconds * 1000));
  const date = retryAfter ? Date.parse(retryAfter) : NaN;
  if (Number.isFinite(date)) return Math.min(5000, Math.max(WIKIMEDIA_THROTTLE_MS, date - Date.now()));
  return Math.min(5000, WIKIMEDIA_THROTTLE_MS * (2 ** attempt));
}
// Every external API (metadata/search) fetch is guarded by an 8-second
// timeout: a slow provider times out as a typed, catchable provider failure
// and the remaining keyless fallbacks carry on — it never aborts production.
export const EXTERNAL_API_TIMEOUT_MS = 8000;
const maxMediaBytes = 24 * 1024 * 1024;
const maxArchiveVisualBytes = 64 * 1024 * 1024;
const maxClipSeconds = 60;
const yellowstone = 'https://www.nps.gov/yell/learn/photosmultimedia/';
const npsRights = yellowstone + 'soundlibrary.htm';
const npsGallery = 'https://www.nps.gov/subjects/sound/';
const npsMedia = 'https://www.nps.gov/nps-audiovideo/legacy/mp3/';
const westernStates = /\b(alaska|arizona|california|colorado|idaho|montana|nevada|new mexico|oregon|utah|washington|wyoming)\b/i;
const westernPostal = /,\s*(AK|AZ|CA|CO|ID|MT|NV|NM|OR|UT|WA|WY)(?:\s+\d{5}(?:-\d{4})?)?,\s*US(?:A)?\s*$/i;
const nonWild = /\b(generat(?:ive|ed)|artificial intelligence|midjourney|dall.e|stable diffusion|illustration|drawing|painting|sculpture|taxidermy|logo|poster|captive|aviary|zoo|specimen|museum|collage|spectrogram|distribution map)\b/i;

const nonFieldAudio = /\b(pronunciations?|spoken (?:word|english|wikipedia|article)|audio versions? of wikipedia|wiktionary|lingua libre|audio files of languages|podcasts?|interviews?|dramatic sound effects?|text.to.speech|background music|animal imitations?)\b/i;
const evidenceOfWildlifeAudio = /\b(vocalizations?|field recordings?|xeno.canto|wildlife sounds|animal sounds?|songs?|calls?|calling|screeches|hoots|howls?|bugles?|bugling|chatter|growls?|soundscape|moos?|mooing|lowing|bellows?|bellowing|neigh\w*|whinn\w*|bleat\w*|baa\w*|crow\w*|crowing|quack\w*|honk\w*|cluck\w*|oink\w*|croak\w*|chirp\w*|chitter\w*|gobbl\w*|snort\w*|grunt\w*|roar\w*|bark\w*|yip\w*|yelp\w*)\b/i;

function publicDomain(source, mediaUrl, credit, location, extra = {}) {
  return {provider: 'National Park Service', source, mediaUrl, credit, location, license: 'Public domain', licenseUrl: npsRights, ...extra};
}

const noncommercialBaldEagleHash = '048bac8d4534bed4dc7111e2a9a266bce5f6e7cce7cfaf1afba9ae83c32aad2e';
// The Yellowstone page does not list the track license. Its source catalog identifies it as CC BY-NC 4.0.
export function isNoncommercialBaldEagleTrack(asset) {
  return [asset?.sha256,asset?.expectedHash].includes(noncommercialBaldEagleHash)||
    /(?:YELLBAEA20160912T07ms|Yellowstone[_ ]sound[_ ]library[_ ]-[_ ]Bald[_ ]Eagle[_ ]-[_ ]002)\.mp3(?:\?|$)/i.test(asset?.mediaUrl??'');
}
const eaglePhotoPage = 'https://www.fws.gov/media/bald-eagle';
const eaglePhoto = publicDomain(eaglePhotoPage,
  'https://www.fws.gov/sites/default/files/2021-07/Peter%20Pearsall%20%2810%29.jpg',
  'Peter Pearsall / U.S. Fish and Wildlife Service', '', {
    provider: 'U.S. Fish and Wildlife Service', licenseUrl: eaglePhotoPage, focusX: 0.36, focusY: 0.43,
    expectedHash: '26bba186299fe9d03ef4d22cd15a5ef66c581e213e37049e8de6fd7e99606a6f',
  });

const amberWind = publicDomain(yellowstone + 'sounds-soundscapes.htm',
  npsMedia + 'imr/avElement/yell-040201LowerGeyserBasinWindInTreesBinaural01011.mp3',
  'Peter Comley / National Park Service', 'Lower Geyser Basin, Yellowstone National Park', {
    label: 'Wind blowing through trees',
  });
const geyserStream = publicDomain(yellowstone + 'sounds-soundscapes.htm',
  npsMedia + 'imr/avElement/yell-030401GeyserHillStreamOffBoardwalkBackgroundGeyserRumblesAndWindBinaural0101.mp3',
  'Peter Comley / National Park Service', 'Geyser Hill, Yellowstone National Park', {
    label: 'Trickling water and distant steam',
  });

const galleryCall = (page, file, location, extra) => publicDomain(
  npsGallery + page, npsMedia + 'nri/avElement/' + file,
  'National Park Service', location, {licenseUrl: npsGallery + 'gallery.htm', ...extra});
const yellowstoneCall = (page, file, credit, label, extra) => publicDomain(
  yellowstone + page, npsMedia + 'imr/avElement/' + file, credit, 'Yellowstone National Park',
  {label, ...extra});
const hummingbird = 'archilochus colubris';
const ohioHummingbirdPhotos = [{
  provider: 'iNaturalist', source: 'https://www.inaturalist.org/photos/721578831',
  observation: 'https://www.inaturalist.org/observations/393660380',
  mediaUrl: 'https://inaturalist-open-data.s3.amazonaws.com/photos/721578831/original.jpg',
  credit: 'David Goldstein', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  location: 'Centerville, Ohio, United States', label: 'Wild ruby-throated hummingbird at a flower',
  expectedHash: '43231232ab7918c20e9b8c27a2d013e87ec83827dff9c995551f75b044dcc45c',
  focusX: 0.43, focusY: 0.49, priority: 25, group: 'inat-393660380',
}, {
  provider: 'iNaturalist', source: 'https://www.inaturalist.org/photos/738069113',
  observation: 'https://www.inaturalist.org/observations/402073486',
  mediaUrl: 'https://inaturalist-open-data.s3.amazonaws.com/photos/738069113/original.jpg',
  credit: 'Adam Jackson', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  location: 'North Ridgeville, Ohio, United States', label: 'Perched ruby-throated hummingbird',
  expectedHash: '4675842ade66b10c1af6467d5e558cad250b3177640875576e24b4b4dfb2525d',
  focusX: 0.63, focusY: 0.51, priority: 19, group: 'inat-402073486',
}, {
  provider: 'iNaturalist', source: 'https://www.inaturalist.org/photos/740124768',
  observation: 'https://www.inaturalist.org/observations/403134003',
  mediaUrl: 'https://inaturalist-open-data.s3.amazonaws.com/photos/740124768/original.jpg',
  credit: 'toad-wife', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  location: 'Kent, Ohio, United States', label: 'Wild ruby-throated hummingbird hovering near flowers',
  expectedHash: '6c1ee212f124bc673e70a22a7ba3f2ee164ce311c182849c2f6bd1413dcc2435',
  focusX: 0.34, focusY: 0.55, priority: 17, group: 'inat-403134003',
}];
const hummingbirdCall = {
  provider: 'iNaturalist',
  source: 'https://www.inaturalist.org/observations/180372055',
  mediaUrl: 'https://static.inaturalist.org/sounds/800706.wav?1693100196',
  credit: 'Ken Kneidel', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  location: 'Charlotte, North Carolina, United States',
  label: 'Ruby-throated hummingbird chitters',
  notes: 'Recordist identifies a chitter at 1–2 seconds and another near 12 seconds.',
  expectedHash: '74fac803646982dffbe6e4543c96f25972d06a02beb88e7d508ce96aa996495d',
  offset: 0.90, priority: 23, group: 'inat-180372055',
};
const rubyCC0Call = {
  provider: 'National Park Service via Wikimedia Commons',
  source: 'https://commons.wikimedia.org/wiki/File:Archilochus_colubris.ogg',
  mediaUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/44/Archilochus_colubris.ogg',
  credit: 'National Park Service (individual recordist unlisted)',
  license: 'Public domain', licenseUrl: 'https://commons.wikimedia.org/wiki/File:Archilochus_colubris.ogg',
  location: '', label: 'Ruby-throated hummingbird call', priority: 2,
};
const forestWind = {
  provider: 'BigSoundBank', source: 'https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html',
  mediaUrl: 'https://bigsoundbank.com/UPLOAD/mp3/0904.mp3',
  credit: 'Joseph Sardin / BigSoundBank', location: 'Rambouillet forest, France',
  label: 'Wind in the trees', license: 'CC0 1.0', licenseUrl: 'https://bigsoundbank.com/licenses.html',
};


const curatedCalls = new Map([
  [hummingbird, hummingbirdCall],
  ['ursus arctos horribilis', yellowstoneCall('grizzlysounds.htm', 'yell-YELLgrizzlyC20160626SM303143.mp3',
    'Jennifer Jerrett / NPS & MSU Acoustic Atlas', 'Grizzly bear roars near a carcass')],
  ['ursus arctos', yellowstoneCall('grizzlysounds.htm', 'yell-YELLgrizzlyC20160626SM303143.mp3',
    'Jennifer Jerrett / NPS & MSU Acoustic Atlas', 'Grizzly bear roars near a carcass')],
  ['canis lupus', galleryCall('sounds-wolf.htm', 'nri-WolfDENA.mp3', 'Denali National Park, Alaska', {
    offset: 0.13, excerptDuration: 8.21, label: 'Wolf howling', expectedHash: 'bfc073e6226f2a21a87567b898c5e5674a53284353128da0d1e0f69b97e8b62f',
  })],
  ['canis latrans', galleryCall('sounds-coyotes.htm', 'nri-CoyotesMOJA.mp3', 'Mojave National Preserve, California', {
    offset: 0.03, excerptDuration: 9.72, label: 'Coyotes yipping and howling', expectedHash: '69bfee365fa27be7e945ad667dbb91dfa85e3730e304d6412e07c9fd87b9038b',
  })],
  ['cervus canadensis', yellowstoneCall('sounds-elk.htm', 'yell-YELLElkChorus150922T04ms01.mp3',
    'Jennifer Jerrett / NPS & MSU Acoustic Atlas', 'Elk bugling chorus')],
  ['bison bison', yellowstoneCall('sounds-bison.htm', 'YELL-BisonRut-JenniferJerrett.mp3',
    'Jennifer Jerrett / NPS & MSU Acoustic Atlas', 'Bison rut bellows')],
  ['ovis canadensis', galleryCall('sounds-bighorn-ram.htm', 'nri-BighornSheepRammingHeadsZION.mp3',
    'Zion National Park, Utah', {label: 'Bighorn sheep rams clashing horns; field sound, not vocalization'})],
  ['falco peregrinus', galleryCall('sounds-peregrine-raven_bryce.htm', 'nri-PeregrineandRaven.mp3',
    'Bryce Canyon National Park, Utah', {label: 'Peregrine falcon and raven calls in the same field recording'})],
]);

function plain(value) {
  return String(value ?? '').replace(/<[^>]+>/g, ' ')
    .replace(/&(?:amp|quot|apos|nbsp|lt|gt|#\d+|#x[\da-f]+);/gi, (entity) => {
      const entities = {'&amp;': '&', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ', '&lt;': '<', '&gt;': '>'};
      const code = entity[2]?.toLowerCase() === 'x' ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
      return entities[entity.toLowerCase()] ?? (code >= 32 && code < 0x10ffff ? String.fromCodePoint(code) : ' ');
    }).replace(/\s+/g, ' ').trim().slice(0, 700);
}

function folded(value) {
  return plain(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function contains(haystack, needle) {
  return (' ' + folded(haystack) + ' ').includes(' ' + folded(needle) + ' ');
}

// Strict real-animal photo gate: reject any image whose title, description
// or categories match these pet/human/fake terms. Keep in sync with
// PET_OR_FAKE_PHOTO_TERMS in wildlife.mjs and universal-visuals.mjs.
export const PET_OR_FAKE_PHOTO_TERMS = Object.freeze([
  'dog', 'puppy', 'canis lupus familiaris', 'pet', 'life jacket', 'lifejacket', 'vest',
  'collar', 'leash', 'costume', 'plush', 'toy', 'statue', 'sculpture', 'drawing',
  'illustration', 'logo', 'indoor',
]);
export const petOrFakePhotoPattern = /\b(?:dogs?|pupp(?:y|ies)|canis lupus familiaris|pets?|life jackets?|lifejackets?|vests?|collars?|leash(?:es)?|costumes?|plush|toys?|statues?|sculptures?|drawings?|illustrations?|logos?|indoors?)\b/i;
export function hasPetOrFakePhotoTerms(value) {
  return petOrFakePhotoPattern.test(folded(value));
}
// Exact common/wild photo names per scientific name: 'gray wolf' /
// 'timber wolf' first — never a bare genus word ('lupus') alone, which also
// matches domestic-dog imagery. The full binomial stays last as a catalog key.
export const WILD_PHOTO_NAME_ALIASES = Object.freeze({
  'canis lupus': Object.freeze(['gray wolf', 'timber wolf', 'grey wolf', 'gray wolves', 'timber wolves', 'grey wolves']),
  'canis latrans': Object.freeze(['coyote']),
});
const isExactWildWolfName = (value) => /^(?:gray|grey|timber) wolves?$/.test(folded(value));
const isBareWolfName = (value) => ['lupus', 'wolf', 'wolves', 'canis lupus'].includes(folded(value));
export function wildPhotoSearchNames(species) {
  if (!species) return [];
  if (typeof species === 'string') {
    const subject = species.trim();
    const key = folded(subject);
    if (key === 'lupus' || key === 'canis lupus' || key === 'wolf' || key === 'wolves' ||
        key.startsWith('gray wolf') || key.startsWith('grey wolf') || key.startsWith('timber wolf') ||
        key.startsWith('gray wolves') || key.startsWith('grey wolves') || key.startsWith('timber wolves')) {
      return [...WILD_PHOTO_NAME_ALIASES['canis lupus']];
    }
    return subject ? [subject] : [];
  }
  const common = String(species.common ?? '').trim();
  const scientific = String(species.scientific ?? '').trim();
  // A wolf subject is recognised by its binomial or by a bare/inexact common
  // name ('Lupus', 'Wolf'): in every such case only the exact wild names may
  // be used as photo search terms — never the bare common name itself, which
  // as a Commons query also matches domestic-dog imagery.
  const wolfAliases = folded(scientific) === 'canis lupus' || isBareWolfName(common) || isExactWildWolfName(common)
    ? WILD_PHOTO_NAME_ALIASES['canis lupus'] : null;
  const aliases = wolfAliases ?? WILD_PHOTO_NAME_ALIASES[folded(scientific)] ?? [];
  const terms = (Array.isArray(species.terms) ? species.terms : [])
    .filter((term) => term && folded(term) !== 'lupus' &&
      !(wolfAliases && (folded(term) === 'wolf' || folded(term) === 'wolves')));
  const seen = new Map();
  const ordered = wolfAliases
    ? [isExactWildWolfName(common) ? common : '', ...aliases, ...terms, scientific]
    : [common, ...aliases, ...terms, scientific];
  for (const value of ordered) {
    const name = String(value ?? '').trim();
    if (name && folded(name) !== 'lupus') seen.set(folded(name), name);
  }
  return [...seen.values()];
}

// Signature call phrases per taxon: the aliases real Commons/Archive
// contributors actually title their files with ('cattle mooing', 'cow
// lowing'), so an animal brief finds its recording even when no file is
// titled with the scientific name.
export const SPECIES_CALL_ALIASES = Object.freeze({
  'bos taurus': Object.freeze(['cattle mooing', 'cow lowing', 'cow mooing', 'cattle lowing', 'cow calls']),
  'bison bison': Object.freeze(['bison bellowing', 'buffalo bellowing', 'bison grunting']),
  'cervus canadensis': Object.freeze(['elk bugling', 'wapiti bugling', 'elk bugle']),
  'canis lupus': Object.freeze(['wolf howling', 'wolves howling', 'wolf howl']),
  'canis latrans': Object.freeze(['coyote yipping', 'coyotes howling', 'coyote howling']),
  'equus caballus': Object.freeze(['horse neighing', 'horse whinnying', 'mare neighing']),
  'ovis aries': Object.freeze(['sheep bleating', 'lamb bleating', 'ewe calling']),
  'gallus gallus': Object.freeze(['rooster crowing', 'rooster crow', 'chicken crowing']),
  'bubo virginianus': Object.freeze(['great horned owl hooting', 'owl hooting']),
  'lithobates catesbeianus': Object.freeze(['bullfrog croaking', 'bullfrog calls']),
  'gryllus campestris': Object.freeze(['field cricket chirping', 'cricket chirping']),
  'branta canadensis': Object.freeze(['canada goose honking', 'geese honking']),
  'anas platyrhynchos': Object.freeze(['mallard quacking', 'duck quacking']),
  'meleagris gallopavo': Object.freeze(['wild turkey gobbling', 'turkey gobble']),
  'alces alces': Object.freeze(['moose grunting', 'moose calling']),
  'ursus arctos': Object.freeze(['grizzly bear sounds', 'brown bear vocalizations']),
  'ursus arctos horribilis': Object.freeze(['grizzly bear sounds', 'brown bear vocalizations']),
});

export function speciesSearchAliases(species) {
  if (!species) return [];
  if (typeof species === 'string') {
    const subject = species.trim();
    return [...new Set([subject, subject + ' calls', subject + ' sounds', subject + ' field recording'].filter(Boolean))];
  }
  const common = String(species.common ?? '').trim();
  const scientific = String(species.scientific ?? '').trim();
  const callAliases = SPECIES_CALL_ALIASES[folded(scientific)] ?? [];
  const shortCommon = common.replace(/^Domestic\s+/i, '').trim();
  return [...new Set([
    scientific, common,
    ...(Array.isArray(species.terms) ? species.terms : []),
    ...callAliases,
    ...(shortCommon && shortCommon !== common ? [shortCommon] : []),
    ...(common ? [common + ' calls', common + ' sounds', common + ' vocalizations'] : []),
  ].map((value) => String(value ?? '').trim()).filter(Boolean))];
}

export function speciesCallAliases(species) {
  if (!species || typeof species !== 'object') return [];
  return SPECIES_CALL_ALIASES[folded(species.scientific)] ?? [];
}

function hasIdentity(value, species) {
  if (!species) return false;
  if (typeof species === 'string') return contains(value, species);
  return contains(value, species.scientific) || contains(value, species.common) ||
    (Array.isArray(species.terms) ? species.terms : []).some((term) => term && folded(term) !== 'lupus' && contains(value, term)) ||
    wildPhotoSearchNames(species).some((alias) => contains(value, alias)) ||
    speciesCallAliases(species).some((alias) => contains(value, alias));
}

function sameScientific(actual, requested) {
  const actualName = folded(actual);
  const requestedName = folded(requested);
  return actualName === requestedName || actualName.startsWith(requestedName + ' ');
}

const statePairs = 'AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming'.split('|').map((item) => item.split(':'));
const us = /(?:^|[,\s])(?:US|USA|United States(?: of America)?)$/i;
const scopeCategories = /^(?:Western (?:USA|United States|U\.S\.)|North America|Midwest(?: USA)?|Pacific Northwest|Southwest(?: USA)?|Northeast(?: USA)?|Southeast(?: USA)?|Worldwide|Global)$/i;
const provenanceVersion = 5;

function scopeFor(project) {
  const requested = project.location ?? {};
  const label = plain(requested.label);
  const state = plain(requested.state);
  const country = plain(requested.country);
  const region = plain(requested.region);
  const [stateCode, stateName] = statePairs.find(([code, name]) => [label, state].some((item) => /^United States(?: of America)?$|^USA$|^US$/i.test(country) && folded(item) === folded(code) || folded(item) === folded(name))) ?? [];
  return {label, state: stateName ?? state, stateCode, country, region, habitat: plain(requested.habitat ?? project.species.habitat),
    vibe: plain(typeof project.vibe === 'string' ? project.vibe : project.vibe?.label),
    requested: Boolean(requested.requested ?? label), placeId: stateName === 'Ohio' ? 31 : undefined};
}

function citeObservationPlace(value, concealed = false) {
  const place = plain(value);
  if (concealed || !place) return '';
  // Drop precise street addresses from public credit strings. Keep the source observation as evidence.
  return place.split(',').map((part) => part.trim())
    .filter((part) => !/^(?:\d{1,6}\s+\D|[A-Z]{2}\d{2}\+[A-Z0-9]{3,}|-?\d{1,3}\.\d+)$/i.test(part) &&
      !/\s+(?:st|street|rd|road|avenue|ave|lane|ln|drive|dr|ct|court|boulevard|blvd)\.?$/i.test(part))
    .map((part) => part.replace(/^(?:(?:US-)?([A-Z]{2}))\s+\d{5}(?:-\d{4})?$/, '$1')).join(', ');
}

function placeScore(asset, scope) {
  if (!asset.location || !scope.requested) return 0;
  const place = asset.location;
  const namedArea = scope.label && !scopeCategories.test(scope.label) && folded(scope.label) !== folded(scope.state)
    && folded(scope.label) !== folded(scope.country) ? scope.label : '';
  const city = namedArea.split(',')[0].trim();
  if (city && city.length > 3 && contains(place, city)) return 130;
  if (scope.state && contains(place, scope.state)) return 100;
  if (scope.stateCode) {
    const postal = new RegExp('(?:^|,\\s*|\\bUS-)' + scope.stateCode + '(?:[\\s,]|$)', 'i');
    if (postal.test(place) && (us.test(place) || /,\s*[a-z]{2}$/i.test(place))) return 100;
  }
  if (scope.country && (contains(place, scope.country) || (/^United States(?: of America)?$|^US$|^USA$/i.test(scope.country) && us.test(place)))) return 25;
  return 0;
}

function describeProvenance(asset, scope) {
  const {location = ''} = asset;
  if (!scope.requested) return asset;
  const score = placeScore(asset, scope);
  const countryOnly = !scope.state && (folded(scope.label) === folded(scope.country) ||
    /^United States(?: of America)?$|^US$|^USA$/i.test(scope.label) && countryCode(scope) === 'US');
  const locationMatch = score >= 100 || score >= 25 && countryOnly ? 'requested-area'
    : !location ? 'location-undocumented' : 'separate-source-location';
  return {...asset, requestedLocation: scope.label || scope.state || scope.country, locationMatch};
}

async function resolveINatPlace(scope) {
  if (scope.placeId) return scope.placeId;
  if (!scope.requested || scopeCategories.test(scope.label) && !scope.state) return null;
  const name = scope.state || scope.label || scope.country;
  if (!name || name.length < 3) return null;
  try {
    const data = await json('https://api.inaturalist.org/v1/places/autocomplete', {q: name, per_page: 12}, {attempts: 1});
    const options = (data.results ?? []).filter((candidate) => folded(candidate.name) === folded(name) &&
      (!scope.stateCode || candidate.admin_level === 10 && /,\s*US$/i.test(candidate.display_name)));
    return options.length === 1 ? options[0].id : null;
  } catch {
    return null;
  }
}

function countryCode(scope) {
  const name = folded(scope.country);
  if (!name) return null;
  const known = {
    'united states': 'US', 'united states of america': 'US', usa: 'US', 'united kingdom': 'GB',
    uk: 'GB', britain: 'GB', canada: 'CA', mexico: 'MX', 'costa rica': 'CR', brazil: 'BR',
    peru: 'PE', colombia: 'CO', ecuador: 'EC', argentina: 'AR', australia: 'AU', 'new zealand': 'NZ',
    india: 'IN', japan: 'JP', indonesia: 'ID', china: 'CN', france: 'FR', germany: 'DE',
    kenya: 'KE', 'south africa': 'ZA', tanzania: 'TZ',
  };
  return known[name] ?? (/^[A-Z]{2}$/.test(scope.country) ? scope.country : null);
}


function openLicense(input) {
  const value = String(input ?? '').toLowerCase().replace(/\/$/, '');
  const creative = value.match(/^(?:https?:\/\/)?(?:www\.)?creativecommons\.org\/licenses\/(by(?:-sa)?)\/(1\.0|2\.0|2\.5|3\.0|4\.0)(\/[a-z-]+)?(?:\/deed(?:\.[a-z-]+)?)?$/);
  if (creative) {
    const [,code, version, jurisdiction = ''] = creative;
    return {
      license: 'CC ' + code.toUpperCase() + ' ' + version + jurisdiction.toUpperCase().replace('/', ' '),
      licenseUrl: 'https://creativecommons.org/licenses/' + code + '/' + version + jurisdiction + '/',
      shareAlike: code === 'by-sa',
    };
  }
  if (/^(cc0(?: 1\.0)?|(?:https?:\/\/)?(?:www\.)?creativecommons\.org\/publicdomain\/zero\/1\.0(?:\/deed(?:\.[a-z-]+)?)?)$/.test(value)) {
    return {license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'};
  }
  if (/^(?:https?:\/\/)?creativecommons\.org\/publicdomain\/mark\/1\.0(?:\/deed(?:\.[a-z-]+)?)?$/.test(value)) {
    return {license: 'Public Domain Mark 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/'};
  }
  return null;
}

function iNaturalistLicense(code) {
  if (code === 'cc0') return openLicense('cc0');
  if (code === 'cc-by' || code === 'cc-by-sa') {
    return openLicense('https://creativecommons.org/licenses/' + code.slice(3) + '/4.0/');
  }
  return null;
}

function searchUrl(base, search) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
  return url;
}

function trustedMedia(value) {
  let url;
  try { url = new URL(value); }
  catch { return false; }
  if (url.username || url.password || url.protocol !== 'https:' || url.port) return false;
  if (url.hostname==='journals.plos.org') {
    return url.pathname==='/plosone/article/file' && url.searchParams.get('type')==='supplementary' &&
      url.searchParams.get('id')==='10.1371/journal.pone.0144197.s001';
  }
  if(url.hostname==='oceanexplorer.noaa.gov')return url.pathname==='/wp-content/uploads/2022/07/ex2205-dive02-jelly-1280x720-1.mp4'&&!url.search;
  if (url.hostname==='corpus-prod.f505aadad1e46610c8f8563037eb3c4b.r2.cloudflarestorage.com') {
    // PLOS's signed redirect for the checksum-verified S1 recording.
    return url.pathname==='/10.1371/journal.pone.0144197/1/pone.0144197.s001.wav';
  }
  if (['cdn.stocksnap.io','live.staticflickr.com','images-assets.nasa.gov'].includes(url.hostname) ||
      /^prod-[1-9][0-9]{0,3}\.storage\.jamendo\.com$/.test(url.hostname)) return true;
  return /^(?:(?:[a-z0-9-]+\.)*(?:wikimedia\.org|nps\.gov|fws\.gov|inaturalist\.org|inaturalist\.ca|gbif\.org|archive\.org|xeno-canto\.org|freesound\.org|bigsoundbank\.com|pexels\.com|pixabay\.com)|inaturalist-open-data\.s3(?:[.-]us-east-1)?\.amazonaws\.com|inaturalist-open-data\.s3\.amazonaws\.com)$/.test(url.hostname);
}

async function request(value, {media = false, headers = {}, attempts = 2, deadline, mediaTimeout = 12000, apiTimeout = EXTERNAL_API_TIMEOUT_MS} = {}) {
  const requested = new URL(value);
  const origin = requested.origin;
  let status;
  let providerReason='network error';
  const attemptTimeout = media ? mediaTimeout : Math.min(apiTimeout, EXTERNAL_API_TIMEOUT_MS);
  for (let attempt = 0; attempt < attempts; attempt++) {
    let url = requested;
    let rateLimitRetries = 0;
    try {
      for (let redirects = 0; redirects < 4; redirects++) {
        if ((!media && url.origin !== origin) || (media && !trustedMedia(url))) {
          providerReason='redirect rejected';
          break;
        }
        const wikimedia = isWikimediaHost(url.hostname) || isWikimediaHost(requested.hostname);
        if (wikimedia && !deadline?.aborted) await waitForWikimediaSlot(deadline);
        // Wikimedia requests always send the compliant pipeline User-Agent,
        // whatever a caller-supplied header map contains.
        const requestHeaders = {...headers};
        for (const key of Object.keys(requestHeaders)) if (key.toLowerCase() === 'user-agent') delete requestHeaders[key];
        requestHeaders['user-agent'] = wikimedia ? WIKIMEDIA_USER_AGENT : userAgent;
        const response = await fetch(url, {
          headers: requestHeaders,
          redirect: 'manual',
          signal: deadline ? AbortSignal.any([deadline, AbortSignal.timeout(attemptTimeout)]) : AbortSignal.timeout(attemptTimeout),
        });
        status = response.status;
        if (status >= 300 && status < 400 && response.headers.has('location')) {
          if(redirects===3)providerReason='redirect rejected';
          url = new URL(response.headers.get('location'), url);
          await response.body?.cancel();
          continue;
        }
        if (response.ok) return response;
        // HTTP 429 from Wikimedia: back off (Retry-After aware, capped) and
        // retry the same request through the sequential throttle instead of
        // failing the provider outright.
        if (status === 429 && wikimedia && rateLimitRetries < 2 && !deadline?.aborted) {
          const backoff = wikimediaBackoffMs(response, rateLimitRetries);
          rateLimitRetries++;
          await response.body?.cancel();
          await sleep(backoff, deadline);
          url = requested;
          redirects = -1;
          continue;
        }
        await response.body?.cancel();
        if (status === 429 || status < 500) break;
        throw new Error('Transient provider response');
      }
      break;
    } catch(error) {
      if(error.name==='TimeoutError'||error.name==='AbortError') providerReason='timed out';
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  const failure=status>=400?'HTTP '+status:providerReason;
  throw Object.assign(new Error('Provider '+requested.hostname+' unavailable ('+failure+')'),
    {providerStatus:status,providerReason,providerFailure:requested.hostname+' '+failure});
}

async function json(base, params, options) {
  try {
    const response=await request(searchUrl(base, params), {attempts:1, apiTimeout:EXTERNAL_API_TIMEOUT_MS, ...options});
    try { return await response.json(); }
    catch(error) {
      if(!(error instanceof SyntaxError)) throw error;
      throw Object.assign(new Error('Provider '+new URL(base).hostname+' returned invalid JSON'),{providerReason:'invalid API response'});
    }
  } catch(error) {
    // 8-second timeout guard: normalize aborts so callers can record the
    // provider as timed out and move to the next keyless fallback.
    if(error?.name==='TimeoutError'||error?.name==='AbortError') {
      error.providerReason='timed out';
      error.providerFailure=new URL(base).hostname+' timed out';
    }
    throw error;
  }
}

// Guarded JSON fetch handed to the universal catalogs (Openverse, Commons,
// iNaturalist, NASA, Pexels, Pixabay, Internet Archive...): one 8-second
// attempt, caller deadlines still win when shorter via AbortSignal.any.
export async function fetchJsonWithTimeout(base, params, options={}) {
  try {
    return await json(base, params, {attempts:1, apiTimeout:EXTERNAL_API_TIMEOUT_MS, ...options});
  } catch(error) {
    if(error?.name==='TimeoutError'||error?.name==='AbortError') {
      throw Object.assign(new Error('Provider '+new URL(base).hostname+' timed out after 8 seconds'),
        {providerReason:'timed out',providerFailure:new URL(base).hostname+' timed out'});
    }
    throw error;
  }
}

function commonsLocation(categories, description) {
  const fieldLocation = description.match(/\bLocation\s*:?\s+(.{3,170}?)(?:\s+(?:Country|Elevation|Date|Recordist|Bird seen|Playback used)(?:\s|:)|$)/i);
  if (fieldLocation) return plain(fieldLocation[1]);
  // Commons categories may name the species' range. Keep location unset unless source provides an explicit photographed place.
  const category = categories.split('|').find((value) => /\b(?:photographs|recordings) (?:taken |recorded )?(?:at|in|of) [a-z\s]+ national (?:park|monument)\b/i.test(value));
  return category ? plain(category.replace(/^.*\b(?:at|in|of) /i, '')) : '';
}

async function commonsSmallClips(candidates, options) {
  const direct = candidates.filter((item) => item.bytes <= maxMediaBytes);
  if (direct.length >= 2) return direct;
  const large = candidates.filter((item) => item.bytes > maxMediaBytes).slice(0, 3);
  if (!large.length) return direct;
  const data = await json('https://commons.wikimedia.org/w/api.php', {
    action: 'query', format: 'json', formatversion: 2, prop: 'videoinfo',
    viprop: 'derivatives', titles: large.map((item) => item.fileTitle).join('|'),
  }, options).catch(() => ({}));
  const alternatives = (data.query?.pages ?? []).flatMap((page) => {
    const source = large.find((item) => item.fileTitle === page.title);
    const allowed = page.videoinfo?.[0]?.derivatives?.filter((item) => item.width >= 1920 && item.height >= 1080 &&
      item.width * item.height <= 4096 * 2160 && /^video\/(?:mp4|webm|ogg)/.test(item.type) &&
      item.bandwidth >= 0 && trustedMedia(item.src)) ?? [];
    const variant = [...allowed].sort((a, b) => a.bandwidth - b.bandwidth)[0];
    return source && variant ? [{...source, mediaUrl: variant.src, notes: 'Provider-transcoded version of the credited real footage.'}] : [];
  });
  return [...direct, ...alternatives];
}


// Wikimedia Commons file-namespace (6) search across the reusable media
// extensions (.ogg/.wav/.mp3 audio, .jpg photographs, .webm footage),
// querying the scientific name first and then common/call aliases such as
// 'Bos taurus', 'cattle mooing' and 'cow lowing'. Queries run sequentially
// through the 500ms Wikimedia throttle in request().
const COMMONS_AUDIO_EXTENSIONS = /\.(?:ogg|oga|wav|mp3|flac|m4a|opus)$/i;
const COMMONS_PHOTO_EXTENSIONS = /\.(?:jpe?g|png|webp)$/i;
const COMMONS_CLIP_EXTENSIONS = /\.(?:mp4|webm|ogv|ogg)$/i;
function hasAllowedExtension(url, pattern) {
  try {
    const pathname = new URL(url).pathname;
    const extension = pathname.match(/\.[a-z0-9]+$/i)?.[0];
    return !extension || pattern.test(extension);
  } catch { return false; }
}
function commonsQueries(kind, species, ambience, character) {
  const format = kind === 'photo' ? 'bitmap' : kind === 'clip' ? 'video' : 'audio';
  if (ambience) return ['"' + character + '" filetype:audio'];
  const aliases = speciesSearchAliases(species);
  const picked = kind === 'call'
    ? [species?.scientific, species?.common, ...speciesCallAliases(species),
      ...(species?.common ? [species.common + ' calls'] : [])]
    : kind === 'photo' || kind === 'clip'
      ? wildPhotoSearchNames(species)
      : [species?.scientific, species?.common, ...(Array.isArray(species?.terms) ? species.terms.slice(0, 1) : [])];
  // Never send a bare 'lupus' to Commons: for the wolf the exact wild names
  // ('gray wolf', 'timber wolf', ...) head the list and the slice below keeps
  // the binomial (which also files the domestic dog) out of photo/clip queries.
  const ordered = [...new Set([...picked.filter(Boolean), ...aliases])]
    .filter((alias) => folded(alias) !== 'lupus').slice(0, kind === 'call' ? 6 : 3);
  return ordered.map((alias) => '"' + alias + '" filetype:' + format);
}

async function commons(kind, species, ambience = false, options) {
  const character = options?.ambienceType || 'forest wind';
  const queries = commonsQueries(kind, species, ambience, character);
  const candidates = [];
  const seenMedia = new Set();
  for (const [index, query] of queries.entries()) {
    let data;
    try {
      data = await json('https://commons.wikimedia.org/w/api.php', {
        action: 'query', format: 'json', formatversion: 2, generator: 'search', gsrsearch: query,
        gsrnamespace: 6, gsrlimit: 20, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata',
        iiextmetadatafilter: 'Artist|Credit|LicenseShortName|LicenseUrl|Categories|ImageDescription|Restrictions|ObjectName',
      }, options);
    } catch (error) {
      if (!candidates.length && index === 0) throw error;
      break;
    }
    for (const item of data.query?.pages ?? []) {
      const info = item.imageinfo?.[0];
      const metadata = info?.extmetadata;
      const categories = metadata?.Categories?.value ?? '';
      const label = plain(item.title?.replace(/^File:/, '').replace(/\.[^.]+$/, ''));
      const description = plain(metadata?.ImageDescription?.value);
      const identity = label + ' ' + categories + ' ' + description;
      const artist = plain(metadata?.Artist?.value || metadata?.Credit?.value);
      const license = openLicense(metadata?.LicenseUrl?.value);
      if (!license || !artist || nonWild.test(identity) || metadata?.Restrictions?.value) continue;
      // Strict real-animal visuals only: no pet/human/fake imagery slips in
      // through a title, category or description (e.g. a dog in a life jacket
      // filed under the species' scientific name).
      if ((kind === 'photo' || kind === 'clip') && hasPetOrFakePhotoTerms(identity)) continue;
      if (!ambience && !hasIdentity(identity, species)) continue;
      if (ambience && !matchesAmbience(identity, character)) continue;
      if (kind === 'photo' && (!highResolution(info.width, info.height) || !/^image\/(jpeg|png|webp)$/.test(info.mime) ||
          !hasAllowedExtension(info.url, COMMONS_PHOTO_EXTENSIONS))) continue;
      if (kind === 'clip' && (!highResolution(info.width, info.height) || !/^video\/(mp4|webm|ogg)$/.test(info.mime) ||
          !hasAllowedExtension(info.url, COMMONS_CLIP_EXTENSIONS))) continue;
      if (kind === 'call' && (!/^(audio\/|application\/ogg)/.test(info?.mime ?? '') ||
          !hasAllowedExtension(info.url, COMMONS_AUDIO_EXTENSIONS) ||
          nonFieldAudio.test(identity) || (!ambience && !evidenceOfWildlifeAudio.test(identity)))) continue;
      if (!info.url || seenMedia.has(info.url)) continue;
      seenMedia.add(info.url);
      candidates.push({
        ...license, credit: artist, label, source: info.descriptionurl,
        // Keep the full title/description/categories identity on the candidate
        // so the strict pet/fake gate in validateCandidates re-checks the same
        // metadata that was filtered here, even after caching.
        description, keywords: categories, categories,
        ...(kind === 'clip' ? {fileTitle: item.title, bytes: info.size} : {}),
        mediaUrl: info.url, provider: 'Wikimedia Commons',
        territory: westernStates.test(identity) ? 'western' : '', location: commonsLocation(categories, description),
      });
    }
    if (candidates.length >= 12) break;
  }
  return kind === 'clip' ? commonsSmallClips(candidates, options) : candidates;
}

function highResolution(width, height) {
  return Math.max(width, height) >= 1920 && Math.min(width, height) >= 1080;
}

async function iNaturalist(kind, species, scope = {}, placeId = null) {
  const isPhoto = kind === 'photo';
  const base = 'https://api.inaturalist.org/v1/observations';
  const data = await json(base, {
    taxon_name: species.scientific, quality_grade: 'research', captive: false,
    ...(isPhoto ? {photos: true, photo_license: 'cc0,cc-by,cc-by-sa'} : {sounds: true, sound_license: 'cc0,cc-by,cc-by-sa'}),
    ...(placeId ? {place_id: placeId} : {}), per_page: isPhoto ? 32 : 30,
  }, {attempts: 1});
  return (data.results ?? []).flatMap((observation) => {
    if (observation.quality_grade !== 'research' || observation.captive || !sameScientific(observation.taxon?.name, species.scientific)) return [];
    if (Number(observation.taxon?.rank_level ?? 100) > 10) return [];
    const place = citeObservationPlace(observation.place_guess, Boolean(observation.obscured || /^(obscured|private)$/i.test(observation.geoprivacy ?? '') || /^(obscured|private)$/i.test(observation.taxon_geoprivacy ?? '')));
    const territory = westernPostal.test(place) || (westernStates.test(place) && us.test(place)) ? 'western' : '';
    const record = 'https://www.inaturalist.org/observations/' + observation.id;
    const note = plain(observation.description);
    if (isPhoto && /\b(banding (?:event|station|demonstration)|mist.netting|bird in hand|held in (?:the |my )?hand)\b/i.test(note)) return [];
    // Research-grade only is not enough: the observation (and its taxon) must
    // also be free of pet/human/fake terms, including the domestic-dog
    // subspecies name that shares the wild species' binomial prefix.
    if (isPhoto && hasPetOrFakePhotoTerms(note + ' ' + (observation.taxon?.name ?? '') +
        ' ' + (observation.taxon?.preferred_common_name ?? ''))) return [];
    if (!isPhoto && (nonFieldAudio.test(note) || /\b(playback used|sound added|audio from another|mimicry only)\b/i.test(note))) return [];
    return ((isPhoto ? observation.photos : observation.sounds) ?? []).flatMap((media) => {
      const license = iNaturalistLicense(media.license_code);
      const credit = plain(media.license_code === 'cc0'
        ? observation.user?.name || observation.user?.login
        : media.attribution?.replace(/\s*,\s*some rights reserved\s*\([^)]*\)$/i, '').replace(/^\(c\)\s*/, ''));
      if (!license || !credit || media.hidden || media.flags?.length) return [];
      const dimensions = media.original_dimensions;
      if (isPhoto && (!dimensions || !highResolution(dimensions.width, dimensions.height))) return [];
      const mediaUrl = isPhoto ? media.url?.replace(/\/(?:square|small|medium|large)\./, '/original.') : media.file_url ?? media.url;
      if (!mediaUrl || !trustedMedia(mediaUrl)) return [];
      return [{
        ...license, credit, mediaUrl, provider: 'iNaturalist', label: species.common + ' research-grade observation',
        description: note, keywords: (observation.taxon?.name ?? '') + ' ' + (observation.taxon?.preferred_common_name ?? ''),
        source: isPhoto ? 'https://www.inaturalist.org/photos/' + media.id : record,
        observation: record, location: place, territory, notes: isPhoto ? undefined : note,
        group: 'inat-' + observation.id, placeScope: scope.label || undefined,
      }];
    });
  });
}

async function gbif(kind, species, options, selectedScope) {
  const mediaType = {photo: 'StillImage', call: 'Sound', clip: 'MovingImage'}[kind];
  const country = selectedScope ? countryCode(selectedScope) : null;
  const data = await json('https://api.gbif.org/v1/occurrence/search', {
    scientificName: species.scientific, mediaType, occurrenceStatus: 'PRESENT',
    ...(country ? {country} : {}), limit: kind === 'clip' ? 10 : 40,
  }, options ?? {attempts: 1});
  return (data.results ?? []).flatMap((occurrence) => {
    if (!sameScientific(occurrence.scientificName, species.scientific) || occurrence.basisOfRecord !== 'HUMAN_OBSERVATION') return [];
    if (/\bcaptive|cultivated|introduced captive\b/i.test(occurrence.establishmentMeans ?? '')) return [];
    return (occurrence.media ?? []).flatMap((media) => {
      const license = openLicense(media.license);
      const credit = plain(media.creator ?? media.rightsHolder);
      if (!license || !credit || !trustedMedia(media.identifier) || media.type !== mediaType) return [];
      const description = plain(media.title) + ' ' + plain(media.description);
      if (nonWild.test(description) || (kind === 'call' && nonFieldAudio.test(description))) return [];
      if ((kind === 'photo' || kind === 'clip') &&
          hasPetOrFakePhotoTerms(description + ' ' + (occurrence.scientificName ?? ''))) return [];
      const state = plain(occurrence.stateProvince);
      const location = citeObservationPlace([plain(occurrence.locality), state, plain(occurrence.country)].filter(Boolean).join(', '));
      return [{
        ...license, credit, mediaUrl: media.identifier, provider: 'GBIF', label: plain(media.title) || species.common,
        description, keywords: description + ' ' + (occurrence.scientificName ?? ''),
        source: 'https://www.gbif.org/occurrence/' + occurrence.key, location,
        territory: westernStates.test(state) && occurrence.countryCode === 'US' ? 'western' : '',
        group: 'gbif-' + occurrence.key,
      }];
    });
  });
}


function archiveLicense(metadata) {
  const license = openLicense(Array.isArray(metadata.licenseurl) ? metadata.licenseurl[0] : metadata.licenseurl);
  if (license) return license;
  const rights = plain(metadata.rights);
  if (/^public domain(?: in the united states)?[.]?$/i.test(rights)) {
    return {license: 'Public domain (as stated by the archive contributor)', licenseUrl: ''};
  }
  return null;
}

// Internet Archive audio search for any animal or nature brief: the
// scientific name, common name, roster terms and signature call aliases
// ('Bos taurus', 'cattle mooing', 'cow lowing') are OR-ed together, first
// with field-recording evidence and then — so a titled call recording is
// never missed for lacking that phrase — with the aliases alone.
async function internetArchive(species, ambience = false, scope = {}) {
  const character = ambience ? ambienceSearch(scope) : "";
  const aliases = ambience
    ? [character, character.split(' ').at(-1)]
    : [...new Set([species?.scientific, species?.common,
      ...(Array.isArray(species?.terms) ? species.terms : []),
      ...speciesCallAliases(species),
      ...(typeof species === 'string' ? speciesSearchAliases(species) : [])].filter(Boolean))].slice(0, 8);
  const term = '(' + aliases.map((alias) => '"' + alias + '"').join(' OR ') + ')';
  const evidence = '("field recording" OR "field recordings" OR "wildlife sounds" OR "animal sounds" OR "vocalizations" OR "calls")';
  const searchDocs = async (query) => {
    const data = await json('https://archive.org/advancedsearch.php', {
      q: query, fl: 'identifier,title', output: 'json', rows: 5, page: 1,
    }, {attempts: 1}).catch(() => ({}));
    return data.response?.docs ?? [];
  };
  const precise = await searchDocs('mediatype:audio AND ' + term + ' AND ' + evidence);
  const docs = [...precise];
  if (!docs.length) docs.push(...await searchDocs('mediatype:audio AND ' + term));
  const items = await Promise.allSettled(docs.map(async (doc) => {
    if (!/^[\w.-]+$/.test(doc.identifier)) return [];
    const record = await json('https://archive.org/metadata/' + doc.identifier, {}, {attempts: 1});
    const metadata = record.metadata ?? {};
    const credit = plain(metadata.creator);
    const description = plain(metadata.description) + ' ' + plain(Array.isArray(metadata.subject) ? metadata.subject.join(' ') : metadata.subject);
    const title = plain(metadata.title);
    const license = archiveLicense(metadata);
    if (!credit || !license || nonWild.test(title + ' ' + description) ||
        (!ambience && !hasIdentity(title + ' ' + description, species))) return [];
    if (!evidenceOfWildlifeAudio.test(title + ' ' + description) ||
        /\b(music|podcast|sound effect|radio broadcast|anthology|hunting call)\b/i.test(title)) return [];
    if (ambience && !matchesAmbience(title, character)) return [];
    const source = 'https://archive.org/details/' + doc.identifier;
    const originals = (record.files ?? []).filter((file) => file.source === 'original' &&
      /\.(mp3|ogg|opus|wav|flac)$/i.test(file.name) && !file.name.includes('/') &&
      Number(file.size) <= maxMediaBytes);
    const files = originals.length === 1 ? originals : originals.filter((file) => ambience ? matchesAmbience(folded(file.name), character) : hasIdentity(file.name, species));
    return files.map((file) => ({
      ...license, licenseUrl: license.licenseUrl || source, source, credit, label: title,
      mediaUrl: 'https://archive.org/download/' + doc.identifier + '/' + encodeURIComponent(file.name),
      provider: 'Internet Archive', location: plain(metadata.coverage), territory: westernStates.test(plain(metadata.coverage)) ? 'western' : '',
    }));
  }));
  return items.flatMap((item) => item.status === 'fulfilled' ? item.value : []);
}

async function xenoCanto(species, key, scope) {
  const base = 'https://xeno-canto.org/api/3/recordings';
  const search = 'sp:"' + species.scientific + '" q:A';
  const country = plain(scope.country).replace(/[^A-Za-z\s-]/g, '');
  const scopes = country ? [search + ' cnt:"' + country + '"', search] : [search];
  for (const query of scopes) {
    const data = await json(base, {query, key, page: 1}, {attempts: 1});
    const recordings = (data.recordings ?? []).flatMap((media) => {
      if (String(media.q).trim().toUpperCase() !== 'A' || !sameScientific(media.gen + ' ' + media.sp, species.scientific)) return [];
      if (!media.file || !media.rec || nonFieldAudio.test(plain(media.r)) ||
        /\b(?:playback|imitation)\s*(?:used\s*)?:?\s*yes\b/i.test(String(media['playback-used'] ?? '') + ' ' + plain(media.r))) return [];
      const license = openLicense(media.lic?.replace(/^\/\//, 'https://'));
      if (!license) return [];
      let mediaUrl;
      try { mediaUrl = new URL(media.file, 'https://xeno-canto.org').href; }
      catch { return []; }
      if (!trustedMedia(mediaUrl)) return [];
      const location = citeObservationPlace([plain(media.loc), plain(media.cnt)].filter(Boolean).join(', '));
      return [{
        ...license, credit: plain(media.rec), mediaUrl, provider: 'Xeno-canto',
        label: species.common + ' ' + plain(media.type), source: 'https://xeno-canto.org/' + media.id,
        location, grade: 'A', territory: westernStates.test(media.loc) && us.test(location) ? 'western' : '',
      }];
    });
    if (recordings.length) return recordings;
  }
  return [];
}

async function freesound(species, settings, scope, ambience = false) {
  const token = settings.freesound ?? settings.freesoundKey ?? settings.freesoundApiKey;
  if (!token || settings.freesoundCommercial !== true) return [];
  const character = ambienceSearch(scope);
  const search = ambience ? character + ' "field recording"' : '"' + species.scientific + '"';
  const data = await json('https://freesound.org/apiv2/search/', {
    query: search, filter: 'license:("Creative Commons 0" OR "Attribution") duration:[2 TO 300]',
    fields: 'id,name,description,tags,username,license,url,previews,duration',
    sort: 'score', page_size: 12,
  }, {headers: {Authorization: 'Token ' + token}, attempts: 1});
  return (data.results ?? []).flatMap((item) => {
    const description = [item.name, item.description, ...(item.tags ?? [])].map(plain).join(' ');
    const license = openLicense(item.license);
    if (!license || !item.username || nonWild.test(description) || nonFieldAudio.test(description)) return [];
    if (ambience ? !matchesAmbience(description, character) : !hasIdentity(description, species)) return [];
    if (!/\b(field recordings?|recorded at|recorded in|recorded with|soundscapes?)\b/i.test(description)) return [];
    const explicitPlace = plain(item.description).match(/\b(?:recorded in|recording location:)\s+([^.!?]{3,120})/i)?.[1] ?? '';
    const mediaUrl = item.previews?.['preview-hq-mp3'] || item.previews?.['preview-hq-ogg'];
    if (!mediaUrl || !trustedMedia(mediaUrl)) return [];
    return [{
      ...license, credit: plain(item.username), mediaUrl, provider: 'Freesound',
      label: plain(item.name), source: item.url, location: citeObservationPlace(explicitPlace),
    }];
  });
}

function ambienceSearch(scope) {
  const style = folded([scope.vibe, scope.habitat].filter(Boolean).join(' '));
  if (/\b(thunderstorm|lightning|thunder|storm)\b/.test(style)) return 'thunderstorm';
  if (/\b(rain|rainy|drizzle)\b/.test(style)) return 'rain';
  if (/\b(ocean|coast|surf|sea beach)\b/.test(style)) return 'ocean surf';
  if (/\b(river|creek|stream|brook|waterfall)\b/.test(style)) return 'flowing stream';
  if (/\b(wetlands?|marsh|swamp)\b/.test(style)) return 'wetland breeze';
  if (/\b(desert|prairie|grassland|tundra|savanna)\b/.test(style)) return 'outdoor wind';
  return 'forest wind';
}

function matchesAmbience(value, character) {
  const patterns = {
    thunderstorm: /\b(thunderstorms?|thunder|lightning)\b/i,
    rain: /\b(rain|rainfall|drizzle)\b/i,
    'ocean surf': /\b(surf|ocean waves|waves on (?:the )?beach|seashore waves)\b/i,
    'flowing stream': /\b(trickling water|stream|brooks?|creeks?|river)\b/i,
    'wetland breeze': /\b(marsh|wetland|swamp)\b/i,
    'outdoor wind': /\b(wind|breeze)\b/i,
    'forest wind': /\b(wind|breeze|leaves rustling)\b/i,
  };
  return (patterns[character] ?? patterns['forest wind']).test(value);
}



async function optionalStock(species, settings) {
  const options = [];
  const pexelsKey = settings.pexelsKey ?? settings.pexelsApiKey ?? settings.pexels;
  const pixabayKey = settings.pixabayKey ?? settings.pixabayApiKey ?? settings.pixabay;
  if (pexelsKey) options.push(json('https://api.pexels.com/v1/search', {
    query: species.scientific, per_page: 8, size: 'large',
  }, {headers: {Authorization: pexelsKey}, attempts: 1}).then((data) =>
    (data.photos ?? []).flatMap((media) => {
      const description = plain(media.alt);
      if (!contains(description, species.scientific) || nonWild.test(description) ||
          hasPetOrFakePhotoTerms(description) || !media.photographer ||
          !highResolution(media.width, media.height)) return [];
      return [{
        license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/',
        provider: 'Pexels', credit: plain(media.photographer), label: description,
        source: media.url, mediaUrl: media.src?.original, location: '',
      }];
    })));
  if (pixabayKey) options.push(json('https://pixabay.com/api/', {
    key: pixabayKey, q: species.scientific, image_type: 'photo', editors_choice: true,
    safesearch: true, min_width: 1080, min_height: 1080, per_page: 8,
  }, {attempts: 1}).then((data) => (data.hits ?? []).flatMap((media) => {
    const description = plain(media.tags);
    if (!contains(description, species.scientific) || nonWild.test(description) ||
        hasPetOrFakePhotoTerms(description) || !media.user) return [];
    return [{
      license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license/',
      provider: 'Pixabay', credit: plain(media.user), label: description,
      source: media.pageURL, mediaUrl: media.largeImageURL, location: '',
    }];
  })));
  return flattenSettled(await Promise.allSettled(options));
}

function flattenSettled(settled) {
  return settled.flatMap((entry) => entry.status === 'fulfilled' ? entry.value : []);
}

function uniqueCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((candidate) => {
    if (!trustedMedia(candidate.mediaUrl) || !candidate.source || !candidate.credit || !candidate.licenseUrl) return false;
    const media=new URL(candidate.mediaUrl);
    const id = candidate.mediaUrl.match(/\/photos\/(\d+)\//)?.[1] ??
      (media.hostname==='journals.plos.org'?media.href:media.hostname+media.pathname.toLowerCase());
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function readResponseBytes(response, limit=maxMediaBytes) {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > limit) {
    await response.body?.cancel();
    throw new Error('Source exceeds the bounded local download size');
  }
  const chunks = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.length;
    if (received > limit) throw new Error('Source exceeds the bounded local download size');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function fileExtension(data, kind) {
  if (data.length < 16) throw new Error('No media data');
  if (kind === 'photo') {
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return '.jpg';
    if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
    if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  } else if (kind === 'clip') {
    if (data.toString('ascii', 4, 8) === 'ftyp') return '.mp4';
    if (data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return '.webm';
    if (data.toString('ascii', 0, 4) === 'OggS') return '.ogv';
  } else {
    if (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0)) return '.mp3';
    if (data.toString('ascii', 0, 4) === 'OggS') return '.ogg';
    if (data.toString('ascii', 0, 4) === 'fLaC') return '.flac';
    if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') return '.wav';
    if (data.toString('ascii', 4, 8) === 'ftyp') return '.m4a';
  }
  throw new Error('File signature did not match an allowed ' + kind + ' format');
}

async function probeAsset(path, kind, context) {
  const {ffprobe, ffmpeg} = context;
  const details=context.broadcast?['-show_streams','-show_format']:
    ['-show_entries','stream=codec_type,width,height,duration:format=duration'];
  const {stdout} = await exec(ffprobe, [
    '-v', 'error', ...details,
    '-of', 'json', path,
  ], {windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024, ...(context.broadcast?{signal:context.visualDeadline}: {})});
  const parsed = JSON.parse(stdout);
  const streams = parsed.streams ?? [];
  const measured=context.broadcast?broadcastGeometry(streams,parsed,kind,context.archivalVisual):null;
  if (kind === 'photo') {
    const photo = streams.find((stream) => stream.codec_type === 'video');
    if (!photo || (!measured&&!highResolution(photo.width, photo.height)) || photo.width * photo.height > 48_000_000) {
      throw new Error('Image is below native 1920×1080-equivalent resolution or oversized');
    }
    await exec(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', path, '-frames:v', '1', '-f', 'null', '-'],
      {windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024, ...(context.broadcast?{signal:context.visualDeadline}: {})});
    return measured??{width: photo.width, height: photo.height};
  }
  if (kind === 'clip') {
    const video = streams.find((stream) => stream.codec_type === 'video');
    const duration = Number(video?.duration ?? parsed.format?.duration);
    if (!video || (!measured&&!highResolution(video.width,video.height)) ||
        video.width * video.height > 4096 * 2160 || !Number.isFinite(duration) || duration < 2 ||
        duration > (context.archiveVisual?480:context.archivalVisual?180:maxClipSeconds)) {
      throw new Error('Clip duration or resolution does not meet the visual quality profile.');
    }
    await exec(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-threads', '2', '-i', path,
      '-map', '0:v:0', ...(context.broadcast?[]:['-map','0:a:0?']), '-f', 'null', '-'],
      {windowsHide: true, timeout: 28000, signal: context.clipDeadline, maxBuffer: 1024 * 1024});
    return {...(measured??{width: video.width, height: video.height}), duration};
  }
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const duration = Number(audio?.duration ?? parsed.format?.duration);
  if (!audio || !Number.isFinite(duration) || duration < (kind === 'ambience' ? 9 : 1.1)) throw new Error('Audio has no usable duration');
  await exec(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', path, '-vn', '-map', '0:a:0', '-f', 'null', '-'],
    {windowsHide: true, timeout: 22000, maxBuffer: 1024 * 1024});
  return {duration};
}

function broadcastGeometry(streams,parsed,kind,archivalVisual) {
  const picture=streams.find(stream=>stream.codec_type==='video');
  const displayRotation=Number(picture?.side_data_list?.find(item=>item.rotation!==undefined)?.rotation??picture?.tags?.rotate??0);
  const swap=Number.isFinite(displayRotation)&&Math.abs(displayRotation)%180===90;
  const width=swap?picture?.height:picture?.width;
  const height=swap?picture?.width:picture?.height;
  const dimensionsProblem=broadcastVisualRejection(width,height,archivalVisual);
  const watermark=/\b(?:watermark(?:ed|s)?|preview only|stock footage preview|comp image)\b/i.test(
    [picture?.tags?.title,picture?.tags?.comment,parsed.format?.tags?.title,parsed.format?.tags?.comment].join(' '));
  const ratio=picture?.sample_aspect_ratio;
  const nonsquare=Boolean(ratio&&ratio!=='1:1'&&ratio!=='0:1'&&ratio!=='N/A');
  const attachedCover=kind==='clip'&&picture?.disposition?.attached_pic===1;
  if(dimensionsProblem||nonsquare||attachedCover||watermark) {
    throw Object.assign(new Error('Source visual did not meet the native geometry and preview checks.'),
      {visualRejection:dimensionsProblem==='low-resolution'?'low-resolution':'quality'});
  }
  return {width,height,sampleAspectRatio:'1:1',rotation:displayRotation};
}

const inFlightChecks = new Map();

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function maybeSeed(source) {
  if (!source.expectedHash) return null;
  // Reuse the creator's existing verified source when the original working archive is available.
  const archivePath = process.env.WWS_VERIFIED_MEDIA_DIR;
  if (!archivePath) return null;
  const filename=source.expectedHash===eaglePhoto.expectedHash?'bald-eagle-original.jpg':
    source.expectedHash===synchronizedFieldSource({scientific:'Canis latrans'}).expectedHash?'coyote-yelping-commons-original.webm':null;
  if(!filename) return null;
  const bytes = await readFile(join(archivePath,filename)).catch(() => null);
  return bytes && sha256(bytes) === source.expectedHash ? bytes : null;
}

async function buildAsset(source, kind, context, id) {
  const manifest = join(context.directory, id + '.json');
  try {
    const saved = JSON.parse(await readFile(manifest, 'utf8'));
    const path = join(context.directory, saved.file);
    if (!new RegExp('^' + id + '\\.(?:jpg|png|webp|mp3|ogg|flac|wav|m4a|mp4|webm|ogv)$').test(saved.file)) throw new Error('Invalid cache name');
    const info = await stat(path);
    const geometryIsCurrent=!context.broadcast||!broadcastVisualRejection(saved.width,saved.height,context.archivalVisual);
    if (!isNoncommercialBaldEagleTrack(saved) && geometryIsCurrent && info.size >= (context.minimumVisualBytes??0) && info.size === saved.bytes &&
        (!source.expectedHash || saved.sha256 === source.expectedHash) && sha256(await readFile(path)) === saved.sha256) {
      return {...saved,...source,...(context.broadcast?{
        width:saved.width,height:saved.height,duration:saved.duration,bytes:saved.bytes,
      }:{}),path,url:'/cache/'+saved.file};
    }
  } catch { /* a missing or changed cache entry is repopulated from its verified source */ }

  const downloadOptions = kind === 'clip'
    ? {attempts:1,deadline:context.clipDeadline,mediaTimeout:65000}
    : context.visualDeadline ? {attempts:1,deadline:context.visualDeadline} : {};
  const bytes = await maybeSeed(source) ?? await readResponseBytes(await request(source.mediaUrl,{media:true,...downloadOptions}),
    context.archiveVisual?maxArchiveVisualBytes:maxMediaBytes);
  if(bytes.length < (context.minimumVisualBytes??0)) throw new Error('The downloaded subject asset is smaller than 20 KB.');
  const digest = sha256(bytes);
  if (isNoncommercialBaldEagleTrack({sha256:digest})) throw new Error('The Peale Island Bald Eagle recording carries a noncommercial license.');
  if (source.expectedHash && digest !== source.expectedHash) throw new Error('Curated asset no longer matches its verified checksum');
  const file = id + fileExtension(bytes, kind);
  const path = join(context.directory, file);
  const temporary = join(context.directory, '.' + id + '-' + process.pid + '-' + Date.now() + fileExtension(bytes, kind));
  try {
    await writeFile(temporary, bytes, {flag: 'wx'});
    const measured = await probeAsset(temporary, kind, context);
    const saved = {
      ...source, ...measured, kind, id, file, bytes: bytes.length, sha256: digest,
      validatedAt: new Date().toISOString(),
    };
    await rm(path, {force: true});
    await rename(temporary, path);
    await writeFile(manifest, JSON.stringify(saved, null, 2) + '\n', 'utf8');
    return {...saved,...source,...(context.broadcast?{...measured,bytes:bytes.length}:{}),path,url:'/cache/'+file};
  } finally {
    await rm(temporary, {force: true});
  }
}

async function cacheAsset(source, kind, context) {
  const profile=context.archiveVisual?'broadcast-archive-v1-':context.archivalVisual?'broadcast-archival-v1-':context.broadcast?'broadcast-v1-':'';
  const id = kind + '-' + profile + sha256(source.mediaUrl).slice(0, 24);
  const key = join(context.directory, id);
  if (!inFlightChecks.has(key)) {
    const promise = buildAsset(source, kind, context, id).finally(() => inFlightChecks.delete(key));
    inFlightChecks.set(key, promise);
  }
  return inFlightChecks.get(key);
}

async function validateCandidates(candidates, kind, context, wanted) {
  const results = [];
  // Final strict gate for photographs: no candidate carrying pet/human/fake
  // terms in its title, description, notes, keywords or source is cached.
  const checked = uniqueCandidates(candidates.filter(item=>!isNoncommercialBaldEagleTrack(item) &&
    (kind !== 'photo' || !hasPetOrFakePhotoTerms([item.label, item.description, item.notes,
      item.keywords, item.categories, item.source].filter(Boolean).join(' ')))));
  for (let index = 0; index < checked.length && results.length < wanted; index += 3) {
    const group = checked.slice(index, index + 3);
    const settled = await Promise.allSettled(group.map((item) => cacheAsset(item, kind, context)));
    for (const result of settled) {
      if (result.status === 'fulfilled' && !results.some((old) => old.sha256 === result.value.sha256)) results.push(result.value);
    }
  }
  return results.slice(0, wanted);
}

function rankCandidates(candidates, scope, {withinArea = false} = {}) {
  // Research-grade iNaturalist wild observations rank ahead of Wikimedia
  // Commons (and every other catalog) at equal place/priority: authentic
  // wild animals in the field, with the source observation as the credit.
  const rank = (asset) => placeScore(asset, scope) + (asset.priority ?? 0)
    + (asset.provider === 'iNaturalist' ? 40 : 0)
    + (!scope.requested && asset.territory === 'western' ? 12 : 0)
    + (asset.shareAlike ? 0 : 5);
  const eligible = withinArea ? candidates.filter((asset) => placeScore(asset, scope) >= 100) : candidates;
  return [...eligible].sort((left, right) => rank(right) - rank(left));
}

function favorDistinctObservations(candidates) {
  const seen = new Set();
  const first = [];
  const remainder = [];
  for (const candidate of candidates) {
    if (candidate.group && seen.has(candidate.group)) {
      remainder.push(candidate);
    } else {
      first.push(candidate);
      if (candidate.group) seen.add(candidate.group);
    }
  }
  return [...first, ...remainder];
}

async function preparePhotos(species, settings, context, scope, placeId) {
  const name = species.scientific.toLowerCase();
  const curated = name === 'haliaeetus leucocephalus' ? [{...eaglePhoto, priority: 15}]
    : name === hummingbird ? ohioHummingbirdPhotos : [];
  if (name === hummingbird && scope.state === 'Ohio') {
    const fieldPhotos = await validateCandidates(ohioHummingbirdPhotos, 'photo', context, ohioHummingbirdPhotos.length);
    if (fieldPhotos.length >= 2) return fieldPhotos;
  }
  const wanted = 7;
  // iNaturalist research-grade wild observations are tried first: they are
  // fetched and validated before Wikimedia Commons is queried at all, and
  // Commons (then GBIF) only fill slots iNaturalist could not fill with
  // verified photographs. Every pool passes the strict pet/fake gate on its
  // titles, descriptions, notes, keywords/categories and source.
  const petFilter = (assets) => assets.filter((asset) => !hasPetOrFakePhotoTerms(
    [asset.label, asset.description, asset.notes, asset.keywords, asset.categories, asset.source].filter(Boolean).join(' ')));
  const inatSettled = await Promise.allSettled([
    ...(placeId ? [iNaturalist('photo', species, scope, placeId)] : []),
    iNaturalist('photo', species, scope),
  ]);
  const inatSorted = favorDistinctObservations(rankCandidates(
    petFilter([...curated, ...flattenSettled(inatSettled)]), scope));
  const photos = await validateCandidates(inatSorted.slice(0, 15), 'photo', context, wanted);
  if (photos.length < wanted) {
    const settled = await Promise.allSettled([
      commons('photo', species), gbif('photo', species, undefined, scope),
    ]);
    const fallbackSorted = favorDistinctObservations(rankCandidates(petFilter(flattenSettled(settled)), scope));
    const fallbacks = await validateCandidates(fallbackSorted.slice(0, 15), 'photo', context, wanted - photos.length);
    for (const photo of fallbacks) {
      if (!photos.some((item) => item.sha256 === photo.sha256)) photos.push(photo);
    }
  }
  if (photos.length < 2) {
    const alternatives = await validateCandidates(await optionalStock(species, settings), 'photo', context, wanted - photos.length);
    for (const photo of alternatives) if (!photos.some((item) => item.sha256 === photo.sha256)) photos.push(photo);
  }
  if (!photos.length) throw sourceMatchError('No verified high-resolution photo was found for ' + species.common + '.');
  return photos;
}

async function prepareCall(species, settings, context, scope, placeId) {
  const name = species.scientific.toLowerCase();
  const curated = curatedCalls.get(name);
  if (curated && (!scope.requested || placeScore(curated, scope) >= 100)) {
    const [found] = await validateCandidates([curated], 'call', context, 1);
    if (found) return found;
  }
  if (placeId) {
    const local = await iNaturalist('call', species, scope, placeId).catch(() => []);
    const [found] = await validateCandidates(rankCandidates(local, scope, {withinArea: true}).slice(0, 6), 'call', context, 1);
    if (found) return found;
  }
  const key = settings.xenoCantoKey ?? settings.xenoCantoApiKey ?? settings.xenocantoKey ?? settings.xenoCanto ?? settings.xenocanto;
  const keyless = await Promise.allSettled([
    commons('call', species), iNaturalist('call', species, scope), gbif('call', species, undefined, scope),
    internetArchive(species, false, scope),
  ]);
  const candidates = [
    ...(curated ? [{...curated, priority: curated.priority ?? 18}] : []),
    ...(name === hummingbird ? [rubyCC0Call] : []),
    ...flattenSettled(keyless),
  ];
  if (scope.requested) {
    const [local] = await validateCandidates(rankCandidates(candidates, scope, {withinArea: true}).slice(0, 6), 'call', context, 1);
    if (local) return local;
  }
  const optional = async () => flattenSettled(await Promise.allSettled([
    ...(key ? [xenoCanto(species, key, scope)] : []), freesound(species, settings, scope),
  ]));
  if (scope.requested && (key || settings.freesoundCommercial === true)) candidates.push(...await optional());
  const [found] = await validateCandidates(rankCandidates(candidates, scope).slice(0, 9), 'call', context, 1);
  if (found) return found;
  if (!scope.requested) {
    const [result] = await validateCandidates(rankCandidates(await optional(), scope).slice(0, 6), 'call', context, 1);
    if (result) return result;
  }
  // Never fatal: after the expanded Commons (namespace 6, .ogg/.wav/.mp3,
  // scientific + common + call aliases), Internet Archive, iNaturalist,
  // GBIF and optional catalogs all miss, the project degrades to its
  // licensed ambience bed and the SEO package says 'Soundscape' rather
  // than claiming a species recording that was not found.
  return null;
}

const curatedAmbience = {
  thunderstorm: [galleryCall('sounds-thunder.htm', 'nri-Thunder.mp3', '', {label: 'Rain and rolling thunder'})],
  rain: [galleryCall('sounds-rain.htm', 'nri-RainDEPO.mp3', 'Devils Postpile National Monument, California, United States', {label: 'Light rain'})],
  'ocean surf': [galleryCall('sounds-ocean.htm', 'nri-OceanOlympicNP.mp3', 'Olympic National Park, Washington, United States', {label: 'Ocean waves with distant gulls'})],
  'flowing stream': [galleryCall('sounds-stream.htm', 'nri-StreamMUWO.mp3', 'Muir Woods, California, United States', {label: 'Flowing forest stream'}), geyserStream],
  'outdoor wind': [amberWind, forestWind],
  'wetland breeze': [forestWind, amberWind],
  'forest wind': [forestWind, amberWind],
};

async function prepareAmbience(species, settings, context, scope) {
  const character = ambienceSearch(scope);
  const desired = [...curatedAmbience[character]];
  if (!scope.requested && !scope.vibe && /eagle|osprey|loon/i.test(species.common)) desired.unshift(geyserStream);
  const useLicensedSearch = settings.freesoundCommercial === true && Boolean(settings.freesound ?? settings.freesoundKey ?? settings.freesoundApiKey);
  if (useLicensedSearch) {
    const keyed = await freesound(species, settings, scope, true).catch(() => []);
    desired.unshift(...rankCandidates(keyed, scope, {withinArea: true}));
  }
  const [ambience] = await validateCandidates(desired, 'ambience', context, 1);
  if (ambience) return ambience;
  const settled = await Promise.allSettled([
    commons('call', species, true, {ambienceType: character, attempts: 1}),
    internetArchive(species, true, scope),
    ...(useLicensedSearch ? [freesound(species, settings, scope, true)] : []),
  ]);
  const [fallback] = await validateCandidates(rankCandidates(flattenSettled(settled), scope).slice(0, 6), 'ambience', context, 1);
  if (!fallback) throw sourceMatchError('No rights-cleared ' + character + ' ambience was available.');
  return fallback;
}


const eagleClipSource = 'https://commons.wikimedia.org/wiki/File:Bald_Eagle_(Haliaeetus_leucocephalus)_in_USA.webm';
const eagleClip = {
  provider: 'U.S. Fish and Wildlife Service via Wikimedia Commons',
  source: eagleClipSource,
  credit: 'U.S. Fish and Wildlife Service National Conservation Training Center',
  license: 'Public domain', licenseUrl: eagleClipSource, location: 'United States',
  label: 'Bald Eagle field footage', focusX: 0.83, focusY: 0.45, inPointSeconds: 0, outPointSeconds: 6,
  mediaUrl: 'https://upload.wikimedia.org/wikipedia/commons/d/d2/Bald_Eagle_%28Haliaeetus_leucocephalus%29_in_USA.webm',
  expectedHash: '797bbbb6d3bd86195a09750c4b2dca64a05e9bc7737dd7b63e265dfbb17cf521',
};
const hummingbirdClipSource = 'https://commons.wikimedia.org/wiki/File:20240707_hummingbird_wm_1_hlg_06.webm';
const curatedClips = new Map([
  ['haliaeetus leucocephalus', eagleClip],
  [hummingbird, {
    provider: 'Wikimedia Commons', source: hummingbirdClipSource, credit: 'Paul Danese',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', shareAlike: true,
    location: 'Bafflin Audubon Sanctuary, Pomfret, Connecticut, United States',
    label: 'Male ruby-throated hummingbird field footage',
    mediaUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/9/95/20240707_hummingbird_wm_1_hlg_06.webm/20240707_hummingbird_wm_1_hlg_06.webm.1080p.vp9.webm',
    expectedHash: '388468a875432628c6bda60b432272f7cd63e7dfada48200ec5e323b44440f63',
    focusX: 0.48, focusY: 0.49, inPointSeconds: 0, outPointSeconds: 8,
  }],
]);


const npsVideos = new Map([
  ['ursus arctos horribilis', ['vl_00451mts.htm', 'Grizzly Bear', 'Yellowstone National Park']],
  ['canis lupus', ['vl_wolf.htm', 'Gray Wolf', 'Yellowstone National Park']],
  ['ovis canadensis', ['vl_00697mts.htm', 'Bighorn Sheep', 'Yellowstone National Park']],
  ['cervus canadensis', ['vl_elkbugling.htm', 'Elk bugling', 'Yellowstone National Park']],
]);

async function npsClips(species, options) {
  const item = npsVideos.get(species.scientific.toLowerCase());
  if (!item) return [];
  const [page, label, location] = item;
  const source = yellowstone + page;
  const content = await (await request(source, options)).text();
  if (!/copyright info:\s+public domain/i.test(plain(content))) {
    // The page body carries the rights statement after the header and navigation.
    if (!/Copyright Info(?:\s|&#x20;|&nbsp;|:)+Public(?:\s|&#x20;|&nbsp;)+domain/i.test(content)) return [];
  }
  const urls = [...new Set([...content.matchAll(/https:\/\/www\.nps\.gov\/nps-audiovideo\/[^ "'<>]+(?:1080|1920x1080|2160|3840x2160)[^ "'<>]*\.mp4/g)].map((entry) => entry[0]))];
  return urls.slice(0, 2).map((mediaUrl) => publicDomain(source, mediaUrl, 'National Park Service', location, {
    licenseUrl: yellowstone + 'videolibrary.htm', label, territory: 'western',
  }));
}

async function stockClips(species, settings, options) {
  const providers = [];
  const pexels = settings.pexelsKey ?? settings.pexelsApiKey ?? settings.pexels;
  const pixabay = settings.pixabayKey ?? settings.pixabayApiKey ?? settings.pixabay;
  if (pexels) providers.push(json('https://api.pexels.com/videos/search', {
    query: species.scientific, min_width: 1920, min_height: 1080, max_duration: maxClipSeconds, per_page: 6,
  }, {...options, headers: {Authorization: pexels}}).then((data) => (data.videos ?? []).flatMap((item) => {
    if (!contains(item.url, species.scientific) || nonWild.test(item.url) ||
        hasPetOrFakePhotoTerms((item.url ?? '') + ' ' + (item.alt ?? '')) || !item.user?.name || item.duration > maxClipSeconds) return [];
    const video = item.video_files?.find((file) => file.width >= 1920 && file.height >= 1080 && file.file_type === 'video/mp4');
    if (!video) return [];
    return [{
      provider: 'Pexels', credit: plain(item.user.name), source: item.url, mediaUrl: video.link, location: '',
      label: species.common, license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/',
    }];
  })));
  if (pixabay) providers.push(json('https://pixabay.com/api/videos/', {
    q: species.scientific, key: pixabay, video_type: 'film', editors_choice: true, safesearch: true,
    min_width: 1920, min_height: 1080, per_page: 6,
  }, options).then((data) => (data.hits ?? []).flatMap((item) => {
    if (!contains(item.tags, species.scientific) || nonWild.test(item.tags) ||
        hasPetOrFakePhotoTerms(item.tags ?? '') || !item.user || item.duration > maxClipSeconds) return [];
    const video = Object.values(item.videos ?? {}).filter((file) =>
      file.width >= 1920 && file.height >= 1080 && file.size <= maxMediaBytes).sort((a, b) => a.size - b.size)[0];
    if (!video) return [];
    return [{
      provider: 'Pixabay', credit: plain(item.user), source: item.pageURL, mediaUrl: video.url, location: '',
      label: species.common, license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license/',
    }];
  })));
  return flattenSettled(await Promise.allSettled(providers));
}

async function prepareClips(species, settings, context, scope) {
  const clipDeadline = AbortSignal.timeout(28000);
  const clipContext = {...context, clipDeadline};
  const curated = curatedClips.get(species.scientific.toLowerCase());
  if (curated) {
    const clip = await validateCandidates([curated], 'clip', clipContext, 1);
    if (clip.length || clipDeadline.aborted) return clip;
  }

  const sources = {attempts: 1, deadline: clipDeadline};
  const settled = await Promise.allSettled([
    commons('clip', species, false, sources), gbif('clip', species, sources, scope), npsClips(species, sources),
    stockClips(species, settings, sources),
  ]);
  if (clipDeadline.aborted) return [];
  return validateCandidates(rankCandidates(flattenSettled(settled), scope).slice(0, 2), 'clip', clipContext, 1);
}


async function cachedSelection(path, context) {
  const previous = JSON.parse(await readFile(path, 'utf8'));
  if (!Number.isFinite(previous.cachedAt) || Date.now() - previous.cachedAt > 24 * 60 * 60 * 1000) return null;
  const [photos, call, ambience, clips] = await Promise.all([
    validateCandidates(previous.photos, 'photo', context, 7),
    previous.call ? cacheAsset(previous.call, 'call', context) : null,
    cacheAsset(previous.ambience, 'ambience', context),
    previous.clips ? validateCandidates(previous.clips, 'clip', context, 1) : undefined,
  ]);
  return photos.length ? [photos, call, ambience, clips] : null;
}

function universalHelpers(context) {
  return {
    getJson:fetchJsonWithTimeout,
    openLicense,plain,
    validate:(candidates,kind,wanted)=>validateCandidates(candidates,kind,context,wanted ?? (kind==='photo'?4:1))};
}

const pixabayQueriesInFlight=new Map();

function pixabaySearch(root,base,{key,...params},options) {
  const queryId=sha256(JSON.stringify([base,params]));
  const directory=join(root,'data','pixabay-search');
  const target=join(directory,queryId+'.json');
  if(!pixabayQueriesInFlight.has(target)) {
    const request=async()=>{
      try {
        const cached=JSON.parse(await readFile(target,'utf8'));
        if(Number.isFinite(cached.savedAt)&&Date.now()-cached.savedAt<24*60*60*1000&&Array.isArray(cached.body?.hits)) {
          return cached.body;
        }
      } catch { /* expired or invalid search entries are replaced */ }
      const body=await json(base,{key,...params},options);
      if(!Array.isArray(body.hits)) throw new Error('Invalid Pixabay search response');
      await mkdir(directory,{recursive:true});
      const temporary=target+'.'+process.pid+'.tmp';
      await writeFile(temporary,JSON.stringify({savedAt:Date.now(),body})+'\n');
      await rename(temporary,target);
      return body;
    };
    pixabayQueriesInFlight.set(target,request().finally(()=>pixabayQueriesInFlight.delete(target)));
  }
  return pixabayQueriesInFlight.get(target);
}

async function storeStudioIllustration(png,art,scene,context,comfy=false) {
  if(fileExtension(png,'photo')!=='.png')throw new Error('Local illustration did not meet the native PNG format.');
  const hash=sha256(png);
  const file='photo-illustration-v1-'+hash.slice(0,24)+'.png';
  const path=join(context.directory,file);
  const temporary=join(context.directory,'.'+file+'.'+process.pid+'-'+Date.now()+'.png');
  try {
    await writeFile(temporary,png,{flag:'wx'});
    const geometry=await probeAsset(temporary,'photo',{...context,broadcast:true,archivalVisual:comfy});
    if(geometry.width<1024||!comfy&&(geometry.width!==art.width||geometry.height!==art.height)) {
      throw new Error('Local illustration dimensions did not meet the visual quality profile.');
    }
    try {await rename(temporary,path);}
    catch(error) {
      if(error.code!=='EEXIST'&&error.code!=='EPERM')throw error;
      if(sha256(await readFile(path))!==hash)throw error;
    }
    const gemini=art.generatedProvider==='gemini-scene';
    const supplied=art.generatedProvider==='imported-illustration';
    const provider=gemini?'Gemini scene artwork':supplied?'Imported storyboard illustration':comfy?'Local ComfyUI':'Local illustration';
    const credit=gemini?'Western Wildlife Studio · Gemini-assisted vector illustration':
      supplied?'Creator-supplied storyboard illustration':comfy?'Western Wildlife Studio · local ComfyUI illustration':'Western Wildlife Studio · original local illustration';
    return {kind:'photo',path,url:'/cache/'+file,width:geometry.width,height:geometry.height,bytes:png.length,sha256:hash,
      label:art.title,credit,source:art.source,license:comfy?'Locally generated illustration':'Original illustration',provider,
      visualMatch:'generated-illustration',generated:true,illustrative:true,
      ...(comfy?{generatedProvider:'comfyui'}:art.generatedProvider?{generatedProvider:art.generatedProvider}:{}),
      ...(art.visualReview?{visualReview:art.visualReview}:{}),
      ...(!comfy&&art.motionPreset?{motionPreset:art.motionPreset}:{}),
      visualNote:'Original illustration created locally. It does not depict a recorded event.',sceneIds:[scene.sceneId]};
  } finally {
    await rm(temporary,{force:true});
  }
}

function scenesNeedingArtwork(scenes, result, project, illustrated) {
  const canSupplement=productionChoice(project.prompt,project.sourceMode)!=='recorded'&&!requiresMaleDeerMedia(project);
  let previousSources=new Set();
  return scenes.filter(scene=>{
    if(!scene.sceneId) return false;
    const duration=project.generatedPlan?.pacing?.maxSceneSeconds??scene.durationSeconds??project.durationSeconds/scenes.length;
    const belongsToScene=asset=>asset.sceneIds?.includes(scene.sceneId)||asset.contextSceneIds?.includes(scene.sceneId);
    const sources=new Set([
      ...result.photos.filter(belongsToScene),
      ...result.clips.filter(asset=>belongsToScene(asset)&&clipWindow(asset).seconds>=Math.max(2,duration*.55+.25)),
    ].map(asset=>asset.sha256));
    const repeated=sources.size===1&&[...sources].every(hash=>previousSources.has(hash));
    const needsArtwork=illustrated||scene.visualMode==='diagram'||scene.visualMode==='ai_illustration'||
      (canSupplement&&(!sources.size||repeated));
    previousSources=sources;
    return needsArtwork;
  });
}

async function prepareBroadcastVisuals(project, settings, context, options) {
  const {emit}=options;
  const scenes=project.generatedPlan?.scenes??[];
  const illustrated=project.sourceMode==='illustrated'||project.generatedPlan?.fictional===true;
  if(!illustrated)emit?.('Checking licensed footage and photographs for the requested scenes');
  const helpers=universalHelpers(context);
  const minimumVisualBytes=requiresMaleDeerMedia(project)?20_001:0;
  const result=illustrated?{clips:[],photos:[],discovery:[]}:await discoverUniversalVisuals(project,settings,{
    ...helpers,
    getPixabayJson:(base,params,request)=>pixabaySearch(options.root??process.cwd(),base,params,request),
    validateVisual:async (candidate,kind,deadline)=>{
      if(!uniqueCandidates([candidate]).length) return {reason:'quality'};
      try {
        return {asset:await cacheAsset(candidate,kind,{...context,broadcast:true,archivalVisual:candidate.archival===true,
          archiveVisual:['Internet Archive','NOAA Ocean Exploration'].includes(candidate.provider),
          minimumVisualBytes,visualDeadline:deadline,clipDeadline:deadline})};
      } catch(error) {
        return {reason:deadline.aborted?'unmeasured':error.visualRejection??'quality',failure:error.providerFailure};
      }
    },
  });
  const illustrationScenes=scenesNeedingArtwork(scenes,result,project,illustrated);
  const artifacts=[];
  const useGeminiArtwork=illustrated&&project.generatedPlan?.provider==='gemini'&&
    productionChoice(project.prompt,project.sourceMode)!=='recorded';
  const geminiScenes=useGeminiArtwork?illustrationScenes.filter(scene=>scene.visualMode!=='diagram'):[];
  if(illustrationScenes.length)emit?.(geminiScenes.length?'Drawing illustrated scenes from the Gemini storyboard':'Preparing original local illustrations');
  const geminiArt=geminiScenes.length?await generateGeminiSceneArtwork(project,geminiScenes,settings,{
    suppliedImages:options.storyboardImages,
    onBatch:({complete,total,attempt})=>emit?.((options.storyboardImages?'Reviewing supplied artwork for':attempt>1?'Revising':'Drawing and reviewing')+' scene '+(complete+1)+' of '+total),
  }):null;
  const definedCast=project.generatedPlan?.storyBrief?.cast?.length>0;
  let comfy=!geminiArt&&!project.offline&&!definedCast&&illustrationScenes.some(scene=>scene.visualMode!=='diagram')?await configuredLocalComfyUI():null;
  for(const scene of illustrationScenes) {
    const drawing=geminiArt?.get(scene.sceneId);
    if(geminiArt&&scene.visualMode!=='diagram'&&!drawing) {
      throw new Error('Gemini scene artwork is missing for '+scene.heading+'. Try building the project again.');
    }
    const art=drawing??illustrationArtwork(project,scene);
    if(comfy&&scene.visualMode!=='diagram'&&!art.motionPreset) {
      try {
        const response=await comfy(project,scene);
        if(response) {
          artifacts.push(await storeStudioIllustration(await readResponseBytes(response),art,scene,context,true));
          continue;
        }
      } catch { /* unverified local model output falls back to deterministic artwork */ }
      comfy=null;
      emit?.('Local ComfyUI was unavailable or did not supply a verified PNG. Using original vector artwork.');
    }
    let png=art.png;
    if(!png) {
      const {default:sharp}=await import('sharp');
      png=await sharp(Buffer.from(art.svg)).png().toBuffer();
    }
    artifacts.push(await storeStudioIllustration(png,art,scene,context));
  }
  if(result.clips.length||result.photos.length) {
    emit?.('Verified source credits and media for '+result.clips.length+' clips and '+result.photos.length+' photographs or diagrams');
  }
  const assetProviders=[...new Set(artifacts.map(({provider})=>provider))];
  const discovery=[...result.discovery,...assetProviders.map(provider=>{
    const prepared=artifacts.filter(asset=>asset.provider===provider);
    return {provider,kind:'photo',query:'Scoped local original illustrations',state:'searched',possibleMatches:prepared.length,
      verifiedMatches:prepared.length,requestedSceneIds:prepared.flatMap(asset=>asset.sceneIds)};
  })];
  return {...result,photos:[...result.photos,...artifacts],discovery,alternates:[]};
}

// Broad internet fallback for open (non-roster) animal/nature briefs: query
// Wikimedia Commons namespace 6 (.ogg/.wav/.mp3) and the Internet Archive
// with the subject, its audio/visual query variants and call aliases. Any
// validated recording wins; a miss degrades to a licensed ambience bed
// instead of failing the project.
async function searchOpenInternetAudio(project, context) {
  const subjects = [...new Set([
    project.primarySubject, project.subject,
    ...(Array.isArray(project.audioQueries) ? project.audioQueries : []),
    ...(Array.isArray(project.visualQueries) ? project.visualQueries.slice(0, 2) : []),
  ].filter((value) => typeof value === 'string' && value.trim()))].slice(0, 4);
  if (!subjects.length) return null;
  const settled = await Promise.allSettled(subjects.flatMap((subject) => [
    commons('call', {common: subject, scientific: subject, terms: [subject]}),
    internetArchive(subject, false, {}),
  ]));
  const candidates = flattenSettled(settled);
  if (!candidates.length) return null;
  const [found] = await validateCandidates(candidates.slice(0, 9), 'call', context, 1);
  return found ?? null;
}

async function fallbackAmbienceBed(project, context) {
  const scope = {habitat: project.setting || project.location?.habitat || '',
    vibe: typeof project.vibe === 'string' ? project.vibe : ''};
  const character = ambienceSearch(scope);
  const candidates = [...(curatedAmbience[character] ?? curatedAmbience['forest wind'])];
  const [bed] = await validateCandidates(candidates, 'ambience', context, 1);
  return bed ?? null;
}

async function prepareOpenAssets(project, settings, options, context) {
  const helpers=universalHelpers(context);
  const matchesRequestedCall=({call,ambience})=>Boolean(call||ambience?.audioRole==='featured');
  const cacheFolder=join(options.root ?? process.cwd(),'data','open-asset-selections');
  const cacheKey=sha256(JSON.stringify([4,project.visualQueries,project.audioQueries,project.audioKind,project.location?.label,
    ...['pexels','pixabay','freesound','freesoundCommercial','jamendo','jamendoCommercial'].map(key=>Boolean(settings[key]))])).slice(0,24);
  const file=join(cacheFolder,cacheKey+'.json');
  await mkdir(cacheFolder,{recursive:true});
  if(!options.refresh){
    try {
      const saved=JSON.parse(await readFile(file,'utf8'));
      if(Date.now()-saved.cachedAt < 24*60*60*1000){
        const [photos,clips,call,ambience,background]=await Promise.all([
          helpers.validate(saved.photos,'photo',4),
          helpers.validate(saved.clips.map(clip=>({...clip,...clipPresentation(clip)})),'clip',2),
          saved.call?cacheAsset(saved.call,'call',context):null,
          cacheAsset(saved.ambience,'ambience',context),
          saved.background?cacheAsset(saved.background,'ambience',context):null,
        ]);
        if(photos.length+clips.length>0&&(!project.requiresSubjectAudio||matchesRequestedCall({call,ambience}))){
          options.emit?.('Reusing checksum-verified visuals and separately sourced sound');
          return {photos,clips,call,ambience,background,alternates:[],discovery:saved.discovery,fieldGuide:fieldGuideFor(project)};
        }
      }
    } catch { /* changed or unavailable assets are rediscovered */ }
  }
  options.emit?.('Searching online catalogs for licensed footage, photographs and sound');
  const [picture,sound]=await Promise.allSettled([
    discoverUniversalVisuals(project,settings,helpers),discoverUniversalAudio(project,settings,helpers),
  ]);
  if(picture.status==='rejected') throw picture.reason;
  const {photos=[],clips=[],discovery}=picture.value;
  let call=null, ambience=null, background=null;
  if(sound.status==='fulfilled') {
    ({call=null,ambience,background=null}=sound.value);
  } else if(!isMissingSource(sound.reason)) {
    throw sound.reason;
  }
  if(!photos.length && !clips.length) throw Object.assign(
    sourceMatchError('No licensed high-resolution visual matched “'+project.subject+'”.'),{discovery});
  // Expanded internet search (Commons namespace 6 + Internet Archive
  // aliases) runs before this brief can fail: a missing featured recording
  // is no longer fatal. The project falls back to a licensed ambience bed
  // and its SEO package honestly reports a soundscape.
  if(!matchesRequestedCall({call,ambience})) {
    options.emit?.('Searching Wikimedia Commons and Internet Archive for a matching animal recording');
    const fallbackCall = await searchOpenInternetAudio(project, context).catch(() => null);
    if(fallbackCall && !call) call = fallbackCall;
  }
  if(!ambience) ambience = await fallbackAmbienceBed(project, context).catch(() => null);
  if(!ambience && call) ambience = {...call, audioRole: 'featured'};
  if(project.requiresSubjectAudio&&!matchesRequestedCall({call,ambience})) {
    options.emit?.('No verified animal recording matched “'+(project.primarySubject||project.subject)+'”. Continuing with a licensed nature soundscape instead.');
  }
  if(!ambience) throw Object.assign(sourceMatchError('No licensed recording matched this scene or its sound environment.'),{discovery});
  const cite=asset=>{
    if(!asset) return null;
    const {path:_path,url:_url,...record}=asset;
    return record;
  };
  const result={photos,clips,call,ambience,background,alternates:[],discovery,fieldGuide:fieldGuideFor(project)};
  const serial={cachedAt:Date.now(),discovery,photos:photos.map(cite),clips:clips.map(cite),call:cite(call),
    ambience:cite(ambience),background:cite(background)};
  await writeFile(file,JSON.stringify(serial,null,2)+'\n','utf8');
  options.emit?.('Verified '+(photos.length+clips.length)+' visual sources and matching sound');
  return result;
}

async function sameCaptureAudio(clip,context) {
  const temporary=join(context.directory,'.extract-'+randomUUID()+'.flac');
  try {
    await exec(context.ffmpeg,['-nostdin','-v','error','-xerror','-i',clip.path,'-vn','-map','0:a:0',
      '-af','aresample=48000:first_pts=0','-c:a','flac',temporary],{windowsHide:true,timeout:25000});
    const bytes=await readFile(temporary);
    if(bytes.length<10000) throw new Error('The original clip has no usable soundtrack.');
    const digest=sha256(bytes);
    const file='sync-audio-'+digest.slice(0,24)+'.flac';
    const path=join(context.directory,file);
    await writeFile(path,bytes,{flag:'wx'}).catch(async error=>{
      if(error.code!=='EEXIST'||sha256(await readFile(path))!==digest) throw error;
    });
    return {...clip,kind:'call',path,file,url:'/cache/'+file,sha256:digest,bytes:bytes.length,captureSha256:clip.sha256};
  } finally {
    await rm(temporary,{force:true});
  }
}

function matchesCaptureArea(source,scope) {
  if(!scope.requested) return true;
  const score=placeScore(source,scope);
  if(scopeCategories.test(scope.label)&&!scope.state) {
    if(/^Western /i.test(scope.label)) return westernStates.test(source.location);
    return /^(?:North America|Worldwide|Global)$/i.test(scope.label);
  }
  const precise=scope.label&&folded(scope.label)!==folded(scope.state)&&folded(scope.label)!==folded(scope.country)&&
    !(/^United States|^US(?:A)?$/i.test(scope.label));
  return score>=(precise?130:scope.state?100:25);
}

export async function prepareAssets(project, settings = {}, options = {}) {
  const root=options.root ?? process.cwd();
  const context={directory:join(root,'public','cache'),ffmpeg:options.ffmpeg ?? 'ffmpeg',ffprobe:options.ffprobe ?? 'ffprobe'};
  await mkdir(context.directory,{recursive:true});
  if(project.productionMode===UNIVERSAL_STUDIO) return prepareBroadcastVisuals(project,settings,context,options);
  const capture=synchronizedFieldSource(project.species);
  const mayUseCapture=capture&&(project.requiresSynchronizedWildlife||project.format==='short'&&project.requiresSubjectAudio);
  if(project.requiresSynchronizedWildlife||mayUseCapture) {
    const scoped=project.species?scopeFor(project):null;
    if(capture&&scoped&&matchesCaptureArea(capture,scoped)) {
      options.emit?.('Checking licensed footage with its original recorded sound');
      try {
        const clip=describeProvenance(await cacheAsset(capture,'clip',context),scoped);
        const call=await sameCaptureAudio(clip,context);
        return {photos:[],clips:[clip],call,ambience:null,alternates:[],fieldGuide:fieldGuideFor(project)};
      } catch(error) {
        if(project.requiresSynchronizedWildlife) throw sourceMatchError('The verified synchronized source could not be opened: '+
          String(error.code??error.message).split('\n')[0].slice(0,180));
        options.emit?.('The same-recording footage is temporarily unavailable. Checking independent licensed sources');
      }
    } else if(project.requiresSynchronizedWildlife) {
      throw sourceMatchError('No verified same-recording footage and call matched '+
        (project.species?.common??project.primarySubject??project.subject)+(scoped?.requested?' in '+scoped.label:'')+
        '. Choose a different species or remove the same-recording requirement to use separately credited sources.');
    }
  }
  if(!project.species) return prepareOpenAssets(project,settings,options,context);
  const parsedSpecies = project.species;
  const species = parsedSpecies?.common === 'Grizzly Bear' && parsedSpecies.scientific === 'Ursus arctos'
    ? {...parsedSpecies, scientific: 'Ursus arctos horribilis'} : parsedSpecies;
  if (!species?.common || !/^[A-Za-z][a-z]+(?: [A-Za-z][a-z-]+){1,2}$/.test(species.scientific)) {
    throw new Error('The wildlife catalog must supply the common and scientific species names');
  }
  const catalog = join(root, 'data', 'asset-selections');
  const scoped = scopeFor(project);
  await mkdir(catalog,{recursive:true});
  const providerScope = [Boolean(settings.xenoCanto ?? settings.xenoCantoKey ?? settings.xenocanto), Boolean(settings.freesoundCommercial && settings.freesound)];
  const scopeId = [provenanceVersion, species.scientific, scoped.label, scoped.state, scoped.country, scoped.region, scoped.requested,
    ambienceSearch(scoped), ...providerScope].join('|');
  const selection = join(catalog, sha256(scopeId).slice(0, 24) + '.json');
  const saved = options.refresh ? null : await cachedSelection(selection, context).catch(() => null);
  const existing = project.requiresSubjectAudio && !saved?.[1] ? null : saved;
  if (existing) options.emit?.('Reusing checksum-verified assets and actual recording locations');
  else options.emit?.('Looking up licensed wildlife media' + (scoped.requested && scoped.label ? ' for ' + scoped.label : ''));
  const locate = existing ? null : await resolveINatPlace(scoped);
  const knownClipMissing = curatedClips.has(species.scientific.toLowerCase()) && !existing?.[3]?.length;
  const lookUpClip = existing?.[3] === undefined || knownClipMissing;
  const clipPromise = lookUpClip ? prepareClips(species, settings, context, scoped).catch(() => []) : Promise.resolve(existing[3]);
  const findCall=()=>prepareCall(species,settings,context,scoped,locate);
  const [photos, call, ambience] = existing ?? await Promise.all([
    preparePhotos(species, settings, context, scoped, locate),
    project.requiresSubjectAudio ? findCall() : findCall().catch(()=>null),
    prepareAmbience(species, settings, context, scoped),
  ]);
  const clips = await clipPromise;
  if (!existing || lookUpClip) {
    const cite = (record) => {
      if(!record) return null;
      const {path:_path,url:_url,file:_file,...asset}=record;
      return asset;
    };
    await writeFile(selection, JSON.stringify({
      cachedAt: Date.now(), species: species.scientific, scope: scoped, photos: photos.map(cite),
      call: cite(call), ambience: cite(ambience), clips: clips.map(cite),
    }, null, 2) + '\n', 'utf8');
  }
  options.emit?.('Verified ' + photos.length + ' photo' + (photos.length === 1 ? '' : 's') + (call?' and the field recordings':' and an environmental soundtrack'));
  const provenance = (asset) => asset ? describeProvenance(asset, scoped) : null;
  return {
    photos: photos.slice(0, 5).map(provenance), alternates: photos.slice(5).map(provenance), call: provenance(call),
    ambience: provenance(ambience), clips: clips.map(provenance), fieldGuide: fieldGuideFor(project),
  };
}
