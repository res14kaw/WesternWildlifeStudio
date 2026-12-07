import assert from 'node:assert/strict';
import test from 'node:test';
import {planNarrationTimeline} from '../src/lib/broadcast-timing.mjs';
import {timedBreakOpacity,timedBreaksFor} from '../src/lib/timed-breaks.mjs';
import {broadcastRenderChunks} from '../src/video/broadcast-scenes.mjs';

test('keeps the authored 20-minute program and three-second fades aligned at each act boundary',()=>{
  const fps=60;
  const project={productionMode:'universal_studio',format:'long',durationSeconds:1200,
    prompt:'Four 5-min acts w/ 3s black ad fades at 5:00, 10:00, 15:00.'};
  const scenes=Array.from({length:240},(_,index)=>({editorDurationFrames:5*fps,chapterId:'act-'+Math.floor(index/60)}));
  const cues=scenes.map(()=>({durationMs:1000,text:'Narration'}));
  const pacing={mode:'authored'};
  const prepared=planNarrationTimeline(project,scenes,fps,null,pacing);
  const measured=planNarrationTimeline(project,scenes,fps,cues,pacing);
  assert.deepEqual(prepared.slots,measured.slots);
  const timings=measured.build(cues);
  const chunks=broadcastRenderChunks(scenes,timings,1200*fps,fps);
  const breaks=timedBreaksFor(project.prompt,project.durationSeconds,fps);
  assert.deepEqual(breaks.map(item=>item.blackStartFrame/fps),[300,600,900]);
  for(const [index,item] of breaks.entries()) {
    const incoming=(index+1)*60;
    const prior=timings[incoming-1];
    assert.equal(item.endFrame-item.startFrame,3*fps);
    assert.equal(timings[incoming].startFrame,item.blackStartFrame);
    assert.ok(chunks.some(chunk=>chunk.start===item.blackStartFrame));
    assert.ok(prior.voiceStartMs+prior.voiceDurationMs<=item.startFrame*1000/fps);
    assert.ok(timings[incoming].voiceStartMs>=item.endFrame*1000/fps);
    assert.equal(timedBreakOpacity(breaks,item.startFrame+fps/2),.5);
    assert.equal(timedBreakOpacity(breaks,item.blackStartFrame),1);
    assert.equal(timedBreakOpacity(breaks,item.endFrame),0);
  }
  assert.equal(chunks.at(-1).end,72000);
});

test('rejects conflicting fade times and preserves an explicit request to omit fades',()=>{
  assert.throws(()=>timedBreaksFor('3-second fade to black at 0:08',9,30),/cannot fit/);
  assert.throws(()=>timedBreaksFor('3s ad breaks at 0:08, 0:10',20,30),/overlaps/);
  assert.deepEqual(timedBreaksFor('No 3s ad breaks at 0:08.',20,30),[]);
});
