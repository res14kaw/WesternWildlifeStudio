import {createHash} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {closeSync,createReadStream,existsSync,openSync,readdirSync} from 'node:fs';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {setTimeout as pause} from 'node:timers/promises';
import {normalizeVideoBrief} from '../src/lib/video-brief.mjs';

const base='http://127.0.0.1:3456/api/';
const root=fileURLToPath(new URL('..',import.meta.url));
const run=promisify(execFile);

async function request(endpoint, body) {
  const response=await fetch(base+endpoint,{
    signal:AbortSignal.timeout(15000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
  });
  const result=await response.json();
  if(!response.ok) throw new Error(result.error || 'Studio request failed with HTTP '+response.status);
  return result;
}

async function studioHealth() {
  try {
    const result=await request('health');
    if(result.app!=='Western Wildlife Studio') throw new Error('Port 3456 is occupied by a different application.');
    return true;
  } catch(error) {
    if(error.cause?.code==='ECONNREFUSED') return false;
    throw error;
  }
}

function mediaEnvironment() {
  const env={...process.env,NEXT_TELEMETRY_DISABLED:'1'};
  if(process.platform==='win32'&&env.LOCALAPPDATA) {
    const tools=path.join(env.LOCALAPPDATA,'WesternWildlifeStudio','tools');
    const install=existsSync(tools)&&readdirSync(tools).sort().reverse().find(name=>/^ffmpeg-[\w.-]+-essentials_build$/.test(name));
    if(install) for(const tool of ['ffmpeg','ffprobe']) {
      const file=path.join(tools,install,'bin',tool+'.exe');
      const key='WWS_'+tool.toUpperCase();
      if(!env[key]&&existsSync(file)) env[key]=file;
    }
  }
  return env;
}

async function ensureStudio() {
  if(await studioHealth()) return;
  const next=path.join(root,'node_modules','next','dist','bin','next');
  if(!existsSync(next)) throw new Error('Install Studio’s dependencies with npm.cmd ci before generating.');
  const env=mediaEnvironment();
  if(!existsSync(path.join(root,'.next','BUILD_ID'))) {
    console.error('Building Western Wildlife Studio locally.');
    try {
      await run(process.execPath,[next,'build'],{cwd:root,env,windowsHide:true,timeout:240000,maxBuffer:1024*1024});
    } catch(error) {
      throw new Error('The local Studio build failed. '+String(error.stderr||error.message).slice(-1200));
    }
  }
  if(await studioHealth()) return;
  const storage=path.join(root,'data');
  await mkdir(storage,{recursive:true});
  const log=path.join(storage,'studio-server.log');
  const output=openSync(log,'a');
  try {
    const child=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port','3456'],{
      cwd:root,env,windowsHide:true,detached:true,stdio:['ignore',output,output],
    });
    await new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('spawn',resolve);
    });
    child.unref();
  } finally {
    closeSync(output);
  }
  for(let attempt=0;attempt<30;attempt++){
    if(await studioHealth()) return;
    await pause(1000);
  }
  throw new Error('Studio did not start. Read '+log+' for the local error.');
}

async function main() {
  const args=process.argv.slice(2);
  const fileOption=args.indexOf('--prompt-file');
  let promptFile;
  if(fileOption!==-1) {
    promptFile=args[fileOption+1];
    if(!promptFile||promptFile.startsWith('--')) throw new Error('Provide a UTF-8 text file after --prompt-file.');
    args.splice(fileOption,2);
  }
  const options=new Set(['--illustrated','--publish','--dry-run','--made-for-kids','--not-made-for-kids','--synthetic','--no-synthetic']);
  if(args.some(arg=>arg.startsWith('--')&&!options.has(arg))) throw new Error('Unrecognized generator option.');
  const inline=args.filter(arg=>!options.has(arg)).join(' ');
  if(promptFile&&inline.trim()) throw new Error('Choose either a prompt argument or --prompt-file.');
  if(!promptFile&&!inline.trim()) {
    throw new Error('Usage: npm run generate:universal -- "Your video prompt" or --prompt-file brief.txt [--illustrated] [--publish | --dry-run]');
  }
  const prompt=normalizeVideoBrief(promptFile?await readFile(promptFile,'utf8'):inline);
  const publish=args.includes('--publish');
  const dryRun=args.includes('--dry-run');
  const selected=(yes,no)=>{
    if(args.includes(yes)&&args.includes(no)) throw new Error('Choose one of '+yes+' or '+no+'.');
    return args.includes(yes)?true:args.includes(no)?false:undefined;
  };
  const madeForKids=selected('--made-for-kids','--not-made-for-kids');
  const synthetic=selected('--synthetic','--no-synthetic');
  if(publish&&!dryRun&&(madeForKids===undefined||synthetic===undefined)) {
    throw new Error('For Private upload, choose --made-for-kids or --not-made-for-kids and --synthetic or --no-synthetic.');
  }
  const automaticUpload=publish||dryRun?{mode:dryRun?'dry-run':'private',selfDeclaredMadeForKids:madeForKids??false,
    containsSyntheticMedia:synthetic??false}:undefined;
  await ensureStudio();
  const {id}=await request('projects',{
    prompt,productionMode:'universal_studio',sourceMode:args.includes('--illustrated')?'illustrated':'auto',
    renderAfterPrepare:true,openOutput:false,automaticUpload,
  });
  const deadline=Date.now()+120*60_000;
  let last='';
  while(Date.now()<deadline) {
    const {projects}=await request('studio');
    const job=projects.find(project=>project.id===id);
    if(!job) throw new Error('The queued Studio project could not be located.');
    const current=job.status+' '+job.progress+'% '+job.message+(job.automaticUpload?.message?' · '+job.automaticUpload.message:'');
    if(current!==last){console.error(current);last=current;}
    if(job.status==='failed' || job.status==='interrupted') throw new Error(job.error || job.message);
    if(job.status==='finished') {
      const {files,sha256,compositionId,fullDecode,integratedLufs,generatedMedia,width,height,frameRate,actualDuration,renderProfile}=job.export;
      const dimensions=job.format==='short'?[1080,1920]:[1920,1080];
      const profileFps={'universal-broadcast-v1':60,'universal-cinematic-v1':30};
      if(!fullDecode || !['UniversalShort','UniversalVideo'].includes(compositionId) ||
          !Object.hasOwn(profileFps,renderProfile)||frameRate!==profileFps[renderProfile]||width!==dimensions[0]||height!==dimensions[1]) {
        throw new Error('The export did not pass the 1080p Universal Remotion gate.');
      }
      if(job.mediaQa?.passed!==true||job.mediaQa.sha256!==sha256) {
        const failed=job.mediaQa?.checks?.filter(check=>!check.passed).map(check=>check.name).join(', ');
        throw new Error('Media QA blocked the export: '+(failed||'no passing audit for this file')+'.');
      }
      const upload=job.automaticUpload;
      if(automaticUpload&&['blocked','interrupted'].includes(upload?.state)) throw new Error(upload.message);
      if(automaticUpload&&!['dry-run','uploaded','review'].includes(upload?.state)){await pause(3000);continue;}
      if(dryRun&&(upload.state!=='dry-run'||upload.simulation?.simulation!==true||upload.videoId)) throw new Error('No verified offline upload simulation was returned.');
      const hash=createHash('sha256');
      for await(const bytes of createReadStream(files.video)) hash.update(bytes);
      if(hash.digest('hex')!==sha256) throw new Error('The saved MP4 hash differs from the render receipt.');
      console.log(JSON.stringify({id,video:files.video,thumbnail:files.thumbnail,metadata:files.review??files.metadata,
        receipt:files.receipt,sha256,compositionId,
        resolution:width+'x'+height,fps:frameRate,durationSec:actualDuration,integratedLufs,
        voice:generatedMedia?.audio?.voiceProvider,
        ...(upload?{upload}:{}),mediaQa:job.mediaQa?.passed??null},null,2));
      return;
    }
    await pause(3000);
  }
  throw new Error('Timed out waiting. Check the existing project '+id+' in Studio before retrying.');
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
