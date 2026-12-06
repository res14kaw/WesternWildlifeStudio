import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {binaries, createMix, probe, run} from '../src/lib/media.mjs';

test('createMix produces a nonempty crossfaded bed and repeats it only to the requested duration', {timeout: 30000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wws-audio-mix-test-'));
  try {
    const source = join(directory, 'source.wav');
    await run(binaries().ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=983:sample_rate=44100:duration=4.25', '-af', 'volume=3', source], {timeout: 5000});
    const {mixed, waveform} = await createMix({format: 'short', durationSeconds: 8},
      {ambience: {path: source, duration: 4.25}}, directory);
    const bedPath = join(directory, 'ambience-loop.wav');
    const bed = await probe(bedPath);
    const final = await probe(mixed);
    assert.equal(Number(bed.format.duration), 3.4);
    assert.equal(Number(final.format.duration), 8);
    assert.ok(waveform.every(peak => peak > 0));
    const {stdout: samples} = await run(binaries().ffmpeg, ['-nostdin', '-v', 'error', '-i', bedPath,
      '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], {timeout: 5000});
    const seamJump = Math.abs(samples.readInt16LE(0) - samples.readInt16LE(samples.length - 2));
    assert.ok(seamJump < 1500, 'the loop boundary must not introduce an abrupt jump');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('a wildlife preview keeps synchronized audio beyond the former 90-second limit', {timeout: 45000}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'wws-long-audio-mix-test-'));
  try {
    const source=join(directory,'source.wav');
    await run(binaries().ffmpeg,['-nostdin','-v','error','-f','lavfi','-i',
      'sine=frequency=983:sample_rate=44100:duration=4.25','-af','volume=3',source]);
    const {preview,waveform,waveformDurationSeconds}=await createMix({format:'long',durationSeconds:96},
      {ambience:{path:source,duration:4.25}},directory);
    const output=await probe(preview);
    assert.equal(Number(output.format.duration),96);
    assert.equal(waveformDurationSeconds,96);
    assert.ok(waveform.slice(-10).every(peak=>peak>0));
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});
