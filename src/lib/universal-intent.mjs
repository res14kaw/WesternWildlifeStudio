import {requestedLocationMatch} from './geography.mjs';
import {inferProductionMode,isAnimalSubject,maleDeerSubjectName,productionChoice,requestedProductionMode,requiresSynchronizedWildlife,UNIVERSAL_STUDIO,wantsAnimalRecording,WILDLIFE_YOUTUBE,withoutFieldAudioSuffix} from './production-mode.mjs';
import {normalizeVideoBrief} from './video-brief.mjs';
import {authoredLayout,authoredRuntime} from './authored-storyboard.mjs';
import {withoutTimedBreakDirections} from './timed-breaks.mjs';

const wordNumbers=new Map(Object.entries({
  ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,
  thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,
  one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,
}));
const durationUnits='(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)';
const multiples='(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
const digits='(?:one|two|three|four|five|six|seven|eight|nine)';
const durationPattern=new RegExp('\\b(\\d+(?:\\.\\d+)?|'+multiples+'[ -]'+digits+'|'+[...wordNumbers.keys()].join('|')+')\\s*-?\\s*('+durationUnits+')\\b','giu');
const shortFormat=/(?<![\p{L}-])(?:shorts?|tiktok(?:s)?|reels?|vertical|9\s*:\s*16)(?![\p{L}-])/giu;
const longFormat=/(?<![\p{L}-])(?:long[ -]form|horizontal|landscape video|16\s*:\s*9)(?![\p{L}-])/giu;
const productionNouns=/\b(?:video(?:\s+clip)?(?!\s+games?\b)|documentary|footage|soundscape|ambience|ambient|asmr|relaxing|relaxation|cinematic|fast[ -]facts?)\b/giu;
const sceneBoundary=/^(.+?)\s+(?:over|under|beside|near|against|during|beneath|above|outside|inside|across|among|amid|along|surrounding)\s+(.+)$/iu;
const weather=/\b(?:thunderstorms?|thunder|lightning|rainstorms?|rainfall|rainy|raining|rain|snowfall|snowy|snow|windy|foggy|misty|blizzards?)\b/iu;
const music=/\b(?:music|jazz|lo[- ]?fi|blues|orchestral|bluegrass|instrumental|soundtrack|lullab(?:y|ies)|hip[- ]hop|melody|song|piano\s+(?:solo|music)|saxophone\s+(?:solo|music))\b/iu;
const instructional=/\b(?:how to|tutorial|lesson|repair|history of|restoration|explainer|explain|timelapse|time lapse)\b/iu;
const ocean=/\b(?:ocean|sea|marine|subsea|undersea|underwater|seafloor|reef|abyssal)\b/iu;
const deepOcean=/\b(?:deep[- ]sea|deep[- ]ocean|ocean depths|deep underwater|abyssal|seafloor)\b/iu;
const lightInLife=/\bbioluminescen(?:t|ce)\b/iu;
const genericMarineSubject=/\b(?:creatures|animals|organisms|marine life|sea life|ocean life|ecosystem|wildlife)\b/iu;
const urban=/\b(?:city|urban|street|sidewalk|neon|alley|pavement|downtown|traffic|boulevard|town)\b/iu;
const precipitation=/\b(?:rainstorms?|rainfall|rainy|raining|rain|stormy|thunderstorms?|thunder|lightning)\b/iu;
const terrain=/\b(?:(?:desert|alpine|coastal|tropical|snowy|wooded)\s+[\p{L}-]+|forests?|woodland|mountains?|meadows?|canyons?|rivers?|streams?|creeks?|waterfalls?|lakes?|beaches?|dunes?|surf|wetlands?|gardens?|countryside|parks?|trails?|valleys?|harbors?|harbours?|marshes?)\b/iu;
const timeOfDay=/\b(?:golden hour|blue hour|late night|nighttime|night|sunset|dusk|twilight|sunrise|dawn)\b/iu;
const seasonWords=/\b(?:winter|spring|summer|fall|autumn|snowy?)\b/iu;
const locationContext=/^(?:(?:the|a|an)\s+)?(?:(?:deep|still|dim|bright|complete|total|direct|soft|warm|cold|heavy|dense|low|dark|high|thick|gentle|early|late|clear|rough|open)\s+)*(?:ocean|sea|water|silence|rain|snow|thunder|darkness|light|moonlight|fog|mist|clouds?|shadows?|front|frame|motion|distance|background|foreground|wind|forests?|woods|marsh(?:es)?|sky|space|night|daylight|spring|summer|fall|autumn|winter|style|the style)(?:\s+.*)?$/iu;
const minorWords=new Set(['a','an','and','as','at','by','for','in','of','on','or','over','the','to','with']);
const genericSubjectDescriptor=/^(?:animal|wildlife|nature|cinematic|professional|educational|narrated|animated|cartoon|short|long)$/iu;

function tidy(value) {
  return value.replace(/^[\s,!?;:–—-]+|[\s.,!?;:–—-]+$/gu,'').replace(/\s+/gu,' ').trim();
}

function normalizeSpelling(text) {
  return text.replace(/\bhumming[ -]birds?\b/giu,word=>/s$/i.test(word)?'hummingbirds':'hummingbird')
    .replace(/\bbiolumines(?:ence|sance)\b/giu,'bioluminescence')
    .replace(/\bbiolumin(?:esant|isent|esent)\b/giu,'bioluminescent')
    .replace(/\bjelly[ -]fish\b/giu,'jellyfish')
    .replace(/\bthundrstorms?\b/giu,word=>/s$/i.test(word)?'thunderstorms':'thunderstorm');
}

function titleCase(text) {
  return text.split(' ').map((part,index)=>{
    if(index>0 && minorWords.has(part.toLowerCase())) return part.toLowerCase();
    return part.replace(/(^|[-/])(\p{L})/gu,(_,prefix,first)=>prefix+first.toUpperCase());
  }).join(' ');
}

function numberValue(value) {
  if(/^\d/u.test(value)) return Number(value);
  return value.toLowerCase().split(/[- ]/u).reduce((sum,word)=>sum+(wordNumbers.get(word)??0),0);
}

function requestedRuntime(value,{explicitOnly=false}={}) {
  const amounts=[...value.matchAll(durationPattern)];
  const explicit=amounts.find(match=>/\b(?:run(?:ning)?[ -]?time|duration|total(?: length)?|overall(?: length)?)\s*(?:of|is|=|:)?\s*$/iu.test(value.slice(0,match.index)));
  const main=explicit??(explicitOnly?null:amounts.find(match=>{
    const before=value.slice(0,match.index);
    const after=value.slice(match.index+match[0].length);
    // Local directions should never change the duration of the production.
    return !/\b(?:first|last|each|every|between|after|before|opening|closing|hold for)\s*$/iu.test(before)&&
      !/^\s*(?:(?:black|to black|audio|video|slow|long|brief|ad|out|in)\s+){0,4}(?:fades?|breaks?|acts?|transitions?|pauses?|shots?|beats?|silence|intro|outro|hold)\b/iu.test(after)&&
      !/[.:;\n]\s*(?:cast|act|scene|shot|transition|fade|opening|closing|music|pacing|theme|chapters?)\b/iu.test(before);
  }));
  if(main) {
    const start=amounts.indexOf(main);
    const selected=[main];
    let prior=main;
    for(const match of amounts.slice(start+1)) {
      if(!/^(?:\s+|\s+and\s+)$/iu.test(value.slice(prior.index+prior[0].length,match.index))) break;
      if(match[2][0].toLowerCase()===prior[2][0].toLowerCase()) break;
      selected.push(match);
      prior=match;
    }
    return {start:main.index,end:prior.index+prior[0].length,seconds:Math.round(selected.reduce((sum,match)=>
      sum+numberValue(match[1])*(/^h/i.test(match[2])?3600:/^m/i.test(match[2])?60:1),0))};
  }
  const clock=[...value.matchAll(/\b(\d{1,2}):([0-5]\d)\b/gu)].filter(match=>
    !/[-–—]\s*$/u.test(value.slice(0,match.index))&&
    !/^\s*(?:[-–—]|,\s*\d)/u.test(value.slice(match.index+match[0].length))&&
    !/\b(?:at|from|until|after|before|fade|break)\s*$/iu.test(value.slice(0,match.index)));
  const labeledClock=clock.find(match=>/\b(?:run(?:ning)?[ -]?time|duration|total(?: length)?|overall(?: length)?)\s*(?:of|is|=|:)?\s*$/iu.test(value.slice(0,match.index)));
  const clockMatch=labeledClock??(!explicitOnly&&clock.length===1?clock[0]:null);
  if(clockMatch) {
    const match=clockMatch;
    return {start:match.index,end:match.index+match[0].length,seconds:Number(match[1])*60+Number(match[2])};
  }
  return null;
}

function wordCount(value) {
  return value.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length??0;
}

function estimateAuthoredRuntime(raw, layout) {
  const markers=layout?.markers??[];
  const sceneCount=markers.length;
  if(sceneCount===0) return null;

  const sceneTexts=markers.map((marker,index)=>raw.slice(marker.bodyStart,markers[index+1]?.index??raw.length));
  const narration=sceneTexts.flatMap(scene=>[...scene.matchAll(/\b(?:narration|voice[ -]?over|dialogue)\s*:\s*(?:"([^"]*)"|“([^”]*)”|([^\r\n.]+))/giu)]
    .map(match=>match[1]??match[2]??match[3]??''));
  const spokenWords=narration.reduce((total,line)=>total+wordCount(line),0);

  // Prefer estimated speech length when a script labels its spoken lines. Keep
  // at least 15 seconds per scene for visuals and transitions. If a numbered
  // multi-scene brief has no usable narration text, use the safe 3-minute
  // default, scaled up for larger scene counts.
  if(spokenWords>0) return Math.max(sceneCount*15,Math.ceil(spokenWords*60/150+sceneCount*1.5));
  return Math.max(180,sceneCount*18);
}

function durationAndStyle(raw, requestedFormat, storyboardSeconds, sourcePrompt, layout) {
  const normalized=raw.toLowerCase();
  const hasShort=Boolean(normalized.match(shortFormat));
  const hasLong=Boolean(normalized.match(longFormat));
  if(requestedFormat==='auto' && hasShort && hasLong) throw new Error('Choose either Short or landscape format.');
  const clearFormats=raw.replace(shortFormat,' ').replace(longFormat,' ');
  // Scene scripts often contain local cues such as "wait 3 seconds" or a
  // "5-second opening shot". Those are not the total video runtime. For an
  // authored layout, accept an unlabeled runtime only from the pre-scene
  // brief, while still honoring an explicitly labeled total runtime anywhere.
  const duration=layout
    ? requestedRuntime(sourcePrompt,{explicitOnly:true})??requestedRuntime(layout.opening.replace(shortFormat,' ').replace(longFormat,' '))
    : requestedRuntime(clearFormats);
  const storyboardDuration=Number.isFinite(storyboardSeconds)&&storyboardSeconds>0&&storyboardSeconds<=2400?storyboardSeconds:null;
  const estimated=estimateAuthoredRuntime(sourcePrompt,layout);
  const stated=duration?.seconds??storyboardDuration??estimated;
  // Science/process explainers ("how clouds come together") are long-form
  // briefs with a two-minute default, not Shorts.
  const explainer=/\bhow\b.{0,120}\b(?:come together|hunt|forms?|formed|forming|works?|happen\w*|develop\w*|are made|is made|change|changes|move|moves|grow|grows)\b/iu.test(normalized)&&!hasShort;
  const cuesLong=stated>58 || explainer || /\b(?:documentary|extended|soundscape)\b/iu.test(normalized);
  const explicitFormat=requestedFormat==='auto'?(hasShort?'short':hasLong?'long':null):requestedFormat;
  const untimed=duration?clearFormats.slice(0,duration.start)+' '+clearFormats.slice(duration.end):clearFormats;
  return {explicitFormat,cuesLong,explainer,stated,hasExplicitDuration:Boolean(duration),sceneCount:layout?.markers?.length??0,
    text:stated===null?untimed:untimed.replace(/\b(?:in|within|for)\s+(?:an?\s*)?$/iu,'')};
}

function runtime(timing,raw,mode,deerFocus) {
  const universal=mode===UNIVERSAL_STUDIO;
  const deerPreset=universal&&deerFocus&&timing.stated===null;
  const inferredLong=timing.cuesLong||timing.sceneCount>0;
  const format=timing.explicitFormat??(universal&&!deerPreset&&inferredLong||timing.cuesLong?'long':'short');
  // The male-deer short preset only applies to short output; an explicit
  // long-form male-deer life brief keeps the full-length 15-minute default.
  const deerLongPreset=universal&&deerFocus&&timing.explicitFormat==='long'&&timing.stated===null;
  const effectiveDeerPreset=deerPreset&&format==='short';
  const fallbackSeconds=universal?(deerLongPreset?900:effectiveDeerPreset?42:timing.sceneCount>0?180:timing.explainer&&format==='long'?120:format==='long'?180:60):format==='long'?900:42;
  let durationSeconds=timing.stated;
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0) {
    if(timing.hasExplicitDuration) {
      const allowed=universal?'4 seconds to 40 minutes':format==='long'?'8 to 20 minutes':'30 to 58 seconds';
      throw new Error('Choose a '+(format==='long'?'long-form':'Shorts')+' duration from '+allowed+'.');
    }
    durationSeconds=fallbackSeconds;
  }
  const [minimum,maximum]=universal?[4,format==='long'?2400:180]:format==='long'?[480,1200]:[30,58];
  if(durationSeconds<minimum||durationSeconds>maximum) {
    if(timing.hasExplicitDuration) {
      const allowed=universal?(format==='long'?'4 seconds to 40 minutes':'4 seconds to 3 minutes'):
        format==='long'?'8 to 20 minutes':'30 to 58 seconds';
      throw new Error('Choose a '+(format==='long'?'long-form':'Shorts')+' duration from '+allowed+'.');
    }
    durationSeconds=Math.min(maximum,Math.max(minimum,durationSeconds));
  }
  const vibe=/\b(?:asmr|ambient|ambience|soundscape)\b/iu.test(raw)?'ambient'
    :/\b(?:relax(?:ing|ation)?|calm(?:ing)?|soothing|sleep)\b/iu.test(raw)?'relaxing'
    :/\b(?:documentary|dramatic|cinematic|historical|brief)\b/iu.test(raw)||universal&&format==='long'?'documentary'
    :format==='long'?'ambient':'fast-fact';
  return {format,durationSeconds,vibe};
}

function simplifyBrief(value) {
  const sameTake=requiresSynchronizedWildlife(value);
  const noCommand=value.replace(/^(?:\s*(?:please|kindly|hey|would you|could you|can you|I (?:need|want|would like)|(?:make|create|produce|render|generate|build|show) (?:me\s+)?|do\s+me)\s*[,;:]?\s*)+/iu,'')
    .replace(/^\s*(?:(?:a|an|the)\s+)?(?:([\p{L}-]+)\s+)?(?:video|clip|film|short|documentary|brief|guide|overview|explainer)\s+(about|of|showing|on|featuring|with|using)\s+/iu,
      (_,descriptor,joiner)=>descriptor&&joiner.toLowerCase()==='with'&&
        (isAnimalSubject(descriptor)||(sameTake&&!genericSubjectDescriptor.test(descriptor)))?descriptor+' with ':'')
    .replace(/^\s*(?:with\s+)?(?:a|an|the)\s+/iu,'')
    .replace(/^\s*(?:of|about|featuring|showing|with|using)\s+/iu,'');
  const subjectBrief=sameTake?withoutFieldAudioSuffix(tidy(noCommand)):noCommand;
  return tidy(subjectBrief.replace(productionNouns,' ').replace(/\b(?:e\.?g\.?|mp4|uhd|1080p|1080\s*[x×]\s*1920|720p|1920\s*[x×]\s*1080|4k|(?:30|60)\s*fps)\b/giu,' ')
    .replace(/(?:[;,]\s*|\s+)(?:set to|in the style of|format as)\s*$/iu,'')
    .replace(/\b(?:for|lasting|at(?: about)?|and)\s*$/iu,''));
}

function getLocation(scene) {
  const match=requestedLocationMatch(scene);
  if(!match || locationContext.test(match.location.label) || /^(?:the )?(?:midnight|twilight|bathypelagic|mesopelagic|abyssopelagic) zone$/iu.test(match.location.label)) return {scene,location:null};
  if(match.location.region==='Requested region' && !/^[\p{L}.'’ -]{2,60}$/u.test(match.location.label)) {
    return {scene,location:null};
  }
  const before=scene.slice(0,match.start).replace(/(?:\b(?:based|recorded|filmed|set|shot)\s+)?\b(?:in|near|from)\s*$/iu,'');
  const subject=tidy(before+' '+scene.slice(match.end));
  return subject?{scene:subject,location:match.location}:{scene,location:null};
}

function soundContext(scene) {
  const rain=precipitation.test(scene);
  if(urban.test(scene) && rain) return 'rainy street';
  if(/\b(?:thunderstorms?|thunder|lightning)\b/iu.test(scene)) return 'distant thunder and rain';
  if(deepOcean.test(scene) || /\b(?:jellyfish|hydrophone|underwater|subsea)\b/iu.test(scene)) return 'underwater ocean';
  if(ocean.test(scene) || /\b(?:coastal|beach|shore|surf)\b/iu.test(scene)) return 'ocean waves';
  if(rain) return 'natural rainfall';
  if(/\b(?:creek|stream|waterfalls?)\b/iu.test(scene)) return 'flowing water';
  if(/\b(?:forest|woodland|jungle|rainforest|trees?)\b/iu.test(scene)) return 'wind in trees';
  if(/\b(?:snow|snowy|snowfall|blizzard)\b/iu.test(scene)) return 'winter wind';
  if(/\b(?:wind|winds|windy)\b/iu.test(scene)) return 'natural wind outdoors';
  if(urban.test(scene)) return 'city street';
  return tidy(scene);
}

function reduceWords(value) {
  return value.toLowerCase().replace(/\b(?:beautiful|stunning|authentic|professional|gorgeous|epic|vintage|portrait|wide|slow|showcasing|with|of|and|through|in|on|at|over)\b/gu,' ')
    .replace(/\s+/gu,' ').trim();
}

function distinct(phrases,limit) {
  const byPhrase=new Map();
  for(const phrase of phrases.filter(Boolean).map(tidy).filter(Boolean)) {
    const words=phrase.split(' ').slice(0,18).join(' ');
    if(!byPhrase.has(words.toLowerCase())) byPhrase.set(words.toLowerCase(),words);
  }
  return [...byPhrase.values()].slice(0,limit);
}

function selectQueries({full,subject,setting,location,audioKind,audioContext,style}) {
  const isDeep=deepOcean.test(full);
  const isGlowing=lightInLife.test(full);
  const broadMarine=isDeep && genericMarineSubject.test(full);
  const groupedJellyfish=isDeep && (broadMarine || /\bjellyfish\b/iu.test(subject));
  const exact=tidy([full,location?.label].filter(Boolean).join(' '));
  const broad=reduceWords(full);
  const scenery=setting && setting.toLowerCase()!==location?.label?.toLowerCase()?setting.replaceAll(' · ',' '):'';
  const withoutGenre=audioKind==='music'?tidy(full.replace(music,' ').replace(/\b(?:vintage|retro)\b/giu,' ')):'';
  const visualQueries=distinct([
    exact,
    isDeep&&isGlowing?'deep sea bioluminescent '+(broadMarine?'marine animals':reduceWords(subject).replace(/\b(?:bioluminescen(?:t|ce)|deep[- ]sea|deep[- ]ocean)\b/gu,'').trim()):'',
    withoutGenre,
    location?.label?[subject,location.label].join(' '):null,
    groupedJellyfish?'deep sea jellyfish':null,
    groupedJellyfish?'ocean jellyfish NOAA':null,
    broad!==full.toLowerCase()?broad:null,
    !broadMarine && scenery && location?.label && !scenery.toLowerCase().includes(location.label.toLowerCase())
      ?[reduceWords(scenery),location.label].join(' '):null,
    full!==subject?[subject,scenery].filter(Boolean).join(' '):null,
    subject+' '+(isDeep?'underwater':style==='archival'?'archival footage':'photography'),
    subject,
  ],6);
  const audioQueries=distinct(audioKind==='music'?[
    subject+' instrumental',exact+' music',reduceWords(subject)+' instrumental music',
    audioContext!==full?audioContext+' ambience':null,
  ]:[
    audioContext+' ambience',
    /thunder/i.test(audioContext)?'distant rolling thunder rain field recording':null,
    exact+' field recording',
    audioContext==='underwater ocean'?'underwater ocean hydrophone ambience':null,
    audioContext!==full?audioContext+' field recording':null,
    subject+' soundscape',
  ],6);
  const queries=distinct([
    visualQueries[0],visualQueries[1],audioQueries[0],visualQueries[2],audioQueries[1],visualQueries[3],
    subject+' real footage',audioContext+' natural ambience',subject+' documentary photo',
  ],6);
  return {queries,visualQueries,audioQueries};
}

export function parseOpenIntent(prompt, requestedFormat='auto', requestedMode='auto') {
  const raw=normalizeVideoBrief(prompt);
  if(!['auto','short','long'].includes(requestedFormat)) throw new Error('Choose From prompt, Short or Full video.');
  const mode=requestedProductionMode(requestedMode??'auto');
  const layout=authoredLayout(raw);
  const header=withoutTimedBreakDirections(layout?.opening.trim()||raw);
  const timing=durationAndStyle(normalizeSpelling(header.replace(/[–—]/gu,'-')),requestedFormat,authoredRuntime(layout),raw,layout);
  const titled=raw.match(/\b(?:called|titled|(?:cartoon|film|story|episode|animation|documentary|video)\s*:)\s*["“]([^"”\r\n]{2,120})["”]/iu);
  const namedSubject=titled?tidy(titled[1]):null;
  const recordedWildlife=requiresSynchronizedWildlife(raw)?getLocation(timing.text):null;
  const {scene,location:sceneLocation}=getLocation(namedSubject??simplifyBrief(recordedWildlife?.scene??timing.text));
  const location=recordedWildlife?.location??sceneLocation;
  if(!/\p{L}/u.test(scene) || /^(?:and|or|with|around|from|please|a|an|the)$/iu.test(scene)) {
    throw new Error('Add a subject, scene, or concept to the brief.');
  }
  const boundary=scene.match(sceneBoundary);
  const sceneTime=scene.match(timeOfDay)?.[0];
  const sceneWeather=scene.match(weather)?.[0];
  const scenicTerrain=deepOcean.test(scene)?'deep sea':scene.match(terrain)?.[0];
  const style=instructional.test(scene)||/\bhow .{1,80} (?:forms?|come together|works?)\b/iu.test(scene)?'explanatory'
    :/\b(?:archive|archival|history|vintage|retro|historic|historical)\b/iu.test(raw)?'archival'
    :ocean.test(scene)||weather.test(scene)||terrain.test(scene)?'field':'editorial';
  const audioKind=music.test(scene) && !instructional.test(scene)?'music':'ambience';
  const audioContext=soundContext(scene);
  const musicSubject=audioKind==='music'?tidy(scene.replace(/\b(?:rainy|snowy|stormy)\s+(?:night|evening|day|afternoon)\b.*$/iu,'')
    .replace(/\b(?:at|during)\s+(?:night|sunset|dawn|dusk)\b.*$/iu,'')):'';
  const thematicSubject=tidy(scene.replace(/^(?:history|origins?|evolution|restoration|process|art)\s+of\s+(?:(?:a|an|the)\s+)?/iu,''));
  const deerFocus=maleDeerSubjectName(boundary?.[1]||thematicSubject);
  const primarySubject=musicSubject||deerFocus||boundary?.[1]||thematicSubject;
  const season=scene.match(seasonWords)?.[0]?.toLowerCase();
  const context=boundary?.[2]??(deepOcean.test(scene)?'deep sea':null);
  const sceneDetails=[scenicTerrain,sceneWeather,sceneTime,season,location?.label].filter(Boolean);
  const uniqueDetails=sceneDetails.filter(item=>!context?.toLowerCase().includes(item.toLowerCase()));
  const setting=distinct([context,...uniqueDetails],4).join(' · ');
  const intent = {
    prompt:raw,kind:'topic',subject:namedSubject??titleCase(deerFocus?scene.replace(/\blife\s+a\s+male deer\b/iu,'life of a male deer'):scene),
    primarySubject,setting,location,
    season:season?.startsWith('snow')?'winter':season,style,audioKind,audioContext,
  };
  const productionMode=mode==='auto'?(layout?UNIVERSAL_STUDIO:inferProductionMode(intent)):mode;
  if(productionMode===WILDLIFE_YOUTUBE&&(wantsAnimalRecording(raw,primarySubject)||requiresSynchronizedWildlife(raw,primarySubject))) {
    intent.primarySubject=withoutFieldAudioSuffix(primarySubject)||primarySubject;
  }
  const queryPlan=selectQueries({full:scene,subject:intent.primarySubject,setting,location,audioKind,audioContext,style});
  const display=runtime(timing,raw,productionMode,deerFocus);
  const sixtyFrames=/\b(?:60\s*(?:fps|frames? per second)|1080p\s*60)\b/i.test(raw);
  const thirtyFrames=/\b(?:30\s*(?:fps|frames? per second)|1080p\s*30)\b/i.test(raw);
  const frameRate=productionMode===UNIVERSAL_STUDIO
    ?(sixtyFrames?60:thirtyFrames?30:display.format==='short'?60:30):30;
  return {...intent,...queryPlan,...display,frameRate,frameRateExplicit:sixtyFrames||thirtyFrames,productionMode};
}

export function needsWildlifeReprepare(project) {
  if(!project?.assets||project.export||project.youtubeUpload?.receipt?.videoId||project.offline) return false;
  const modeChoice=project.modeChoice??'auto';
  if(modeChoice===WILDLIFE_YOUTUBE||modeChoice==='auto') {
    const synchronized=requiresSynchronizedWildlife(project.prompt,project.subject);
    if(project.productionMode===WILDLIFE_YOUTUBE) return synchronized&&!project.requiresSynchronizedWildlife;
    if(project.productionMode!==UNIVERSAL_STUDIO||modeChoice!=='auto') return false;
    try {
      const intent=parseOpenIntent(project.prompt,project.formatChoice??'auto');
      return intent.productionMode===WILDLIFE_YOUTUBE&&productionChoice(project.prompt,project.sourceMode)!=='illustrated';
    } catch {
      return false;
    }
  }
  return false;
}
