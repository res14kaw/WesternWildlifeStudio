import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {prepareAssets} from '../src/lib/asset-engine.mjs';
import {STUDIO_FPS} from '../src/lib/scene-timing.mjs';
import {planSynchronizedField,synchronizedFieldSource} from '../src/lib/synchronized-field.mjs';
import {parsePrompt} from '../src/lib/wildlife.mjs';

const species={common:'Coyote',scientific:'Canis latrans'};
const source=synchronizedFieldSource(species);
const clip={...source,duration:26.28,sha256:source.expectedHash};

test('same-capture Short and long timelines use a common exact frame offset and loop period',()=>{
  for(const [format,durationSeconds,loopFrames,segmentFrames] of [
    ['short',42,1260,630],
    ['long',600,2700,675],
  ]) {
    const plan=planSynchronizedField({productionMode:'wildlife_youtube',format,durationSeconds},clip);
    assert.equal(plan.sourceSha256,source.expectedHash);
    assert.equal(plan.startFrame,102);
    assert.equal(plan.loopFrames,loopFrames);
    assert.equal(plan.segmentFrames,segmentFrames);
    assert.equal(plan.loopFrames%plan.segmentFrames,0);
    assert.ok((plan.startFrame+plan.segmentFrames)/STUDIO_FPS<=source.outPointSeconds);
    assert.ok(Math.abs(plan.callOnsetSeconds-.56)<.000001);
  }
});

test('a source without a valid digest or an early call is rejected',()=>{
  const project={productionMode:'wildlife_youtube',format:'short',durationSeconds:42};
  assert.throws(()=>planSynchronizedField(project,{...clip,sha256:'unknown'}),/no usable synchronized opening/i);
  assert.throws(()=>planSynchronizedField(project,{...clip,firstCallSeconds:5}),/no usable synchronized opening/i);
});

test('an explicit same-capture request never falls back to footage from a different state or city',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>assert.fail('A known mismatched record must not be downloaded.'));
  const root=await mkdtemp(path.join(tmpdir(),'wws-sync-area-'));
  try {
    for(const requestedArea of ['Ohio','Los Angeles, California']) {
      const prompt='Create a 42-second Coyote Short in '+requestedArea+' with synchronized animal sounds.';
      const project={...parsePrompt(prompt),requiresSynchronizedWildlife:true};
      assert.equal(project.location.label,requestedArea);
      await assert.rejects(prepareAssets(project,{}, {root}),error=>
        error.code==='SOURCE_MATCH_UNAVAILABLE'&&error.message.includes('matched Coyote in '+requestedArea));
    }
    assert.equal(fetch.mock.callCount(),0);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
