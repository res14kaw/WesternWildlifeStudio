import {UNIVERSAL_STUDIO} from './production-mode.mjs';

const maxBytes = 24 * 1024 * 1024;
const wikimediaAgent = 'WesternWildlifeStudio/1.0 (https://www.youtube.com/channel/UC0ylLr49b5EY8PB3Zy5uybg)';
const commonsApi = 'https://commons.wikimedia.org/w/api.php';
const openverseApi = 'https://api.openverse.org/v1/images/';
const nasaApi = 'https://images-api.nasa.gov/search';
const inatApi = 'https://api.inaturalist.org/v1/observations';
const duckDuckGoSearch = 'https://html.duckduckgo.com/html/';
const infantPhotoReferences = ['File:Sleeping newborn infant.jpg','File:Mother and newborn baby, Moscow, Russia.jpg'];
// This image shows a bare torso; the file's generic sleeping-baby caption does not describe that crop.
const unsuitableInfantPhotos = new Set(["File:Sleeping baby, Baby's dreams, Moscow, Russia.jpg"]);
const excluded = /\b(?:ai[- ]generated|created with ai|generative ai|artificial intelligence|midjourney|dall[. -]?e|stable diffusion|illustration|clipart|diagram|rendering|animation|reconstruction|collage|wallpaper|mockup|map showing|tshirt|logo|specimen|taxidermy|artist.s impression)\b/i;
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
  const subject = asVisual(rawSubject);
  const eagleIsBird = words(subject).includes('eagle') && !nonBirdEagle.test(rawSubject+' '+setting+' '+(intent.prompt ?? ''));
  // The reference recording for a general gorilla brief documents western lowland gorillas.
  const westernGorillaReference = /^gorillas?$/i.test(norm(subject)) && !/\b(?:eastern|mountain|cross river)\b/i.test(intent.prompt ?? '');
  const alternates = sourceQueries.map(value => asVisual(plain(typeof value === 'string' ? value : value.text ?? value.query)))
    .filter(query => query.length > 2);
  const infantPortrait = isBaby && coreInfantSubject(subject);
  const additions = eagleIsBird ? ['eagle bird of prey','eagle bird'] :
    westernGorillaReference ? ['western lowland gorilla','Gorilla gorilla gorilla'] :
      (livelyInfant ? ['smiling infant','laughing baby','happy baby portrait'] :
        infantPortrait ? ['baby infant','newborn baby photograph','sleeping newborn infant'] : []);
  const preferred=intent.productionMode===UNIVERSAL_STUDIO&&Array.isArray(intent.preferredVisualQueries)
    ? intent.preferredVisualQueries.slice(0,2).map(value=>asVisual(plain(value))) : [];
  const queries = [...new Map([...preferred,...additions,subject,...alternates].filter(Boolean).map(value => [norm(value), value])).values()].slice(0,7);
  const wordVariants = [subject,...queries].map(words).filter(list => list.length > 0);
  const core = words(subject);
  const location = intent.location?.label ?? '';
  const settingTokens=words(setting).filter(token=>!core.includes(token));
  return {subject, setting, settingTokens, location, queries, wordVariants, core, eagleIsBird, isBaby, infantPortrait, livelyInfant, westernGorillaReference,
    illustrated:intent.productionMode===UNIVERSAL_STUDIO,
    explicitLight: /\bbioluminescen(?:ce|t)\b/i.test([subject, setting, intent.subject].join(' '))};
}

function coreInfantSubject(subject) {
  return words(subject).every(token=>['baby','infant','newborn'].includes(token));
}

function qualifies(candidate, profile) {
  const description = candidate.description ?? '';
  if (!candidate.label || !candidate.credit || !safeUrl(candidate.source) || !safeUrl(candidate.mediaUrl) ||
      excluded.test(candidate.label + ' ' + description) || unsuitable.test(candidate.label + ' ' + description)) return [];
  const lead = candidate.label + ' ' + description.split(/(?<=[.!?])\s+/)[0].slice(0,185);
  const metadata = [lead,description,candidate.keywords].join(' ');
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

async function commons(kind, query, profile, tools, options, referenceTitles) {
  const {getJson, plain, openLicense} = tools;
  const selection = referenceTitles ? {titles:referenceTitles.join('|')} : {
    generator:'search',gsrnamespace:6,gsrlimit:18,gsrsearch:query+' filetype:'+(kind === 'photo' ? 'bitmap' : 'video'),
  };
  const photoSize = kind === 'photo' && profile.isBaby ? {iiurlwidth:1920} : {};
  const body = await getJson(commonsApi,{
    action:'query',format:'json',formatversion:2,...selection,...photoSize,prop:'imageinfo',
    iiprop:'url|size|mime|extmetadata',
    iiextmetadatafilter:'LicenseUrl|LicenseShortName|Artist|Credit|ImageDescription|Restrictions|Categories',
  },{...options,headers:{'user-agent':wikimediaAgent}});
  const selected = [...(body.query?.pages ?? [])].sort((a,b)=>(a.index ?? 99)-(b.index ?? 99)).flatMap(page => {
    const info = page.imageinfo?.[0], meta = info?.extmetadata;
    if (!meta || meta.Restrictions?.value || !dimensions(kind,info.width,info.height)) return [];
    if (kind === 'photo' ? !/^image\/(?:jpeg|png|webp)$/.test(info.mime) : !/^video\/(?:mp4|webm|ogg)$/.test(info.mime)) return [];
    if (kind === 'clip' && info.duration && (info.duration < 2 || info.duration > 60)) return [];
    const source = info.descriptionurl;
    const thumbnail = kind === 'photo' && photoSize.iiurlwidth && dimensions(kind,info.thumbwidth,info.thumbheight)
      ? cleanCommonsMedia(info.thumburl) : null;
    const mediaUrl=thumbnail ?? cleanCommonsMedia(info.url);
    if (!safeUrl(source,'commons.wikimedia.org') || !mediaUrl) return [];
    const license = commonsLicense(meta,source,openLicense);
    if (!license) return [];
    const label = plain(page.title?.replace(/^File:/, '').replace(/\.[^.]+$/, '').replace(/_/g,' '));
    const description = plain(meta.ImageDescription?.value);
    const artist = plain(meta.Artist?.value || meta.Credit?.value);
    const credit = /^oceanexplorergov$/i.test(artist) ? 'NOAA Ocean Exploration' : artist;
    const clipReference = (meta.Credit?.value ?? '').match(/(?:watch\?v=|youtu\.be\/)([a-z0-9_-]{11})/i)?.[1];
    const fieldExcerpt=clipPresentation({equivalence:'commons-video-'+clipReference,duration:info.duration});
    return qualifies({...license,provider:'Wikimedia Commons',source,mediaUrl,credit,label,description,
      keywords:plain(meta.Categories?.value),fileTitle:page.title,location:commonsPlace(description),...fieldExcerpt,
      width:thumbnail?info.thumbwidth:info.width,height:thumbnail?info.thumbheight:info.height,
      bytes:thumbnail?undefined:info.size,duration:info.duration,
      ...(clipReference ? {equivalence:'commons-video-'+clipReference} : {}),
    },profile);
  });
  const direct = selected.filter(item => !item.bytes || item.bytes <= maxBytes);
  const large = selected.filter(item => item.bytes > maxBytes).sort((a,b)=>b.score-a.score).slice(0,2);
  if (kind === 'photo' || !large.length || direct.length >= 2) return direct;
  const variants = await getJson(commonsApi,{
    action:'query',format:'json',formatversion:2,prop:'videoinfo',viprop:'derivatives',titles:large.map(item => item.fileTitle).join('|'),
  },{...options,headers:{'user-agent':wikimediaAgent}}).catch(()=> ({}));
  const smaller = (variants.query?.pages ?? []).flatMap(page => {
    const src = large.find(item => item.fileTitle === page.title);
    const available = (page.videoinfo?.[0]?.derivatives ?? []).filter(item => dimensions(kind,item.width,item.height) &&
      safeUrl(item.src,'upload.wikimedia.org') && /^video\/(?:mp4|webm|ogg)/.test(item.type));
    const best = available.sort((a,b) => a.bandwidth - b.bandwidth)[0];
    return src && best ? [{...src,mediaUrl:cleanCommonsMedia(best.src),width:best.width,height:best.height,
      bytes:Number.isFinite(best.bandwidth)&&Number.isFinite(src.duration)?Math.ceil(best.bandwidth*src.duration/8):undefined}] : [];
  });
  return [...direct,...smaller];
}

async function openverse(query, profile, tools, options) {
  const {getJson, plain, openLicense} = tools;
  const body = await getJson(openverseApi,{
    q:query,page_size:16,license:'cc0,by,by-sa,pdm',category:'photograph',size:'large',mature:'false',
  },options);
  return (body.results ?? []).flatMap(item => {
    const license = openLicense(item.license_url);
    const mediaUrl = safeUrl(item.url);
    if (!license || !mediaUrl || !['live.staticflickr.com','cdn.stocksnap.io','upload.wikimedia.org'].includes(mediaUrl.hostname) ||
        item.mature || (item.width && item.height && !dimensions('photo',item.width,item.height))) return [];
    // StockSnap's Openverse records may advertise the original dimensions for a 960px preview URL.
    const previewWidth = mediaUrl.hostname === 'cdn.stocksnap.io' && Number(mediaUrl.pathname.match(/^\/img-thumbs\/(\d+)w\//)?.[1]);
    if (previewWidth && previewWidth < 1080) return [];
    return qualifies({...license,provider:'Openverse / '+plain(item.provider),source:item.foreign_landing_url,
      mediaUrl:item.url,credit:plain(item.creator),label:plain(item.title),location:'',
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
        keywords:plain(obs.taxon?.name),width:size.width,height:size.height,
      },profile);
    });
  });
}

async function nasa(query, kind, profile, tools, options) {
  const {getJson, plain} = tools;
  const data = await getJson(nasaApi,{q:query,media_type:kind==='clip'?'video':'image',page_size:12},options);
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
  const data = await getJson(kind==='photo'?'https://api.pexels.com/v1/search':'https://api.pexels.com/videos/search',
    {query,per_page:10,...(kind==='clip'?{min_width:1920,min_height:1080,max_duration:60}:{size:'large'})},
    {...options,headers:{Authorization:key}});
  return (kind==='photo'?data.photos:data.videos)?.flatMap(item => {
    const isPhoto=kind==='photo';
    const media = isPhoto ? {width:item.width,height:item.height,link:item.src?.original}
      : (item.video_files ?? []).filter(file=>file.file_type==='video/mp4' && dimensions(kind,file.width,file.height))
        .sort((a,b)=>a.width*a.height-b.width*b.height)[0];
    if (!media || !dimensions(kind,media.width,media.height) || (!isPhoto && (item.duration<2 || item.duration>60))) return [];
    const label = plain(item.alt || safeUrl(item.url)?.pathname.replace(/^.*\/(video|photo)\//,'').replace(/-\d+\/?$/,'').replace(/-/g,' '));
    return qualifies({provider:'Pexels',source:item.url,mediaUrl:media.link,credit:plain(item.photographer || item.user?.name),
      label,location:'',width:media.width,height:media.height,duration:item.duration,
      license:'Pexels License',licenseUrl:'https://www.pexels.com/license/',
    },profile);
  }) ?? [];
}

async function pixabay(query, kind, key, profile, tools, options) {
  const {getJson,plain}=tools;
  const data=await getJson(kind==='photo'?'https://pixabay.com/api/':'https://pixabay.com/api/videos/',{
    q:query.slice(0,100),key,safesearch:'true',per_page:10,
    ...(kind==='photo'?{image_type:'photo',min_width:1080,min_height:1080}:{video_type:'film',min_width:1920,min_height:1080}),
  },options);
  return (data.hits ?? []).flatMap(item=>{
    if (item.isAiGenerated || item.ai_generated) return [];
    const isPhoto=kind==='photo';
    const media=isPhoto?{url:item.largeImageURL,width:item.largeImageWidth ?? item.imageWidth,height:item.largeImageHeight ?? item.imageHeight}
      : Object.values(item.videos ?? {}).filter(file=>dimensions(kind,file.width,file.height) && file.size <= maxBytes)
        .sort((a,b)=>a.size-b.size)[0];
    if (!media || !dimensions(kind,media.width,media.height) || (!isPhoto && (item.duration<2 || item.duration>60))) return [];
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

function linkedCommonsTitles(html) {
  const titles = new Set();
  for (const [,rawHref] of html.matchAll(/\bhref=["']([^"']+)["']/gi)) {
    let link;
    let title;
    try {
      link = new URL(rawHref.replaceAll('&amp;','&'),duckDuckGoSearch);
      if (link.hostname==='duckduckgo.com' && /^\/l\/?$/.test(link.pathname)) {
        link = new URL(link.searchParams.get('uddg'));
      }
      if (!safeUrl(link.href,'commons.wikimedia.org') || !link.pathname.startsWith('/wiki/File:')) continue;
      title = decodeURIComponent(link.pathname.slice(6)).replaceAll('_',' ');
    } catch {
      continue;
    }
    if (title.length<=260 && !/[|\r\n]/.test(title) && /\.(?:jpe?g|png|webp)$/i.test(title)) titles.add(title);
    if (titles.size>=6) break;
  }
  return [...titles];
}

async function duckDuckGoCommons(query, profile, tools) {
  const options={attempts:1,deadline:AbortSignal.timeout(5500)};
  const html=await tools.getText(duckDuckGoSearch,{
    q:'site:commons.wikimedia.org/wiki/File: '+query,kp:1,
  },options);
  if (/anomaly-modal|challenge-form|captcha/i.test(html)) return {assets:[],state:'unavailable'};
  const titles=linkedCommonsTitles(html);
  const assets=titles.length?await commons('photo',query,profile,tools,options,titles):[];
  return {assets,state:'searched'};
}

export async function discoverUniversalVisuals(intent, settings = {}, tools) {
  const profile = queryProfile(intent,tools.plain);
  const [primary = profile.subject] = profile.queries;
  const secondary = profile.queries.filter(query=>query !== primary).slice(0,6);
  const pexelsKey = settings.pexels ?? settings.pexelsKey ?? settings.pexelsApiKey;
  const pixabayKey = settings.pixabay ?? settings.pixabayKey ?? settings.pixabayApiKey;
  const photographsOnly=intent.productionMode===UNIVERSAL_STUDIO;
  const formats=photographsOnly?['photo']:['photo','clip'];
  const discoveryDeadline = AbortSignal.timeout(photographsOnly?9500:16000);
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
    ...(!photographsOnly && singleClipQuery?[commonsJob('clip',singleClipQuery)]:[]),
    ...groups.flatMap((query,index)=>(index===0?formats.filter(kind=>kind==='clip'):formats).map(kind=>commonsJob(kind,query))),
  ];
  const jobs = [
    ...[primary,...secondary.slice(0,2)].map(query =>
      ({provider:'Openverse',kind:'photo',query,find:()=>openverse(query,profile,tools,options)})),
    {provider:'iNaturalist',kind:'photo',query:primary,find:()=>inaturalist(primary,profile,tools,options)},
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
  const [wikimedia, independent] = await Promise.all([collectCommons(),Promise.all(jobs.map(execute))]);
  const found=[...wikimedia,...independent];
  const matches=asset=>!photographsOnly || ['subject-matched','documented-light-emission'].includes(asset.visualMatch);
  if (photographsOnly && primary && tools.getText &&
      !found.some(entry=>entry.kind==='photo' && entry.assets.some(matches))) {
    let result;
    try {
      result = await duckDuckGoCommons(primary,profile,tools);
    } catch {
      result={assets:[],state:'unavailable'};
    }
    found.push({provider:'DuckDuckGo Commons discovery',kind:'photo',query:primary,...result});
  }
  const photos = rank(found.filter(entry=>entry.kind==='photo').flatMap(entry=>entry.assets).filter(matches)).slice(0,12);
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
      const matching=kind==='photo'?assets.filter(matches):assets;
      const hits=new Set(matching.filter(item=>verified[kind].has(item.mediaUrl)).map(item=>item.mediaUrl));
      // A result outside the bounded validation set has no measured outcome.
      const complete=state==='searched' && (!matching.length ||
        (exhausted[kind] && matching.every(item=>checked[kind].has(item.mediaUrl))));
      return {provider,kind,query,possibleMatches:assets.length,state,verifiedMatches:hits.size||(complete?0:null)};
    }),
  };
}

