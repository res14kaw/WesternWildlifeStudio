import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {auditFailure,automaticUploadRequest,verifyUploadFile} from '../src/lib/upload-workflow.mjs';

test('automatic upload requires the universal mode and exact audience and disclosure choices',()=>{
  const approval={mode:'private',selfDeclaredMadeForKids:false,containsSyntheticMedia:false};
  assert.deepEqual(automaticUploadRequest(approval,'universal_studio'),{...approval,state:'queued'});
  assert.equal(automaticUploadRequest(undefined,'wildlife_youtube'),null);
  assert.throws(()=>automaticUploadRequest(approval,'wildlife_youtube'),/only in Universal/);
  assert.throws(()=>automaticUploadRequest({...approval,mode:'public'},'universal_studio'),/private upload or dry run/);
  assert.throws(()=>automaticUploadRequest({...approval,selfDeclaredMadeForKids:null},'universal_studio'),/audience/);
});

test('a changed local file cannot reuse a passing audit hash',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'studio-upload-proof-'));
  try {
    const video=path.join(directory,'video.mp4');
    const original=Buffer.from('Exact checked file');
    const proof={files:{video},sha256:createHash('sha256').update(original).digest('hex')};
    await writeFile(video,original);
    await verifyUploadFile(proof);
    await writeFile(video,'Different file');
    await assert.rejects(verifyUploadFile(proof),/no longer matches/);
    assert.equal(auditFailure({checks:[{name:'Picture',passed:true},{name:'Audio',passed:false}]}),'Audio');
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});
