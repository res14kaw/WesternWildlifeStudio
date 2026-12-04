const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const searchBudgetMs = 7000;
const npsLicense = 'https://www.nps.gov/aboutus/disclaimer.htm';
const npsAudio =
  'https://www.nps.gov/nps-audiovideo/legacy/mp3/nri/avElement/nri-';

const wordsToIgnore = new Set([
  'about', 'ambient', 'ambience', 'and', 'at', 'audio', 'create', 'field',
  'for', 'from', 'in', 'make', 'music', 'night', 'of', 'on', 'recording',
  'recordings', 'relax', 'relaxing', 'scene', 'short', 'sound', 'soundscape',
  'sounds', 'the', 'vintage', 'video', 'with',
]);
const syntheticAudio = /\b(?:ai[ -]generated|recreation|recreated|simulated|synthesized|sound[ -]design|stock music|music composition generated|text[ -]to[ -]speech)\b/i;
const unwantedSpeech = /\b(?:podcast|audiobook|interview|dialogue|narration|spoken word|documentary audio|pronunciation)\b/i;
const recordingEvidence = /\b(?:field[ -]recording|hydrophone|recorded (?:at|in|by|on|with|from|using)|soundscape|environmental sound|ambient sound|outdoor recording|nature recording)\b/i;

const ocean = /\b(?:seawater|sea|ocean|marine|coastal|reef|offshore|seabed|undersea|bathypelagic|abyssal|hadal)\b/i;

const environments = [
  {id:'underwater', match:/\b(?:underwater|undersea|deep[ -]+(?:ocean|sea)|abyssal|bathypelagic|hadal|hydrophone)\b/i,
    query:'underwater ocean hydrophone field recording', evidence:/\b(?:underwater|undersea|hydrophone|seabed)\b/i},
  {id:'thunder', match:/\b(?:thunderstorms?|rolling thunder|lightning storm|thunder)\b/i,
    query:'thunderstorm rain field recording', evidence:/\b(?:thunderstorms?|rolling thunder|thunder)\b/i},
  {id:'rain', match:/\b(?:rain|rainy|rainfall|drizzle)\b/i,
    query:'rainfall field recording', evidence:/\b(?:rain|rainy|rainfall|drizzle)\b/i},
  {id:'river', match:/\b(?:waterfalls?|brooks?|rivers?|creeks?|rapids)\b/i,
    query:'flowing water stream field recording', evidence:/\b(?:flowing water|waterfalls?|brooks?|rivers?|creeks?|rapids|stream)\b/i},
  {id:'surf', match:/\b(?:surf|ocean waves|ocean|sea|beaches?|coast|shoreline|seashore)\b/i,
    query:'ocean surf shoreline field recording', evidence:/\b(?:ocean waves|ocean surf|seashore|shoreline waves|surf|waves on (?:a|the) beach)\b/i},
  {id:'forest', match:/\b(?:woods|woodlands?|forest|jungle|rainforest|trees)\b/i,
    query:'forest wind woodland field recording', evidence:/\b(?:woods|woodlands?|forest|jungle|rainforest|trees)\b/i},
  {id:'wind', match:/\b(?:desert|canyon|prairie|grassland|tundra|mountain wind)\b/i,
    query:'outdoor wind desert field recording', evidence:/\b(?:outdoor wind|wind|breeze)\b/i},
  {id:'urban', match:/\b(?:streets?|downtown|urban|city|traffic|neighborhood)\b/i,
    query:'city street ambience field recording', evidence:/\b(?:streets?|downtown|urban|city|traffic)\b/i},
  {id:'fire', match:/\b(?:campfire|fireplace|crackling fire)\b/i,
    query:'crackling fire field recording', evidence:/\b(?:campfire|fireplace|crackling fire)\b/i},
];

function nps(source, mediaUrl, label, location = '', credit = 'National Park Service') {
  return {provider:'National Park Service', source, mediaUrl, credit, label, location,
    license:'Public domain (U.S. Government work)', licenseUrl:npsLicense, audioRole:'ambience'};
}

// Small reference recordings are fallback sources for these environments, independent of subject discovery.
const referenceAmbience = {
  underwater: nps('https://www.nps.gov/media/video/view.htm?id=90FE7E1C-68D6-4F83-A73D-AA713159F926',
    'https://www.nps.gov/nps-audiovideo/audiovideo/2f574049-3325-446c-a8ac-2e5b31e9e32f.mp3',
    'Underwater hydrophone ambience · wind at the sea surface', 'Glacier Bay National Park, Alaska, United States',
    'C. Gabriele / National Park Service'),
  thunder: nps('https://www.nps.gov/subjects/sound/sounds-thunder.htm', npsAudio + 'Thunder.mp3',
    'Rain and rolling thunder'),
  rain: {
    provider:'BigSoundBank', source:'https://bigsoundbank.com/rain-under-an-umbrella-s2679.html',
    mediaUrl:'https://bigsoundbank.com/UPLOAD/mp3/2679.mp3', credit:'Pierre Sibanarco',
    location:'Cauterets, France', label:'Street rain heard under an umbrella',
    license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', audioRole:'ambience',
  },
  surf: nps('https://www.nps.gov/subjects/sound/sounds-ocean.htm', npsAudio + 'OceanOlympicNP.mp3',
    'Ocean surf with distant gulls', 'Olympic National Park, Washington, United States'),
  river: nps('https://www.nps.gov/subjects/sound/sounds-stream.htm', npsAudio + 'StreamMUWO.mp3',
    'Flowing forest stream', 'Muir Woods National Monument, California, United States'),
  forest: {
    provider:'BigSoundBank', source:'https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html',
    mediaUrl:'https://bigsoundbank.com/UPLOAD/mp3/0904.mp3', credit:'Joseph Sardin / BigSoundBank',
    location:'Rambouillet Forest, France', label:'Forest wind through trees',
    license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', audioRole:'ambience',
  },
};

const rainBackup = {
  provider:'Wikimedia Commons', source:'https://commons.wikimedia.org/wiki/File:SV100344.ogg',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/a/a0/SV100344.ogg',
  credit:'Shizhao', location:'', label:'Field recording of falling rain',
  license:'Public domain (dedicated by the recordist)',
  licenseUrl:'https://commons.wikimedia.org/wiki/File:SV100344.ogg#Licensing', audioRole:'ambience',
};

const jazzReference = {
  provider:'Wikimedia Commons', source:'https://commons.wikimedia.org/wiki/File:Jazz-Guitar.ogg',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/4/40/Jazz-Guitar.ogg',
  credit:'Serolillo', location:'', label:'Original instrumental jazz guitar',
  license:'CC BY 2.5', licenseUrl:'https://creativecommons.org/licenses/by/2.5/', audioRole:'music',
};

function terms(value) {
  return [...new Set(String(value ?? '').toLowerCase().match(/[a-z][a-z0-9-]{1,}/g) ?? [])]
    .filter(word => !wordsToIgnore.has(word));
}

function queryText(value, plain) {
  return plain(value).replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function looksLikeAudio(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      /\.(?:mp3|wav|flac|ogg|oga|opus|m4a)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function sourceLocation(value, plain) {
  return plain(value).match(/\b(?:recorded in|recorded at|recording location\s*:)\s+([^.!?\r\n]{3,120})/i)?.[1] ?? '';
}

function rationale(intent, plain) {
  const supplied = Array.isArray(intent.audioQueries) ? intent.audioQueries : [];
  const full = [intent.audioContext, intent.setting, intent.subject, intent.primarySubject].map(plain).join(' ');
  const environment = environments.find(item => item.match.test(full));
  const marine = environment?.id === 'underwater' && ocean.test(full);
  const music = intent.audioKind === 'music';
  const subject = plain(intent.primarySubject || intent.subject);
  const keywords = terms(music ? subject.replace(/\b(?:street|rainy|rain|city|fire|forest|river|cafe)\b/gi, '') : subject);
  const jazz = music && /\bjazz\b/i.test(full);
  const instrument = music ? full.match(/\b(?:pianos?|guitars?|saxophones?|trumpets?|clarinets?|violins?|cellos?|flutes?|drums?)\b/i)?.[0].toLowerCase().replace(/s$/, '') : null;
  const specific = queryText(supplied[0] || subject, plain);
  const broad = queryText(music ? (jazz ? (instrument ? instrument + ' ' : '') + 'instrumental jazz' : supplied[1] || subject)
    : environment?.query || supplied[1] || subject + ' field recording', plain);
  const queries = [...new Set([specific, broad].filter(Boolean))];
  return {environment, marine, music, keywords, jazz, instrument, queries, location:plain(intent.location?.label)};
}

function matchScore(candidate, context) {
  const title = candidate.label;
  const description = candidate.description || '';
  const evidence = title + ' ' + description;
  if (/\b(?:ai[ -]generated|text[ -]to[ -]speech)\b/i.test(evidence) || unwantedSpeech.test(title)) return 0;
  if (!context.music && syntheticAudio.test(evidence)) return 0;
  const tokens = new Set(terms(evidence));
  const matched = context.keywords.filter(keyword => tokens.has(keyword)).length;
  if (context.music) {
    if (context.jazz && !/\bjazz\b/i.test(evidence)) return 0;
    if (context.instrument && !tokens.has(context.instrument)) return 0;
    if (!context.jazz && (context.keywords.length ? !matched : !/\b(?:music|instrumental)\b/i.test(evidence))) return 0;
    // Music needs positive recording/composition ownership evidence from its own source.
    if (!candidate.originalMusic || /\b(?:digitized|remaster(?:ed)?|gramophone record|cover recording|cover of|national anthem)\b/i.test(evidence)) return 0;
    return 30 + matched * 5 + (/\binstrumental\b/i.test(evidence) ? 8 : 0);
  }
  if (/\b(?:song|instrumental|electronic music|soundtrack|piano music|playlist)\b/i.test(title)) return 0;
  if (context.environment) {
    if (!context.environment.evidence.test(evidence)) return 0;
    if (context.marine && !ocean.test(evidence)) return 0;
    // Quiet underwater ambience should not be an isolated species or engine demonstration.
    if (context.environment.id === 'underwater' &&
        /\b(?:whale calls?|whale song|dolphin clicks?|ship noise|ship traffic|boat engine|boat motors?|marine mammal vocalizations?)\b/i.test(title)) return 0;
    if (!recordingEvidence.test(evidence)) return 0;
    return 35 + matched * 3 + (context.environment.evidence.test(title) ? 12 : 0);
  }
  if (matched < Math.max(1, Math.ceil(context.keywords.length * 0.5)) || !recordingEvidence.test(evidence)) return 0;
  return 20 + matched * 6;
}

function rank(candidates, context) {
  const seen = new Set();
  return candidates.map(candidate => {
    const match = matchScore(candidate, context);
    const local = context.location && candidate.location?.toLowerCase().includes(context.location.toLowerCase());
    return {candidate, match, score:match + (local ? 30 : 0)};
  }).filter(item => item.match > 0).sort((a, b) => b.score - a.score)
    .map(item => item.candidate)
    .filter(item => item.mediaUrl && !seen.has(item.mediaUrl) && seen.add(item.mediaUrl));
}

async function commonsAudio(query, {getJson, openLicense, plain}, deadline) {
  const data = await getJson('https://commons.wikimedia.org/w/api.php', {
    action:'query', generator:'search', gsrnamespace:6, gsrlimit:8, prop:'imageinfo',
    iiprop:'url|mime|size|extmetadata',
    iiextmetadatafilter:'Artist|Credit|LicenseUrl|ImageDescription|ObjectName|Categories|Restrictions',
    gsrsearch:query + ' filetype:audio', format:'json', formatversion:2,
  }, {attempts:1, deadline});
  return (data.query?.pages ?? []).flatMap(page => {
    const item = page.imageinfo?.[0];
    if (!/^(?:audio\/|application\/ogg$)/.test(item?.mime ?? '') || item.size > MAX_MEDIA_BYTES || !looksLikeAudio(item.url)) return [];
    const meta = item.extmetadata || {};
    const value = key => plain(meta[key]?.value);
    const license = openLicense(value('LicenseUrl'));
    const credit = value('Artist');
    const rightsFlags = value('Restrictions');
    if (!license || !credit || rightsFlags) return [];
    const label = value('ObjectName') || plain(page.title.replace(/^File:/, '').replace(/\.[^.]+$/, ''));
    const description = [value('ImageDescription'), value('Categories'), value('Credit')].join(' ');
    return [{...license, mediaUrl:item.url, source:item.descriptionurl || 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(page.title), credit,
      label, description, provider:'Wikimedia Commons', location:sourceLocation(value('ImageDescription'), plain),
      originalMusic:/\b(?:own work|original composition|written and (?:recorded|played|performed) by)\b/i.test(value('Credit') + ' ' + value('ImageDescription'))}];
  });
}

async function archiveAudio(query, {getJson, openLicense, plain}, deadline) {
  const bits = terms(query).slice(0, 5).map(term => /(field|recording|soundscape)/.test(term) ? '' : term).filter(Boolean);
  if (!bits.length) return [];
  const search = bits.map(word => '"' + word + '"').join(' AND ');
  const data = await getJson('https://archive.org/advancedsearch.php', {
    q:'mediatype:audio AND (' + search + ') AND (licenseurl:*creativecommons.org*)',
    fl:'identifier,title', rows:5, page:1, output:'json',
  }, {attempts:1, deadline});
  const records = (data.response?.docs ?? []).filter(item => /^[A-Za-z0-9_.-]+$/.test(item.identifier)).slice(0, 3);
  return flatten(await Promise.allSettled(records.map(async ({identifier}) => {
    const record = await getJson('https://archive.org/metadata/' + identifier, {}, {attempts:1, deadline});
    const entry = record.metadata || {};
    const source = 'https://archive.org/details/' + identifier;
    const license = openLicense(Array.isArray(entry.licenseurl) ? entry.licenseurl[0] : entry.licenseurl);
    const credit = plain(entry.creator);
    const label = plain(entry.title);
    const description = [plain(entry.description), plain(entry.subject)].join(' ');
    if (!license || !credit || !label) return [];
    const originals = (record.files || []).filter(item => item.source === 'original' &&
      /\.(?:mp3|wav|flac|ogg|oga|opus|m4a)$/i.test(item.name) && !item.name.includes('/') && !item.name.includes('\\') &&
      Number(item.size) > 0 && Number(item.size) <= MAX_MEDIA_BYTES && (!item.private || item.private === 'false'));
    // A license on an upload does not identify individual songs in a compilation.
    if (originals.length !== 1) return [];
    const mediaUrl = 'https://archive.org/download/' + identifier + '/' + encodeURIComponent(originals[0].name);
    return [{...license, mediaUrl, source, credit, label, description, provider:'Internet Archive',
      location:plain(entry.coverage) || sourceLocation(description, plain), originalMusic:
        /\b(?:original (?:composition|song|music)|composed and (?:recorded|performed) by)\b/i.test(description)}];
  })));
}

async function openverseAudio(query, context, {getJson, openLicense, plain}, deadline) {
  const data = await getJson('https://api.openverse.org/v1/audio/', {
    q:query, page_size:8, license:'cc0,pdm,by,by-sa', mature:false,
    ...(context.music ? {category:'music'} : {}),
  }, {attempts:1, deadline});
  return (data.results ?? []).flatMap(item => {
    if (!looksLikeAudio(item.url)) return [];
    const host = new URL(item.url).hostname;
    // The shared validator independently limits redirects. Indexed results cannot confer provider permission.
    if (!/^(?:[a-z0-9-]+\.)*(?:wikimedia\.org|archive\.org)$/.test(host)) return [];
    const license = openLicense(item.license_url);
    const description = (item.tags || []).map(tag => plain(tag.name)).join(' ');
    const credit = plain(item.creator);
    const label = plain(item.title);
    if (!license || !credit || !label || !item.foreign_landing_url) return [];
    return [{...license, mediaUrl:item.url, source:item.foreign_landing_url, credit, label, description,
      provider:'Openverse / ' + plain(item.source || item.provider), location:'', originalMusic:false}];
  });
}

async function freesoundAudio(query, context, settings, {getJson, openLicense, plain}, deadline) {
  const token = settings.freesound ?? settings.freesoundKey ?? settings.freesoundApiKey;
  if (!(token && settings.freesoundCommercial === true)) return [];
  const data = await getJson('https://freesound.org/apiv2/search/', {
    query, filter:'license:("Creative Commons 0" OR "Attribution") duration:[9 TO 300]',
    fields:'id,name,description,tags,username,license,url,previews', page_size:10, sort:'score',
  }, {attempts:1, deadline, headers:{Authorization:'Token ' + token}});
  return (data.results ?? []).flatMap(item => {
    const license = openLicense(item.license);
    const mediaUrl = item.previews?.['preview-hq-mp3'] ?? item.previews?.['preview-hq-ogg'];
    const credit = plain(item.username);
    const label = plain(item.name);
    const description = [plain(item.description), ...((item.tags || []).map(plain))].join(' ');
    if (!license || !looksLikeAudio(mediaUrl) || !credit || !label || !item.url) return [];
    return [{...license, mediaUrl, source:item.url, credit, label, description, provider:'Freesound',
      location:sourceLocation(item.description, plain), originalMusic:context.music &&
        /\b(?:my original (?:composition|song|music)|i (?:composed|wrote) (?:and recorded )?this)\b/i.test(description)}];
  });
}

async function jamendoMusic(query, context, settings, {getJson, openLicense, plain}, deadline) {
  // Jamendo's standard API terms allow free noncommercial access only.
  const clientId = settings.jamendo;
  if (!context.music || settings.jamendoCommercial !== true || !clientId) return [];
  const data = await getJson('https://api.jamendo.com/v3.0/tracks/', {
    client_id:clientId, search:query, format:'json', limit:6, ccnc:false, ccnd:false, ccsa:false,
    content_id_free:true, vocalinstrumental:'instrumental', audiodlformat:'mp32',
    include:'musicinfo', groupby:'artist_id', durationbetween:'12_600',
  }, {attempts:1, deadline});
  if (data.headers?.status !== 'success' || !Array.isArray(data.results)) return [];

  return data.results.slice(0, 6).flatMap(item => {
    const id = String(item.id ?? '');
    const duration = Number(item.duration);
    const musicInfo = item.musicinfo ?? {};
    if (!/^\d{1,12}$/.test(id) || !Number.isFinite(duration) || duration < 12 || duration > 600 ||
        item.audiodownload_allowed !== true || item.content_id_free !== true ||
        musicInfo.vocalinstrumental !== 'instrumental') return [];
    const license = openLicense(item.license_ccurl);
    const ccReuse = /^https:\/\/creativecommons\.org\/(?:licenses\/by\/(?:[1-4]\.0|2\.5)(?:\/[a-z-]+)?|publicdomain\/zero\/1\.0)\/$/;
    if (!license || !ccReuse.test(license.licenseUrl)) return [];
    const artist = plain(item.artist_name);
    const label = plain(item.name);
    if (!artist || !label) return [];

    let download;
    try { download = new URL(item.audiodownload); }
    catch { return []; }
    if (download.protocol !== 'https:' || download.port || download.username || download.password ||
        download.search || download.hash || !/^prod-[1-9][0-9]{0,3}\.storage\.jamendo\.com$/.test(download.hostname) ||
        download.pathname !== '/download/track/' + id + '/mp32/') return [];

    const tags = musicInfo.tags ?? {};
    const description = ['Instrumental', ...['genres','instruments','vartags'].flatMap(key =>
      Array.isArray(tags[key]) ? tags[key].slice(0, 10).map(plain) : [])].join(' ');
    return [{...license, mediaUrl:download.href, source:'https://www.jamendo.com/track/' + id,
      credit:artist + ' / Jamendo Music', label, description, provider:'Jamendo Music', location:'',
      originalMusic:true, contentIdFreeReported:true}];
  });
}
function flatten(settled) {
  return settled.flatMap(item => item.status === 'fulfilled' ? item.value : []);
}

async function search(context, settings, helpers) {
  if (!context.queries.length) return [];
  const [specific, broad = specific] = context.queries;
  // Search calls share a small budget. Slow public catalogs cannot hold the renderer indefinitely.
  const deadline = AbortSignal.timeout(searchBudgetMs);
  return flatten(await Promise.allSettled([
    commonsAudio(specific, helpers, deadline),
    ...(specific === broad ? [] : [commonsAudio(broad, helpers, deadline)]),
    archiveAudio(specific, helpers, deadline),
    openverseAudio(broad, context, helpers, deadline),
    freesoundAudio(broad, context, settings, helpers, deadline),
    jamendoMusic(broad, context, settings, helpers, deadline),
  ]));
}

export async function discoverUniversalAudio(intent, settings, helpers) {
  const context = rationale(intent, helpers.plain);
  const matches = rank(await search(context, settings, helpers), context).slice(0, 4);
  const fallback = context.jazz && (!context.instrument || context.instrument === 'guitar') ? [jazzReference] : [];
  const usable = matches.map(({description:_description, originalMusic:_originalMusic, ...asset}) => ({
    ...asset, audioRole:context.music ? 'music' : 'ambience',
  }));
  const environmental = context.environment?.id === 'rain' ? [referenceAmbience.rain, rainBackup]
    : (context.environment?.id === 'underwater' && !context.marine ? [] : [referenceAmbience[context.environment?.id]].filter(Boolean));
  const [ambience] = await helpers.validate([...usable, ...(context.music ? fallback : environmental)], 'ambience', 1);
  if (!ambience) {
    const requested = context.music ? 'music for this genre' : context.environment?.query ?? 'a soundscape for this topic';
    throw new Error('No verified, reusable recording was available for ' + requested + '. Try a different sound setting.');
  }
  const [background] = context.music && environmental.length ? await helpers.validate(environmental, 'ambience', 1) : [];
  return {call:null, ambience, ...(background ? {background} : {})};
}
