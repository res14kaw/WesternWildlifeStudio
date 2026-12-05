import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {copyFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {brand,resolvePrompt,seoFor} from './wildlife.mjs';
import {refineBrief} from './prompt-providers.mjs';
import {credentialKeys,mergeProviderSettings,providerPermissionFlags,providerRegistry,providerSettingsStatus,testProviderHealth} from './api-vault.mjs';
import {uploadYoutube,youtubeStatus} from './youtube.mjs';
import {refreshTrends,startTrendWatch,trendSnapshot} from './trends.mjs';
import {prepareAssets} from './asset-engine.mjs';
import {binaries,createMix} from './media.mjs';
import {exportProject,openOutputFolder,thumbnail} from './renderer.mjs';

const root = process.cwd();
const storage = path.join(root,'data');
const stateFile = path.join(storage,'studio.json');
const settingsFile = path.join(storage,'settings.json');
let healthCache=null;
let healthCheck=null;
const active = new Set(['queued','preparing','rendering','swapping']);
mkdirSync(storage,{recursive:true});

function readJson(file,initial) {
  try {return JSON.parse(readFileSync(file,'utf8'));}
  catch (error) {
    if (error.code === 'ENOENT') return initial;
    throw new Error('Cannot read saved studio data. ' + error.message);
  }
}

function saveJson(file,value) {
  const temp = file + '.tmp';
  writeFileSync(temp,JSON.stringify(value,null,2) + '\n',{encoding:'utf8',mode:0o600});
  renameSync(temp,file);
}

const memory = globalThis.westernWildlifeStudio ??= (() => {
  const projects = readJson(stateFile,[]);
  for (const project of projects) {
    if(project.youtubeUpload?.state==='uploading') project.youtubeUpload={...project.youtubeUpload,state:'interrupted',
      message:'The connector will check its saved upload identity before taking another action.'};
    if (active.has(project.status)) {
      project.status = 'interrupted';
      project.message = 'Interrupted by shutdown. Use Retry to resume from the saved files.';
    }
  }
  return {projects,jobs:[],running:false,paused:false};
})();

function save() {saveJson(stateFile,memory.projects);}
function projectById(id) {
  const project = memory.projects.find(item => item.id === id);
  if (!project) throw new Error('That project could not be found.');
  return project;
}

function savedSettings() {return readJson(settingsFile,{});}
function settings() {return mergeProviderSettings(savedSettings(),{root});}

export function settingsStatus() {
  const status=providerSettingsStatus(savedSettings(),{root});
  return {...status.configured,...status};
}

export function vaultSnapshot() {
  return {settings:settingsStatus(),providers:providerRegistry(),health:healthCache};
}

export async function checkProviderVault() {
  if(!healthCheck) healthCheck=testProviderHealth(settings()).then(report=>{healthCache=report;}).finally(()=>{healthCheck=null;});
  await healthCheck;
  return vaultSnapshot();
}

export async function scanVault() {
  if(healthCheck) return healthCheck;
  healthCheck=testProviderHealth(settings()).then(result=>{
    healthCache=result;
    return vaultSnapshot();
  }).finally(()=>{healthCheck=null;});
  return healthCheck;
}

export function updateSettings(input) {
  const next = savedSettings();
  for (const key of credentialKeys) {
    if (!Object.hasOwn(input,key)) continue;
    const value = (typeof input[key] === 'string' ? input[key] : '').trim();
    if (value.length > 400) throw new Error('The key for ' + key + ' is too long.');
    if (value) next[key] = value;
    else delete next[key];
  }
  for(const flag of providerPermissionFlags) if(Object.hasOwn(input,flag)) next[flag]=input[flag]===true;
  healthCache=null;
  saveJson(settingsFile,next);
  return settingsStatus();
}

export function enhance(prompt,provider) {return refineBrief(prompt,settings(),provider);}

export function trends(refresh=false) {
  if(refresh) return refreshTrends(settings(),true);
  startTrendWatch(settings);
  return trendSnapshot();
}

const downloadable=new Set(['video','thumbnail','title','description','tags','metadata','receipt']);
export function projectDownload(id,kind) {
  if(!downloadable.has(kind)) throw new Error('Unknown export file.');
  const file=projectById(id).export?.files?.[kind];
  if(!file || !existsSync(file)) throw new Error('The requested export file is unavailable.');
  return file;
}

function publicAssets(assets) {
  if (!assets) return null;
  const show = (asset) => {
    if(!asset) return null;
    const {url,credit,license,licenseUrl,source,location,width,height,kind,focusX,focusY,label,shareAlike,duration,inPointSeconds,outPointSeconds,posterUrl,
      audioRole,visualMatch,visualNote}=asset;
    return {url,credit,license,licenseUrl,source,location,width,height,kind,focusX,focusY,label,shareAlike,duration,inPointSeconds,outPointSeconds,
      posterUrl,audioRole,visualMatch,visualNote};
  };
  return {
    photos:assets.photos.map(show), alternates:(assets.alternates || []).map(show), clips:(assets.clips || []).map(show), call:show(assets.call),
    ambience:show(assets.ambience), background:show(assets.background), discovery:assets.discovery, mixUrl:assets.mixUrl, waveform:assets.waveform,waveformDurationSeconds:assets.waveformDurationSeconds,
  };
}

function publicProject(project) {
  const {mixPath:_mixPath,...item} = project;
  return {...item,assets:publicAssets(project.assets)};
}

export function studioSnapshot() {
  const projects = memory.projects.map(publicProject);
  const vault = new Map();
  for (const {assets} of projects) {
    if (!assets) continue;
    for (const asset of [...assets.photos,...assets.alternates,...assets.clips,assets.call,assets.ambience,assets.background].filter(Boolean)) vault.set(asset.url,asset);
  }
  return {projects,brand,vault:[...vault.values()],settings:settingsStatus(),trends:trends()};
}

function enqueue(project, action, input={}) {
  if (active.has(project.status)) throw new Error('That project is already in the queue.');
  project.status = 'queued';
  project.lastAction = action;
  project.progress = 0;
  project.message = 'Waiting for the studio worker';
  delete project.error;
  memory.jobs.push({id:project.id,action,openOutput:input.openOutput===true});
  save();
  setTimeout(processJobs,0);
  return publicProject(project);
}

export async function createProject(input) {
  const plan=await resolvePrompt(input.prompt);
  const project={...plan,trend:trends(),id:randomUUID(),createdAt:new Date().toISOString(),status:'new',
    renderAfterPrepare:input.renderAfterPrepare===true,openAfterRender:input.openOutput===true};
  memory.projects.unshift(project);
  return enqueue(project,'prepare');
}

export async function projectAction(id, action, input={}) {
  const project=projectById(id);
  if(action==='open-output') {
    await openOutputFolder(project.export?.files);
    return {opened:true};
  }
  if (action === 'retry') return enqueue(project,project.lastAction || 'prepare',{openOutput:project.openAfterRender});
  if (action === 'reprepare') return enqueue(project,'prepare');
  if (!['render','swap'].includes(action)) throw new Error('Choose a supported project action.');
  if (!project.assets || !project.mixPath || !existsSync(project.mixPath)) throw new Error('Prepare the project assets before using this action.');
  if (action === 'swap' && project.assets.photos.length + (project.assets.alternates?.length || 0) < 2) {
    throw new Error('Only one verified photograph is available for this project.');
  }
  return enqueue(project,action,input);
}

let youtubeActive=false;
export async function startYoutubeUpload(id,input) {
  const project=projectById(id);
  const proof=project.export;
  if(project.status!=='finished' || !proof?.files?.video || input.sha256!==proof.sha256)
    throw new Error('Select the current exact final export.');
  if(youtubeActive) throw new Error('A YouTube transfer is already in progress.');
  if(typeof input.selfDeclaredMadeForKids!=='boolean' || typeof input.containsSyntheticMedia!=='boolean')
    throw new Error('Confirm both YouTube audience and synthetic media settings.');
  const releasing=input.visibility!=='private';
  if(releasing){
    const receipt=project.youtubeUpload?.receipt;
    if(!receipt?.visibilityConfirmed || receipt.visibility!=='private' || receipt.pendingProcessing || receipt.thumbnailIssue || !receipt.thumbnailSaved ||
      receipt.sha256!==proof.sha256 || input.reviewed!==true)
      throw new Error('Stage the processed video as Private and complete the exact-file and Studio review first.');
  }
  if(!(await youtubeStatus({refresh:true})).connected) throw new Error('Connect and verify the Quiet Interval channel first.');
  if(youtubeActive) throw new Error('A YouTube transfer is already in progress.');
  youtubeActive=true;
  const prior=project.youtubeUpload?.receipt;
  const audience={madeForKids:input.selfDeclaredMadeForKids,synthetic:input.containsSyntheticMedia};
  project.youtubeUpload={...audience,state:'uploading',message:releasing?'Checking the staged YouTube video':'Uploading privately',receipt:prior};
  save();
  const onProgress=event=>{
    if(event?.phase==='uploading' && event.totalBytes>0) {
      project.youtubeUpload.percent=Math.round(100*event.bytesSent/event.totalBytes);
      project.youtubeUpload.message='Transferring the exact export to YouTube';
    }
    if(event?.phase==='processing') project.youtubeUpload.message='Waiting for YouTube processing';
  };
  void uploadYoutube({projectId:id,videoFile:proof.files.video,thumbnailFile:proof.files.thumbnail,sha256:proof.sha256,
    title:project.seo.title,description:project.seo.description,tags:project.seo.tags,format:project.format,
    selfDeclaredMadeForKids:audience.madeForKids,containsSyntheticMedia:audience.synthetic,visibility:input.visibility,
    approvedForRelease:releasing && input.reviewed===true,publishAt:input.publishAt,onProgress,
  }).then(receipt=>{
    const flagged=receipt.pendingProcessing||receipt.thumbnailIssue||receipt.releaseIssue||receipt.existingRelease;
    project.youtubeUpload={...audience,state:flagged?'review':'finished',receipt,message:receipt.thumbnailIssue||receipt.releaseIssue||
      (receipt.pendingProcessing?'YouTube is still processing this video. Check the same upload again.':receipt.existingRelease?'An existing YouTube release was verified.':'YouTube receipt saved.')};
  },error=>{
    project.youtubeUpload={...audience,state:'failed',receipt:prior,message:sanitizeError(error)};
  }).finally(()=>{youtubeActive=false;save();});
  return project.youtubeUpload;
}

function sanitizeError(error) {
  return (error?.message || 'Unexpected project error.').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,950);
}

async function processJobs() {
  if (memory.running || memory.paused) return;
  memory.running = true;
  try {
    let job;
    while ((job = memory.jobs.shift())) {
      const project = projectById(job.id);
      const status = {prepare:'preparing',render:'rendering',swap:'swapping'}[job.action];
      project.status = status;
      const work = path.join(storage,'work',project.id);
      const emit = (progress,message) => {
        project.progress = Math.max(project.progress, Math.round(progress));
        project.message = message;
      };
      try {
        await mkdir(work,{recursive:true});
        emit(3,'Starting ' + status);
        if (job.action === 'prepare') {
          if (!project.kind && !project.species) Object.assign(project,await resolvePrompt(project.prompt));
          project.trend=trends();
          let percent = 5;
          const assetSettings = settings();
          const assets = await prepareAssets(project,{...assetSettings, xenocanto:assetSettings.xenoCanto},{
            ...binaries(),root,emit:(message) => emit(Math.min(48,percent+=4),String(message)),
          });
          emit(52,'Crossfading and normalizing the verified recordings');
          const publicDir = path.join(root,'public/cache',project.id);
          const mix = await createMix(project,assets,work);
          await mkdir(publicDir,{recursive:true});
          await copyFile(mix.preview,path.join(publicDir,'preview.m4a'));
          project.assets = {...assets,mixUrl:'/cache/' + project.id + '/preview.m4a',waveform:mix.waveform,waveformDurationSeconds:mix.waveformDurationSeconds};
          project.mixPath = mix.mixed;
          project.seo = seoFor(project,project.assets);
          emit(77,'Making the thumbnail');
          project.thumbnailUrl = await thumbnail(project,work);
        } else if (job.action === 'swap') {
          emit(25,'Changing the first verified photograph');
          const {photos,alternates = []} = project.assets;
          if (alternates.length) {
            const first = photos.shift();
            photos.unshift(alternates.shift());
            alternates.push(first);
          } else {
            photos.push(photos.shift());
          }
          project.seo = seoFor(project,project.assets);
          project.thumbnailUrl = await thumbnail(project,work);
        } else {
          project.export = await exportProject(project,work,emit);
          if(job.openOutput) {
            try {await openOutputFolder(project.export.files);}
            catch {project.export.openOutputError='The export was saved. Windows could not open the folder.';}
          }
        }
        project.status = job.action === 'render' ? 'finished' : 'ready';
        emit(100,job.action === 'render' ? 'Exported and verified on Desktop' : 'Ready to preview or export');
        if(job.action==='prepare' && project.renderAfterPrepare){
          project.renderAfterPrepare=false;
          enqueue(project,'render',{openOutput:project.openAfterRender});
        }
      } catch (error) {
        project.status = 'failed';
        project.error = sanitizeError(error);
        project.message = 'Project paused after an error';
        console.error('[Western Wildlife Studio]',project.id,project.error);
      }
      save();
    }
  } finally {
    memory.running = false;
  }
}
