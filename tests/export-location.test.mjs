import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {existingExportFile} from '../src/lib/export-location.mjs';

test('old Desktop exports resolve only when the relocated MP4 matches its saved hash',async()=>{
  const profileDirectory=await mkdtemp(path.join(os.tmpdir(),'wws-export-move-'));
  try {
    const desktop=path.join(profileDirectory,'Desktop');
    const former=path.join(profileDirectory,'OneDrive','Desktop','Western Wildlife Exports','eagle');
    const current=path.join(desktop,'Western Wildlife Exports','eagle');
    await mkdir(current,{recursive:true});
    const video=path.join(current,'video.mp4');
    const thumbnail=path.join(current,'thumbnail.png');
    const master=Buffer.from('original mastered video bytes');
    const sha256=createHash('sha256').update(master).digest('hex');
    await writeFile(video,master);
    await writeFile(thumbnail,'sample cover');
    const output={sha256,files:{video:path.join(former,'video.mp4'),thumbnail:path.join(former,'thumbnail.png')}};
    const options={profileDirectory,desktopDirectory:async()=>desktop};
    assert.equal(await existingExportFile(output,'video',options),video);
    assert.equal(await existingExportFile(output,'thumbnail',options),thumbnail);
    assert.equal(await existingExportFile({...output,sha256:'a'.repeat(64)},'video',options),null);
    await writeFile(video,'changed local media');
    assert.equal(await existingExportFile(output,'thumbnail',options),null);
  } finally {
    await rm(profileDirectory,{recursive:true,force:true});
  }
});
