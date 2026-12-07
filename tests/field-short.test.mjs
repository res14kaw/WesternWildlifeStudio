import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fieldShortCue,fieldShortCuts,planFieldShort} from '../src/lib/field-short.mjs';
import {binaries,createMix,probe,run} from '../src/lib/media.mjs';

const sourceSha256='a'.repeat(64);
const species={scientific:'Archilochus colubris',common:'Ruby-throated Hummingbird'};
const project={productionMode:'wildlife_youtube',format:'short',durationSeconds:9,species};
const cue={scientificName:species.scientific,sourceSha256,startSeconds:.1,durationSeconds:1.05,firstCallSeconds:.45,
  clue:'Listen for the opening phrase.',clueSource:'https://example.com/recording'};
const asset={sha256:sourceSha256,source:'https://example.com/recording',license:'CC0 1.0',credit:'Fixture',fieldCue:cue};

test('sound-first formatting requires an annotated, licensed recording with exact species and hash',()=>{
  assert.equal(fieldShortCue(project,asset),cue);
  assert.equal(fieldShortCue({...project,productionMode:undefined},asset),null);
  assert.equal(fieldShortCue({...project,format:'long'},asset),null);
  assert.equal(fieldShortCue({...project,species:{scientific:'Another species'}},asset),null);
  assert.equal(fieldShortCue(project,{...asset,license:'CC BY-NC 4.0'}),null);
  assert.equal(fieldShortCue(project,{...asset,fieldCue:{...cue,sourceSha256:'b'.repeat(64)}}),null);
  assert.equal(fieldShortCue(project,{...asset,fieldCue:{...cue,firstCallSeconds:1.6}}),null);
  assert.equal(fieldShortCue(project,{...asset,fieldCue:{...cue,otherCalls:[[2,1.5]]}}),null);
});

test('preserves annotated opening and repeat windows rather than truncating a call for length',()=>{
  const full=planFieldShort(cue,5.2,9);
  assert.equal(full.copies,2);
  assert.ok(Math.abs(full.callOnsetSeconds-.35)<.001);
  assert.deepEqual(fieldShortCuts(9,{callDurationSeconds:1.05,replayAtSeconds:full.replayAtSeconds}).map(value=>Math.round(value*100)/100),[0,3.78,4.88,9]);
  assert.throws(()=>planFieldShort(cue,5.2,5.5),/cuts through an annotated call/i);
  assert.throws(()=>planFieldShort(cue,1,9),/does not fit/);
  assert.throws(()=>planFieldShort({...cue,otherCalls:[[3,6]]},5.2,9),/ends outside/);
});

test('renders the full source-only program with a complete opening, replay, and clean duration',{timeout:30000},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'wws-field-short-'));
  try {
    const ffmpeg=binaries().ffmpeg;
    const call=path.join(dir,'recording.wav');
    const unrelated=path.join(dir,'other.wav');
    await run(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=1100:duration=5.2','-c:a','pcm_s16le',call]);
    await run(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=190:duration=5.2','-c:a','pcm_s16le',unrelated]);
    const hash=createHash('sha256').update(await readFile(call)).digest('hex');
    const mix=await createMix(project,{call:{...asset,sha256:hash,path:call,fieldCue:{...cue,sourceSha256:hash}},
      ambience:{path:unrelated,duration:5.2}},dir);
    const info=await probe(mix.preview);
    assert.ok(Math.abs(Number(info.format.duration)-project.durationSeconds)<.03);
    assert.ok(mix.waveform.every(peak=>peak>.03));
    assert.equal(mix.fieldShort.mode,'source-only');
    assert.equal(mix.fieldShort.sourceSha256,hash);
    assert.ok(mix.fieldShort.replayAtSeconds>4.85&&mix.fieldShort.replayAtSeconds<4.9);
    const {stdout}=await run(ffmpeg,['-v','error','-i',mix.preview,'-t','1','-ar','8000','-ac','1','-f','s16le','pipe:1']);
    const tonePower=frequency=>{
      let real=0,imaginary=0;
      for(let offset=800;offset<stdout.length;offset+=2) {
        const angle=2*Math.PI*frequency*offset/16000;
        const sample=stdout.readInt16LE(offset);
        real+=sample*Math.cos(angle);
        imaginary+=sample*Math.sin(angle);
      }
      return Math.hypot(real,imaginary);
    };
    assert.ok(tonePower(1100)>tonePower(190)*30,'The unrelated ambience must stay out of the Short.');
    await assert.rejects(createMix(project,{call:{...asset,path:call}},dir),/recording has changed/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
