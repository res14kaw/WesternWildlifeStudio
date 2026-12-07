import {STUDIO_FPS,UNIVERSAL_FPS} from './scene-timing.mjs';

export const FORMAT_VARIANT_COMPOSITION='StudioFormatVariant';

export function planFormatVariant({sourceFormat,durationSeconds,startSeconds=0,frameRate=STUDIO_FPS}) {
  if(!['short','long'].includes(sourceFormat)) throw new Error('Select a finished Short or landscape video.');
  if(![STUDIO_FPS,UNIVERSAL_FPS].includes(frameRate)) throw new Error('The source must use the Studio’s 30 or 60 fps export format.');
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0||!Number.isFinite(startSeconds)||startSeconds<0) {
    throw new Error('The source duration and clip start must be valid.');
  }
  if(sourceFormat==='short'&&startSeconds!==0) throw new Error('The landscape version uses the whole Short.');
  const fps=frameRate;
  const sourceDurationInFrames=Math.floor(durationSeconds*fps+1e-6);
  const startFrame=Math.round(startSeconds*fps);
  if(!Number.isSafeInteger(sourceDurationInFrames)||startFrame>=sourceDurationInFrames) {
    throw new Error('The clip must start at a complete frame inside the finished video.');
  }
  const format=sourceFormat==='long'?'short':'long';
  const width=format==='short'?1080:1920;
  const height=format==='short'?1920:1080;
  const durationInFrames=format==='short'?Math.min(60*fps,sourceDurationInFrames-startFrame):sourceDurationInFrames;
  return {compositionId:FORMAT_VARIANT_COMPOSITION,format,width,height,fps,startFrame,durationInFrames,
    sourceDurationInFrames,seconds:durationInFrames/fps};
}
