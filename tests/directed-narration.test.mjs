import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {inspectSpeechPcm,localNarrationRuntime,synthesizeDirectedNarration} from '../src/lib/universal-audio.mjs';

test('a local directed take has verified audio and ordered phoneme boundaries for the whole script',{
  skip:localNarrationRuntime()?false:'Optional local Kokoro ONNX runtime is unavailable',timeout:90000,
},async()=>{
  const work=await mkdtemp(join(tmpdir(),'wws-directed-voice-'));
  try {
    const lines=[{text:'Same paper. One drops, and one glides.'},{text:'Watch how the wings settle.'}];
    const voice={kokoro:'af_heart',rate:0};
    const directed=await synthesizeDirectedNarration(lines,work,voice,10000);
    assert.equal(directed.voiceProvider,'kokoro');
    assert.equal(directed.spans.length,lines.length);
    const [first,second]=directed.spans;
    assert.ok(first.endSample>first.startSample&&second.startSample>=first.endSample&&second.endSample>second.startSample);
    assert.ok((second.startSample-first.endSample)/directed.sampleRate<.6);
    const pcm=await readFile(directed.take.pcm);
    assert.equal(inspectSpeechPcm(pcm).durationMs,directed.take.durationMs);
    assert.ok(second.endSample*4<=pcm.length);
    const rejected=await synthesizeDirectedNarration(lines,work,voice,1200);
    assert.equal(rejected.take,undefined);
    assert.match(rejected.reason,/exceeded the selected runtime/);
  } finally {
    await rm(work,{recursive:true,force:true});
  }
});
