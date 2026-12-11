import {apolloMissionConflict,apolloMissionIds} from '../lib/visual-identity.mjs';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {broadcastVisualRejection} from '../lib/visual-quality.mjs';
import {normalizeCacheUrl} from '../lib/cache-media.mjs';

// Multi-cut reframed pacing: a still (or a short clip) held for a whole
// scene is auto-sliced into crisp verified sub-cuts of at most four seconds,
// each reframed with its own camera move (wide -> close-up-crop -> slow
// pan-left -> slow pan-right ...). With only 1–3 visual assets a long scene
// therefore still cuts like a tightly edited Short instead of holding one
// framed image until the scene ends, and every cut passes Media QA pacing.
export const KEN_BURNS_MOVES = Object.freeze(['wide', 'close-up-crop', 'pan-left', 'pan-right']);
export const MAX_VISUAL_CUT_SECONDS = 4;

export function kenBurnsMove(index) {
  const count = KEN_BURNS_MOVES.length;
  return KEN_BURNS_MOVES[((Math.trunc(Number(index)) || 0) % count + count) % count];
}

export function kenBurnsSegments(startFrame, endFrameExclusive, fps, {maxSeconds = MAX_VISUAL_CUT_SECONDS} = {}) {
  const start = Math.trunc(Number(startFrame));
  const end = Math.trunc(Number(endFrameExclusive));
  const rate = Number(fps) > 0 ? Number(fps) : 30;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return [];
  const maximum = Math.max(1, Math.round(maxSeconds * rate));
  const segments = [];
  for (let segmentStart = start, index = 0; segmentStart < end; segmentStart += maximum, index++) {
    segments.push({
      startFrame: segmentStart,
      endFrameExclusive: Math.min(segmentStart + maximum, end),
      move: kenBurnsMove(index),
      cameraMove: kenBurnsMove(index),
      segmentIndex: index,
    });
  }
  return segments;
}

export function clipWindow(asset) {
  const duration = Number(asset?.durationSeconds ?? asset?.duration) || 0;
  const start = Math.min(duration, Math.max(0, Number(asset?.inPointSeconds) || 0));
  const end = Math.max(start, Math.min(duration, Number(asset?.outPointSeconds) || duration));
  return {start, seconds: end - start};
}

export function localVisualPath(url) {
  if (typeof url!=='string') return null;
  const path=normalizeCacheUrl(url);
  const match=/^\/cache\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|mp4|webm|ogv))$/i.exec(path);
  return match?.[1]??null;
}

export function isVerifiedLocalVisual(asset) {
  return localVisualPath(asset?.url) &&
    /^[0-9a-f]{64}$/i.test(asset.sha256??'') && !broadcastVisualRejection(asset.width,asset.height,true) && asset.bytes>0;
}

function groundedSubject(asset) {
  return ['subject-matched','documented-light-emission'].includes(asset.visualMatch);
}

function matchesScene(asset, scene) {
  return scene?.sceneId && (asset.sceneId===scene.sceneId || asset.sceneIds?.includes(scene.sceneId));
}

export function subjectVisualShots(project, assets) {
  return broadcastVisualShots({...project,requiresSubjectVisuals:true},assets);
}

function generatedArt(asset) {
  return asset.visualMatch==='generated-illustration'||asset.generated===true;
}

function clipSlices(asset,duration,fps) {
  if(!Number.isFinite(duration)||duration<=0) return [];
  const window=clipWindow(asset);
  if(window.seconds<Math.max(2,duration*.55+.12)) return [];
  const first=Math.ceil(window.start*fps-1e-7);
  const end=Math.floor((window.start+window.seconds-.08)*fps+1e-7);
  const available=(end-first)/fps;
  const playbackRate=Math.min(1,available/duration);
  if(playbackRate<.55) return [];
  const span=Math.max(1,Math.ceil(duration*playbackRate*fps-1e-7));
  const result=[];
  for(let start=first;start+span<=end;start+=span) {
    result.push({asset,clip:true,kind:'clip',sourceStartSeconds:start/fps,sourceEndSeconds:(start+span)/fps,
      playbackRate,selectionKey:'clip:'+asset.sha256+'@'+start});
  }
  return result;
}

function artwork(scene,plan) {
  const kind=scene.visualMode==='diagram'?'diagram':'illustration';
  const graphicsKey=JSON.stringify([kind,plan.style,plan.theme,plan.title,scene.kind,scene.visual,scene.heading,scene.labels]);
  return {kind,graphicsKey,selectionKey:graphicsKey,contextual:false,exact:false};
}

export function broadcastVisualShots(project,assets,{requireFiles=false,includeChoices=false}={}) {
  const scenes=assets?.generatedPlan?.scenes;
  if(!scenes?.length) throw new Error('This video requires a prepared scene plan with verified subject visuals.');
  if(requireFiles) {
    const ids=scenes.map(({sceneId})=>sceneId);
    if(ids.some(id=>typeof id!=='string'||!id||id.trim()!==id)||new Set(ids).size!==ids.length) {
      throw new Error('The broadcast scene plan needs unique scene IDs. Reprepare the project.');
    }
  }
  const clips=(assets.clips??[]).filter(isVerifiedLocalVisual);
  const photos=(assets.photos??[]).filter(isVerifiedLocalVisual).map(asset=>({asset,clip:false,
    kind:generatedArt(asset)?'illustration':'photo',selectionKey:'photo:'+asset.sha256}));
  const strict=project.requiresSubjectVisuals===true;
  if(strict&&![...clips,...photos.map(({asset})=>asset)].some(groundedSubject)) {
    throw new Error('No verified local subject image or footage was found. Recheck the asset search before rendering.');
  }
  const fps=framesPerSecond(project);
  const lastShown=new Map();
  let previous;
  const timings=assets.generatedAudio?.sceneTimings;
  const frameCount=timings?.at(-1)?.endFrame;
  const timed=timings?.length===scenes.length && frameCount>0;
  const overrides=assets.visualOverrides??{};
  const manual=Object.keys(overrides).length>0;
  const alternatives=[];
  const shots=scenes.map((scene,index)=>{
    const duration=timed?project.durationSeconds*(timings[index].endFrame-timings[index].startFrame)/frameCount
      :scene.durationSeconds??project.durationSeconds/scenes.length;
    const slices=clips.flatMap(asset=>clipSlices(asset,duration,fps));
    const candidates=scene.mediaPreference==='archival_photo'||scene.mediaPreference==='diagram'?[...photos,...slices]:[...slices,...photos];
    const missionTerms=apolloMissionIds(scene.exactVisualEntities).size
      ?scene.exactVisualEntities:[scene.narrationText,scene.caption];
    const suitable=candidates.filter(({asset})=>!apolloMissionConflict(missionTerms,[asset.label,asset.source,asset.missionIdentity]));
    const usable=suitable.filter(({asset})=>asset.visualMatch!=='owner-supplied');
    const owned=strict?[]:suitable.filter(({asset})=>asset.visualMatch==='owner-supplied'&&matchesScene(asset,scene));
    const illustrations=usable.filter(({asset})=>generatedArt(asset)&&matchesScene(asset,scene));
    const exact=usable.filter(({asset})=>!generatedArt(asset)&&(groundedSubject(asset)||!strict)&&matchesScene(asset,scene));
    const contextual=usable.filter(({asset})=>!generatedArt(asset)&&scene.sceneId&&asset.contextSceneIds?.includes(scene.sceneId));
    const broad=usable.filter(({asset})=>!generatedArt(asset)&&(groundedSubject(asset)||!strict)&&!asset.sceneIds?.length&&!asset.sceneId);
    const other=usable.filter(({asset})=>!generatedArt(asset)&&groundedSubject(asset));
    const fallback=[...contextual,...broad];
    const following=scenes[index+1];
    const next=(group)=>group.reduce((best,shot)=>{
      const identity=shot.selectionKey;
      if(identity===previous) return best;
      return !best||(lastShown.get(identity)??-1)<(lastShown.get(best.selectionKey)??-1)?shot:best;
    },undefined);
    const exactShot=next(exact);
    const availableNow=({asset})=>!groundedSubject(asset)||!matchesScene(asset,following);
    const visualMode=scene.visualMode;
    const diagramCandidates=visualMode==='diagram'?illustrations.map(item=>({...item,kind:'diagram'})):[];
    let shot;
    if(visualMode==='diagram') {
      const diagram=next(diagramCandidates);
      shot=diagram??(!requireFiles?artwork(scene,assets.generatedPlan):null);
    } else if(visualMode==='ai_illustration') {
      shot=next(illustrations)??(!requireFiles?artwork(scene,assets.generatedPlan):null);
    } else {
      const illustration=next(illustrations);
      shot=exactShot??next((illustration?contextual:fallback).filter(availableNow))??illustration??
        next(other.filter(availableNow))??next(fallback)??next(other)??(!strict&&!requireFiles?artwork(scene,assets.generatedPlan):null);
    }
    if(!shot) throw new Error('No verified local subject image or footage covers scene '+(index+1)+'. Recheck the asset search before rendering.');
    if(shot.selectionKey===previous) throw new Error('Scene '+(index+1)+' repeats the previous image or source frame. Choose another verified visual.');
    const matched=exact.includes(shot);
    previous=shot.selectionKey;
    lastShown.set(previous,index);
    if(includeChoices||manual) {
      const choices=visualMode==='diagram'?diagramCandidates:visualMode==='ai_illustration'?illustrations:
        [...exact,...contextual,...broad,...(project.sourceMode==='recorded'?[]:illustrations)];
      alternatives.push([...choices,...owned].map(candidate=>({...candidate,exact:exact.includes(candidate),contextual:!exact.includes(candidate)&&!generatedArt(candidate.asset)})));
    }
    return {...shot,exact:matched,contextual:Boolean(shot.asset)&&!matched&&!generatedArt(shot.asset)};
  });
  // Keep the automatic assignments stable. Replacing one shot must not reshuffle the subsequent scenes.
  for(const [index,{sceneId}] of scenes.entries()) {
    if(!Object.hasOwn(overrides,sceneId)) continue;
    const choice=alternatives[index].find(candidate=>candidate.selectionKey===overrides[sceneId]);
    if(!choice) throw new Error('The selected visual no longer covers scene '+(index+1)+'. Recheck the source preview.');
    shots[index]=choice;
  }
  for(const [index,shot] of shots.entries()) {
    if(index>0&&shot.selectionKey===shots[index-1].selectionKey) {
      throw new Error('Scene '+(index+1)+' repeats the previous image or source frame. Choose another verified visual.');
    }
  }
  if(!includeChoices) return shots;
  return shots.map((shot,index)=>{
    const used=new Set([shot.asset?.url]);
    const excluded=new Set([shots[index-1]?.selectionKey,shots[index+1]?.selectionKey]);
    const choices=alternatives[index].filter(choice=>{
      if(used.has(choice.asset.url)||excluded.has(choice.selectionKey)) return false;
      used.add(choice.asset.url);
      return true;
    });
    return {...shot,choices};
  });
}

export function replaceBroadcastVisual(project,assets,{sceneId,currentKey,replacementKey}={}) {
  if(typeof sceneId!=='string'||typeof currentKey!=='string'||typeof replacementKey!=='string') {
    throw new Error('Choose a scene and one of its verified visual sources.');
  }
  const index=assets.generatedPlan?.scenes?.findIndex(scene=>scene.sceneId===sceneId)??-1;
  const shot=broadcastVisualShots(project,assets,{requireFiles:true,includeChoices:true})[index];
  if(!shot||shot.selectionKey!==currentKey) throw new Error('The scene changed. Refresh its source preview before replacing it.');
  if(!shot.choices.some(choice=>choice.selectionKey===replacementKey)) {
    throw new Error('Choose a verified visual offered for this scene.');
  }
  const revised={...assets,visualOverrides:{...assets.visualOverrides,[sceneId]:replacementKey}};
  broadcastVisualShots(project,revised,{requireFiles:true});
  return revised;
}

export function shotLabel(shot) {
  if(shot.kind==='diagram') return 'Diagram';
  if(shot.kind==='illustration') return ['pollinations','comfyui'].includes(shot.asset?.generatedProvider)?'AI illustration':'Illustration';
  if(shot.contextual) return 'Editorial context';
  return shot.kind==='clip'?'Source footage':'Source photo';
}
