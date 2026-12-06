import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {copyFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {brand,resolvePrompt,seoFor} from './wildlife.mjs';
import {refineBrief} from './prompt-providers.mjs';
import {credentialKeys,mergeProviderSettings,providerPermissionFlags,providerRegistry,providerSettingsStatus,testProviderHealth} from './api-vault.mjs';
import {readYoutubeUpload,uploadYoutube,youtubeStatus} from './youtube.mjs';
import {refreshTrends,startTrendWatch,trendSnapshot} from './trends.mjs';
import {prepareAssets} from './asset-engine.mjs';
import {binaries,createMix} from './media.mjs';
import {exportProject,openOutputFolder,thumbnail} from './renderer.mjs';
import {createCreativePlan} from './creative-plan.mjs';
import {createCreativeAudio} from './creative-audio.mjs';
import {
  inferProductionMode,isMissingSource,isScriptedPrompt,productionChoice,requestedProductionMode,
  sourceMatchError,UNIVERSAL_STUDIO,wantsRecordedSound,WILDLIFE_YOUTUBE,
} from './production-mode.mjs';
import {parseOpenIntent} from './universal-intent.mjs';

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
    generatedPlan:assets.generatedPlan,generatedAudio:assets.generatedAudio,sourceGap:assets.sourceGap,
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
  memory.jobs.push({id:project.id,action,openOutput:input.openOutput===true,refreshAssets:input.refreshAssets===true});
  save();
  setTimeout(processJobs,0);
  return publicProject(project);
}

export async function createProject(input) {
  const sourceMode=input.sourceMode ?? 'auto';
  const modeChoice=requestedProductionMode(input.productionMode);
  const plan=await resolveProductionPrompt(input.prompt,input.format,sourceMode,modeChoice);
  const project={...plan,formatChoice:input.format ?? 'auto',trend:trends(),id:randomUUID(),createdAt:new Date().toISOString(),status:'new',
    sourceMode,modeChoice,
    renderAfterPrepare:input.renderAfterPrepare===true,openAfterRender:input.openOutput===true};
  memory.projects.unshift(project);
  return enqueue(project,'prepare');
}

export async function projectAction(id, action, input={}) {
  const project=projectById(id);
  if(action==='metadata'){
    if(project.status!=='ready'||!project.assets||project.youtubeUpload?.receipt?.videoId){
      throw new Error('YouTube details can be edited on a prepared project before rendering or uploading.');
    }
    const title=typeof input.title==='string'?input.title.trim():'';
    const intro=typeof input.intro==='string'?input.intro.trim():'';
    if(!title||[...title].length>100||/[<>\r\n]/.test(title)) throw new Error('Enter a YouTube title of up to 100 characters on one line.');
    if([...intro].length>1000||/[<>]/.test(intro)) throw new Error('Use up to 1,000 characters and omit angle brackets in the description opener.');
    const metadataEdits={title,intro};
    const seo=seoFor({...project,metadataEdits},project.assets);
    const shortTag=project.format==='short'&&!/(?:^|\s)#shorts\b/i.test(seo.description)?'\n\n#Shorts':'';
    if(Buffer.byteLength(seo.description+shortTag,'utf8')>5000){
      throw new Error('Shorten the description opener to leave room for the generated description and source credits.');
    }
    Object.assign(project,{metadataEdits,seo});
    save();
    return publicProject(project);
  }
  if(action==='open-output') {
    await openOutputFolder(project.export?.files);
    return {opened:true};
  }
  if (action === 'retry') {
    const lastAction=project.lastAction || 'prepare';
    if(input.reviewFirst===true && lastAction==='prepare' && !active.has(project.status)) project.renderAfterPrepare=false;
    return enqueue(project,lastAction,{
      openOutput:input.reviewFirst!==true && project.openAfterRender,refreshAssets:lastAction==='prepare',
    });
  }
  if (action === 'reprepare') {
    if(input.reviewFirst===true && !active.has(project.status)) project.renderAfterPrepare=false;
    return enqueue(project,'prepare',{refreshAssets:true});
  }
  if (!['render','swap'].includes(action)) throw new Error('Choose a supported project action.');
  if (!project.assets || !project.mixPath || !existsSync(project.mixPath)) throw new Error('Prepare the project assets before using this action.');
  if (action === 'swap' && project.assets.photos.length + (project.assets.alternates?.length || 0) < 2) {
    throw new Error('Only one verified photograph is available for this project.');
  }
  return enqueue(project,action,input);
}

let youtubeActive=false;
function savedYoutubeUpload(audience,receipt){
  const issue=receipt.thumbnailIssue||receipt.releaseIssue;
  const waiting=receipt.pendingProcessing||!receipt.visibilityConfirmed;
  return {...audience,state:issue||waiting?'review':'finished',receipt,message:issue||
    (receipt.pendingProcessing?'YouTube is still processing this video. Refresh its status when processing finishes.':
      waiting?'YouTube has not confirmed the saved visibility yet.':'YouTube status verified.')};
}

export async function refreshYoutubeUpload(id) {
  const project=projectById(id);
  const upload=project.youtubeUpload;
  if(!upload?.receipt?.videoId) throw new Error('This project has no saved YouTube video to refresh.');
  if(youtubeActive) throw new Error('Wait for the active YouTube operation to finish.');
  youtubeActive=true;
  try{
    const receipt=await readYoutubeUpload({projectId:id,format:project.format,receipt:upload.receipt});
    project.youtubeUpload=savedYoutubeUpload({madeForKids:upload.madeForKids,synthetic:upload.synthetic},receipt);
    save();
    return project.youtubeUpload;
  }finally{
    youtubeActive=false;
  }
}

export async function startYoutubeUpload(id,input) {
  const project=projectById(id);
  const proof=project.export;
  if(project.status!=='finished' || !proof?.files?.video || input.sha256!==proof.sha256)
    throw new Error('Select the current exact final export.');
  if(youtubeActive) throw new Error('A YouTube transfer is already in progress.');
  const prior=project.youtubeUpload?.receipt;
  if(prior?.videoId&&prior.sha256!==proof.sha256){
    throw new Error('This project already has a YouTube video for an earlier export. Open that video in Studio or start a separate project for the revision.');
  }
  if(typeof input.selfDeclaredMadeForKids!=='boolean' || typeof input.containsSyntheticMedia!=='boolean')
    throw new Error('Confirm both YouTube audience and synthetic media settings.');
  const releasing=input.visibility!=='private';
  if(releasing){
    if(!prior?.visibilityConfirmed || prior.visibility!=='private' || prior.pendingProcessing || prior.thumbnailIssue || !prior.thumbnailSaved ||
      prior.sha256!==proof.sha256 || input.reviewed!==true)
      throw new Error('Stage the processed video as Private and complete the exact-file and Studio review first.');
  }
  if(!(await youtubeStatus({refresh:true})).connected) throw new Error('Connect and verify Wild Calls of North America first.');
  if(youtubeActive) throw new Error('A YouTube transfer is already in progress.');
  youtubeActive=true;
  const audience={madeForKids:input.selfDeclaredMadeForKids,synthetic:input.containsSyntheticMedia};
  project.youtubeUpload={...audience,state:'uploading',message:releasing?'Checking the staged YouTube video':'Uploading privately',receipt:prior};
  save();
  const onProgress=event=>{
    if(event?.phase==='uploading' && event.totalBytes>0) {
      project.youtubeUpload.phase='transfer';
      project.youtubeUpload.percent=Math.round(100*event.bytesSent/event.totalBytes);
      project.youtubeUpload.message='Transferring the exact export to YouTube';
    }
    if(event?.phase==='processing') {
      project.youtubeUpload.phase='processing';
      delete project.youtubeUpload.percent;
      project.youtubeUpload.message='Waiting for YouTube processing';
    }
  };
  void uploadYoutube({projectId:id,videoFile:proof.files.video,thumbnailFile:proof.files.thumbnail,sha256:proof.sha256,
    title:project.seo.title,description:project.seo.description,tags:project.seo.tags,format:project.format,
    selfDeclaredMadeForKids:audience.madeForKids,containsSyntheticMedia:audience.synthetic,visibility:input.visibility,
    approvedForRelease:releasing && input.reviewed===true,publishAt:input.publishAt,existingVideoId:prior?.videoId,onProgress,
  }).then(receipt=>{
    project.youtubeUpload=savedYoutubeUpload(audience,receipt);
  },error=>{
    project.youtubeUpload={...audience,state:'failed',receipt:prior,message:sanitizeError(error)};
  }).finally(()=>{youtubeActive=false;save();});
  return project.youtubeUpload;
}

function sanitizeError(error) {
  return (error?.message || 'Unexpected project error.').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,950);
}

async function resolveProductionPrompt(prompt,format,sourceMode,modeChoice='auto') {
  const intent=parseOpenIntent(prompt,format);
  const treatment=productionChoice(intent.prompt,sourceMode);
  if (modeChoice===UNIVERSAL_STUDIO ||
      (modeChoice==='auto' && (treatment==='illustrated' || isScriptedPrompt(intent.prompt,intent.primarySubject)))) {
    return {...intent,productionMode:UNIVERSAL_STUDIO,title:intent.subject,chapters:[]};
  }
  const plan=await resolvePrompt(prompt,format);
  const productionMode=modeChoice===WILDLIFE_YOUTUBE ? WILDLIFE_YOUTUBE : inferProductionMode(plan);
  return {...plan,productionMode};
}

async function prepareProduction(project, work, job, emit) {
  const treatment=productionChoice(project.prompt,project.sourceMode);
  if (job.refreshAssets || !project.productionMode) {
    const plan=await resolveProductionPrompt(project.prompt,project.formatChoice,project.sourceMode,project.modeChoice);
    Object.assign(project,{species:null,...plan});
  }
  project.trend=trends();
  const assetSettings=settings();
  let percent=5;
  const options={
    ...binaries(),root,refresh:job.refreshAssets,emit:message=>emit(Math.min(48,percent+=4),String(message)),
  };
  let sourceGap;
  let visuals={photos:[],clips:[],alternates:[]};
  if (project.productionMode===WILDLIFE_YOUTUBE) {
    try {
      const assets=await prepareAssets(project,{...assetSettings,xenocanto:assetSettings.xenoCanto},options);
      if(project.species && !assets.call && wantsRecordedSound(project.prompt)) {
        throw sourceMatchError('No verified recording matched the requested '+project.species.common+' sound.');
      }
      emit(52,'Mixing and checking the source audio');
      return {assets,mix:await createMix(project,assets,work)};
    } catch (error) {
      if (treatment==='recorded' || !isMissingSource(error)) throw error;
      sourceGap=error.message;
      visuals.photos=error.verifiedPhotos ?? [];
    }
  }
  emit(52,sourceGap?'Creating an illustrated version with original audio':'Writing and illustrating the scenes');
  const generatedPlan=await createCreativePlan(project);
  if (project.productionMode===UNIVERSAL_STUDIO && project.sourceMode!=='illustrated' && !generatedPlan.fictional) {
    visuals=await prepareAssets(project,assetSettings,options);
    if(!visuals.photos.length) {
      sourceGap='No verified photographs matched the brief. The video uses original graphics.';
    }
  }
  if (project.productionMode===WILDLIFE_YOUTUBE ||
      /\b(?:no (?:voiceover|narration|talking)|without (?:a )?(?:voiceover|narration)|instrumental only|ambience only)\b/i.test(project.prompt)) {
    generatedPlan.narration=false;
  }
  emit(62,generatedPlan.narration===false?'Creating the original soundtrack':'Preparing scene narration and music');
  const mix=await createCreativeAudio(project,generatedPlan,work);
  const generatedAudio={mode:mix.audioMode,narration:mix.audioMode==='synthetic-narration-and-score',
    voiceName:mix.voiceName,voiceProvider:mix.voiceProvider,sceneTimings:mix.sceneTimings};
  return {assets:{...visuals,generatedPlan,generatedAudio,sourceGap},mix};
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
          const {assets,mix}=await prepareProduction(project,work,job,emit);
          const publicDir = path.join(root,'public/cache',project.id);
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
