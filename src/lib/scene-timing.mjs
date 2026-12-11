export const STUDIO_FPS = 30;
export const UNIVERSAL_FPS = 60;
export const VISUAL_LOOP_SECONDS = 90;
const gapFrames = 14;
const leadFrames = 5;

export function framesPerSecond(project) {
  if(project?.productionMode!=='universal_studio') return STUDIO_FPS;
  // Honor the user's explicit frame-rate choice for every format.  Previously
  // short projects were forced to 60fps even when the brief explicitly said
  // 30fps, which doubled measured action-cut frame positions and desynced
  // captions from the requested timeline.
  if(project.format==='short'&&!project.frameRateExplicit) return UNIVERSAL_FPS;
  return project.frameRate===STUDIO_FPS?STUDIO_FPS:UNIVERSAL_FPS;
}

export function sceneWindow(project) {
  return project.format === 'long' && project.productionMode !== 'universal_studio'
    ? Math.min(VISUAL_LOOP_SECONDS, project.durationSeconds)
    : project.durationSeconds;
}

export function narrationBudgetMs(windowSeconds, count) {
  return Math.max(0, (Math.floor(windowSeconds * STUDIO_FPS) - (gapFrames + 2) * count) * 1000 / STUDIO_FPS);
}

export function buildSceneTimings(windowSeconds, scenes) {
  const frameCount = Math.round(windowSeconds * STUDIO_FPS);
  const durations = scenes.map(({durationMs}) =>
    durationMs ? Math.ceil(durationMs * STUDIO_FPS / 1000) + gapFrames : 1,
  );
  const extra = frameCount - durations.reduce((sum, frames) => sum + frames, 0);
  if (!scenes.length || extra < 0) throw new Error('Narration exceeds the available scene timeline.');
  let startFrame = 0;
  return scenes.map(({durationMs = 0, text, words = []}, index) => {
    const endFrame = startFrame + durations[index] + Math.floor(extra / scenes.length) + Number(index < extra % scenes.length);
    const voiceStartMs = durationMs ? Math.round((startFrame + leadFrames) * 1000 / STUDIO_FPS) : null;
    const timing = {startFrame, endFrame, voiceStartMs, voiceDurationMs:durationMs, text, words};
    startFrame = endFrame;
    return timing;
  });
}
