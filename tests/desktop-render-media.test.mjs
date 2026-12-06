import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,symlink,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {withDesktopRenderMedia} from '../src/lib/desktop-render-media.mjs';

test('desktop render media streams only registered cache files and releases its port',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'wws-render-media-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(path.join(root,'project'));
  await writeFile(path.join(root,'project','voice.flac'),'Studio test audio');
  await writeFile(path.join(root,'project','other.flac'),'Other project asset');
  const voice=await withDesktopRenderMedia(root,async register=>{
    const url=register('project/voice.flac');
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/media\/[^/]+\/project\/voice\.flac$/.test(url));
    assert.throws(()=>register('../other.flac'),/needs a verified local media file/);
    assert.throws(()=>register('project/other.json'),/needs a verified local media file/);

    const result=await fetch(url,{headers:{Range:'bytes=1-5'}});
    assert.equal(result.status,206);
    assert.equal(result.headers.get('Content-Type'),'audio/flac');
    assert.equal(result.headers.get('Content-Range'),'bytes 1-5/17');
    assert.equal(await result.text(),'tudio');
    const head=await fetch(url,{method:'HEAD'});
    assert.equal(head.status,200);
    assert.equal(head.headers.get('Content-Length'),'17');
    assert.equal(await head.text(),'');
    const suffix=await fetch(url,{headers:{Range:'bytes=-5'}});
    assert.equal(suffix.status,206);
    assert.equal(await suffix.text(),'audio');
    const malformed=await fetch(url,{headers:{Range:'bytes=99-'}});
    assert.equal(malformed.status,416);
    assert.equal(malformed.headers.get('Content-Range'),'bytes */17');
    const unregistered=await fetch(url.replace('project/voice.flac','project/other.flac'));
    assert.equal(unregistered.status,404);
    return url;
  });
  await assert.rejects(fetch(voice),/fetch failed/);
});

test('desktop render media does not follow a registered cache path outside the cache',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'wws-render-media-link-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cache=path.join(root,'cache');
  const other=path.join(root,'outside');
  await mkdir(cache);
  await mkdir(other);
  await writeFile(path.join(other,'fixture.mp4'),'A file outside the render cache');
  await symlink(other,path.join(cache,'linked'),process.platform==='win32'?'junction':'dir');
  let url;
  await assert.rejects(withDesktopRenderMedia(cache,async register=>{
    url=register('linked/fixture.mp4');
    const response=await fetch(url);
    assert.equal(response.status,404);
    throw new Error('Render failed');
  }),/Render failed/);
  await assert.rejects(fetch(url),/fetch failed/);
});
