import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {classifyLearnerFailure,createLearnerAgent} from '../src/lib/learner-agent.mjs';

const tutorial={id:'a',productionMode:'universal_studio',format:'short',
  prompt:'How to draw a sunrise',subject:'sunrise',visualQueries:['a detailed image of sunrise at low light']};
const second={...tutorial,id:'b',subject:'ceramic mug',prompt:'How to draw a ceramic mug',
  visualQueries:['a detailed image of a ceramic mug by a window']};
const wordSamples=Array.from({length:10},()=>({text:'private narration word'}));
const voice={provider:'edge-tts',voiceName:'en-US-EmmaMultilingualNeural',rate:'+5%',tempo:1,
  sceneTimings:[{voiceDurationMs:4000,words:wordSamples}]};
const search={queries:['sunrise', 'sunrise high resolution photograph'],attempted:3,hits:1,discovery:[
  {query:'sunrise',provider:'Openverse',state:'searched',kind:'photo',possibleMatches:6,verifiedMatches:0},
  {query:'sunrise documentary photograph',provider:'Openverse',state:'searched',kind:'photo',possibleMatches:3,verifiedMatches:1},
  {query:'sunrise portrait',provider:'Wikimedia Commons',state:'searched',kind:'photo',possibleMatches:9,verifiedMatches:null},
  {query:'sunrise real',provider:'Openverse',state:'unavailable',kind:'photo',possibleMatches:0,verifiedMatches:null},
]};

async function withStore(callback) {
  const directory=await mkdtemp(join(tmpdir(),'wws-learner-'));
  try { await callback(join(directory,'studio-memory.json'),directory); }
  finally { await rm(directory,{recursive:true,force:true}); }
}

test('persists attempt outcomes, merges updates on the same run ID and keeps private text out', async()=>{
  await withStore(async file=>{
    const memory=createLearnerAgent({file});
    await memory.record({...tutorial,prompt:tutorial.prompt+' secret=private'},{
      runId:'run-1',status:'started',search:{...search,queries:[...search.queries,'password=private','mailto test@example.invalid']},
      qa:{status:'pending'},narration:voice,music:{threshold:.038,ratio:8,attack:18,release:360,ducking:true,targetLufs:-14},
    });
    await Promise.all([
      memory.record(tutorial,{runId:'run-1',status:'finished',qa:{status:'pass',codes:['valid-remotion-hash']}}),
      createLearnerAgent({file}).record(second,{runId:'run-2',status:'failed',failures:['visual-no-match']}),
    ]);
    const raw=await readFile(file,'utf8');
    assert.equal(raw.includes('private'),false);
    assert.equal(raw.includes('test@example'),false);
    const {runs}=JSON.parse(raw);
    assert.equal(runs.length,2);
    const finished=runs.find(run=>run.runId==='run-1');
    assert.equal(finished.qa.status,'pass');
    assert.deepEqual(finished.music,{threshold:.038,ratio:8,attack:18,release:360,bedGainDb:null,targetLufs:-14,ducking:true});
    assert.deepEqual(finished.narration.sceneTimings,[{voiceDurationMs:4000,wordCount:10}]);
    assert.equal(finished.narration.wordsPerMinute,150);
    assert.equal(finished.search.attempted,4);
    assert.equal(finished.search.hitRate,.5);
    assert.equal(finished.search.failRate,.5);
    assert.equal(finished.search.unavailable,1);
  });
});

test('ranks verified query patterns and technical-QA voice outcomes within a route, category and format', async()=>{
  await withStore(async file=>{
    const learner=createLearnerAgent({file});
    await learner.record(tutorial,{runId:'a',status:'finished',search,narration:voice,qa:{status:'pass'}});
    await learner.record(tutorial,{runId:'b',status:'failed',failures:['provider-unavailable','visual-no-match','tts-unavailable'],
      narration:{...voice,rate:18},qa:{status:'fail'}});
    const plan=await createLearnerAgent({file}).recommend(second);
    assert.equal(plan.category,'tutorial');
    assert.equal(plan.queries[0],'ceramic mug documentary photograph');
    assert.ok(plan.queries.includes(second.visualQueries[0]));
    assert.ok(!plan.queries.some(query=>query.includes('sunrise')));
    assert.deepEqual(plan.voice,{provider:'edge-tts',voiceName:'en-US-EmmaMultilingualNeural',rate:5});
    assert.deepEqual(plan.recoveries,['asset-retry','query-simplification','tts-switch']);
    for(const other of [{...second,prompt:'Tell a comedy story about a ceramic mug'},
      {...second,productionMode:'wildlife_youtube'},{...second,format:'long'}]) {
      const unrelated=await learner.recommend(other);
      assert.deepEqual(unrelated.queries,second.visualQueries);
      assert.equal(unrelated.voice,null);
    }
    assert.equal(plan.recoveryQueries[0],'ceramic mug');
  });
});

test('preserves corrupt memory before recording a fresh history',async()=>{
  await withStore(async (file,dir)=>{
    const broken='{invalid-json';
    await writeFile(file,broken);
    const memory=createLearnerAgent({file});
    assert.equal((await memory.recommend(tutorial)).voice,null);
    await memory.record(tutorial,{runId:'new-attempt',status:'started'});
    const archives=(await readdir(dir)).filter(name=>name.startsWith('studio-memory.json.corrupt-'));
    assert.equal(archives.length,1);
    assert.equal(await readFile(join(dir,archives[0]),'utf8'),broken);
    assert.equal(JSON.parse(await readFile(file,'utf8')).runs.length,1);
    assert.equal(classifyLearnerFailure({code:'SOURCE_MATCH_UNAVAILABLE',message:'No verified photograph.'}),'visual-no-match');
    assert.equal(classifyLearnerFailure({code:'SOURCE_MATCH_UNAVAILABLE',message:'No verified bird recording.'}),'source-audio-no-match');
  });
});

test('learns from verified HD footage and QA-passing transitions',async()=>{
  await withStore(async file=>{
    const learner=createLearnerAgent({file});
    const evidence={search:{discovery:[
      {query:'sunrise footage',kind:'clip',provider:'Commons',state:'searched',verifiedMatches:1,hdMatches:1},
      {query:'sunrise video',kind:'clip',provider:'Commons',state:'searched',verifiedMatches:0,hdMatches:0,lowResolutionRejected:3},
    ]},transitions:['cut','cross-dissolve'],qa:{status:'pass'}};
    const first=await learner.record(tutorial,{runId:'first',...evidence});
    assert.equal(first.search.hdClipMatches,1);
    assert.equal(first.search.lowResolutionRejections,3);
    assert.equal((await learner.recommend(second)).transition,null);
    await learner.record(tutorial,{runId:'second',...evidence});
    const suggestion=await createLearnerAgent({file}).recommend(second);
    assert.ok(suggestion.queries.includes('ceramic mug footage'));
    assert.ok(!suggestion.queries.includes('ceramic mug video'));
    assert.equal(suggestion.transition,'cross-dissolve');
  });
});
