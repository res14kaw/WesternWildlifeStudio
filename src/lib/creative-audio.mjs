import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, open, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {balanceProgram, binaries, importedBedInput, measure, run} from './media.mjs';
import {captionWords,directedNarrationCuts,planNarrationTimeline} from './broadcast-timing.mjs';
import {framesPerSecond} from './scene-timing.mjs';
import {decodeOwnedNarration,normalizedSpeech,processCues,speechPython,synthesizeDirectedNarration,synthesizeNarration} from './universal-audio.mjs';
import {programFile} from './studio-runtime.mjs';
import {audioMixInputs} from './project-mix.mjs';
import {timedBreaksFor} from './timed-breaks.mjs';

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
  documentary:{edge:'en-US-AndrewMultilingualNeural',kokoro:'am_michael',rate:-3,pitch:0},
  explainer:{edge:'en-US-BrianNeural',kokoro:'af_heart',rate:0,pitch:0},
};

export function shortenNarrationToWordBudget(value,maxWords) {
  const source=String(value??'').trim();
  const words=source.split(/\s+/u).filter(Boolean);
  const limit=Math.max(1,Math.floor(maxWords));
  if(words.length<=limit) return source;
  const clauses=source.match(/[^.!?;,:—–]+[.!?;,:—–]*/gu)?.map(part=>part.trim()).filter(Boolean)??[];
  const selected=[];
  let used=0;
  for(const clause of clauses) {
    const size=clause.split(/\s+/u).filter(Boolean).length;
    if(used+size>limit) break;
    selected.push(clause);
    used+=size;
  }
  if(selected.length&&used>=Math.max(2,Math.floor(limit*.55))) return selected.join(' ').trim();
  return words.slice(0,limit).join(' ').replace(/[,:;—–]+$/u,'')+'…';
}

function updateChapterTimings(plan,fps) {
  if(!Array.isArray(plan.chapters)||!plan.chapters.length) return;
  const byId=new Map();
  let cursor=0;
  for(const scene of plan.scenes) {
    const frames=Math.round(scene.durationSeconds*fps);
    if(scene.chapterId) {
      const chapter=byId.get(scene.chapterId)??{startFrame:cursor,durationFrames:0};
      chapter.durationFrames+=frames;
      byId.set(scene.chapterId,chapter);
    }
    cursor+=frames;
  }
  plan.chapters=plan.chapters.map(chapter=>{
    const timing=byId.get(chapter.chapterId);
    if(!timing) return chapter;
    return {...chapter,startSeconds:timing.startFrame/fps,durationSeconds:timing.durationFrames/fps};
  });
}

export function extendNarrationCuts(project,plan,timeline,cues,fps,paddingMs=350) {
  if(!Number.isFinite(fps)||fps<=0||!Array.isArray(timeline?.slots)||!Array.isArray(plan?.scenes)) {
    return {extended:[],addedFrames:0};
  }
  const additions=new Map();
  for(const cue of cues) {
    const scene=plan.scenes[cue.index],slot=timeline.slots[cue.index];
    if(!scene||!slot||scene.editorDurationFrames!==undefined||!Number.isFinite(cue.durationMs)) continue;
    const availableMs=Math.max(1,(slot.budgetMs??0)-34);
    if(cue.durationMs/availableMs<=1.25) continue;
    const currentFrames=slot.endFrame-slot.startFrame;
    const targetFrames=Math.ceil((cue.durationMs+paddingMs)*fps/1000);
    const beyondSafeTempoMs=Math.max(0,cue.durationMs-availableMs*1.25);
    const extra=Math.max(0,targetFrames-currentFrames,Math.ceil(beyondSafeTempoMs*fps/1000));
    if(extra>0) additions.set(cue.index,extra);
  }
  if(!additions.size) return {extended:[],addedFrames:0};

  const extended=[];
  let totalFrames=0;
  for(const [index,scene] of plan.scenes.entries()) {
    const slot=timeline.slots[index];
    const currentFrames=slot?slot.endFrame-slot.startFrame:Math.round(scene.durationSeconds*fps);
    const extra=additions.get(index)??0;
    if(extra) {
      scene.narrationCutExtended=true;
      scene.narrationExtensionFrames=extra;
      extended.push({sceneId:scene.sceneId??'scene-'+(index+1),previousSeconds:currentFrames/fps,
        durationSeconds:(currentFrames+extra)/fps,addedFrames:extra});
    }
    scene.durationSeconds=(currentFrames+extra)/fps;
    totalFrames+=currentFrames+extra;
  }
  project.durationSeconds=totalFrames/fps;
  updateChapterTimings(plan,fps);
  return {extended,addedFrames:totalFrames-timeline.slots.reduce((sum,slot)=>sum+slot.endFrame-slot.startFrame,0)};
}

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

async function writeScore(plan, destination, mood, act, soft) {
  const seed = createHash('sha256').update([plan.title,plan.style,mood,act].join('|')).digest();
  const root = (soft?43:48) + seed[0] % 7;
  const moodTempo=/playful|bright|upbeat|comic/.test(mood)?102:/tense|urgent|dramatic/.test(mood)?88:/calm|reflective/.test(mood)?64:70;
  const curious=/curious|science|modern/.test(mood);
  const warm=/acoustic|playful|bright|upbeat/.test(mood);
  const chords=scoreChords.map((_,index)=>scoreChords[(index+act)%scoreChords.length]);
  const beat = 60 / (soft?55+seed[1]%6:moodTempo+seed[1]%17);
  const barFrames = Math.round(beat * 4 * rate);
  const totalFrames = barFrames * scoreChords.length;
  const data = Buffer.alloc(totalFrames * 4);
  const chordTones = chords.map(chord => chord.map(interval => tau * 440 * 2 ** ((root + interval - 69) / 12)));
  const noteOrder = [0, 2, 1, 2, 0, 1, 2, 1].map((index, position) => (index + (seed[position + 2] % 4 === 0 ? 1 : 0)) % 3);
  const stereoSpread = [-0.23, 0.18, 0.31];

  for (let frame = 0; frame < totalFrames; frame++) {
    const chord = chordTones[Math.floor(frame / barFrames)];
    const local = frame % barFrames / rate;
    const barSeconds = barFrames / rate;
    const softEnvelope = envelope(local, barSeconds, soft?1.12:.34, soft?1.28:.62);
    let left = 0;
    let right = 0;
    for (let voice = 0; voice < chord.length; voice++) {
      const angle = chord[voice] * local;
      const harmonic = soft ? .075 : warm ? .22 : curious ? .09 : .15;
      const gain = soft ? .075 : warm ? .079 : .104;
      const value = (Math.sin(angle) + Math.sin(angle * 2) * harmonic) * softEnvelope * gain;
      left += value * (1 - stereoSpread[voice]);
      right += value * (1 + stereoSpread[voice]);
    }
    if(!soft) {
      const subdivision = Math.min(noteOrder.length - 1, Math.floor(local / (beat / 2)));
      const pluckTime = local - subdivision * beat / 2;
      const pluckAngle = chord[noteOrder[subdivision]] * pluckTime * 2;
      const pluck = (Math.sin(pluckAngle) + Math.sin(pluckAngle * 3) * (curious ? .2 : .12))
        * Math.exp(-(warm ? 10 : 7) * pluckTime) * envelope(pluckTime, beat / 2, 0.026, 0.11) * (warm ? .18 : .13);
      left += pluck * 0.81;
      right += pluck;
    }
    data.writeInt16LE(Math.round(left * 32767), frame * 4);
    data.writeInt16LE(Math.round(right * 32767), frame * 4 + 2);
  }

  await writeFile(destination, Buffer.concat([waveHeader(data.length), data]));
  return totalFrames / rate;
}

async function prepareScore(plan,timings,fps,duration,work,soft) {
  const acts=[];
  for(const [index,scene] of plan.scenes.entries()) {
    const prior=acts.at(-1);
    const title=scene.chapterTitle||plan.title||'Score';
    const mood=String(scene.musicMood||'reflective');
    const end=timings[index].endFrame/fps;
    const openingMusic=scene.openingMusic===true;
    if(!prior||prior.title!==title||prior.openingMusic!==openingMusic) {
      acts.push({title,mood,openingMusic,start:timings[index].startFrame/fps,end});
    }
    else prior.end=end;
  }
  if(acts.length===1&&acts[0].mood!=='none') {
    const file=path.join(work,'generated-score.wav');
    const seconds=await writeScore(plan,file,acts[0].mood,0,soft);
    return {file,seconds,acts,crossfadeSeconds:0};
  }
  const crossfadeSeconds=acts.length>1 ? .65 : 0;
  const inputs=[],filters=[];
  for(const [index,act] of acts.entries()) {
    const seconds=act.end-act.start+(index===0?0:crossfadeSeconds);
    if(act.mood==='none') {
      inputs.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo');
    } else {
      const file=path.join(work,'score-act-'+(index+1)+'.wav');
      const stemSeconds=await writeScore(plan,file,act.mood,index,soft);
      inputs.push('-stream_loop',String(Math.ceil(seconds/stemSeconds)-1),'-i',file);
    }
    filters.push('['+index+':a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration='+seconds+
      ',asetpts=PTS-STARTPTS[act'+index+']');
    if(index>0) filters.push((index===1?'[act0]':'[mix'+(index-1)+']')+'[act'+index+
      ']acrossfade=d='+crossfadeSeconds+':c1=qsin:c2=qsin[mix'+index+']');
  }
  const file=path.join(work,'chapter-score.flac');
  const output=acts.length===1?'[act0]':'[mix'+(acts.length-1)+']';
  await run(binaries().ffmpeg,[...ffargs,...inputs,'-filter_complex_threads','2','-filter_complex',filters.join(';'),
    '-map',output,'-t',String(duration),'-c:a','flac',file],{timeout:180000});
  return {file,seconds:duration,acts,crossfadeSeconds};
}

function voicePreset(project,plan,voice) {
  const prompt=[project.prompt,plan.style].join(' ');
  const genre=/\b(?:comedy|funny|humorous|skit|jokes?|laughing)\b/i.test(prompt)?'comedy'
    :plan.fictional||plan.genre==='kids'?'story':plan.genre==='history'||plan.genre==='nature'||
      /\b(?:documentary|archive|archival|histor(?:y|ical))\b/i.test(prompt)?'documentary':'explainer';
  const base=voicePresets[genre];
  const limit=(value,fallback,min,max)=>Number.isFinite(value)?Math.max(min,Math.min(max,Math.round(value))):fallback;
  const neural=['edge-tts','kokoro'].includes(voice.provider);
  return {...base,...voice,rate:limit(neural?voice.rate:undefined,base.rate,-20,20),
    pitch:limit(voice.provider==='edge-tts'?voice.pitch:undefined,base.pitch,-12,12)};
}

async function alignLocalSpeech(cues,work) {
  const model=process.env.WWS_WHISPER_MODEL;
  if(!model||!cues.length) return;
  const manifest=path.join(work,'whisper-alignment.json');
  await writeFile(manifest,JSON.stringify({model,scenes:cues.map(({text,pcm})=>({text,pcm}))}),'utf8');
  try {
    const {stdout}=await execute(speechPython(),[programFile('scripts','align_narration.py'),manifest],{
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

async function prepareDirectedTake(project,plan,work,preset,cues) {
  const headMs=160;
  const directed=await synthesizeDirectedNarration(cues,work,preset,project.durationSeconds*1000-headMs-100);
  if(!directed.take) return {narrationTake:{mode:'scene-by-scene',reason:directed.reason}};
  const {take,spans,sampleRate,voiceProvider,voiceName,rate,pitch}=directed;
  const ms=sample=>Math.round(sample*1000/sampleRate);
  const timings=spans.map(({startSample,endSample},index)=>{
    const text=cues[index].text;
    const voiceDurationMs=ms(endSample)-ms(startSample);
    return {text,voiceStartMs:headMs+ms(startSample),voiceDurationMs,
      words:captionWords(text,[],voiceDurationMs).words,timingSource:'estimated'};
  });
  let cuts;
  try {cuts=directedNarrationCuts(project,plan,timings);}
  catch(error) {
    if(!(error instanceof RangeError)) throw error;
    return {narrationTake:{mode:'scene-by-scene',reason:error.message}};
  }
  const fps=framesPerSecond(project);
  plan.scenes=plan.scenes.map((scene,index)=>({...scene,durationSeconds:(cuts[index].endFrame-cuts[index].startFrame)/fps}));
  return {voiceProvider,voiceName,rate,pitch,tempo:1,cues,programCues:[{...take,offset:headMs}],
    sceneTimings:timings.map((timing,index)=>({...timing,...cuts[index]})),
    narrationTake:{mode:'continuous',sceneTiming:'Kokoro phoneme durations',wordTiming:'estimated',durationMs:take.durationMs}};
}

export async function createNarration(project,plan,work,timeline,{voice={},ownedNarration={},narrationCacheDir,preferredNarrationProvider,
  timedBreaks=[],synthesize=synthesizeNarration}={}) {
  const drafts=plan.scenes.map((scene,index)=>({index,chapterId:scene.chapterId,
    sceneId:scene.sceneId,
    text:String(scene.narrationText??scene.narration??scene.caption??scene.heading??'').trim()}));
  const cues=drafts.filter(cue=>cue.text);
  const empty={cues:[],sceneTimings:timeline.build(drafts),failures:[],recoveries:[],ownedNarrationSources:[],cachedCues:0};
  const silent=/\b(?:no (?:narration|voice(?:over)?|speech|talking)|music only|instrumental only)\b/i;
  if(!ownedNarration||typeof ownedNarration!=='object'||Array.isArray(ownedNarration)) throw new Error('Invalid scene voice recordings.');
  const entries=Object.entries(ownedNarration);
  const muted=plan.narration===false||(plan.pacing?.mode!=='authored'&&silent.test(project.prompt??''));
  if(entries.length&&(project.productionMode!=='universal_studio'||muted)) throw new Error('Voice recordings require a narrated Universal Studio project.');
  if(muted) return empty;
  if(!cues.length) throw new Error('This video needs spoken narration, but its script has no dialogue.');
  const oversized=cues.find(cue=>!Object.hasOwn(ownedNarration,cue.sceneId)&&[...cue.text].length>500);
  if(oversized) throw new Error('Narration for scene '+(oversized.index+1)+' exceeds the speech provider’s 500-character limit. Split the narration into shorter scenes.');

  const preset=voicePreset(project,plan,voice);
  const useDirected=project.productionMode==='universal_studio'&&plan.pacing?.mode==='action'&&!plan.fictional&&
    !entries.length&&!timedBreaks.length&&cues.length===drafts.length&&cues.length>=2&&cues.length<=8&&project.durationSeconds<=60&&
    !plan.scenes.some(scene=>scene.editorDurationFrames!==undefined);
  const directed=useDirected?await prepareDirectedTake(project,plan,work,preset,cues):null;
  if(directed?.programCues) return {...empty,...directed};

  const recorded=[];
  for(const [id,asset] of entries) {
    const cue=drafts.find(draft=>draft.sceneId===id);
    if(!cue) throw new Error('The selected voice recording does not match a saved scene.');
    if(!cue.text) throw new Error(`Save the narration transcript for scene ${cue.index+1} before using a voice recording.`);
    const locked=plan.scenes[cue.index]?.editorDurationFrames!==undefined;
    await decodeOwnedNarration(cue,asset,work,locked?timeline.slots?.[cue.index].budgetMs:undefined);
    recorded.push(cue);
  }

  const generated=cues.filter(cue=>!cue.ownedAsset);
  let provider=generated.length?await synthesize(generated,work,preset,{
    offline:project.offline||undefined,cacheDir:narrationCacheDir,preferredProvider:preferredNarrationProvider,
  }):{voiceName:'Imported narration',voiceProvider:'owner-recording'};
  if(!timeline.legacy) timeline=planNarrationTimeline(project,plan.scenes,framesPerSecond(project),drafts,plan.pacing);
  const narrationExtensions=extendNarrationCuts(project,plan,timeline,cues,framesPerSecond(project));
  if(narrationExtensions.extended.length) {
    timeline=planNarrationTimeline(project,plan.scenes,framesPerSecond(project),drafts,plan.pacing);
  }

  for(const cue of generated) {
    const scene=plan.scenes[cue.index];
    const budgetMs=timeline.slots?.[cue.index]?.budgetMs;
    const allowedMs=Math.max(1,(budgetMs??cue.durationMs)-34)*1.25;
    if(scene?.editorDurationFrames===undefined||cue.durationMs<=allowedMs) continue;
    for(let attempt=0;attempt<12&&cue.durationMs>allowedMs;attempt++) {
      const wordCount=cue.text.split(/\s+/u).filter(Boolean).length;
      const suggested=Math.floor(wordCount*allowedMs/cue.durationMs*.96);
      const targetWords=Math.max(1,Math.min(wordCount-1,suggested));
      const shorter=shortenNarrationToWordBudget(cue.text,targetWords);
      if(shorter===cue.text) break;
      cue.text=shorter;
      scene.narrationText=shorter;
      scene.caption=shorter;
      const recovered=await synthesize([cue],work,preset,{
        offline:project.offline||undefined,cacheDir:narrationCacheDir,
        preferredProvider:provider.voiceProvider,
      });
      provider={...provider,...recovered,failures:[...(provider.failures??[]),...(recovered.failures??[])],
        recoveries:[...(provider.recoveries??[]),'locked-cut-narration-shortening',...(recovered.recoveries??[])]};
    }
  }
  const recordedMs=recorded.reduce((sum,cue)=>sum+cue.durationMs,0);
  const generatedMs=generated.reduce((sum,cue)=>sum+cue.durationMs,0);
  const globalTempo=timeline.legacy?Math.max(1,generatedMs/(timeline.budgetMs-recordedMs)):1;
  await processCues(generated,async cue=>{
    const budget=timeline.slots?.[cue.index].budgetMs;
    const tempo=timeline.legacy?globalTempo:Math.max(1,cue.durationMs/Math.max(1,(budget??cue.durationMs)-34));
    if(!Number.isFinite(tempo)) throw new Error(`Narration timing for scene ${cue.index+1} is invalid.`);
    if(!timeline.legacy&&tempo>1.48) {
      throw new Error(`Narration for locked scene ${cue.index+1} still exceeds its cut after automatic shortening. Shorten the scene text or unlock the cut.`);
    }
    if(tempo>1) await normalizedSpeech(cue,work,tempo);
    const {words,aligned}=captionWords(cue.text,cue.words,cue.durationMs,tempo);
    cue.tempo=tempo;
    cue.words=words;
    cue.timingSource=aligned?(tempo>1?provider.timingSource+'-retimed':provider.timingSource):'estimated';
  });

  for(const cue of recorded) {
    const budget=timeline.slots?.[cue.index].budgetMs;
    if(Number.isFinite(budget)&&cue.durationMs>budget) {
      throw new Error(`Scene ${cue.index+1} voice recording exceeds the available cut. Use a shorter recording or extend the scene.`);
    }
    cue.tempo=1;
    cue.words=captionWords(cue.text,undefined,cue.durationMs).words;
    cue.timingSource='owner-recording-estimated';
  }
  await alignLocalSpeech(cues.filter(cue=>cue.ownedAsset||cue.timingSource==='estimated'||cue.tempo>1),work);
  const sceneTimings=timeline.build(drafts);
  for(const cue of cues) cue.offset=sceneTimings[cue.index].voiceStartMs;
  if(!timeline.legacy&&plan.scenes.some(scene=>scene.chapterId)) {
    const fps=framesPerSecond(project);
    plan.scenes=plan.scenes.map((scene,index)=>({...scene,
      durationSeconds:(sceneTimings[index].endFrame-sceneTimings[index].startFrame)/fps}));
  }
  const ownedNarrationSources=recorded.map(cue=>{
    const {id,sha256,label,credit,license,url}=cue.ownedAsset;
    return {id,sha256,label,credit,license,url,kind:'audio',sceneId:cue.sceneId,timingSource:cue.timingSource};
  });
  return {...empty,...provider,cues,sceneTimings,ownedNarrationSources,tempo:Math.max(...cues.map(cue=>cue.tempo)),
    narrationTake:directed?.narrationTake,narrationExtensions:narrationExtensions.extended};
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

async function mixScore(score, voiceTrack, effects, duration, work, mixer, bedGainDb, soft, timedBreaks, fps) {
  const {ffmpeg} = binaries();
  const inputArgs = mixer.music?await importedBedInput(mixer.music,work,duration,'music')
    :['-stream_loop', String(Math.ceil(duration / score.seconds) - 1), '-i', score.file];
  const fade = Math.min(0.35, duration * 0.1);
  const trackFilter='aresample=48000,aformat=channel_layouts=stereo,asetpts=N/SR/TB,apad,atrim=duration='+duration;
  const fades=',afade=t=in:d='+fade+',afade=t=out:st='+(duration-fade)+':d='+fade;
  const filters=['[0:a]'+trackFilter+',volume='+bedGainDb+'dB'+fades+'[score]'];
  let nextInput=1;
  let mix='[score]';
  if(mixer.ambience) {
    inputArgs.push(...await importedBedInput(mixer.ambience,work,duration,'ambience'));
    filters.push('['+(nextInput++)+':a]'+trackFilter+',volume='+(-18+mixer.ambienceDb)+'dB'+fades+'[ambience]');
    filters.push('[score][ambience]amix=inputs=2:normalize=0:duration=first[bed]');
    mix='[bed]';
  }
  if (voiceTrack) {
    inputArgs.push('-i',voiceTrack);
    const compressor=soft?'threshold=0.16:ratio=1.8:attack=9:release=145:makeup=1.15':
      'threshold=0.1:ratio=3:attack=5:release=100:makeup=1.4';
    filters.push('['+(nextInput++)+':a]aformat=channel_layouts=stereo,highpass=f=80,lowpass=f='+(soft?10500:9500)
      + ',acompressor='+compressor+',volume='+mixer.voiceDb+'dB,asplit[sidechain][narration]');
    filters.push(`${mix}[sidechain]sidechaincompress=threshold=${ducking.threshold}:ratio=${ducking.ratio}:attack=${ducking.attack}:release=${ducking.release}[ducked]`);
    filters.push('[ducked][narration]amix=inputs=2:normalize=0:duration=longest[program]');
    mix='[program]';
  }
  if(effects.length){
    const sfx=await writePcmTrack(path.join(work,'transition-fx.wav'),duration,effects);
    inputArgs.push('-i',sfx);
    filters.push('['+nextInput+':a]aformat=channel_layouts=stereo,highpass=f=38,volume=-3dB[effects]');
    filters.push(mix+'[effects]amix=inputs=2:normalize=0:duration=first[master]');
    mix='[master]';
  }
  const exactSamples=Math.round(duration*pcmRate);
  const breakFilters=timedBreaks.length?['asetnsamples=n=240:p=0',...timedBreaks.map(item=>{
    const [start,blackStart,blackEnd,end]=[item.startFrame,item.blackStartFrame,item.blackEndFrame,item.endFrame].map(frame=>frame/fps);
    return `volume='min(1,max(0,max((${blackStart}-t)/${blackStart-start},(t-${blackEnd})/${end-blackEnd})))':eval=frame`;
  })].join(',')+',':'';
  filters.push(mix+'alimiter=limit=0.78:level=disabled:latency=1,'+breakFilters+'apad=whole_len='+exactSamples+
    ',atrim=end_sample='+exactSamples+'[out]');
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

export async function createCreativeAudio(project, plan, work, options={}) {
  const mixer=audioMixInputs(options);
  let duration = Number(project.durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) throw new Error('The soundtrack requires a valid video duration.');
  await mkdir(work, {recursive: true});
  const broadcast=project.productionMode==='universal_studio';
  const fps=framesPerSecond(project);
  let timedBreaks=broadcast?timedBreaksFor(project.prompt,duration,fps):[];
  const timeline=planNarrationTimeline(project,plan.scenes,fps,null,plan.pacing);
  const narration=await createNarration(project,plan,work,timeline,{...options,timedBreaks});
  duration=Number(project.durationSeconds);
  timedBreaks=broadcast?timedBreaksFor(project.prompt,duration,fps):[];
  const hasNarration=narration.cues.length>0;
  const voiceTrack=hasNarration
    ? await writePcmTrack(path.join(work,'narration-track.wav'),duration,narration.programCues??narration.cues) : null;
  const voiceover=voiceTrack?{file:voiceTrack,bytes:(await stat(voiceTrack)).size,
    verifiedCues:narration.cues.length,provider:narration.voiceProvider}:null;
  if(voiceover&&voiceover.bytes<=10000) throw new Error('The verified voiceover file is undersized.');
  const requestedEffects=/\b(?:with|add|include|use)\s+(?:bright|upbeat|energetic|transition|cinematic)?\s*(?:sound effects|whooshes|stingers|percussion|upbeat music)\b/i.test(project.prompt??'');
  const soft=broadcast&&hasNarration&&!plan.fictional&&!requestedEffects;
  const bedGainDb=(hasNarration?(soft&&!mixer.music?-21:ducking.bedGainDb):0)+mixer.musicDb;
  const score=mixer.music?null:await prepareScore(plan,narration.sceneTimings,fps,duration,work,soft);
  const effects=broadcast&&!soft?sfxEvents(plan,narration.sceneTimings,fps,duration):[];
  const mixed=await mixScore(score,voiceTrack,effects,duration,work,mixer,bedGainDb,soft,timedBreaks,fps);
  const preview = path.join(work, 'creative-preview.m4a');
  const waveformDurationSeconds = duration;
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
  const recorded=narration.ownedNarrationSources.length;
  const audioMode=recorded?(recorded===narration.cues.length?'owner-narration-and-score':'mixed-narration-and-score')
    :hasNarration?'synthetic-narration-and-score':'generated-score';
  return {mixed,preview,waveform,waveformDurationSeconds,sceneTimings:narration.sceneTimings,timedBreaks,voiceover,
    failures:narration.failures,recoveries:narration.recoveries,ownedNarrationSources:narration.ownedNarrationSources,
    voiceFallbacks:narration.voiceFallbacks??[],
    narrationTake:narration.narrationTake,narrationExtensions:narration.narrationExtensions??[],
    cachedNarrationCues:narration.cachedCues,
    music:{...ducking,bedGainDb,ducking:hasNarration,profile:mixer.music?'imported':soft?'soft-underscore':'original-score',
      originalSfx:effects.length,sfxCues:[...new Set(effects.map(cue=>cue.kind))],
      source:mixer.music?.label??'Original in-app score',acts:score?.acts??[],crossfadeSeconds:score?.crossfadeSeconds??null},
    audioMode,
    ...(hasNarration ? {voiceName:narration.voiceName,voiceProvider:narration.voiceProvider,
      rate:narration.rate,pitch:narration.pitch,tempo:narration.tempo} : {}),
  };
}
