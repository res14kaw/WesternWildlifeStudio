import assert from 'node:assert/strict';
import test from 'node:test';
import {createNarration,extendNarrationCuts,shortenNarrationToWordBudget} from '../src/lib/creative-audio.mjs';
import {planNarrationTimeline} from '../src/lib/broadcast-timing.mjs';
import {processCues} from '../src/lib/universal-audio.mjs';

test('scene 33 long narration extends its cut and updates the complete project timeline',()=>{
  const fps=60;
  const scenes=Array.from({length:33},(_,index)=>({sceneId:`scene-${String(index+1).padStart(3,'0')}`,
    chapterId:'chapter-1',durationSeconds:6}));
  const project={productionMode:'universal_studio',format:'long',durationSeconds:scenes.length*6};
  const plan={scenes,chapters:[{chapterId:'chapter-1',startSeconds:0,durationSeconds:project.durationSeconds}]};
  const timeline={slots:scenes.map((_,index)=>({startFrame:index*360,endFrame:(index+1)*360,budgetMs:5780}))};
  const cues=[{index:32,durationMs:12000}];

  const result=extendNarrationCuts(project,plan,timeline,cues,fps);
  assert.equal(result.extended.length,1);
  assert.equal(result.extended[0].sceneId,'scene-033');
  assert.equal(result.extended[0].durationSeconds,12.35);
  assert.equal(result.addedFrames,381);
  assert.equal(project.durationSeconds,204.35);
  assert.equal(plan.scenes[32].narrationCutExtended,true);
  assert.equal(plan.chapters[0].durationSeconds,204.35);

  const replanned=planNarrationTimeline(project,plan.scenes,fps,cues);
  assert.equal(replanned.slots.at(-1).endFrame,Math.round(project.durationSeconds*fps));
  assert.ok(replanned.slots[32].budgetMs>=cues[0].durationMs+100);
});

test('createNarration recovers an overlong scene 33 cue and returns a renderable timeline',async()=>{
  const fps=60;
  const scenes=Array.from({length:33},(_,index)=>({sceneId:`scene-${String(index+1).padStart(3,'0')}`,
    chapterId:'chapter-1',durationSeconds:4.2,narrationText:index===32?Array(80).fill('word').join(' '):'A short line.'}));
  const project={id:'scene-33-recovery',productionMode:'universal_studio',format:'long',durationSeconds:scenes.length*4.2,
    prompt:'A narrated animated story'};
  const plan={title:'Scene 33 recovery',scenes,chapters:[{chapterId:'chapter-1',startSeconds:0,durationSeconds:project.durationSeconds}],
    pacing:{minSceneSeconds:4,maxSceneSeconds:6}};
  const initial=planNarrationTimeline(project,scenes,fps,null,plan.pacing);
  const originalWhisper=process.env.WWS_WHISPER_MODEL;
  delete process.env.WWS_WHISPER_MODEL;
  try {
    const result=await createNarration(project,plan,'C:\\temp',initial,{
      synthesize:async cues=>{
        for(const cue of cues) {
          cue.durationMs=cue.index===32?90000:1000;
          cue.words=[];
        }
        return {voiceName:'Simulated voice',voiceProvider:'simulated',timingSource:'simulated',failures:[],recoveries:[]};
      },
    });
    assert.ok(project.durationSeconds>33*4.2);
    assert.equal(result.narrationExtensions[0].sceneId,'scene-033');
    assert.equal(result.sceneTimings.at(-1).endFrame,Math.round(project.durationSeconds*fps));
    assert.ok(result.sceneTimings[32].voiceDurationMs<=
      (result.sceneTimings[32].endFrame-result.sceneTimings[32].startFrame)*1000/fps);
  } finally {
    if(originalWhisper===undefined) delete process.env.WWS_WHISPER_MODEL;
    else process.env.WWS_WHISPER_MODEL=originalWhisper;
  }
});

test('locked scene fallback trims narration at a phrase or word boundary',()=>{
  const source='A short first sentence. A much longer second sentence explaining every detail, pause, and follow-up.';
  const shortened=shortenNarrationToWordBudget(source,6);
  assert.equal(shortened,'A short first sentence.');
  assert.ok(shortened.split(/\s+/u).length<=6);
});

test('cue processing retries one transient failure for that cue only',async()=>{
  const cue={index:32};
  let attempts=0;
  await processCues([cue],async current=>{
    assert.equal(current,cue);
    attempts++;
    if(attempts===1) throw Object.assign(new Error('temporary file lock'),{code:'EBUSY'});
  });
  assert.equal(attempts,2);
});

