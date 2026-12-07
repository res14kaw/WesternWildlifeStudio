import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,existsSync,mkdirSync,readFileSync,readdirSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const jobs=new Map();
const safeId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const styles=new Set(['painted-cel','soft-dimensional','dimensional-3d']);

function localData() {
  return process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
}

function appRoot() {
  const configured=process.env.WWS_APP_ROOT;
  return configured?path.resolve(configured):path.resolve(process.cwd());
}

function outputRoot() {return path.resolve(localData(),'CartoonStudio','app-jobs');}
function outputFor(jobId) {return path.join(outputRoot(),jobId);}
function manifestFor(jobId) {return path.join(outputFor(jobId),'job.json');}

function reportCartoonFailure(job,error,stage='Cartoon scene generation / audio / render',rawResponse=null) {
  try {
    globalThis.__WWS_REPORT_DIAGNOSTIC__?.({stage,route:'cartoon/'+(job?.jobId??'unknown'),method:'POST',
      requestPayload:{jobId:job?.jobId,brief:job?.brief,mode:job?.mode,style:job?.style,fileName:job?.fileName},
      error:{name:error?.name??'Error',message:error?.message??String(error??'Cartoon render failed.'),
        stack:error?.stack??null,statusCode:error?.statusCode??error?.status??null,code:error?.code??null,rawResponse},
      source:'Cartoon Studio job'});
  } catch {}
}

function readSavedJob(jobId) {
  if(typeof jobId!=='string'||!safeId.test(jobId)) throw new Error('Invalid Cartoon Studio job ID.');
  let saved;
  try {saved=JSON.parse(readFileSync(manifestFor(jobId),'utf8'));}
  catch(error) {
    if(error.code==='ENOENT') throw new Error('That Cartoon Studio job could not be found.');
    throw new Error('The saved Cartoon Studio job record is unreadable.');
  }
  if(saved.jobId!==jobId||path.resolve(saved.output||'')!==outputFor(jobId)||
      !['pilot','full-episode'].includes(saved.mode)||!styles.has(saved.style)||typeof saved.brief!=='string') {
    throw new Error('The saved Cartoon Studio job record failed validation.');
  }
  return saved;
}

function persistJob(job) {
  const file=manifestFor(job.jobId);
  const temporary=file+'.pending';
  const record={jobId:job.jobId,mode:job.mode,style:job.style,brief:job.brief,output:job.output,
    status:job.status,title:job.title,sha256:job.sha256,file:job.file,fileName:job.fileName,
    error:job.error,log:job.log.slice(-120),updatedAt:job.updatedAt};
  writeFileSync(temporary,JSON.stringify(record,null,2)+'\n',{encoding:'utf8',mode:0o600});
  renameSync(temporary,file);
}

function savedJobDto(saved) {
  const status=saved.status==='running'?'interrupted':saved.status;
  return {jobId:saved.jobId,status,mode:saved.mode,style:saved.style,brief:saved.brief,
    title:saved.title||null,sha256:saved.sha256||null,fileName:saved.fileName||null,
    error:saved.error||null,updatedAt:saved.updatedAt,
    videoUrl:status==='complete'?`/cartoon/${saved.jobId}/playback`:null,
    log:Array.isArray(saved.log)?saved.log.slice(-60):[]};
}

function pythonPath(root) {
  const candidate=process.env.WWS_PYTHON||path.join(root,'.desktop-runtime','python','python.exe');
  if(!existsSync(candidate)) throw new Error('Cartoon Studio’s local Python runtime is missing. Rebuild or repair the Western Wildlife Studio installation.');
  return candidate;
}

function safeLine(line,key) {
  let value=line.replace(/Bearer\s+\S+/gi,'Bearer [redacted]').replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi,'$1[redacted]');
  if(key) value=value.split(key).join('[redacted]');
  return value.slice(-700);
}

function publicJob(job) {
  return {
    jobId:job.jobId,status:job.status,mode:job.mode,style:job.style,
    brief:job.brief,title:job.title||null,sha256:job.sha256||null,fileName:job.fileName||null,
    videoUrl:job.status==='complete'?`/cartoon/${job.jobId}/playback`:null,
    error:job.error||null,log:job.log.slice(-60),updatedAt:job.updatedAt,
  };
}

export function startCartoonJob(input,credentials={}) {
  if(!input||typeof input!=='object'||Array.isArray(input)) throw new Error('Choose a Cartoon Studio mode.');
  let prior=null;
  if(input.resumeJobId!==undefined) {
    prior=jobs.get(input.resumeJobId)||readSavedJob(input.resumeJobId);
    if(prior.status==='running'||prior.status==='complete'||prior.status==='cancelled') {
      throw new Error('Only an interrupted or failed Cartoon Studio render can resume.');
    }
    if(path.resolve(prior.output||'')!==outputFor(prior.jobId)) throw new Error('The saved output folder failed validation.');
  }
  const mode=prior?.mode??input.mode;
  if(!['pilot','full-episode'].includes(mode)) throw new Error('Choose the 20-second pilot or a full episode.');
  const style=prior?.style??input.style??'painted-cel';
  if(!styles.has(style)) throw new Error('Choose one of the supported original animation styles.');
  let brief=prior?.brief??'';
  if(mode==='full-episode') {
    brief=prior?.brief??(typeof input.brief==='string'?input.brief.trim():'');
    if(brief.length<12||brief.length>5000) throw new Error('Describe the original episode in 12 to 5,000 characters.');
    const savedScreenplay=prior&&existsSync(path.join(prior.output,'screenplay.json'));
    if(!savedScreenplay&&(credentials.geminiFreeTier!==true||typeof credentials.geminiApiKey!=='string'||!credentials.geminiApiKey)) {
      throw new Error('A Gemini key marked free-tier in Studio Settings is required for full-episode planning. Configure it there; no billing will be enabled.');
    }
    if(process.env.WWS_OFFLINE==='1') throw new Error('Full-episode planning needs internet access for Gemini. The pilot remains local and available offline.');
  }

  const root=appRoot();
  const python=pythonPath(root);
  const jobId=prior?.jobId??randomUUID();
  const output=prior?.output??outputFor(jobId);
  mkdirSync(output,{recursive:true});
  const bootstrap='import runpy,sys;sys.path.insert(0,sys.argv.pop(1));runpy.run_module("cartoon_studio",run_name="__main__")';
  const args=['-B','-c',bootstrap,root,mode==='pilot'?'--pilot':'--full-episode','--style',style,'--output',output];
  const env={...process.env,CARTOON_FFMPEG:process.env.WWS_FFMPEG||path.join(root,'.desktop-runtime','ffmpeg','ffmpeg.exe'),
    CARTOON_FFPROBE:process.env.WWS_FFPROBE||path.join(root,'.desktop-runtime','ffmpeg','ffprobe.exe')};
  const savedScreenplay=existsSync(path.join(output,'screenplay.json'));
  if(mode==='full-episode') {
    args.push('--brief',brief);
    if(!savedScreenplay) {args.push('--llm');env.CARTOON_GEMINI_API_KEY=credentials.geminiApiKey;}
  }
  const job={jobId,mode,style,brief,output,status:'running',title:prior?.title??null,sha256:null,file:null,
    fileName:null,error:null,log:prior?.log??[],updatedAt:new Date().toISOString(),process:null};
  jobs.set(jobId,job);
  persistJob(job);
  const child=spawn(python,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  job.process=child;
  const pending={stdout:'',stderr:''};
  const consume=(line)=>{
    if(line) {
      const value=safeLine(line,env.CARTOON_GEMINI_API_KEY);
      job.log.push(value);
      if(job.log.length>120) job.log.shift();
      const final=value.match(/^Final MP4:\s*(.+)$/);
      if(final) job.file=path.resolve(final[1]);
      const hash=value.match(/^SHA-256:\s*([a-f0-9]{64})$/i);
      if(hash) job.sha256=hash[1].toLowerCase();
      const title=value.match(/^Screenplay verified:\s*(.*?)\.\s+/);
      if(title) job.title=title[1];
    }
    job.updatedAt=new Date().toISOString();
    try {persistJob(job);} catch(error) {job.error='Unable to save Cartoon Studio progress: '+error.message;}
  };
  const append=(stream,chunk)=>{
    const lines=(pending[stream]+chunk.toString('utf8')).split(/\r?\n/);
    pending[stream]=lines.pop()||'';
    lines.forEach(consume);
  };
  child.stdout.on('data',chunk=>append('stdout',chunk));
  child.stderr.on('data',chunk=>append('stderr',chunk));
  child.on('error',error=>{
    job.status='failed';job.error='Cartoon Studio could not start: '+error.message;job.process=null;job.updatedAt=new Date().toISOString();
    persistJob(job);
    reportCartoonFailure(job,error,'Cartoon local runtime / process start');
  });
  child.on('close',async code=>{
    for(const stream of ['stdout','stderr']) consume(pending[stream]);
    job.process=null;
    job.updatedAt=new Date().toISOString();
    if(job.status==='cancelled') return;
    if(code!==0) {
      job.status='failed';
      job.error=job.log.findLast?.(line=>line.startsWith('Cartoon Studio paused:'))||'Cartoon Studio stopped with exit code '+code+'.';
      persistJob(job);
      reportCartoonFailure(job,new Error(job.error),'Cartoon scene generation / audio / render',job.log.join('\n'));
      return;
    }
    try {
      const file=job.file;
      const info=file?await stat(file):null;
      if(!file||!info?.isFile()||info.size<50_000||!job.sha256) throw new Error('The render finished without a verified MP4 and SHA-256 receipt.');
      const hash=createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if(hash.digest('hex')!==job.sha256) throw new Error('The final MP4 hash differs from the renderer receipt.');
      job.fileName=path.basename(file);job.status='complete';
    } catch(error) {
      job.status='failed';job.error=error.message;
      reportCartoonFailure(job,error,'Cartoon final media verification',job.log.join('\n'));
    }
    persistJob(job);
  });
  return publicJob(job);
}

export function cartoonJobStatus(jobId) {
  if(typeof jobId!=='string'||!safeId.test(jobId)) throw new Error('Invalid Cartoon Studio job ID.');
  const job=jobs.get(jobId);
  if(!job) return savedJobDto(readSavedJob(jobId));
  return publicJob(job);
}

export function cancelCartoonJob(jobId) {
  if(typeof jobId!=='string'||!safeId.test(jobId)) throw new Error('Invalid Cartoon Studio job ID.');
  const job=jobs.get(jobId);
  if(!job||job.status!=='running'||!job.process) throw new Error('There is no running Cartoon Studio job to cancel.');
  job.status='cancelled';job.updatedAt=new Date().toISOString();persistJob(job);job.process.kill();
  return publicJob(job);
}

export function cartoonRecentJob() {
  const root=outputRoot();
  if(!existsSync(root)) return null;
  const files=readdirSync(root,{withFileTypes:true})
    .filter(entry=>entry.isDirectory()&&safeId.test(entry.name))
    .map(entry=>manifestFor(entry.name)).filter(existsSync);
  files.sort((a,b)=>{try{return statSync(b).mtimeMs-statSync(a).mtimeMs;}catch{return 0;}});
  return files.length?savedJobDto(readSavedJob(path.basename(path.dirname(files[0])))):null;
}

export function cartoonJobFile(jobId) {
  if(typeof jobId!=='string'||!safeId.test(jobId)) throw new Error('Invalid Cartoon Studio job ID.');
  const job=jobs.get(jobId)||readSavedJob(jobId);
  if(job.status!=='complete'||!job.file||!existsSync(job.file)) throw new Error('The final Cartoon Studio video is not ready.');
  const expected=outputFor(jobId)+path.sep;
  const file=path.resolve(job.file);
  if(!file.toLowerCase().startsWith(expected.toLowerCase())) throw new Error('The output is outside the Cartoon Studio job folder.');
  return {file};
}
