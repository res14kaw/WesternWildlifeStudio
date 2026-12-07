import {randomUUID,createHash} from 'node:crypto';
import {access,readFile,mkdir,rename,writeFile} from 'node:fs/promises';
import {constants as fsConstants,existsSync,readFileSync} from 'node:fs';
import dns from 'node:dns/promises';
import path from 'node:path';

const MAX_RECORDS=200;
const MAX_TEXT=24000;
const SECRET_NAME=/(?:api.?key|access.?token|refresh.?token|client.?secret|password|authorization|cookie|credential|private.?key)/i;
const SAFE_REQUEST_FIELDS=new Set([
  'prompt','brief','format','productionMode','sourceMode','mode','provider','style','jobId','resumeJobId',
  'projectId','action','file','fileName','outputFile','scene','sceneIndex','durationSeconds','kind','stage',
]);
const PROVIDER_ENV_KEYS={
  gemini:['GEMINI_API_KEY','GOOGLE_API_KEY'],groq:['GROQ_API_KEY'],openRouter:['OPENROUTER_API_KEY'],
  openAI:['OPENAI_API_KEY'],pexels:['PEXELS_API_KEY'],pixabay:['PIXABAY_API_KEY'],
  xenoCanto:['XENO_CANTO_API_KEY','XENOCANTO_API_KEY'],freesound:['FREESOUND_API_KEY'],
  jamendo:['JAMENDO_CLIENT_ID'],youtube:['YOUTUBE_API_KEY'],
};

export function redactDiagnosticText(input) {
  return String(input??'')
    .replace(/Bearer\s+[^\s,;]+/gi,'Bearer [REDACTED]')
    .replace(/([?&](?:key|api[_-]?key|access[_-]?token|refresh[_-]?token|token|client[_-]?secret)=)[^&\s]+/gi,'$1[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g,'[REDACTED_API_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g,'[REDACTED_API_KEY]')
    .replace(/\bGOCSPX-[A-Za-z0-9_-]{12,}\b/g,'[REDACTED_CLIENT_SECRET]')
    .replace(/\b(xox[baprs]-)[A-Za-z0-9-]{8,}\b/gi,'$1[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|authorization|cookie|credential)\s*["']?\s*[:=]\s*["']?)[^\s,"'&}]+/gi,'$1[REDACTED]')
    .slice(0,MAX_TEXT);
}

function safeValue(value,depth=0) {
  if(value===null||value===undefined||typeof value==='boolean'||typeof value==='number') return value??null;
  if(typeof value==='string') return redactDiagnosticText(value);
  if(depth>=5) return '[TRUNCATED_DEPTH]';
  if(Array.isArray(value)) return value.slice(0,40).map(item=>safeValue(item,depth+1));
  if(typeof value==='object') {
    const result={};
    for(const [key,item] of Object.entries(value).slice(0,80)) {
      result[key]=SECRET_NAME.test(key)?'[REDACTED]':safeValue(item,depth+1);
    }
    return result;
  }
  return redactDiagnosticText(value);
}

function safeRequest(request) {
  if(!request||typeof request!=='object'||Array.isArray(request)) return request==null?null:{summary:'Request payload was not a plain object.'};
  const summary={};
  for(const [key,value] of Object.entries(request)) {
    if(SECRET_NAME.test(key)) summary[key]='[REDACTED]';
    else if(SAFE_REQUEST_FIELDS.has(key)) summary[key]=safeValue(value);
  }
  return summary;
}

function plainError(value) {
  if(value instanceof Error) {
    return {name:value.name,message:value.message,stack:value.stack,statusCode:value.statusCode??value.status??value.response?.status??null,
      code:value.code??null,rawResponse:value.rawResponse??value.responseBody??value.response?.data??value.response?.body??value.details??null};
  }
  if(value&&typeof value==='object') return safeValue(value);
  return {name:'Error',message:String(value??'Unknown error'),stack:null,statusCode:null,code:null,rawResponse:null};
}

function parsedStatus(error) {
  if(Number.isInteger(Number(error.statusCode))&&Number(error.statusCode)>=100&&Number(error.statusCode)<=599) return Number(error.statusCode);
  const match=String(error.message??'').match(/\bHTTP\s+(\d{3})\b/i);
  return match?Number(match[1]):null;
}

function dotEnvNames(file) {
  try {
    const names=[];
    for(const line of readFileSync(file,'utf8').split(/\r?\n/)) {
      const match=line.trim().replace(/^export\s+/,'').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if(!match) continue;
      const value=match[2].trim().replace(/^(['"])(.*)\1$/,'$2');
      if(value&&!/^(?:your[_ -]?key|changeme|replace[_ -]?me|<[^>]+>)$/i.test(value)) names.push(match[1]);
    }
    return new Set(names);
  } catch {return new Set();}
}

function savedSettingNames(file) {
  try {
    const saved=JSON.parse(readFileSync(file,'utf8'));
    return new Set(Object.entries(PROVIDER_ENV_KEYS).filter(([provider])=>typeof saved[provider]==='string'&&saved[provider].trim()).map(([provider])=>provider));
  } catch {return new Set();}
}

async function writableState(directory) {
  const candidate=existsSync(directory)?directory:path.dirname(directory);
  try {await access(candidate,fsConstants.W_OK);return {directory:candidate,writable:true};}
  catch(error) {return {directory:candidate,writable:false,errorCode:error.code??'EACCES'};}
}

async function networkState(rendererOnline) {
  const state={rendererOnline:typeof rendererOnline==='boolean'?rendererOnline:null,dnsProbe:'not-run'};
  if(process.env.WWS_OFFLINE==='1') return {...state,dnsProbe:'disabled-by-offline-mode'};
  const lookup=dns.lookup('google.com').then(()=>({dnsProbe:'reachable'}),error=>({dnsProbe:'unreachable',errorCode:error.code??'DNS_ERROR'}));
  const timeout=new Promise(resolve=>setTimeout(()=>resolve({dnsProbe:'timed-out'}),1200));
  return {...state,...await Promise.race([lookup,timeout])};
}

async function environmentState({appRoot,workspace,rendererOnline}) {
  const dotenvFiles=[path.join(appRoot,'.env'),path.join(workspace,'.env')];
  const dotenvSet=new Set(dotenvFiles.flatMap(file=>[...dotEnvNames(file)]));
  const settings=savedSettingNames(path.join(workspace,'data','settings.json'));
  const providers=Object.fromEntries(Object.entries(PROVIDER_ENV_KEYS).map(([provider,variables])=>[provider,{
    environment:variables.some(key=>Boolean(process.env[key]?.trim())),
    dotenv:variables.some(key=>dotenvSet.has(key)),
    savedSetting:settings.has(provider),
  }]));
  const output=await writableState(path.join(workspace,'data'));
  const cartoon=process.env.LOCALAPPDATA?path.join(process.env.LOCALAPPDATA,'CartoonStudio','app-jobs'):null;
  return {
    dotEnv:{appRoot:existsSync(dotenvFiles[0]),workspace:existsSync(dotenvFiles[1]),keyValuesIncluded:false},
    providerKeys:providers,outputDirectory:output,cartoonOutputDirectory:cartoon?await writableState(cartoon):null,
    network:await networkState(rendererOnline),
  };
}

function signature(record) {
  return createHash('sha256').update(JSON.stringify({stage:record.stage,route:record.route,message:record.message,
    request:record.requestPayload?.projectId??record.requestPayload?.jobId??record.requestPayload?.prompt??''})).digest('hex');
}

export function createDiagnosticStore({directory,appVersion,appRoot,workspace}) {
  const file=path.join(directory,'diagnostics.json');
  let writeChain=Promise.resolve();
  async function readAll() {
    try {
      const parsed=JSON.parse(await readFile(file,'utf8'));
      return Array.isArray(parsed)?parsed.slice(-MAX_RECORDS):[];
    } catch {return [];}
  }
  async function persist(records) {
    await mkdir(directory,{recursive:true});
    const temporary=file+'.pending';
    await writeFile(temporary,JSON.stringify(records.slice(-MAX_RECORDS),null,2)+'\n',{encoding:'utf8',mode:0o600});
    await rename(temporary,file);
  }
  return {
    async list() {return (await readAll()).reverse();},
    async clear() {
      await mkdir(directory,{recursive:true});
      await writeChain;
      await persist([]);
      return {cleared:true};
    },
    async record(input={}) {
      const error=plainError(input.error??input);
      const record={
        id:randomUUID(),timestamp:new Date().toISOString(),appVersion,
        stage:redactDiagnosticText(input.stage??'Unexpected application failure').slice(0,180),
        route:redactDiagnosticText(input.route??'').slice(0,260)||null,
        method:redactDiagnosticText(input.method??'').slice(0,12)||null,
        message:redactDiagnosticText(error.message||'Unknown error'),httpStatus:parsedStatus(error),
        errorCode:redactDiagnosticText(error.code??'').slice(0,80)||null,
        requestPayload:safeRequest(input.requestPayload??input.request??null),
        rawApiResponse:safeValue(error.rawResponse),stackTrace:redactDiagnosticText(error.stack??''),
        environment:await environmentState({appRoot,workspace,rendererOnline:input.rendererOnline}),
        source:redactDiagnosticText(input.source??'application').slice(0,80),
      };
      const key=signature(record);
      const operation=writeChain.then(async()=>{
        const records=await readAll();
        const recent=records.find(item=>item.signature===key&&Date.now()-Date.parse(item.timestamp)<30_000);
        if(recent) return null;
        record.signature=key;
        await persist([...records,record]);
        return record;
      });
      writeChain=operation.catch(()=>{});
      return operation;
    },
  };
}

export function diagnosticStageForRoute(route='') {
  if(route.startsWith('cartoon/')) return 'Cartoon scene generation / audio / render';
  if(route.includes('youtube')||route.includes('metadata')) return 'YouTube metadata / API / upload';
  if(route==='enhance'||route==='vault/check') return 'AI API authentication / network';
  if(route.includes('playback')||route.includes('download')) return 'File export / media playback';
  if(route.endsWith('/render')||route.endsWith('/resume-render')) return 'Remotion / FFmpeg render';
  if(route.endsWith('/mix')) return 'Audio / SFX synthesis';
  if(route.endsWith('/prepare')||route.endsWith('/reprepare')||route==='projects') return 'Video / audio generation';
  if(route.startsWith('projects/')) return 'Project pipeline';
  return 'Studio API / runtime';
}
