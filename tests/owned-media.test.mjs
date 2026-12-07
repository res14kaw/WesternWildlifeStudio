import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {binaries,createMix,probe,run} from '../src/lib/media.mjs';
import {createOwnedMediaLibrary,normalizeMixSettings} from '../src/lib/owned-media.mjs';
import {createCreativeAudio} from '../src/lib/creative-audio.mjs';
import {synthesizeNarration} from '../src/lib/universal-audio.mjs';

async function audioFixture(file,frequency) {
  await run(binaries().ffmpeg,['-v','error','-f','lavfi','-i',
    `sine=frequency=${frequency}:sample_rate=48000:duration=4`,'-af','volume=3',file]);
}

test('local media library validates and persists files and reusable brand presets', {timeout:30000}, async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'wws-owned-library-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const library=createOwnedMediaLibrary(root);
  const picture=path.join(root,'Source picture.png');
  const logo=path.join(root,'Small logo.png');
  const video=path.join(root,'Source footage.mp4');
  const audio=path.join(root,'Source audio.wav');
  const broken=path.join(root,'Not a photo.jpg');
  const silence=path.join(root,'Muted.wav');
  const privateData=path.join(root,'Not imported.json');
  await Promise.all([
    sharp({create:{width:1920,height:1080,channels:3,background:'#92c596'}}).png().toFile(picture),
    sharp({create:{width:256,height:256,channels:4,background:'#92c59655'}}).png().toFile(logo),
    run(binaries().ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=duration=1:size=1280x720:rate=15',
      '-c:v','libx264','-preset','ultrafast',video]),
    audioFixture(audio,880),
    run(binaries().ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','3',silence]),
    writeFile(broken,'<!doctype html><p>Access denied</p>'),
    writeFile(privateData,'{"private":"this must never enter the media cache"}'),
  ]);

  const result=await library.importFiles([picture,logo,video,audio,broken,silence,privateData]);
  assert.deepEqual(result.rejected.map(item=>item.name),[path.basename(broken),path.basename(silence),path.basename(privateData)],
    JSON.stringify(result.rejected));
  assert.equal(result.assets.length,4);
  const scene=result.assets.find(asset=>asset.label===path.basename(picture));
  const smallLogo=result.assets.find(asset=>asset.label===path.basename(logo));
  const clip=result.assets.find(asset=>asset.kind==='clip');
  const recording=result.assets.find(asset=>asset.kind==='audio');
  assert.equal(scene.sceneReady,true);
  assert.equal(smallLogo.sceneReady,false);
  assert.equal(clip.sceneReady,true);
  assert.equal(recording.duration,4);
  assert.match(clip.url,/^\/cache\/owned\/[0-9a-f]{64}\.mp4$/);
  assert.ok(!JSON.stringify(result).includes('wws-owned-library-'),'original and cached absolute paths stay private');
  const storedClip=await library.resolve(clip.id);
  assert.equal((await probe(storedClip.path)).streams[0].codec_name,'h264');
  assert.deepEqual((await library.importFiles([picture])).assets,result.assets);

  const {presets}=await library.savePreset({name:'Field Guide',titleText:'Field Notes',accent:'#ecca7d',logoId:smallLogo.id});
  await assert.rejects(library.savePreset({name:'Invalid',logoId:recording.id}),/logo must be a photo/);
  await assert.rejects(library.savePreset({name:'Invalid',accent:'url(evil)'}),/accent color/);
  const reopened=createOwnedMediaLibrary(root);
  assert.equal((await reopened.resolvePreset(presets[0].id)).logo.id,smallLogo.id);
  assert.deepEqual(reopened.snapshot().presets,[{...presets[0],accent:'#ECCA7D'}]);
  await reopened.savePreset({...presets[0],titleText:'Evening field notes'});
  assert.equal((await reopened.resolvePreset(presets[0].id)).titleText,'Evening field notes');
  assert.equal((await reopened.resolveMix({musicAssetId:recording.id,musicDb:-4})).music.kind,'audio');
  await assert.rejects(reopened.resolveMix({ambienceAssetId:scene.id}),/at least 2.2 seconds/);

  const tampered=await readFile(storedClip.path);
  tampered[30]^=1;
  await writeFile(storedClip.path,tampered);
  await assert.rejects(reopened.resolve(clip.id),/changed/);
  assert.equal((await reopened.importFiles([video])).rejected.length,0);
  assert.equal((await reopened.resolve(clip.id)).sha256,clip.id);
});

function energyAt(samples,hertz) {
  let real=0,imaginary=0;
  for(let index=0;index<samples.length/2;index++) {
    const angle=index*2*Math.PI*hertz/48000;
    const sample=samples.readInt16LE(index*2);
    real+=sample*Math.cos(angle);
    imaginary+=sample*Math.sin(angle);
  }
  return real*real+imaginary*imaginary;
}

test('wildlife mix renders distinct imported stems and applies relative gain to the output', {timeout:30000}, async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'wws-owned-mix-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const library=createOwnedMediaLibrary(root);
  const musicFile=path.join(root,'music.wav');
  const windFile=path.join(root,'ambience.wav');
  await Promise.all([audioFixture(musicFile,220),audioFixture(windFile,880)]);
  const report=await library.importFiles([musicFile,windFile]);
  assert.deepEqual(report.rejected,[]);
  const musicAssetId=report.assets.find(item=>item.label==='music.wav').id;
  const ambienceAssetId=report.assets.find(item=>item.label==='ambience.wav').id;
  const project={format:'short',durationSeconds:7};
  const defaultAssets={ambience:{path:windFile,duration:4}};
  async function render(musicDb,ambienceDb) {
    const mixSettings=await library.resolveMix({musicAssetId,ambienceAssetId,musicDb,ambienceDb});
    const result=await createMix(project,defaultAssets,path.join(root,`gain-${musicDb}-${ambienceDb}`),{mixSettings});
    const {stdout}=await run(binaries().ffmpeg,['-v','error','-ss','0.4','-i',result.mixed,'-t','1','-ar','48000','-ac','1','-f','s16le','pipe:1']);
    assert.ok(result.waveform.every(peak=>peak>0));
    assert.equal(Number((await probe(result.mixed)).format.duration),7);
    return energyAt(stdout,220)/energyAt(stdout,880);
  }
  const subdued=await render(-18,4);
  const emphasized=await render(4,-12);
  assert.ok(Number.isFinite(subdued)&&subdued>0);
  assert.ok(Number.isFinite(emphasized)&&emphasized>subdued*10,'gain settings must reach the mixed waveform');
});

test('invalid track IDs and unsafe audio gains do not enter FFmpeg',()=>{
  assert.deepEqual(normalizeMixSettings({voiceDb:2.55}),{
    voiceDb:2.6,musicDb:0,ambienceDb:0,musicAssetId:null,ambienceAssetId:null,
  });
  for(const bad of [NaN,Infinity,'0',12.1,-24.1]) assert.throws(()=>normalizeMixSettings({musicDb:bad}),/Audio gain/);
  assert.throws(()=>normalizeMixSettings({ambienceAssetId:'../../anything'}),/studio library/);
});

test('Universal scene voice replacement verifies speech and reuses identical untouched utterances', {
  timeout:60000,skip:process.platform!=='win32',
},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'wws-owned-dialogue-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const library=createOwnedMediaLibrary(root);
  const fixture=path.join(root,'dialogue-fixture');
  await mkdir(fixture);
  const transcript='This is a short sample of spoken words.';
  const cue={index:0,text:transcript};
  await synthesizeNarration([cue],fixture,{rate:0,pitch:0},{offline:true});
  const tone=path.join(root,'steadytone.wav');
  await audioFixture(tone,880);
  const {assets,rejected}=await library.importFiles([cue.destination,tone]);
  assert.deepEqual(rejected,[]);
  const speech=await library.resolve(assets.find(asset=>asset.label===path.basename(cue.destination)).id);
  const nonSpeech=await library.resolve(assets.find(asset=>asset.label==='steadytone.wav').id);
  const project={productionMode:'universal_studio',format:'short',durationSeconds:10,offline:true,prompt:'A studio microphone'};
  const plan={title:'A studio microphone',style:'explainer',scenes:[
    {sceneId:'first',editorDurationFrames:300,durationSeconds:5,narrationText:'Set the microphone close to you.'},
    {sceneId:'last',editorDurationFrames:300,durationSeconds:5,narrationText:'Begin with a calm speaking voice.'},
  ]};
  const narrationCacheDir=path.join(root,'speech-cache');
  const baseline=await createCreativeAudio(project,plan,path.join(root,'baseline'),{narrationCacheDir});
  const revised=structuredClone(plan);
  revised.scenes[1].narrationText=transcript;
  const changed=await createCreativeAudio(project,revised,path.join(root,'changed'),{narrationCacheDir,
    preferredNarrationProvider:baseline.voiceProvider,ownedNarration:{last:speech}});
  assert.equal(baseline.audioMode,'synthetic-narration-and-score');
  assert.equal(changed.audioMode,'mixed-narration-and-score');
  assert.equal(changed.cachedNarrationCues,1);
  assert.equal(changed.voiceover.verifiedCues,2);
  assert.equal(changed.ownedNarrationSources.length,1);
  assert.equal(changed.ownedNarrationSources[0].sceneId,'last');
  assert.equal(changed.ownedNarrationSources[0].sha256,speech.sha256);
  assert.equal(changed.sceneTimings[1].text,transcript);
  assert.equal(changed.sceneTimings[1].endFrame,600);
  assert.match(changed.sceneTimings[1].timingSource,/owner-recording-estimated|whisper-word-alignment/);
  assert.deepEqual(changed.sceneTimings[0],baseline.sceneTimings[0]);

  const [before,after]=await Promise.all([readFile(baseline.voiceover.file),readFile(changed.voiceover.file)]);
  const midpoint=44+5*48000*2;
  assert.deepEqual(after.subarray(44,midpoint),before.subarray(44,midpoint));
  assert.notDeepEqual(after.subarray(midpoint),before.subarray(midpoint));
  await assert.rejects(createCreativeAudio(project,revised,path.join(root,'invalid'),{
    narrationCacheDir,ownedNarration:{last:nonSpeech},
  }),/steady tone/);
  await assert.rejects(createCreativeAudio(project,revised,path.join(root,'overflow'),{
    narrationCacheDir,ownedNarration:{last:{...speech,duration:5}},
  }),/exceeds the available cut/);
  const muted=structuredClone(revised);
  muted.scenes[1].narrationText='';
  await assert.rejects(createCreativeAudio(project,muted,path.join(root,'no-transcript'),{
    narrationCacheDir,ownedNarration:{last:speech},
  }),/Save the narration transcript/);
});
