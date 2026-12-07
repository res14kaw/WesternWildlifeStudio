import {sceneWindow,STUDIO_FPS} from './scene-timing.mjs';

const fieldCaptures=new Map([
  ['canis latrans',{
    provider:'Wikimedia Commons',
    source:'https://commons.wikimedia.org/wiki/File:Coyote_yelping.webm',
    mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/f/fb/Coyote_yelping.webm',
    credit:'Don DeBold',license:'CC BY 2.0',licenseUrl:'https://creativecommons.org/licenses/by/2.0/',
    location:'Santa Teresa County Park, San Jose, California, United States',
    label:'Coyote yelping',notes:'Both picture and sound come from this recording. Background dogs are audible.',
    expectedHash:'3140d6450814f02f51d9a3e24e455453260ac7a4244bb94257e73844593cf036',
    focusX:.41,focusY:.52,inPointSeconds:3.40,outPointSeconds:26.13,
    firstCallSeconds:3.96,callLabel:'Listen for the sharp yelps',
  }],
]);

export function synchronizedFieldSource(species) {
  return fieldCaptures.get(species?.scientific?.toLowerCase());
}

export function planSynchronizedField(project,clip) {
  const fps=STUDIO_FPS;
  const loopFrames=Math.round(sceneWindow(project)*fps);
  const startFrame=Math.round(clip.inPointSeconds*fps);
  const availableFrames=Math.floor(Math.min(clip.outPointSeconds,clip.duration)*fps)-startFrame;
  const callOnsetSeconds=clip.firstCallSeconds-startFrame/fps;
  if(!/^[a-f0-9]{64}$/.test(clip.sha256??'')||!Number.isFinite(availableFrames)||availableFrames<2*fps||
     !Number.isInteger(loopFrames)||loopFrames<2*fps||startFrame<0||!(callOnsetSeconds>=0&&callOnsetSeconds<1)) {
    throw new Error('The verified wildlife recording has no usable synchronized opening. Recheck the source clip.');
  }
  // The visual master can be looped by the exporter. Keep each replay on an
  // exact frame boundary that divides that master, so its audio stays in time.
  let repeats=Math.ceil(loopFrames/availableFrames);
  while(loopFrames%repeats!==0) repeats++;
  const segmentFrames=loopFrames/repeats;
  if(segmentFrames<2*fps) throw new Error('The synchronized recording cannot cover this exact cut length. Try a different duration.');
  return {version:1,sourceSha256:clip.sha256,startFrame,segmentFrames,loopFrames,callOnsetSeconds,
    callLabel:clip.callLabel,location:clip.location,source:clip.source};
}
