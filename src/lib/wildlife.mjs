import {habitatFocus,requestedLocationMatch,termPattern} from './geography.mjs';
import {matchScore,normalizedName,resolveTaxon} from './taxon.mjs';
import {parseOpenIntent} from './universal-intent.mjs';
import {UNIVERSAL_STUDIO,withoutFieldAudioSuffix} from './production-mode.mjs';
import {KIDS_STORY} from './kids-story-mode.mjs';
import {youtubeMetadata} from './youtube-metadata.mjs';
import {STUDIO_FPS} from './scene-timing.mjs';
import {normalizeVideoBrief} from './video-brief.mjs';
import {broadcastVisualShots,isVerifiedLocalVisual} from '../video/subject-media.mjs';

export const roster = [
  ['Bald Eagle','Haliaeetus leucocephalus','Rivers, coasts and open water','bald eagles|bald eagle|american eagle|eagle|eagles','Along a river or shoreline, scan exposed perches and the air above open water.','North American waterways'],
  ['Grizzly Bear','Ursus arctos','Mountain forests and alpine meadows','grizzly bears|grizzly bear|grizzlies|grizzly|brown bear','Grizzlies are North American brown bears. Western habitat includes mountain forests and open meadows.','Northern Rockies'],
  ['Gray Wolf','Canis lupus','Forests and open valleys','gray wolves|grey wolves|gray wolf|grey wolf|wolves|wolf','Howling can help wolves maintain contact across distance.','Northern forests and Rocky Mountains'],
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
].map(([common,scientific,habitat,terms,note,region])=>({
  common,scientific,habitat,terms:terms.split('|'),note,region,slug:normalizedName(common).replaceAll(' ','-'),
}));

export const brand=Object.freeze({name:'Quiet Interval',region:'Wildlife field recordings',colors:['#111916','#1e2b24','#dbc8a6','#d3a66d']});

const wordMinutes=Object.freeze({ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20});
const filler=/(?<![\p{L}-])(?:fast-fact(?:-viral)?|mini-documentary|long-form|please|can you|could you|make|create|generate|build|produce|render|give|show|me|a|an|the|for|of|about|on|with|real|wildlife|animal|video|clip|shorts?|reels?|landscape|vertical|horizontal|long|form|documentary|cinematic|dramatic|asmr|ambient|ambience|soundscape|sound|sounds|call|calls|calling|howls?|howling|chirps?|chirping|singing|relaxing|relaxation|relax|calm|calming|soothing|fast|facts?|viral|educational|footage|hd|uhd|nature|seconds?|secs?|minutes?|mins?|loop|looping)(?![\p{L}-])/giu;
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
  const [minLength,maxLength]=format==='long'?[600,1200]:[30,58];
  if(durationSeconds<minLength || durationSeconds>maxLength) throw new Error(format==='long'?'Choose a long-form duration from 10 to 20 minutes.':'Choose a Shorts duration from 30 to 58 seconds.');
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
  const minutes=durationSeconds%60===0? durationSeconds/60+' Minutes' : formatClock(durationSeconds);
  const title=format==='short'?species.common+' Sounds | Field Identification':species.common+' Sounds & Wilderness Ambience | '+minutes;
  const entries=[['Arrival','Listen for the animal against the ambient sound.'],['Habitat',location.habitat],['Field note',species.note]];
  const chapters=format==='long'?entries.map(([label,note],index)=>({seconds:30*index,label,note})):[];
  return {prompt:raw,species,location,format,durationSeconds,vibe,season,title,chapters};
}

export function projectSubject(project) {
  return project.species?.common || project.subject || 'Video project';
}

function openProject(brief, intent) {
  const title=intent.subject + (brief.format==='long' ? ' | '+formatClock(brief.durationSeconds) : '');
  return {...intent,format:brief.format,durationSeconds:brief.durationSeconds,vibe:brief.vibe,
    season:intent.season ?? brief.season,title,chapters:[]};
}

function speciesProject(brief,intent,species) {
  const specific=buildProject(brief,species);
  const subject=species.common;
  const visualQueries=[subject,species.scientific,subject+' '+(specific.location?.label || '')].map(query=>query.trim());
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
  const name=projectSubject(project);
  const location=project.location;
  if(!project.species || !assets.call) {
    const duration=project.format==='long' ? ' | '+formatClock(project.durationSeconds) : '';
    const label=verifiedSubject(project,assets);
    const suffix=assets.call || assets.ambience?.audioRole==='featured' ? ' | Real Recorded Sound' :
      assets.ambience?.audioRole==='music' ? ' | Music' : ' | Soundscape';
    return label.slice(0,100-duration.length-suffix.length)+suffix+duration;
  }
  const inRequestedRegion=location?.requested && assets.call.location && termPattern(location.state || location.label).test(assets.call.location);
  if (project.format==='long') return project.title.slice(0,100);
  if(project.vibe==='documentary') return (name+' | Field Recording and Identification').slice(0,100);
  if(project.vibe==='fast-fact' && project.trend?.profile?.titleStyle==='listen-first') return ('Listen to the '+name+' | Field Recording').slice(0,100);
  return (name+' Sounds | '+(inRequestedRegion?location.label+' Field Recording':location?.requested?location.label+' Wildlife Guide':'Field Identification')).slice(0,100);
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
  return youtubeMetadata(project,publishedAssets,seo,topic);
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
  const chapters=field||together?'':(project.chapters??[]).map(({seconds,label})=>formatClock(seconds)+' '+label).join('\n');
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
  const description=intro+(!together&&isSpeciesRecording && project.species.note?'\n\n'+project.species.note:'')+locationText+visualLine
    +'\n\n'+sourceEdit
    +(field?'\n\nListening clue: '+field.clueSource:'')
    +(chapters?'\n\n'+chapters:'')+'\n\nSource credits\n'+credits+shareAlike+government;
  const custom=project.metadataEdits;
  return {title:titleFor(project,assets),description:custom?.intro ? custom.intro+'\n\n'+description : description,chapters};
}

export function enhancementPrompt(prompt) {
  return 'Clarify this video production brief. Preserve its exact subject, setting, location, format, total duration, scene timing, characters, dialogue, transitions and style. Keep existing paragraphs and scene breaks. Return only the brief. Do not invent an event, a source, a location or a license.\n\nBrief: '+prompt;
}
