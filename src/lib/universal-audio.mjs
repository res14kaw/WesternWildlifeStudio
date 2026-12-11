import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import path from 'node:path';
import {programFile} from './studio-runtime.mjs';
import {promisify} from 'node:util';
import {binaries,run} from './media.mjs';
import {sourceMatchError,UNIVERSAL_STUDIO} from './production-mode.mjs';

const execute=promisify(execFile);
const speechRate=48000;
const speechDecodeArgs=['-hide_banner','-nostdin','-v','error','-xerror','-y','-threads','2'];

const speechCommand = Buffer.from([
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()',
  'try {',
  "  $voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' }",
  "  $voice = $voices | Where-Object { $_.VoiceInfo.Name -eq $env:WWS_CREATIVE_VOICE } | Select-Object -First 1",
  '  if (-not $voice) { $voice = $voices | Select-Object -First 1 }',
  "  if (-not $voice) { throw 'No enabled English voice.' }",
  '  $synth.SelectVoice($voice.VoiceInfo.Name)',
  '  $synth.Rate = [int]$env:WWS_CREATIVE_RATE',
  '  $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:WWS_CREATIVE_NARRATION_MANIFEST | ConvertFrom-Json',
  '  $marks = [System.Collections.Generic.List[object]]::new()',
  '  $timings = [System.Collections.Generic.List[object]]::new()',
  '  $synth.add_SpeakProgress({',
  '    param($sender, $word)',
  '    $marks.Add(@{ text = $word.Text; startMs = [int]$word.AudioPosition.TotalMilliseconds })',
  '  })',
  '  foreach ($cue in $manifest) {',
  '    $marks.Clear()',
  '    $synth.SetOutputToWaveFile($cue.destination)',
  '    $synth.Speak([string]$cue.text)',
  '    $synth.SetOutputToNull()',
  '    $timings.Add($marks.ToArray())',
  '  }',
  '  @{ voice = $voice.VoiceInfo.Name; scenes = $timings.ToArray() } | ConvertTo-Json -Depth 5 -Compress',
  '} finally { $synth.Dispose() }',
].join('\n'), 'utf16le').toString('base64');

export function speechPython() {
  const venv=path.join(process.cwd(),'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  return process.env.WWS_TTS_PYTHON||(existsSync(venv)?venv:
    (process.env.WWS_PYTHON||(process.platform==='win32'?'python':'python3')));
}

export function localNarrationRuntime() {
  const local=process.env.LOCALAPPDATA??path.join(homedir(),'AppData','Local');
  const root=process.env.WWS_KIDS_RUNTIME??(process.platform==='win32'?path.join(local,'WesternWildlifeStudio','kids-runtime'):null);
  if(!root) return null;
  const modelHome=path.resolve(root,'models');
  const python=path.resolve(root,'python',process.platform==='win32'?'python.exe':'python3');
  const files=[python,path.join(modelHome,'kokoro-v1.0.int8.onnx'),path.join(modelHome,'voices-v1.0.bin')];
  return files.every(file=>existsSync(file))?{python,modelHome}:null;
}

function neuralSpeechFailure(error,edge,runtime) {
  if(error.code==='ENOENT') return 'Python speech helper is unavailable.';
  if(error.code===78) return 'Local neural voice is not installed.';
  if(error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'Speech timing data exceeded the response limit.';
  if(error.killed||error.code==='ETIMEDOUT') return 'The speech helper timed out.';
  if(error instanceof SyntaxError) return 'The speech helper returned invalid timing data.';
  if(edge) {
    const detail=String(error.stderr??'').trim().split(/\r?\n/u).at(-1);
    if(/^Edge narration service returned HTTP [1-5]\d{2}\.$/u.test(detail)) return detail;
    if([
      'Edge narration timed out.',
      'Edge narration could not connect to the speech service.',
      'Edge narration service returned invalid or empty audio.',
      'Edge narration could not read its manifest or write its audio.',
      'Edge narration rejected the speech manifest or timing data.',
    ].includes(detail)) return detail;
    if(/^ModuleNotFoundError: No module named '(?:edge_tts|aiohttp)'$/u.test(detail)) {
      return 'The Python runtime is missing its bundled Edge speech dependencies.';
    }
  }
  return runtime?'The local neural runtime or model did not pass its speech check.':'Speech synthesis did not complete.';
}

async function neuralSpeech(cues,work,preset,provider,runtime) {
  const edge=provider==='edge-tts';
  const name=edge?'edge':'kokoro';
  const learned=edge&&preset.provider===provider&&/^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/.test(preset.voiceName);
  const voice=edge?process.env.WWS_EDGE_VOICE||(learned?preset.voiceName:preset.edge):kokoroVoice(preset);
  const manifest=path.join(work,name+'-narration.json');
  const chapters=edge&&cues.some(cue=>cue.chapterId)?cues.map(cue=>cue.chapterId??null):undefined;
  await writeFile(manifest,JSON.stringify({voice,rate:preset.rate,pitch:preset.pitch,
    scenes:cues.map(({text})=>text),chapters,modelHome:runtime?.modelHome}),'utf8');
  try {
    for(const [index,cue] of cues.entries()) {
      cue.destination=path.join(work,name+'-'+index+(edge?'.mp3':'.wav'));
      delete cue.words;
      delete cue.wordStarts;
      delete cue.sourceRange;
      await rm(cue.destination,{force:true});
    }
    const {stdout}=await execute(runtime?.python??speechPython(),[programFile('scripts',name+'_narration.py'),manifest],{
      windowsHide:true,timeout:edge?Math.min(725000,30000+cues.length*7000):Math.max(35000,10000+cues.length*7000),
      maxBuffer:1024*1024,
    });
    const marks=JSON.parse(stdout);
    if(!Array.isArray(marks)||marks.length!==cues.length) return {problem:'speech timing response was incomplete'};
    const lastChapterEnd=new Map();
    for(const [index,cue] of cues.entries()) {
      const entry=marks[index];
      if(!chapters) {
        cue.words=entry;
        continue;
      }
      const wholeCue=entry?.file==='edge-'+index+'.mp3';
      const chapterSlice=/^edge-chapter-\d+\.mp3$/.test(entry?.file)&&
        Number.isFinite(entry.startMs)&&Number.isFinite(entry.endMs)&&entry.startMs>=0&&entry.endMs>entry.startMs&&
        entry.startMs>=(lastChapterEnd.get(entry.file)??0);
      if((!wholeCue&&!chapterSlice)||!Array.isArray(entry.words)) {
        return {problem:'speech timing response contained an invalid audio file'};
      }
      cue.destination=path.join(work,entry.file);
      cue.words=entry.words;
      if(chapterSlice) {
        lastChapterEnd.set(entry.file,entry.endMs);
        cue.sourceRange={start:entry.startMs/1000,duration:(entry.endMs-entry.startMs)/1000};
      }
    }
    return {voiceName:voice,voiceProvider:provider,rate:preset.rate,pitch:edge?preset.pitch:0,
      timingSource:edge?'edge-word-boundary':runtime?'estimated':'kokoro-token-alignment'};
  } catch(error) {
    return {problem:neuralSpeechFailure(error,edge,runtime)};
  }
}

export function isKokoroVoiceId(value) {
  return typeof value==='string'&&/^[a-z][fm]_[a-z0-9_]+$/.test(value);
}

const kokoroLanguageLabels={
  a:'American English',b:'British English',e:'Spanish',f:'French',h:'Hindi',
  i:'Italian',j:'Japanese',p:'Brazilian Portuguese',z:'Mandarin Chinese',
};

// Every voice in the pinned voices-v1.0.bin (see scripts/kokoro_narration.py
// VOICES_HASH). The catalogue is the single source the UI selects from and
// the backend validates against, so any listed voice can be requested and
// is passed verbatim to the Python script — never replaced by a default.
const kokoroVoiceIds=[
  'af_alloy','af_aoede','af_bella','af_heart','af_jessica','af_kore','af_nicole','af_nova',
  'af_river','af_sarah','af_sky','am_adam','am_echo','am_eric','am_fenrir','am_liam','am_michael',
  'am_onyx','am_puck','am_santa','bf_alice','bf_emma','bf_isabella','bf_lily','bm_daniel',
  'bm_fable','bm_george','bm_lewis','ef_dora','em_alex','em_santa','ff_siwis','hf_alpha',
  'hf_beta','hm_omega','hm_psi','if_sara','im_nicola','jf_alpha','jf_gongitsune','jf_nezumi',
  'jf_tebukuro','jm_kumo','pf_dora','pm_alex','pm_santa','zf_xiaobei','zf_xiaoni','zf_xiaoxiao',
  'zf_xiaoyi','zm_yunjian','zm_yunxi','zm_yunxia','zm_yunyang',
];
const kokoroVoiceIdSet=new Set(kokoroVoiceIds);
export const KOKORO_VOICES=Object.freeze(kokoroVoiceIds.map(id=>Object.freeze({
  id,
  label:id.slice(3).replace(/^./,letter=>letter.toUpperCase()),
  language:kokoroLanguageLabels[id[0]]??'English',
  gender:id[1]==='f'?'Female':'Male',
})));

function kokoroVoice(preset={}) {
  // An explicitly requested voice (learned preset, then the preset's own
  // Kokoro voice) always wins. WWS_KOKORO_VOICE is only a default for
  // presets that name no voice — using it as an override collapsed every
  // explicitly chosen voice onto one identical sound.
  const learned=preset.provider==='kokoro'&&isKokoroVoiceId(preset.voiceName)?preset.voiceName:null;
  return learned
    ||(isKokoroVoiceId(preset.kokoro)?preset.kokoro:null)
    ||(isKokoroVoiceId(process.env.WWS_KOKORO_VOICE)?process.env.WWS_KOKORO_VOICE:null)
    ||'af_heart';
}

/**
 * Synthesize lines with the real local Kokoro backend
 * (scripts/kokoro_narration.py), one requested voice per line.
 * `lines` is [{voice, text}]; each line's voice is passed through verbatim
 * (in the manifest's per-scene `voices` list) so different characters use
 * different voices. Returns WAV base64 per line. Throws with a readable
 * message when the runtime/model is unavailable — callers must not fall
 * back to a substitute voice, which would hide the failure.
 */
export async function synthesizeKokoroLines(lines,{rate=0}={}) {
  if(!Array.isArray(lines)||!lines.length||lines.length>40) {
    throw new Error('Kokoro voice generation needs between 1 and 40 lines.');
  }
  if(!Number.isInteger(rate)||rate<-20||rate>20) throw new Error('Invalid Kokoro speech rate.');
  for(const line of lines) {
    if(!line||typeof line!=='object') throw new Error('Each Kokoro line needs a voice and text.');
    if(!isKokoroVoiceId(line.voice)||!kokoroVoiceIdSet.has(line.voice)) {
      throw new Error(`Unknown Kokoro voice “${String(line.voice??'')}”. Choose a voice from the Kokoro voice list.`);
    }
    if(typeof line.text!=='string'||!line.text.trim()||line.text.length>500) {
      throw new Error('Each Kokoro line needs text of up to 500 characters.');
    }
  }
  const runtime=localNarrationRuntime();
  const work=await mkdtemp(path.join(tmpdir(),'wws-kokoro-'));
  try {
    const manifest=path.join(work,'kokoro-manifest.json');
    await writeFile(manifest,JSON.stringify({
      voice:lines[0].voice,
      voices:lines.map(line=>line.voice),
      scenes:lines.map(line=>line.text.trim()),
      rate,
      ...(runtime?{modelHome:runtime.modelHome}:{}),
    }),'utf8');
    try {
      await execute(runtime?.python??speechPython(),[programFile('scripts','kokoro_narration.py'),manifest],{
        windowsHide:true,timeout:Math.min(600000,90000+lines.length*20000),maxBuffer:1024*1024,
      });
    } catch(error) {
      if(error.code===78) throw new Error('The local Kokoro voice runtime is not installed on this computer. Run the Studio setup (local-neural-voice) before previewing voices.');
      throw new Error('Kokoro voice generation failed. Check that the local Kokoro runtime and models are installed, then try again.');
    }
    const audio=[];
    for(const [index,line] of lines.entries()) {
      const wav=await readFile(path.join(work,'kokoro-'+index+'.wav'));
      if(wav.length<1000) throw new Error('Kokoro returned empty audio for a line. Please try again.');
      audio.push(Object.freeze({
        voice:line.voice,text:line.text.trim(),mime:'audio/wav',sampleRate:24000,
        bytes:wav.length,wavBase64:wav.toString('base64'),
      }));
    }
    return Object.freeze({
      provider:'kokoro',engine:runtime?'kokoro-onnx':'kokoro-pipeline',sampleRate:24000,
      lines:Object.freeze(audio),
    });
  } finally {
    await rm(work,{recursive:true,force:true}).catch(()=>{});
  }
}

export async function synthesizeDirectedNarration(cues,work,preset,budgetMs) {
  const runtime=localNarrationRuntime();
  if(!runtime) return {reason:'The local Kokoro ONNX voice runtime was unavailable.'};
  const voice=kokoroVoice(preset);
  const manifest=path.join(work,'kokoro-take.json');
  const take={index:'directed',destination:path.join(work,'kokoro-take.wav')};
  try {
    await rm(take.destination,{force:true});
    await writeFile(manifest,JSON.stringify({voice,rate:preset.rate,modelHome:runtime.modelHome,
      scenes:cues.map(({text})=>text),directedBudgetMs:Math.floor(budgetMs)}),'utf8');
    const {stdout}=await execute(runtime.python,[programFile('scripts','kokoro_narration.py'),manifest],{
      windowsHide:true,timeout:65000,maxBuffer:128*1024,
    });
    const {sampleRate,samples,spans}=JSON.parse(stdout);
    if(sampleRate!==24000||!Number.isSafeInteger(samples)||samples<=0||samples*1000>budgetMs*sampleRate||
       !Array.isArray(spans)||spans.length!==cues.length) {
      return {reason:'The timed take did not match its audio or script.'};
    }
    await normalizedSpeech(take,work);
    const pcm=await readFile(take.pcm);
    const bytesPerModelSample=speechRate/sampleRate*2;
    if(pcm.length!==samples*bytesPerModelSample) return {reason:'The take length changed during audio verification.'};
    let previousEnd=0;
    for(const {startSample,endSample} of spans) {
      if(!Number.isSafeInteger(startSample)||!Number.isSafeInteger(endSample)||startSample<previousEnd||
         endSample<=startSample||endSample>samples) return {reason:'The voice scene timings overlapped or were incomplete.'};
      inspectSpeechPcm(pcm.subarray(startSample*bytesPerModelSample,endSample*bytesPerModelSample));
      previousEnd=endSample;
    }
    return {take,spans,sampleRate,voiceProvider:'kokoro',voiceName:voice,rate:preset.rate,pitch:0};
  } catch(error) {
    return {reason:error.code===79?'The whole narration take exceeded the selected runtime at its intended rate.':
      error.code===80?'The local voice runtime could not confirm the take’s scene boundaries.':
        'The local directed take could not pass the speech and timing checks.'};
  }
}

async function offlineSpeech(cues, work, preset) {
  const mac=process.platform==='darwin';
  for(const cue of cues) {
    cue.destination=path.join(work,'offline-'+cue.index+(mac?'.aiff':'.wav'));
    delete cue.words;
    delete cue.wordStarts;
    delete cue.sourceRange;
    await rm(cue.destination,{force:true});
  }
  try {
    if (mac) {
      for(const cue of cues) {
        const script=path.join(work,'say-'+cue.index+'.txt');
        await writeFile(script,cue.text,'utf8');
        await execute('say',['-r',String(Math.round(175*(1+preset.rate/100))),'-o',cue.destination,'-f',script],{timeout:15000});
      }
      return {voiceName:'macOS system voice',voiceProvider:'macos-say',rate:preset.rate,pitch:0};
    }
    if (process.platform !== 'win32') {
      for (const cue of cues) {
        await execute('espeak-ng', ['-v','en-us','-s',String(Math.round(175*(1+preset.rate/100))),'-w',cue.destination,'--',cue.text], {timeout:10000});
      }
      return {voiceName:'eSpeak NG',voiceProvider:'espeak-ng',rate:preset.rate,pitch:0};
    }
    if (!process.env.SystemRoot) return {problem:'Windows speech location is unavailable'};
    const manifest = path.join(work, 'narration-input.json');
    await writeFile(manifest, JSON.stringify(cues.map(({text,destination})=>({text,destination}))), 'utf8');
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const {stdout} = await execute(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', speechCommand], {
      env: {...process.env,WWS_CREATIVE_NARRATION_MANIFEST:manifest,WWS_CREATIVE_VOICE:String(preset.voiceName||''),
        WWS_CREATIVE_RATE:String(Math.round(preset.rate/10))},
      windowsHide: true,
      timeout: Math.min(480000,25000+cues.length*2000),
      maxBuffer: 8 * 1024 * 1024,
    });
    const result=JSON.parse(stdout);
    if(typeof result.voice!=='string'||!result.voice.trim()||result.scenes?.length!==cues.length) {
      return {problem:'Windows speech timing response was incomplete'};
    }
    cues.forEach((cue,index)=>{cue.wordStarts=Array.isArray(result.scenes[index])?result.scenes[index]:[];});
    return {voiceName:result.voice,voiceProvider:'windows-sapi',rate:Math.round(preset.rate/10)*10,pitch:0,
      timingSource:'windows-sapi-word-start'};
  } catch(error) {
    return {problem:error.code==='ENOENT'?'native speech command is unavailable':'native speech synthesis failed'};
  }
}

export function inspectSpeechPcm(pcm,sampleRate=speechRate) {
  if(!Buffer.isBuffer(pcm)||pcm.length%2||pcm.length<Math.max(5001,sampleRate*.24)) {
    throw new Error('The speech provider returned an empty or undersized voiceover.');
  }
  // A stationary sinusoid obeys a second-order recurrence. In short active
  // windows, speech contains a changing combination of frequencies instead.
  const stride=Math.max(1,Math.floor(sampleRate/6000))*2;
  const window=stride*Math.round(sampleRate*2/stride*.1);
  let energized=0,varied=0;
  for(let start=0;start+window<=pcm.length;start+=window) {
    let x2=0,y2=0,xy=0,energy=0;
    let before=pcm.readInt16LE(start),current=pcm.readInt16LE(start+stride);
    for(let offset=start+2*stride;offset<start+window;offset+=stride) {
      const next=pcm.readInt16LE(offset),joint=next+before;
      x2+=current*current;
      y2+=joint*joint;
      xy+=current*joint;
      energy+=(next-current)**2;
      before=current;
      current=next;
    }
    if(x2<65**2*(window/stride)||energy<16**2*(window/stride)||!y2) continue;
    energized+=x2;
    if(1-xy*xy/(x2*y2)>.0004) varied+=x2;
  }
  if(!energized) throw new Error('The speech provider returned silent or inaudible audio.');
  if(varied<energized*.22) throw new Error('The speech provider returned a steady tone instead of spoken narration.');
  return {bytes:pcm.length,durationMs:Math.ceil(pcm.length*1000/(sampleRate*2))};
}

export async function normalizedSpeech(cue,work,tempo=1) {
  const adjusted=tempo>1;
  const output=path.join(work,(adjusted?'paced-':'pcm-')+cue.index+'.raw');
  await run(binaries().ffmpeg,[...speechDecodeArgs,
    ...(adjusted?['-f','s16le','-ar',String(speechRate),'-ac','1']:[]),'-i',adjusted?cue.pcm:cue.destination,
    ...(!adjusted&&cue.sourceRange?['-ss',String(cue.sourceRange.start),'-t',String(cue.sourceRange.duration)]:[]),
    ...(adjusted?['-af','atempo='+tempo.toFixed(6)]:[]),'-ar',String(speechRate),'-ac','1','-f','s16le',output],
  {timeout:12000});
  const verified=inspectSpeechPcm(await readFile(output));
  cue.pcm=output;
  cue.durationMs=verified.durationMs;
  if(cue.wordStarts) {
    // Native speech measures each word's onset. The final highlight ends with the decoded cue.
    cue.words=cue.wordStarts.map((word,index)=>({...word,endMs:cue.wordStarts[index+1]?.startMs??cue.durationMs}));
    delete cue.wordStarts;
  }
}

export async function decodeOwnedNarration(cue,asset,work,budgetMs) {
  const label=`Scene ${cue.index+1} voice recording`;
  if(asset?.kind!=='audio'||typeof asset.path!=='string'||!path.isAbsolute(asset.path)||
    !/^[a-f0-9]{64}$/.test(asset.sha256??'')||!Number.isFinite(asset.duration)||asset.duration<=0) {
    throw new Error(`${label} needs a verified audio file from My media.`);
  }
  if(asset.duration>60||Number.isFinite(budgetMs)&&asset.duration*1000>budgetMs+25) {
    throw new Error(`${label} exceeds the available cut. Use a shorter recording or extend the scene.`);
  }
  cue.destination=asset.path;
  try {await normalizedSpeech(cue,work);}
  catch(error) {
    const reason=/undersized|silent|steady tone/.test(error.message)?'The file is too short, silent, or contains a steady tone.':'The audio could not be decoded.';
    throw new Error(`${label} could not be verified. ${reason}`,{cause:error});
  }
  if(Number.isFinite(budgetMs)&&cue.durationMs>budgetMs) {
    throw new Error(`${label} exceeds the available cut. Use a shorter recording or extend the scene.`);
  }
  cue.ownedAsset=asset;
}

const retryableCueCodes=new Set(['EBUSY','EAGAIN','EINTR','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE']);

export async function processCues(cues,processCue,{retries=1}={}) {
  const attempts=Math.max(0,Math.min(2,Number.isInteger(retries)?retries:1));
  const workers=await Promise.allSettled(Array.from({length:Math.min(cues.length,4)},async(_,worker)=>{
    for(let index=worker;index<cues.length;index+=4) {
      let lastError;
      for(let attempt=0;attempt<=attempts;attempt++) {
        try {
          await processCue(cues[index]);
          lastError=null;
          break;
        } catch(error) {
          lastError=error;
          const retryable=retryableCueCodes.has(error?.code)||
            /temporar(?:y|ily)|timed out|connection reset/iu.test(String(error?.message??''));
          if(!retryable||attempt===attempts) break;
          await new Promise(resolve=>setTimeout(resolve,100*(attempt+1)));
        }
      }
      if(lastError) throw lastError;
    }
  }));
  const failure=workers.find(worker=>worker.status==='rejected');
  if(failure) throw failure.reason;
}

function audioHash(bytes) {return createHash('sha256').update(bytes).digest('hex');}

function cacheFiles(directory,provider,preset,cue) {
  const key=audioHash(JSON.stringify([2,provider,process.platform,preset.provider,preset.voiceName,preset.edge,preset.kokoro,
    preset.rate,preset.pitch,process.env.WWS_EDGE_VOICE,process.env.WWS_KOKORO_VOICE,cue.chapterId,cue.text]));
  const file=path.join(directory,key);
  return {audio:file+'.raw',receipt:file+'.json'};
}

async function cachedSpeech(directory,provider,preset,cue) {
  try {
    const {audio,receipt}=cacheFiles(directory,provider,preset,cue);
    const saved=JSON.parse(await readFile(receipt,'utf8'));
    const bytes=await readFile(audio);
    if(typeof saved.voiceProvider!=='string'||!saved.voiceName||audioHash(bytes)!==saved.sha256) return null;
    return {saved,bytes,durationMs:inspectSpeechPcm(bytes).durationMs};
  } catch {return null;}
}

async function saveSpeechCache(directory,provider,preset,cue,result) {
  const {audio,receipt}=cacheFiles(directory,provider,preset,cue);
  const bytes=await readFile(cue.pcm);
  const stamp=randomUUID();
  const temporary=audio+'.'+stamp+'.tmp';
  const record=receipt+'.'+stamp+'.tmp';
  try {
    await writeFile(temporary,bytes);
    await writeFile(record,JSON.stringify({...result,sha256:audioHash(bytes),words:cue.words}),'utf8');
    await rename(temporary,audio);
    await rename(record,receipt);
  } finally {await Promise.allSettled([rm(temporary,{force:true}),rm(record,{force:true})]);}
}

function matchesVoice(first,second) {
  return ['voiceProvider','voiceName','rate','pitch','timingSource'].every(key=>first[key]===second[key]);
}

export async function synthesizeNarration(cues,work,preset,{offline=process.env.WWS_OFFLINE_TTS==='1',cacheDir,preferredProvider}={}) {
  const runtime=localNarrationRuntime();
  let providers=offline?['kokoro','native speech']:['kokoro','edge-tts','native speech'];
  const preferred=preferredProvider==='windows-sapi'||preferredProvider==='macos-say'||preferredProvider==='espeak-ng'
    ?'native speech':preferredProvider==='kokoro-onnx'?'kokoro':preferredProvider;
  if(providers.includes(preferred)) providers=[preferred,...providers.filter(provider=>provider!==preferred)];
  if(cacheDir) await mkdir(cacheDir,{recursive:true});
  const problems=[];
  for(const provider of providers){
    const voiceCache=provider==='kokoro'&&runtime?'kokoro-onnx-v1':provider;
    const generated=new Map();
    if(cacheDir) await processCues(cues,async cue=>{
      const found=await cachedSpeech(cacheDir,voiceCache,preset,cue);
      if(found) generated.set(cue,found);
    });
    const first=generated.values().next().value;
    for(const [cue,cached] of generated) if(!matchesVoice(first.saved,cached.saved)) generated.delete(cue);
    let missing=cues.filter(cue=>!generated.has(cue));
    const speak=(pending)=>provider==='native speech'?offlineSpeech(pending,work,preset):
      neuralSpeech(pending,work,preset,provider,provider==='kokoro'?runtime:null);
    let result=missing.length?await speak(missing):first.saved;
    if(result.voiceProvider&&first&&!matchesVoice(first.saved,result)) {
      missing=cues;
      generated.clear();
      result=await speak(missing);
    }
    if(!result.voiceProvider) {
      problems.push({provider,reason:result.problem});
      continue;
    }
    try {
      await processCues(missing,cue=>normalizedSpeech(cue,work));
      await processCues([...generated],async ([cue,cached])=>{
        cue.pcm=path.join(work,'pcm-'+cue.index+'.raw');
        await writeFile(cue.pcm,cached.bytes);
        cue.durationMs=cached.durationMs;
        cue.words=cached.saved.words;
      });
      const {voiceName,voiceProvider,rate,pitch,timingSource}=result;
      const metadata={voiceName,voiceProvider,rate,pitch,timingSource};
      if(cacheDir) await processCues(missing,cue=>saveSpeechCache(cacheDir,voiceCache,preset,cue,metadata).catch(()=>{}));
      return {...metadata,cachedCues:generated.size,voiceFallbacks:problems,
        failures:problems.map(()=> 'tts-unavailable'),recoveries:problems.map(()=> 'tts-switch')};
    } catch(error) {
      const reason=/^The speech provider returned/.test(error.message)?error.message:'provider files could not be decoded';
      problems.push({provider,reason});
    }
  }
  const reasons=problems.map(({provider,reason})=>provider+': '+reason).join(' | ');
  throw Object.assign(new Error('Spoken narration could not be verified. '+reasons),{code:'NARRATION_UNAVAILABLE'});
}

const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const searchBudgetMs = 7000;
const npsLicense = 'https://www.nps.gov/aboutus/disclaimer.htm';
const npsAudio =
  'https://www.nps.gov/nps-audiovideo/legacy/mp3/nri/avElement/nri-';

const wordsToIgnore = new Set([
  'about', 'ambient', 'ambience', 'and', 'at', 'audio', 'create', 'field',
  'for', 'from', 'in', 'make', 'music', 'night', 'of', 'on', 'recording',
  'recordings', 'relax', 'relaxing', 'scene', 'short', 'sound', 'soundscape',
  'sounds', 'the', 'vintage', 'video', 'with',
]);
const syntheticAudio = /\b(?:ai[ -]generated|recreation|recreated|simulated|synthesized|sound[ -]design|stock music|music composition generated|text[ -]to[ -]speech|foley|imitat(?:ed|ion)|human[ -]made vocalization)\b/i;
const unwantedSpeech = /\b(?:podcast|audiobook|interview|dialogue|narration|spoken word|documentary audio|pronunciation)\b/i;
const recordingEvidence = /\b(?:field[ -]recording|hydrophone|recorded (?:at|in|by|on|with|from|using)|soundscape|environmental sound|ambient sound|outdoor recording|nature recording)\b/i;
const featuredSound = /\b(?:coo(?:s|ed|ing)?|babbl(?:e|es|ing)|gabbl(?:e|es|ing)|vocalizations?|calls?|calling|howl(?:s|ing)?|hoots?|hooting|chirp(?:s|ing)?|grunts?|grunting|hums?|humming|roar(?:s|ing)?|screech(?:es|ing)?|chest[ -]beat(?:s|ing)?|cries|crying|laughter)\b/i;
const explicitlyAudio = /\b(?:sound(?:s|scape)?|audio|(?:field )?recording)\b/i;

const ocean = /\b(?:seawater|sea|ocean|marine|coastal|reef|offshore|seabed|undersea|bathypelagic|abyssal|hadal)\b/i;

const environments = [
  {id:'underwater', match:/\b(?:underwater|undersea|deep[ -]+(?:ocean|sea)|abyssal|bathypelagic|hadal|hydrophone)\b/i,
    query:'underwater ocean hydrophone field recording', evidence:/\b(?:underwater|undersea|hydrophone|seabed)\b/i},
  {id:'thunder', match:/\b(?:thunderstorms?|rolling thunder|lightning storm|thunder)\b/i,
    query:'thunderstorm rain field recording', evidence:/\b(?:thunderstorms?|rolling thunder|thunder)\b/i},
  {id:'rain', match:/\b(?:rain|rainy|rainfall|drizzle)\b/i,
    query:'rainfall field recording', evidence:/\b(?:rain|rainy|rainfall|drizzle)\b/i},
  {id:'river', match:/\b(?:waterfalls?|brooks?|rivers?|creeks?|rapids)\b/i,
    query:'flowing water stream field recording', evidence:/\b(?:flowing water|waterfalls?|brooks?|rivers?|creeks?|rapids|stream)\b/i},
  {id:'surf', match:/\b(?:surf|ocean waves|ocean|sea|beaches?|coast|shoreline|seashore)\b/i,
    query:'ocean surf shoreline field recording', evidence:/\b(?:ocean waves|ocean surf|seashore|shoreline waves|surf|waves on (?:a|the) beach)\b/i},
  {id:'forest', match:/\b(?:woods|woodlands?|forest|jungle|rainforest|trees)\b/i,
    query:'forest wind woodland field recording', evidence:/\b(?:woods|woodlands?|forest|jungle|rainforest|trees)\b/i},
  {id:'wind', match:/\b(?:desert|canyon|prairie|grassland|tundra|mountain wind)\b/i,
    query:'outdoor wind desert field recording', evidence:/\b(?:outdoor wind|wind|breeze)\b/i},
  {id:'urban', match:/\b(?:streets?|downtown|urban|city|traffic|neighborhood)\b/i,
    query:'city street ambience field recording', evidence:/\b(?:streets?|downtown|urban|city|traffic)\b/i},
  {id:'fire', match:/\b(?:campfire|fireplace|crackling fire)\b/i,
    query:'crackling fire field recording', evidence:/\b(?:campfire|fireplace|crackling fire)\b/i},
];

function nps(source, mediaUrl, label, location = '', credit = 'National Park Service') {
  return {provider:'National Park Service', source, mediaUrl, credit, label, location,
    license:'Public domain (U.S. Government work)', licenseUrl:npsLicense, audioRole:'ambience'};
}

// Small reference recordings are fallback sources for these environments, independent of subject discovery.
const referenceAmbience = {
  underwater: nps('https://www.nps.gov/media/video/view.htm?id=90FE7E1C-68D6-4F83-A73D-AA713159F926',
    'https://www.nps.gov/nps-audiovideo/audiovideo/2f574049-3325-446c-a8ac-2e5b31e9e32f.mp3',
    'Underwater hydrophone ambience · wind at the sea surface', 'Glacier Bay National Park, Alaska, United States',
    'C. Gabriele / National Park Service'),
  thunder: nps('https://www.nps.gov/subjects/sound/sounds-thunder.htm', npsAudio + 'Thunder.mp3',
    'Rain and rolling thunder'),
  rain: {
    provider:'BigSoundBank', source:'https://bigsoundbank.com/rain-under-an-umbrella-s2679.html',
    mediaUrl:'https://bigsoundbank.com/UPLOAD/mp3/2679.mp3', credit:'Pierre Sibanarco',
    location:'Cauterets, France', label:'Street rain heard under an umbrella',
    license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', audioRole:'ambience',
  },
  surf: nps('https://www.nps.gov/subjects/sound/sounds-ocean.htm', npsAudio + 'OceanOlympicNP.mp3',
    'Ocean surf with distant gulls', 'Olympic National Park, Washington, United States'),
  river: nps('https://www.nps.gov/subjects/sound/sounds-stream.htm', npsAudio + 'StreamMUWO.mp3',
    'Flowing forest stream', 'Muir Woods National Monument, California, United States'),
  forest: {
    provider:'BigSoundBank', source:'https://bigsoundbank.com/forest-wind-in-the-trees-s0904.html',
    mediaUrl:'https://bigsoundbank.com/UPLOAD/mp3/0904.mp3', credit:'Joseph Sardin / BigSoundBank',
    location:'Rambouillet Forest, France', label:'Forest wind through trees',
    license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', audioRole:'ambience',
  },
};

const neutralRoomTone = {
  provider:'BigSoundBank', source:'https://bigsoundbank.com/inside-a-house-s0750.html',
  mediaUrl:'https://bigsoundbank.com/UPLOAD/mp3/0750.mp3', credit:'Joseph Sardin / BigSoundBank',
  location:'', label:'Indoor room tone, sourced separately',
  license:'CC0 1.0', licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/', audioRole:'ambience',
  expectedHash:'600897faf1e63eeba987e027ea48b5b35592187ac00258bb5625c77214ed8e28',
};

const infant = /\b(?:bab(?:y|ies)|infants?|newborns?)\b/i;
const infantCoo = /\b(?:coo(?:s|ed|ing)?|babbl(?:e|es|ing)|gabbl(?:e|es|ing)|gurgles?|gurgling)\b/i;
const gorilla = /\b(?:gorillas?|silverbacks?)\b/i;
const eagle = /\beagles?\b/i;
const otherAnimal = /\b(?:gorillas?|gibbons?|apes?|chimpanzees?|monkeys?|orangutans?|birds?|eagles?|dogs?|cats?|whales?|dolphins?|calv(?:es|e)|pups?|kittens?|chicks?|ducklings?)\b/i;
const soundCues = [
  infantCoo, /\b(?:cr(?:y|ies|ying))\b/i, /\b(?:laughter|laughing)\b/i,
  /\b(?:grunt(?:s|ing)?|grunted)\b/i, /\bchest[ -]beat(?:s|ing)?\b/i,
  /\b(?:humming|hum|singing)\b/i, /\b(?:roar(?:s|ing)?|roared)\b/i,
  /\b(?:howl(?:s|ing)?|howled)\b/i, /\b(?:chirp(?:s|ing)?|chirped)\b/i,
  /\b(?:hoot(?:s|ing)?|hooted)\b/i, /\bscreech(?:es|ing|ed)?\b/i,
];
const babyAudioPage = 'https://commons.wikimedia.org/wiki/File:Gabbling_baby_2_months_old.ogg';
const gorillaPaper = 'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0144197';
const subjectRecordings = [
  {
    matches:(subject)=>infant.test(subject) && infantCoo.test(subject) && !otherAnimal.test(subject),
    subject:infant, sound:infantCoo, query:'infant baby cooing', alternate:'infant baby babbling',
    reject:/\b(?:crying|screeching|sneezing|toddler|dog|bird|gorilla|parrot)\b/i,
    reference:{
      provider:'Wikimedia Commons / PDSounds', source:babyAudioPage,
      mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/2/2a/Gabbling_baby_2_months_old.ogg',
      credit:'stephan', location:'', label:'Two-month-old infant gabbling',
      license:'Public domain (released by the recordist)', licenseUrl:babyAudioPage+'#Licensing',
      expectedHash:'9bd0e403ba420c4b478d7855d6bb01ee9cb3cef333cad55c0e2030bf1f08ae11',
    },
  },
  {
    matches:(subject)=>gorilla.test(subject), subject:gorilla,
    sound:/\b(?:humming|singing|vocalizations?|calls?|calling|grunts?|grunting|chest[ -]beats?|chest[ -]beating)\b/i,
    query:'gorilla vocalizations field recording', alternate:'gorilla grunts humming',
    reject:/\b(?:chimpanzee|pronunciation|human imitation)\b/i,
    referenceExcluded:/\b(?:eastern|mountain|cross river|chest[ -]beat(?:s|ing)?|grunt(?:s|ing)?|roar(?:s|ing)?)\b/i,
    reference:{
      provider:'PLOS One', source:gorillaPaper+'#sec015',
      mediaUrl:'https://journals.plos.org/plosone/article/file?id=10.1371%2Fjournal.pone.0144197.s001&type=supplementary',
      credit:'Eva Maria Luef, Thomas Breuer and Simone Pika / PLOS One, S1 File',
      location:'Mondika, Republic of the Congo', label:'Wild western lowland gorilla singing while feeding',
      license:'CC BY 4.0', licenseUrl:'https://creativecommons.org/licenses/by/4.0/',
      expectedHash:'f5e0488b2c23e69cd11a58b74ec78ea6b2fe64cc815be5bdb74205b5cbd62f9b',
    },
  },
  {
    matches:(subject)=>eagle.test(subject), subject:eagle, sound:featuredSound,
    query:'eagle call field recording', alternate:'eagle vocalizations',
    reject:/\b(?:hawk|red-tailed|imitation|mimic)\b/i,
  },
];

const rainBackup = {
  provider:'Wikimedia Commons', source:'https://commons.wikimedia.org/wiki/File:SV100344.ogg',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/a/a0/SV100344.ogg',
  credit:'Shizhao', location:'', label:'Field recording of falling rain',
  license:'Public domain (dedicated by the recordist)',
  licenseUrl:'https://commons.wikimedia.org/wiki/File:SV100344.ogg#Licensing', audioRole:'ambience',
};

const jazzReference = {
  provider:'Wikimedia Commons', source:'https://commons.wikimedia.org/wiki/File:Jazz-Guitar.ogg',
  mediaUrl:'https://upload.wikimedia.org/wikipedia/commons/4/40/Jazz-Guitar.ogg',
  credit:'Serolillo', location:'', label:'Original instrumental jazz guitar',
  license:'CC BY 2.5', licenseUrl:'https://creativecommons.org/licenses/by/2.5/', audioRole:'music',
};

function terms(value) {
  return [...new Set(String(value ?? '').toLowerCase().match(/[a-z][a-z0-9-]{1,}/g) ?? [])]
    .filter(word => !wordsToIgnore.has(word));
}

function queryText(value, plain) {
  return plain(value).replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function looksLikeAudio(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      /\.(?:mp3|wav|flac|ogg|oga|opus|m4a)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function sourceLocation(value, plain) {
  return plain(value).match(/\b(?:recorded in|recorded at|recording location\s*:)\s+([^.!?\r\n]{3,120})/i)?.[1] ?? '';
}

function rationale(intent, plain) {
  const supplied = Array.isArray(intent.audioQueries) ? intent.audioQueries : [];
  const full = [intent.audioContext, intent.setting, intent.subject, intent.primarySubject].map(plain).join(' ');
  const requested = [intent.prompt, intent.subject, intent.primarySubject].map(plain).join(' ');
  const prompt = [requested, plain(intent.audioContext)].join(' ');
  const environment = environments.find(item => item.match.test(full));
  const marine = environment?.id === 'underwater' && ocean.test(full);
  const music = intent.audioKind === 'music';
  const subject = plain(intent.primarySubject || intent.subject);
  const profile = music ? null : subjectRecordings.find(item=>item.matches(prompt));
  const requestedCues = soundCues.filter(cue => cue.test(requested));
  const requestedSubtype = profile?.referenceExcluded?.exec(requested)?.[0];
  const explicitVocal = featuredSound.test(requested) || requestedCues.length > 0;
  const soundRequested = explicitVocal || explicitlyAudio.test(requested);
  const focusedRecording = !music && Boolean(profile || explicitVocal || !environment && soundRequested);
  const keywords = terms(music ? subject.replace(/\b(?:street|rainy|rain|city|fire|forest|river|cafe)\b/gi, '') : subject);
  const jazz = music && /\bjazz\b/i.test(full);
  const instrument = music ? full.match(/\b(?:pianos?|guitars?|saxophones?|trumpets?|clarinets?|violins?|cellos?|flutes?|drums?)\b/i)?.[0].toLowerCase().replace(/s$/, '') : null;
  const specific = queryText(focusedRecording ? subject + ' field recording' : supplied[0] || subject, plain);
  const broad = queryText(profile?.query || (music ? (jazz ? (instrument ? instrument + ' ' : '') + 'instrumental jazz' : supplied[1] || subject)
    : environment?.query || supplied[1] || subject + ' field recording'), plain);
  const queries = [...new Set([specific, broad, profile?.alternate].filter(Boolean))];
  const reference = profile && !requestedSubtype && requestedCues.every(cue=>cue.test(profile.reference.label)) ? profile.reference : null;
  return {environment, marine, music, keywords, jazz, instrument, queries, profile, focusedRecording, soundRequested, reference,
    requestedCues, requestedSubtype,
    location:plain(intent.location?.label)};
}

function matchScore(candidate, context) {
  const title = candidate.label;
  const description = candidate.description || '';
  const evidence = title + ' ' + description;
  if (/\b(?:ai[ -]generated|text[ -]to[ -]speech)\b/i.test(evidence) || unwantedSpeech.test(title)) return 0;
  if (!context.music && syntheticAudio.test(evidence)) return 0;
  const tokens = new Set(terms(evidence));
  const matched = context.keywords.filter(keyword => tokens.has(keyword)).length;
  if (context.music) {
    if (context.jazz && !/\bjazz\b/i.test(evidence)) return 0;
    if (context.instrument && !tokens.has(context.instrument)) return 0;
    if (!context.jazz && (context.keywords.length ? !matched : !/\b(?:music|instrumental)\b/i.test(evidence))) return 0;
    // Music needs positive recording/composition ownership evidence from its own source.
    if (!candidate.originalMusic || /\b(?:digitized|remaster(?:ed)?|gramophone record|cover recording|cover of|national anthem)\b/i.test(evidence)) return 0;
    return 30 + matched * 5 + (/\binstrumental\b/i.test(evidence) ? 8 : 0);
  }
  if (context.focusedRecording) {
    if (unwantedSpeech.test(evidence) || /\b(?:electronic music|soundtrack|playlist|audio drama)\b/i.test(title)) return 0;
    if (!context.requestedCues.every(cue => cue.test(evidence))) return 0;
    if (context.profile) {
      const {subject,sound,reject}=context.profile;
      if (!subject.test(evidence) || !sound.test(evidence) || reject.test(evidence)) return 0;
      if (context.requestedSubtype && !evidence.toLowerCase().includes(context.requestedSubtype.toLowerCase())) return 0;
      return 45 + matched * 6 + (subject.test(title) && sound.test(title) ? 10 : 0);
    }
    return matched >= Math.max(1, Math.ceil(context.keywords.length * 0.5)) &&
      (recordingEvidence.test(evidence) || featuredSound.test(title)) ? 25 + matched*6 : 0;
  }
  if (/\b(?:song|instrumental|electronic music|soundtrack|piano music|playlist)\b/i.test(title)) return 0;
  if (context.environment) {
    if (!context.environment.evidence.test(evidence)) return 0;
    if (context.marine && !ocean.test(evidence)) return 0;
    // Quiet underwater ambience should not be an isolated species or engine demonstration.
    if (context.environment.id === 'underwater' &&
        /\b(?:whale calls?|whale song|dolphin clicks?|ship noise|ship traffic|boat engine|boat motors?|marine mammal vocalizations?)\b/i.test(title)) return 0;
    if (!recordingEvidence.test(evidence)) return 0;
    return 35 + matched * 3 + (context.environment.evidence.test(title) ? 12 : 0);
  }
  if (matched < Math.max(1, Math.ceil(context.keywords.length * 0.5)) || !recordingEvidence.test(evidence)) return 0;
  return 20 + matched * 6;
}

function rank(candidates, context) {
  const seen = new Set();
  return candidates.map(candidate => {
    const match = matchScore(candidate, context);
    const local = context.location && candidate.location?.toLowerCase().includes(context.location.toLowerCase());
    return {candidate, match, score:match + (local ? 30 : 0)};
  }).filter(item => item.match > 0).sort((a, b) => b.score - a.score)
    .map(item => item.candidate)
    .filter(item => item.mediaUrl && !seen.has(item.mediaUrl) && seen.add(item.mediaUrl));
}

async function commonsAudio(query, {getJson, openLicense, plain}, deadline) {
  const data = await getJson('https://commons.wikimedia.org/w/api.php', {
    action:'query', generator:'search', gsrnamespace:6, gsrlimit:8, prop:'imageinfo',
    iiprop:'url|mime|size|extmetadata',
    iiextmetadatafilter:'Artist|Credit|LicenseUrl|ImageDescription|ObjectName|Categories|Restrictions|Copyrighted|LicenseShortName',
    gsrsearch:query + ' filetype:audio', format:'json', formatversion:2,
  }, {attempts:1, deadline});
  return (data.query?.pages ?? []).flatMap(page => {
    const item = page.imageinfo?.[0];
    if (!/^(?:audio\/|application\/ogg$)/.test(item?.mime ?? '') || item.size > MAX_MEDIA_BYTES || !looksLikeAudio(item.url)) return [];
    const meta = item.extmetadata || {};
    const value = key => plain(meta[key]?.value);
    const source=item.descriptionurl || 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(page.title);
    const license = openLicense(value('LicenseUrl')) || (/^false$/i.test(value('Copyrighted')) && /^public domain$/i.test(value('LicenseShortName'))
      ? {license:'Public domain',licenseUrl:source+'#Licensing'} : null);
    const credit = value('Artist');
    const rightsFlags = value('Restrictions');
    if (!license || !credit || rightsFlags) return [];
    const label = value('ObjectName') || plain(page.title.replace(/^File:/, '').replace(/\.[^.]+$/, ''));
    const description = [value('ImageDescription'), value('Categories'), value('Credit')].join(' ');
    return [{...license, mediaUrl:item.url, source, credit,
      label, description, provider:'Wikimedia Commons', location:sourceLocation(value('ImageDescription'), plain),
      originalMusic:/\b(?:own work|original composition|written and (?:recorded|played|performed) by)\b/i.test(value('Credit') + ' ' + value('ImageDescription'))}];
  });
}

async function archiveAudio(query, {getJson, openLicense, plain}, deadline) {
  const bits = terms(query).slice(0, 5).map(term => /(field|recording|soundscape)/.test(term) ? '' : term).filter(Boolean);
  if (!bits.length) return [];
  const search = bits.map(word => '"' + word + '"').join(' AND ');
  const data = await getJson('https://archive.org/advancedsearch.php', {
    q:'mediatype:audio AND (' + search + ') AND (licenseurl:*creativecommons.org*)',
    fl:'identifier,title', rows:5, page:1, output:'json',
  }, {attempts:1, deadline});
  const records = (data.response?.docs ?? []).filter(item => /^[A-Za-z0-9_.-]+$/.test(item.identifier)).slice(0, 3);
  return flatten(await Promise.allSettled(records.map(async ({identifier}) => {
    const record = await getJson('https://archive.org/metadata/' + identifier, {}, {attempts:1, deadline});
    const entry = record.metadata || {};
    const source = 'https://archive.org/details/' + identifier;
    const license = openLicense(Array.isArray(entry.licenseurl) ? entry.licenseurl[0] : entry.licenseurl);
    const credit = plain(entry.creator);
    const label = plain(entry.title);
    const description = [plain(entry.description), plain(entry.subject)].join(' ');
    if (!license || !credit || !label) return [];
    const originals = (record.files || []).filter(item => item.source === 'original' &&
      /\.(?:mp3|wav|flac|ogg|oga|opus|m4a)$/i.test(item.name) && !item.name.includes('/') && !item.name.includes('\\') &&
      Number(item.size) > 0 && Number(item.size) <= MAX_MEDIA_BYTES && (!item.private || item.private === 'false'));
    // A license on an upload does not identify individual songs in a compilation.
    if (originals.length !== 1) return [];
    const mediaUrl = 'https://archive.org/download/' + identifier + '/' + encodeURIComponent(originals[0].name);
    return [{...license, mediaUrl, source, credit, label, description, provider:'Internet Archive',
      location:plain(entry.coverage) || sourceLocation(description, plain), originalMusic:
        /\b(?:original (?:composition|song|music)|composed and (?:recorded|performed) by)\b/i.test(description)}];
  })));
}

async function openverseAudio(query, context, {getJson, openLicense, plain}, deadline) {
  let data;
  try {
    // 8-second timeout guard (shared catalog deadline or a fresh 8s cap):
    // slow Openverse audio search contributes nothing instead of aborting.
    data = await getJson('https://api.openverse.org/v1/audio/', {
      q:query, page_size:8, license:'cc0,pdm,by,by-sa', mature:false,
      ...(context.music ? {category:'music'} : {}),
    }, {attempts:1, deadline:deadline??AbortSignal.timeout(8000)});
  } catch(error) {
    if(error?.name==='TimeoutError'||error?.name==='AbortError'||error?.providerReason==='timed out') return [];
    throw error;
  }
  return (data.results ?? []).flatMap(item => {
    if (!looksLikeAudio(item.url)) return [];
    const host = new URL(item.url).hostname;
    // The shared validator independently limits redirects. Indexed results cannot confer provider permission.
    if (!/^(?:[a-z0-9-]+\.)*(?:wikimedia\.org|archive\.org)$/.test(host)) return [];
    const license = openLicense(item.license_url);
    const description = (item.tags || []).map(tag => plain(tag.name)).join(' ');
    const credit = plain(item.creator);
    const label = plain(item.title);
    if (!license || !credit || !label || !item.foreign_landing_url) return [];
    return [{...license, mediaUrl:item.url, source:item.foreign_landing_url, credit, label, description,
      provider:'Openverse / ' + plain(item.source || item.provider), location:'', originalMusic:false}];
  });
}

async function freesoundAudio(query, context, settings, {getJson, openLicense, plain}, deadline) {
  const token = settings.freesound ?? settings.freesoundKey ?? settings.freesoundApiKey;
  if (!(token && settings.freesoundCommercial === true)) return [];
  const data = await getJson('https://freesound.org/apiv2/search/', {
    query, filter:'license:("Creative Commons 0" OR "Attribution") duration:['+(context.focusedRecording?'1.1':'9')+' TO 300]',
    fields:'id,name,description,tags,username,license,url,previews', page_size:10, sort:'score',
  }, {attempts:1, deadline, headers:{Authorization:'Token ' + token}});
  return (data.results ?? []).flatMap(item => {
    const license = openLicense(item.license);
    const mediaUrl = item.previews?.['preview-hq-mp3'] ?? item.previews?.['preview-hq-ogg'];
    const credit = plain(item.username);
    const label = plain(item.name);
    const description = [plain(item.description), ...((item.tags || []).map(plain))].join(' ');
    if (!license || !looksLikeAudio(mediaUrl) || !credit || !label || !item.url) return [];
    return [{...license, mediaUrl, source:item.url, credit, label, description, provider:'Freesound',
      location:sourceLocation(item.description, plain), originalMusic:context.music &&
        /\b(?:my original (?:composition|song|music)|i (?:composed|wrote) (?:and recorded )?this)\b/i.test(description)}];
  });
}

async function jamendoMusic(query, context, settings, {getJson, openLicense, plain}, deadline) {
  // Jamendo's standard API terms allow free noncommercial access only.
  const clientId = settings.jamendo;
  if (!context.music || settings.jamendoCommercial !== true || !clientId) return [];
  const data = await getJson('https://api.jamendo.com/v3.0/tracks/', {
    client_id:clientId, search:query, format:'json', limit:6, ccnc:false, ccnd:false, ccsa:false,
    content_id_free:true, vocalinstrumental:'instrumental', audiodlformat:'mp32',
    include:'musicinfo', groupby:'artist_id', durationbetween:'12_600',
  }, {attempts:1, deadline});
  if (data.headers?.status !== 'success' || !Array.isArray(data.results)) return [];

  return data.results.slice(0, 6).flatMap(item => {
    const id = String(item.id ?? '');
    const duration = Number(item.duration);
    const musicInfo = item.musicinfo ?? {};
    if (!/^\d{1,12}$/.test(id) || !Number.isFinite(duration) || duration < 12 || duration > 600 ||
        item.audiodownload_allowed !== true || item.content_id_free !== true ||
        musicInfo.vocalinstrumental !== 'instrumental') return [];
    const license = openLicense(item.license_ccurl);
    const ccReuse = /^https:\/\/creativecommons\.org\/(?:licenses\/by\/(?:[1-4]\.0|2\.5)(?:\/[a-z-]+)?|publicdomain\/zero\/1\.0)\/$/;
    if (!license || !ccReuse.test(license.licenseUrl)) return [];
    const artist = plain(item.artist_name);
    const label = plain(item.name);
    if (!artist || !label) return [];

    let download;
    try { download = new URL(item.audiodownload); }
    catch { return []; }
    if (download.protocol !== 'https:' || download.port || download.username || download.password ||
        download.search || download.hash || !/^prod-[1-9][0-9]{0,3}\.storage\.jamendo\.com$/.test(download.hostname) ||
        download.pathname !== '/download/track/' + id + '/mp32/') return [];

    const tags = musicInfo.tags ?? {};
    const description = ['Instrumental', ...['genres','instruments','vartags'].flatMap(key =>
      Array.isArray(tags[key]) ? tags[key].slice(0, 10).map(plain) : [])].join(' ');
    return [{...license, mediaUrl:download.href, source:'https://www.jamendo.com/track/' + id,
      credit:artist + ' / Jamendo Music', label, description, provider:'Jamendo Music', location:'',
      originalMusic:true, contentIdFreeReported:true}];
  });
}
function flatten(settled) {
  return settled.flatMap(item => item.status === 'fulfilled' ? item.value : []);
}

async function search(context, settings, helpers) {
  if (!context.queries.length) return [];
  const [specific, broad = specific, alternate] = context.queries;
  // Search calls share a small budget. Slow public catalogs cannot hold the renderer indefinitely.
  const deadline = AbortSignal.timeout(searchBudgetMs);
  return flatten(await Promise.allSettled([
    commonsAudio(specific, helpers, deadline),
    ...(specific === broad ? [] : [commonsAudio(broad, helpers, deadline)]),
    ...(alternate ? [commonsAudio(alternate,helpers,deadline)] : []),
    archiveAudio(specific, helpers, deadline),
    openverseAudio(broad, context, helpers, deadline),
    freesoundAudio(broad, context, settings, helpers, deadline),
    jamendoMusic(broad, context, settings, helpers, deadline),
  ]));
}

export async function discoverUniversalAudio(intent, settings, helpers) {
  if (intent.productionMode===UNIVERSAL_STUDIO) return null;
  const context = rationale(intent, helpers.plain);
  const matches = rank(await search(context, settings, helpers), context).slice(0, 4);
  const environmental = context.environment?.id === 'rain' ? [referenceAmbience.rain, rainBackup]
    : (context.environment?.id === 'underwater' && !context.marine ? [] : [referenceAmbience[context.environment?.id]].filter(Boolean));
  const media = ({description:_description, originalMusic:_originalMusic, ...asset}) => asset;
  if(context.focusedRecording){
    const candidates=[context.reference,...matches].filter(Boolean).map(asset=>({...media(asset),audioRole:'featured'}));
    const [foreground]=await helpers.validate(candidates,'ambience',1);
    if(foreground) return {call:null,ambience:foreground};
    const [call]=await helpers.validate(candidates,'call',1);
    if(call){
      const [bed]=await helpers.validate([...environmental,neutralRoomTone],'ambience',1);
      if(bed) return {call,ambience:bed};
    }
    if(context.soundRequested){
      throw sourceMatchError('No verified, reusable recording matched the sound requested for '+helpers.plain(intent.primarySubject||intent.subject)+'.');
    }
  }
  const fallback = context.jazz && (!context.instrument || context.instrument === 'guitar') ? [jazzReference] : [];
  const usable = (context.focusedRecording ? [] : matches).map(asset => ({
    ...media(asset), audioRole:context.music ? 'music' : 'ambience',
  }));
  const backgroundOnly = !context.environment && !context.soundRequested ? [neutralRoomTone] : [];
  const [ambience] = await helpers.validate([...usable, ...(context.music ? fallback : [...environmental,...backgroundOnly])], 'ambience', 1);
  if (!ambience) {
    const requested = context.music ? 'music for this genre' : context.environment?.query ?? 'a soundscape for this topic';
    throw sourceMatchError('No verified, reusable recording was available for ' + requested + '.');
  }
  const [background] = context.music && environmental.length ? await helpers.validate(environmental, 'ambience', 1) : [];
  return {call:null, ambience, ...(background ? {background} : {})};
}
