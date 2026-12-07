import assert from 'node:assert/strict';
import test from 'node:test';
import {broadcastRenderChunks,broadcastSceneSpans} from '../src/video/broadcast-scenes.mjs';
import {framesPerSecond} from '../src/lib/scene-timing.mjs';

test('saved landscape frame rate selects 30 without changing legacy exports, Shorts or field projects',()=>{
  const long={format:'long',productionMode:'universal_studio'};
  assert.equal(framesPerSecond({...long,frameRate:30}),30);
  assert.equal(framesPerSecond({...long,frameRate:60}),60);
  assert.equal(framesPerSecond(long),60);
  assert.equal(framesPerSecond({...long,format:'short',frameRate:30}),60);
  assert.equal(framesPerSecond({...long,productionMode:'wildlife_youtube',frameRate:60}),30);
});

test('long broadcast cuts on measured chapter boundaries without duplicating a frame',()=>{
  const scenes=[{chapterId:'a',chapterTitle:'Early life'},{chapterId:'a'},{chapterId:'b',chapterTitle:'Public service'}];
  const timings=[{startFrame:0,endFrame:2510},{startFrame:2510,endFrame:5071},{startFrame:5071,endFrame:10981}];
  assert.deepEqual(broadcastRenderChunks(scenes,timings,10981,60),[
    {start:0,end:5071,chapter:'a',title:'Early life'},
    {start:5071,end:10981,chapter:'b',title:'Public service'},
  ]);
  assert.deepEqual(broadcastRenderChunks(scenes,undefined,10800,60),[]);
});

test('long legacy plans are bounded even when a scene exceeds one full chunk',()=>{
  const chunks=broadcastRenderChunks([{heading:'One long scene'}],undefined,36070,60);
  assert.deepEqual(chunks.map(({start,end})=>[start,end]),[[0,10800],[10800,21600],[21600,32400],[32400,36070]]);
});

test('span validation rejects gap or overlap in supplied narration timing',()=>{
  const scenes=[{heading:'Introduction'},{heading:'Second scene'}];
  assert.throws(()=>broadcastSceneSpans(scenes,[{startFrame:0,endFrame:40},{startFrame:45,endFrame:80}],80),/gap, overlap/);
  assert.throws(()=>broadcastSceneSpans(scenes,[{startFrame:0,endFrame:40},{startFrame:39,endFrame:80}],80),/gap, overlap/);
  assert.throws(()=>broadcastSceneSpans(scenes,[{startFrame:0,endFrame:40},{startFrame:40,endFrame:79}],80),/exact video duration/);
});
