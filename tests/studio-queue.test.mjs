import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {orderStudioQueue,restoreStudioQueue} from '../src/lib/studio-queue.mjs';

function waiting(id,position,action='render',previousStatus='ready') {
  return {id,status:'queued',queuedJob:{id,action,position,previousStatus}};
}

test('restart restores only complete waiting jobs in saved priority order',()=>{
  const second=waiting('render-second',2);
  const first=waiting('render-first',0,'draft');
  const legacy={id:'old-draft',status:'queued'};
  const badAction=waiting('invalid-action',1,'upload');
  const badPosition=waiting('invalid-position',null);
  const wrongIdentity=waiting('another-project',1);
  wrongIdentity.queuedJob.id='different-project';
  const recording=waiting('active-render',1);
  recording.status='rendering';
  const preparing={id:'active-prepare',status:'preparing'};
  const swapping={id:'active-swap',status:'swapping'};
  const finished={...waiting('done',3),status:'finished',message:'Saved'};
  const projects=[second,legacy,badAction,badPosition,wrongIdentity,recording,preparing,swapping,finished,first];

  assert.deepEqual(restoreStudioQueue(projects),[first.queuedJob,second.queuedJob]);
  for(const project of [legacy,badAction,badPosition,wrongIdentity,recording,preparing,swapping]) {
    assert.equal(project.status,'interrupted');
    assert.match(project.message,/Retry from the saved project files/);
    assert.equal('queuedJob' in project,false);
  }
  assert.deepEqual(finished,{id:'done',status:'finished',message:'Saved'});
});

test('moving through either boundary preserves the waiting work and compacts persisted positions',()=>{
  const first=waiting('first',3);
  const second=waiting('second',7);
  const third=waiting('third',8);
  const projects=[third,first,second];
  const jobs=restoreStudioQueue(projects);

  orderStudioQueue(jobs,'first',-1);
  orderStudioQueue(jobs,'third',1);
  assert.deepEqual(jobs.map(job=>job.id),['first','second','third']);
  orderStudioQueue(jobs,'second',-1);
  assert.deepEqual(jobs.map(job=>job.id),['second','first','third']);
  orderStudioQueue(jobs,'second',1);
  orderStudioQueue(jobs,'third',-1);
  assert.deepEqual(jobs.map(job=>[job.id,job.position]),[['first',0],['third',1],['second',2]]);
  assert.throws(()=>orderStudioQueue(jobs,'active-project',-1),/Only waiting projects/);
  assert.deepEqual(restoreStudioQueue(JSON.parse(JSON.stringify(projects))).map(job=>job.id),['first','third','second']);
});

test('Studio saves moved positions and cancelling waiting work restores the safe prior state',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'wws-queue-test-'));
  const previousDirectory=process.cwd();
  const offline=process.env.WWS_OFFLINE;
  try {
    const data=path.join(directory,'data');
    const file=path.join(data,'studio.json');
    const finished={...waiting('alternate',1,'variant','finished'),export:{sha256:'a'.repeat(64)}};
    const original=waiting('documentary',0);
    await mkdir(data);
    await writeFile(file,JSON.stringify([finished,original]));
    process.chdir(directory);
    process.env.WWS_OFFLINE='1';

    // The startup worker runs on a timer. Move and cancel the restored jobs before that tick.
    const {projectAction}=await import('../src/lib/studio.mjs');
    const moved=await projectAction('alternate','queue-up');
    assert.equal(moved.queuePosition,0);
    const ordered=JSON.parse(readFileSync(file,'utf8'));
    assert.deepEqual(restoreStudioQueue(ordered).map(job=>job.id),['alternate','documentary']);
    const cancelled=await projectAction('alternate','cancel-job');
    assert.equal(cancelled.status,'finished');
    assert.deepEqual(cancelled.export,finished.export);
    assert.equal(cancelled.queuePosition,undefined);
    assert.equal((await projectAction('documentary','cancel-job')).status,'ready');
    await assert.rejects(projectAction('documentary','cancel-job'),/no active production job/i);

    await wait(0);
    const saved=JSON.parse(readFileSync(file,'utf8'));
    assert.deepEqual(restoreStudioQueue(saved),[]);
    assert.deepEqual(saved.map(project=>project.status),['finished','ready']);
  } finally {
    process.chdir(previousDirectory);
    if(offline===undefined) delete process.env.WWS_OFFLINE;
    else process.env.WWS_OFFLINE=offline;
    await rm(directory,{recursive:true,force:true});
  }
});
