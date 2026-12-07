const hummingbirdRecording='74fac803646982dffbe6e4543c96f25972d06a02beb88e7d508ce96aa996495d';
const curatedCues=new Map([[hummingbirdRecording,{
  sourceSha256:hummingbirdRecording,
  scientificName:'Archilochus colubris',
  startSeconds:.9,
  durationSeconds:1.45,
  firstCallSeconds:1.42,
  otherCalls:[[11.94,12.80]],
  clue:'Listen for a quick burst of sharp chittering.',
  clueSource:'https://www.inaturalist.org/observations/180372055',
  // This specific field file has a sustained band around 8 kHz below the brief call transients.
  equalizer:{frequency:7900,q:2.5,gainDb:-5},
}]]);

export function fieldShortCue(project,call) {
  if(project?.productionMode!=='wildlife_youtube'||project.format!=='short'||!project.species?.scientific||
     !/^[0-9a-f]{64}$/.test(call?.sha256??'')||!call.source||!call.credit||
     !/^(?:public domain|cc0(?: 1\.0)?|cc by(?:-sa)? (?:2\.0|2\.5|3\.0|4\.0))$/i.test(call.license??'')) return null;
  const cue=curatedCues.get(call.sha256)??call.fieldCue;
  if(!cue||call.sha256!==cue.sourceSha256||cue.scientificName!==project.species.scientific) return null;
  const {startSeconds,durationSeconds,firstCallSeconds,clue,clueSource}=cue;
  if(![startSeconds,durationSeconds,firstCallSeconds].every(Number.isFinite)||startSeconds<0||durationSeconds<=.1||
     firstCallSeconds<startSeconds||firstCallSeconds-startSeconds>=1||firstCallSeconds>=startSeconds+durationSeconds||
     typeof clue!=='string'||!clue.trim()||clue.length>120||!/^https:\/\/[^\s]+$/.test(clueSource??'')) return null;
  if(cue.otherCalls!==undefined&&(!Array.isArray(cue.otherCalls)||cue.otherCalls.length>12||
     cue.otherCalls.some(window=>!Array.isArray(window)||window.length!==2||!window.every(Number.isFinite)||
       window[0]<startSeconds+durationSeconds||window[0]>=window[1]))) return null;
  return cue;
}

export function planFieldShort(cue,sourceSeconds,programSeconds) {
  const {startSeconds,durationSeconds,firstCallSeconds}=cue;
  const remaining=sourceSeconds-startSeconds;
  if(!Number.isFinite(remaining)||!Number.isFinite(programSeconds)||remaining<durationSeconds||programSeconds<durationSeconds+.10) {
    throw new Error('The annotated wildlife call does not fit in this Short.');
  }
  const segmentSeconds=Math.min(remaining,programSeconds);
  const overlap=segmentSeconds<programSeconds?Math.min(.22,Math.max(.01,firstCallSeconds-startSeconds-.045)):0;
  const step=segmentSeconds-overlap;
  const copies=Math.max(1,Math.ceil((programSeconds-overlap)/step));
  if(copies>6) throw new Error('This recording is too short for a natural replay. Use a longer field take.');
  const calls=[[firstCallSeconds,startSeconds+durationSeconds],...(cue.otherCalls??[])];
  if(calls.some(([,last])=>last>sourceSeconds)) throw new Error('An annotated call ends outside the verified source recording.');
  const eventWindows=calls.flatMap(([first,last])=>Array.from({length:copies},(_,index)=>[
    index*step+first-startSeconds,index*step+last-startSeconds,
  ])).filter(([first,last])=>last>0&&first<programSeconds);
  if(eventWindows.some(([first,last])=>first<programSeconds&&last>programSeconds-.08)) {
    throw new Error('The selected duration cuts through an annotated call. Adjust the length or choose a longer field take.');
  }
  return {segmentSeconds,overlap,copies,callOnsetSeconds:firstCallSeconds-startSeconds,
    replayAtSeconds:copies>1?step:null};
}

export function fieldShortProof(cue,plan) {
  return {version:1,mode:'source-only',sourceSha256:cue.sourceSha256,sourceStartSeconds:cue.startSeconds,
    callDurationSeconds:cue.durationSeconds,callOnsetSeconds:plan.callOnsetSeconds,replayAtSeconds:plan.replayAtSeconds,
    clue:cue.clue,clueSource:cue.clueSource,...(cue.equalizer?{equalizer:cue.equalizer}:{})};
}

export function fieldShortCuts(duration,fieldShort) {
  const firstCut=Math.min(duration*.42,Math.max(4,fieldShort.callDurationSeconds+1.25));
  const secondCut=fieldShort.replayAtSeconds??Math.max(firstCut+2,duration*.58);
  return [0,firstCut,secondCut,duration].filter((value,index,cuts)=>index===0||
    value>cuts[index-1]&&(index===cuts.length-1||value<duration-1));
}
