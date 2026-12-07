import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {balanceProgram, binaries, importedBedInput, probe, run} from './media.mjs';
import {programFile} from './studio-runtime.mjs';
import {audioMixInputs} from './project-mix.mjs';

const sampleRate=48000;
const voiceSampleRate=24000;
const format={width:1920,height:1080,fps:30};
const ffargs=['-hide_banner','-nostdin','-v','error','-xerror','-y','-threads','2'];
const runtimeHelp='Kids Story needs its local Kokoro and Rhubarb tools. Run Setup-KidsRuntime.ps1 before generating.';

function runtimeFiles() {
  const local=process.env.LOCALAPPDATA??path.join(homedir(),'AppData','Local');
  const root=path.resolve(process.env.WWS_KIDS_RUNTIME||path.join(local,'WesternWildlifeStudio','kids-runtime'));
  const models=path.join(root,'models');
  return {models,python:path.join(root,'python','python.exe'),rhubarb:path.join(root,'rhubarb','rhubarb.exe'),
    model:path.join(models,'kokoro-v1.0.int8.onnx'),voices:path.join(models,'voices-v1.0.bin')};
}

export async function kidsStoryAudioStatus() {
  const {python,rhubarb,model,voices}=runtimeFiles();
  try {
    const tools=await Promise.all([python,rhubarb,model,voices].map(file=>stat(file)));
    if(tools.every(file=>file.isFile()&&file.size>0)) return {ready:true,message:'Local Kids Story tools are present.'};
  } catch(error) {
    if(error.code!=='ENOENT'&&error.code!=='ENOTDIR') throw error;
  }
  return {ready:false,message:runtimeHelp};
}

async function fileHash(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function timingFrames(seconds,fallback=0) {
  return Math.ceil((Number.isFinite(seconds)&&seconds>=0?seconds:fallback)*format.fps);
}

function recordedLine(line,recording,place) {
  const text=typeof line.text==='string'?line.text.trim().replace(/\s+/g,' '):null;
  if(!recording||recording.text!==text||recording.speaker!==line.speaker||
    !/^[a-z0-9-]+\.wav$/i.test(recording.file)||!/^[a-f0-9]{64}$/.test(recording.sha256)||
    !Number.isInteger(recording.durationSamples)||recording.durationSamples<voiceSampleRate*.15||
    recording.durationSeconds!==recording.durationSamples/voiceSampleRate||
    !recording.mouthCues?.some(cue=>cue.value!=='X')) {
    throw new Error(`Missing verified Kids Story voice or mouth animation in ${place}.`);
  }
  let end=0;
  for(const cue of recording.mouthCues) {
    if(!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.start+0.001<end||
      cue.end<=cue.start||cue.end>recording.durationSeconds||!/^[A-HX]$/.test(cue.value)) {
      throw new Error(`Invalid Kids Story mouth timing in ${place}.`);
    }
    end=cue.end;
  }
  return recording;
}

export function buildKidsTimeline(story,recorded) {
  if(!Array.isArray(story.scenes)||!story.scenes.length||recorded.sampleRate!==voiceSampleRate||
    recorded.scenes?.length!==story.scenes.length) throw new Error('Kids Story dialogue does not cover the storyboard.');
  let startFrame=0;
  const scenes=story.scenes.map((scene,index)=>{
    const recordings=recorded.scenes[index].lines;
    if(recordings?.length!==scene.lines.length) throw new Error(`Kids Story dialogue count changed in scene ${index+1}.`);
    let cursor=timingFrames(scene.leadSeconds,.5);
    const lines=scene.lines.map((line,lineIndex)=>{
      const recording=recordedLine(line,recordings[lineIndex],`scene ${index+1}, line ${lineIndex+1}`);
      const fromFrame=cursor;
      const spokenFrames=Math.ceil(recording.durationSamples*format.fps/voiceSampleRate);
      const audibleStart=recording.mouthCues.find(cue=>cue.value!=='X').start;
      const beatOffset=Math.min(spokenFrames-1,Math.round((audibleStart+.1)*format.fps));
      cursor+=spokenFrames+timingFrames(line.pauseAfter,.4);
      return {...line,...recording,fromFrame,spokenFrames,beatFrame:fromFrame+beatOffset};
    });
    const minimum=cursor+timingFrames(.3);
    const locked=scene.editorDurationFrames;
    if(locked!==undefined&&(!Number.isSafeInteger(locked)||locked<minimum)) {
      throw new Error(`Dialogue in scene ${index+1} does not fit its cut. Shorten its lines or extend the scene to at least ${Math.ceil(minimum*10/format.fps)/10} seconds.`);
    }
    const durationInFrames=locked??Math.max(minimum,timingFrames(scene.minSeconds));
    const entry={...scene,startFrame,durationInFrames,lines};
    startFrame+=durationInFrames;
    return entry;
  });
  return {...story,scenes,format,durationInFrames:startFrame,seconds:startFrame/format.fps};
}

async function writeVoices(timeline,dialogue,output) {
  const tracks=timeline.scenes.flatMap(scene=>scene.lines.map(line=>({file:path.join(dialogue,line.file),
    sha256:line.sha256,sample:(scene.startFrame+line.fromFrame)*sampleRate/format.fps})));
  for(const track of tracks) {
    if(await fileHash(track.file)!==track.sha256) throw new Error('A verified Kids Story spoken line changed before mixing.');
  }
  const length=timeline.durationInFrames*sampleRate/format.fps;
  const filters=tracks.map((track,index)=>`[${index}:a]aresample=${sampleRate},aformat=channel_layouts=stereo,adelay=${track.sample}S:all=1[v${index}]`);
  filters.push(tracks.map((_,index)=>`[v${index}]`).join('')+
    `amix=inputs=${tracks.length}:normalize=0:dropout_transition=0,apad,atrim=end_sample=${length}[dialogue]`);
  await run(binaries().ffmpeg,[...ffargs,...tracks.flatMap(track=>['-i',track.file]),'-filter_complex_threads','2',
    '-filter_complex',filters.join(';'),'-map','[dialogue]','-c:a','pcm_s24le',output],{timeout:180000});
}

async function mixStory(timeline,voiceFile,score,work,mixer) {
  const ffmpeg=binaries().ffmpeg;
  const raw=path.join(work,'kids-premaster.flac');
  const mixed=path.join(work,'kids-program.wav');
  const length=timeline.durationInFrames*sampleRate/format.fps;
  const inputs=['-i',voiceFile,...(mixer.music?await importedBedInput(mixer.music,work,timeline.seconds,'music'):['-i',score])];
  const filters=[`[0:a]volume=${mixer.voiceDb}dB,asplit=2[spoken][sidechain]`,
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=end_sample=${length},volume=${-9+mixer.musicDb}dB[music]`];
  let background='[music]';
  if(mixer.ambience) {
    inputs.push(...await importedBedInput(mixer.ambience,work,timeline.seconds,'ambience'));
    filters.push(`[2:a]aresample=48000,aformat=channel_layouts=stereo,atrim=end_sample=${length},volume=${-18+mixer.ambienceDb}dB[ambience]`,
      '[music][ambience]amix=inputs=2:normalize=0:duration=first[bed]');
    background='[bed]';
  }
  filters.push(`${background}[sidechain]sidechaincompress=threshold=0.032:ratio=5:attack=24:release=270[ducked]`,
    `[spoken][ducked]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.88:level=disabled:latency=1,apad,atrim=end_sample=${length}[mixed]`);
  await run(ffmpeg,[...ffargs,...inputs,'-filter_complex_threads','2','-filter_complex',filters.join(';'),
    '-map','[mixed]','-ar',String(sampleRate),'-ac','2','-c:a','flac',raw],{timeout:180000});
  const balanced=await balanceProgram(raw,work);
  await run(ffmpeg,[...ffargs,'-i',balanced,'-af',`apad,atrim=end_sample=${length}`,
    '-ar',String(sampleRate),'-ac','2','-c:a','pcm_s24le',mixed]);
  const {streams}=await probe(mixed);
  const audio=streams.find(stream=>stream.codec_type==='audio');
  if(audio?.sample_rate!==String(sampleRate)||Number(audio.duration_ts)!==length||audio.channels!==2) {
    throw new Error('The verified Kids Story program mix does not match the video timeline.');
  }
  const preview=path.join(work,'kids-preview.m4a');
  await run(ffmpeg,[...ffargs,'-i',mixed,'-c:a','aac','-b:a','192k','-movflags','+faststart',preview]);
  const scanRate=Math.max(100,Math.min(3600,Math.floor(450000/timeline.seconds)));
  const {stdout}=await run(ffmpeg,[...ffargs,'-i',mixed,'-ar',String(scanRate),'-ac','1','-f','s16le','pipe:1']);
  const samples=stdout.length/2;
  const waveform=Array.from({length:224},(_,index)=>{
    let peak=0;
    for(let sample=Math.floor(index*samples/224);sample<Math.floor((index+1)*samples/224);sample++) {
      peak=Math.max(peak,Math.abs(stdout.readInt16LE(sample*2)));
    }
    return Number((peak/32768).toFixed(4));
  });
  return {mixed,preview,waveform,waveformDurationSeconds:timeline.seconds};
}

export async function prepareKidsAudio(story,work,emit=()=>{},options={}) {
  const mixer=audioMixInputs(options);
  const status=await kidsStoryAudioStatus();
  if(!status.ready) throw new Error(status.message);
  const {python,rhubarb,models}=runtimeFiles();
  await mkdir(work,{recursive:true});
  const input=path.join(work,'kids-storyboard.json');
  const dialogue=path.join(work,'kids-dialogue');
  await writeFile(input,JSON.stringify(story),'utf8');
  emit(28,'Creating two local voices and timing the mouth shapes.');
  await run(python,[programFile('scripts','kids_dialogue.py'),input,dialogue,'--model-home',models,'--rhubarb',rhubarb],
    {timeout:180000+story.scenes.reduce((count,scene)=>count+scene.lines.length*6000,0)});
  const recorded=JSON.parse(await readFile(path.join(dialogue,'dialogue.json'),'utf8'));
  if(recorded.storyboardSha256!==await fileHash(input)) throw new Error('Local Kids Story audio belongs to a different storyboard.');
  const timeline=buildKidsTimeline(story,recorded);
  emit(62,mixer.music?'Mixing dialogue with the imported soundtrack.':'Mixing dialogue with the original score.');
  const timelineFile=path.join(work,'kids-timeline.json');
  await writeFile(timelineFile,JSON.stringify(timeline),'utf8');
  const score=path.join(work,'kids-score.wav');
  const voiceFile=path.join(work,'kids-voices.wav');
  await Promise.all([mixer.music?null:run(python,[programFile('scripts','kids_score.py'),timelineFile,score],{timeout:180000}),
    writeVoices(timeline,dialogue,voiceFile)]);
  const mix=await mixStory(timeline,voiceFile,score,work,mixer);
  return {timeline,mix,voiceEngine:recorded.voiceEngine,lipSync:recorded.lipSync,
    voiceStem:{path:voiceFile,sha256:await fileHash(voiceFile)}};
}
