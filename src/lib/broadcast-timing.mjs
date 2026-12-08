import {buildSceneTimings,framesPerSecond,narrationBudgetMs,sceneWindow,STUDIO_FPS} from './scene-timing.mjs';
import {isMaleDeerSubject} from './production-mode.mjs';
import {timedBreaksFor} from './timed-breaks.mjs';

const voiceLeadMs=75;
const voiceTailMs=145;

function distributeChapterFrames(frames,speech,fps,minSeconds,maxSeconds) {
  const minimum=Math.ceil(minSeconds*fps);
  const overhead=Math.ceil((voiceLeadMs+voiceTailMs+34)*fps/1000);
  const ratios=frames.map((size,index)=>speech[index]/(size-overhead));
  if(Math.max(...ratios)<=1.10) return frames;
  const totalFrames=frames.reduce((sum,size)=>sum+size,0);
  const averageMaximum=Math.ceil(totalFrames/frames.length);
  const maximumBase=Math.max(Math.floor(maxSeconds*fps),averageMaximum);
  const perSceneMaximum=speech.map(value=>Math.min(totalFrames-minimum*(frames.length-1),
    Math.max(maximumBase,Math.ceil(value/1.1+overhead))));

  const adjusted=frames.map(()=>minimum);
  let unassigned=totalFrames-minimum*frames.length;
  while(unassigned>0) {
    let next=-1,best=-Infinity;
    for(const [index,size] of adjusted.entries()) {
      if(size>=perSceneMaximum[index]) continue;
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

function narrationSlots(seconds,slots,fps,breaks) {
  if(breaks.length) slots=slots.map(slot=>{
    const {startFrame,endFrame}=slot;
    let start=startFrame;
    let longest={startFrame,endFrame:startFrame};
    for(const item of breaks) {
      if(item.endFrame<=start||item.startFrame>=endFrame) continue;
      if(item.startFrame-start>longest.endFrame-longest.startFrame) longest={startFrame:start,endFrame:item.startFrame};
      start=Math.max(start,item.endFrame);
    }
    if(endFrame-start>longest.endFrame-longest.startFrame) longest={startFrame:start,endFrame};
    return {...slot,voiceStartFrame:longest.startFrame,
      budgetMs:Math.max(0,(longest.endFrame-longest.startFrame)*1000/fps-voiceLeadMs-voiceTailMs)};
  });
  return {legacy:false,seconds,slots,build(cues){
    return slots.map(({startFrame,endFrame,voiceStartFrame=startFrame,budgetMs},index)=>{
      const {durationMs=0,text,words=[],timingSource='none'}=cues[index];
      if(durationMs>budgetMs) throw new Error(`Narration for scene ${index+1} exceeds the available cut. Shorten the line or extend the scene.`);
      return {startFrame,endFrame,voiceStartMs:durationMs?Math.round(voiceStartFrame*1000/fps)+voiceLeadMs:null,
        voiceDurationMs:durationMs,text,words,timingSource};
    });
  }};
}

export function directedNarrationCuts(project,plan,timings) {
  const fps=framesPerSecond(project);
  const frameCount=Math.round(sceneWindow(project)*fps);
  if(plan.pacing?.mode!=='action'||timings.length!==plan.scenes.length||timings.length<2||
    timings.some(({voiceStartMs,voiceDurationMs})=>!Number.isFinite(voiceStartMs)||voiceStartMs<0||
       !Number.isFinite(voiceDurationMs)||voiceDurationMs<=0)) {
    throw new RangeError('Action cuts require one measured spoken range per scene.');
  }
  const atFrame=milliseconds=>milliseconds*fps/1000;
  let startFrame=0;
  return timings.map(({voiceStartMs,voiceDurationMs},index)=>{
    const speechEnd=voiceStartMs+voiceDurationMs;
    const next=timings[index+1];
    // With a sub-frame pause, round both marks consistently. Longer pauses allow the new picture to lead the next line.
    const afterSpeech=Math.round(atFrame(speechEnd));
    const nextOnset=next?Math.round(atFrame(next.voiceStartMs)):frameCount;
    const preferred=next?Math.round(atFrame(next.voiceStartMs-140)):frameCount;
    const endFrame=Math.max(afterSpeech,Math.min(nextOnset,preferred));
    if((next&&speechEnd>next.voiceStartMs)||afterSpeech>nextOnset||endFrame<=startFrame||endFrame>frameCount) {
      throw new RangeError(`The measured narration cannot fit action cut ${index+1} at the requested duration.`);
    }
    const cut={startFrame,endFrame};
    startFrame=endFrame;
    return cut;
  });
}

export function planNarrationTimeline(project,scenes,fps,cues,pacing) {
  const seconds=sceneWindow(project);
  const breaks=project.productionMode==='universal_studio'?timedBreaksFor(project.prompt,seconds,fps):[];
  if(project.productionMode==='universal_studio'&&scenes.some(scene=>scene.editorDurationFrames!==undefined)) {
    let elapsed=0;
    const slots=scenes.map(({editorDurationFrames})=>{
      if(!Number.isSafeInteger(editorDurationFrames)||editorDurationFrames<=0) throw new Error('Invalid edited scene duration.');
      const startFrame=elapsed;
      elapsed+=editorDurationFrames;
      return {startFrame,endFrame:elapsed,budgetMs:Math.max(0,editorDurationFrames*1000/fps-voiceLeadMs-voiceTailMs)};
    });
    if(elapsed!==Math.round(seconds*fps)) throw new Error('Edited scenes do not cover the requested program duration.');
    return narrationSlots(seconds,slots,fps,breaks);
  }
  const declared=scenes.map(scene=>scene.durationSeconds);
  const hasMicrobeats=project.productionMode==='universal_studio'&&declared.some(value=>value!==undefined);
  if(!hasMicrobeats&&breaks.length) {
    const frames=Math.round(seconds*fps);
    const slots=scenes.map((_,index)=>({startFrame:Math.round(index*frames/scenes.length),
      endFrame:Math.round((index+1)*frames/scenes.length)}));
    return narrationSlots(seconds,slots,fps,breaks);
  }
  if(!hasMicrobeats) {
    return {legacy:true,seconds,budgetMs:narrationBudgetMs(seconds,scenes.length),build(cues){
      return buildSceneTimings(seconds,cues).map((timing,index)=>({...timing,
        startFrame:Math.round(timing.startFrame*fps/STUDIO_FPS),endFrame:Math.round(timing.endFrame*fps/STUDIO_FPS),
        timingSource:cues[index].timingSource??'none'}));
    }};
  }
  const legacyDeer=seconds===42&&isMaleDeerSubject(project.prompt);
  const actionLed=pacing?.mode==='action';
  const minimum=actionLed?2:pacing?.minSceneSeconds===4?4:scenes.some(scene=>scene.chapterId)&&!legacyDeer?4:3;
  const maximum=actionLed?20:[5,6].includes(pacing?.maxSceneSeconds)?pacing.maxSceneSeconds:minimum===4?7:5;
  if(!declared.every((duration,index)=>Number.isFinite(duration)&&duration>=minimum&&
      (duration<=maximum||scenes[index].narrationWordTimed===true||scenes[index].narrationCutExtended===true))||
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
      if(!scenes.slice(first,end).some(scene=>scene.narrationCutExtended===true)) {
        const frames=slots.slice(first,end).map(({startFrame,endFrame})=>endFrame-startFrame);
        const speech=cues.slice(first,end).map(cue=>(cue.durationMs??0)*fps/1000);
        const adjusted=distributeChapterFrames(frames,speech,fps,minimum,maximum);
        let cursor=slots[first].startFrame;
        for(const [index,size] of adjusted.entries()) {
          slots[first+index]={startFrame:cursor,endFrame:cursor+size,budgetMs:size*1000/fps-voiceLeadMs-voiceTailMs};
          cursor+=size;
        }
      }
      first=end;
    }
  }
  return narrationSlots(seconds,slots,fps,breaks);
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
