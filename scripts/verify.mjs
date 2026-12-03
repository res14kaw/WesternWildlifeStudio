import assert from 'node:assert/strict';
import {stat,readFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {parsePrompt} from '../src/lib/wildlife.mjs';

const server = 'http://127.0.0.1:3456';
const mode = process.argv.includes('--long') ? 'long' : 'short';
const prompt = mode === 'short' ? 'Bald Eagle Short' : '10 minute grizzly bear video';

async function request(route, body) {
  const response = await fetch(server + '/api/' + route, body === undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(route + ' ' + response.status + ' ' + result.error);
  return result;
}
async function waitFor(id, desired, budget) {
  const began = Date.now();
  let last;
  while (Date.now() - began < budget) {
    const project = (await request('studio')).projects.find(row=>row.id===id);
    if (project) {
      const state = project.status + ' ' + project.progress + '%';
      if (state !== last) {
        console.log(state + ' ' + project.message);
        last = state;
      }
      if (project.status === desired) return project;
      if (['failed','interrupted'].includes(project.status)) throw new Error(project.error || project.message);
    }
    await pause(2000);
  }
  throw new Error('Timed out waiting for ' + desired + ' for ' + id);
}

assert.equal(parsePrompt('make me a short of bald eagles').species.common,'Bald Eagle');
assert.equal(parsePrompt('15 min grizzly bear video').durationSeconds,900);
assert.equal(parsePrompt('18:30 gray wolf documentary').durationSeconds,1110);
assert.throws(()=>parsePrompt('make a 10-second coyote short'), /30 to 58/);
assert.throws(()=>parsePrompt('wolf and elk'), /one species/);
assert.equal((await request('health')).app,'Western Wildlife Studio');
const page = await (await fetch(server)).text();
assert.match(page,/Build a wildlife video/);

let id = process.argv.find(arg => /^--id=/.test(arg))?.slice(5);
if (!id) id = (await request('projects',{prompt})).id;
else if (process.argv.includes('--reprepare')) await request('projects/' + id + '/reprepare',{});
else if (process.argv.includes('--retry')) {
  await request('projects/' + id + '/retry',{});
  const resumed = await waitFor(id,'finished',1200000);
  assert.ok(resumed.export.fullDecode);
  for (const filename of Object.values(resumed.export.files)) assert.ok((await stat(filename)).size > 100);
  console.log(JSON.stringify({project:id,receipt:resumed.export},null,2));
  process.exit(0);
}
const ready = process.argv.includes('--render-existing')
  ? (await request('studio')).projects.find(row => row.id === id)
  : await waitFor(id,'ready',480000);
assert.ok(ready && ['ready','finished'].includes(ready.status));
assert.ok(ready.assets.photos.length);
assert.match(ready.seo.description,/Source credits/);
assert.equal((await fetch(server + ready.thumbnailUrl)).headers.get('content-type'),'image/jpeg');
const mix = await fetch(server + ready.assets.mixUrl,{headers:{range:'bytes=0-199'}});
assert.equal(mix.status,206);
assert.equal((await mix.arrayBuffer()).byteLength,200);
const firstPhoto = ready.assets.photos[0].url;
if (process.argv.includes('--swap') && ready.assets.photos.length + ready.assets.alternates.length > 1) {
  await request('projects/' + id + '/swap',{});
  const swapped = await waitFor(id,'ready',180000);
  assert.notEqual(swapped.assets.photos[0].url,firstPhoto);
  assert.equal((await fetch(server + swapped.thumbnailUrl)).status,200);
}
await request('projects/' + id + '/render',{});
const done = await waitFor(id,'finished',1200000);
const receipt = done.export;
for (const filename of Object.values(receipt.files)) assert.ok((await stat(filename)).size > 100);
const disk = JSON.parse(await readFile(receipt.files.receipt,'utf8'));
assert.equal(disk.sha256,receipt.sha256);
assert.equal(disk.fullDecode,true);
assert.ok(Math.abs(disk.integratedLufs + 14) <= 1.3);
assert.equal(disk.width,mode === 'short' ? 1080 : 1920);
assert.equal(disk.height,mode === 'short' ? 1920 : 1080);
assert.equal(disk.frameRate,30);
assert.equal(disk.actualDuration,mode === 'short' ? 42 : 600);
console.log(JSON.stringify({project:id,receipt:disk},null,2));
