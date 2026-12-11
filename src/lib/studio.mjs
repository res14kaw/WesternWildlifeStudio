import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {copyFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {brand,fieldGuideFor,fieldGuideScript,listeningHookFor,resolvePrompt,seoFor} from './wildlife.mjs';
import {refineBrief} from './prompt-providers.mjs';
import {directSitcomScene} from './sitcom-director.mjs';
import {generateScenePaintedBackground,renderSitcom,renderSitcomThumbnail} from './sitcom-render.mjs';
import {backdropCacheKey,generateSitcomBackdrop} from './sitcom-backdrop-art.mjs';
import {planSeasonOne} from './sitcom-season.mjs';
import {synthesizeSitcomLines} from './sitcom-voices.mjs';
import {CAST_EDGE_VOICES, CAST_SAPI_VOICES, EDGE_VOICES, NARRATOR_EDGE_VOICE, sapiProfileForCast} from './sitcom-voice-catalog.mjs';
import {credentialKeys,mergeProviderSettings,providerPermissionFlags,providerRegistry,providerSettingsStatus,testProviderHealth} from './api-vault.mjs';
import {dryRunYoutubeUpload,readYoutubeUpload,uploadYoutube,youtubeStatus} from './youtube.mjs';
import {refreshTrends,startTrendWatch,trendSnapshot} from './trends.mjs';
import {isNoncommercialBaldEagleTrack,prepareAssets} from './asset-engine.mjs';
import {describeVisualSearchFailure} from './universal-visuals.mjs';
import {binaries,createMix} from './media.mjs';
import {desktop,exportDraft,exportProject,exportVariant,openOutputFolder,thumbnail} from './renderer.mjs';
import {orderStudioQueue,restoreStudioQueue} from './studio-queue.mjs';
import {applyStoryboardEdits,storyboardFor} from './storyboard-edits.mjs';
import {createOwnedMediaLibrary,normalizeMixSettings} from './owned-media.mjs';
import {existingExportFile} from './export-location.mjs';
import {createCreativePlan} from './creative-plan.mjs';
import {reviewStoryboardCoverage} from './story-art-review.mjs';
import {createCreativeAudio} from './creative-audio.mjs';
import {createFinalReview,hasCompleteFinalReview} from './final-review.mjs';
import {updatePostingCalendar} from './posting-calendar.mjs';
import {
  explicitlyRequestsAnimalRecording,isMaleDeerSubject,isScriptedPrompt,productionChoice,requestedProductionMode,
  requiresSynchronizedWildlife,requiresWildlifeSubjectAudio,sourceMatchError,UNIVERSAL_STUDIO,wantsAnimalRecording,WILDLIFE_YOUTUBE,
} from './production-mode.mjs';
import {needsWildlifeReprepare,parseOpenIntent} from './universal-intent.mjs';
import {hasAuthoredStoryboard} from './authored-storyboard.mjs';
import {normalizeVideoBrief} from './video-brief.mjs';
import {classifyLearnerFailure,createLearnerAgent} from './learner-agent.mjs';
import {auditFailure,auditRenderedMedia,auditWarnings,automaticUploadRequest,MEDIA_AUDIT_POLICY,verifyUploadFile} from './upload-workflow.mjs';
import {broadcastVisualShots,isVerifiedLocalVisual,replaceBroadcastVisual} from '../video/subject-media.mjs';
import {KIDS_STORY,isKidsStoryRequest} from './kids-story-mode.mjs';
import {planKidsStory} from './kids-story-plan.mjs';
import {kidsStoryAudioStatus,prepareKidsAudio} from './kids-story-audio.mjs';

const root = process.cwd();
const storage = path.join(root,'data');
const stateFile = path.join(storage,'studio.json');
const settingsFile = path.join(storage,'settings.json');
const calendarFile = path.join(storage,'posting-calendar.json');
const learner=createLearnerAgent({file:path.join(storage,'studio-memory.json')});
const ownedMedia=createOwnedMediaLibrary(root);
const storyboardModels=new WeakMap();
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
    if(['waiting','auditing','uploading'].includes(project.automaticUpload?.state)||
        (project.automaticUpload?.state==='queued'&&project.status==='finished')) {
      project.automaticUpload={...project.automaticUpload,state:'interrupted',
        message:'Studio restarted. Retry this exact private upload from Review.'};
    }
  }
  return {projects,jobs:restoreStudioQueue(projects),running:false,current:null};
})();

function save() {saveJson(stateFile,memory.projects);}
function projectById(id) {
  const project = memory.projects.find(item => item.id === id);
  if (!project) throw new Error('That project could not be found.');
  return project;
}

function savedSettings() {return readJson(settingsFile,{});}
// Google AI Motion credentials beyond the single-key provider vault: the
// Vertex AI project/location/OAuth token + Veo model/provider choice saved
// from Settings (or the environment). Blank means "not configured" and the
// render resolves Gemini Omni from the saved Gemini key instead.
function settings() {
  const saved=savedSettings();
  const merged=mergeProviderSettings(saved,{root});
  const firstText=(...values)=>values.find((value)=>typeof value==='string'&&value.trim())?.trim()||'';
  const veoModel=['veo-3.1-generate-001','veo-3.1-fast-generate-001'].includes(saved.veoModel)?saved.veoModel:'veo-3.1-generate-001';
  const videoProvider=['auto','vertex','gemini-omni','gemini','veo'].includes(saved.videoProvider)?saved.videoProvider:'auto';
  return {...merged,
    vertexProject:firstText(saved.vertexProject,saved.googleCloudProject,process.env.WWS_VERTEX_PROJECT,process.env.VERTEX_PROJECT,process.env.GOOGLE_CLOUD_PROJECT,process.env.GCP_PROJECT),
    googleCloudProject:firstText(saved.googleCloudProject,saved.vertexProject,process.env.GOOGLE_CLOUD_PROJECT,process.env.WWS_VERTEX_PROJECT,process.env.VERTEX_PROJECT,process.env.GCP_PROJECT),
    vertexLocation:firstText(saved.vertexLocation,saved.googleCloudLocation,process.env.WWS_VERTEX_LOCATION,process.env.VERTEX_LOCATION,process.env.GOOGLE_CLOUD_LOCATION)||'us-central1',
    vertexAccessToken:firstText(saved.vertexAccessToken,process.env.WWS_VERTEX_ACCESS_TOKEN,process.env.VERTEX_ACCESS_TOKEN,process.env.GOOGLE_ACCESS_TOKEN,process.env.GOOGLE_CLOUD_ACCESS_TOKEN),
    veoModel,videoProvider};
}

// Internal desktop-only handoff. This value is never included in a renderer response or job status.
export function cartoonProviderCredentials() {
  const configured=settings();
  return {geminiApiKey:configured.gemini||'',geminiFreeTier:configured.geminiFreeTier===true};
}

function settingsStatus() {
  const status=providerSettingsStatus(savedSettings(),{root});
  const resolved=settings();
  return {...status.configured,...status,
    vertexProject:Boolean(resolved.vertexProject),googleCloudProject:resolved.vertexProject,
    vertexAccessToken:Boolean(resolved.vertexAccessToken),
    vertexConfigured:Boolean(resolved.vertexProject&&resolved.vertexAccessToken),
    vertexLocation:resolved.vertexLocation,veoModel:resolved.veoModel,videoProvider:resolved.videoProvider};
}

export function vaultSnapshot() {
  return {settings:settingsStatus(),providers:providerRegistry(),health:healthCache};
}

export async function checkProviderVault() {
  if(!healthCheck) {
    // Background provider health check: a transient network timeout (the
    // archive.org probe included — it gets its own longer budget in
    // api-vault.mjs) must never interrupt the user, so a failed check is
    // swallowed silently and the last known snapshot is returned instead.
    const current=testProviderHealth(settings()).then(report=>{
      if(healthCheck===current) healthCache=report;
    },()=>{
      /* silent: keep the previous health snapshot */
    }).finally(()=>{
      if(healthCheck===current) healthCheck=null;
    });
    healthCheck=current;
  }
  try {
    await healthCheck;
  } catch {
    /* silent: background checks never throw at the caller */
  }
  return vaultSnapshot();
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
  // Vertex AI / Google AI video settings (project, location, OAuth token,
  // Veo model, provider choice) are saved alongside the key vault so the
  // sitcom renderer can resolve them server-side; blank deletes the value.
  for(const [key,max] of [['vertexProject',400],['googleCloudProject',400],['vertexLocation',80],['veoModel',80],['videoProvider',40]]) {
    if(!Object.hasOwn(input,key)) continue;
    const value=(typeof input[key]==='string'?input[key]:'').trim();
    if(value.length>max) throw new Error('The ' + key + ' setting is too long.');
    if(!value) {delete next[key]; continue;}
    if(key==='vertexLocation'&&!/^[a-z0-9-]+$/i.test(value)) throw new Error('Vertex location must look like us-central1.');
    if(key==='veoModel'&&!['veo-3.1-generate-001','veo-3.1-fast-generate-001'].includes(value)) throw new Error('Choose veo-3.1-generate-001 or veo-3.1-fast-generate-001.');
    if(key==='videoProvider'&&!['auto','vertex','gemini-omni','gemini','veo'].includes(value)) throw new Error('Video provider must be auto, vertex or gemini-omni.');
    next[key]=value;
  }
  if(Object.hasOwn(input,'vertexAccessToken')) {
    const value=(typeof input.vertexAccessToken==='string'?input.vertexAccessToken:'').trim();
    if(value.length>4000) throw new Error('The Vertex access token is too long.');
    if(value) next.vertexAccessToken=value; else delete next.vertexAccessToken;
  }
  saveJson(settingsFile,next);
  healthCache=null;
  healthCheck=null;
  return settingsStatus();
}

export function enhance(prompt,provider) {return refineBrief(prompt,settings(),provider);}

// The AI Director is text-only: it stages cast/scenes from names, roles and
// prompts, never from sprite/backdrop pixels. Strip every heavy base64 media
// string (cast sprite slots, scene backdrop/painted images) from its context
// before the request crosses IPC or reaches a provider, so a request carrying
// uploaded sprites can never trip "The Studio request is too large." The
// render path below keeps the full media — renderSitcom materializes valid
// data:image/... URIs into public/cache/sitcom-runtime/ before validation.
const DIRECTOR_CAST_MEDIA_KEYS=['spriteUrl','portraitUrl','talkingOpenSprite','talkingOpenUrl','talkingWideSprite','talkingWideUrl','imageUrl','sprite'];
const DIRECTOR_SCENE_MEDIA_KEYS=['backdropImageUrl','paintedBackgroundUrl','paintedBackdropUrl','backdropUrl','imageUrl'];
function stripDirectorMediaFrom(value,keys) {
  if(!value||typeof value!=='object') return value;
  const copy={...value};
  for(const key of keys) delete copy[key];
  return copy;
}
export function stripHeavyMediaForDirector(input={}) {
  if(!input||typeof input!=='object'||Array.isArray(input)) return input;
  const stripped={...input};
  if(Array.isArray(input.cast)) stripped.cast=input.cast.map(member=>stripDirectorMediaFrom(member,DIRECTOR_CAST_MEDIA_KEYS));
  if(Array.isArray(input.scenes)) stripped.scenes=input.scenes.map(scene=>stripDirectorMediaFrom(scene,DIRECTOR_SCENE_MEDIA_KEYS));
  if(input.context&&typeof input.context==='object'&&!Array.isArray(input.context)) {
    const context={...input.context};
    if(Array.isArray(context.cast)) context.cast=context.cast.map(member=>stripDirectorMediaFrom(member,DIRECTOR_CAST_MEDIA_KEYS));
    if(Array.isArray(context.scenes)) context.scenes=context.scenes.map(scene=>stripDirectorMediaFrom(scene,DIRECTOR_SCENE_MEDIA_KEYS));
    stripped.context=context;
  }
  return stripped;
}
export const stripSitcomDirectorMedia=stripHeavyMediaForDirector;

// Sitcom Studio AI Director: local Ollama first, then OpenRouter's free
// router with the key already saved in the AI Brain Vault (settings()).
// The browser only receives the structured plan, never a provider key.
export function sitcomDirect(input={}) {return directSitcomScene({...stripHeavyMediaForDirector(input),settings:settings()});}

// Sitcom renders receive the vault settings server-side so the saved Gemini
// key can paint scene backgrounds first (Gemini image generation, then the
// free Pollinations endpoint, then the local SVG fallback; illustrated
// backdrops are also cached on disk by content hash) and the Vertex
// project/token (when configured in Settings) can drive Veo 3.1
// Google AI Motion clips. The keys themselves never reach the browser or
// the render receipt. Valid data:image/... sprites/backdrops are allowed
// through untouched: renderSitcom materializes them into local files under
// public/cache/sitcom-runtime/ before desktop media validation, so a render
// never fails with "needs a verified local media file in the project cache".
export function sitcomRender(input={}) {
  return renderSitcom(input,{settings:settings(),offline:process.env.WWS_OFFLINE==='1'});
}

// Auto-thumbnail generator (1280×720): scene backdrop + 2–3 expressive cast
// sprites + bold episode-title type, rasterized to PNG with sharp and saved
// into the public thumbnail cache so the studio can preview it immediately
// and the 1-click Save Thumbnail button downloads the exact PNG.
export async function sitcomThumbnail(input={}) {
  const sharedDir=path.join(root,'public','cache','sitcom-thumbnails');
  await mkdir(sharedDir,{recursive:true});
  const rendered=await renderSitcomThumbnail(input??{});
  const filePath=path.join(sharedDir,rendered.fileName);
  writeFileSync(filePath,rendered.buffer);
  const publicUrl=`/cache/sitcom-thumbnails/${rendered.fileName}`;
  return {
    format:rendered.format,
    width:rendered.width,
    height:rendered.height,
    title:rendered.title,
    showName:rendered.showName,
    spriteCount:rendered.spriteCount,
    fileName:rendered.fileName,
    filePath,
    imageUrl:publicUrl,
    thumbnailUrl:publicUrl,
    url:publicUrl,
    bytes:rendered.bytes,
  };
}

// Season 1 AI Showrunner: the 12-episode, 6-minute planner for THE GOOD
// SIDE. Pure plan (episode loglines + 6–8 location scenes each); the studio
// turns plan entries into episode records locally. Passing an
// `episodeNumber` (1–12) also returns that episode's rich outline
// (location beats, shoulder debate, tag) for the Showrunner selector.
export function sitcomShowrunner(input={}) {
  const plan = planSeasonOne(input?.context ?? input ?? {});
  const episodeNumber = Math.round(Number(input?.episodeNumber) || 0);
  const episode = episodeNumber ? plan.episodes.find((ep) => ep.episodeNumber === episodeNumber) ?? null : null;
  return episode ? {...plan, episode} : plan;
}

// Expressive neural voice catalogue: Edge neural primary, natural Windows
// SAPI/OneCore middle tier, clean Kokoro WAV fallback — with the distinct
// per-character casting and tuned rate/pitch profiles for every engine.
export function sitcomVoiceCatalogue() {
  return {
    voices: EDGE_VOICES,
    castVoices: CAST_EDGE_VOICES,
    narratorVoice: NARRATOR_EDGE_VOICE,
    sapiCasting: CAST_SAPI_VOICES,
    engineChain: ['edge-tts', 'windows-sapi', 'kokoro'],
    castProfiles: Object.fromEntries(
      [...Object.keys(CAST_EDGE_VOICES), 'NARRATOR'].map((id) => [id, sapiProfileForCast(id)]),
    ),
  };
}

// Live-preview neural synthesis: Edge neural per line (grouped by voice),
// then the natural Windows voices, then the Kokoro WAV fallback per line.
export async function sitcomSynthesize(input={}) {
  const lines = Array.isArray(input?.lines) ? input.lines : [];
  return synthesizeSitcomLines(lines,{offline:process.env.WWS_OFFLINE==='1'});
}

// One-off Gemini backdrop for the live Scene Builder: generates (or reuses
// the on-disk cache) a 16:9 illustrated set and returns its public cache URL.
export async function sitcomBackdrop(input={}) {
  const scene=input?.scene&&typeof input.scene==='object'?input.scene:{};
  const format=input?.format==='short'?'short':'episode';
  const offline=process.env.WWS_OFFLINE==='1';
  const configured=settings();
  const key=typeof configured.gemini==='string'?configured.gemini.trim():'';
  if(offline||!key) return {imageUrl:null,source:'layered-fallback',reason:offline?'studio is offline':'no Gemini key saved in the AI Brain Vault'};
  const sharedDir=path.join(root,'public','cache','sitcom-backdrops');
  const cacheKey=backdropCacheKey(scene,{format});
  const cached=['png','jpg','webp'].map(ext=>path.join(sharedDir,`${cacheKey}.${ext}`)).find(file=>existsSync(file));
  if(cached) return {imageUrl:`/cache/sitcom-backdrops/${path.basename(cached)}`,source:'cache'};
  const art=await generateSitcomBackdrop(scene,{apiKey:key,offline}).catch(()=>null);
  if(!art) return {imageUrl:null,source:'layered-fallback',reason:'Gemini did not return a backdrop (quota, timeout or model unavailable)'};
  await mkdir(sharedDir,{recursive:true});
  const fileName=`${cacheKey}.${art.ext}`;
  await writeFileSync(path.join(sharedDir,fileName),art.buffer);
  return {imageUrl:`/cache/sitcom-backdrops/${fileName}`,source:'gemini'};
}

// Stage 1 — Hand-Painted 2D Theatrical Scene Backgrounds: one 1920x1080
// painting per scene (empty set, zero people), saved into the public
// painted-background cache so the studio can preview it immediately and the
// 1080p render reuses the exact same file. Painting order is Gemini image
// generation first (with the Gemini key saved in the AI Brain Vault), then
// the free Pollinations endpoint, then the procedural painterly SVG
// fallback from generateScenePaintedBackground — so an offline or
// quota-limited request never fails. `regenerate:true` (or an explicit seed
// from the Regenerate Art button) paints a fresh variant.
export async function sitcomPaintedBackground(input={}) {
  const scene=input?.scene&&typeof input.scene==='object'?input.scene:{};
  const sceneIndex=Math.max(0,Math.trunc(Number(input?.sceneIndex??input?.index??scene?.sceneIndex??0)||0));
  const locationParts=[
    typeof input?.location==='string'?input.location:'',
    scene?.backdropPrompt,scene?.name,scene?.locationText,
    scene?.location?.customPlace,
    [scene?.location?.city,scene?.location?.state,scene?.location?.country].filter(Boolean).join(', '),
    scene?.backdropPreset,
  ].filter(Boolean);
  const location=input?.location&&typeof input.location==='object'?input.location:locationParts.join(' — ')||'a warm small-town theatrical set';
  const regenerate=input?.regenerate===true||input?.fresh===true;
  const explicitSeed=Number.isFinite(Number(input?.seed))&&input?.seed!==undefined&&input?.seed!==null&&input?.seed!==''?Math.abs(Math.trunc(Number(input.seed))):undefined;
  const seed=explicitSeed??(regenerate?(Date.now()%1000000000):undefined);
  const sharedDir=path.join(root,'public','cache','sitcom-painted-backgrounds');
  const configured=settings();
  const painted=await generateScenePaintedBackground({
    location,
    scene,
    timeOfDay:input?.timeOfDay??scene?.timeOfDay??'day',
    mood:input?.mood??scene?.mood??'',
    jobDir:sharedDir,
    sceneIndex,
    seed,
    offline:process.env.WWS_OFFLINE==='1',
    timeoutMs:Number.isFinite(Number(input?.timeoutMs))?Number(input.timeoutMs):60000,
    // Saved Gemini key (server-side only, never returned to the browser):
    // painted backgrounds try Gemini image generation first, then
    // Pollinations, then the local procedural SVG.
    geminiApiKey:typeof configured.gemini==='string'?configured.gemini:'',
    settings:configured,
  });
  const publicUrl=`/cache/sitcom-painted-backgrounds/${painted.fileName}`;
  return {
    ...painted,
    imageUrl:publicUrl,
    backdropImageUrl:publicUrl,
    paintedBackgroundUrl:publicUrl,
    paintedBackdropUrl:publicUrl,
    url:publicUrl,
    source:painted.source,
    regenerate,
  };
}
export const sitcomScenePaintedBackground=sitcomPaintedBackground;

export function trends(refresh=false) {
  if(process.env.WWS_OFFLINE==='1') return trendSnapshot();
  if(refresh) return refreshTrends(settings(),true);
  startTrendWatch(settings);
  return trendSnapshot();
}

const downloadable=new Set(['video','thumbnail','title','description','tags','metadata','review','receipt','subtitles']);
export async function projectDownload(id,kind,expectedSha) {
  if(!downloadable.has(kind)) throw new Error('Unknown export file.');
  const output=projectById(id).export;
  if(expectedSha!==undefined&&(!/^[a-f0-9]{64}$/.test(expectedSha)||expectedSha!==output?.sha256)) {
    throw new Error('That export version is no longer available.');
  }
  const file=await existingExportFile(output,kind,{desktopDirectory:desktop});
  if(!file) throw new Error('The requested export file is unavailable.');
  return file;
}

function publicAssets(assets) {
  if (!assets) return null;
  const sourceOnly=assets.fieldShort?.mode==='source-only';
  const show = (asset) => {
    if(!asset) return null;
    const {url,credit,license,licenseUrl,source,location,width,height,kind,focusX,focusY,label,shareAlike,duration,durationSeconds,
      bytes,sha256,sceneId,sceneIds,contextSceneIds,inPointSeconds,outPointSeconds,posterUrl,
      audioRole,visualMatch,visualNote,missionIdentity,generated,generatedProvider,illustrative,mediaKind,offset,motionPreset,visualReview}=asset;
    return {url,credit,license,licenseUrl,source,location,width,height,kind,focusX,focusY,label,shareAlike,duration,inPointSeconds,outPointSeconds,
      durationSeconds,bytes,sha256,sceneId,sceneIds,contextSceneIds,posterUrl,audioRole,visualMatch,visualNote,
      missionIdentity,generated,generatedProvider,illustrative,mediaKind,offset,motionPreset,visualReview};
  };
  return {
    photos:assets.photos.map(show), alternates:(assets.alternates || []).map(show), clips:(assets.clips || []).map(show), call:show(assets.call),
    ambience:sourceOnly?null:show(assets.ambience), background:sourceOnly?null:show(assets.background),
    discovery:assets.discovery, mixUrl:assets.mixUrl, waveform:assets.waveform,waveformDurationSeconds:assets.waveformDurationSeconds,
    generatedPlan:assets.generatedPlan,generatedAudio:assets.generatedAudio,sourceGap:assets.sourceGap,
    visualOverrides:assets.visualOverrides,fieldGuide:assets.fieldGuide,fieldGuideAudio:assets.fieldGuideAudio,
    kidsTimeline:assets.kidsTimeline, fieldShort:assets.fieldShort, synchronizedField:assets.synchronizedField,
  };
}

function publicProject(project) {
  const {mixPath:_mixPath,kidsStory:_kidsStory,queuedJob,pendingEdit:_pendingEdit,editHistory:_editHistory,voicePreset:_voicePreset,...item} = project;
  let storyboard;
  if(project.status==='ready'&&project.assets&&!project.export) {
    if(!storyboardModels.has(project.assets)) storyboardModels.set(project.assets,storyboardFor(project));
    storyboard=storyboardModels.get(project.assets);
  }
  return {...item,queuePosition:queuedJob?.position,canUndoEdit:Boolean(project.editHistory?.length),
    needsWildlifeReprepare:needsWildlifeReprepare(project),needsBriefReprepare:needsBriefReprepare(project),
    storyboard,assets:publicAssets(project.assets)};
}

export function studioSnapshot() {
  const projects = memory.projects.map(publicProject);
  const vault = new Map();
  for (const {assets} of projects) {
    if (!assets) continue;
    for (const asset of [...assets.photos,...assets.alternates,...assets.clips,assets.call,assets.ambience,assets.background].filter(Boolean)) vault.set(asset.url,asset);
  }
  return {projects,brand,vault:[...vault.values()],ownedMedia:ownedMedia.snapshot(),settings:settingsStatus(),trends:trends(),calendar:readPostingCalendar()};
}

export function importOwnedMedia(files) {return ownedMedia.importFiles(files);}
export function saveBrandPreset(preset) {return ownedMedia.savePreset(preset);}

async function publishOwnedVisual(id,asset) {
  const filename=asset.sha256+'.'+asset.extension;
  const url='/cache/'+id+'/'+filename;
  const local=path.join(root,'public',url.slice(1));
  await mkdir(path.dirname(local),{recursive:true});
  await copyFile(asset.path,local);
  return {...asset,path:local,url};
}

async function brandForProject(id,preset) {
  if(!preset) return undefined;
  const logo=preset.logo?await publishOwnedVisual(id,preset.logo):null;
  return {name:preset.name,titleText:preset.titleText,accent:preset.accent,logoUrl:logo?.url,logoSha256:logo?.sha256};
}

function readPostingCalendar() {
  return readJson(calendarFile,{timeZone:null,plans:[]});
}

export function savePostingCalendar(input) {
  const calendar=updatePostingCalendar(readPostingCalendar(),input,memory.projects);
  saveJson(calendarFile,calendar);
  return calendar;
}

function enqueue(project, action, input={}) {
  if (active.has(project.status)) throw new Error('That project is already in the queue.');
  if(!['draft','variant'].includes(action)) delete project.finalReview;
  const previousStatus=project.status;
  project.status = 'queued';
  project.lastAction = action;
  project.progress = 0;
  project.message = 'Waiting for the studio worker';
  delete project.error;
  const job={id:project.id,action,previousStatus,position:memory.jobs.length,openOutput:input.openOutput===true,
    refreshAssets:input.refreshAssets===true,reparse:input.reparse===true};
  project.queuedJob=job;
  memory.jobs.push(job);
  save();
  setTimeout(processJobs,0);
  return publicProject(project);
}

function needsBriefReprepare(project) {
  const plan=project.assets?.generatedPlan;
  if(project.productionMode!==UNIVERSAL_STUDIO||!plan||project.export||project.youtubeUpload?.receipt?.videoId) return false;
  if(hasAuthoredStoryboard(project.prompt)&&!plan.storyBrief) return true;
  return plan.provider==='gemini'&&(project.sourceMode==='illustrated'||plan.fictional)&&
    productionChoice(project.prompt,project.sourceMode)!=='recorded'&&Boolean(plan.scenes?.some(scene=>scene.visualMode!=='diagram'))&&
    !project.assets.photos?.some(asset=>['gemini-scene','imported-illustration'].includes(asset.generatedProvider)&&asset.visualReview?.passed);
}

function needsProjectReprepare(project) {
  return needsBriefReprepare(project)||needsWildlifeReprepare(project);
}

function enqueueRenderReprepare(project,{localOnly,openOutput}={}) {
  if(localOnly&&!project.offline) throw new Error('Reconnect to rebuild this project, or create an offline project.');
  project.renderAfterPrepare=true;
  project.openAfterRender=openOutput===true;
  return enqueue(project,'prepare',{reparse:true});
}

function replacePreparedVisual(project, input) {
  const assets=project.assets;
  if(input.sceneId!==undefined) return replaceBroadcastVisual(project,assets,input);
  const photos=[...assets.photos];
  const alternates=[...(assets.alternates??[])];
  if(input.currentUrl!==undefined||input.replacementUrl!==undefined) {
    const current=photos.findIndex(asset=>asset.url===input.currentUrl);
    const replacement=alternates.findIndex(asset=>asset.url===input.replacementUrl);
    if(current<0||replacement<0||photos.some(asset=>asset.url===input.replacementUrl)) {
      throw new Error('Choose a different verified photo from this project’s alternatives.');
    }
    [photos[current],alternates[replacement]]=[alternates[replacement],photos[current]];
  } else if(alternates.length) {
    const first=photos.shift();
    photos.unshift(alternates.shift());
    alternates.push(first);
  } else {
    photos.push(photos.shift());
  }
  return {...assets,photos,alternates};
}

export async function createProject(input) {
  const prompt=normalizeVideoBrief(input.prompt);
  const storyPlanner=input.storyPlanner??'auto';
  if(!['auto','gemini'].includes(storyPlanner)) throw new Error('Choose Automatic or Gemini for story planning.');
  const kids=isKidsStoryRequest(prompt,input.productionMode);
  const offline=kids||input.offline===true;
  const requestedMode=kids?KIDS_STORY:requestedProductionMode(input.productionMode??'auto');
  if(storyPlanner==='gemini') {
    if(offline||requestedMode===WILDLIFE_YOUTUBE) throw new Error('Gemini story planning requires an online Universal Studio project.');
    if(hasAuthoredStoryboard(prompt)) {
      throw new Error('Choose Automatic for numbered or timed scenes. Studio uses those directions as the storyboard.');
    }
  }
  if(!kids&&offline&&(requestedMode===WILDLIFE_YOUTUBE||productionChoice(prompt,input.sourceMode)==='recorded')) {
    throw new Error('Offline creation uses local illustrations. Choose a prepared project to render an existing recording offline.');
  }
  if(offline&&input.automaticUpload?.mode==='private') throw new Error('Save the offline export locally before starting a YouTube transfer.');
  if(kids) {
    const status=await kidsStoryAudioStatus();
    if(!status.ready) throw new Error(status.message);
  }
  const sourceMode=offline?'illustrated':input.sourceMode??'auto';
  const modeChoice=kids?KIDS_STORY:offline||storyPlanner==='gemini'?UNIVERSAL_STUDIO:requestedMode;
  let storyboardImageIds;
  if(input.storyboardImageIds!==undefined) {
    const ids=input.storyboardImageIds;
    if(storyPlanner!=='gemini'||sourceMode!=='illustrated'||offline||!Array.isArray(ids)||ids.length<3||ids.length>12||new Set(ids).size!==ids.length) {
      throw new Error('Choose Gemini and Illustrated, then select 3 to 12 distinct images in shot order.');
    }
    const images=await Promise.all(ids.map(id=>ownedMedia.resolve(id)));
    if(images.some(asset=>asset.kind!=='photo')) throw new Error('Storyboard artwork must contain still images.');
    storyboardImageIds=images.map(({id})=>id);
  }
  const plan=await resolveProductionPrompt(prompt,input.format,sourceMode,modeChoice);
  const automaticUpload=automaticUploadRequest(input.automaticUpload,plan.productionMode);
  const project={...plan,formatChoice:kids?'long':input.format ?? 'auto',...(kids?{}:{trend:trends()}),id:randomUUID(),createdAt:new Date().toISOString(),status:'new',
    sourceMode,modeChoice,automaticUpload,...(storyPlanner==='gemini'?{storyPlanner}:{}),...(offline?{offline:true}:{}),
    ...(storyboardImageIds?{storyboardImageIds}:{}),
    renderAfterPrepare:Boolean(automaticUpload)||input.renderAfterPrepare===true,openAfterRender:input.openOutput===true};
  const preset=await ownedMedia.resolvePreset(input.brandPresetId);
  if(preset) {
    project.brandPresetId=preset.id;
    project.brandStyle=await brandForProject(project.id,preset);
  }
  memory.projects.unshift(project);
  return enqueue(project,'prepare');
}

export async function projectAction(id, action, input={}) {
  const project=projectById(id);
  if(action==='queue-up'||action==='queue-down') {
    orderStudioQueue(memory.jobs,id,action==='queue-up'?-1:1);
    save();
    return publicProject(project);
  }
  if(action==='cancel-job') {
    const index=memory.jobs.findIndex(job=>job.id===id);
    if(index>=0) {
      const [job]=memory.jobs.splice(index,1);
      delete project.queuedJob;
      memory.jobs.forEach((queued,position)=>{queued.position=position;});
      settleCancelled(project,job);
    } else if(active.has(project.status)&&memory.current?.job.id===id) {
      memory.current.controller.abort();
      project.message='Cancelling at the next safe checkpoint';
    } else throw new Error('There is no active production job to cancel.');
    save();
    return publicProject(project);
  }
  if(action==='retry-upload') {
    if(!['blocked','interrupted'].includes(project.automaticUpload?.state)||project.status!=='finished') {
      throw new Error('There is no interrupted automatic upload for this export.');
    }
    queueAutomaticUpload(project);
    return publicProject(project);
  }
  if(project.youtubeUpload?.state==='uploading'||['waiting','auditing','uploading'].includes(project.automaticUpload?.state)) {
    if(action!=='open-output') throw new Error('Wait for the current upload to finish before changing this project.');
  }
  if(action==='final-review') {
    const proof=project.export;
    const review=createFinalReview(project,input);
    await verifyUploadFile({...proof,files:{...proof.files,video:await projectDownload(id,'video',review.sha256)}});
    if(project.export!==proof||project.status!=='finished'||project.youtubeUpload?.state==='uploading') {
      throw new Error('The project changed during review. Open its current final export and try again.');
    }
    project.finalReview=review;
    save();
    return publicProject(project);
  }
  if(['storyboard','undo-edit','mix','owned-visual','owned-narration'].includes(action)) {
    if(project.status!=='ready'||!project.assets||project.export||project.youtubeUpload?.receipt?.videoId) {
      throw new Error('Finish preparing the preview before editing it. Create a new project to edit an existing export.');
    }
    if(action==='undo-edit') {
      const prior=project.editHistory?.at(-1);
      if(!prior) throw new Error('There is no saved edit to undo.');
      if(!existsSync(prior.mixPath)) throw new Error('The previous mix is missing.');
      project.editHistory.pop();
      Object.assign(project,prior,{message:'The previous edit was restored.'});
      save();
      return publicProject(project);
    }
    if(action==='storyboard') {
      applyStoryboardEdits(project,input);
      project.pendingEdit={kind:'storyboard',input};
    } else if(action==='mix') {
      const mixSettings=normalizeMixSettings(input.mixSettings??input);
      const brandPresetId=Object.hasOwn(input,'brandPresetId')?input.brandPresetId:project.brandPresetId;
      await Promise.all([ownedMedia.resolveMix(mixSettings),ownedMedia.resolvePreset(brandPresetId)]);
      if(project.status!=='ready') throw new Error('The project changed while verifying the imported audio.');
      project.pendingEdit={kind:'mix',mixSettings,brandPresetId};
    } else if(action==='owned-narration') {
      const scene=storyboardFor(project)?.scenes.find(({id:sceneId})=>sceneId===input.sceneId);
      if(project.productionMode!==UNIVERSAL_STUDIO||project.assets.generatedPlan.narration===false||!scene?.narrationText.trim()) {
        throw new Error('Choose a Universal scene that already has a narration transcript.');
      }
      const media=input.mediaId?await ownedMedia.resolve(input.mediaId):null;
      if(project.status!=='ready'||input.revision!==storyboardFor(project)?.revision) throw new Error('Refresh the storyboard before changing its narration.');
      if(media&&media.kind!=='audio') throw new Error('Choose an imported audio recording.');
      project.pendingEdit={kind:'owned-narration',sceneId:scene.id,mediaId:media?.id??null};
    } else {
      if(project.productionMode!==UNIVERSAL_STUDIO||project.requiresSubjectVisuals) {
        throw new Error('Imported visuals are supported in Universal projects without a required verified subject.');
      }
      const scene=project.assets.generatedPlan.scenes.find(({sceneId})=>sceneId===input.sceneId);
      const media=await ownedMedia.resolve(input.mediaId);
      if(project.status!=='ready'||input.revision!==storyboardFor(project)?.revision) throw new Error('Refresh the storyboard before replacing this scene.');
      if(!scene||!['photo','clip'].includes(media.kind)||!media.sceneReady) throw new Error('Choose an imported visual approved for scene use.');
      project.pendingEdit={kind:'owned-visual',sceneId:scene.sceneId,mediaId:media.id};
    }
    return enqueue(project,action==='mix'?'mix':'storyboard');
  }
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
    if(Buffer.byteLength(seo.description,'utf8')>5000){
      throw new Error('Shorten the description opener to leave room for the generated description and source credits.');
    }
    Object.assign(project,{metadataEdits,seo});
    save();
    return publicProject(project);
  }
  if(action==='open-output') {
    await openOutputFolder({video:await projectDownload(id,'video')});
    return {opened:true};
  }
  if (action === 'retry') {
    const lastAction=project.lastAction || 'prepare';
    if(!['failed','interrupted'].includes(project.status)) throw new Error('Only a failed or interrupted job can be retried.');
    if(lastAction==='render'&&needsProjectReprepare(project)) {
      return enqueueRenderReprepare(project,{localOnly:input.localOnly,openOutput:input.reviewFirst!==true&&project.openAfterRender});
    }
    if(lastAction==='prepare'&&input.localOnly&&!project.offline) throw new Error('Reconnect before repeating a source search.');
    if(input.reviewFirst===true && lastAction==='prepare' && !active.has(project.status)) project.renderAfterPrepare=false;
    return enqueue(project,lastAction,{
      openOutput:input.reviewFirst!==true && project.openAfterRender,
      refreshAssets:lastAction==='prepare'&&input.refreshAssets!==false,
    });
  }
  if(action==='draft') {
    if(!['ready','finished'].includes(project.status)||!project.assets||!project.mixPath||!existsSync(project.mixPath)) {
      throw new Error('Prepare a project before making a draft.');
    }
    if(needsProjectReprepare(project)) throw new Error('Rebuild the preview with the current production pipeline before making a draft.');
    return enqueue(project,action);
  }
  if(action==='variant') {
    if(project.status!=='finished'||!project.mediaQa?.passed) throw new Error('Finish and verify the original MP4 first.');
    const startSeconds=input.startSeconds??0;
    if(!Number.isFinite(startSeconds)||startSeconds<0||startSeconds>=project.durationSeconds || (project.format==='short'&&startSeconds!==0)) {
      throw new Error('Choose a start time inside the landscape video.');
    }
    project.variantStartSeconds=startSeconds;
    return enqueue(project,action);
  }
  if (action === 'resume-render') {
    if(!['failed','interrupted'].includes(project.status)||project.lastAction!=='render'||!project.assets||
      !project.mixPath||!existsSync(project.mixPath)) {
      throw new Error('There is no interrupted render with prepared local media to resume.');
    }
    if(needsProjectReprepare(project)) return enqueueRenderReprepare(project,{localOnly:input.localOnly,openOutput:project.openAfterRender});
    return enqueue(project,'render',{openOutput:project.openAfterRender});
  }
  if (action === 'reprepare') {
    if(input.localOnly&&!project.offline) throw new Error('Reconnect before repeating a source search.');
    if(project.status==='finished'||project.export||project.youtubeUpload?.receipt?.videoId) {
      throw new Error('Create a new project to rebuild a video that already has an export or YouTube receipt.');
    }
    if(input.reviewFirst===true && !active.has(project.status)) project.renderAfterPrepare=false;
    return enqueue(project,'prepare',{refreshAssets:input.refreshAssets!==false,reparse:true});
  }
  if (!['render','swap'].includes(action)) throw new Error('Choose a supported project action.');
  if(action==='render'&&project.status!=='ready') throw new Error('Choose a prepared project before starting a new render.');
  if(action==='render'&&needsProjectReprepare(project)) {
    return enqueueRenderReprepare(project,input);
  }
  if (!project.assets || !project.mixPath || !existsSync(project.mixPath)) throw new Error('Prepare the project assets before using this action.');
  if (action === 'swap') {
    if(project.productionMode===KIDS_STORY) throw new Error('Kids Story uses its animated cast and sets. Rebuild the preview to prepare the story again.');
    if(project.status!=='ready'||project.youtubeUpload?.receipt?.videoId) {
      throw new Error('Choose a prepared project that has not been uploaded to replace a source.');
    }
    if(input.sceneId===undefined&&project.assets.photos.length+(project.assets.alternates?.length??0)<2) {
      throw new Error('Only one verified photograph is available for this project.');
    }
    const replacement={...Object.fromEntries(['sceneId','currentKey','replacementKey','currentUrl','replacementUrl']
      .filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]))};
    replacePreparedVisual(project,replacement);
    project.pendingSourceReplacement=replacement;
  }
  return enqueue(project,action,input);
}

let youtubeActive=false;
let activeUpload=null;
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

async function uploadGate(project) {
  const saved=project.export;
  verifyKnownSourceRights(project);
  const entries=await Promise.all(['video','thumbnail','receipt'].filter(kind=>saved.files[kind]).map(async kind=>
    [kind,await projectDownload(project.id,kind,saved.sha256)]));
  if(project.export!==saved||project.status!=='finished') throw new Error('The export changed during upload preparation.');
  const proof={...saved,files:{...saved.files,...Object.fromEntries(entries)}};
  if(project.mediaQa?.sha256!==proof.sha256||!project.mediaQa.passed||project.mediaQa.policyVersion!==MEDIA_AUDIT_POLICY) {
    project.mediaQa=await auditRenderedMedia(proof,root);
    save();
    await recordLearning(project,{qa:learnerQa(project.mediaQa)});
  }
  if(!project.mediaQa.passed) throw new Error('Upload paused after media QA: '+auditFailure(project.mediaQa)+'.');
  await verifyUploadFile(proof);
  return proof;
}

function verifyKnownSourceRights(project) {
  const {call,ambience,background}=project.assets??{};
  if([call,ambience,background,...(project.export?.sources??[])].some(isNoncommercialBaldEagleTrack)) {
    throw new Error('This edit uses the Peale Island Bald Eagle recording, which is licensed for noncommercial use. Choose a commercially reusable recording before rendering or sending this edit to YouTube.');
  }
}

function uploadInput(project,audience,proof) {
  return {projectId:project.id,videoFile:proof.files.video,thumbnailFile:proof.files.thumbnail,
    sha256:proof.sha256,title:project.seo.title,description:project.seo.description,tags:project.seo.tags,
    format:project.format,selfDeclaredMadeForKids:audience.selfDeclaredMadeForKids,
    containsSyntheticMedia:audience.containsSyntheticMedia};
}

let automaticUploads=Promise.resolve();

function queueAutomaticUpload(project) {
  const job=project.automaticUpload;
  if(project.productionMode!==UNIVERSAL_STUDIO||!['queued','blocked','interrupted'].includes(job?.state)) return;
  Object.assign(job,{state:'waiting',message:'Waiting for the private upload worker'});
  save();
  const upload=()=>finishAutomaticUpload(project);
  automaticUploads=automaticUploads.then(upload,upload);
}

async function finishAutomaticUpload(project) {
  const job=project.automaticUpload;
  const update=(state,message)=>{Object.assign(job,{state,message});save();};
  update('auditing','Checking the exact rendered file');
  try {
    if(project.status!=='finished') throw new Error('The final export is unavailable.');
    if(job.sha256&&job.sha256!==project.export?.sha256) throw new Error('This automatic upload is pinned to an earlier export.');
    job.sha256=project.export.sha256;
    save();
    if(project.assets?.generatedPlan?.narration!==false&&!project.assets?.generatedAudio?.narration) {
      throw new Error('The requested narration is missing. Restore a voice provider before uploading.');
    }
    if(job.mode==='dry-run') {
      const proof=await uploadGate(project);
      const result=await dryRunYoutubeUpload({...uploadInput(project,job,proof),automationMode:UNIVERSAL_STUDIO,visibility:'private'});
      job.simulation=result;
      update('dry-run','Private upload protocol verified offline.');
      return;
    }
    if(activeUpload) await activeUpload;
    update('uploading','Staging the video as Private on YouTube');
    const result=await startYoutubeUpload(project.id,{...job,sha256:project.export.sha256,visibility:'private'},{automatic:true});
    if(!result.receipt?.videoId) throw new Error(result.message);
    if(result.receipt.visibility!=='private'||!result.receipt.visibilityConfirmed) {
      update('review','Check the existing video in YouTube Studio for its saved visibility.');
      return;
    }
    job.videoId=result.receipt.videoId;
    update(result.state==='finished'?'uploaded':'review',result.state==='finished'?'Private upload verified on YouTube.':result.message);
  } catch(error) {
    await recordLearning(project,{failures:[classifyLearnerFailure(error)]});
    update('blocked',sanitizeError(error));
    reportPipelineFailure('YouTube private upload / metadata',error,project,'automatic-upload','automatic upload');
  }
}

export async function startYoutubeUpload(id,input,{automatic=false}={}) {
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
    if(!hasCompleteFinalReview(project)) throw new Error('Save a complete final review for the current MP4 first.');
    if(!prior?.visibilityConfirmed || prior.visibility!=='private' || prior.pendingProcessing || prior.thumbnailIssue || !prior.thumbnailSaved ||
      prior.sha256!==proof.sha256 || input.reviewed!==true)
      throw new Error('Stage the processed video as Private and complete the exact-file and Studio review first.');
  }
  if(automatic&&(project.productionMode!==UNIVERSAL_STUDIO||releasing)) throw new Error('Automatic uploads can stage Universal Studio projects as Private.');
  const approved=await uploadGate(project);
  if(!(await youtubeStatus({refresh:true})).connected) throw new Error('Connect and verify Wild Calls of North America first.');
  if(youtubeActive) throw new Error('A YouTube transfer is already in progress.');
  if(project.export!==proof||project.status!=='finished') throw new Error('The approved export changed while preparing the transfer.');
  if(releasing&&!hasCompleteFinalReview(project)) throw new Error('The final review changed while preparing the release.');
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
  const operation=uploadYoutube({...uploadInput(project,input,approved),visibility:input.visibility,
    ...(automatic?{transport:'python',automationMode:UNIVERSAL_STUDIO}:{}),
    approvedForRelease:releasing && input.reviewed===true,publishAt:input.publishAt,existingVideoId:prior?.videoId,onProgress,
  }).then(receipt=>{
    project.youtubeUpload=savedYoutubeUpload(audience,receipt);
  },error=>{
    project.youtubeUpload={...audience,state:'failed',receipt:prior,message:sanitizeError(error)};
    reportPipelineFailure('YouTube API / metadata / upload',error,project,'youtube-upload','YouTube upload');
  }).finally(()=>{youtubeActive=false;activeUpload=null;save();});
  activeUpload=operation;
  if(automatic) await operation;
  return project.youtubeUpload;
}

function sanitizeError(error) {
  return (error?.message || 'Unexpected project error.').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,950);
}

function sanitizeFailureText(value,limit=12000) {
  return String(value??'')
    .replace(/Bearer\s+[^\s,;]+/gi,'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g,'[REDACTED_API_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g,'[REDACTED_API_KEY]')
    .replace(/\bGOCSPX-[A-Za-z0-9_-]{12,}\b/g,'[REDACTED_CLIENT_SECRET]')
    .slice(0,limit);
}

function savedFailureDetails(error,stage,project,action) {
  return {
    timestamp:new Date().toISOString(),stage,
    route:`projects/${project?.id??'unknown'}/${action??'pipeline'}`,method:'BACKGROUND',
    name:sanitizeFailureText(error?.name??'Error',120),message:sanitizeFailureText(error?.message??String(error??'Unexpected pipeline failure.'),950),
    stack:sanitizeFailureText(error?.stack??'',12000),statusCode:error?.statusCode??error?.status??error?.response?.status??null,
    code:sanitizeFailureText(error?.code??'',100)||null,
  };
}

function reportPipelineFailure(stage,error,project,action,source='background pipeline') {
  try {
    globalThis.__WWS_REPORT_DIAGNOSTIC__?.({
      stage,route:`projects/${project?.id??'unknown'}/${action??'pipeline'}`,method:'POST',source,
      requestPayload:{projectId:project?.id,prompt:project?.prompt,format:project?.format,
        productionMode:project?.productionMode,sourceMode:project?.sourceMode,action},
      error:{name:error?.name??'Error',message:error?.message??String(error??'Unexpected pipeline failure.'),
        stack:error?.stack??null,statusCode:error?.statusCode??error?.status??error?.response?.status??null,
        code:error?.code??null,rawResponse:error?.rawResponse??error?.responseBody??error?.response?.data??error?.details??null},
    });
  } catch {}
}

function learnerQa(audit) {
  // Visual cut pacing is a non-fatal warning, not a QA failure to learn from.
  return {status:audit.passed?'pass':'fail',codes:audit.checks.filter(check=>!check.passed&&!check.warning&&check.name!=='Visual cut pacing')
    .map(check=>check.name.toLowerCase().replace(/[^a-z0-9]+/g,'-'))};
}

async function recordLearning(project,evidence) {
  if(!project.learningRunId) return;
  try {
    await learner.record(project,{runId:project.learningRunId,...evidence});
    delete project.learningNotice;
  } catch {
    project.learningNotice='The learner could not save this run.';
  }
}

async function resolveProductionPrompt(prompt,format,sourceMode,modeChoice='auto') {
  if(modeChoice===KIDS_STORY) return planKidsStory(prompt);
  const intent=parseOpenIntent(prompt,format,modeChoice);
  const treatment=productionChoice(intent.prompt,sourceMode);
  const synchronized=requiresSynchronizedWildlife(prompt,intent.primarySubject);
  if (modeChoice!==WILDLIFE_YOUTUBE&&(intent.productionMode===UNIVERSAL_STUDIO||treatment==='illustrated')) {
    const universal=intent.productionMode===UNIVERSAL_STUDIO?intent:parseOpenIntent(prompt,format,UNIVERSAL_STUDIO);
    const explicitIllustration=sourceMode==='illustrated'||/\b(?:animated|animation|cartoon|fiction(?:al)?|imaginary|illustrated)\b/i.test(prompt);
    const requiresSubjectVisuals=treatment==='recorded'||(!explicitIllustration&&isMaleDeerSubject(prompt));
    const requiresSubjectAudio=synchronized||explicitlyRequestsAnimalRecording(prompt,universal.primarySubject)||
      (!explicitIllustration&&!isScriptedPrompt(prompt,universal.primarySubject)&&wantsAnimalRecording(prompt,universal.primarySubject));
    return {...universal,requiresSubjectVisuals,requiresSubjectAudio,requiresSynchronizedWildlife:synchronized,title:universal.subject,chapters:[]};
  }
  const plan=await resolvePrompt(prompt,format);
  return {...plan,productionMode:WILDLIFE_YOUTUBE,requiresSubjectVisuals:synchronized||treatment==='recorded',
    requiresSynchronizedWildlife:synchronized,requiresSubjectAudio:synchronized||requiresWildlifeSubjectAudio(plan,modeChoice)};
}

function mergeVisuals(first,second) {
  function mergeKind(kind) {
    const unique=new Map();
    for(const asset of [...(first[kind]??[]),...(second[kind]??[])]) {
      const key=asset.sha256||asset.url;
      const earlier=unique.get(key);
      unique.set(key,earlier?{...earlier,
        sceneIds:[...new Set([...(earlier.sceneIds??[]),...(asset.sceneIds??[])])],
        contextSceneIds:[...new Set([...(earlier.contextSceneIds??[]),...(asset.contextSceneIds??[])])]}:asset);
    }
    return [...unique.values()];
  }
  return {...second,photos:mergeKind('photos'),clips:mergeKind('clips'),alternates:mergeKind('alternates')};
}

async function prepareProduction(project, work, job, emit, evidence) {
  if (job.reparse || job.refreshAssets || !project.productionMode) {
    // Projects saved by earlier builds may not have the newer routing fields.
    const plan=await resolveProductionPrompt(project.prompt,project.formatChoice??'auto',project.sourceMode??'auto',project.modeChoice??'auto');
    Object.assign(project,{species:null,...plan});
  }
  if(project.productionMode===KIDS_STORY) {
    const {timeline,mix,voiceEngine,lipSync,voiceStem}=await prepareKidsAudio(project.kidsStory,work,emit);
    project.durationSeconds=timeline.seconds;
    return {assets:{photos:[],clips:[],alternates:[],kidsTimeline:timeline,kidsAudio:{voiceEngine,lipSync,voiceStem}},mix};
  }
  project.trend=trends();
  const suggestion=await learner.recommend(project).catch(()=>null);
  evidence.search={queries:project.visualQueries,skipped:true,hits:0,attempted:0,discovery:[]};
  const assetSettings=project.offline?{}:settings();
  const storyboardImages=project.storyboardImageIds?await Promise.all(project.storyboardImageIds.map(id=>ownedMedia.resolve(id))):undefined;
  let percent=5;
  const options={
    ...binaries(),root,storyboardImages,refresh:job.refreshAssets,emit:message=>emit(Math.min(48,percent+=4),String(message)),
  };
  let sourceGap;
  let visuals={photos:[],clips:[],alternates:[]};
  const search=async (queries=project.visualQueries,refresh=job.refreshAssets,generatedPlan)=>{
    evidence.search.skipped=false;
    evidence.search.queries=[...new Set([...(evidence.search.queries??[]),...(queries??[])])];
    try {
      const assets=await prepareAssets({...project,visualQueries:queries,generatedPlan,
        preferredVisualQueries:project.productionMode===UNIVERSAL_STUDIO&&queries!==project.visualQueries?queries:undefined},
        {...assetSettings,xenocanto:assetSettings.xenoCanto},{...options,refresh});
      evidence.search.hits+=(assets.photos?.length??0)+(assets.clips?.length??0);
      evidence.search.discovery.push(...(assets.discovery??[]));
      evidence.search.attempted+=assets.discovery?.length??1;
      return assets;
    } catch(error) {
      evidence.search.attempted++;
      evidence.search.discovery.push(...(error.discovery??[]));
      throw error;
    }
  };
  if (project.productionMode===WILDLIFE_YOUTUBE) {
    const assets=await search();
    emit(52,'Mixing and checking the source audio');
    const mix=await createMix(project,assets,work);
    return {assets:{...assets,fieldShort:mix.fieldShort,synchronizedField:mix.synchronizedField,
      fieldGuideAudio:mix.fieldGuideAudio??assets.fieldGuideAudio??null,
      fieldGuide:assets.fieldGuide??fieldGuideFor(project)},mix};
  }
  if(project.requiresSubjectAudio) {
    throw sourceMatchError('This brief requires a verified animal recording. Choose Wildlife YouTube to make a field-recording video with matching visuals. Universal Studio does not currently combine narration with a required animal recording.');
  }
  emit(52,'Writing the scenes');
  const planningOptions={
    transition:suggestion?.transition,avoidThemes:suggestion?.recentThemes,providerSettings:assetSettings,
    reviewVisualOrder:productionChoice(project.prompt,project.sourceMode)!=='recorded',
    ...(storyboardImages?{illustrationSlots:storyboardImages.length}:{}),
    ...(project.offline?{useOllama:false,useResearch:false}:{}),
  };
  let generatedPlan=await createCreativePlan(project,planningOptions);
  if(generatedPlan.provider==='gemini'&&(project.sourceMode==='illustrated'||generatedPlan.fictional)&&
    productionChoice(project.prompt,project.sourceMode)!=='recorded') {
    const review=plan=>reviewStoryboardCoverage({brief:project.prompt,scenes:plan.scenes,settings:assetSettings});
    emit(53,'Checking the storyboard against the original brief');
    let coverage=await review(generatedPlan);
    if(!coverage.passed) {
      emit(54,'Restoring missing visual details in the storyboard');
      const visualRevision=[...coverage.missing,coverage.direction].filter(Boolean).join(' ');
      generatedPlan=await createCreativePlan({...project,storyPlanner:'gemini'},{...planningOptions,visualRevision});
      if(generatedPlan.provider!=='gemini') throw new Error('Gemini could not revise the illustrated storyboard. Retry the project.');
      coverage=await review(generatedPlan);
      if(!coverage.passed) throw new Error('The storyboard still omits details from the brief. '+coverage.missing.join(' '));
    }
  }
  if(generatedPlan.fictional&&project.sourceMode!=='recorded'&&productionChoice(project.prompt,project.sourceMode)!=='recorded') {
    project.requiresSubjectVisuals=false;
  }
  evidence.theme=generatedPlan.theme?.id;
  evidence.search.subjectAssets=[];
  const strictDeer=project.requiresSubjectVisuals&&isMaleDeerSubject(project.prompt);
  const requiredCount=strictDeer?3:1;
  const sceneIds=new Set(generatedPlan.scenes.map(scene=>scene.sceneId));
  const grounded=asset=>isVerifiedLocalVisual(asset)&&(!project.requiresSubjectVisuals
    || (['subject-matched','documented-light-emission'].includes(asset.visualMatch)&&(!strictDeer||asset.bytes>20000)));
  const acceptable=asset=>grounded(asset)||(!strictDeer&&isVerifiedLocalVisual(asset)&&(
    (asset.visualMatch==='related-scene'&&asset.contextSceneIds?.some(id=>sceneIds.has(id)))||
    (asset.illustrative===true&&asset.width>=1024&&asset.sceneIds?.some(id=>sceneIds.has(id)))));
  const visualCount=()=>new Set([...visuals.photos,...visuals.clips]
    .filter(grounded)
    .map(asset=>asset.sha256||asset.url).filter(Boolean)).size;
  try {
    visuals=await search(suggestion?.queries?.length?suggestion.queries:project.visualQueries,job.refreshAssets,generatedPlan);
  } catch(error) {
    if(error.code==='GEMINI_SCENE_ART'||classifyLearnerFailure(error)!=='provider-unavailable') throw error;
    evidence.failures.push('provider-unavailable');
  }
  if(visualCount()<requiredCount) {
    evidence.failures.push('visual-no-match');
    const retryQueries=suggestion?.recoveryQueries?.length?suggestion.recoveryQueries:project.visualQueries?.slice(0,3);
    if(retryQueries?.length) {
      emit(56,'Trying a simpler search for licensed footage and photos');
      evidence.recoveries.push('query-simplification','asset-retry');
      try {
        visuals=mergeVisuals(visuals,await search(retryQueries,true,generatedPlan));
      } catch(error) {
        if(classifyLearnerFailure(error)!=='provider-unavailable') throw error;
        evidence.failures.push('provider-unavailable');
      }
    }
  }
  if(visualCount()<requiredCount) {
    const reason=strictDeer?'Found '+visualCount()+' of 3 required verified male deer assets.'
      : 'No verified visual is available for '+project.subject+'.';
    throw sourceMatchError(reason+' '+describeVisualSearchFailure(evidence.search.discovery));
  }
  visuals.photos=visuals.photos.filter(acceptable);
  visuals.clips=visuals.clips.filter(acceptable);
  visuals.alternates=(visuals.alternates??[]).filter(acceptable);
  broadcastVisualShots(project,{...visuals,generatedPlan},{requireFiles:true});
  const usedVisuals=[...visuals.photos,...visuals.clips];
  const illustratesRealScene=usedVisuals.some(asset=>asset.illustrative===true&&
    generatedPlan.scenes.some(scene=>scene.visualMode==='real_media'&&asset.sceneIds?.includes(scene.sceneId)));
  if(illustratesRealScene||usedVisuals.every(asset=>asset.illustrative===true)) {
    sourceGap=usedVisuals.some(asset=>asset.generatedProvider==='imported-illustration')?'This video uses reviewed creator-supplied storyboard illustrations.':
      usedVisuals.some(asset=>asset.generatedProvider==='gemini-scene')?'This video uses original vector illustrations drawn from the Gemini storyboard.':
      usedVisuals.every(asset=>asset.illustrative===true)?'This video uses locally generated editorial illustrations.':
      'Original illustrations supplement the licensed source media.';
    evidence.recoveries.push('illustration-fallback');
  }
  evidence.search.subjectAssets=usedVisuals.map(({width,height,kind})=>({width,height,kind}));
  if (!generatedPlan.storyBrief&&/\b(?:no (?:voiceover|narration|speech|talking)|without (?:a )?(?:voiceover|narration)|music only|instrumental only|ambience only)\b/i.test(project.prompt)) {
    generatedPlan.narration=false;
  }
  emit(62,generatedPlan.narration===false?'Creating the original soundtrack':'Preparing scene narration and music');
  project.voicePreset=suggestion?.voice??{};
  const narrationCacheDir=path.join(storage,'work',project.id,'speech-cache');
  const mix=await createCreativeAudio(project,generatedPlan,work,{voice:project.voicePreset,narrationCacheDir});
  evidence.failures.push(...mix.failures);
  evidence.recoveries.push(...mix.recoveries);
  if(mix.narrationExtensions?.length) evidence.recoveries.push('narration-cut-extension');
  evidence.narrationExtensions=mix.narrationExtensions??[];
  const generatedAudio=generatedAudioRecord(mix);
  evidence.narration=generatedAudio;
  evidence.music=mix.music;
  evidence.transitions=generatedPlan.scenes.map(scene=>scene.transitionType).filter(Boolean);
  return {assets:{...visuals,generatedPlan,generatedAudio,sourceGap,narrationPath:mix.voiceover?.file},mix};
}

function generatedAudioRecord(mix) {
  const generatedAudio={mode:mix.audioMode,narration:Boolean(mix.voiceover),
    ...(mix.timedBreaks?.length?{timedBreaks:mix.timedBreaks}:{}),
    voiceName:mix.voiceName,voiceProvider:mix.voiceProvider,sceneTimings:mix.sceneTimings,
    rate:mix.rate,pitch:mix.pitch,tempo:mix.tempo,music:mix.music};
  if(mix.voiceover) {
    const {bytes,verifiedCues,provider}=mix.voiceover;
    generatedAudio.voiceover={bytes,verifiedCues,provider};
  }
  if(mix.ownedNarrationSources?.length) generatedAudio.ownedNarrationSources=mix.ownedNarrationSources;
  if(mix.voiceFallbacks?.length) generatedAudio.voiceFallbacks=mix.voiceFallbacks;
  if(mix.narrationTake) generatedAudio.narrationTake=mix.narrationTake;
  if(mix.narrationExtensions?.length) generatedAudio.narrationExtensions=mix.narrationExtensions;
  return generatedAudio;
}

function editSnapshot(project) {
  const {assets,durationSeconds,kidsStory,mixPath,mixSettings,seo,thumbnailUrl,draft,brandPresetId,brandStyle,ownedNarration}=project;
  return {assets,durationSeconds,kidsStory,mixPath,mixSettings,seo,thumbnailUrl,draft,brandPresetId,brandStyle,ownedNarration};
}

async function prepareEditedProject(project,work,emit,signal) {
  const edit=project.pendingEdit;
  if(!edit) throw new Error('No saved change is available. Open the storyboard or mix controls to try again.');
  const candidate={...project,status:'ready',assets:structuredClone(project.assets)};
  const cut=edit.kind==='storyboard'?applyStoryboardEdits(candidate,edit.input):null;
  let assets=cut?.assets??candidate.assets;
  const revision=randomUUID();
  const editWork=path.join(work,'edits',revision);
  await mkdir(editWork,{recursive:true});
  if(cut) {
    candidate.durationSeconds=cut.durationSeconds;
    if(cut.story) candidate.kidsStory=cut.story;
  }
  if(edit.kind==='owned-visual') {
    const {sceneId,mediaId}=edit;
    const source=await ownedMedia.resolve(mediaId);
    const record={...await publishOwnedVisual(project.id,source),visualMatch:'owner-supplied',sceneIds:[sceneId]};
    const kind=source.kind==='clip'?'clips':'photos';
    if(assets[kind].some(asset=>asset.sha256===source.sha256)) throw new Error('This source is already in the cut. Select a different visual.');
    assets[kind]=[...assets[kind],record];
    const scenes=broadcastVisualShots(candidate,assets,{requireFiles:true,includeChoices:true});
    const index=assets.generatedPlan.scenes.findIndex(scene=>scene.sceneId===sceneId);
    const selected=[scenes[index],...scenes[index].choices].find(shot=>shot.asset?.sha256===source.sha256);
    if(!selected) throw new Error('This imported media could not cover the selected scene. Try a longer clip or a still image.');
    assets.visualOverrides={...assets.visualOverrides,[sceneId]:selected.selectionKey};
  }
  if(edit.kind==='mix') {
    candidate.mixSettings=edit.mixSettings;
    candidate.brandPresetId=edit.brandPresetId??null;
    candidate.brandStyle=await brandForProject(project.id,await ownedMedia.resolvePreset(edit.brandPresetId));
  }
  if(edit.kind==='owned-narration') {
    candidate.ownedNarration={...project.ownedNarration};
    if(edit.mediaId) candidate.ownedNarration[edit.sceneId]=edit.mediaId;
    else delete candidate.ownedNarration[edit.sceneId];
    const timings=candidate.assets.generatedAudio.sceneTimings;
    assets.generatedPlan.scenes=assets.generatedPlan.scenes.map((scene,index)=>({...scene,
      editorDurationFrames:timings[index].endFrame-timings[index].startFrame}));
  }
  const mixChanged=edit.kind==='mix'&&JSON.stringify(edit.mixSettings)!==JSON.stringify(normalizeMixSettings(project.mixSettings));
  if(mixChanged||cut?.audioChanged||edit.kind==='owned-narration') {
    candidate.mixSettings=edit.mixSettings??project.mixSettings;
    const mixSettings=await ownedMedia.resolveMix(candidate.mixSettings);
    const options={mixSettings,ownedMusic:mixSettings.music,ownedAmbience:mixSettings.ambience};
    emit(20,'Rebuilding the soundtrack and timed captions');
    let mix;
    if(project.productionMode===KIDS_STORY) {
      const kids=await prepareKidsAudio(candidate.kidsStory,editWork,emit,options);
      mix=kids.mix;
      candidate.durationSeconds=kids.timeline.seconds;
      assets={...assets,kidsTimeline:kids.timeline,kidsAudio:{voiceEngine:kids.voiceEngine,lipSync:kids.lipSync,voiceStem:kids.voiceStem}};
    } else if(project.productionMode===UNIVERSAL_STUDIO) {
      const ownedNarration=Object.fromEntries(await Promise.all(Object.entries(candidate.ownedNarration??{})
        .map(async ([sceneId,assetId])=>[sceneId,await ownedMedia.resolve(assetId)])));
      mix=await createCreativeAudio(candidate,assets.generatedPlan,editWork,{...options,voice:project.voicePreset,ownedNarration,
        narrationCacheDir:path.join(work,'speech-cache'),preferredNarrationProvider:project.assets.generatedAudio.voiceProvider});
      assets={...assets,generatedAudio:generatedAudioRecord(mix),narrationPath:mix.voiceover?.file};
    } else {
      mix=await createMix(candidate,assets,editWork,options);
      assets.fieldShort=mix.fieldShort;
      assets.synchronizedField=mix.synchronizedField;
      assets.fieldGuideAudio=mix.fieldGuideAudio??assets.fieldGuideAudio??null;
    }
    signal.throwIfAborted();
    const preview='preview-'+revision+'.m4a';
    const previewFile=path.join(root,'public/cache',project.id,preview);
    await mkdir(path.dirname(previewFile),{recursive:true});
    await copyFile(mix.preview,previewFile);
    candidate.mixPath=mix.mixed;
    assets={...assets,mixUrl:'/cache/'+project.id+'/'+preview,waveform:mix.waveform,waveformDurationSeconds:mix.waveformDurationSeconds};
    assets.ownedAudioSources=[mixSettings.music,mixSettings.ambience].filter(Boolean).map(({path:_path,...asset})=>asset);
  }
  candidate.assets=assets;
  candidate.draft=undefined;
  candidate.seo=seoFor(candidate,assets);
  emit(75,'Rendering the updated cover');
  candidate.thumbnailUrl=await thumbnail(candidate,editWork);
  signal.throwIfAborted();
  return editSnapshot(candidate);
}

function settleCancelled(project,job) {
  project.status=['ready','finished'].includes(job.previousStatus)?job.previousStatus:'interrupted';
  project.message='Production cancelled. Saved media is available.';
  project.progress=project.status==='interrupted'?0:100;
  delete project.error;
}

async function processJobs() {
  if (memory.running) return;
  memory.running = true;
  try {
    let job;
    while ((job = memory.jobs.shift())) {
      const project = projectById(job.id);
      const status = {prepare:'preparing',render:'rendering',swap:'swapping',storyboard:'preparing',mix:'preparing',draft:'rendering',variant:'rendering'}[job.action];
      const controller=new AbortController();
      const {signal}=controller;
      memory.current={job,controller};
      delete project.queuedJob;
      delete project.error;
      delete project.failureDetails;
      memory.jobs.forEach((queued,position)=>{queued.position=position;});
      project.status = status;
      save();
      const work = path.join(storage,'work',project.id);
      const emit = (progress,message) => {
        if(signal.aborted) return;
        project.progress = Math.max(project.progress, Math.round(progress));
        project.message = message;
      };
      const evidence={failures:[],recoveries:[]};
      if(job.action==='prepare') project.learningRunId=randomUUID();
      try {
        await mkdir(work,{recursive:true});
        emit(3,'Starting ' + status);
        if (job.action === 'prepare') {
          const revised={...project};
          const prepName='prepare-'+randomUUID();
          const prepWork=path.join(work,prepName);
          await recordLearning(project,{status:'started',qa:{status:'pending'}});
          const {assets,mix}=await prepareProduction(revised,prepWork,job,emit,evidence);
          signal.throwIfAborted();
          const publicDir = path.join(root,'public/cache',project.id);
          await mkdir(publicDir,{recursive:true});
          const previewName=project.assets?prepName+'.m4a':'preview.m4a';
          await copyFile(mix.preview,path.join(publicDir,previewName));
          revised.assets = {...assets,mixUrl:'/cache/' + project.id + '/'+previewName,waveform:mix.waveform,waveformDurationSeconds:mix.waveformDurationSeconds};
          revised.mixPath = mix.mixed;
          // Listening-hook package (title hook, on-screen cue, location
          // context, chapters) is derived from the verified assets actually
          // used — e.g. a cow brief prepares as 'Pasture Cow Calls | Listen
          // for the Low Bellow' with its 'Count the Calls' overlay cue.
          if(revised.productionMode===WILDLIFE_YOUTUBE&&!revised.assets.generatedPlan) {
            const hookCue=listeningHookFor(revised,revised.assets);
            revised.listeningCue=hookCue;
            revised.hook=hookCue.hook;
            revised.onScreenCue=hookCue.overlayText;
            revised.overlayText=hookCue.overlayText;
            revised.locationContext=hookCue.locationLabel;
            revised.fieldGuide=revised.fieldGuide??revised.assets.fieldGuide??fieldGuideFor(revised);
            revised.narrationScript=revised.narrationScript??fieldGuideScript(revised);
          }
          revised.seo = seoFor(revised,revised.assets);
          emit(77,'Making the thumbnail');
          revised.thumbnailUrl = await thumbnail(revised,prepWork);
          await recordLearning(project,{...evidence,status:'prepared',qa:{status:'pending'}});
          signal.throwIfAborted();
          Object.assign(project,revised,{progress:project.progress});
          delete project.draft;
        } else if (job.action === 'swap') {
          emit(25,'Replacing the selected visual');
          const assets=replacePreparedVisual(project,project.pendingSourceReplacement??{});
          const seo=seoFor(project,assets);
          const thumbnailUrl=await thumbnail({...project,assets,seo},work);
          signal.throwIfAborted();
          Object.assign(project,{assets,seo,thumbnailUrl});
          delete project.draft;
          delete project.pendingSourceReplacement;
        } else if(job.action==='draft') {
          verifyKnownSourceRights(project);
          project.draft=await exportDraft(project,emit,signal);
        } else if(job.action==='variant') {
          verifyKnownSourceRights(project);
          const file=await projectDownload(project.id,'video',project.export.sha256);
          project.variant=await exportVariant(project,file,emit,signal);
        } else if(['storyboard','mix'].includes(job.action)) {
          const next=await prepareEditedProject(project,work,emit,signal);
          project.editHistory=[...(project.editHistory??[]).slice(-7),editSnapshot(project)];
          Object.assign(project,next);
          if(project.automaticUpload?.state==='queued') project.automaticUpload=null;
          delete project.pendingEdit;
        } else {
          verifyKnownSourceRights(project);
          if(project.productionMode===WILDLIFE_YOUTUBE && project.assets.generatedPlan && project.assets.sourceGap) {
            throw new Error('This older project has no verified source footage or field recording. Prepare it again before rendering.');
          }
          project.learningRunId??=randomUUID();
          project.export = await exportProject(project,work,emit,signal);
          emit(97,'Auditing the final MP4');
          project.mediaQa=await auditRenderedMedia(project.export,root);
          signal.throwIfAborted();
          // 'Visual cut pacing' is a non-fatal QA warning (Ken Burns sub-cuts
          // normally pass it). A finished rendered MP4 is never discarded for
          // pacing alone; only genuine decode/identity/audio failures block.
          const pacingWarnings=auditWarnings(project.mediaQa);
          if(pacingWarnings.length) {
            project.mediaQa.warnings=[...new Set([...(project.mediaQa.warnings??[]),...pacingWarnings])];
            evidence.recoveries.push('visual-cut-pacing-warning');
            emit(98,'Export saved. Visual cut pacing recorded as a QA warning.');
          }
          const blockingChecks=(project.mediaQa.checks??[]).filter(check=>!check.passed&&!check.warning&&check.name!=='Visual cut pacing');
          if(blockingChecks.length||(!project.mediaQa.passed&&!(project.mediaQa.checks??[]).length)) {
            evidence.qa=learnerQa(project.mediaQa);
            evidence.failures.push('qa-failed');
            throw new Error('Final video failed media verification: '+(auditFailure(project.mediaQa)||'media verification')+'. Check the Media QA details before retrying.');
          }
          project.mediaQa.passed=true;
          await recordLearning(project,{status:'finished',qa:learnerQa(project.mediaQa)});
          if(job.openOutput&&!signal.aborted) {
            try {await openOutputFolder(project.export.files);}
            catch {project.export.openOutputError='The export was saved. Windows could not open the folder.';}
          }
        }
        signal.throwIfAborted();
        project.status = job.action === 'render' || ['draft','variant'].includes(job.action)&&job.previousStatus==='finished' ? 'finished' : 'ready';
        emit(100,job.action==='render'?
          (project.productionMode===WILDLIFE_YOUTUBE?'Exported and verified on Desktop':'Exported and verified locally'):
          job.action==='draft'?'Draft preview saved.':job.action==='variant'?'Alternate format saved for review.':
          'Preview prepared. Play it in Review, then render the final MP4.');
        if(job.action==='render' && project.automaticUpload?.state==='queued') {
          save();
          queueAutomaticUpload(project);
        }
        if(job.action==='prepare' && project.renderAfterPrepare){
          project.renderAfterPrepare=false;
          enqueue(project,'render',{openOutput:project.openAfterRender});
        }
      } catch (error) {
        if(signal.aborted) {
          settleCancelled(project,job);
          save();
          continue;
        }
        if(['draft','variant','storyboard','mix'].includes(job.action)&&['ready','finished'].includes(job.previousStatus)) {
          project.status=job.previousStatus;
          project.message='The requested change could not be completed. Your last verified cut is available.';
          project.error=sanitizeError(error);
          const stage=job.action==='mix'?'Audio / SFX synthesis':'Video generation / project edit';
          project.failureDetails=savedFailureDetails(error,stage,project,job.action);
          reportPipelineFailure(stage,error,project,job.action);
          save();
          continue;
        }
        project.status = 'failed';
        project.error = sanitizeError(error);
        project.message = 'Project paused after an error';
        const stage=job.action==='render'?'Remotion / FFmpeg render':
          job.action==='mix'?'Audio / SFX synthesis':'Video / audio generation';
        project.failureDetails=savedFailureDetails(error,stage,project,job.action);
        reportPipelineFailure(stage,error,project,job.action);
        await recordLearning(project,{...evidence,status:'failed',failures:[...evidence.failures,classifyLearnerFailure(error)]});
        console.error('[Western Wildlife Studio]',project.id,project.error);
      }
      save();
      if(job.action==='render'&&project.status==='finished'&&project.mediaQa?.passed) {
        await project.export.clearRenderCheckpoints?.().catch(()=>{});
      }
    }
  } finally {
    memory.current=null;
    memory.running = false;
  }
}

if(memory.jobs.length) setTimeout(processJobs,0);
