import {buildSceneTimings,narrationBudgetMs,sceneWindow,STUDIO_FPS} from './scene-timing.mjs';
import {isMaleDeerSubject} from './production-mode.mjs';

const voiceLeadMs=75;
const voiceTailMs=145;

function distributeChapterFrames(frames,speech,fps,minSeconds,maxSeconds) {
  const minimum=Math.ceil(minSeconds*fps),maximum=Math.floor(maxSeconds*fps);
  const overhead=Math.ceil((voiceLeadMs+voiceTailMs+34)*fps/1000);
  const ratios=frames.map((size,index)=>speech[index]/(size-overhead));
  if(Math.max(...ratios)<=1.10) return frames;

  const adjusted=frames.map(()=>minimum);
  let unassigned=frames.reduce((sum,value)=>sum+value,0)-minimum*frames.length;
  while(unassigned>0) {
    let next=-1,best=-Infinity;
    for(const [index,size] of adjusted.entries()) {
      if(size>=maximum) continue;
      const need=speech[index]/(size-overhead);
      const score=need+Math.max(0,frames[index]-size)*.00001;
      if(score>best) {next=index;best=score;}
    }
    if(next<0) throw new Error(`The chapter cannot be fitted to ${minSeconds}–${maxSeconds} second beats.`);
    adjusted[next]++;
    unassigned--;
  }
  return adjusted;
}

function narrationSlots(seconds,slots,fps) {
  return {legacy:false,seconds,slots,build(cues){
    return slots.map(({startFrame,endFrame,budgetMs},index)=>{
      const {durationMs=0,text,words=[],timingSource='none'}=cues[index];
      if(durationMs>budgetMs) throw new Error(`Narration for scene ${index+1} exceeds the available cut. Shorten the line or extend the scene.`);
      return {startFrame,endFrame,voiceStartMs:durationMs?Math.round(startFrame*1000/fps)+voiceLeadMs:null,
        voiceDurationMs:durationMs,text,words,timingSource};
    });
  }};
}

export function planNarrationTimeline(project,scenes,fps,cues,pacing) {
  const seconds=sceneWindow(project);
  if(project.productionMode==='universal_studio'&&scenes.some(scene=>scene.editorDurationFrames!==undefined)) {
    let elapsed=0;
    const slots=scenes.map(({editorDurationFrames})=>{
      if(!Number.isSafeInteger(editorDurationFrames)||editorDurationFrames<=0) throw new Error('Invalid edited scene duration.');
      const startFrame=elapsed;
      elapsed+=editorDurationFrames;
      return {startFrame,endFrame:elapsed,budgetMs:Math.max(0,editorDurationFrames*1000/fps-voiceLeadMs-voiceTailMs)};
    });
    if(elapsed!==Math.round(seconds*fps)) throw new Error('Edited scenes do not cover the requested program duration.');
    return narrationSlots(seconds,slots,fps);
  }
  const declared=scenes.map(scene=>scene.durationSeconds);
  const hasMicrobeats=project.productionMode==='universal_studio'&&declared.some(value=>value!==undefined);
  if(!hasMicrobeats) {
    return {legacy:true,seconds,budgetMs:narrationBudgetMs(seconds,scenes.length),build(cues){
      return buildSceneTimings(seconds,cues).map((timing,index)=>({...timing,
        startFrame:Math.round(timing.startFrame*fps/STUDIO_FPS),endFrame:Math.round(timing.endFrame*fps/STUDIO_FPS),
        timingSource:cues[index].timingSource??'none'}));
    }};
  }
  const legacyDeer=seconds===42&&isMaleDeerSubject(project.prompt);
  const minimum=pacing?.minSceneSeconds===4?4:scenes.some(scene=>scene.chapterId)&&!legacyDeer?4:3;
  const maximum=[5,6].includes(pacing?.maxSceneSeconds)?pacing.maxSceneSeconds:minimum===4?7:5;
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
  if(minimum===4&&cues) {
    for(let first=0;first<scenes.length;) {
      let end=first+1;
      while(end<scenes.length&&scenes[end].chapterId===scenes[first].chapterId) end++;
      const frames=slots.slice(first,end).map(({startFrame,endFrame})=>endFrame-startFrame);
      const speech=cues.slice(first,end).map(cue=>(cue.durationMs??0)*fps/1000);
      const adjusted=distributeChapterFrames(frames,speech,fps,minimum,maximum);
      let cursor=slots[first].startFrame;
      for(const [index,size] of adjusted.entries()) {
        slots[first+index]={startFrame:cursor,endFrame:cursor+size,budgetMs:size*1000/fps-voiceLeadMs-voiceTailMs};
        cursor+=size;
      }
      first=end;
    }
  }
  return narrationSlots(seconds,slots,fps);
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
