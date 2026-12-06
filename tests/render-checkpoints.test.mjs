import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {access,mkdir,mkdtemp,readFile,rm,utimes,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {bundleDigest,openRenderCheckpoints,renderFingerprint} from '../src/lib/render-checkpoints.mjs';
import {broadcastRenderChunks} from '../src/video/broadcast-scenes.mjs';

const frames={start:0,end:60};
const signature=renderFingerprint({script:'chapter test',fps:30,source:'recording A'});
const story=Buffer.from('encoded Remotion segment bytes');
const helperURL=new URL('../src/lib/render-checkpoints.mjs',import.meta.url).href;

async function temporary(t) {
  const directory=await mkdtemp(path.join(os.tmpdir(),'wws-render-checkpoints-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  return directory;
}

test('completed chapters survive a separate process, and unfinished chapters are rendered on restart',async t=>{
  const directory=await temporary(t);
  const cache=await openRenderCheckpoints(directory,signature);
  const inspect=async file=>assert.deepEqual(await readFile(file),story);
  const render=file=>writeFile(file,story);
  const initial=await cache.materialize(0,frames,{render,inspect});
  assert.equal(initial.reused,false);
  await assert.rejects(cache.materialize(1,{start:60,end:120},{inspect,render:async file=>{
    await writeFile(file,'Partial segment');
    throw new Error('Renderer stopped in the middle of chapter 2');
  }}),/stopped/);
  const result=JSON.parse(execFileSync(process.execPath,['--input-type=module','--eval',`
    import {readFile,writeFile} from 'node:fs/promises';
    import {openRenderCheckpoints} from ${JSON.stringify(helperURL)};
    const cache=await openRenderCheckpoints(${JSON.stringify(directory)},${JSON.stringify(signature)});
    const expected=${JSON.stringify(story.toString())};
    const inspect=async file=>{if(await readFile(file,'utf8')!==expected) throw Error('Unexpected segment');};
    const render=file=>writeFile(file,expected);
    const first=await cache.materialize(0,{start:0,end:60},{inspect,render:()=>{throw Error('First chapter must be reused');}});
    const second=await cache.materialize(1,{start:60,end:120},{render,inspect});
    console.log(JSON.stringify([first.reused,second.reused]));
  `],{encoding:'utf8',windowsHide:true}));
  assert.deepEqual(result,[true,false]);
  await cache.clear();
  await assert.rejects(access(cache.directory),{code:'ENOENT'});
});

test('chapter reuse rejects same-size corruption, interrupted metadata, and changed frame or media identity',async t=>{
  const directory=await temporary(t);
  const first=await openRenderCheckpoints(directory,signature);
  const render=file=>writeFile(file,story);
  const inspect=async file=>assert.deepEqual(await readFile(file),story);
  const initial=await first.materialize(0,frames,{inspect,render});
  await writeFile(initial.file,Buffer.alloc(story.length));
  assert.equal((await first.materialize(0,frames,{inspect,render})).reused,false);
  await writeFile(path.join(first.directory,'chapter-001.json'),'{partial');
  assert.equal((await first.materialize(0,frames,{inspect,render})).reused,false);
  assert.equal((await first.materialize(0,{start:0,end:61},{inspect,render})).reused,false);
  const changed=await openRenderCheckpoints(directory,renderFingerprint({script:'chapter test',fps:30,source:'recording B'}));
  assert.equal((await changed.materialize(0,frames,{inspect,render})).reused,false);
});

test('fingerprints include bundle chunks and keep a long 30fps project chaptered',async t=>{
  const directory=await temporary(t);
  await mkdir(path.join(directory,'public'));
  await writeFile(path.join(directory,'index.html'),'<meta charset=utf-8>');
  const chunk=path.join(directory,'1.bundle.js');
  await writeFile(chunk,'const content=1;');
  const before=await bundleDigest(directory);
  await writeFile(chunk+'.map','Build-specific debug data');
  assert.equal(await bundleDigest(directory),before);
  await writeFile(chunk,'const content=2;');
  assert.notEqual(await bundleDigest(directory),before);
  const chunks=broadcastRenderChunks([{chapterId:'opening'},{chapterId:'documentary'}],
    [{startFrame:0,endFrame:60},{startFrame:60,endFrame:5430}],5430,30);
  assert.deepEqual(chunks.map(({start,end})=>[start,end]),[[0,60],[60,5430]]);
});

test('pruning removes stale checkpoint files only inside completed cache directories',async t=>{
  const directory=await temporary(t);
  const old=await openRenderCheckpoints(directory,signature);
  await writeFile(path.join(old.directory,'chapter-001.mp4'),story);
  await writeFile(path.join(old.directory,'a-user-file.txt'),'Keep this');
  const expired=new Date(Date.now()-8*24*60*60*1000);
  await utimes(old.directory,expired,expired);
  const next=await openRenderCheckpoints(directory,renderFingerprint({script:'current'}));
  await assert.rejects(access(path.join(old.directory,'chapter-001.mp4')),{code:'ENOENT'});
  assert.equal(await readFile(path.join(old.directory,'a-user-file.txt'),'utf8'),'Keep this');
  await next.clear();
});
