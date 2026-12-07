const renderChunkSeconds=180;

export function sceneChapter(scene) {
  return scene.chapterId||scene.chapterTitle||null;
}

export function broadcastSceneSpans(scenes,timings,frameCount) {
  const timed=Boolean(timings?.length);
  if(timed&&(timings.length!==scenes.length||timings.at(-1).endFrame!==frameCount)) {
    throw new Error('Prepared narration timing does not cover the exact video duration. Reprepare the project.');
  }
  let last=0;
  return scenes.map((scene,index)=>{
    const start=timed?timings[index].startFrame:Math.ceil(index*frameCount/scenes.length);
    const end=timed?timings[index].endFrame:Math.ceil((index+1)*frameCount/scenes.length);
    if(start!==last||!Number.isSafeInteger(end)||end<=start||end>frameCount) throw new Error('The broadcast scene timeline contains a gap, overlap, or empty scene.');
    last=end;
    return {start,end,scene};
  });
}

export function broadcastRenderChunks(scenes,timings,frameCount,fps) {
  const maximum=renderChunkSeconds*fps;
  if(frameCount<=maximum) return [];
  if(!scenes.length) throw new Error('A long broadcast requires at least one scene.');
  const spans=broadcastSceneSpans(scenes,timings,frameCount);
  const chunks=[];
  for(const {start,end,scene} of spans) {
    const chapter=sceneChapter(scene);
    const previous=chunks.at(-1);
    if(previous && previous.chapter===chapter && end-previous.start<=maximum) {
      previous.end=end;
      continue;
    }
    for(let first=start;first<end;first+=maximum) {
      chunks.push({start:first,end:Math.min(first+maximum,end),chapter,title:scene.chapterTitle??null});
    }
  }
  return chunks;
}
