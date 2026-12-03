import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {parsePrompt,resolvePrompt} from '../src/lib/wildlife.mjs';

const base='http://127.0.0.1:3456';
const prompt='make a humming bird video short based in ohio';
const parsed=parsePrompt(prompt);
assert.equal(parsed.species.scientific,'Archilochus colubris');
assert.equal(parsed.location.label,'Ohio');
assert.equal(parsed.format,'short');
assert.equal(parsed.vibe,'fast-fact');
assert.equal(parsePrompt('15 min relaxing grizzly bear sounds in montana').durationSeconds,900);
assert.equal(parsePrompt('red fox snow video').season,'winter');

async function get(endpoint,input) {
 const response=await fetch(base+'/api/'+endpoint,input===undefined?{}:{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
 });
 assert.ok(response.ok,endpoint+' returned '+response.status);
 return response.json();
}

async function until(id,expected) {
 let last='';
 const limit=Date.now()+15*60000;
 while(Date.now()<limit) {
  const row=(await get('studio')).projects.find(item=>item.id===id);
  if(row) {
   const status=row.status+' '+row.progress+'% '+row.message;
   if(status!==last) {console.log(status);last=status;}
   if(row.status===expected) return row;
   if(['failed','interrupted'].includes(row.status)) throw new Error(row.error??row.message);
  }
  await pause(1500);
 }
 throw new Error('Studio job took too long.');
}

assert.equal((await get('health')).app,'Western Wildlife Studio');
const taxonomy=await resolvePrompt('make a common loon short in Ohio');
assert.equal(taxonomy.species.scientific,'Gavia immer');
const rewritten=await get('enhance',{prompt});
assert.equal((await resolvePrompt(rewritten.prompt)).species.scientific,parsed.species.scientific);
const snapshot=await get('trends',{});
assert.ok(Array.isArray(snapshot.observations));

const retryId=process.argv.find(value=>value.startsWith('--id='))?.slice(5);
const readyProject=retryId?await get('projects/'+retryId+'/reprepare',{}):await get('projects',{prompt});
const ready=await until(readyProject.id,'ready');
const {assets}=ready;
assert.ok(assets.photos.length>=2 && assets.photos.every(photo=>/Ohio|\bOH\b/i.test(photo.location??'')),'Expected real Ohio imagery.');
assert.ok(assets.photos.every(photo=>Number.isFinite(photo.focusX) && Number.isFinite(photo.focusY)),
  'Expected reviewed subject positions for the Ohio hummingbird photographs.');
assert.ok(assets.call.source && assets.call.license && assets.call.location);
assert.ok(assets.waveform.some(value=>value>0),'Expected waveform from real audio.');
assert.match(ready.seo.description,/Recording location: [^.]+/);
assert.match(ready.seo.description,/Source credits/);
const audio=await fetch(base+assets.mixUrl,{headers:{range:'bytes=0-127'}});
assert.equal(audio.status,206);
assert.equal((await audio.arrayBuffer()).byteLength,128);

await get('projects/'+ready.id+'/render',{openOutput:true});
const finished=await until(ready.id,'finished');
const receipt=finished.export;
assert.equal(receipt.compositionId,'WildlifeShort');
assert.equal(receipt.videoFrames,1260);
assert.equal(receipt.actualDuration,42);
assert.equal(receipt.width,1080);
assert.equal(receipt.height,1920);
assert.equal(receipt.fullDecode,true);
assert.ok(Math.abs(receipt.integratedLufs+14)<=1.3);
for(const name of ['video','thumbnail','title','description','tags','receipt']){
 const asset=receipt.files[name];
 assert.ok((await stat(asset)).size>10,name);
 const headers=await fetch(base+'/api/projects/'+ready.id+'/download/'+name,{method:'HEAD'});
 assert.equal(headers.status,200,name);
}
const title=await readFile(receipt.files.title,'utf8');
assert.match(title,/Ruby-throated Hummingbird/);
assert.match(title,/Ohio/);
const thumbnail=await readFile(receipt.files.thumbnail);
assert.equal(thumbnail.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
const hash=createHash('sha256');
for await(const bytes of createReadStream(receipt.files.video)) hash.update(bytes);
assert.equal(hash.digest('hex'),receipt.sha256);
console.log(JSON.stringify({job:ready.id,taxonomy:ready.species.scientific,focus:ready.location,
  audioSource:assets.call,photograph:assets.photos[0],clips:assets.clips,trendState:snapshot.status,receipt},null,2));
