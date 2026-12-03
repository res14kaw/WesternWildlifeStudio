export function waveformDurationFor(assets,project,previewSeconds) {
  const declared=Number(assets?.waveformDurationSeconds);
  if (Number.isFinite(declared) && declared>0) return declared;
  const programSeconds=Number(project?.durationSeconds);
  // Existing projects were sampled from the preview, capped at 90 seconds,
  // rather than from the entire 10–20 minute exported audio program.
  return Number.isFinite(programSeconds) && programSeconds>0 ? Math.min(90,programSeconds) : previewSeconds;
}

export function displayPeaks(waveform,proportion) {
  if (!waveform.length) return [];
  const visible=waveform.slice(0,Math.max(1,Math.ceil(waveform.length*proportion)));
  return Array.from({length:96},(_,index)=>{
    const first=Math.min(visible.length-1,Math.floor(index*visible.length/96));
    const last=Math.max(first+1,Math.ceil((index+1)*visible.length/96));
    const peak=Math.max(...visible.slice(first,last).map(value=>Math.abs(Number(value)||0)));
    return Math.max(0,Math.min(1,peak));
  });
}
