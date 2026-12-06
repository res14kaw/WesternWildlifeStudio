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

function verifiedSubject(asset) {
  return ['subject-matched','documented-light-emission'].includes(asset?.visualMatch) && localVisualPath(asset.url) &&
    /^[0-9a-f]{64}$/i.test(asset.sha256??'') && asset.width>=640 && asset.height>0 && asset.bytes>0;
}

function matchesScene(asset, scene) {
  return scene.sceneId && (asset.sceneId===scene.sceneId || asset.sceneIds?.includes(scene.sceneId));
}

export function subjectVisualShots(project, assets) {
  const scenes=assets?.generatedPlan?.scenes;
  if(!scenes?.length) throw new Error('This video requires a prepared scene plan with verified subject visuals.');
  const candidates=[
    ...(assets.clips??[]).filter(verifiedSubject).map(asset=>({asset,clip:true})),
    ...(assets.photos??[]).filter(verifiedSubject).map(asset=>({asset,clip:false})),
  ];
  const used=new Set();
  let previous;
  const timings=assets.generatedAudio?.sceneTimings;
  const frameCount=timings?.at(-1)?.endFrame;
  const timed=timings?.length===scenes.length && frameCount>0;
  return scenes.map((scene,index)=>{
    const duration=timed?project.durationSeconds*(timings[index].endFrame-timings[index].startFrame)/frameCount
      :scene.durationSeconds??project.durationSeconds/scenes.length;
    const usable=candidates.filter(({asset,clip})=>!clip||clipWindow(asset).seconds>=Math.max(2,duration*.55+.12));
    const matched=usable.filter(({asset})=>matchesScene(asset,scene));
    const novel=({asset})=>!used.has(asset.sha256);
    const shot=matched.find(novel)??usable.find(novel)??matched.find(item=>item.asset.sha256!==previous) ??
      usable.find(item=>item.asset.sha256!==previous)??matched[0]??usable[0];
    if(!shot) throw new Error('No verified local subject image or footage covers scene '+(index+1)+'. Recheck the asset search before rendering.');
    previous=shot.asset.sha256;
    used.add(previous);
    return shot;
  });
}
