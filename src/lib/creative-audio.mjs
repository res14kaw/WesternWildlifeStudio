import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {balanceProgram, binaries, measure, probe, run} from './media.mjs';

const execute = promisify(execFile);
const rate = 24000;
const scoreChords = [[0, 4, 7], [-3, 0, 4], [-5, 0, 3], [-5, -1, 2]];
const tau = Math.PI * 2;
const ffargs = ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-y', '-threads', '2'];

function waveHeader(dataLength) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(dataLength + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataLength, 40);
  return header;
}

function envelope(position, length, attack, release) {
  return Math.max(0, Math.min(1, position / attack, (length - position) / release));
}

async function writeScore(plan, destination) {
  const seed = createHash('sha256').update(String(plan.title ?? '') + '|' + String(plan.style ?? '')).digest();
  const root = 48 + seed[0] % 7;
  const beat = 60 / (70 + seed[1] % 17);
  const barFrames = Math.round(beat * 4 * rate);
  const totalFrames = barFrames * scoreChords.length;
  const data = Buffer.alloc(totalFrames * 4);
  const chordTones = scoreChords.map(chord => chord.map(interval => tau * 440 * 2 ** ((root + interval - 69) / 12)));
  const noteOrder = [0, 2, 1, 2, 0, 1, 2, 1].map((index, position) => (index + (seed[position + 2] % 4 === 0 ? 1 : 0)) % 3);
  const stereoSpread = [-0.23, 0.18, 0.31];

  for (let frame = 0; frame < totalFrames; frame++) {
    const chord = chordTones[Math.floor(frame / barFrames)];
    const local = frame % barFrames / rate;
    const barSeconds = barFrames / rate;
    const softEnvelope = envelope(local, barSeconds, 0.34, 0.62);
    let left = 0;
    let right = 0;
    for (let voice = 0; voice < chord.length; voice++) {
      const angle = chord[voice] * local;
      const value = (Math.sin(angle) + Math.sin(angle * 2) * 0.15) * softEnvelope * 0.114;
      left += value * (1 - stereoSpread[voice]);
      right += value * (1 + stereoSpread[voice]);
    }
    const subdivision = Math.min(noteOrder.length - 1, Math.floor(local / (beat / 2)));
    const pluckTime = local - subdivision * beat / 2;
    const pluckAngle = chord[noteOrder[subdivision]] * pluckTime * 2;
    const pluck = (Math.sin(pluckAngle) + Math.sin(pluckAngle * 3) * 0.12)
      * Math.exp(-7 * pluckTime) * envelope(pluckTime, beat / 2, 0.026, 0.11) * 0.16;
    left += pluck * 0.81;
    right += pluck;
    data.writeInt16LE(Math.round(left * 32767), frame * 4);
    data.writeInt16LE(Math.round(right * 32767), frame * 4 + 2);
  }

  await writeFile(destination, Buffer.concat([waveHeader(data.length), data]));
  return totalFrames / rate;
}

const speechCommand = Buffer.from([
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()',
  'try {',
  "  $voice = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1",
  "  if (-not $voice) { throw 'No enabled English voice.' }",
  '  $synth.SelectVoice($voice.VoiceInfo.Name)',
  '  $synth.Rate = 0',
  '  $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:WWS_CREATIVE_NARRATION_MANIFEST | ConvertFrom-Json',
  '  foreach ($cue in $manifest) {',
  '    $synth.SetOutputToWaveFile($cue.destination)',
  '    $synth.Speak([string]$cue.text)',
  '    $synth.SetOutputToNull()',
  '  }',
  '  $voice.VoiceInfo.Name',
  '} finally { $synth.Dispose() }',
].join('\n'), 'utf16le').toString('base64');

async function createNarration(project, plan, work, duration) {
  const useVoice = plan.narration !== false && !/\b(?:no (?:narration|voice(?:over)?|speech|talking)|music only|instrumental only)\b/i.test(project.prompt ?? '');
  if (!useVoice || process.platform !== 'win32' || !process.env.SystemRoot || !Array.isArray(plan.scenes) || !plan.scenes.length) {
    return {cues: []};
  }

  const videoWindow = project.format === 'long' ? Math.min(90, duration) : duration;
  const sceneCount = plan.scenes.length;
  const sceneSeconds = videoWindow / sceneCount;
  const lead = Math.min(0.35, sceneSeconds * 0.1);
  const maxCueDuration = sceneSeconds - lead - Math.min(0.35, sceneSeconds * 0.1);
  const preferredWordBudget = Math.floor(maxCueDuration * 2.3);
  if (sceneCount > 20 || preferredWordBudget < 3) return {cues: []};

  const cues = plan.scenes.flatMap((scene, index) => {
    const caption = typeof scene.narration === 'string' ? scene.narration : scene.caption;
    const words = String(caption ?? '').trim().split(/\s+/u);
    const text = words.length <= preferredWordBudget ? words.join(' ') : String(scene.heading ?? '').trim();
    if (!text || text.length > 500) return [];
    return [{text, destination: path.join(work, 'narration-' + index + '.wav'), offset: index * sceneSeconds + lead}];
  });
  if (!cues.length) return {cues: []};

  try {
    const manifest = path.join(work, 'narration-input.json');
    await writeFile(manifest, JSON.stringify(cues), 'utf8');
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const {stdout} = await execute(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', speechCommand], {
      env: {...process.env, WWS_CREATIVE_NARRATION_MANIFEST: manifest},
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 32 * 1024,
    });
    const measured = await Promise.all(cues.map(async cue => {
      const speechDuration = Number((await probe(cue.destination)).format?.duration);
      if (!Number.isFinite(speechDuration) || speechDuration < 0.12 || speechDuration > maxCueDuration * 1.25) return null;
      return {...cue, tempo: Math.max(1, speechDuration / maxCueDuration)};
    }));
    return {cues: measured.filter(Boolean), voiceName: stdout.trim()};
  } catch {
    // A generated instrumental score is available even if the local voice cannot run.
    return {cues: []};
  }
}

async function mixScore(score, scoreSeconds, narration, duration, work) {
  const {cues} = narration;
  const {ffmpeg} = binaries();
  const inputArgs = ['-stream_loop', String(Math.ceil(duration / scoreSeconds) - 1), '-i', score];
  const fade = Math.min(0.35, duration * 0.1);
  const filters = [
    '[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=' + duration
      + ',volume=' + (cues.length ? '-14dB' : '0dB')
      + ',afade=t=in:d=' + fade + ',afade=t=out:st=' + (duration - fade) + ':d=' + fade + '[score]',
  ];
  for (const [index, cue] of cues.entries()) {
    inputArgs.push('-i', cue.destination);
    filters.push('[' + (index + 1) + ':a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=80,lowpass=f=9500'
      + ',atempo=' + cue.tempo.toFixed(4)
      + ',acompressor=threshold=0.1:ratio=3:attack=5:release=100:makeup=1.4'
      + ',adelay=' + Math.round(cue.offset * 1000) + ':all=1[voice' + index + ']');
  }
  const labels = '[score]' + cues.map((_, index) => '[voice' + index + ']').join('');
  const mix = cues.length ? 'amix=inputs=' + (cues.length + 1) + ':normalize=0:duration=first,' : '';
  filters.push(labels + mix + 'alimiter=limit=0.78:level=disabled[out]');
  const raw = path.join(work, 'creative-raw.flac');
  await run(ffmpeg, [...ffargs, '-abort_on', 'empty_output', ...inputArgs, '-filter_complex_threads', '2',
    '-filter_complex', filters.join(';'), '-map', '[out]', '-t', String(duration), '-c:a', 'flac', raw]);

  const levels = await measure(raw);
  if (!Number.isFinite(Number(levels.input_i))) throw new Error('The generated soundtrack could not be measured.');
  const normalized = path.join(work, 'creative-mix.flac');
  // Preserve headroom for overshoots when the mastered PCM is encoded to AAC.
  const normalization = 'loudnorm=I=-14:TP=-3.5:LRA=11:linear=true:measured_I=' + levels.input_i
    + ':measured_TP=' + levels.input_tp + ':measured_LRA=' + levels.input_lra
    + ':measured_thresh=' + levels.input_thresh + ':offset=' + levels.target_offset;
  await run(ffmpeg, [...ffargs, '-i', raw, '-af', normalization, '-ar', '48000', '-ac', '2', '-c:a', 'flac', normalized]);
  return balanceProgram(normalized, work);
}

export async function createCreativeAudio(project, plan, work) {
  const duration = Number(project.durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) throw new Error('The soundtrack requires a valid video duration.');
  await mkdir(work, {recursive: true});
  const score = path.join(work, 'generated-score.wav');
  const [scoreLength, narration] = await Promise.all([
    writeScore(plan, score),
    createNarration(project, plan, work, duration),
  ]);
  const mixed = await mixScore(score, scoreLength, narration, duration, work);
  const preview = path.join(work, 'creative-preview.m4a');
  const waveformDurationSeconds = Math.min(90, duration);
  const {ffmpeg} = binaries();
  await run(ffmpeg, [...ffargs, '-i', mixed, '-t', String(waveformDurationSeconds),
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', preview]);
  const data = (await run(ffmpeg, [...ffargs, '-i', preview, '-ar', '3600', '-ac', '1', '-f', 's16le', 'pipe:1'])).stdout;
  const samples = data.length / 2;
  const waveform = Array.from({length: 224}, (_, index) => {
    let peak = 0;
    const from = Math.floor(index * samples / 224);
    const to = Math.floor((index + 1) * samples / 224);
    for (let sample = from; sample < to; sample++) peak = Math.max(peak, Math.abs(data.readInt16LE(sample * 2)));
    return Number((peak / 32768).toFixed(4));
  });
  const hasNarration = narration.cues.length > 0;
  return {mixed, preview, waveform, waveformDurationSeconds,
    audioMode: hasNarration ? 'synthetic-narration-and-score' : 'generated-score',
    ...(hasNarration ? {voiceName: narration.voiceName} : {}),
  };
}
