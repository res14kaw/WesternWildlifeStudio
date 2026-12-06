import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, open, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {balanceProgram, binaries, measure, run} from './media.mjs';
import {captionWords,planNarrationTimeline} from './broadcast-timing.mjs';
import {framesPerSecond} from './scene-timing.mjs';

const execute = promisify(execFile);
const rate = 24000;
const pcmRate = 48000;
const scoreChords = [[0, 4, 7], [-3, 0, 4], [-5, 0, 3], [-5, -1, 2]];
const tau = Math.PI * 2;
const ffargs = ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-y', '-threads', '2'];
const ducking = Object.freeze({threshold:.038,ratio:8,attack:18,release:360,bedGainDb:-9,targetLufs:-14});
const voicePresets = {
  comedy:{edge:'en-US-BrianNeural',kokoro:'am_michael',rate:6,pitch:5},
  story:{edge:'en-US-AvaMultilingualNeural',kokoro:'af_heart',rate:-2,pitch:1},
  documentary:{edge:'en-US-AndrewMultilingualNeural',kokoro:'am_michael',rate:-3,pitch:-3},
  explainer:{edge:'en-US-AndrewMultilingualNeural',kokoro:'af_heart',rate:4,pitch:0},
};

function waveHeader(dataLength, sampleRate=rate, channels=2) {
  const blockAlign=channels*2;
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(dataLength + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataLength, 40);
  return header;
}

function envelope(position, length, attack, release) {
  return Math.max(0, Math.min(1, position / attack, (length - position) / release));
}

async function writeScore(plan, destination, broadcast) {
  const seed = createHash('sha256').update(String(plan.title ?? '') + '|' + String(plan.style ?? '')).digest();
  const root = 48 + seed[0] % 7;
  const mood=broadcast?plan.scenes.find(scene=>scene.musicMood&&scene.musicMood!=='none')?.musicMood:null;
  const moodTempo=/playful|bright|upbeat|comic/.test(mood)?102:/tense|urgent|dramatic/.test(mood)?88:/calm|reflective/.test(mood)?64:70;
  const beat = 60 / (moodTempo + seed[1] % 17);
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

function voicePreset(project,plan,voice) {
  const prompt=[project.prompt,plan.style].join(' ');
  const genre=/\b(?:comedy|funny|humorous|skit|jokes?|laughing)\b/i.test(prompt)?'comedy'
    :plan.fictional?'story':/\b(?:documentary|archive|archival|history)\b/i.test(prompt)?'documentary':'explainer';
  const base=voicePresets[genre];
  const limit=(value,fallback,min,max)=>Number.isFinite(value)?Math.max(min,Math.min(max,Math.round(value))):fallback;
  const neural=['edge-tts','kokoro'].includes(voice.provider);
  return {...base,...voice,rate:limit(neural?voice.rate:undefined,base.rate,-20,20),
    pitch:limit(voice.provider==='edge-tts'?voice.pitch:undefined,base.pitch,-12,12)};
}

function speechPython() {
  const venv=path.join(process.cwd(),'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  return process.env.WWS_TTS_PYTHON||(existsSync(venv)?venv:
    (process.env.WWS_PYTHON||(process.platform==='win32'?'python':'python3')));
}

async function neuralSpeech(cues,work,preset,provider) {
  const edge=provider==='edge-tts';
  const name=edge?'edge':'kokoro';
  const learned=preset.provider===provider&&
    (edge?/^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/:/^[ab][fm]_[a-z]+$/).test(preset.voiceName);
  const voice=edge
    ?process.env.WWS_EDGE_VOICE||(learned?preset.voiceName:preset.edge)
    :process.env.WWS_KOKORO_VOICE||(learned?preset.voiceName:preset.kokoro);
  const manifest=path.join(work,name+'-narration.json');
  await writeFile(manifest,JSON.stringify({voice,rate:preset.rate,pitch:preset.pitch,scenes:cues.map(({text})=>text)}),'utf8');
  try {
    const {stdout}=await execute(speechPython(),[path.join(process.cwd(),'scripts',name+'_narration.py'),manifest],{
      windowsHide:true,timeout:edge?Math.min(725000,23000+cues.length*3000):Math.max(35000,10000+cues.length*7000),
      maxBuffer:1024*1024,
    });
    const marks=JSON.parse(stdout);
    if(!Array.isArray(marks)||marks.length!==cues.length) return {failed:true};
    for(const [index,cue] of cues.entries()) {
      cue.destination=path.join(work,name+'-'+index+(edge?'.mp3':'.wav'));
      cue.words=marks[index];
    }
    return {voiceName:voice,voiceProvider:provider,rate:preset.rate,pitch:edge?preset.pitch:0,
      timingSource:edge?'edge-word-boundary':'kokoro-token-alignment'};
  } catch(error) {
    return {failed:edge||error.code!==78};
  }
}

async function offlineSpeech(cues, work, preset) {
  for(const cue of cues) {
    cue.destination=path.join(work,'offline-'+cue.index+'.wav');
    delete cue.words;
  }
  try {
    if (process.platform !== 'win32') {
      for (const cue of cues) {
        await execute('espeak-ng', ['-s',String(Math.round(175*(1+preset.rate/100))),'-w',cue.destination,'--',cue.text], {timeout:10000});
      }
      return {voiceName:'eSpeak NG',voiceProvider:'espeak-ng',rate:preset.rate,pitch:0};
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
    return {voiceName:stdout.trim(),voiceProvider:'windows-sapi',rate:Math.round(preset.rate/10)*10,pitch:0};
  } catch {
    return null;
  }
}

async function normalizedSpeech(cue,work,tempo=1) {
  const adjusted=tempo>1;
  const output=path.join(work,(adjusted?'paced-':'pcm-')+cue.index+'.raw');
  await run(binaries().ffmpeg,[...ffargs,
    ...(adjusted?['-f','s16le','-ar',String(pcmRate),'-ac','1']:[]),'-i',adjusted?cue.pcm:cue.destination,
    ...(adjusted?['-af','atempo='+tempo.toFixed(6)]:[]),'-ar',String(pcmRate),'-ac','1','-f','s16le',output],
  {timeout:12000});
  const pcm=await readFile(output);
  if(pcm.length%2||pcm.length<pcmRate*.24) throw new Error('The speech provider returned an empty scene.');
  let peak=0;
  for(let offset=0;offset<pcm.length;offset+=38) {
    peak=Math.max(peak,Math.abs(pcm.readInt16LE(offset)));
  }
  if(peak<75) throw new Error('The speech provider returned a silent scene.');
  cue.pcm=output;
  cue.durationMs=Math.ceil(pcm.length*1000/(pcmRate*2));
}

async function processCues(cues,processCue) {
  const workers=await Promise.allSettled(Array.from({length:Math.min(cues.length,4)},async(_,worker)=>{
    for(let index=worker;index<cues.length;index+=4) await processCue(cues[index]);
  }));
  const failure=workers.find(worker=>worker.status==='rejected');
  if(failure) throw failure.reason;
}

async function alignLocalSpeech(cues,work) {
  const model=process.env.WWS_WHISPER_MODEL;
  if(!model||!cues.length) return;
  const manifest=path.join(work,'whisper-alignment.json');
  await writeFile(manifest,JSON.stringify({model,scenes:cues.map(({text,pcm})=>({text,pcm}))}),'utf8');
  try {
    const {stdout}=await execute(speechPython(),[path.join(process.cwd(),'scripts','align_narration.py'),manifest],{
      windowsHide:true,timeout:30000+cues.length*6000,maxBuffer:1024*1024,
    });
    const results=JSON.parse(stdout);
    if(!Array.isArray(results)||results.length!==cues.length) return;
    for(const [index,cue] of cues.entries()){
      const aligned=captionWords(cue.text,results[index],cue.durationMs);
      if(aligned.aligned){
        cue.words=aligned.words;
        cue.timingSource='whisper-word-alignment';
      }
    }
  } catch {
    // Existing provider timings or transparent estimates are still usable.
  }
}

async function createNarration(project,plan,work,voice,timeline) {
  const drafts=plan.scenes.map((scene,index)=>({index,
    text:String(scene.narrationText??scene.narration??scene.caption??scene.heading??'').trim().slice(0,500)}));
  const cues=drafts.filter(cue=>cue.text);
  const empty={cues:[],sceneTimings:timeline.build(drafts),failures:[],recoveries:[]};
  const silent=/\b(?:no (?:narration|voice(?:over)?|speech|talking)|music only|instrumental only)\b/i;
  if(plan.narration===false||silent.test(project.prompt??'')||!cues.length) return empty;
  const preset=voicePreset(project,plan,voice);
  const offlineOnly=process.env.WWS_OFFLINE_TTS==='1';
  const options=offlineOnly?['kokoro','offline']
    :preset.provider==='edge-tts'?['edge-tts','kokoro','offline']:['kokoro','edge-tts','offline'];
  let provider;
  for(const option of options) {
    const result=option==='offline'?await offlineSpeech(cues,work,preset):await neuralSpeech(cues,work,preset,option);
    if(result?.voiceProvider) {
      try {
        await processCues(cues,cue=>normalizedSpeech(cue,work));
        provider=result;
        break;
      } catch {
        empty.failures.push('tts-unavailable');
        empty.recoveries.push('tts-switch');
      }
    } else if(result?.failed) {
      empty.failures.push('tts-unavailable');
      empty.recoveries.push('tts-switch');
    }
  }
  if(!provider){
    if(!empty.failures.length) empty.failures.push('tts-unavailable');
    return empty;
  }
  const totalMs=cues.reduce((sum,cue)=>sum+cue.durationMs,0);
  const globalTempo=timeline.legacy?Math.max(1,totalMs/timeline.budgetMs):1;
  await processCues(cues,async cue=>{
    const budget=timeline.slots?.[cue.index].budgetMs;
    const tempo=Math.max(globalTempo,budget?cue.durationMs/(budget-34):1);
    if(!Number.isFinite(tempo)||!timeline.legacy&&tempo>1.48) {
      throw new Error('Narration for scene '+(cue.index+1)+' needs a shorter line to fit its cut.');
    }
    if(tempo>1) await normalizedSpeech(cue,work,tempo);
    const {words,aligned}=captionWords(cue.text,cue.words,cue.durationMs,tempo);
    cue.tempo=tempo;
    cue.words=words;
    cue.timingSource=aligned?(tempo>1?provider.timingSource+'-retimed':provider.timingSource):'estimated';
  });
  await alignLocalSpeech(cues.filter(cue=>cue.timingSource==='estimated'||cue.tempo>1),work);
  const sceneTimings=timeline.build(drafts);
  for(const cue of cues) cue.offset=sceneTimings[cue.index].voiceStartMs;
  return {...empty,...provider,cues,sceneTimings,tempo:Math.max(...cues.map(cue=>cue.tempo))};
}

async function writePcmTrack(filename,duration,events) {
  const length=Math.round(duration*pcmRate)*2;
  const output=await open(filename,'w');
  try {
    await output.write(waveHeader(length,pcmRate,1),0,44,0);
    await output.truncate(44+length);
    for(const event of events) {
      const byteOffset=Math.round(event.offset*pcmRate/1000)*2;
      const samples=event.pcm?await readFile(event.pcm):event.samples;
      if(byteOffset<0||byteOffset+samples.length>length) throw new Error('An audio cue falls outside the program.');
      const {bytesWritten}=await output.write(samples,0,samples.length,44+byteOffset);
      if(bytesWritten!==samples.length) throw new Error('Could not write the full audio cue.');
    }
  } finally {
    await output.close();
  }
  return filename;
}

function transitionWaves() {
  return new Map([['soft-hit',.16],['whoosh',.25],['rise',.34]].map(([kind,seconds],index)=>{
    const samples=Buffer.alloc(Math.round(seconds*pcmRate)*2);
    let random=1713+index;
    let smooth=0;
    for(let i=0;i<samples.length/2;i++){
      const t=i/pcmRate;
      const phase=t/seconds;
      random=(Math.imul(1664525,random)+1013904223)>>>0;
      smooth=smooth*.82+(random/2147483648-1)*.18;
      const tones=kind==='soft-hit'?Math.sin(tau*91*t)*.83
        :kind==='rise'?Math.sin(tau*(220*t+690*t*t))*.26:0;
      const dynamics=kind==='soft-hit'?(1-phase)**3:Math.sin(Math.PI*phase)**1.4;
      const sample=(smooth*(kind==='whoosh'?1:.35)+tones)*dynamics;
      samples.writeInt16LE(Math.round(sample*envelope(t,seconds,.019,.066)*2250),i*2);
    }
    return [kind,samples];
  }));
}

function sfxEvents(plan,timings,fps,duration) {
  const waves=transitionWaves();
  const events=[];
  for(const [index,scene] of plan.scenes.entries()){
    const samples=waves.get(scene.sfxCue);
    if(!samples) continue;
    const offset=Math.max(0,Math.round(timings[index].startFrame*1000/fps)-95);
    if(offset+samples.length*1000/(pcmRate*2)<=duration*1000) events.push({offset,samples,kind:scene.sfxCue});
  }
  return events;
}

async function mixScore(score, scoreSeconds, narration, effects, duration, work) {
  const {cues} = narration;
  const {ffmpeg} = binaries();
  const inputArgs = ['-stream_loop', String(Math.ceil(duration / scoreSeconds) - 1), '-i', score];
  const fade = Math.min(0.35, duration * 0.1);
  const filters = [
    '[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration=' + duration
      + ',volume=' + (cues.length ? ducking.bedGainDb : 0) + 'dB'
      + ',afade=t=in:d=' + fade + ',afade=t=out:st=' + (duration - fade) + ':d=' + fade + '[score]',
  ];
  let mix='[score]';
  if (cues.length) {
    const voiceTrack=await writePcmTrack(path.join(work,'narration-track.wav'),duration,cues);
    inputArgs.push('-i',voiceTrack);
    filters.push('[1:a]aformat=channel_layouts=stereo,highpass=f=80,lowpass=f=9500'
      + ',acompressor=threshold=0.1:ratio=3:attack=5:release=100:makeup=1.4,asplit[sidechain][narration]');
    filters.push(`[score][sidechain]sidechaincompress=threshold=${ducking.threshold}:ratio=${ducking.ratio}:attack=${ducking.attack}:release=${ducking.release}[ducked]`);
    filters.push('[ducked][narration]amix=inputs=2:normalize=0:duration=first[program]');
    mix='[program]';
  }
  if(effects.length){
    const sfx=await writePcmTrack(path.join(work,'transition-fx.wav'),duration,effects);
    inputArgs.push('-i',sfx);
    filters.push('['+(cues.length?2:1)+':a]aformat=channel_layouts=stereo,highpass=f=38,volume=-3dB[effects]');
    filters.push(mix+'[effects]amix=inputs=2:normalize=0:duration=first[master]');
    mix='[master]';
  }
  filters.push(mix+'alimiter=limit=0.78:level=disabled:latency=1[out]');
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
  const broadcast=project.productionMode==='universal_studio';
  const fps=framesPerSecond(project);
  const timeline=planNarrationTimeline(project,plan.scenes,fps);
  const [scoreLength, narration] = await Promise.all([
    writeScore(plan, score, broadcast),
    createNarration(project, plan, work, voice, timeline),
  ]);
  const effects=broadcast?sfxEvents(plan,narration.sceneTimings,fps,duration):[];
  const mixed = await mixScore(score, scoreLength, narration, effects, duration, work);
  const preview = path.join(work, 'creative-preview.m4a');
  const waveformDurationSeconds = timeline.seconds;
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
    music:{...ducking,bedGainDb:hasNarration?ducking.bedGainDb:0,ducking:hasNarration,
      originalSfx:effects.length, sfxCues:[...new Set(effects.map(cue=>cue.kind))]},
    audioMode: hasNarration ? 'synthetic-narration-and-score' : 'generated-score',
    ...(hasNarration ? {voiceName:narration.voiceName,voiceProvider:narration.voiceProvider,
      rate:narration.rate,pitch:narration.pitch,tempo:narration.tempo} : {}),
  };
}
