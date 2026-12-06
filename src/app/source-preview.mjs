import {broadcastSceneSpans} from '../video/broadcast-scenes.mjs';
import {broadcastVisualShots,shotLabel} from '../video/subject-media.mjs';

export function localSourceUrl(value) {
  if(typeof value!=='string') return null;
  const url=value.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):3456(?=\/)/,'');
  return /^\/cache\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|mp4|webm|ogv|m4a|wav|flac|mp3|ogg|opus)$/i.test(url)?url:null;
}

export function externalSourceUrl(value) {
  if(typeof value!=='string') return null;
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  } catch {
    return null;
  }
}

function verifiedAsset(shot) {
  return shot.asset&&localSourceUrl(shot.asset.url)?shot.asset:null;
}

function savedSceneReferences(assets,timeline) {
  const references=new Map();
  const collect=(list,visual)=>{
    for(const asset of list??[]) {
      if(!localSourceUrl(asset.url)||!asset.license||!/^[0-9a-f]{64}$/i.test(asset.sha256??'')) continue;
      const ids=new Set([asset.sceneId,...(asset.sceneIds??[])]);
      for(const id of ids) {
        if(!id) continue;
        const records=references.get(id)??[];
        records.push({asset,visual});
        references.set(id,records);
      }
    }
  };
  collect(assets.clips,'video');
  collect(assets.photos,'image');
  return timeline.map(({scene,start,end},index)=>{
    const records=references.get(scene.sceneId);
    // An ambiguous legacy assignment must never be presented as the rendered shot.
    const reference=records?.length===1?records[0]:null;
    return {
      id:scene.sceneId,heading:scene.heading||scene.caption||`Scene ${index+1}`,start:start/1000,end:end/1000,choices:[],
      asset:reference?.asset,visual:reference?.visual,type:reference?.visual==='video'?'Saved source footage':'Saved source photo',
      sourceStart:reference?.asset.inPointSeconds,sourceEnd:reference?.asset.outPointSeconds,
    };
  });
}

function planScenes(project,assets,scenes) {
  if(!scenes.length) return {rows:[],notice:''};
  let timeline;
  try {
    const frames=Math.round(project.durationSeconds*1000);
    timeline=broadcastSceneSpans(scenes,assets.generatedAudio?.sceneTimings,frames);
    const shots=broadcastVisualShots(project,assets,{requireFiles:true,includeChoices:true});
    const rows=shots.map((shot,index)=>{
      const {scene,start,end}=timeline[index];
      return {
        id:scene.sceneId,heading:scene.heading||scene.caption||`Scene ${index+1}`,type:shotLabel(shot),
        asset:verifiedAsset(shot),visual:shot.clip?'video':'image',sourceStart:shot.sourceStartSeconds,
        sourceEnd:shot.sourceEndSeconds,start:start/1000,end:end/1000,selectionKey:shot.selectionKey,
        contextual:shot.contextual,illustrated:['diagram','illustration'].includes(shot.kind),
        choices:shot.choices.flatMap(choice=>verifiedAsset(choice)?[{asset:choice.asset,key:choice.selectionKey,type:shotLabel(choice),
          visual:choice.clip?'video':'image',sourceStart:choice.sourceStartSeconds,sourceEnd:choice.sourceEndSeconds}]:[]),
      };
    });
    return {rows,notice:''};
  } catch(error) {
    if(timeline&&project.status==='finished'&&project.export?.sha256) {
      const rows=savedSceneReferences(assets,timeline);
      if(rows.some(row=>row.asset)) return {rows,notice:'Older export. Saved source references are available for some scenes. Use the final MP4 to verify what appeared in the render.'};
    }
    return {rows:[],notice:error.message};
  }
}

function wildlifeSources(assets) {
  const photos=(assets.photos??[]).filter(asset=>localSourceUrl(asset.url));
  const clips=(assets.clips??[]).filter(asset=>localSourceUrl(asset.url));
  const choices=(assets.alternates??[]).filter(asset=>localSourceUrl(asset.url))
    .map(asset=>({asset,key:asset.url,type:'Source photo',visual:'image'}));
  const entries=[];
  for(let index=0;index<Math.max(photos.length,clips.length);index++) {
    if(clips[index]) entries.push({asset:clips[index],visual:'video',type:'Source footage',choices:[]});
    if(photos[index]) entries.push({asset:photos[index],visual:'image',type:'Source photo',choices});
  }
  return entries.map(row=>({
    ...row,id:row.asset.url,heading:row.asset.label||row.type,contextual:row.asset.visualMatch==='related-scene',
    illustrated:row.asset.generated===true||row.asset.visualMatch==='generated-illustration',
    sourceStart:row.asset.inPointSeconds,sourceEnd:row.asset.outPointSeconds,
  }));
}

export function sourcePreviewFor(project) {
  const assets=project.assets??{};
  const universal=project.productionMode==='universal_studio';
  const {rows,notice}=universal?planScenes(project,assets,assets.generatedPlan?.scenes??[]):{rows:wildlifeSources(assets),notice:''};
  const rawTracks=[
    [project.species?'Species recording':'Featured recording',assets.call],
    [assets.ambience?.audioRole==='music'?'Music':assets.ambience?.audioRole==='featured'?'Featured sound':'Ambience',assets.ambience],
    ['Background recording',assets.background],
  ];
  const tracks=new Map();
  for(const [label,asset] of rawTracks) {
    if(asset?.url&&!tracks.has(asset.url)) tracks.set(asset.url,{label,asset});
  }
  const warnings=[
    assets.sourceGap,
    notice,
    !universal&&project.species&&!assets.call?'No matching call recording is attached. Check the sound before promising a species call.':null,
  ].filter(Boolean);
  const mixLabel=universal?(assets.generatedAudio?.narration?'Narration and score mix':'Generated soundtrack'):'Prepared sound mix';
  return {rows,tracks:[...tracks.values()],warnings,mix:localSourceUrl(assets.mixUrl),mixLabel,universal};
}
