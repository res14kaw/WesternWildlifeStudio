import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {balanceProgram, binaries, measure, probe, run} from './media.mjs';
import {buildSceneTimings, narrationBudgetMs, sceneWindow} from './scene-timing.mjs';

const execute = promisify(execFile);
const rate = 24000;
const scoreChords = [[0, 4, 7], [-3, 0, 4], [-5, 0, 3], [-5, -1, 2]];
const tau = Math.PI * 2;
const ffargs = ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-y', '-threads', '2'];
const ducking = Object.freeze({threshold:.038,ratio:8,attack:18,release:360,bedGainDb:-9,targetLufs:-14});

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
  "  $voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' }",
  "  $voice = $voices | Where-Object { $_.VoiceInfo.Name -eq $env:WWS_CREATIVE_VOICE } | Select-Object -First 1",
  '  if (-not $voice) { $voice = $voices | Select-Object -First 1 }',
  "  if (-not $voice) { throw 'No enabled English voice.' }",
  '  $synth.SelectVoice($voice.VoiceInfo.Name)',
  '  $synth.Rate = [int]$env:WWS_CREATIVE_RATE',
  '  $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:WWS_CREATIVE_NARRATION_MANIFEST | ConvertFrom-Json',
  '  foreach ($cue in $manifest) {',
  '    $synth.SetOutputToWaveFile($cue.destination)',
  '    $synth.Speak([string]$cue.text)',
  '    $synth.SetOutputToNull()',
  '  }',
  '  $voice.VoiceInfo.Name',
  '} finally { $synth.Dispose() }',
].join('\n'), 'utf16le').toString('base64');

async function edgeSpeech(cues, work, preset) {
  const venv = path.join(process.cwd(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const python = process.env.WWS_TTS_PYTHON || (existsSync(venv) ? venv :
    (process.env.WWS_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')));
  const learnedVoice=preset.provider==='edge-tts'&&/^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/.test(preset.voiceName)?preset.voiceName:'';
  const voice = process.env.WWS_EDGE_VOICE || learnedVoice || 'en-US-EmmaMultilingualNeural';
  const manifest = path.join(work, 'edge-narration.json');
  await writeFile(manifest, JSON.stringify({voice,rate:preset.rate,scenes:cues.map(({text}) => text)}), 'utf8');
  try {
    const {stdout} = await execute(python, [path.join(process.cwd(), 'scripts/edge_narration.py'), manifest], {
      windowsHide:true, timeout:26000, maxBuffer:128 * 1024,
    });
    const marks = JSON.parse(stdout);
    if (!Array.isArray(marks) || marks.length !== cues.length) return null;
    const ffmpeg = binaries().ffmpeg;
    for (const [index, cue] of cues.entries()) {
      await run(ffmpeg, [...ffargs, '-i', path.join(work, 'edge-' + index + '.mp3'), '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', cue.destination], {timeout:12000});
      cue.words = marks[index];
    }
    return {voiceName:voice,voiceProvider:'edge-tts',rate:preset.rate};
  } catch {
    return null;
  }
}

async function offlineSpeech(cues, work, preset) {
  for (const cue of cues) delete cue.words;
  try {
    if (process.platform !== 'win32') {
      for (const cue of cues) {
        await execute('espeak-ng', ['-s',String(Math.round(175*(1+preset.rate/100))),'-w',cue.destination,'--',cue.text], {timeout:10000});
      }
      return {voiceName:'eSpeak NG',voiceProvider:'espeak-ng',rate:preset.rate};
    }
    if (!process.env.SystemRoot) return null;
    const manifest = path.join(work, 'narration-input.json');
    await writeFile(manifest, JSON.stringify(cues), 'utf8');
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const {stdout} = await execute(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', speechCommand], {
      env: {...process.env,WWS_CREATIVE_NARRATION_MANIFEST:manifest,WWS_CREATIVE_VOICE:String(preset.voiceName||''),
        WWS_CREATIVE_RATE:String(Math.round(preset.rate/10))},
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 32 * 1024,
    });
    return {voiceName:stdout.trim(),voiceProvider:'windows-sapi',rate:Math.round(preset.rate/10)*10};
  } catch {
    return null;
  }
}

async function milliseconds(file) {
  const {format} = await probe(file);
  const durationMs = Math.round(Number(format.duration) * 1000);
  if (!Number.isFinite(durationMs) || durationMs < 120) throw new Error('The speech provider returned an empty scene.');
  return durationMs;
}

function wordTimings(cue, oldMs) {
  if (Array.isArray(cue.words) && cue.words.length) {
    const ratio = cue.durationMs / oldMs;
    return cue.words.map(({text,startMs,endMs}) => ({
      text, startMs:Math.min(cue.durationMs,Math.round(startMs * ratio)),
      endMs:Math.min(cue.durationMs,Math.round(endMs * ratio)),
    }));
  }
  const words = cue.text.split(/\s+/u);
  const total = words.reduce((sum, word) => sum + word.length + 1, 0);
  let units = 0;
  return words.map(text => {
    const startMs = Math.round(units * cue.durationMs / total);
    units += text.length + 1;
    return {text,startMs,endMs:Math.round(units * cue.durationMs / total)};
  });
}

async function createNarration(project, plan, work, voice) {
  const windowSeconds = sceneWindow(project);
  const cues = plan.scenes.map((scene,index) => ({
    text:String(scene.narration || scene.caption || scene.heading).trim().slice(0,500),
    destination:path.join(work, 'narration-' + index + '.wav'),
  }));
  const useVoice = plan.narration !== false && !/\b(?:no (?:narration|voice(?:over)?|speech|talking)|music only|instrumental only)\b/i.test(project.prompt ?? '');
  const empty = {cues:[],sceneTimings:buildSceneTimings(windowSeconds,cues),failures:[],recoveries:[]};
  if (!useVoice) return empty;
  const preset={...voice,rate:Number.isFinite(voice.rate)?Math.max(-20,Math.min(20,Math.round(voice.rate))):0};
  const offline=process.env.WWS_OFFLINE_TTS==='1';
  const offlineFirst=offline||['windows-sapi','espeak-ng'].includes(preset.provider);
  let provider;
  if (offlineFirst) {
    provider=await offlineSpeech(cues,work,preset);
    if (!provider&&!offline) {
      empty.failures.push('tts-unavailable');
      empty.recoveries.push('switch-tts-provider');
      provider=await edgeSpeech(cues,work,preset);
    }
  } else {
    provider=await edgeSpeech(cues,work,preset);
    if (!provider) {
      empty.failures.push('tts-unavailable');
      empty.recoveries.push('switch-tts-provider');
      provider=await offlineSpeech(cues,work,preset);
    }
  }
  if (!provider) {
    if(!empty.failures.length) empty.failures.push('tts-unavailable');
    return empty;
  }

  const durations = await Promise.all(cues.map(cue => milliseconds(cue.destination)));
  const speechBudget = narrationBudgetMs(windowSeconds, cues.length);
  const tempo = Math.max(1, durations.reduce((sum, durationMs) => sum + durationMs, 0) / speechBudget);
  for (const [index,cue] of cues.entries()) {
    if (tempo > 1) {
      const adjusted = path.join(work, 'paced-' + index + '.wav');
      await run(binaries().ffmpeg, [...ffargs, '-i', cue.destination, '-af', 'atempo=' + tempo.toFixed(6), '-c:a', 'pcm_s16le', adjusted], {timeout:12000});
      cue.destination = adjusted;
    }
    cue.durationMs = await milliseconds(cue.destination);
    cue.words = wordTimings(cue, durations[index]);
  }
  const sceneTimings = buildSceneTimings(windowSeconds, cues);
  for (const [index,cue] of cues.entries()) cue.offset = sceneTimings[index].voiceStartMs;
  return {...empty,...provider,cues,sceneTimings,tempo};
}

async function mixScore(score, scoreSeconds, narration, duration, work) {
  const {cues} = narration;
  const {ffmpeg} = binaries();
  const inputArgs = ['-stream_loop', String(Math.ceil(duration / scoreSeconds) - 1), '-i', score];
  const fade = Math.min(0.35, duration * 0.1);
  const filters = [
    '[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=' + duration
      + ',volume=' + (cues.length ? ducking.bedGainDb : 0) + 'dB'
      + ',afade=t=in:d=' + fade + ',afade=t=out:st=' + (duration - fade) + ':d=' + fade + '[score]',
  ];
  for (const [index, cue] of cues.entries()) {
    inputArgs.push('-i', cue.destination);
    filters.push('[' + (index + 1) + ':a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=80,lowpass=f=9500'
      + ',acompressor=threshold=0.1:ratio=3:attack=5:release=100:makeup=1.4'
      + ',adelay=' + cue.offset + ':all=1[voice' + index + ']');
  }
  if (cues.length) {
    const voices = cues.map((_, index) => '[voice' + index + ']').join('');
    filters.push(voices + 'amix=inputs=' + cues.length + ':normalize=0:duration=longest,apad,atrim=duration='
      + duration + ',asplit[sidechain][narration]');
    filters.push(`[score][sidechain]sidechaincompress=threshold=${ducking.threshold}:ratio=${ducking.ratio}:attack=${ducking.attack}:release=${ducking.release}[ducked]`);
    filters.push('[ducked][narration]amix=inputs=2:normalize=0:duration=first[program]');
  }
  filters.push((cues.length ? '[program]' : '[score]') + 'alimiter=limit=0.78:level=disabled[out]');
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

export async function createCreativeAudio(project, plan, work, {voice={}} = {}) {
  const duration = Number(project.durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) throw new Error('The soundtrack requires a valid video duration.');
  await mkdir(work, {recursive: true});
  const score = path.join(work, 'generated-score.wav');
  const [scoreLength, narration] = await Promise.all([
    writeScore(plan, score),
    createNarration(project, plan, work, voice),
  ]);
  const mixed = await mixScore(score, scoreLength, narration, duration, work);
  const preview = path.join(work, 'creative-preview.m4a');
  const waveformDurationSeconds = sceneWindow(project);
  const {ffmpeg} = binaries();
  await run(ffmpeg, [...ffargs, '-i', mixed, '-t', String(waveformDurationSeconds),
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', preview]);
  const sampleRate = Math.min(3600, Math.floor(450000 / waveformDurationSeconds));
  const data = (await run(ffmpeg, [...ffargs, '-i', preview, '-ar', String(sampleRate), '-ac', '1', '-f', 's16le', 'pipe:1'])).stdout;
  const samples = data.length / 2;
  const waveform = Array.from({length: 224}, (_, index) => {
    let peak = 0;
    const from = Math.floor(index * samples / 224);
    const to = Math.floor((index + 1) * samples / 224);
    for (let sample = from; sample < to; sample++) peak = Math.max(peak, Math.abs(data.readInt16LE(sample * 2)));
    return Number((peak / 32768).toFixed(4));
  });
  const hasNarration = narration.cues.length > 0;
  return {mixed,preview,waveform,waveformDurationSeconds,sceneTimings:narration.sceneTimings,
    failures:narration.failures,recoveries:narration.recoveries,
    music:{...ducking,bedGainDb:hasNarration?ducking.bedGainDb:0,ducking:hasNarration},
    audioMode: hasNarration ? 'synthetic-narration-and-score' : 'generated-score',
    ...(hasNarration ? {voiceName:narration.voiceName,voiceProvider:narration.voiceProvider,rate:narration.rate,tempo:narration.tempo} : {}),
  };
}
