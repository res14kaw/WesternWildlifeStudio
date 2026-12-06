import {apolloMissionConflict,apolloMissionIds} from '../lib/visual-identity.mjs';

const localOrigin='http://127.0.0.1:3456';

export function clipWindow(asset) {
  const duration = Number(asset?.durationSeconds ?? asset?.duration) || 0;
  const start = Math.min(duration, Math.max(0, Number(asset?.inPointSeconds) || 0));
  const end = Math.max(start, Math.min(duration, Number(asset?.outPointSeconds) || duration));
  return {start, seconds: end - start};
}

export function localVisualPath(url) {
  if (typeof url!=='string') return null;
  const path=url.startsWith(localOrigin+'/')?url.slice(localOrigin.length):url;
  const match=/^\/cache\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|mp4|webm|ogv))$/i.exec(path);
  return match?.[1]??null;
}

function verifiedLocal(asset) {
  return localVisualPath(asset?.url) &&
    /^[0-9a-f]{64}$/i.test(asset.sha256??'') && asset.width>=640 && asset.height>0 && asset.bytes>0;
}

function groundedSubject(asset) {
  return ['subject-matched','documented-light-emission'].includes(asset.visualMatch);
}

function matchesScene(asset, scene) {
  return scene?.sceneId && (asset.sceneId===scene.sceneId || asset.sceneIds?.includes(scene.sceneId));
}

export function subjectVisualShots(project, assets) {
  const scenes=assets?.generatedPlan?.scenes;
  if(!scenes?.length) throw new Error('This video requires a prepared scene plan with verified subject visuals.');
  const clips=(assets.clips??[]).filter(verifiedLocal).map(asset=>({asset,clip:true}));
  const photos=(assets.photos??[]).filter(verifiedLocal).map(asset=>({asset,clip:false}));
  if(![...clips,...photos].some(({asset})=>groundedSubject(asset))) {
    throw new Error('No verified local subject image or footage was found. Recheck the asset search before rendering.');
  }
  const lastShown=new Map();
  let previous;
  const timings=assets.generatedAudio?.sceneTimings;
  const frameCount=timings?.at(-1)?.endFrame;
  const timed=timings?.length===scenes.length && frameCount>0;
  return scenes.map((scene,index)=>{
    const duration=timed?project.durationSeconds*(timings[index].endFrame-timings[index].startFrame)/frameCount
      :scene.durationSeconds??project.durationSeconds/scenes.length;
    const candidates=scene.mediaPreference==='archival_photo'||scene.mediaPreference==='diagram'?[...photos,...clips]:[...clips,...photos];
    const missionTerms=apolloMissionIds(scene.exactVisualEntities).size
      ?scene.exactVisualEntities:[scene.narrationText,scene.caption];
    const usable=candidates.filter(({asset,clip})=>
      !apolloMissionConflict(missionTerms,[asset.label,asset.source,asset.missionIdentity])&&
      (!clip||clipWindow(asset).seconds>=Math.max(2,duration*.55+.12)));
    const exact=usable.filter(({asset})=>groundedSubject(asset)&&matchesScene(asset,scene));
    const contextual=usable.filter(({asset})=>scene.sceneId&&asset.contextSceneIds?.includes(scene.sceneId));
    const broad=usable.filter(({asset})=>groundedSubject(asset)&&!asset.sceneIds?.length&&!asset.sceneId);
    const other=usable.filter(({asset})=>groundedSubject(asset));
    const fallback=[...contextual,...broad];
    const following=scenes[index+1];
    const next=(group)=>group.reduce((best,shot)=>{
      const sha=shot.asset.sha256;
      if(sha===previous) return best;
      return !best||(lastShown.get(sha)??-1)<(lastShown.get(best.asset.sha256)??-1)?shot:best;
    },undefined);
    const exactShot=next(exact);
    const availableNow=({asset})=>!groundedSubject(asset)||!matchesScene(asset,following);
    const shot=exactShot??next(fallback.filter(availableNow))??next(other.filter(availableNow))??
      next(fallback)??next(other)??exact[0]??fallback[0]??other[0];
    if(!shot) throw new Error('No verified local subject image or footage covers scene '+(index+1)+'. Recheck the asset search before rendering.');
    const matched=exact.includes(shot);
    previous=shot.asset.sha256;
    lastShown.set(previous,index);
    return {...shot,exact:matched,contextual:!matched};
  });
}
