import {habitatFocus,requestedLocationMatch} from './geography.mjs';
import {matchScore,normalizedName,resolveTaxon} from './taxon.mjs';
import {parseOpenIntent} from './universal-intent.mjs';
import {UNIVERSAL_STUDIO,withoutFieldAudioSuffix} from './production-mode.mjs';
import {KIDS_STORY} from './kids-story-mode.mjs';
import {youtubeMetadata} from './youtube-metadata.mjs';
import {STUDIO_FPS} from './scene-timing.mjs';
import {normalizeVideoBrief} from './video-brief.mjs';
import {broadcastVisualShots,isVerifiedLocalVisual} from '../video/subject-media.mjs';
import {fieldGuideFor,fieldGuideScript} from './field-guide.mjs';

export {fieldGuideFor,fieldGuideScript,planFieldGuideAudio} from './field-guide.mjs';

export const roster = [
  ['Bald Eagle','Haliaeetus leucocephalus','Rivers, coasts and open water','bald eagles|bald eagle|american eagle|eagle|eagles','Along a river or shoreline, scan exposed perches and the air above open water.','North American waterways'],
  ['Grizzly Bear','Ursus arctos','Mountain forests and alpine meadows','grizzly bears|grizzly bear|grizzlies|grizzly|brown bear','Grizzlies are North American brown bears. Western habitat includes mountain forests and open meadows.','Northern Rockies'],
  ['Gray Wolf','Canis lupus','Forests and open valleys','gray wolves|grey wolves|timber wolves|gray wolf|grey wolf|timber wolf|wolves|wolf','Howling can help wolves maintain contact across distance.','Northern forests and Rocky Mountains'],
  ['Elk','Cervus canadensis','Mountain meadows and forest edges','wapiti|elk','Elk move between open feeding areas and nearby cover.','Rocky Mountains'],
  ['American Bison','Bison bison','Open grasslands and sagebrush','american bison|bison|american buffalo|buffalo','Look for the high shoulder hump and the low sweep of the head.','Great Plains'],
  ['Mountain Lion','Puma concolor','Canyons, rocky slopes and forests','mountain lions|mountain lion|cougars|cougar|puma','A long tail and low, steady gait help distinguish a mountain lion at a distance.','Western mountains and canyons'],
  ['Bighorn Sheep','Ovis canadensis','Rocky escarpments and open slopes','bighorn sheep|bighorns|bighorn','Steep terrain offers bighorn sheep a route away from predators.','Western mountain slopes'],
  ['Great Horned Owl','Bubo virginianus','Woodlands, deserts and forest edges','great horned owls|great horned owl','The raised feather tufts are separate from the owl’s ears.','North American woodland edges'],
  ['Red-tailed Hawk','Buteo jamaicensis','Open country with elevated perches','red-tailed hawks|red tailed hawks|red-tailed hawk|red tailed hawk','Scan fence posts and high branches where open country meets cover.','North American open country'],
  ['Mule Deer','Odocoileus hemionus','Sagebrush, foothills and forest edges','mule deer|muledeer','Large ears are a visible clue, especially in a profile view.','Western foothills'],
  ['Pronghorn','Antilocapra americana','Open plains and sagebrush steppe','pronghorns|pronghorn|pronghorn antelope','Look for a white rump patch and dark horns in open country.','Great Plains and sagebrush country'],
  ['Coyote','Canis latrans','Deserts, grasslands and foothills','coyotes|coyote','Listen for changes in pitch and spacing when a sequence of calls starts.','North American open country'],
  ['Peregrine Falcon','Falco peregrinus','Cliffs, coasts and tall structures','peregrine falcons|peregrine falcon|peregrine','Pointed wings and rapid flight are useful clues.','North American cliffs and coastlines'],
  ['Moose','Alces alces','Willow wetlands and boreal forests','mooses|moose','Moose often forage near shallow water and willow stands.','Northern willow wetlands'],
  ['Ruby-throated Hummingbird','Archilochus colubris','Gardens, clearings and woodland edges','ruby-throated hummingbird|ruby throated hummingbird|ruby throated hummingbirds|ruby-throated hummingbirds','Look for rapid hovering near flowers and listen for the short, sharp calls.','Eastern North America'],
  ['Red Fox','Vulpes vulpes','Woodlands, grasslands and mixed farmland','red fox|red foxes','Look for a bushy tail and alert, pointed ears.','North American fields and woodlands'],
  ['Domestic Cow','Bos taurus','Pastures, paddocks and open farm fields','domestic cows|domestic cow|cows|cow|cattle|bulls|bull|steers|oxen','A cow\u2019s moo carries across still pasture air; listen for the answering calls of the herd.','Pasture and ranch country'],
  ['Horse','Equus caballus','Pastures, paddocks and open range','horses|horse|mares|mare|stallions|stallion|ponies|pony|foals|foal','Listen for the rising neigh and whinny answered across the paddock.','Ranch and pasture country'],
  ['Domestic Sheep','Ovis aries','Pastures, hillsides and farm fields','domestic sheep|sheep|ewes|ewe|lambs|lamb','Sheep keep contact with short bleats; lambs answer their mothers.','Pasture and hill country'],
  ['Rooster','Gallus gallus','Farmyards, pastures and rural mornings','roosters|rooster|chickens|chicken|hens|hen','A rooster\u2019s crow at dawn is a territory call repeated across the farmyard.','Farm country'],
  ['American Robin','Turdus migratorius','Lawns, gardens and woodland edges','american robins|american robin|robins|robin','Clear whistled phrases rise from lawns and garden shrubs at first light.','North American gardens and woodlands'],
  ['Mallard','Anas platyrhynchos','Ponds, marshes and slow streams','mallards|mallard|ducks|duck','Listen for the familiar quack and the flutter of wings on take-off.','Ponds and wetlands'],
  ['Canada Goose','Branta canadensis','Lakes, rivers and open fields','canada geese|canada goose|geese|goose','Far-carrying honks announce a skein settling onto open water.','Lakes and northern fields'],
  ['Wild Turkey','Meleagris gallopavo','Oak woodlands and forest edges','wild turkeys|wild turkey|turkeys|turkey','Gobbles roll through spring woodland at dawn; hens cluck softly nearby.','North American woodlands'],
  ['American Bullfrog','Lithobates catesbeianus','Ponds, marshes and lake edges','american bullfrogs|american bullfrog|bullfrogs|bullfrog|frogs|frog|toads|toad','A bullfrog\u2019s deep jug-o-rum call anchors the night chorus of the pond.','Pond and wetland edges'],
  ['Field Cricket','Gryllus campestris','Warm grass, meadow edges and gardens','field crickets|field cricket|crickets|cricket','Steady chirps quicken in warm air and thin out as the night cools.','Meadows and warm grassland'],
  ['Raccoon','Procyon lotor','Woodland edges, wetlands and farmyards','raccoons|raccoon','Listen for churrs, growls and rustling along the creek at night.','North American woodlands'],
  ['Eastern Gray Squirrel','Sciurus carolinensis','Oak woods, parks and gardens','eastern gray squirrels|eastern gray squirrel|gray squirrels|gray squirrel|squirrels|squirrel','Sharp barking calls warn from the canopy when a predator passes below.','North American woodlands and parks'],
].map(([common,scientific,habitat,terms,note,region])=>({
  common,scientific,habitat,terms:terms.split('|'),note,region,slug:normalizedName(common).replaceAll(' ','-'),
}));

export const brand=Object.freeze({name:'Quiet Interval',region:'Wildlife field recordings',colors:['#111916','#1e2b24','#dbc8a6','#d3a66d'],
  copyright:'Western Wildlife Studio™',series:'Wildlife & Nature'});

export const WILDLIFE_COPYRIGHT='Western Wildlife Studio™';
// Strict real-animal photo gate: any image whose title, description or
// categories match these pet/human/fake terms is rejected outright. Keep in
// sync with PET_OR_FAKE_PHOTO_TERMS in asset-engine.mjs and
// universal-visuals.mjs.
export const PET_OR_FAKE_PHOTO_TERMS=Object.freeze([
  'dog','puppy','canis lupus familiaris','pet','life jacket','lifejacket','vest',
  'collar','leash','costume','plush','toy','statue','sculpture','drawing',
  'illustration','logo','indoor',
]);
export const petOrFakePhotoPattern=/\b(?:dogs?|pupp(?:y|ies)|canis lupus familiaris|pets?|life jackets?|lifejackets?|vests?|collars?|leashes?|costumes?|plush|toys?|statues?|sculptures?|drawings?|illustrations?|logos?|indoors?)\b/i;
export function hasPetOrFakePhotoTerms(value) {
  return petOrFakePhotoPattern.test(normalizedName(String(value??'')));
}
// Exact common/wild photo names per scientific name: query the wild animal
// by its exact common names (never a bare genus word such as 'lupus', which
// also matches the domestic dog subspecies). The full scientific binomial
// stays last, for catalogs that key on it.
export const WILD_PHOTO_NAME_ALIASES=Object.freeze({
  'canis lupus':Object.freeze(['gray wolf','timber wolf','grey wolf','gray wolves','timber wolves','grey wolves']),
  'canis latrans':Object.freeze(['coyote']),
});
export function wildPhotoSearchNames(species) {
  if(!species) return [];
  if(typeof species==='string') {
    const subject=species.trim();
    const key=normalizedName(subject);
    if(key==='lupus'||key==='canis lupus'||key==='wolf'||key.startsWith('gray wolf')||key.startsWith('grey wolf')||key.startsWith('timber wolf')) {
      return [...WILD_PHOTO_NAME_ALIASES['canis lupus']];
    }
    return subject?[subject]:[];
  }
  const common=String(species.common??'').trim();
  const scientific=String(species.scientific??'').trim();
  const key=normalizedName(scientific);
  const aliases=WILD_PHOTO_NAME_ALIASES[key]??(normalizedName(common)==='lupus'?WILD_PHOTO_NAME_ALIASES['canis lupus']:[]);
  const terms=(Array.isArray(species.terms)?species.terms:[]).filter(term=>term&&normalizedName(term)!=='lupus');
  const seen=new Map();
  for(const value of [common,...aliases,...terms,scientific]) {
    const name=String(value??'').trim();
    if(name) seen.set(normalizedName(name),name);
  }
  return [...seen.values()];
}
// Keyless wildlife fallbacks, in the order Studio tries them for wildlife
// photos: iNaturalist research-grade wild observations first, then Wikimedia
// Commons and the Internet Archive (no API key needed); narration falls back
// to local Kokoro/FFmpeg and the wildlife mix is always 48kHz stereo -14 LUFS.
export const WILDLIFE_MEDIA_FALLBACKS=Object.freeze([
  Object.freeze({provider:'iNaturalist',keyless:true,role:'research-grade wild observations — photographs and sound, tried first for wildlife photos'}),
  Object.freeze({provider:'Wikimedia Commons',keyless:true,role:'photographs, footage and field audio'}),
  Object.freeze({provider:'Internet Archive',keyless:true,role:'field recordings and ambience'}),
  Object.freeze({provider:'Kokoro',keyless:true,role:'local neural narration fallback'}),
  Object.freeze({provider:'FFmpeg',keyless:true,role:'48kHz stereo mix balanced to -14 LUFS'}),
]);
export const WILDLIFE_AUDIO_SPEC=Object.freeze({sampleRateHz:48000,channels:2,loudnessLufs:-14,fallbackProviders:WILDLIFE_MEDIA_FALLBACKS});

// ---------------------------------------------------------------------------
// WildCallsOfNorthAmerica listening-hook formula: every wildlife brief —
// species or open topic — is packaged with an interactive listening hook
// ('Listen for the Low Bellow', 'Count the Calls'), a title phrase that
// carries real location/habitat context, an on-screen listening cue for the
// opening overlay, chapter timestamps and (in seoFor) exact source credits.
// The call noun prefers the verified recording's own label, then the
// species' signature call, then the subject text.
// ---------------------------------------------------------------------------
const LISTENING_CALL_NOUNS=new Map([
  ['bos taurus',{noun:'Low Bellow',phrase:'Pasture Cow Calls'}],
  ['bison bison',{noun:'Deep Bellow',phrase:'Prairie Bison Bellows'}],
  ['cervus canadensis',{noun:'Elk Bugle',phrase:'Meadow Elk Bugles'}],
  ['canis lupus',{noun:'Night Howl',phrase:'Gray Wolf Night Howl'}],
  ['canis latrans',{noun:'Yip Chorus',phrase:'Coyote Calls'}],
  ['ursus arctos',{noun:'Breath and Rustle',phrase:'Grizzly Bear Calls'}],
  ['ursus arctos horribilis',{noun:'Breath and Rustle',phrase:'Grizzly Bear Calls'}],
  ['puma concolor',{noun:'First Call',phrase:'Mountain Lion Calls'}],
  ['ovis canadensis',{noun:'Horn Clash',phrase:'Bighorn Sheep Calls'}],
  ['bubo virginianus',{noun:'Deep Hoot',phrase:'Great Horned Owl Calls'}],
  ['buteo jamaicensis',{noun:'Descending Scream',phrase:'Red-tailed Hawk Calls'}],
  ['haliaeetus leucocephalus',{noun:'Thin Whistle',phrase:'Bald Eagle Calls'}],
  ['falco peregrinus',{noun:'Sharp Kak',phrase:'Peregrine Falcon Calls'}],
  ['odocoleus hemionus',{noun:'Contact Call',phrase:'Mule Deer Calls'}],
  ['odocoileus hemionus',{noun:'Contact Call',phrase:'Mule Deer Calls'}],
  ['antilocapra americana',{noun:'Soft Snort',phrase:'Pronghorn Calls'}],
  ['alces alces',{noun:'Wetland Grunt',phrase:'Moose Calls'}],
  ['archilochus colubris',{noun:'Chitter',phrase:'Hummingbird Calls'}],
  ['vulpes vulpes',{noun:'Sharp Bark',phrase:'Red Fox Calls'}],
  ['equus caballus',{noun:'Rising Neigh',phrase:'Pasture Horse Calls'}],
  ['ovis aries',{noun:'Hillside Bleat',phrase:'Pasture Sheep Calls'}],
  ['gallus gallus',{noun:'Dawn Crow',phrase:'Rooster Calls'}],
  ['turdus migratorius',{noun:'First Song Phrase',phrase:'Robin Song'}],
  ['anas platyrhynchos',{noun:'Quack',phrase:'Mallard Calls'}],
  ['branta canadensis',{noun:'Far-carrying Honk',phrase:'Canada Goose Calls'}],
  ['meleagris gallopavo',{noun:'Dawn Gobble',phrase:'Wild Turkey Calls'}],
  ['lithobates catesbeianus',{noun:'Jug-o-rum Croak',phrase:'Bullfrog Calls'}],
  ['grygryllus campestris',{noun:'Night Chirp',phrase:'Field Cricket Calls'}],
  ['gryllus campestris',{noun:'Night Chirp',phrase:'Field Cricket Calls'}],
  ['procyon lotor',{noun:'Night Churr',phrase:'Raccoon Calls'}],
  ['sciurus carolinensis',{noun:'Barking Warning',phrase:'Gray Squirrel Calls'}],
]);

function nounFromLabel(label) {
  const text=String(label??'').toLowerCase();
  if(!text) return null;
  if(/\byip\w*\b/.test(text)&&/\bhowl\w*\b/.test(text)) return 'Yips and Howls';
  if(/\byelp\w*\b/.test(text)) return 'Sharp Yelps';
  if(/\bhowl\w*\b/.test(text)) return 'Howls';
  if(/\bchitter\w*\b/.test(text)) return 'Chitter';
  if(/\bchirp\w*\b/.test(text)) return 'Chirps';
  if(/\bhoot\w*\b/.test(text)) return 'Hoots';
  if(/\bmoo\w*\b|lowing|bellow\w*\b/.test(text)) return 'Low Bellow';
  if(/\bneigh\w*\b|whinn\w*\b/.test(text)) return 'Rising Neigh';
  if(/\bbleat\w*\b/.test(text)) return 'Hillside Bleat';
  if(/\bcrow\w*\b/.test(text)) return 'Dawn Crow';
  if(/\bquack\w*\b/.test(text)) return 'Quack';
  if(/\bhonk\w*\b/.test(text)) return 'Far-carrying Honk';
  if(/\bcoo\w*\b/.test(text)) return 'Coo';
  if(/\bbugl\w*\b/.test(text)) return 'Elk Bugle';
  if(/\bcroak\w*\b|jug-o-rum/.test(text)) return 'Jug-o-rum Croak';
  if(/\bgobble\w*\b/.test(text)) return 'Dawn Gobble';
  if(/\b(sing\w*|song)\b/.test(text)) return 'Song';
  return null;
}

function natureAmbienceNoun(text) {
  const value=String(text??'').toLowerCase();
  if(/\bthunder/.test(value)) return 'Rolling Thunder';
  if(/\bwaterfall|river|stream|creek/.test(value)) return 'Rushing Water';
  if(/\brain/.test(value)) return 'Gentle Rain';
  if(/\bocean|surf|waves?\b/.test(value)) return 'Ocean Surf';
  if(/\bforest|woods|wind/.test(value)) return 'Wind in the Trees';
  return null;
}

export function listeningHookFor(project={},assets={}) {
  const species=project?.species??null;
  const labelCall=assets?.synchronizedField?.callLabel??assets?.call?.label??assets?.ambience?.label;
  const fromLabel=nounFromLabel(labelCall?.replace(/^listen for the\s+/i,''));
  const known=species?.scientific?LISTENING_CALL_NOUNS.get(normalizedName(species.scientific)):undefined;
  const subject=projectSubject(project);
  const subjectText=[subject,project?.primarySubject,project?.subject,project?.prompt].filter(Boolean).join(' ');
  const natureNoun=!species&&!fromLabel?natureAmbienceNoun(subjectText):null;
  const callNoun=fromLabel??known?.noun??nounFromLabel(subjectText)??natureNoun??'First Call';
  const shortName=subject.replace(/^Domestic\s+/i,'').trim()||subject;
  const isNature=!species&&Boolean(natureNoun);
  const titlePhrase=known?.phrase??(isNature?subject.replace(/\s+(?:sounds?|calls?|recordings?|song)$/i,'').trim():shortName+' Calls');
  const hook='Listen for the '+callNoun;
  const locationLabel=project?.location?.requested&&project.location.label?project.location.label:
    assets?.call?.location||assets?.synchronizedField?.location||species?.region||
    project?.location?.label||project?.location?.habitat||species?.habitat||'';
  const overlayText=hook+' · Count the Calls';
  return Object.freeze({hook,listeningHook:hook,callNoun,titlePhrase,overlayText,
    onScreenText:overlayText,locationLabel,locationContext:locationLabel,subject});
}

function truncateTitle(title,limit=100) {
  const characters=[...title];
  if(characters.length<=limit) return title;
  const prefix=characters.slice(0,limit).join('');
  const boundary=prefix.lastIndexOf(' ');
  return (boundary>=limit*.55?prefix.slice(0,boundary):prefix).replace(/[\s,;|–—-]+$/u,'');
}

export function wildlifeHookTitle(project={},assets={},limit=100) {
  const cue=listeningHookFor(project,assets);
  const duration=project?.format==='long'&&Number.isFinite(project?.durationSeconds)&&project.durationSeconds>0
    ?' | '+formatClock(project.durationSeconds):'';
  return truncateTitle(cue.titlePhrase+' | '+cue.hook+duration,limit);
}

export function wildlifeChapters(project={},cue=null) {
  const duration=Number(project?.durationSeconds)>0?Number(project.durationSeconds):42;
  const hookCue=cue??listeningHookFor(project,{});
  const guide=project?.fieldGuide??fieldGuideFor(project);
  const habitat=guide.habitatRange||project?.location?.habitat||project?.species?.habitat||project?.setting||hookCue.locationLabel||'Wildlife habitat';
  const callLabel=('Call type: '+guide.callType).slice(0,44);
  const entries=project?.format==='long'?[
    [0,hookCue.hook],[.09,'Count the Calls'],[.2,'Field Guide: '+guide.commonName],
    [.36,'Habitat & range: '+habitat],[.52,callLabel],
    [.68,'Behavioral meaning'],[.82,'Listen & Identify quiz'],[.93,'Closing listen'],
  ]:[
    [0,hookCue.hook],[.26,'Count the Calls'],[.5,'Field Guide: '+guide.commonName],
    [.68,'Listen & Identify quiz'],[.86,'Closing listen'],
  ];
  const chapters=[];
  for(const [fraction,label] of entries) {
    const seconds=Math.min(duration-1,Math.round(fraction*duration));
    if(chapters.length&&seconds<=chapters.at(-1).seconds) continue;
    chapters.push({seconds,label});
  }
  return chapters;
}

// ---------------------------------------------------------------------------
// Wildlife & Nature Series Bible — 24 episodes. Every episode carries its
// species, habitat, description, chapter list, YouTube SEO tags and a ready
// to create prompt. Copyright/watermark holder: Western Wildlife Studio™.
// ---------------------------------------------------------------------------
function seriesEpisode(number,title,common,scientific,habitat,description,{format='short',durationSeconds=42,chapters,prompt,tags=[]}={}) {
  const chapterLabels=chapters??['Arrival','Habitat','Field notes','Closing listen'];
  const hookCue=listeningHookFor({species:{common,scientific:scientific??undefined},subject:common,format,durationSeconds},{});
  return Object.freeze({
    number,title,common,scientific:scientific??null,habitat,description,format,durationSeconds,
    fieldGuide:fieldGuideFor({species:{common,scientific:scientific??undefined,habitat,note:description},format,durationSeconds}),
    hook:hookCue.hook,listeningCue:hookCue,overlayText:hookCue.overlayText,
    hookTitle:wildlifeHookTitle({species:{common,scientific:scientific??undefined},subject:common,format,durationSeconds}),
    chapters:Object.freeze(chapterLabels.map((label,index)=>Object.freeze({
      seconds:Math.round(index*durationSeconds/chapterLabels.length),label,
    }))),
    tags:Object.freeze([...new Set([
      common+' sounds',common+' field recording',...(scientific?[scientific]:[]),...tags,
      'wildlife sounds','nature sounds','animal sounds','field recording','Western Wildlife Studio',
    ])]),
    prompt:prompt??(format==='long'?common+' soundscape long video':common+' sounds Short'),
    copyright:WILDLIFE_COPYRIGHT,watermark:WILDLIFE_COPYRIGHT,
  });
}

export const WILDLIFE_SERIES_BIBLE=Object.freeze({
  title:'Wildlife & Nature',
  copyright:WILDLIFE_COPYRIGHT,
  watermark:'Western Wildlife Studio™',
  audioSpec:WILDLIFE_AUDIO_SPEC,
  episodes:Object.freeze([
    seriesEpisode(1,'Bald Eagle Over Open Water','Bald Eagle','Haliaeetus leucocephalus','Rivers, coasts and open water','A bald eagle\u2019s thin descending whistle carries over the river as it scans exposed perches above the current.',{tags:['eagle sounds','raptor sounds']}),
    seriesEpisode(2,'Gray Wolf Night Howl','Gray Wolf','Canis lupus','Forests and open valleys','A lone wolf howl rises across the valley and is answered, distances folding into one long conversation.',{tags:['wolf howl','howling wolf']}),
    seriesEpisode(3,'Elk Bugling in the Meadow','Elk','Cervus canadensis','Rocky Mountain meadows and forest edges','Elk bugles roll bugle-to-bugle across a frosty meadow at first light.',{tags:['elk bugle','wapiti sounds']}),
    seriesEpisode(4,'Bison on the Open Prairie','American Bison','Bison bison','Open grasslands and sagebrush','Deep bison bellows and the rumble of the herd moving across the prairie.',{tags:['bison sounds','buffalo sounds']}),
    seriesEpisode(5,'Grizzly Bear in the High Meadow','Grizzly Bear','Ursus arctos horribilis','Mountain forests and alpine meadows','Wind, distant birdcalls and the heavy quiet of grizzly country in the high meadows.',{tags:['grizzly sounds','brown bear sounds']}),
    seriesEpisode(6,'Mule Deer at the Forest Edge','Mule Deer','Odocoileus hemionus','Sagebrush, foothills and forest edges','A mule deer doe\u2019s soft contact calls at the tree line, ears turning at every sound.',{tags:['deer sounds','mule deer calls']}),
    seriesEpisode(7,'Red Fox Calling at Dusk','Red Fox','Vulpes vulpes','Woodlands, grasslands and mixed farmland','A red fox\u2019s sharp bark echoes through the dusk fields.',{tags:['fox sounds','fox barking']}),
    seriesEpisode(8,'Coyote Chorus in the Desert','Coyote','Canis latrans','Deserts, grasslands and foothills','Yips, barks and a rising chorus of coyotes rolling across open desert.',{tags:['coyote howling','coyote sounds']}),
    seriesEpisode(9,'Great Horned Owl After Dark','Great Horned Owl','Bubo virginianus','Woodlands, deserts and forest edges','Deep hoots from the woodlot as the great horned owl claims its territory for the night.',{tags:['owl sounds','owl hooting']}),
    seriesEpisode(10,'Red-tailed Hawk Over Open Country','Red-tailed Hawk','Buteo jamaicensis','Open country with elevated perches','The red-tailed hawk\u2019s descending scream over fence lines and open fields.',{tags:['hawk sounds','raptor calls']}),
    seriesEpisode(11,'Peregrine Falcon on the Cliff','Peregrine Falcon','Falco peregrinus','Sea cliffs, canyons and coastlines','Sharp falcon calls bouncing off cliff walls above the coast.',{tags:['falcon sounds','peregrine calls']}),
    seriesEpisode(12,'Mountain Lion in Canyon Country','Mountain Lion','Puma concolor','Canyons, rocky slopes and pine forests','Wind in the pines and the small, wary sounds of canyon country at dawn.',{tags:['mountain lion habitat','cougar sounds']}),
    seriesEpisode(13,'Bighorn Sheep on the Escarpment','Bighorn Sheep','Ovis canadensis','Rocky escarpments and open slopes','Hooves on stone and wind around the herd picking across the escarpment.',{tags:['bighorn sheep','sheep sounds']}),
    seriesEpisode(14,'Moose in the Willow Wetland','Moose','Alces alces','Willow wetlands and boreal forests','Splashes and grunts from the willow wetland as a moose feeds in the shallows.',{tags:['moose sounds','moose calls']}),
    seriesEpisode(15,'Pronghorn on the Sagebrush Steppe','Pronghorn','Antilocapra americana','Open plains and sagebrush steppe','Wind over sagebrush and the soft snorts of pronghorns watching from the ridge.',{tags:['pronghorn sounds','antelope sounds']}),
    seriesEpisode(16,'Ruby-throated Hummingbird at the Flowers','Ruby-throated Hummingbird','Archilochus colubris','Gardens, clearings and woodland edges','Hummingbird chitters and wing hum in a rush around the flower bed.',{tags:['hummingbird sounds','hummingbird calls']}),
    seriesEpisode(17,'Cattle Mooing in the Pasture','Domestic Cow','Bos taurus','Pastures, paddocks and open farm fields','Cows mooing across still pasture air, calves answering their mothers at the fence line.',{prompt:'Cattle mooing sounds Short',tags:['cow mooing','cattle sounds','farm sounds']}),
    seriesEpisode(18,'Horse Neighing at the Fence','Horse','Equus caballus','Pastures, paddocks and open range','A horse neighs and whinnies across the paddock, answered from the far field.',{prompt:'Horse neighing sounds Short',tags:['horse neighing','horse sounds','farm sounds']}),
    seriesEpisode(19,'Sheep Bleating on the Hillside','Domestic Sheep','Ovis aries','Pastures, hillsides and farm fields','A flock bleating and calling lambs back across the hillside pasture.',{prompt:'Sheep bleating sounds Short',tags:['sheep bleating','sheep sounds','farm sounds']}),
    seriesEpisode(20,'Rooster Crowing at Dawn','Rooster','Gallus gallus','Farmyards, pastures and rural mornings','The rooster crows again and again as dawn breaks over the farmyard.',{prompt:'Rooster crowing sounds Short',tags:['rooster crowing','farm sounds','dawn chorus']}),
    seriesEpisode(21,'American Robin Dawn Song','American Robin','Turdus migratorius','Lawns, gardens and woodland edges','Cheerily-cheerup phrases pour from the robin in the first light.',{tags:['robin singing','bird song']}),
    seriesEpisode(22,'Bullfrog Chorus at the Pond','American Bullfrog','Lithobates catesbeianus','Ponds, marshes and lake edges','Bullfrogs jug-o-rum through the night chorus at the pond\u2019s edge.',{prompt:'American Bullfrog croaking sounds Short',tags:['frog sounds','bullfrog calls','pond sounds']}),
    seriesEpisode(23,'Field Cricket Night Chorus','Field Cricket','Gryllus campestris','Warm grass, meadow edges and gardens','Crickets chirping in waves through warm night grass beside the meadow.',{prompt:'Field Cricket chirping sounds Short',tags:['cricket sounds','night sounds','insect sounds']}),
    seriesEpisode(24,'Rain, Thunder and the Forest Waterfall','Rain and Thunder Forest',null,'Rain forest, waterfalls and rushing creeks','A long-form soundscape: rain on the canopy, distant thunder and a waterfall pouring into the creek below.',{
      format:'long',durationSeconds:600,
      chapters:['Rain Arrives','Thunder Rolls Over','Waterfall and Creek','Forest After the Storm'],
      prompt:'Rain and thunder forest waterfall soundscape 10-minute long video',
      tags:['rain sounds','thunder sounds','waterfall sounds','forest ambience','sleep sounds'],
    }),
  ]),
});
export const WILDLIFE_SERIES_EPISODES=WILDLIFE_SERIES_BIBLE.episodes;

export function wildlifeEpisodeForSubject(value) {
  const haystack=normalizedName([value?.species?.common,value?.species?.scientific,value?.subject,value?.prompt,value?.title,value].filter(item=>typeof item==='string').join(' '));
  if(!haystack) return null;
  return WILDLIFE_SERIES_EPISODES.find(episode=>
    haystack.includes(normalizedName(episode.common))||
    (episode.scientific&&haystack.includes(normalizedName(episode.scientific)))||
    haystack.includes(normalizedName(episode.title)))??null;
}

export function nextWildlifeEpisode(completed=[]) {
  const done=new Set((completed??[]).map(item=>wildlifeEpisodeForSubject(item)?.number).filter(Boolean));
  return WILDLIFE_SERIES_EPISODES.find(episode=>!done.has(episode.number))??WILDLIFE_SERIES_EPISODES[0];
}

export function wildlifeEpisodePrompt(episode) {
  return episode?.prompt??WILDLIFE_SERIES_EPISODES[0].prompt;
}

const wordMinutes=Object.freeze({ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20});
const filler=/(?<![\p{L}-])(?:fast-fact(?:-viral)?|mini-documentary|long-form|please|can you|could you|make|create|generate|build|produce|render|give|show|me|a|an|the|for|of|about|on|with|real|wildlife|animal|video|clip|shorts?|reels?|landscape|vertical|horizontal|long|form|documentary|cinematic|dramatic|asmr|ambient|ambience|soundscape|sound|sounds|call|calls|calling|howls?|howling|chirps?|chirping|singing|mooing|moos|neighing|whinnying|bleating|crowing|croaking|bugling|hooting|honking|clucking|quacking|oinking|chorus|relaxing|relaxation|relax|calm|calming|soothing|fast|facts?|viral|educational|footage|hd|uhd|nature|seconds?|secs?|minutes?|mins?|loop|looping)(?![\p{L}-])/giu;
const commandWords=/(?<![\p{L}-])(?:fast-fact(?:-viral)?|mini-documentary|long-form|please|can you|could you|make|create|generate|build|produce|render|give|show|me|a|an|the|for|of|about|on|with|video|clip|shorts?|reels?|landscape|vertical|horizontal|documentary|seconds?|secs?|minutes?|mins?)(?![\p{L}-])/giu;

function readBrief(prompt, requestedFormat) {
  const raw=normalizeVideoBrief(prompt);
  if(!['auto','short','long'].includes(requestedFormat)) throw new Error('Choose From prompt, Short or Full video.');
  const normalized=raw.toLowerCase().replace(/[–—]/g,'-');
  const locationMatch=requestedLocationMatch(raw);
  const location=locationMatch?.location ?? null;
  const min=normalized.match(/\b([0-9]+(?:\.[0-9]+)?)\s*-?\s*(?:minutes?|mins?|m)\b/);
  const spokenMin=normalized.match(new RegExp('\\b('+Object.keys(wordMinutes).join('|')+')\\s+minutes?\\b'));
  const sec=normalized.match(/\b([0-9]+(?:\.[0-9]+)?)\s*-?\s*(?:seconds?|secs?|s)\b/);
  const clock=normalized.match(/\b(\d{1,2}):([0-5]\d)\b/);
  const minutes=min? Number(min[1]) : (wordMinutes[spokenMin?.[1]] ?? 0);
  const explicitShort=/(?<![\p{L}-])(?:shorts?|vertical|reels?)(?![\p{L}-])/u.test(normalized);
  const hasMinuteDuration=Boolean(min || spokenMin);
  const statedDuration=hasMinuteDuration || sec ? Math.round(minutes*60+Number(sec?.[1] ?? 0)) : clock ? Number(clock[1])*60+Number(clock[2]) : null;
  const longIntent=hasMinuteDuration || statedDuration>58 || /(?<![\p{L}-])(?:long(?:[ -]form)?|extended|soundscape|horizontal|landscape)(?![\p{L}-])/u.test(normalized);
  const inferredFormat=explicitShort || !longIntent && !/\bdocumentary\b/.test(normalized) ? 'short' : 'long';
  const format=requestedFormat==='auto' ? inferredFormat : requestedFormat;
  const durationSeconds=statedDuration ?? (format==='long'?900:42);
  const [minLength,maxLength]=format==='long'?[480,1200]:[30,58];
  if(durationSeconds<minLength || durationSeconds>maxLength) throw new Error(format==='long'?'Choose a long-form duration from 8 to 20 minutes.':'Choose a Shorts duration from 30 to 58 seconds.');
  const vibe=/\b(asmr|ambient|ambience|soundscape)\b/.test(normalized)?'ambient':
    /\b(relaxing|relaxation|calming|soothing|calm|sleep)\b/.test(normalized)?'relaxing':
    /\b(documentary|dramatic|cinematic)\b/.test(normalized)?'documentary':format==='short'?'fast-fact':'ambient';
  const stripped=locationMatch?raw.slice(0,locationMatch.start)+' '+raw.slice(locationMatch.end):raw;
  const untimed=stripped.replace(min?.[0]??'',' ').replace(sec?.[0]??'',' ').replace(spokenMin?.[0]??'',' ')
    .replace(clock?.[0]??'',' ');
  const subjectBrief=withoutFieldAudioSuffix(untimed.replace(/[.!?]+\s*$/u,''));
  const cleanPrompt=subjectBrief.replace(filler,' ');
  const seasonPhrase=cleanPrompt.match(/\b(?:in\s+|during\s+)(winter|spring|summer|fall|autumn|snowy?)(?=\s|$)/i);
  const sceneSuffix=cleanPrompt.trim().match(/^(.*\S)\s+(winter|spring|summer|fall|autumn|snow|snowy)$/i);
  const setting=(seasonPhrase?.[1]??sceneSuffix?.[2])?.toLowerCase();
  const season=setting?.startsWith('snow')?'winter':setting;
  const withoutPrepositions=cleanPrompt.replace(seasonPhrase?.[0]??'',' ').replace(/\b(based|filmed|recorded|set|in|near|from)\b/gi,' ');
  const core=normalizedName(withoutPrepositions);
  const alternative=sceneSuffix?normalizedName(sceneSuffix[1].replace(/\b(based|filmed|recorded|set|in|near|from)\b/gi,' ')):core;
  // Keep biological words in a first lookup candidate. "Singing cisticola"
  // must not become "cisticola" just because singing can also describe audio.
  const literal=withoutFieldAudioSuffix(normalizedName(subjectBrief.replace(commandWords,' ').replace(seasonPhrase?.[0]??'',' ')
    .replace(/\b(based|filmed|recorded|set|in|near|from)\b/gi,' ')
    .replace(/(?:\s+(?:relaxing|relaxation|calming|soothing|ambient|asmr|footage))+\s*$/i,'')));
  return {raw,location,format,durationSeconds,vibe,season,core,alternative,literal};
}

function localSpecies(brief) {
  if(/^(?:any birds?|birds? (?:of )?(?:your|our) choice|random birds?)$/i.test(brief.core)){
    return roster.find(item=>item.scientific==='Buteo jamaicensis');
  }
  const choices=[brief.literal,brief.core,brief.alternative];
  const matches=roster.filter(item=>[item.scientific,...item.terms].some(term=>choices.includes(normalizedName(term))));
  if(matches.length>1) return null;
  if(matches.length===1) return matches[0];
  if(brief.core.includes(' and ')) {
    const names=brief.core.split(' and ');
    const unique=roster.filter(item=>[item.scientific,...item.terms].some(term=>names.includes(normalizedName(term))));
    if(unique.length>1) return null;
  }
  if (/^humming\s?birds?$/.test(brief.core) && brief.location && ['Midwest','Northeastern U.S.','Southeastern U.S.','Eastern U.S.'].includes(brief.location.region)) {
    return roster.find(item=>item.scientific==='Archilochus colubris');
  }
  const fuzzy=roster.map(item=>({item,score:Math.min(...[item.scientific,...item.terms].map(term=>matchScore(brief.core,term)))}))
    .filter(entry=>Number.isFinite(entry.score)).sort((a,b)=>a.score-b.score);
  return fuzzy.length && (fuzzy.length===1 || fuzzy[0].score<fuzzy[1].score) ? fuzzy[0].item : null;
}

function buildProject(brief,species) {
  const {raw,format,durationSeconds,vibe,season}=brief;
  const location=brief.location ?? habitatFocus(species);
  const hookProject={species,location,format,durationSeconds,prompt:raw,subject:species.common};
  const cue=listeningHookFor(hookProject,{});
  const title=wildlifeHookTitle(hookProject,{},100);
  const fieldGuide=fieldGuideFor(hookProject);
  const chapters=wildlifeChapters({...hookProject,fieldGuide},cue);
  return {prompt:raw,species,location,format,durationSeconds,vibe,season,title,chapters,
    fieldGuide,narrationScript:fieldGuideScript({...hookProject,fieldGuide}),
    hook:cue.hook,listeningHook:cue.hook,listeningCue:cue,onScreenCue:cue.overlayText,
    overlayText:cue.overlayText,locationContext:cue.locationLabel};
}

export function projectSubject(project) {
  return project.species?.common || project.subject || 'Video project';
}

function openProject(brief, intent) {
  const hookProject={subject:intent.subject,primarySubject:intent.primarySubject,location:brief.location,
    format:brief.format,durationSeconds:brief.durationSeconds,prompt:brief.raw};
  const cue=listeningHookFor(hookProject,{});
  const title=wildlifeHookTitle(hookProject,{},100);
  const fieldGuide=fieldGuideFor(hookProject);
  return {...intent,format:brief.format,durationSeconds:brief.durationSeconds,vibe:brief.vibe,
    season:intent.season ?? brief.season,title,fieldGuide,
    narrationScript:fieldGuideScript({...hookProject,fieldGuide}),
    chapters:wildlifeChapters({...hookProject,fieldGuide},cue),
    hook:cue.hook,listeningHook:cue.hook,listeningCue:cue,onScreenCue:cue.overlayText,
    overlayText:cue.overlayText,locationContext:cue.locationLabel};
}

function speciesProject(brief,intent,species) {
  const specific=buildProject(brief,species);
  const subject=species.common;
  // Exact common/wild names first (e.g. 'gray wolf', 'timber wolf'); the full
  // scientific binomial follows only as a catalog key, never a bare genus.
  const visualQueries=[...new Set([...wildPhotoSearchNames(species),subject+' '+(specific.location?.label || '')])].map(query=>query.trim()).filter(Boolean);
  const audioQueries=[subject+' field recording',species.scientific+' sounds',specific.location.habitat+' ambience'];
  return {...intent,...specific,kind:'species',subject,primarySubject:subject,queries:[...new Set([...visualQueries,...audioQueries])],
    visualQueries,audioQueries,audioContext:specific.location.habitat};
}

export function parsePrompt(prompt, requestedFormat='auto') {
  const brief=readBrief(prompt,requestedFormat);
  const intent=parseOpenIntent(prompt,requestedFormat);
  const species=localSpecies(brief);
  return species ? speciesProject(brief,intent,species) : openProject(brief,intent);
}

export async function resolvePrompt(prompt, requestedFormat='auto') {
  const brief=readBrief(prompt,requestedFormat);
  const intent=parseOpenIntent(prompt,requestedFormat);
  const local=localSpecies(brief);
  if(local) return speciesProject(brief,intent,local);
  for(const query of new Set([brief.literal,brief.core,brief.alternative])) {
    if(query.length<3 || query.length>80 || query.split(' ').length>6) continue;
    const species=await resolveTaxon(query);
    if(species) return speciesProject(brief,intent,species);
  }
  return openProject(brief,intent);
}

export function formatClock(seconds) {
  return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}

export function sourceLine(asset) {
  const location=asset.location?' • '+asset.location:'';
  const license=asset.licenseUrl?' ('+asset.licenseUrl+')':'';
  return asset.credit+location+' — '+asset.license+license+(asset.source?' — '+asset.source:asset.label?' — '+asset.label:'');
}

export function verifiedSubject(project,assets) {
  const subject=projectSubject(project);
  if(project.species || !assets) return subject;
  const visuals=[...(assets.photos??[]),...(assets.clips??[])];
  if(!visuals.length || visuals.some(asset=>asset.visualMatch==='documented-light-emission')) return subject;
  const label=subject.replace(/\b(?:bioluminescent|bioluminescence)\b/gi,'').replace(/\s{2,}/g,' ').trim();
  return label || subject;
}

function titleFor(project,assets) {
  // Interactive listening-hook formula: a species (or any project with a
  // verified featured recording) always titles as
  // '<Place/Subject> Calls | Listen for the <signature call>' — with the
  // long-form runtime appended — regardless of vibe or trend profile.
  if(project.species||assets.call||assets.ambience?.audioRole==='featured') {
    return wildlifeHookTitle(project,assets,100);
  }
  const duration=project.format==='long' ? ' | '+formatClock(project.durationSeconds) : '';
  const label=verifiedSubject(project,assets);
  const suffix=assets.ambience?.audioRole==='music' ? ' | Music' : ' | Soundscape';
  return truncateTitle(label.slice(0,100-duration.length-suffix.length)+suffix+duration,100);
}

// A synchronized same-capture recording documents one exact vocalization;
// the Field Guide card must describe that verified call, not the species'
// generic call repertoire.
function synchronizedGuide(project,assets) {
  const label=assets?.synchronizedField?.callLabel;
  if(!label) return null;
  const verified=String(label).replace(/^listen for the\s+/i,'').replace(/[.!?]+$/u,'').trim();
  if(!verified) return null;
  return {...fieldGuideFor(project),
    callType:verified.replace(/\b\w/g,(letter)=>letter.toUpperCase()),
    behavioralMeaning:'This verified recording captures the exact call pictured; picture and sound come from the same source.',
    quizPrompt:'Listen & identify: how many of these calls can you count in the recording?'};
}

export function seoFor(project,assets) {
  const scenes=assets.generatedPlan?.scenes;
  const candidates=[...(assets.clips??[]),...(assets.photos??[])];
  const prepared=project.productionMode===UNIVERSAL_STUDIO&&scenes?.length&&
    scenes.every(scene=>scene.sceneId)&&candidates.some(isVerifiedLocalVisual);
  const used=prepared?new Set(broadcastVisualShots(project,assets,{requireFiles:true}).map(shot=>shot.asset)):null;
  const publishedAssets=used?{...assets,photos:assets.photos?.filter(asset=>used.has(asset)),clips:assets.clips?.filter(asset=>used.has(asset))}:assets;
  const seo=baseSeoFor(project,publishedAssets);
  const audio=[...(assets.ownedAudioSources??[]),...(assets.generatedAudio?.ownedNarrationSources??[])];
  if(audio.length) {
    const credit='Imported audio credits\n'+[...new Set(audio.map(asset=>sourceLine(asset)))].join('\n');
    if(seo.descriptionParts) seo.descriptionParts.push({text:credit});
    else seo.description+='\n\n'+credit;
  }
  const topic=project.productionMode===KIDS_STORY?project.title:project.species?.common??
    (assets.generatedPlan?project.primarySubject??project.subject??assets.generatedPlan.title:verifiedSubject(project,publishedAssets));
  const metadata=youtubeMetadata(project,publishedAssets,seo,topic);
  // Wildlife field-recording packages always carry the listening-hook title
  // (unless the creator approved a custom title), the on-screen listening
  // cue, its real location context and chapter timestamps. Exact Wikimedia /
  // iNaturalist / Internet Archive attributions stay in the description
  // credits built by baseSeoFor.
  if(project.productionMode!==KIDS_STORY&&!publishedAssets.generatedPlan) {
    const cue=listeningHookFor(project,publishedAssets);
    metadata.fieldGuide=synchronizedGuide(project,publishedAssets)??project.fieldGuide??fieldGuideFor(project);
    metadata.narrationScript=project.narrationScript??fieldGuideScript(project);
    metadata.listeningCue=cue;
    metadata.hook=cue.hook;
    metadata.overlayText=cue.overlayText;
    metadata.onScreenCue=cue.overlayText;
    metadata.locationContext=cue.locationLabel;
    metadata.chapterList=Array.isArray(project.chapters)&&project.chapters.length?project.chapters:wildlifeChapters(project,cue);
    if(!metadata.chapters) metadata.chapters=metadata.chapterList.map(({seconds,label})=>formatClock(seconds)+' '+label).join('\n');
    if(!project.metadataEdits?.title&&(project.species||publishedAssets.call||publishedAssets.ambience?.audioRole==='featured')) {
      metadata.title=truncateTitle(wildlifeHookTitle(project,publishedAssets,100),59);
    }
  }
  return metadata;
}

function baseSeoFor(project,assets) {
  if(project.productionMode===KIDS_STORY) {
    const title=project.title.replace(/[<>]/g,'').slice(0,100);
    const lesson=assets.kidsTimeline.lesson;
    const description=[
      project.metadataEdits?.intro,
      title+'.',
      lesson,
      'An original animated story with Pip and Luma and locally generated character voices.'+
        (project.mixSettings?.musicAssetId?' Music supplied by the uploader.':' Music composed in Studio.'),
    ].filter(Boolean).join('\n\n');
    return {title,description,chapters:''};
  }
  if (assets.generatedPlan) {
    const plan=assets.generatedPlan;
    if(project.productionMode===UNIVERSAL_STUDIO) {
      const name=plan.title.replace(/[<>]/g,'');
      const footage=assets.clips??[];
      const visuals=assets.photos??[];
      const photos=visuals.filter(asset=>!asset.generated);
      const illustrations=visuals.filter(asset=>asset.generated);
      const illustratedLabel=plan.fictional?'Illustrated Story':'Illustrated Video';
      const sourced=footage.length||photos.length;
      const mediaType=sourced?(assets.generatedAudio?.narration?'Narrated Video':'Original Video'):illustratedLabel;
      const realMedia=[footage.length?'footage':null,photos.length?'photographs':null].filter(Boolean).join(' and ');
      const treatment=sourced?'with licensed '+realMedia+(illustrations.length?' and original illustrations':''):'with original illustrations';
      const chapters=Array.isArray(plan.chapters)&&plan.chapters.length>=3
        ?plan.chapters.map(({startSeconds,title})=>formatClock(startSeconds)+' '+title).join('\n'):'';
      const outline=chapters||[...new Set(plan.scenes.map(scene=>scene.heading).filter(Boolean))].slice(0,8).join(' · ');
      const sources=[['Footage credits',footage],['Photograph credits',photos],['Illustration credits',illustrations]].flatMap(([heading,items])=>
        items.length?[heading+'\n'+[...new Set(items.map(sourceLine))].join('\n')]:[]);
      const shareAlike=[...footage,...photos].some(asset=>asset.shareAlike)?
        'Adaptations of CC BY-SA material keep the source’s stated share-alike license.':'';
      const voices=assets.generatedAudio?.mode==='owner-narration-and-score'?'Narration supplied by the uploader.':
        assets.generatedAudio?.mode==='mixed-narration-and-score'?'Uploader-recorded and computer-generated narration.':
        assets.generatedAudio?.narration?'Computer-generated narration.':'';
      const soundtrack=[voices,project.mixSettings?.musicAssetId?'Music supplied by the uploader.':'Music composed in Studio.'].filter(Boolean).join(' ');
      const references=plan.references?.length?'Research\n'+plan.references.map(({title,url,licenseUrl})=>
        title+' — '+url+(licenseUrl?' · '+licenseUrl:'')).join('\n'):'';
      const descriptionParts=[{text:project.metadataEdits?.intro},{text:name+' '+treatment+'.'},
        {text:outline,optional:true},...[soundtrack,...sources,shareAlike,references].map(text=>({text}))];
      return {title:name+' | '+mediaType,
        descriptionParts,chapters};
    }
    const mode=plan.fictional?'Original illustrated fiction':'Original illustrated video';
    const audio=assets.generatedAudio?.narration?'Computer-generated narration and an original synthesized score.':'Original synthesized score.';
    const name=plan.title.replace(/[<>]/g,'');
    const outline=plan.scenes.map(scene=>scene.heading).join(' · ');
    const credits=assets.photos?.length
      ? '\n\nPhotographs and source credits\n'+assets.photos.map(sourceLine).join('\n')
        +(assets.photos.some(photo=>photo.shareAlike)?'\n\nAdaptations of CC BY-SA material keep the source’s stated share-alike license.':'') : '';
    const description=mode+' about '+name+'.\n\n'+outline+'\n\n'+audio
      +(assets.sourceGap?' The soundtrack was generated for this illustration.':'')
      +credits+'\n\nProduced in Western Wildlife Studio.';
    return {title:name+' | '+(plan.fictional?'Illustrated Story':'Illustrated Video'),
      description:project.metadataEdits?.intro?project.metadataEdits.intro+'\n\n'+description:description,
      chapters:''};
  }
  const name=projectSubject(project), location=project.location;
  const call=assets.call;
  const field=assets.fieldShort;
  const capture=assets.clips?.[0];
  const sync=assets.synchronizedField;
  const together=/^[a-f0-9]{64}$/.test(sync?.sourceSha256??'')&&capture?.sha256===sync.sourceSha256&&
    call?.captureSha256===sync.sourceSha256&&capture.source===call.source;
  const isSpeciesRecording=project.species && call;
  const featured=call || (assets.ambience?.audioRole==='featured' ? assets.ambience : null);
  const usesMusic=assets.ambience?.audioRole==='music';
  const intro=together?`Hear ${name} in the original sound captured with this footage${capture.location?' in '+capture.location:''}.`+
    (sync.callLabel?' '+sync.callLabel.replace(/[.!?]+$/u,'')+'.':''):
    field?`Hear ${name} in a field recording${call.location?' from '+call.location:''}. ${field.clue}`:isSpeciesRecording
    ? (project.format==='short'?'Hear a real '+name.toLowerCase()+' recording and learn one field clue.':
      'A '+formatClock(project.durationSeconds)+' listening session with real '+name.toLowerCase()+' field audio, layered natural ambience and repeating field notes.')
    : featured ? name+' with separately sourced recorded sound. Listen for '+featured.label.toLowerCase()+'.'
    : name+' with '+(assets.ambience?.label || 'separately sourced ambience')+'.'+
      (project.species ? (usesMusic?' Music accompanies the wildlife imagery.':' This soundtrack uses environmental sound.') : '');
  const assetGroups=together?[['Footage and original sound',[capture]]]:[
    [project.species&&call?'Species recording':'Featured sound',[featured].filter(Boolean)],
    [assets.ambience?.audioRole==='music'?'Music':'Ambience',field?.mode==='source-only'?[]:[assets.ambience,assets.background].filter(asset=>asset && asset!==featured)],
    ['Photographs and footage',[...assets.photos,...(assets.clips??[])]],
  ];
  const all=assetGroups.flatMap(([,records])=>records);
  const credits=assetGroups.filter(([,records])=>records.length).map(([heading,records])=>heading+'\n'+
    [...new Map(records.map(record=>[record.source,record])).values()].map(sourceLine).join('\n')).join('\n\n');
  const hookCue=listeningHookFor(project,assets);
  const chapterList=Array.isArray(project.chapters)&&project.chapters.length?project.chapters:wildlifeChapters(project,hookCue);
  const chapters=chapterList.map(({seconds,label})=>formatClock(seconds)+' '+label).join('\n');
  const hookLine='\n\nOn-screen listening cue: '+hookCue.overlayText+'.'+
    (hookCue.locationLabel?' Recorded in '+hookCue.locationLabel+'.':'');
  const locationText=!together&&location?.requested?'\n\n'+(project.species?'Habitat focus: ':'Requested setting: ')+location.label+
    (call?'. Recording location: '+(call.location || 'unspecified by the source')+'.':'.'):'';
  const shareAlike=all.some(asset=>asset.shareAlike)?'\n\nAdaptations of CC BY-SA material keep the source’s stated share-alike license.':'';
  const government=all.some(asset=>/public domain/i.test(asset.license) && /(?:National Park Service|NASA|NOAA|U\.S\. Fish and Wildlife)/i.test(asset.provider || asset.credit))
    ? '\n\nNo claim to original U.S. Government works.' : '';
  const scenes=all.filter(asset=>asset.kind==='photo'||asset.kind==='clip');
  const visualLine=!project.species && scenes.length
    ? '\n\nVisual sources illustrate the scene: '+[...new Set(scenes.map(asset=>asset.label).filter(Boolean))].join('; ').slice(0,620)+'.'
      +(scenes.some(asset=>asset.visualMatch==='related-scene') && !scenes.some(asset=>asset.visualMatch==='documented-light-emission') && /^bioluminescen/i.test(name)
        ? ' The sources do not document visible light emission.' : '')
    : '';
  const captureNote=together&&typeof capture.notes==='string'?capture.notes.replace(/^Both picture and sound come from this recording\.\s*/i,''):'';
  const sourceEdit=together?'The source was excerpted and reframed, and the original audio was level-adjusted.'+
    (Math.round(project.durationSeconds*STUDIO_FPS)>sync.segmentFrames?' The synchronized excerpt repeats.':'')+
    (captureNote?' '+captureNote:''):
    'Picture and sound were sourced separately. Media was cropped, animated, excerpted or mixed as applicable.';
  const guide=synchronizedGuide(project,assets)??fieldGuideFor(project);
  const guideBlock='\n\nField Guide — Listen & Identify\nCommon name: '+guide.commonName
    +(guide.scientificName?'\nScientific name: '+guide.scientificName:'')
    +'\nHabitat & range: '+guide.habitatRange
    +'\nCall type: '+guide.callType+' — '+guide.behavioralMeaning
    +'\n'+guide.quizPrompt;
  const description=intro+hookLine+guideBlock+(!together&&isSpeciesRecording && project.species.note?'\n\n'+project.species.note:'')+locationText+visualLine
    +'\n\n'+sourceEdit
    +(field?'\n\nListening clue: '+field.clueSource:'')
    +(chapters?'\n\n'+chapters:'')+'\n\nSource credits\n'+credits+shareAlike+government
    +'\n\n© '+WILDLIFE_COPYRIGHT+'. Wildlife & Nature series.';
  const custom=project.metadataEdits;
  return {title:titleFor(project,assets),description:custom?.intro ? custom.intro+'\n\n'+description : description,chapters};
}

export function enhancementPrompt(prompt) {
  return 'Clarify this video production brief. Preserve its exact subject, setting, location, format, total duration, scene timing, characters, dialogue, transitions and style. Keep existing paragraphs and scene breaks. Return only the brief. Do not invent an event, a source, a location or a license.\n\nBrief: '+prompt;
}
