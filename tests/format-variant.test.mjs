import assert from 'node:assert/strict';
import test from 'node:test';
import {FORMAT_VARIANT_COMPOSITION,planFormatVariant} from '../src/lib/format-variant.mjs';

test('a landscape source has a selected, at most 60-second portrait clip',()=>{
  const plan=planFormatVariant({sourceFormat:'long',durationSeconds:120,frameRate:60,startSeconds:22.5});
  assert.deepEqual(plan,{compositionId:FORMAT_VARIANT_COMPOSITION,format:'short',width:1080,height:1920,
    durationInFrames:3600,startFrame:1350,sourceDurationInFrames:7200,seconds:60,fps:60});
  const tail=planFormatVariant({sourceFormat:'long',durationSeconds:70.125,startSeconds:69});
  assert.equal(tail.durationInFrames,33);
  assert.equal(tail.startFrame+tail.durationInFrames,tail.sourceDurationInFrames);
});

test('a portrait source keeps the whole export at the verified frame rate',()=>{
  const plan=planFormatVariant({sourceFormat:'short',durationSeconds:28+1/30});
  assert.equal(plan.format,'long');
  assert.equal(plan.durationInFrames,841);
  assert.equal(plan.seconds,841/30);
  assert.deepEqual([plan.width,plan.height,plan.startFrame],[1920,1080,0]);
});

test('invalid offsets and formats fail before scheduling a render',()=>{
  for(const input of [
    {sourceFormat:'short',durationSeconds:20,startSeconds:3},
    {sourceFormat:'long',durationSeconds:30,startSeconds:30},
    {sourceFormat:'long',durationSeconds:30,startSeconds:-1},
    {sourceFormat:'long',durationSeconds:NaN},
    {sourceFormat:'long',durationSeconds:30,frameRate:24},
    {sourceFormat:'square',durationSeconds:30},
  ]) assert.throws(()=>planFormatVariant(input));
});
