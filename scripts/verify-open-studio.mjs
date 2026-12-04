import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access,readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';

const base='http://127.0.0.1:3456/api/';
const cases=[
  {prompt:'make a humming bird video short based in ohio',kind:'species',duration:42,scientific:'Archilochus colubris'},
  {prompt:'bioluminescent deep sea creatures ambient short',kind:'topic',duration:42},
];

async function api(route,body) {
  const response=await fetch(base+route, body===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const result=await response.json();
  assert.ok(response.ok,route+' · '+(result.error ?? response.status));
  return result;
}

async function completed(id) {
  const deadline=Date.now()+14*60000;
  let last;
  while(Date.now()<deadline) {
    const project=(await api('studio')).projects.find(item=>item.id===id);
    const status=project?.status+' '+project?.progress+'% '+project?.message;
    if(last!==status && (project?.progress%10===0 || project?.status!==last?.split(' ')[0])) {
      console.log(status);
      last=status;
    }
    if(project?.status==='finished') return project;
    if(['failed','interrupted'].includes(project?.status)) throw new Error(project.error ?? project.message);
    await wait(1750);
  }
  throw new Error('The render did not complete within the verification window.');
}

assert.equal((await api('health')).app,'Western Wildlife Studio');

const outcomes=[];
for(const [index,test] of cases.entries()){
  const existing=process.argv[index+2];
  const created=existing?{id:existing}:await api('projects',{prompt:test.prompt,renderAfterPrepare:true});
  console.log('Started',test.kind,created.id);
  const project=await completed(created.id);
  assert.equal(project.kind,test.kind);
  assert.equal(project.durationSeconds,test.duration);
  assert.ok(project.queries.length>=4 && project.queries.length<=6);
  assert.ok(project.assets.photos.length+project.assets.clips.length>=1);
  assert.ok(project.assets.waveform.some(value=>value>0));
  for(const asset of [...project.assets.photos,...project.assets.clips,project.assets.ambience])
    assert.ok(asset.source && asset.credit && asset.license);
  if(test.scientific) {
    assert.equal(project.species.scientific,test.scientific);
    assert.ok(project.assets.call.license);
    assert.ok(project.assets.photos.every(item=>/Ohio|\bOH\b/i.test(item.location)));
  } else {
    assert.equal(project.species,undefined);
    assert.equal(project.assets.call,null);
    assert.match(project.assets.ambience.label,/underwater|hydrophone/i);
    assert.match(project.seo.description,/Visual sources illustrate the scene/);
  }
  const result=project.export;
  assert.equal(result.compositionId,'WildlifeShort');
  assert.deepEqual([result.width,result.height,result.frameRate,result.videoFrames],[1080,1920,30,test.duration*30]);
  assert.equal(result.actualDuration,test.duration);
  assert.ok(result.fullDecode && Math.abs(result.integratedLufs+14)<=1.3);
  for(const key of ['video','title','description','tags','thumbnail','receipt']) await access(result.files[key]);
  const thumbnail=await readFile(result.files.thumbnail);
  assert.equal(thumbnail.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(result.files.video)) hash.update(bytes);
  assert.equal(hash.digest('hex'),result.sha256);
  outcomes.push({id:created.id,kind:project.kind,subject:project.subject,source:project.assets.ambience.label,
    file:result.files.video,receipt:result.files.receipt,hash:result.sha256,lufs:result.integratedLufs});
}
console.log(JSON.stringify(outcomes,null,2));
