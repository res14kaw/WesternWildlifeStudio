import assert from 'node:assert/strict';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createCreativeAudio} from '../src/lib/creative-audio.mjs';
import {binaries, measure, probe, run} from '../src/lib/media.mjs';
import {buildSceneTimings} from '../src/lib/scene-timing.mjs';
import {captionWords,planNarrationTimeline} from '../src/lib/broadcast-timing.mjs';
import {inspectSpeechPcm,localNarrationRuntime} from '../src/lib/universal-audio.mjs';

test('measured narration determines contiguous frame boundaries and retains a gap before the next scene', () => {
  const marks=[{text:'Hello',startMs:110,endMs:370}];
  const timings=buildSceneTimings(5, [{durationMs:700,text:'Hello',words:marks},{durationMs:1900,text:'Second scene'}]);
  assert.equal(timings[0].startFrame,0);
  assert.equal(timings[0].endFrame,timings[1].startFrame);
  assert.equal(timings[1].endFrame,150);
  assert.ok(timings[0].endFrame-timings[0].startFrame < timings[1].endFrame-timings[1].startFrame);
  assert.equal(timings[0].voiceDurationMs,700);
  assert.deepEqual(timings[0].words,marks);
  for (const timing of timings) {
    assert.ok(timing.voiceStartMs+timing.voiceDurationMs < timing.endFrame*1000/30);
  }
});

test('broadcast slots preserve exact 60fps cuts, including a visual-only beat', () => {
  const project={productionMode:'universal_studio',format:'short',durationSeconds:30};
  const scenes=[4,4,4,4,4,5,5].map(durationSeconds=>({durationSeconds}));
  const timeline=planNarrationTimeline(project,scenes,60);
  const timings=timeline.build(scenes.map((_,index)=>index===0?
    {text:'One word',durationMs:1450,timingSource:'edge-word-boundary'}:{text:''}));
  assert.equal(timings[0].voiceStartMs,75);
  assert.equal(timings[0].timingSource,'edge-word-boundary');
  assert.equal(timings[2].voiceStartMs,null);
  assert.equal(timings[2].timingSource,'none');
  assert.equal(timings.at(-1).endFrame,1800);
  assert.ok(timings.every((slot,index)=>index===0||slot.startFrame===timings[index-1].endFrame));
  assert.throws(()=>planNarrationTimeline(project,[{durationSeconds:30}],60),/3–5 second cuts/);
});

test('measured speech expands a dense beat without moving chapter boundaries',()=>{
  const project={productionMode:'universal_studio',format:'long',durationSeconds:24};
  const scenes=[6,6,6,6].map((durationSeconds,index)=>({durationSeconds,chapterId:index<2?'a':'b'}));
  const raw=[7740,4900,5320,5610].map(durationMs=>({durationMs}));
  const timeline=planNarrationTimeline(project,scenes,60,raw);
  assert.equal(timeline.slots[1].endFrame,720);
  assert.equal(timeline.slots[2].startFrame,720);
  assert.equal(timeline.slots[3].endFrame,1440);
  assert.ok(timeline.slots[0].endFrame>420 && timeline.slots[0].endFrame<=450);
  assert.ok(Math.max(...raw.map(({durationMs},index)=>durationMs/(timeline.slots[index].budgetMs-34)))<=1.11);
});

test('uses valid source timestamps and identifies missing or non-monotonic boundaries', () => {
  const data=[{text:'Here',startMs:120,endMs:325},{text:'now',startMs:430,endMs:605}];
  assert.deepEqual(captionWords('Here now',data,800),{words:data,aligned:true});
  assert.equal(captionWords('Here now',data,400,2).words[0].startMs,60);
  assert.equal(captionWords('Here now',[...data].reverse(),800).aligned,false);
  assert.equal(captionWords('Here now',[],800).words.at(-1).endMs,800);
});

test('rejects undersized, silent, and recurring sine-wave narration', () => {
  assert.throws(()=>inspectSpeechPcm(Buffer.alloc(5000)),/undersized/);
  const samples=48000;
  const audio=Buffer.alloc(2*samples);
  assert.throws(()=>inspectSpeechPcm(audio),/silent/);
  for(let index=0;index<samples;index++){
    const beat=index%12000;
    const envelope=Math.min(1,beat/480,(12000-beat)/480);
    audio.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*440*index/samples)*envelope),index*2);
  }
  assert.throws(()=>inspectSpeechPcm(audio),/steady tone/);
});

test('missing speech providers prevent a score-only narrated export', {skip:process.platform!=='win32'}, async()=>{
  const work=await mkdtemp(join(tmpdir(),'wws-missing-narration-'));
  const originals={WWS_OFFLINE_TTS:process.env.WWS_OFFLINE_TTS,WWS_TTS_PYTHON:process.env.WWS_TTS_PYTHON,
    WWS_KIDS_RUNTIME:process.env.WWS_KIDS_RUNTIME,SystemRoot:process.env.SystemRoot};
  process.env.WWS_OFFLINE_TTS='1';
  process.env.WWS_TTS_PYTHON=join(work,'unavailable.exe');
  process.env.WWS_KIDS_RUNTIME=join(work,'unavailable-kokoro');
  delete process.env.SystemRoot;
  try{
    const project={productionMode:'universal_studio',format:'short',durationSeconds:5,prompt:'Male Deer'};
    const plan={title:'Male Deer',scenes:[{heading:'A male deer is a buck.',durationSeconds:5}]};
    await assert.rejects(createCreativeAudio(project,plan,work),{code:'NARRATION_UNAVAILABLE'});
    await assert.rejects(stat(join(work,'generated-score.wav')),{code:'ENOENT'});
  }finally{
    for(const [name,value] of Object.entries(originals)){
      if(value===undefined) delete process.env[name];
      else process.env[name]=value;
    }
    await rm(work,{recursive:true,force:true});
  }
});

test('reports oversized spoken lines before TTS instead of cutting the text', async()=>{
  const work=await mkdtemp(join(tmpdir(),'wws-long-spoken-line-'));
  try {
    const project={productionMode:'universal_studio',format:'short',durationSeconds:5};
    const plan={scenes:[{narrationText:'A'.repeat(501),durationSeconds:5}]};
    await assert.rejects(createCreativeAudio(project,plan,work),/scene 1.*500-character limit/);
  } finally {
    await rm(work,{recursive:true,force:true});
  }
});

test('creative soundtrack stays within the render limits after AAC encoding', {timeout: 60000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wws-creative-audio-test-'));
  const previousOffline=process.env.WWS_OFFLINE_TTS;
  process.env.WWS_OFFLINE_TTS='1';
  try {
    const project = {productionMode:'universal_studio',format:'short',durationSeconds:30,
      prompt:'Explain how one fold changes a paper airplane'};
    const plan = {title: 'The Paper Airplane Center Line', style: 'explanatory', scenes: [
      {heading:'Find the center',narrationText:'Fold the sheet lengthwise.',durationSeconds:4,sfxCue:'soft-hit'},
      {heading:'Watch the crease',narrationText:'',caption:'This line guides the next two folds.',durationSeconds:4},
      {heading:'Match the corners',narrationText:'Bring the corners to the crease.',durationSeconds:4,sfxCue:'whoosh'},
      {heading:'Match the wings',narrationText:'',durationSeconds:4},
      {heading:'Test the wings',narrationText:'Give the plane one gentle throw.',durationSeconds:4,sfxCue:'rise'},
      {heading:'Watch the glide',narrationText:'',durationSeconds:5},
      {heading:'Compare the result',narrationText:'',durationSeconds:5},
    ]};
    const audio = await createCreativeAudio(project, plan, directory);
    const encoded = join(directory, 'export-audio.m4a');
    await run(binaries().ffmpeg, ['-v', 'error', '-nostdin', '-i', audio.mixed,
      '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-t', '30', encoded]);
    for (const file of [audio.preview, encoded]) {
      const {format, streams} = await probe(file);
      const {input_i: lufs, input_tp: truePeak} = await measure(file);
      assert.equal(Number(format.duration), 30);
      assert.equal(streams[0].channels, 2);
      assert.equal(Number(streams[0].sample_rate), 48000);
      assert.ok(Math.abs(Number(lufs) + 14) <= 1.3, 'Loudness must suit the existing MP4 quality gate.');
      assert.ok(Number(truePeak) <= -0.7, 'AAC conversion must preserve true-peak headroom.');
    }
    assert.equal(audio.waveform.length, 224);
    assert.ok(audio.waveform.every(peak => peak > 0));
    assert.equal(audio.sceneTimings.length,7);
    assert.equal(audio.sceneTimings.at(-1).endFrame,1800);
    assert.equal(audio.music.originalSfx,0);
    assert.equal(audio.music.profile,'soft-underscore');
    assert.equal(audio.music.bedGainDb,-21);
    assert.equal(audio.music.ducking,true);
    assert.equal(audio.voiceover.verifiedCues,3);
    assert.ok(audio.voiceover.bytes>10000);
    assert.equal((await stat(audio.voiceover.file)).size,audio.voiceover.bytes);
    if(localNarrationRuntime()) {
      assert.equal(audio.voiceProvider,'kokoro');
      assert.deepEqual(audio.voiceFallbacks,[]);
      assert.ok([0,2,4].every(index=>audio.sceneTimings[index].voiceDurationMs>0&&audio.sceneTimings[index].words.length));
    }
    if (process.platform==='win32' && audio.voiceProvider==='windows-sapi') {
      assert.ok([0,2,4].every(index=>audio.sceneTimings[index].voiceDurationMs>0&&audio.sceneTimings[index].words.length));
      assert.equal(audio.sceneTimings[1].voiceStartMs,null);
      assert.equal(audio.sceneTimings[1].timingSource,'none');
      assert.equal(audio.sceneTimings[0].timingSource,'windows-sapi-word-start');
      assert.deepEqual(audio.sceneTimings[0].words.map(word=>word.text),['Fold','the','sheet','lengthwise']);
      assert.ok(audio.sceneTimings[0].words[1].startMs>audio.sceneTimings[0].words[0].startMs);
      assert.ok(audio.sceneTimings[0].words[3].endMs<=audio.sceneTimings[0].voiceDurationMs);
    }
  } finally {
    if(previousOffline===undefined) delete process.env.WWS_OFFLINE_TTS;
    else process.env.WWS_OFFLINE_TTS=previousOffline;
    await rm(directory, {recursive: true, force: true});
  }
});
