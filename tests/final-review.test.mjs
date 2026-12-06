import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createFinalReview,finalReviewStops,hasCompleteFinalReview,reviewForExport} from '../src/lib/final-review.mjs';

const checks={listening:true,visual:true,transitions:true,rights:true};
const sha256='c'.repeat(64);
const project={status:'finished',export:{sha256,files:{video:'test.mp4'}}};

test('review requires actual explicit checks and is only valid for its finished exact export',()=>{
  assert.throws(()=>createFinalReview(project,{sha256,reviewer:'Sam',checks:{...checks,listening:'yes'}}),/explicitly/);
  assert.throws(()=>createFinalReview(project,{sha256,reviewer:' ',checks}),/reviewer/);
  assert.throws(()=>createFinalReview(project,{sha256:'older',reviewer:'Sam',checks}),/current final MP4/);
  const partial=createFinalReview(project,{sha256,reviewer:'Sam',checks:{...checks,listening:false}});
  assert.equal(hasCompleteFinalReview({...project,finalReview:partial}),false);
  assert.equal(reviewForExport({...project,finalReview:partial}),partial);
  const finalReview=createFinalReview(project,{sha256,reviewer:' Sam ',checks});
  assert.equal(finalReview.reviewer,'Sam');
  assert.ok(Date.parse(finalReview.reviewedAt)>0);
  assert.equal(hasCompleteFinalReview({...project,finalReview}),true);
  assert.equal(hasCompleteFinalReview({...project,finalReview,status:'rendering'}),false);
  assert.equal(hasCompleteFinalReview({...project,finalReview,export:{...project.export,sha256:'new'}}),false);
});

test('review seeks use the final file duration, a Short playback seam, or known encoded transition',()=>{
  const short={export:{format:'short'}};
  const loop={export:{format:'long',productionMode:'wildlife_youtube'}};
  const documentary={export:{format:'long',productionMode:'universal_studio',frameRate:30,
    renderChunks:[{startFrame:0},{startFrame:900}]}};
  assert.deepEqual(finalReviewStops(short,30).map(stop=>stop.time),[0,15,28,28]);
  assert.equal(finalReviewStops(short,30).find(stop=>stop.id==='seam').acrossEnd,2);
  assert.equal(finalReviewStops(loop,600).find(stop=>stop.id==='seam').time,88);
  assert.equal(finalReviewStops(documentary,600).find(stop=>stop.id==='seam').time,28);
  assert.deepEqual(finalReviewStops(documentary,NaN),[]);
});

test('Studio saves named review independently of technical QA and refuses changed MP4 bytes',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'wws-review-test-'));
  const previous=process.cwd();
  const offline=process.env.WWS_OFFLINE;
  try {
    const data=path.join(directory,'data');
    const file=path.join(directory,'proof.mp4');
    const state=path.join(data,'studio.json');
    const content=Buffer.from('Fictional content for the final review persistence test');
    const actual=createHash('sha256').update(content).digest('hex');
    await mkdir(data);
    await writeFile(file,content);
    await writeFile(state,JSON.stringify([{id:'test-review',status:'finished',mediaQa:{passed:true,sha256:actual},
      export:{sha256:actual,files:{video:file}}}]));
    process.chdir(directory);
    process.env.WWS_OFFLINE='1';
    const {projectAction,startYoutubeUpload}=await import('../src/lib/studio.mjs');
    await assert.rejects(startYoutubeUpload('test-review',{sha256:actual,visibility:'public',reviewed:true,
      selfDeclaredMadeForKids:false,containsSyntheticMedia:false}),/complete final review/);
    const saved=await projectAction('test-review','final-review',{sha256:actual,reviewer:'Test reviewer',checks});
    const [persisted]=JSON.parse(await readFile(state,'utf8'));
    assert.deepEqual(persisted.finalReview,saved.finalReview);
    assert.equal(hasCompleteFinalReview(persisted),true);
    await writeFile(file,'A different file replaced the exact export');
    await assert.rejects(projectAction('test-review','final-review',{sha256:actual,reviewer:'Other reviewer',checks}),
      /no longer matches its render receipt/);
  } finally {
    process.chdir(previous);
    if(offline===undefined) delete process.env.WWS_OFFLINE;
    else process.env.WWS_OFFLINE=offline;
    await rm(directory,{recursive:true,force:true});
  }
});
