const lineWidth=42;

function subtitleText(value) {
  return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/gu,' ').replace(/\s+/gu,' ').trim()
    .replace(/</gu,'‹').replace(/>/gu,'›'):'';
}

function wrap(text) {
  return text.split(' ').reduce((lines,word)=>{
    const last=lines.at(-1);
    if(last&&last.length+1+word.length<=lineWidth) lines[lines.length-1]=last+' '+word;
    else lines.push(word);
    return lines;
  },[]).join('\n');
}

function timecode(milliseconds) {
  const ms=Math.max(0,Math.round(milliseconds));
  const fields=[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60];
  return fields.map(field=>String(field).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');
}

function cue(text,start,end) {
  const content=subtitleText(text);
  return content&&Number.isFinite(start)&&Number.isFinite(end)&&Math.round(end)>Math.round(start)&&start>=0
    ?{text:wrap(content),start,end}:null;
}

function wordCues(words,voiceStart,voiceEnd) {
  if(!words?.length) return [];
  const groups=[];
  let group;
  let previous=0;
  for(const word of words) {
    const text=subtitleText(word.text);
    const start=voiceStart+word.startMs;
    const end=Math.min(voiceEnd,voiceStart+word.endMs);
    if(!text||!Number.isFinite(start)||!Number.isFinite(end)||start<voiceStart||end<=start||start<previous) return [];
    previous=start;
    const joined=group&&group.text+' '+text;
    if(!group||wrap(joined).split('\n').length>2||start-group.end>650) {
      group={text,start,end};
      groups.push(group);
    } else {
      group.text=joined;
      group.end=Math.max(group.end,end);
    }
  }
  return groups.map((item,index)=>cue(item.text,item.start,Math.min(item.end,groups[index+1]?.start??Infinity))).filter(Boolean);
}

function universalCues(project,assets) {
  const plan=assets.generatedPlan;
  const timings=assets.generatedAudio?.sceneTimings;
  const last=timings?.at(-1)?.endFrame;
  if(!timings?.length||plan?.scenes?.length!==timings.length||!Number.isFinite(last)||last<=0) return [];
  const msPerFrame=project.durationSeconds*1000/last;
  return timings.flatMap((item,index)=>{
    const scene=plan.scenes[index];
    const start=item.startFrame*msPerFrame;
    const end=item.endFrame*msPerFrame;
    if(typeof scene.editorCaption==='string') return [cue(scene.editorCaption,start,end)];
    if(plan.narration===false) return [cue(scene.narrationText||scene.caption,start,end)];
    if(!Number.isFinite(item.voiceStartMs)||!Number.isFinite(item.voiceDurationMs)||item.voiceDurationMs<=0) return [];
    const voiceStart=Math.max(start,item.voiceStartMs);
    const voiceEnd=Math.min(end,item.voiceStartMs+item.voiceDurationMs);
    const aligned=wordCues(item.words,voiceStart,voiceEnd);
    return aligned.length?aligned:[cue(item.text||scene.narrationText||scene.caption,voiceStart,voiceEnd)];
  });
}

function kidsCues(timeline) {
  if(!timeline?.scenes?.length||!Number.isFinite(timeline.format?.fps)||timeline.format.fps<=0) return [];
  const msPerFrame=1000/timeline.format.fps;
  return timeline.scenes.flatMap(scene=>scene.lines.map(line=>{
    const start=scene.startFrame+line.fromFrame;
    const end=Math.min(scene.startFrame+scene.durationInFrames,start+line.spokenFrames);
    return cue(line.editorCaption??line.text,start*msPerFrame,end*msPerFrame);
  }));
}

export function subtitlesFor(project,{startSeconds=0,durationSeconds}={}) {
  const assets=project?.assets;
  if(!assets) return '';
  if(!Number.isFinite(startSeconds)||startSeconds<0||durationSeconds!==undefined&&
      (!Number.isFinite(durationSeconds)||durationSeconds<=0)) throw new Error('Invalid subtitle excerpt range.');
  const first=startSeconds*1000;
  const last=durationSeconds===undefined?Infinity:first+durationSeconds*1000;
  const source=project.productionMode==='kids_story'?kidsCues(assets.kidsTimeline):
    project.productionMode==='universal_studio'?universalCues(project,assets):[];
  const lastFrame=assets.generatedAudio?.sceneTimings?.at(-1)?.endFrame;
  const msPerFrame=project.durationSeconds*1000/lastFrame;
  const visible=(lastFrame>0?assets.generatedAudio?.timedBreaks??[]:[]).reduce((items,item)=>{
    const fadeStart=item.startFrame*msPerFrame,fadeEnd=item.endFrame*msPerFrame;
    return items.flatMap(({start,end,text})=>{
      if(end<=fadeStart||start>=fadeEnd) return [{start,end,text}];
      return [cue(text,start,Math.min(end,fadeStart)),cue(text,Math.max(start,fadeEnd),end)].filter(Boolean);
    });
  },source.filter(Boolean));
  const cues=visible.flatMap(({start,end,text})=>{
    const rebasedStart=Math.max(start,first)-first;
    const rebasedEnd=Math.min(end,last)-first;
    return Math.round(rebasedEnd)>Math.round(rebasedStart)?[{start:rebasedStart,end:rebasedEnd,text}]:[];
  });
  return cues.map(({start,end,text},index)=>`${index+1}\n${timecode(start)} --> ${timecode(end)}\n${text}\n`).join('\n');
}
