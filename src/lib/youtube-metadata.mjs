export const SUGGESTED_TITLE_LIMIT=59;
export const YOUTUBE_TAG_LIMIT=500;
export const YOUTUBE_DESCRIPTION_LIMIT=5000;

const junkTags=new Set(['viral','fyp','foryou','foryoupage','follow','trending','subscribe','shortsfeed']);
const stemWords=/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’\-]*/gu;
const hashtags=/(^|[^\p{L}\p{N}_/#])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_]*)/gu;
const urls=/((?:https?:\/\/|www\.)[^\s<>]+)/giu;

function clean(value) {
  return typeof value==='string'?value.normalize('NFC').replace(/[<>]/g,'').replace(/\s+/g,' ').trim():'';
}

function within(value,limit) {
  const characters=[...value];
  if(characters.length<=limit) return value;
  if(characters[limit]===' ') return characters.slice(0,limit).join('').trimEnd();
  const prefix=characters.slice(0,limit).join('');
  const boundary=prefix.lastIndexOf(' ');
  return (boundary>=limit*.55?prefix.slice(0,boundary):prefix).replace(/[\s,;|–—-]+$/u,'');
}

function tagCase(value) {
  return (value.match(stemWords)??[]).flatMap(word=>word.replace(/['’]/gu,'').split('-')).map(word=>
    word.charAt(0).toLocaleUpperCase('en-US')+word.slice(1)).join('');
}

function phraseTag(value) {
  return clean(value).replace(/[#,"“”]/g,' ').replace(/\s+/g,' ').trim();
}

// Each separator costs one character, and YouTube also counts quotes around a
// multiword tag. An extra UTF-8 bound keeps international tags conservative.
export function youtubeTagBytes(values) {
  return values.reduce((size,tag,index)=>size+Buffer.byteLength(tag,'utf8')+(index>0?1:0)+(/\s/u.test(tag)?2:0),0);
}

function selectTags(values) {
  const result=[];
  const seen=new Set();
  const candidates=[];
  for(const value of values) {
    const tag=phraseTag(value);
    const key=tag.toLocaleLowerCase('en-US');
    if([...tag].length<2 || [...tag].length>100||junkTags.has(key.replaceAll(' ',''))||seen.has(key)) continue;
    seen.add(key);
    candidates.push(tag);
  }
  const cheapest=[...candidates].sort((left,right)=>youtubeTagBytes([left])-youtubeTagBytes([right]));
  let minimum=Math.min(12,cheapest.length);
  while(youtubeTagBytes(cheapest.slice(0,minimum))>YOUTUBE_TAG_LIMIT) minimum--;
  for(const [index,tag] of candidates.entries()) {
    const remaining=Math.max(0,minimum-result.length-1);
    const reserve=remaining?candidates.slice(index+1).sort((left,right)=>youtubeTagBytes([left])-youtubeTagBytes([right])).slice(0,remaining):[];
    if(reserve.length<remaining||youtubeTagBytes([...result,tag,...reserve])>YOUTUBE_TAG_LIMIT) continue;
    result.push(tag);
    if(result.length===15) break;
  }
  return result;
}

function keywordSubject(topic) {
  let bytes=0;
  let length=0;
  for(const character of topic) {
    bytes+=Buffer.byteLength(character,'utf8');
    if(bytes>32) break;
    length++;
  }
  return within(topic,length);
}

function soundClue(asset) {
  const label=clean(asset?.label);
  if(/\byip\w*\b/i.test(label)&&/\bhowl\w*\b/i.test(label)) return ['Yips and Howls','Howls','yipping and howling','yips','howling'];
  if(/\byelp\w*\b/i.test(label)) return ['Yelps','Yelps','yelping','yelp'];
  if(/\bhowl\w*\b/i.test(label)) return ['Howls','Howls','howling','howl'];
  if(/\bchirp\w*\b/i.test(label)) return ['Chirps','Chirps','chirping','chirp'];
  if(/\bhoo(?:t|ting)\w*\b/i.test(label)) return ['Hoots','Hoots','hooting','hoot'];
  if(/\bchitter\w*\b/i.test(label)) return ['Chitter Calls','Chitter','chittering','chitter'];
  if(/\b(?:song|singing|sing)\b/i.test(label)) return ['Song','Song','singing','song'];
  if(/\bcoo\w*\b/i.test(label)) return ['Coos','Coos','cooing','coos'];
  return ['Calls','Calls','vocalizations','call'];
}

function wildlife(project,assets,topic) {
  const call=assets.call;
  const featured=assets.ambience?.audioRole==='featured';
  const music=assets.ambience?.audioRole==='music';
  const hasAudio=Boolean(call||featured||assets.ambience);
  const actualSpeciesCall=Boolean(call&&project.species);
  const wildlifeTopic=Boolean(project.species);
  const location=call?.location?.split(',').map(value=>value.trim()).filter(Boolean)??[];
  const place=within(/^(?:United States|USA|Canada)$/i.test(location.at(-1)??'')&&location.length>1?location.at(-2):location.at(-1)??'',22);
  const photos=Boolean(assets.photos?.length);
  const clips=Boolean(assets.clips?.length);
  if(actualSpeciesCall) {
    const [display,niche,motion,...variants]=soundClue(call);
    const origin=within(clean(project.species.scientific),32);
    return {
      titleSuffix:display,
      category:'Wildlife',broad:'WildlifeSounds',niches:[topic,topic+niche,'FieldRecording'],
      near:[topic+' '+display.toLowerCase(),topic+' sounds',topic+' '+motion,topic+' field recording',
        ...variants.map(value=>topic+' '+value),origin,place&&topic+' in '+place,topic+' call',topic+' animal sounds',
        topic+' sound identification',topic+' wildlife recording',topic+' real audio'],
      related:['animal vocalizations','wildlife field recordings','animal call identification','real animal sounds',
        'wildlife audio','nature field recording','wild animal calls','wildlife sounds'],
    };
  }
  if(featured||call) {
    return {category:'Soundscape',broad:'RecordedAudio',niches:[topic,topic+'Sounds','FieldRecording'],
      near:[topic+' recorded sound',topic+' sounds',topic+' audio',topic+' listening',topic+' sound recording',topic+' field audio'],
      related:['recorded sounds','real recorded audio','sound recordings','recorded audio and visuals','soundscape video','field audio','sound library'],
    };
  }
  const treatment=music?'Music':hasAudio?'Ambience':photos&&!clips?'Photography':'Visuals';
  const broad=music?'Music':wildlifeTopic?'Animals':hasAudio?'AmbientSounds':'ScenicImagery';
  return {category:wildlifeTopic?'Wildlife':hasAudio?'Soundscape':'VisualJourney',broad,
    niches:[topic,topic+treatment,topic+(wildlifeTopic?'Wildlife':'Scenery')],
    near:[topic+' '+treatment.toLowerCase(),topic+' visuals',photos&&topic+' photographs',clips&&topic+' footage',
      music?topic+' music video':hasAudio?topic+' background ambience':'',
      topic+' scenes',topic+' viewing',wildlifeTopic&&topic+' animal video',wildlifeTopic&&topic+' habitat imagery'],
    related:wildlifeTopic?['wild animals','wildlife imagery','animal species','wildlife scenes','animal video','wildlife viewing','nature visuals']:
      music?['visual music','music video','scenic music video','music and imagery','ambient visual','music visuals','visual listening']:
        hasAudio?['ambient sound','ambient soundscapes','scenic ambience','background ambience','soundscape video','ambient listening','ambient audio']:
          ['scenic footage','scenic visuals','visual scenery','scenic video','visual journey','viewing scenery','scene video'],
  };
}

function generated(project,assets,topic) {
  const plan=assets.generatedPlan;
  const kids=project.productionMode==='kids_story';
  const fiction=kids||plan?.fictional===true;
  const illustrated=!assets.clips?.length&&(assets.photos??[]).every(asset=>asset.generated);
  const narration=Boolean(assets.generatedAudio?.narration||kids);
  const guide=plan?.narration!==false&&/\b(?:how|why|explain|tutorial|facts?|guide|learn)\b/i.test(project.prompt??'');
  const featured=assets.call??(assets.ambience?.audioRole==='featured'?assets.ambience:null);
  if(kids) {
    const story=within(clean(plan?.title||project.subject||project.title),36);
    return {category:'Animation',broad:'KidsStories',niches:['PipAndLuma',story,'AnimatedStorytime'],
      near:[story,story+' story',story+' cartoon','Pip and Luma','Pip and Luma cartoon','Pip and Luma story','Pip and Luma animation'],
      related:['kids animated story','preschool storytime','cartoon story for kids','childrens stories','childrens animation',
        'original kids cartoon','animated storytime','preschool animation','kids story video','preschool cartoon'],
    };
  }
  if(fiction) {
    return {category:illustrated?'IllustratedStory':'FictionFilm',broad:'Storytelling',niches:[topic,topic+'Story',illustrated?'IllustratedFiction':topic+'Fiction'],
      near:[topic+' story',topic+' fiction',topic+' film',topic+' storytelling',illustrated&&topic+' illustration',topic+' short story',topic+' scenes'],
      related:[illustrated?'illustrated stories':'fiction film','original storytelling','fictional story','story video','original fiction film',
        illustrated?'illustrated film':'fictional scenes','visual storytelling','original story','video fiction','creative storytelling'],
    };
  }
  const kind=guide?'Explained':narration?'Narrated':featured?'RecordedSounds':illustrated?'Illustrated':'Video';
  const scenes=(plan?.scenes??[]).flatMap(({heading,exactVisualQuery})=>[heading,exactVisualQuery]).map(phraseTag)
    .filter(phrase=>phrase.length>=8&&phrase.length<=40&&!/^(?:scene\s+\d+|opening|key idea|closing|recap|introduction)$/i.test(phrase));
  return {category:guide?'Education':illustrated?'IllustratedVideo':'OriginalVideo',
    broad:featured?'RecordedAudio':guide?'Explainer':narration?'NarratedVideo':illustrated?'Illustration':'VisualStorytelling',
    niches:[topic,topic+kind,topic+(narration?'InFocus':'Video')],
    near:[topic+' '+(guide?'explained':narration?'narrated':featured?'sounds':'video'),topic+' video',topic+' visuals',
      guide&&topic+' guide',featured&&topic+' recorded audio',illustrated&&topic+' illustration',narration&&topic+' voiceover',
      ...scenes.slice(0,4),topic+' overview',topic+' scenes',topic+' feature',guide&&topic+' visual guide'],
    related:guide?['educational video','visual explainer','video explanation','topic overview','learn by watching','video guide','visual learning']:
      narration?['narrated video','narrated guide','narrated visual','voiceover video','video feature','visual overview','storytelling video']:
        featured?['recorded audio','sound recording','sound and visuals','real recorded sound','audio visual video','sound video','visual listening']:
          illustrated?['illustrated video','visual illustrations','original illustrations','illustrated scenes','visual storytelling','visual presentation','illustration video']:
            ['visual storytelling','video feature','visual presentation','visual overview','video scenes','scene video','subject overview'],
  };
}

function descriptionText(value) {
  return value.split(urls).map((part,index)=>index%2?part:part.replace(hashtags,'$1$2')).join('').trimEnd();
}

function descriptionPackage(base,footer) {
  const parts=base.descriptionParts??[{text:base.description}];
  const render=includeOptional=>[...parts.filter(({text,optional})=>text&&(includeOptional||!optional)).map(({text})=>descriptionText(text)),footer].filter(Boolean).join('\n\n');
  const full=render(true);
  // Local exports retain all required text even when YouTube rejects its size.
  return Buffer.byteLength(full,'utf8')<=YOUTUBE_DESCRIPTION_LIMIT?full:render(false);
}

export function youtubeMetadata(project,assets,base,subject) {
  const subjectName=clean(subject)||clean(base.title)||'Original video';
  const topic=within(subjectName,30);
  const compactTopic=keywordSubject(topic);
  const profile=assets.generatedPlan||project.productionMode==='kids_story'?generated(project,assets,compactTopic):wildlife(project,assets,compactTopic);
  const short=project.format==='short';
  const format=short?'Shorts':profile.category;
  const labels=[format,profile.broad,topic,...profile.niches,topic+'Video',topic+'Scenes'];
  const selected=[];
  const seen=new Set();
  for(const label of labels){
    const normalized=within(tagCase(label),75);
    const key=normalized.toLowerCase();
    if(!normalized||seen.has(key)||junkTags.has(key)) continue;
    seen.add(key);
    selected.push('#'+normalized);
    if(selected.length===5) break;
  }
  const tags=selectTags([topic,short?'Shorts':'',...profile.near,...profile.related,profile.category]);
  const callTitle=profile.titleSuffix?subjectName+' '+profile.titleSuffix:'';
  const fullCallTitle=callTitle+' | Real Field Audio';
  const suggested=profile.titleSuffix?([...fullCallTitle].length<=SUGGESTED_TITLE_LIMIT?fullCallTitle:callTitle):base.title;
  const title=project.metadataEdits?.title??within(clean(suggested),SUGGESTED_TITLE_LIMIT);
  const description=descriptionPackage(base,selected.join(' '));
  return {title,description,tags,hashtags:selected,chapters:base.chapters};
}
