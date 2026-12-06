import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {desktopProtocol} from '../desktop/media-protocol.mjs';

test('the desktop protocol serves local UI, byte ranges and approved downloads',async()=>{
  const workspace=await mkdtemp(path.join(os.tmpdir(),'wws-desktop-protocol-'));
  try {
    const ui=path.join(workspace,'ui');
    const cache=path.join(workspace,'public','cache');
    await Promise.all([mkdir(ui),mkdir(cache,{recursive:true})]);
    await Promise.all([
      writeFile(path.join(ui,'index.html'),'<title>Studio</title>'),
      writeFile(path.join(cache,'preview.mp4'),'0123456789'),
      writeFile(path.join(workspace,'receipt.json'),'{}'),
    ]);
    const project='f77e98e4-376e-48d8-a61a-68bcb10784a1';
    const protocol=desktopProtocol({workspace,ui,requestWorker:async(method,route)=>{
      assert.equal(method,'file');
      assert.equal(route,`projects/${project}/download/receipt`);
      return {file:path.join(workspace,'receipt.json')};
    }});
    const get=(route,options)=>protocol(new Request('studio://app'+route,options));
    const home=await get('/');
    assert.equal(home.status,200);
    assert.match(home.headers.get('content-security-policy'),/script-src 'self'/);
    assert.equal(await home.text(),'<title>Studio</title>');
    const ranged=await get('/cache/preview.mp4',{headers:{Range:'bytes=3-6'}});
    assert.equal(ranged.status,206);
    assert.equal(ranged.headers.get('content-range'),'bytes 3-6/10');
    assert.equal(await ranged.text(),'3456');
    const badRange=await get('/cache/preview.mp4',{headers:{Range:'bytes=999-'}});
    assert.equal(badRange.status,416);
    assert.equal(badRange.headers.get('content-range'),'bytes */10');
    const receipt=await get(`/api/projects/${project}/download/receipt`,{method:'HEAD'});
    assert.equal(receipt.status,200);
    assert.match(receipt.headers.get('content-disposition'),/^attachment;/);
    assert.equal(await receipt.text(),'');
    assert.equal((await get('/api/studio')).status,404);
    assert.equal((await get('/cache/missing.mp4')).status,404);
  } finally {
    await rm(workspace,{recursive:true,force:true});
  }
});
