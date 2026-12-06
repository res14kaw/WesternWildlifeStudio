import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createCreativeAudio} from '../src/lib/creative-audio.mjs';
import {binaries, measure, probe, run} from '../src/lib/media.mjs';

test('creative soundtrack stays within the render limits after AAC encoding', {timeout: 60000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wws-creative-audio-test-'));
  try {
    const project = {format: 'short', durationSeconds: 30, prompt: 'Explain how one fold changes a paper airplane'};
    const plan = {title: 'The Paper Airplane Center Line', style: 'explanatory', scenes: [
      {heading: 'Find the center', caption: 'Fold a sheet of paper lengthwise and make a sharp crease.'},
      {heading: 'Match the corners', caption: 'Open the paper, then bring both upper corners to the crease.'},
      {heading: 'Test the wings', caption: 'Fold both wings to the same height and give the plane one gentle throw.'},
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
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});
