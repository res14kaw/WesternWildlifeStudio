import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {inferProductionMode,WILDLIFE_YOUTUBE,UNIVERSAL_STUDIO} from './production-mode.mjs';

const MAX_RUNS=160;
const MAX_BYTES=2*1024*1024;
const MAX_SEARCH_ROWS=24;
const modelVoice=/^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]{2,60}Neural$/;
const queues=new Map();
const privateText=/(?:https?:\/\/|[\w+.-]+@[\w.-]+\.[A-Za-z]{2,}|[A-Z]:[\\/]|(?:api[ _-]?key|secret|password|access[ _-]?token)\s*[:=]|\b(?:GOCSPX-|AIza|ya29\.|ghp_|sk_|sk-[A-Za-z]|Bearer\s+)|[A-Za-z0-9_-]{72,})/i;
const idPattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,120}$/;
const voiceProviders=new Set(['edge-tts','kokoro','windows-sapi','macos-say','espeak-ng']);
const visualTransitions=new Set(['cut','cross-dissolve','whip-pan','zoom-punch']);
const qaStates=new Set(['pending','pass','fail']);
const runStates=new Set(['started','prepared','finished','failed','interrupted']);
const failureKinds=new Set(['visual-no-match','source-audio-no-match','provider-unavailable','tts-unavailable',
  'render-failed','qa-failed','io-failed','unexpected']);
const recoveryKinds=new Set(['query-simplification','asset-retry','tts-switch','illustration-fallback']);
const recoverFor=new Map([['visual-no-match','query-simplification'],['provider-unavailable','asset-retry'],
  ['tts-unavailable','tts-switch']]);

function text(value,max) {
  if(typeof value!=='string' || privateText.test(value)) return '';
  return value.replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu,' ').trim().slice(0,max);
}

function key(value) {
  return typeof value==='string'?value.toLocaleLowerCase().replace(/\s+/g,' ').trim():'';
}

function number(value,min,max) {
  return typeof value==='number' && Number.isFinite(value) && value>=min && value<=max ? value : null;
}

function strings(values,max=12,width=135) {
  const seen=new Set();
  return (Array.isArray(values)?values:[]).slice(0,80).flatMap(value=>{
    const clean=text(typeof value==='string'?value:value?.query,width);
    if(!clean || seen.has(key(clean))) return [];
    seen.add(key(clean));
    return [clean];
  }).slice(0,max);
}

function route(project) {
  if(project.productionMode===WILDLIFE_YOUTUBE || project.productionMode===UNIVERSAL_STUDIO) return project.productionMode;
  return inferProductionMode({...project,prompt:project.prompt || project.subject || ''});
}

export function learnerCategory(project) {
  const prompt=[project.prompt,project.subject].filter(Boolean).join(' ');
  if(route(project)===WILDLIFE_YOUTUBE) return project.species?'field-species':'nature-ambience';
  if(/\b(?:president|historical|biography|inauguration|historical documentary)\b/i.test(prompt)) return 'history';
  if(/\b(?:science|experiment|clouds?|photosynthesis|astronomy)\b/i.test(prompt)) return 'science';
  if(/\b(?:kids|children|childrens|toddlers|preschool)\b/i.test(prompt)) return 'kids';
  if(/\b(?:comedy|funny|humorous|jokes?|skits?|laugh(?:s|ing|ter)?)\b/i.test(prompt)) return 'comedy';
  if(/\b(?:how to|tutorial|walkthrough|step-by-step|recipe|demonstrat(?:e|ion))\b/i.test(prompt)) return 'tutorial';
  if(/\b(?:explain\w*|how (?:does|do)|why|history of|what (?:is|are)|comparison)\b/i.test(prompt)) return 'explainer';
  if(/\b(?:stor(?:y|ies)|imagin\w*|fantasy|fiction\w*|animated|cartoon)\b/i.test(prompt)) return 'story';
  return 'general';
}

export function classifyLearnerFailure(error) {
  const code=String(error?.code || '').toUpperCase();
  const message=String(error?.message || '');
  if(code==='SOURCE_MATCH_UNAVAILABLE') return /\b(?:audio|sound|recording)\b/i.test(message)?'source-audio-no-match':'visual-no-match';
  if(/\b(?:narration|tts|voice provider|speech provider)\b/i.test(message)) return 'tts-unavailable';
  if(/^(?:EACCES|EPERM|ENOSPC|ENOENT|EBUSY)$/.test(code)) return 'io-failed';
  if(/TIMEOUT|UNAVAILABLE|RATE_LIMIT/.test(code) || /\b(?:provider unavailable|rate limit|timed out)\b/i.test(message)) return 'provider-unavailable';
  if(/\b(?:remotion|chromium|renderer|ffmpeg|render)\b/i.test(message)) return 'render-failed';
  return 'unexpected';
}

function searchEvidence(search) {
  const found=(Array.isArray(search.discovery)?search.discovery:[]).slice(0,MAX_SEARCH_ROWS).flatMap(row=>{
    const query=text(row?.query,180);
    if(!query || !['searched','unavailable'].includes(row.state)) return [];
    return [{query,provider:text(row.provider,60),kind:row.kind==='clip'?'clip':'photo',state:row.state,
      possibleMatches:number(row.possibleMatches,0,1000),verifiedMatches:number(row.verifiedMatches,0,100),
      hdMatches:number(row.hdMatches,0,100),lowResolutionRejected:number(row.lowResolutionRejected,0,1000),
      qualityRejected:number(row.qualityRejected,0,1000)}];
  });
  const attempted=found.length || number(search.attempted,0,1000) || 0;
  const completed=found.filter(row=>row.state==='searched' && row.verifiedMatches!==null);
  const hitQueries=completed.filter(row=>row.verifiedMatches>0).length;
  const missedQueries=completed.length-hitQueries;
  const measured=completed.length;
  const sizes=(Array.isArray(search.subjectAssets)?search.subjectAssets:[]).slice(0,120).flatMap(asset=>{
    const width=number(asset?.width,640,16000),height=number(asset?.height,1,16000);
    return width&&height?[{width,height,kind:asset.kind==='clip'?'clip':'photo'}]:[];
  });
  const bestAsset=sizes.sort((a,b)=>b.width*b.height-a.width*a.height)[0]??null;
  return {queries:strings(search.queries),discovery:found,attempted,hits:number(search.hits,0,120),
    hitQueries,missedQueries,unavailable:found.filter(row=>row.state==='unavailable').length,
    hdClipMatches:found.filter(row=>row.kind==='clip').reduce((sum,row)=>sum+(row.hdMatches??0),0),
    hdAssets:sizes.filter(({width,height})=>Math.max(width,height)>=1920&&Math.min(width,height)>=1080).length,
    bestAsset,
    lowResolutionRejections:found.reduce((sum,row)=>sum+(row.lowResolutionRejected??0),0),
    hitRate:measured?hitQueries/measured:null,failRate:measured?missedQueries/measured:null,
    ...(search.skipped===true?{skipped:true}:{})};
}

function narrationEvidence(narration) {
  const provider=narration.provider ?? narration.voiceProvider;
  const rate=typeof narration.rate==='string' && /^[+-]?\d{1,2}%$/.test(narration.rate)?Number(narration.rate.slice(0,-1)):narration.rate;
  const sceneTimings=(Array.isArray(narration.sceneTimings)?narration.sceneTimings:[]).slice(0,20).flatMap(cue=>{
    const voiceDurationMs=number(cue?.voiceDurationMs,0,3_600_000);
    if(voiceDurationMs===null) return [];
    return [{voiceDurationMs, wordCount:Array.isArray(cue.words)?cue.words.length:(number(cue.wordCount,0,500)??0)}];
  });
  const spokenMs=sceneTimings.reduce((sum,cue)=>sum+cue.voiceDurationMs,0);
  const words=sceneTimings.reduce((sum,cue)=>sum+cue.wordCount,0);
  return {provider:voiceProviders.has(provider)?provider:null,voiceName:text(narration.voiceName,75),
    rate:number(rate,-50,50),pitch:number(narration.pitch,-20,20),tempo:number(narration.tempo,0.3,4),sceneTimings,
    wordsPerMinute:spokenMs&&words?Math.round(words*60000/spokenMs):null};
}

function musicEvidence(music) {
  return {threshold:number(music.threshold,0,1),ratio:number(music.ratio,1,40),
    attack:number(music.attack,0,5000),release:number(music.release,0,5000),
    bedGainDb:number(music.bedGainDb,-80,20),targetLufs:number(music.targetLufs,-50,0),
    ducking:typeof music.ducking==='boolean'?music.ducking:null};
}

function allowedValues(entries,allowed) {
  return [...new Set((Array.isArray(entries)?entries:[]).map(entry=>typeof entry==='string'?entry:entry?.kind)
    .filter(kind=>allowed.has(kind)))];
}

function normalizedQa(qa) {
  return {status:qaStates.has(qa.status)?qa.status:'pending',
    codes:strings(qa.codes,12,45).filter(code=>/^[a-z0-9_:-]+$/i.test(code))};
}

async function readSnapshot(file,archive=false) {
  try {
    if((await stat(file)).size>MAX_BYTES) throw new SyntaxError('Studio memory exceeds its size budget.');
    const parsed=JSON.parse(await readFile(file,'utf8'));
    if(parsed?.version!==1 || !Array.isArray(parsed.runs) || parsed.runs.some(run=>
      !run || !idPattern.test(run.runId || '') || !idPattern.test(run.projectId || '') ||
      ![WILDLIFE_YOUTUBE,UNIVERSAL_STUDIO].includes(run.mode) ||
      [run.failures,run.recoveries,run.search?.discovery].some(items=>items!==undefined &&
        (!Array.isArray(items) || items.some(item=>item===null || item===undefined))))) {
      throw new SyntaxError('Unexpected memory schema.');
    }
    return parsed.runs.slice(-MAX_RUNS);
  } catch (error) {
    if(error.code==='ENOENT') return [];
    if(!(error instanceof SyntaxError)) throw error;
    if(archive) await rename(file,file+'.corrupt-'+randomUUID()+'.json').catch(failure=>{
      if(failure.code!=='ENOENT') throw failure;
    });
    return [];
  }
}

async function writeSnapshot(file,runs) {
  await mkdir(path.dirname(file),{recursive:true});
  const temporary=file+'.'+randomUUID()+'.tmp';
  let retained=runs.slice(-MAX_RUNS);
  let payload=JSON.stringify({version:1,runs:retained},null,2)+'\n';
  while(Buffer.byteLength(payload)>MAX_BYTES && retained.length>1) {
    retained=retained.slice(Math.max(1,Math.floor(retained.length/8)));
    payload=JSON.stringify({version:1,runs:retained},null,2)+'\n';
  }
  try {
    await writeFile(temporary,payload,{encoding:'utf8',flag:'wx',mode:0o600});
    await rename(temporary,file);
  } finally {
    await rm(temporary,{force:true});
  }
}

function queueWrite(file,operation) {
  const prior=queues.get(file)??Promise.resolve();
  const current=prior.catch(()=>{}).then(operation);
  queues.set(file,current);
  return current.finally(()=>{if(queues.get(file)===current) queues.delete(file);});
}

function queryLearnings(runs,subject) {
  if(!subject) return [];
  const patterns=new Map();
  for(const run of runs) {
    const anchor=key(run.subject || '');
    if(!anchor) continue;
    for(const probe of run.search?.discovery??[]) {
      const query=key(probe.query || '');
      const measured=probe.kind==='clip'?probe.hdMatches:probe.verifiedMatches;
      if(probe.state!=='searched' || typeof measured!=='number' ||
        /\b(?:or|and)\b.*[()]|[()]/i.test(query)) continue;
      const start=query.indexOf(anchor);
      if(start<0 || /[\p{L}\p{N}]/u.test(query[start-1]||'') || /[\p{L}\p{N}]/u.test(query[start+anchor.length]||'')) continue;
      const suffix=query.slice(start+anchor.length).trim();
      const prefix=query.slice(0,start).trim();
      // Learn only reusable source descriptors. Keep geography, identities, and narrow story terms local to their own runs.
      const descriptive=/^(?:(?:licensed|real|authentic|high resolution|hd|1080p|stock|field|wildlife|nature|documentary|photograph\w*|photo\w*|pictures?|images?|video|footage|clips?|macro|close up|portrait)\s*)*$/;
      if(!descriptive.test(prefix) || !descriptive.test(suffix)) continue;
      const pattern=[prefix,'{subject}',suffix].filter(Boolean).join(' ');
      const scores=patterns.get(pattern)??{hits:0,misses:0,highResolution:0};
      scores[measured>0?'hits':'misses']+=probe.kind==='clip'?2:1;
      scores.highResolution+=Math.min(probe.hdMatches??0,3);
      patterns.set(pattern,scores);
    }
  }
  return [...patterns].filter(([,score])=>score.hits>0 && score.hits>=score.misses)
    .sort((a,b)=>((b[1].hits+1)/(b[1].hits+b[1].misses+2))-((a[1].hits+1)/(a[1].hits+a[1].misses+2))
      || b[1].highResolution-a[1].highResolution || b[1].hits-a[1].hits)
    .slice(0,3).map(([pattern])=>pattern.replace('{subject}',()=>subject));
}

function voiceLearnings(runs) {
  const choices=new Map();
  for(const {narration,qa} of runs) {
    if(!narration || !voiceProviders.has(narration.provider) || !narration.wordsPerMinute) continue;
    const {provider,voiceName,rate,tempo,pitch,wordsPerMinute}=narration;
    if(provider==='edge-tts' && !modelVoice.test(voiceName)) continue;
    const preset={provider,voiceName,rate:Math.max(-18,Math.min(18,rate??0)),...(Number.isFinite(pitch)?{pitch}:{})};
    const identity=JSON.stringify(preset);
    const choice=choices.get(identity)??{preset,passes:0,total:0,quality:0};
    if(qa?.status==='fail' || qa?.status==='pass') choice.total++;
    if(qa?.status==='pass') {
      choice.passes++;
      choice.quality+=1-Math.min(1,Math.abs(wordsPerMinute-151)/151+Math.max(0,(tempo??1)-1));
    }
    choices.set(identity,choice);
  }
  return [...choices.values()].filter(choice=>choice.passes>0)
    .sort((a,b)=>(b.quality/(b.total+1))-(a.quality/(a.total+1)))[0]?.preset ?? null;
}

function transitionLearnings(runs) {
  const scored=new Map();
  for(const {transitions,qa} of runs) {
    if(!Array.isArray(transitions)||!['pass','fail'].includes(qa?.status)) continue;
    for(const style of transitions) {
      if(!visualTransitions.has(style)||style==='cut') continue;
      const score=scored.get(style)??{passes:0,total:0};
      score.total++;
      if(qa.status==='pass') score.passes++;
      scored.set(style,score);
    }
  }
  return [...scored].filter(([,score])=>score.passes>=2)
    .sort((a,b)=>b[1].passes/(1+b[1].total)-a[1].passes/(1+a[1].total))[0]?.[0]??null;
}

export function createLearnerAgent({file=path.join(process.cwd(),'data','studio-memory.json')}={}) {
  const filename=path.resolve(/*turbopackIgnore: true*/ file);
  return {
    async recommend(project,{queries=project.visualQueries,subject=project.primarySubject || project.subject}={}) {
      const clean=text(subject,110);
      const mode=route(project);
      const category=learnerCategory(project);
      await queues.get(filename)?.catch(()=>{});
      const cohort=(await readSnapshot(filename)).filter(run=>run.mode===mode && run.category===category && run.format===project.format);
      const learned=queryLearnings(cohort,clean);
      const baseline=strings(queries);
      const small=clean.split(/\s+/).slice(0,6).join(' ');
      const simplifications=clean?[clean,...(mode===UNIVERSAL_STUDIO?[small+' footage']:[]),small+' photograph',small+' documentary photograph']:[];
      const priorFailures=new Set(cohort.slice(-16).flatMap(run=>run.failures??[]));
      const recentThemes=[...new Set(cohort.slice(-4).map(run=>run.theme).filter(Boolean))].reverse();
      return {category,queries:strings([...learned,...baseline]),recoveryQueries:strings([...simplifications,...learned],5),
        voice:mode===UNIVERSAL_STUDIO?voiceLearnings(cohort):null,
        recentThemes,
        transition:mode===UNIVERSAL_STUDIO?transitionLearnings(cohort):null,
        recoveries:[...new Set([...priorFailures].map(kind=>recoverFor.get(kind)).filter(Boolean))]};
    },
    async record(project,evidence) {
      if(!idPattern.test(evidence?.runId||'') || !idPattern.test(project?.id||'')){
        throw new Error('Studio learner runs require stable project and run IDs.');
      }
      const mode=route(project);
      return queueWrite(filename,async()=>{
        const runs=await readSnapshot(filename,true);
        const at=runs.findIndex(run=>run.projectId===project.id && run.runId===evidence.runId && run.mode===mode);
        const prior=at<0?{}:runs[at];
        if(at>=0) runs.splice(at,1);
        const run={
          ...prior,projectId:project.id,runId:evidence.runId,mode,category:learnerCategory(project),
          format:project.format==='long'?'long':'short',
          subject:text(project.primarySubject || project.subject,110),
          startedAt:prior.startedAt||new Date().toISOString(),updatedAt:new Date().toISOString(),
          status:runStates.has(evidence.status)?evidence.status:prior.status||'started',
          ...(evidence.search?{search:searchEvidence(evidence.search)}:{}),
          ...(evidence.narration?{narration:narrationEvidence(evidence.narration)}:{}),
          ...(evidence.music?{music:musicEvidence(evidence.music)}:{}),
          ...(idPattern.test(evidence.theme||'')?{theme:evidence.theme}:{}),
          ...(evidence.transitions?{transitions:allowedValues(evidence.transitions,visualTransitions)}:{}),
          ...(evidence.qa?{qa:normalizedQa(evidence.qa)}:{}),
          failures:allowedValues([...(prior.failures??[]),...allowedValues(evidence.failures,failureKinds)],failureKinds),
          recoveries:allowedValues([...(prior.recoveries??[]),...allowedValues(evidence.recoveries,recoveryKinds)],recoveryKinds),
        };
        await writeSnapshot(filename,[...runs,run]);
        return run;
      });
    },
  };
}
