import assert from 'node:assert/strict';
import test from 'node:test';
import {displayPeaks,waveformDurationFor} from '../src/video/waveform.mjs';

test('landscape waveform covers its full 90-second preview',()=>{
  const waveform=[...Array(80).fill(0),...Array(20).fill(1)];
  const duration=waveformDurationFor({}, {durationSeconds:900},90);
  assert.equal(duration,90);
  const peaks=displayPeaks(waveform,Math.min(1,90/duration));
  assert.ok(peaks.slice(-10).every(peak=>peak===1),'the final audible section must appear near the end of the scrubber');
});

test('waveform duration respects explicit metadata and validates legacy values',()=>{
  assert.equal(waveformDurationFor({waveformDurationSeconds:120},{durationSeconds:900},90),120);
  assert.equal(waveformDurationFor({waveformDurationSeconds:0},{durationSeconds:42},42),42);
  assert.equal(waveformDurationFor({waveformDurationSeconds:'invalid'},{durationSeconds:1200},90),90);
  assert.equal(waveformDurationFor({}, {},42),42);
  assert.deepEqual(displayPeaks([],1),[]);
});
