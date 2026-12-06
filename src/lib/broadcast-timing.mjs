import {buildSceneTimings,narrationBudgetMs,sceneWindow,STUDIO_FPS} from './scene-timing.mjs';

const voiceLeadMs=75;
const voiceTailMs=145;

export function planNarrationTimeline(project,scenes,fps) {
  const seconds=sceneWindow(project);
  const declared=scenes.map(scene=>scene.durationSeconds);
  const hasMicrobeats=project.productionMode==='universal_studio'&&declared.some(value=>value!==undefined);
  if(!hasMicrobeats) {
    return {legacy:true,seconds,budgetMs:narrationBudgetMs(seconds,scenes.length),build(cues){
      return buildSceneTimings(seconds,cues).map((timing,index)=>({...timing,
        startFrame:Math.round(timing.startFrame*fps/STUDIO_FPS),endFrame:Math.round(timing.endFrame*fps/STUDIO_FPS),
        timingSource:cues[index].timingSource??'none'}));
    }};
  }
  const minimum=scenes.some(scene=>scene.chapterId)?4:3;
  const maximum=minimum===4?7:5;
  if(!declared.every(duration=>Number.isFinite(duration)&&duration>=minimum&&duration<=maximum)||
      Math.abs(declared.reduce((sum,duration)=>sum+duration,0)-seconds)>.5/fps) {
    throw new Error(`Narrated scenes must cover the program in ${minimum}–${maximum} second cuts.`);
  }
  let elapsed=0;
  const slots=declared.map(duration=>{
    const startFrame=Math.round(elapsed*fps);
    elapsed+=duration;
    const endFrame=Math.round(elapsed*fps);
    return {startFrame,endFrame,budgetMs:(endFrame-startFrame)*1000/fps-voiceLeadMs-voiceTailMs};
  });
  return {legacy:false,seconds,slots,build(cues){
    return slots.map(({startFrame,endFrame,budgetMs},index)=>{
      const {durationMs=0,text,words=[],timingSource='none'}=cues[index];
      if(durationMs>budgetMs) throw new Error('Narration exceeds the time available in a micro-scene.');
      return {startFrame,endFrame,voiceStartMs:durationMs?Math.round(startFrame*1000/fps)+voiceLeadMs:null,
        voiceDurationMs:durationMs,text,words,timingSource};
    });
  }};
}

export function captionWords(text,marks,durationMs,tempo=1) {
  let previous=-1;
  const valid=Array.isArray(marks)&&marks.length&&marks.every(mark=>{
    if(typeof mark?.text!=='string'||!mark.text.trim()||!Number.isFinite(mark.startMs)||
        !Number.isFinite(mark.endMs)||mark.startMs<0||mark.startMs<previous||mark.endMs<=mark.startMs||
        mark.endMs/tempo>durationMs+120) return false;
    previous=mark.startMs;
    return true;
  });
  if(valid) {
    const words=marks.map(mark=>({text:mark.text,startMs:Math.round(mark.startMs/tempo),
      endMs:Math.min(Math.round(durationMs),Math.round(mark.endMs/tempo))})).filter(word=>word.endMs>word.startMs);
    if(words.length===marks.length) return {words,aligned:true};
  }
  const words=text.split(/\s+/u).filter(Boolean);
  const units=words.reduce((sum,word)=>sum+word.length+1,0);
  let position=0;
  return {aligned:false,words:words.map(word=>{
    const startMs=Math.round(position*durationMs/units);
    position+=word.length+1;
    return {text:word,startMs,endMs:Math.round(position*durationMs/units)};
  })};
}
