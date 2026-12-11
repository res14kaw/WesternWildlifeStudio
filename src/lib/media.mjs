import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, existsSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import {framesPerSecond} from './scene-timing.mjs';
import {audioMixInputs} from './project-mix.mjs';
import {fieldShortCue,fieldShortProof,planFieldShort} from './field-short.mjs';
import {planSynchronizedField} from './synchronized-field.mjs';
import {fieldGuideScript,planFieldGuideAudio} from './field-guide.mjs';

export function binaries() {
  return {
    ffmpeg:process.env.WWS_FFMPEG || (ffmpegStatic && existsSync(ffmpegStatic) ? ffmpegStatic : 'ffmpeg'),
    ffprobe:process.env.WWS_FFPROBE || (ffprobeStatic?.path && existsSync(ffprobeStatic.path) ? ffprobeStatic.path : 'ffprobe'),
  };
}

export function run(binary, args, {onProgress, maxBuffer = 1048576, timeout = 480000, signal} = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(binary, args, {windowsHide:true, stdio:['ignore','pipe','pipe']});
    const output = [];
    let outputSize = 0;
    let diagnostics = '';
    let pending = '';
    let failure;
    const abort=()=>{failure=signal.reason;child.kill();};
    signal?.addEventListener('abort',abort,{once:true});
    const alarm = setTimeout(() => {failure = new Error(path.basename(binary) + ' exceeded its time limit.'); child.kill();}, timeout);
    const clean=()=>{clearTimeout(alarm);signal?.removeEventListener('abort',abort);};
    child.stdout.on('data', chunk => {
      if (onProgress) {
        pending += chunk.toString();
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        for (const line of lines) if (line.startsWith('out_time_us=')) onProgress(Number(line.slice(12)) / 1e6);
        return;
      }
      outputSize += chunk.length;
      if (outputSize > maxBuffer) {failure = new Error('Unexpectedly large process output.'); child.kill(); return;}
      output.push(chunk);
    });
    child.stderr.on('data', data => {diagnostics = (diagnostics + data.toString()).slice(-24000);});
    child.once('error', error => {clean(); reject(error);});
    child.once('close', code => {
      clean();
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(path.basename(binary) + ' failed. ' + diagnostics.trim().slice(-1400)));
      else resolve({stdout:Buffer.concat(output), stderr:diagnostics});
    });
  });
}

export async function probe(filename,{signal}={}) {
  const result = await run(binaries().ffprobe, ['-v','error','-show_format','-show_streams','-of','json',filename],{signal});
  return JSON.parse(result.stdout.toString());
}

function seconds(value) {return Number(value).toFixed(5);}
const ffargs = ['-hide_banner','-nostdin','-y','-threads','2'];

async function sourceDuration(asset) {
  const declared = Number(asset.duration);
  if (Number.isFinite(declared) && declared > 0) return declared;
  return Number((await probe(asset.path)).format.duration);
}

async function strongestOnset(asset, total) {
  if (Number.isFinite(asset.offset) && asset.offset > 0) return Math.max(0, Math.min(asset.offset, total - 0.6));
  const {stdout} = await run(binaries().ffmpeg, [...ffargs,'-v','error','-i',asset.path,'-t',seconds(Math.min(total,45)),'-ar','4000','-ac','1','-f','s16le','pipe:1']);
  let best = 0, onset = 0;
  const binSamples = 800;
  for (let i = 0; i + binSamples * 2 <= stdout.length; i += binSamples * 2) {
    let integral = 0;
    for (let j = i; j < i + binSamples * 2; j += 2) integral += stdout.readInt16LE(j) ** 2;
    if (integral > best) {best = integral; onset = i / 8000;}
  }
  if (!best) throw new Error('The downloaded species recording has no audible signal.');
  const threshold = best * 0.12;
  const searchStart = Math.max(0, onset - 9);
  for (let i = Math.floor(searchStart * 5) * binSamples * 2; i < (onset + 0.2) * 8000; i += binSamples * 2) {
    let integral = 0;
    for (let j = i; j < Math.min(stdout.length - 1, i + binSamples * 2); j += 2) integral += stdout.readInt16LE(j) ** 2;
    if (integral >= threshold) return Math.max(0, i / 8000 - 0.08);
  }
  return Math.max(0, onset - 0.08);
}

async function bedLoop(ambience, dir, layer='ambience') {
  const length = Math.min(ambience.audioRole==='music'?180:45, await sourceDuration(ambience));
  if (!Number.isFinite(length) || length < 2.2) throw new Error('The authentic ambience is too short for a clean loop.');
  const rate = 48000;
  const samples = Math.round(length * rate);
  const overlap = Math.round(Math.min(1.15, length / 5) * rate);
  const tailStart = samples - overlap;
  // These generated outputs have fixed names; a dynamic filename makes the
  // production file tracer treat every project file as a possible input.
  const output = layer==='music' ? path.join(dir,'music-loop.wav')
    : layer==='background' ? path.join(dir,'background-loop.wav') : path.join(dir,'ambience-loop.wav');
  // Blend the last samples into the first, then wrap to the next unblended sample.
  // FFmpeg acrossfade can emit no frames when a trimmed input equals the fade length.
  const graph = [
    'aresample=' + rate + ',aformat=channel_layouts=stereo,asplit=3[head][body][tail]',
    '[head]atrim=end_sample=' + overlap + ',asetpts=N/SR/TB,afade=t=in:ns=' + overlap + '[h]',
    '[body]atrim=start_sample=' + overlap + ':end_sample=' + tailStart + ',asetpts=N/SR/TB[b]',
    '[tail]atrim=start_sample=' + tailStart + ':end_sample=' + samples + ',asetpts=N/SR/TB,afade=t=out:ns=' + overlap + '[t]',
    '[t][h]amix=inputs=2:duration=shortest:normalize=0[fade]',
    '[b][fade]concat=n=2:v=0:a=1[out]',
  ].join(';');
  await run(binaries().ffmpeg, [...ffargs,'-xerror','-abort_on','empty_output','-i',ambience.path,'-filter_complex',graph,'-map','[out]','-c:a','pcm_s24le',output]);
  const info = await probe(output);
  const duration = Number(info.format?.duration);
  if (!Number.isFinite(duration) || Math.abs(duration - tailStart / rate) > 0.05) {
    throw new Error('The ambience loop is empty or shorter than its verified source.');
  }
  return {output,duration};
}

function loopInput(bed, duration) {
  return ['-stream_loop',String(Math.ceil(duration / bed.duration) - 1),'-i',bed.output];
}

export async function importedBedInput(asset, directory, duration, layer) {
  return loopInput(await bedLoop({...asset,audioRole:layer},directory,layer),duration);
}

function loudnormSummary(stderr) {
  const matches = stderr.match(/\{\s*"input_i"[^{}]*\}/g);
  if (!matches?.length) throw new Error('FFmpeg did not return a loudness measurement.');
  return JSON.parse(matches.at(-1));
}

export async function measure(filename,{signal}={}) {
  const result = await run(binaries().ffmpeg,[...ffargs,'-i',filename,'-vn','-af','loudnorm=I=-14:TP=-2:LRA=11:print_format=json','-f','null','-'],{signal});
  return loudnormSummary(result.stderr);
}

export async function balanceProgram(input, cacheDir) {
  const target=-14;
  const peakCeiling=-1.4;
  const inputMeter = await measure(input);
  const integrated = Number(inputMeter.input_i);
  const originalPeak = Number(inputMeter.input_tp);
  if (!Number.isFinite(integrated)||!Number.isFinite(originalPeak)) throw new Error('The audio has no usable loudness or true-peak measurement.');
  if (Math.abs(target-integrated) <= 0.32 && originalPeak <= peakCeiling) return input;
  const calibrated = path.join(cacheDir,'calibrated.flac');
  let gain = Math.max(-16,Math.min(18,(target-integrated)*1.5));
  for (let pass = 0; pass < 5; pass++) {
    const filter = 'aresample=192000,volume=' + gain.toFixed(3)
      + 'dB,alimiter=limit=0.79:attack=4:release=100:level=0:latency=1,aresample=48000';
    await run(binaries().ffmpeg,[...ffargs,'-v','error','-i',input,'-af',filter,'-ar','48000','-ac','2','-c:a','flac',calibrated]);
    const meter = await measure(calibrated);
    const difference = target - Number(meter.input_i);
    const peak = Number(meter.input_tp);
    if (!Number.isFinite(difference)||!Number.isFinite(peak)) throw new Error('The calibrated audio has no usable loudness or true-peak measurement.');
    if (peak <= peakCeiling && Math.abs(difference) <= (pass === 4 ? 0.85 : 0.32)) return calibrated;
    gain = Math.max(-16,Math.min(18,gain + difference * 1.7));
  }
  throw new Error('This source mix could not reach −14 LUFS without exceeding the peak ceiling.');
}

// Synthesize the Field Guide narration lines with the local Kokoro voice.
// Returns measured WAV files, or null when the runtime is unavailable —
// the caller then falls back to the plain call/ambience mix rather than
// failing the whole prepare.
async function synthesizeGuideNarration(project, cacheDir) {
  try {
    const script=project.narrationScript?.length?project.narrationScript:fieldGuideScript(project);
    const lines=script.filter(line=>line?.text?.trim()).slice(0,5);
    if(!lines.length) return null;
    const {synthesizeKokoroLines}=await import('./universal-audio.mjs');
    const result=await synthesizeKokoroLines(lines.map(line=>({voice:'af_heart',text:line.text})),{rate:0});
    const files=[]; const durations=[];
    for(const [index,line] of result.lines.entries()) {
      const file=path.join(cacheDir,'field-guide-narration-'+index+'.wav');
      await writeFile(file,Buffer.from(line.wavBase64,'base64'));
      const info=await probe(file);
      const seconds=Number(info.format?.duration);
      if(!Number.isFinite(seconds)||seconds<=0) return null;
      files.push(file); durations.push(seconds);
    }
    return {script:lines,files,durations,voice:'af_heart',provider:'kokoro',engine:result.engine??null};
  } catch { return null; }
}

async function createFieldGuideMix(project,assets,cacheDir,mixer,guide) {
  const duration=Number(project.durationSeconds);
  const musicBed=assets.ambience.audioRole==='music';
  const callLength=await sourceDuration(assets.call);
  const onset=await strongestOnset(assets.call,callLength);
  const available=callLength-onset;
  const clipTarget=Math.min(available,project.format==='short'?6:10);
  if(!Number.isFinite(clipTarget)||clipTarget<0.6) throw new Error('The featured recording has no usable audio excerpt for the field-guide mix.');
  const plan=planFieldGuideAudio({durationSeconds:duration,format:project.format,
    narrationDurations:guide.durations,callClipSeconds:clipTarget});
  const bed=await bedLoop(assets.ambience,cacheDir);
  const bedGain=(musicBed?mixer.musicDb:mixer.ambienceDb)-19;
  const cutoff=musicBed?35:60;
  const trim='atrim=duration='+duration+',asetpts=PTS-STARTPTS';
  const fades=',afade=t=in:d=0.06,afade=t=out:st='+seconds(duration-0.1)+':d=0.10';
  const inputs=loopInput(bed,duration);
  const graph=['[0:a]'+trim+',highpass=f='+cutoff+',volume='+bedGain+'dB'+fades+'[bed]'];
  const labels=['[bed]'];
  const callEvents=plan.events.filter(event=>event.type==='call');
  inputs.push('-ss',seconds(onset),'-t',seconds(clipTarget),'-i',assets.call.path);
  const callInput=1;
  if(callEvents.length>1) graph.push('['+callInput+':a]aresample=48000,aformat=channel_layouts=stereo,asplit='+callEvents.length
    +callEvents.map((_,index)=>'[guidecall'+index+']').join(''));
  callEvents.forEach((event,index)=>{
    const source=callEvents.length>1?'[guidecall'+index+']':'['+callInput+':a]';
    const fade=Math.min(.18,event.durationSeconds*.2);
    graph.push(source+'aresample=48000,aformat=channel_layouts=stereo,atrim=0:'+seconds(event.durationSeconds)
      +',asetpts=PTS-STARTPTS,highpass=f=80,volume='+((index===0?0:-2)+mixer.voiceDb)+'dB'
      +',afade=t=in:d=0.025,afade=t=out:st='+seconds(Math.max(0,event.durationSeconds-fade))+':d='+seconds(fade)
      +',adelay='+Math.round(event.startSeconds*1000)+':all=1[guideeventcall'+index+']');
    labels.push('[guideeventcall'+index+']');
  });
  guide.files.forEach((file,index)=>{
    inputs.push('-i',file);
    const inputIndex=2+index;
    const event=plan.events.find(item=>item.type==='narration'&&item.narrationIndex===index);
    if(!event) return;
    graph.push('['+inputIndex+':a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:'+seconds(event.durationSeconds)
      +',asetpts=PTS-STARTPTS,volume='+mixer.voiceDb+'dB,adelay='+Math.round(event.startSeconds*1000)+':all=1[guideeventnarr'+index+']');
    labels.push('[guideeventnarr'+index+']');
  });
  graph.push(labels.join('')+'amix=inputs='+labels.length+':normalize=0:duration=first,alimiter=limit=0.85:attack=5:release=75:level=disabled[out]');
  const raw=path.join(cacheDir,'unnormalized-guide.flac');
  await run(binaries().ffmpeg,[...ffargs,'-xerror','-abort_on','empty_output',...inputs,'-filter_complex_threads','2','-filter_complex',graph.join(';'),'-map','[out]','-t',String(duration),'-c:a','flac',raw]);
  const finished=await finishWildlifeMix(raw,duration,cacheDir);
  const fieldGuideAudio={
    provider:'kokoro',voice:guide.voice,engine:guide.engine,loudnessLufs:-14,
    callCount:plan.callCount,narrationCount:plan.narrationCount,
    events:plan.events.map(event=>event.type==='narration'
      ? {...event,narrationId:guide.script[event.narrationIndex]?.id??null,
         label:guide.script[event.narrationIndex]?.label??null,
         text:guide.script[event.narrationIndex]?.text??null}
      : {...event}),
  };
  return {...finished,callOffset:plan.firstCallSeconds??onset,fieldGuideAudio};
}

export async function createMix(project, assets, cacheDir, options={}) {
  const duration = Number(project.durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('The audio mix requires a positive duration.');
  await mkdir(cacheDir, {recursive:true});
  const mixer=audioMixInputs(options);
  if(assets.call?.captureSha256) return createSynchronizedFieldMix(project,assets,cacheDir,mixer);
  if(project.requiresSynchronizedWildlife) throw new Error('Rebuild this project with verified picture and sound from the same recording.');
  const cue=fieldShortCue(project,assets.call);
  if(cue&&!mixer.music&&!mixer.ambience) return createFieldShortMix(assets.call,cue,duration,cacheDir,mixer.voiceDb);
  // Educational Field Guide mix: Kokoro narration voiced between isolated
  // calls over a ducked bed, for any species project with a verified call.
  // The curated source-only field Short above keeps its original-sound
  // invariant; if narration synthesis is unavailable this falls through to
  // the standard call mix below. Owner-supplied replacement beds keep the
  // standard mix so their levels are respected exactly.
  if(project.species&&assets.call&&assets.ambience&&!mixer.music&&!mixer.ambience&&options.skipFieldGuideNarration!==true) {
    const guide=await synthesizeGuideNarration(project,cacheDir);
    if(guide) {
      try { return await createFieldGuideMix(project,assets,cacheDir,mixer,guide); }
      catch { /* fall through to the standard call mix */ }
    }
  }
  const musicBed=assets.ambience.audioRole==='music';
  const replacement=musicBed?mixer.music:mixer.ambience;
  const bed = await bedLoop(replacement?{...replacement,audioRole:musicBed?'music':'ambience'}:assets.ambience,cacheDir);
  const bedGain = (assets.call ? project.format==='short'?-13:-7 : 0)+(musicBed?mixer.musicDb:mixer.ambienceDb);
  const cutoff = musicBed ? 35 : 60;
  const labels=['[bed]'];
  const inputs=loopInput(bed,duration);
  const trim='atrim=duration='+duration+',asetpts=PTS-STARTPTS';
  const fades=',afade=t=in:d=0.06,afade=t=out:st='+seconds(duration-0.1)+':d=0.10';
  const graph=['[0:a]'+trim+',highpass=f='+cutoff+',volume='+bedGain+'dB'+fades+'[bed]'];
  let nextInput=1, start=null;
  const background=musicBed&&mixer.ambience?mixer.ambience:assets.background;
  if (background) {
    inputs.push(...loopInput(await bedLoop(background,cacheDir,'background'),duration));
    graph.push('['+nextInput+':a]'+trim+',highpass=f=60,volume='+(-15+mixer.ambienceDb)+'dB'+fades+'[background]');
    nextInput++;
    labels.push('[background]');
  }
  if(!musicBed&&mixer.music) {
    inputs.push(...await importedBedInput(mixer.music,cacheDir,duration,'music'));
    graph.push('['+nextInput+':a]'+trim+',highpass=f=35,volume='+(-12+mixer.musicDb)+'dB'+fades+'[music]');
    nextInput++;
    labels.push('[music]');
  }
  if (assets.call) {
    const callLength=await sourceDuration(assets.call);
    start=await strongestOnset(assets.call,callLength);
    const clip=Math.min(callLength-start,project.format==='short'?12:16);
    if(!Number.isFinite(clip) || clip<0.4) throw new Error('The featured recording has no usable audio excerpt.');
    const offsets=project.format==='short' ? [0.12,Math.round(duration*0.56)]
      : [0.3,...Array.from({length:Math.floor((duration-24)/102)},(_,i)=>102*(i+1)+0.3)];
    const splits=offsets.map((_,i)=>'[part'+i+']').join('');
    const fade=Math.min(clip*0.22,0.24);
    inputs.push('-ss',seconds(start),'-t',seconds(clip),'-i',assets.call.path);
    graph.push('['+nextInput+':a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=80,equalizer=f=270:t=q:w=0.9:g=-1.3,acompressor=threshold=0.125:ratio=2:attack=18:release=120,afade=t=in:d=0.025,afade=t=out:st='+seconds(clip-fade)+':d='+seconds(fade)+',asplit='+offsets.length+splits);
    for (const [i,offset] of offsets.entries()) {
      graph.push('[part'+i+']volume='+((i===0?0:-2)+mixer.voiceDb)+'dB,adelay='+Math.round(offset*1000)+':all=1[event'+i+']');
      labels.push('[event'+i+']');
    }
  }
  const combine = labels.length>1 ? 'amix=inputs='+labels.length+':normalize=0:duration=first,' : '';
  graph.push(labels.join('')+combine+'alimiter=limit=0.85:attack=5:release=75:level=disabled[out]');
  const raw=path.join(cacheDir,'unnormalized.flac');
  await run(binaries().ffmpeg,[...ffargs,'-xerror','-abort_on','empty_output',...inputs,'-filter_complex_threads','2','-filter_complex',graph.join(';'),'-map','[out]','-t',String(duration),'-c:a','flac',raw]);
  return {...await finishWildlifeMix(raw,duration,cacheDir),callOffset:start};
}

async function createSynchronizedFieldMix(project,assets,directory,mixer) {
  const clip=assets.clips?.[0];
  const call=assets.call;
  if(!clip||call.captureSha256!==clip.sha256||call.source!==clip.source||!call.path) {
    throw new Error('The synchronized field track does not match the verified footage. Prepare the project again.');
  }
  if(mixer.music||mixer.ambience) throw new Error('Remove additional audio tracks to keep the original synchronized field sound.');
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(call.path)) hash.update(bytes);
  if(hash.digest('hex')!==call.sha256) throw new Error('The verified audio for this footage changed. Prepare the project again.');
  const synchronizedField=planSynchronizedField(project,clip);
  const {startFrame,segmentFrames}=synchronizedField;
  const fps=framesPerSecond(project);
  const part=segmentFrames/fps;
  const duration=project.durationSeconds;
  const segment=path.join(directory,'synchronized-segment.flac');
  const raw=path.join(directory,'synchronized-program.flac');
  const samples=segmentFrames*48000/fps;
  const filter='aresample=48000,aformat=channel_layouts=stereo,asetpts=N/SR/TB,atrim=end_sample='+samples+
    ',highpass=f=95,volume='+mixer.voiceDb+'dB,afade=t=in:d=0.02,afade=t=out:st='+seconds(part-.045)+':d=0.045';
  await run(binaries().ffmpeg,[...ffargs,'-xerror','-ss',seconds(startFrame/fps),'-i',call.path,
    '-af',filter,'-c:a','flac',segment]);
  const segmentInfo=await probe(segment);
  if(Math.abs(Number(segmentInfo.format?.duration)-part)>.005) throw new Error('The original soundtrack does not cover the entire synchronized source window.');
  await run(binaries().ffmpeg,[...ffargs,'-xerror','-stream_loop',String(Math.ceil(duration/part)-1),'-i',segment,
    '-af','atrim=end_sample='+Math.round(duration*48000)+',afade=t=out:st='+seconds(duration-.06)+':d=0.06',
    '-c:a','flac',raw]);
  const mix=await finishWildlifeMix(raw,duration,directory);
  const mixedHash=createHash('sha256');
  for await(const bytes of createReadStream(mix.mixed)) mixedHash.update(bytes);
  return {...mix,synchronizedField:{...synchronizedField,mixSha256:mixedHash.digest('hex')}};
}

async function createFieldShortMix(call,cue,duration,cacheDir,voiceDb) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(call.path)) hash.update(chunk);
  if(hash.digest('hex')!==cue.sourceSha256) throw new Error('The annotated wildlife recording has changed. Recheck the source before mixing.');
  const info=await probe(call.path);
  if(!info.streams.some(stream=>stream.codec_type==='audio')) throw new Error('The annotated field recording has no audio track.');
  const plan=planFieldShort(cue,Number(info.format?.duration),duration);
  const {copies,overlap,segmentSeconds,callOnsetSeconds}=plan;
  const names=Array.from({length:copies},(_,index)=>'[segment'+index+']');
  const format='aresample=48000,aformat=channel_layouts=stereo,asetpts=N/SR/TB';
  const graph=names.map((name,index)=>'['+index+':a]'+format+name);
  const inputs=names.flatMap(()=>['-ss',seconds(cue.startSeconds),'-t',seconds(segmentSeconds),'-i',call.path]);
  let previous=names[0];
  for(let index=1;index<copies;index++) {
    const join='[join'+index+']';
    graph.push(previous+names[index]+'acrossfade=d='+seconds(overlap)+':c1=tri:c2=tri'+join);
    previous=join;
  }
  const {frequency,q,gainDb}=cue.equalizer??{};
  const eq=Number.isFinite(frequency)&&frequency>=1000&&frequency<=12000&&Number.isFinite(q)&&q>=1&&q<=8&&Number.isFinite(gainDb)&&gainDb<=0&&gainDb>=-9
    ? ',equalizer=f='+frequency+':t=q:w='+q+':g='+gainDb : '';
  graph.push(previous+'atrim=duration='+duration+eq+',volume='+voiceDb+'dB,afade=t=in:d=0.012,afade=t=out:st='+seconds(duration-.07)+':d=0.07[out]');
  const raw=path.join(cacheDir,'unnormalized.flac');
  await run(binaries().ffmpeg,[...ffargs,'-xerror','-abort_on','empty_output',...inputs,
    '-filter_complex_threads','2','-filter_complex',graph.join(';'),'-map','[out]','-c:a','flac',raw]);
  if(Math.abs(Number((await probe(raw)).format?.duration)-duration)>.045) {
    throw new Error('The source-only field mix does not match the Short duration.');
  }
  // The source annotation identifies the call. This read checks the cut still has signal in that window.
  const opening=await run(binaries().ffmpeg,[...ffargs,'-v','error','-ss',seconds(callOnsetSeconds),'-i',raw,
    '-t',seconds(Math.min(.7,cue.durationSeconds-callOnsetSeconds)),'-ar','8000','-ac','1','-f','s16le','pipe:1']);
  const {stdout}=opening;
  let energy=0;
  for(let index=0;index+1<stdout.length;index+=2) energy+=stdout.readInt16LE(index)**2;
  if(!stdout.length||Math.sqrt(energy/(stdout.length/2))<10) throw new Error('The annotated opening call has no usable signal in the cut.');
  return {...await finishWildlifeMix(raw,duration,cacheDir),callOffset:cue.startSeconds,fieldShort:fieldShortProof(cue,plan)};
}

async function finishWildlifeMix(raw,duration,cacheDir) {
  const measured = await measure(raw);
  if (!Number.isFinite(Number(measured.input_i))) throw new Error('The combined audio has no measurable program loudness.');
  const filter = 'loudnorm=I=-14:TP=-2:LRA=11:linear=true:measured_I=' + measured.input_i
    + ':measured_TP=' + measured.input_tp + ':measured_LRA=' + measured.input_lra
    + ':measured_thresh=' + measured.input_thresh + ':offset=' + measured.target_offset;
  const initial = path.join(cacheDir,'mix.flac');
  await run(binaries().ffmpeg,[...ffargs,'-v','error','-i',raw,'-af',filter,'-ar','48000','-ac','2','-c:a','flac',initial]);
  const mixed = await balanceProgram(initial,cacheDir);
  const preview = path.join(cacheDir,'preview.m4a');
  const sampleRate=Math.min(3600,Math.floor(450000/duration));
  await run(binaries().ffmpeg,[...ffargs,'-v','error','-i',mixed,'-c:a','aac','-b:a','192k','-movflags','+faststart',preview]);
  const {stdout} = await run(binaries().ffmpeg,[...ffargs,'-v','error','-i',preview,'-ar',String(sampleRate),'-ac','1','-f','s16le','pipe:1']);
  const waveform = Array.from({length:224},(_,i)=>{
    const total = stdout.length / 2;
    let peak = 0;
    for (let index = Math.floor(i * total / 224); index < Math.floor((i+1) * total / 224); index++) peak = Math.max(peak,Math.abs(stdout.readInt16LE(index * 2)) / 32768);
    return Number(peak.toFixed(4));
  });
  return {mixed,preview,waveform,waveformDurationSeconds:duration};
}

export async function mux(visual, mixed, output, project, onProgress) {
  const loops = project.format === 'long'&&project.productionMode!=='kids_story' ? ['-stream_loop','-1'] : [];
  const frameCount=Math.round(Number(project.durationSeconds)*framesPerSecond(project));
  if(!Number.isSafeInteger(frameCount)||frameCount<1) throw new Error('The video duration does not resolve to a valid integer frame count.');
  const frameLimit = ['-frames:v',String(frameCount)];
  await run(binaries().ffmpeg,[...ffargs,'-v','error','-nostats','-progress','pipe:1',...loops,'-i',visual,'-i',mixed,'-map','0:v:0','-map','1:a:0','-c:v','copy',...frameLimit,'-c:a','aac','-b:a','256k','-ar','48000','-t',String(project.durationSeconds),'-movflags','+faststart',output],{onProgress});
}

export async function mediaReceipt(file, project, {signal}={}) {
  const reports = await probe(file,{signal});
  const video = reports.streams.find(stream => stream.codec_type === 'video');
  const audio = reports.streams.find(stream => stream.codec_type === 'audio');
  const [width,height] = project.format === 'short' ? [1080,1920] : [1920,1080];
  const frameRate=framesPerSecond(project);
  const kids=project.productionMode==='kids_story';
  const broadcast=project.productionMode==='universal_studio'||kids;
  // FFprobe describes the full-range Remotion JPEG composition as yuvj420p.
  const expectedColor=video?.pix_fmt==='yuv420p'||(kids&&video?.pix_fmt==='yuvj420p');
  const containerDuration=Number(reports.format.duration);
  const actualDuration=broadcast?Number(video?.duration):containerDuration;
  // AAC is encoded in 1024-sample packets. Allow padding in the container without changing the picture timeline.
  const containerTolerance=broadcast?1024/48000+.001:.001;
  if (!video || video.width !== width || video.height !== height || video.codec_name !== 'h264' || video.r_frame_rate !== frameRate+'/1'
    || Number(video.nb_frames) !== Math.round(project.durationSeconds*frameRate) || audio?.codec_name !== 'aac' || audio?.channels !== 2
    || !(Math.abs(Number(audio.duration)-project.durationSeconds)<=.15)
    || (broadcast && !expectedColor)
    || !Number.isFinite(actualDuration) || Math.abs(actualDuration-project.durationSeconds)>.001
    || !Number.isFinite(containerDuration) || Math.abs(containerDuration-project.durationSeconds)>containerTolerance) {
    throw new Error('The final MP4 failed format, duration or stream verification.');
  }
  await run(binaries().ffmpeg,[...ffargs,'-v','error','-xerror','-i',file,'-f','null','-'],{timeout:720000,signal});
  const loudness = await measure(file,{signal});
  const integratedLufs = Number(loudness.input_i);
  const truePeakDbtp = Number(loudness.input_tp);
  if (!Number.isFinite(integratedLufs) || Math.abs(integratedLufs + 14) > 1.3 || !Number.isFinite(truePeakDbtp) || truePeakDbtp > -0.7) {
    throw new Error('The final MP4 missed the loudness or true-peak limits (' + integratedLufs + ' LUFS / ' + truePeakDbtp + ' dBTP).');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return {width,height,frameRate,videoFrames:Number(video.nb_frames),actualDuration,containerDuration,integratedLufs,truePeakDbtp,sha256:hash.digest('hex'),
    videoEncoder:video.tags?.encoder??null,fullDecode:true};
}
