const breakName='(?:black\\s+ad\\s+fades?|(?:black\\s+)?ad\\s*breaks?|fades?\\s+to\\s+black|black\\s+fades?)';
const time='\\d{1,3}:\\d{2}(?::\\d{2})?';
const list=time+'(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)'+time+')*';
const seconds='(\\d+(?:\\.\\d+)?)\\s*-?\\s*(?:seconds?|secs?|s)';
const breakTimes=new RegExp('\\b(?:'+seconds+'\\s+)?'+breakName+'\\s*(?:at\\s+|:\\s*)?('+list+')(?:\\s+for\\s+'+seconds+'\\b)?','giu');
const timeFirst=new RegExp('\\bat\\s+('+list+')\\s*,?\\s+'+breakName+'(?:\\s+for\\s+'+seconds+'\\b)?','giu');

function breakDirections(brief) {
  const normal=[...brief.matchAll(breakTimes)].map(match=>{
    const [phrase,leadingDuration,list,trailingDuration]=match;
    return {phrase,index:match.index,list,leadingDuration,trailingDuration};
  });
  const reversed=[...brief.matchAll(timeFirst)].map(match=>{
    const [phrase,list,trailingDuration]=match;
    return {phrase,index:match.index,list,trailingDuration};
  });
  return [...normal,...reversed].sort((a,b)=>a.index-b.index);
}

export function withoutTimedBreakDirections(brief) {
  let cursor=0;
  let clean='';
  for(const {phrase,index} of breakDirections(brief)) {
    if(index>cursor) clean+=brief.slice(cursor,index)+' ';
    cursor=Math.max(cursor,index+phrase.length);
  }
  return clean+brief.slice(cursor);
}

export function timedBreaksFor(prompt, duration, fps) {
  const times=new Map();
  const brief=String(prompt??'');
  for(const {index,list,leadingDuration,trailingDuration} of breakDirections(brief)) {
    if(/\b(?:no|without|avoid|omit|skip|remove)\s+(?:(?:any|the|a|an)\s+)?$/i.test(brief.slice(Math.max(0,index-24),index))) continue;
    if(leadingDuration&&trailingDuration&&Number(leadingDuration)!==Number(trailingDuration)) {
      throw new Error('A single timed fade specifies two conflicting durations.');
    }
    const durationText=leadingDuration??trailingDuration;
    const length=durationText===undefined?null:Math.round(Number(durationText)*fps);
    if(length!==null&&(!Number.isSafeInteger(length)||length<3)) throw new Error('A timed fade must cover at least three frames.');
    for(const stamp of list.match(/\d{1,3}:\d{2}(?::\d{2})?/g)) {
      const parts=stamp.split(':').map(Number);
      if(parts.slice(1).some(part=>part>=60)) throw new Error('Invalid timed fade at '+stamp+'.');
      const seconds=parts.reduce((seconds,part)=>seconds*60+part);
      if(times.has(seconds)&&times.get(seconds)!==length) throw new Error('Conflicting timed fade durations at '+stamp+'.');
      times.set(seconds,length);
    }
  }
  if(times.size>32) throw new Error('A video can use up to 32 timed fades. Reduce the number of fade timestamps.');
  const totalFrames=Math.round(duration*fps);
  let previous=0;
  return [...times].sort(([a],[b])=>a-b).map(([seconds,length])=>{
    // The timestamp is the first fully black frame. An explicit duration
    // covers the fade out, black hold, and fade in together.
    const fadeFrames=length===null?Math.round(fps*.5):Math.floor(length/3);
    const holdFrames=length===null?Math.round(fps*.15):length-2*fadeFrames;
    const blackStartFrame=seconds*fps;
    const blackEndFrame=blackStartFrame+holdFrames;
    const startFrame=blackStartFrame-fadeFrames;
    const endFrame=blackEndFrame+fadeFrames;
    if(startFrame<previous||endFrame>totalFrames) {
      throw new Error('Timed fade at '+seconds+'s overlaps another fade or cannot fit this video.');
    }
    previous=endFrame;
    return {startFrame,blackStartFrame,blackEndFrame,endFrame};
  });
}

export function timedBreakOpacity(breaks,frame) {
  const item=breaks?.find(cue=>frame>cue.startFrame&&frame<cue.endFrame);
  if(!item) return 0;
  const {startFrame,blackStartFrame,blackEndFrame,endFrame}=item;
  return Math.min(1,(frame-startFrame)/(blackStartFrame-startFrame),(endFrame-frame)/(endFrame-blackEndFrame));
}
