import {app,BrowserWindow,dialog,ipcMain,Menu,protocol,session,shell,utilityProcess} from 'electron';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,statSync} from 'node:fs';
import {copyFile,cp,rm} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';
import {appOrigin,desktopProtocol} from './media-protocol.mjs';
import {runDesktopProof,saveDesktopProof} from './proof.mjs';
import {createPhoneControl} from './phone-control.mjs';
import {createDiagnosticStore,diagnosticStageForRoute} from './diagnostics.mjs';

const requestedStudio=(process.argv.find(value=>value.startsWith('--studio='))?.split('=')[1]??'').toLowerCase();
const studioProduct=(process.env.WWS_STUDIO_PRODUCT||requestedStudio||'wildlife').toLowerCase();
const isSitcomProduct=studioProduct==='sitcom'||studioProduct==='good-side';
const appName=isSitcomProduct?'The Good Side Studio':'Western Wildlife Studio';
const appId=isSitcomProduct?'com.thegoodside.studio':'com.westernwildlife.studio';
const legacyWorkspace=path.join(app.getPath('home'),isSitcomProduct?'TheGoodSideStudio':'WesternWildlifeStudio');
const localAppData=process.env.LOCALAPPDATA??path.join(app.getPath('appData'),'..','Local');
const requestedWorkspace=process.env.WWS_WORKSPACE?.trim();
const proofPath=process.env.WWS_DESKTOP_PROOF?.trim();
const proofMode=process.env.WWS_DESKTOP_PROOF_MODE??'offline';
const studioMode=isSitcomProduct?'sitcom':'wildlife';
const workspace=requestedWorkspace?path.resolve(requestedWorkspace):
  existsSync(path.join(legacyWorkspace,'data','studio.json'))?legacyWorkspace:path.join(localAppData,isSitcomProduct?'TheGoodSideStudio':'WesternWildlifeStudio','library');
const samePath=(first,second)=>path.resolve(first).toLowerCase()===path.resolve(second).toLowerCase();
const appRoot=app.getAppPath();
const ui=path.join(appRoot,'dist-desktop','ui');
const runtime=app.isPackaged?path.join(process.resourcesPath,'runtime'):path.join(appRoot,'.desktop-runtime');
const proofState={package:app.isPackaged,version:app.getVersion(),executable:process.execPath,workspace,mode:proofMode};
let window;
let worker;
let phone;
let diagnostics;
let quitting=false;
const pending=new Map();

// Keep preferences, diagnostics, credentials and project libraries isolated
// per branded program even though they share the read-only render engine.
const productProfile=path.join(app.getPath('appData'),appName);
mkdirSync(productProfile,{recursive:true});
app.setPath('userData',productProfile);

app.setName(appName);
app.setAppUserModelId(appId);
if(requestedWorkspace&&!samePath(workspace,legacyWorkspace)) {
  const identity=createHash('sha256').update(workspace.toLowerCase()).digest('hex').slice(0,12);
  const profile=path.join(app.getPath('appData'),appName,'profiles',identity);
  mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
}
protocol.registerSchemesAsPrivileged([{scheme:'studio',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,supportRangeRequests:true}}]);

// The renderer is served from the privileged `studio://app` protocol.  The
// window is loaded with a query string (for example `?studio=wildlife`), and
// Electron may expose the document as `/index.html` depending on the version
// of the custom protocol loader.  Comparing the complete URL string therefore
// rejected legitimate renderer IPC calls while still being needlessly brittle.
// Validate the authority and document path instead; query/hash values are
// intentionally allowed because they only select the product workspace.
function isStudioDocument(value) {
  try {
    const expected=new URL(appOrigin+'/');
    const actual=new URL(String(value));
    return actual.protocol===expected.protocol&&actual.host===expected.host&&
      !actual.username&&!actual.password&&
      (actual.pathname==='/'||actual.pathname==='/index.html');
  } catch {
    return false;
  }
}

function rendererFrameIsTrusted(event) {
  const frame=event.senderFrame;
  const mainFrame=window?.webContents.mainFrame;
  return Boolean(frame&&mainFrame&&event.sender===window.webContents&&frame.routingId===mainFrame.routingId&&
    frame.processId===mainFrame.processId&&isStudioDocument(frame.url));
}

// --- AI Watchdog & Self-Healing Supervisor -----------------------------------
// THE GOOD SIDE production rules every watched event and every auto-fix is
// judged against: 12 official characters (Ames, Caleb, Duke, Gabriel, Grace,
// James, Josh, Karen, Kev, Miles, Noah, Pastor Mike); 1920x1080 widescreen;
// clean edge-keyed sprites; zero narrator.
const SUPERVISOR_PRODUCTION_RULES=Object.freeze({
  show:'THE GOOD SIDE',
  characters:Object.freeze(['Ames','Caleb','Duke','Gabriel','Grace','James','Josh','Karen','Kev','Miles','Noah','Pastor Mike']),
  format:'1920x1080 widescreen',width:1920,height:1080,
  sprites:'clean edge-keyed sprites',narrator:'zero narrator',
});
const SUPERVISOR_BUFFER_LIMIT=120;
// Ollama is always the clean local endpoint http://127.0.0.1:11434 (no
// trailing slash, no localhost alias, no hosted/cloud substitute): an
// OLLAMA_HOST / WWS_OLLAMA_URL override is honored only when it already
// points at a loopback alias, and is normalized onto 127.0.0.1:11434.
function supervisorOllamaBaseUrl(value) {
  const raw=String(value??'').trim();
  if(raw) {
    try {
      const url=new URL(/^https?:\/\//i.test(raw)?raw:`http://${raw}`);
      if(['127.0.0.1','localhost','::1'].includes(url.hostname)) return 'http://127.0.0.1:11434';
    } catch { /* fall through to the default local endpoint */ }
  }
  return 'http://127.0.0.1:11434';
}
const SUPERVISOR_OLLAMA_URL=supervisorOllamaBaseUrl(process.env.WWS_OLLAMA_URL??process.env.OLLAMA_HOST);
const SUPERVISOR_OLLAMA_MODEL='qwen2.5-coder:3b';
// --- Source-repository resolution for the Supervisor -------------------------
// The installed app runs from
// %LOCALAPPDATA%\Programs\western-wildlife-studio\resources\app, which has
// no .git folder, so git/opencode/npm would fail there ("could not snapshot
// the current code with git"). Resolve the real source checkout instead:
// 1. $STUDIO_REPO_DIR (walked up to its git root), then
// 2. walking up from appRoot to find a valid .git directory (dev runs: the
//    checkout in use wins and is never shadowed by a fallback), then
// 3. the known checkout C:\Users\res14\WesternWildlifeStudio (and the
//    equivalent %USERPROFILE%\WesternWildlifeStudio) — the installed app's
//    tree has no .git at any level above it, so it falls through to here.
function isSupervisorGitRoot(dir) {
  if(!dir||!path.isAbsolute(dir)) return false;
  try {
    const gitPath=path.join(dir,'.git');
    if(!existsSync(gitPath)) return false;
    const stat=statSync(gitPath);
    if(stat.isDirectory()) return existsSync(path.join(gitPath,'HEAD'));
    // Worktrees/submodules keep a .git file pointing at the real git dir.
    if(stat.isFile()) return /^gitdir:\s*\S+/i.test(readFileSync(gitPath,'utf8').slice(0,200));
    return false;
  } catch {return false;}
}
function walkUpForSupervisorGitRoot(startDir) {
  let current=path.resolve(startDir);
  for(;;) {
    if(isSupervisorGitRoot(current)) return current;
    const parent=path.dirname(current);
    if(parent===current) return null;
    current=parent;
  }
}
function resolveSupervisorRepoDir() {
  const fromEnv=typeof process.env.STUDIO_REPO_DIR==='string'?process.env.STUDIO_REPO_DIR.trim():'';
  if(fromEnv) {
    const envRoot=walkUpForSupervisorGitRoot(path.resolve(fromEnv));
    if(envRoot) return envRoot;
  }
  const fromAppRoot=walkUpForSupervisorGitRoot(appRoot);
  if(fromAppRoot) return fromAppRoot;
  for(const candidate of ['C:\\Users\\res14\\WesternWildlifeStudio',legacyWorkspace]) {
    const resolved=path.resolve(candidate);
    if(isSupervisorGitRoot(resolved)) return resolved;
  }
  return null;
}
// True when appRoot is the installed resources\app tree (packaged, or the
// known Start Menu install location) rather than a source checkout.
function supervisorRunningFromInstalledApp() {
  if(app.isPackaged) return true;
  const installedRoot=path.resolve(localAppData,'Programs','western-wildlife-studio','resources','app');
  return samePath(appRoot,installedRoot);
}
const execFileAsync=promisify(execFile);
// Rolling diagnostic context buffer: the newest watched events (IPC errors,
// render failures, timeouts/warnings and QC failures) kept alongside the
// production rules above, streamed live to the HUD and fed to the fixer.
const supervisorBuffer=[];
let supervisorFixInProgress=false;
let lastSupervisorFix=null;

function supervisorKindForDiagnostic(input) {
  const stage=String(input?.stage??'');
  const route=String(input?.route??'');
  const message=String(input?.error?.message??input?.error??input?.message??'');
  const haystack=`${stage} ${route} ${message}`;
  if(/timed?\s*out|timeout/i.test(message)) return 'timeout';
  if(/\bqc\b|blackdetect|black frame|resolution|no video file|empty media|empty export/i.test(haystack)) return 'qc-failure';
  if(/crash|exited unexpectedly|process exit|render-process-gone/i.test(haystack)) return 'runtime-crash';
  if(/render|resume-render|reprepare/i.test(stage)||/\/(render|resume-render|reprepare|thumbnail)$/.test(route)) return 'render-failure';
  return 'ipc-error';
}

function pushSupervisorEvent(kind,details={}) {
  try {
    const entry={
      timestamp:new Date().toISOString(),kind,
      route:details.route??null,stage:details.stage??null,
      message:String(details.message??details.error?.message??'').slice(0,600),
      source:details.source??null,
    };
    supervisorBuffer.push(entry);
    if(supervisorBuffer.length>SUPERVISOR_BUFFER_LIMIT) supervisorBuffer.splice(0,supervisorBuffer.length-SUPERVISOR_BUFFER_LIMIT);
    if(window&&!window.isDestroyed()) window.webContents.send('ai-supervisor:event',entry);
    return entry;
  } catch {return null;}
}

function pushSupervisorDiagnostic(input) {
  const message=input?.error?.message??(typeof input?.error==='string'?input.error:input?.message??'');
  pushSupervisorEvent(supervisorKindForDiagnostic(input),{
    route:input?.route??null,stage:input?.stage??null,
    message:String(message??''),source:input?.source??null,
  });
}

function supervisorStatusPayload() {
  return {
    watching:true,productionRules:SUPERVISOR_PRODUCTION_RULES,
    repoDir:resolveSupervisorRepoDir(),ollamaUrl:SUPERVISOR_OLLAMA_URL,
    buffer:supervisorBuffer.slice(-30),eventCount:supervisorBuffer.length,
    fixInProgress:supervisorFixInProgress,hasUndo:Boolean(lastSupervisorFix?.snapshot),
    lastFix:lastSupervisorFix?{
      snapshot:lastSupervisorFix.snapshot,command:lastSupervisorFix.command??'',
      provider:lastSupervisorFix.provider??'',finishedAt:lastSupervisorFix.finishedAt??null,
    }:null,
  };
}

async function recordDiagnostic(input) {
  pushSupervisorDiagnostic(input);
  if(!diagnostics) return null;
  try {
    const record=await diagnostics.record(input);
    if(record&&window&&!window.isDestroyed()) window.webContents.send('diagnostics:new',record);
    return record;
  } catch {return null;}
}

function requestWorker(method,route,body) {
  return new Promise((resolve,reject)=>{
    const id=randomUUID();
    // Long render/video jobs get 30 minutes (1800000 ms, 1_800_000): a full
    // 6-minute (360s) 1080p Remotion render ('sitcom/render', project renders)
    // must always complete, never die at the old 2-minute (120_000 ms) worker
    // timeout. Mirrored by STUDIO_RENDER_TIMEOUT_MS in src/lib/studio-requests.mjs.
    const budgetMs=route==='sitcom/render'||route==='sitcom/thumbnail'||route==='owned-media/import'||/^projects\/[^/]+\/(render|resume-render|reprepare)$/.test(route)?1_800_000:120_000;
    const timeout=setTimeout(()=>{
      pending.delete(id);
      const error=new Error('The Studio worker timed out before completing this request.');
      void recordDiagnostic({stage:diagnosticStageForRoute(route),route,method,requestPayload:body,error,source:'worker timeout'});
      reject(error);
    },budgetMs);
    // AI Watchdog timeout warning at 80% of the budget: a long render that
    // is merely slow stays a warning, never a premature failure.
    const warning=setTimeout(()=>{
      pushSupervisorEvent('timeout-warning',{route,stage:diagnosticStageForRoute(route),
        message:`${route} is still running after ${Math.round(budgetMs*0.8/1000)}s of its ${Math.round(budgetMs/1000)}s budget — watching, not failing.`,
        source:'worker watchdog'});
    },Math.round(budgetMs*0.8));
    pending.set(id,{resolve,reject,timeout,warning,method,route,body});
    try {
      worker.postMessage({id,method,path:route,body});
    } catch(error) {
      clearTimeout(timeout);
      clearTimeout(warning);
      pending.delete(id);
      const failure=new Error('The Studio worker is unavailable. Restart the app.');
      failure.cause=error;
      void recordDiagnostic({stage:diagnosticStageForRoute(route),route,method,requestPayload:body,error,source:'worker dispatch'});
      reject(failure);
    }
  });
}

function workerEnvironment() {
  const env={...process.env,WWS_APP_ROOT:appRoot,WWS_DESKTOP_APP:'1'};
  const ffmpeg=path.join(runtime,'ffmpeg','ffmpeg.exe');
  const ffprobe=path.join(runtime,'ffmpeg','ffprobe.exe');
  const chrome=path.join(runtime,'chrome','chrome-headless-shell.exe');
  const python=path.join(runtime,'python','python.exe');
  for(const [key,file] of Object.entries({WWS_FFMPEG:ffmpeg,WWS_FFPROBE:ffprobe,WWS_CHROME:chrome,
    WWS_PYTHON:python,WWS_TTS_PYTHON:python,WWS_AUDIT_PYTHON:python,WWS_UPLOAD_PYTHON:python})) {
    if(existsSync(file)) env[key]=file;
    else if(app.isPackaged) throw new Error('A required media tool is missing from this installation. Reinstall Western Wildlife Studio.');
  }
  return env;
}

function startWorker() {
  worker=utilityProcess.fork(path.join(appRoot,'desktop','worker.mjs'),[],{
    cwd:workspace,env:workerEnvironment(),serviceName:appName+' media worker',
  });
  worker.on('message',message=>{
    if(message?.type==='diagnostic') {
      void recordDiagnostic({...message.record,source:message.record?.source??'background pipeline'});
      return;
    }
    const task=pending.get(message?.id);
    if(!task) return;
    pending.delete(message.id);
    clearTimeout(task.timeout);
    clearTimeout(task.warning);
    if(message.ok) {
      task.resolve(message.data);
      observeFailedResult(task,message.data);
    } else {
      const failure=new Error(typeof message.error==='string'?message.error:'The Studio operation failed.');
      const details=message.diagnostic?.error??message.diagnostic;
      failure.statusCode=details?.statusCode;
      failure.rawResponse=details?.rawResponse;
      failure.code=details?.code;
      if(details?.stack) failure.stack=details.stack;
      void recordDiagnostic({stage:message.diagnostic?.stage??diagnosticStageForRoute(task.route),route:task.route,
        method:task.method,requestPayload:task.body,error:failure,source:'Studio worker'});
      task.reject(failure);
    }
  });
  worker.on('exit',code=>{
    worker=null;
    for(const task of pending.values()) {
      clearTimeout(task.timeout);
      clearTimeout(task.warning);
      const failure=new Error('The Studio worker stopped. Restart the app to check interrupted projects.');
      void recordDiagnostic({stage:diagnosticStageForRoute(task.route),route:task.route,method:task.method,
        requestPayload:task.body,error:failure,source:'worker process exit'});
      task.reject(failure);
    }
    pending.clear();
    if(!quitting) void recordDiagnostic({stage:'Desktop worker runtime',
      error:new Error(`The Studio worker exited unexpectedly with code ${code??'unknown'}.`),source:'worker process exit'});
  });
}

const observedFailures=new Set();
function observeFailedResult(task,data) {
  const recordFailure=(identity,stage,error,requestPayload,route,metadata={})=>{
    const message=String(metadata.error?.message??error??'The pipeline returned a failed state.');
    const key=identity+'\n'+message;
    if(observedFailures.has(key)) return;
    observedFailures.add(key);
    if(observedFailures.size>300) observedFailures.delete(observedFailures.values().next().value);
    void recordDiagnostic({stage:metadata.stage??stage,route:metadata.route??route,method:metadata.method??task.method,
      requestPayload,error:metadata.error??new Error(message),source:metadata.source??'pipeline reported failure'});
  };
  if(task.route==='studio'&&Array.isArray(data?.projects)) {
    for(const project of data.projects) {
      if(project?.status==='failed') {
      const route=`projects/${project.id}/${project.lastAction??''}`;
      const details=project.failureDetails;
      const failure=details?{
        name:details.name,message:details.message,stack:details.stack,statusCode:details.statusCode,
        code:details.code,rawResponse:null,
      }:{
        name:'PersistedPipelineFailure',message:String(project.error??project.message??'The project is in a failed state.'),
        stack:null,statusCode:null,code:null,rawResponse:null,
      };
      recordFailure('project:'+project.id,diagnosticStageForRoute(route),project.error??project.message,
        {projectId:project.id,prompt:project.prompt,action:project.lastAction},route,{
          stage:details?.stage??diagnosticStageForRoute(route),route:details?.route??route,
          method:details?.method??'UNKNOWN',
          source:details?'persisted pipeline failure':'persisted failure; original exception details unavailable',error:failure,
        });
      } else if(project?.status==='finished'&&!project.export?.files?.video) {
        const route=`projects/${project.id}/render`;
        recordFailure('empty-export:'+project.id,'File export / empty media',
          'The project reports a finished render but has no video file in its export record.',
          {projectId:project.id,prompt:project.prompt,action:'render'},route);
      }
    }
  }
  if(task.route.startsWith('cartoon/')&&['failed','interrupted'].includes(data?.status)) {
    recordFailure('cartoon:'+data.jobId,diagnosticStageForRoute(task.route),data.error??data.status,
      {jobId:data.jobId,brief:data.brief,mode:data.mode,fileName:data.fileName},task.route);
  } else if(task.route.startsWith('cartoon/')&&data?.status==='complete'&&(!data.videoUrl||!data.sha256)) {
    recordFailure('cartoon-empty:'+data.jobId,'Cartoon file export / empty media',
      'The Cartoon Studio job is complete but its verified video URL or SHA-256 receipt is missing.',
      {jobId:data.jobId,brief:data.brief,mode:data.mode,fileName:data.fileName},task.route);
  }
}

async function legacyOwnsWorkspace() {
  if(!samePath(workspace,legacyWorkspace)) return false;
  try {
    const response=await fetch('http://127.0.0.1:3456/api/health',{signal:AbortSignal.timeout(800),redirect:'error'});
    return response.ok&&(await response.json()).app===appName;
  } catch {
    return false;
  }
}

// Native right-click editing on every webContents: Cut, Copy, Paste and
// Select All with Electron's built-in clipboard/selection actions, enabled
// from Chromium's edit flags so text fields, textareas and selectable text
// all behave like a desktop app. Attached once per contents (the
// web-contents-created hook and createWindow both try).
const nativeContextMenuAttached=new WeakSet();
function attachNativeEditContextMenu(contents) {
  if(!contents||nativeContextMenuAttached.has(contents)) return;
  nativeContextMenuAttached.add(contents);
  contents.on('context-menu',(_event,params)=>{
    if(contents.isDestroyed()) return;
    const editFlags=params?.editFlags??{};
    const hasSelection=Boolean(params?.selectionText)||Boolean(editFlags.hasSelection);
    const canCut=Boolean(editFlags.canCut)||(Boolean(params?.isEditable)&&hasSelection);
    const canCopy=Boolean(editFlags.canCopy)||hasSelection;
    const canPaste=Boolean(editFlags.canPaste)||Boolean(editFlags.canPasteText);
    const canSelectAll=Boolean(editFlags.canSelectAll)||Boolean(params?.isEditable)||hasSelection;
    const menu=Menu.buildFromTemplate([
      {label:'Cut',accelerator:'CommandOrControl+X',enabled:canCut,click:()=>contents.cut()},
      {label:'Copy',accelerator:'CommandOrControl+C',enabled:canCopy,click:()=>contents.copy()},
      {label:'Paste',accelerator:'CommandOrControl+V',enabled:canPaste,click:()=>contents.paste()},
      {type:'separator'},
      {label:'Select All',accelerator:'CommandOrControl+A',enabled:canSelectAll,click:()=>contents.selectAll()},
    ]);
    const owner=BrowserWindow.fromWebContents(contents);
    const options={x:params?.x??0,y:params?.y??0};
    if(owner&&!owner.isDestroyed()) options.window=owner;
    menu.popup(options);
  });
}
app.on('web-contents-created',(_event,contents)=>attachNativeEditContextMenu(contents));

function createWindow() {
  Menu.setApplicationMenu(null);
  window=new BrowserWindow({
    title:appName,width:1280,height:850,minWidth:680,minHeight:560,backgroundColor:'#101511',
    show:false,icon:path.join(appRoot,'launcher','WesternWildlifeStudio.ico'),
    webPreferences:{
      preload:path.join(appRoot,'desktop','preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,
      webSecurity:true,devTools:!app.isPackaged,backgroundThrottling:!proofPath,
    },
  });
  attachNativeEditContextMenu(window.webContents);
  window.on('closed',()=>{window=null;});
  window.webContents.on('render-process-gone',(_event,details)=>{
    void recordDiagnostic({stage:'UI process crash',error:new Error(`Renderer process exited: ${details.reason} (code ${details.exitCode}).`),
      source:'Electron render-process-gone'});
  });
  window.webContents.on('will-navigate',(event,url)=>{
    if(!isStudioDocument(url)) event.preventDefault();
  });
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.setWindowOpenHandler(({url})=>{
    try {
      const link=new URL(url);
      if(link.protocol==='https:'&&!link.username&&!link.password) void shell.openExternal(link.href).catch(()=>{});
    } catch { /* Malformed and unsupported URLs are ignored. */ }
    return {action:'deny'};
  });
  const query=studioMode?`?studio=${encodeURIComponent(studioMode)}`:'';
  return window.loadURL(appOrigin+'/'+query);
}

async function start() {
  await app.whenReady();
  diagnostics=createDiagnosticStore({directory:path.join(app.getPath('userData'),'diagnostics'),appVersion:app.getVersion(),appRoot,workspace});
  process.on('uncaughtExceptionMonitor',error=>{
    void recordDiagnostic({stage:'Desktop main-process crash',error,source:'uncaughtException'});
  });
  process.on('unhandledRejection',reason=>{
    void recordDiagnostic({stage:'Desktop main-process async error',error:reason,source:'unhandledRejection'});
  });
  if(requestedWorkspace&&!path.isAbsolute(requestedWorkspace)) throw new Error('The supplied Studio workspace must be an absolute path.');
  if(proofPath&&!path.isAbsolute(proofPath)) throw new Error('The verification receipt needs an absolute path.');
  if(proofPath&&['offline','review','resume-prepare','checkpoint','resume','calendar','coyote-review','kids-story','kids-story-review','kids-story-resume','editor','editorial'].includes(proofMode)&&
    (!requestedWorkspace||samePath(workspace,legacyWorkspace)||process.env.WWS_OFFLINE!=='1')) {
    throw new Error('Offline verification requires an isolated Studio workspace and WWS_OFFLINE=1.');
  }
  if(proofPath&&['coyote','coyote-preview'].includes(proofMode)&&
    (!requestedWorkspace||samePath(workspace,legacyWorkspace)||process.env.WWS_OFFLINE==='1')) {
    throw new Error('The recorded Coyote proof requires an isolated online Studio workspace.');
  }
  if(await legacyOwnsWorkspace()) {
    throw new Error('Close the original Studio server before opening this project library in the desktop app.');
  }
  mkdirSync(workspace,{recursive:true});
  startWorker();
  phone=createPhoneControl({
    profile:app.getPath('userData'),ui:path.join(appRoot,'desktop','phone-ui'),
    requestWorker,disabled:Boolean(proofPath||requestedWorkspace||process.env.WWS_OFFLINE==='1'),
  });
  protocol.handle('studio',desktopProtocol({workspace,ui,requestWorker}));
  const ownsRenderer=contents=>Boolean(contents)&&window?.webContents===contents&&isStudioDocument(contents.getURL());
  session.defaultSession.setPermissionRequestHandler((contents,permission,callback)=>{
    callback(ownsRenderer(contents)&&permission==='clipboard-write');
  });
  session.defaultSession.setPermissionCheckHandler((contents,permission)=>{
    return ownsRenderer(contents)&&permission==='clipboard-write';
  });
  if(process.env.WWS_OFFLINE==='1') {
    session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,callback)=>callback({cancel:true}));
  }
  ipcMain.handle('studio:request',async (event,request)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid Studio request origin.');
    const {path:route,body}=request??{};
    // AI Watchdog: every IPC error on this channel lands in the rolling
    // diagnostic buffer (and the diagnostics store) in real time. Worker
    // failures also flow through recordDiagnostic from requestWorker.
    try {
      if(typeof route!=='string'||route.length>160||!/^[-a-z0-9]+(?:\/[-a-z0-9]+)*$/i.test(route)) {
        throw new Error('Invalid Studio request route.');
      }
      if(body!==undefined) {
        if(!body||typeof body!=='object'||Array.isArray(body)) throw new Error('Expected a Studio request object.');
        let size;
        try {size=JSON.stringify(body).length;}
        catch {throw new Error('The Studio request contains data that cannot be sent as JSON.');}
        // Sitcom renders (and thumbnails) carry compressed character-sprite/
        // backdrop data URLs, so those routes keep the larger 64 MB budget;
        // every other route is raised from the old 64 KB tight limit to at
        // least 25 MB. The text-only AI Director additionally has its heavy
        // base64 sprite strings stripped client- and worker-side
        // (studio-requests.mjs), so its payload stays far under this floor and
        // "The Studio request is too large." never fires for it in practice.
        const sizeLimit=(route==='sitcom/render'||route==='sitcom/thumbnail')?64*1024*1024:25*1024*1024;
        if(size>sizeLimit) throw new Error('The Studio request is too large. Save fewer storyboard edits at once.');
      }
      if(route==='owned-media/import') {
        const selected=await dialog.showOpenDialog(window,{title:'Import your media',properties:['openFile','multiSelections'],
          filters:[{name:'Images, video and audio',extensions:['png','jpg','jpeg','webp','mp4','mov','mkv','webm','wav','m4a','mp3','flac','ogg','opus']}]});
        return await requestWorker('POST',route,{files:selected.filePaths});
      }
      return await (route.startsWith('phone/')?phone.request(route,body):requestWorker(body===undefined?'GET':'POST',route,body));
    } catch(error) {
      pushSupervisorEvent('ipc-error',{route:typeof route==='string'?route:null,
        stage:diagnosticStageForRoute(typeof route==='string'?route:''),
        message:error?.message??String(error),source:'studio:request IPC'});
      throw error;
    }
  });
  ipcMain.handle('diagnostics:list',async event=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid diagnostics request origin.');
    return diagnostics.list();
  });
  ipcMain.handle('diagnostics:clear',async event=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid diagnostics request origin.');
    return diagnostics.clear();
  });
  ipcMain.handle('diagnostics:record',async(event,input)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid diagnostics request origin.');
    return recordDiagnostic({...input,source:input?.source??'renderer'});
  });
  // --- AI Supervisor auto-fixer & safe undo ----------------------------------
  // 'ai-supervisor:diagnose-and-fix': git-snapshot the current code, ask the
  // local Ollama (qwen2.5-coder:3b at http://127.0.0.1:11434) to diagnose
  // from the rolling watched-event buffer, apply the targeted fix via the
  // opencode CLI (falling back to its diagnosis output when the CLI is
  // unavailable), then run eslint + npm run desktop:build and reload the
  // app window cleanly. 'ai-supervisor:undo-last-fix' restores the snapshot.
  // Every git/opencode/eslint/npm command runs inside the resolved source
  // repository (resolveSupervisorRepoDir), never in the installed
  // resources\app tree, which has no .git. After a successful desktop:build
  // the updated dist-desktop/desktop/src trees are copied into the installed
  // app (when running from it) so a Start Menu launch picks the fix up on
  // the reload without a reinstall.
  const supervisorTail=(value,limit=2400)=>String(value??'').slice(-limit);
  function requireSupervisorRepoDir() {
    const repoDir=resolveSupervisorRepoDir();
    if(!repoDir) throw new Error('AI Supervisor could not find the Western Wildlife Studio git repository (checked STUDIO_REPO_DIR, C:\\Users\\res14\\WesternWildlifeStudio, and walking up from '+appRoot+' for a .git directory). Set STUDIO_REPO_DIR to the source checkout, then retry Auto-Fix.');
    return repoDir;
  }
  async function trySupervisorCommand(file,args,options={}) {
    try {
      const {stdout,stderr}=await execFileAsync(file,args,{cwd:options.cwd??resolveSupervisorRepoDir()??appRoot,timeout:options.timeout??120000,
        maxBuffer:8*1024*1024,windowsHide:true,shell:Boolean(options.shell)});
      return {ok:true,stdout:String(stdout??''),stderr:String(stderr??'')};
    } catch(error) {
      return {ok:false,stdout:String(error?.stdout??''),stderr:String(error?.stderr??''),
        error:error?.message??String(error),code:error?.code??null};
    }
  }
  async function supervisorGitLines(args,cwd) {
    const result=await trySupervisorCommand('git',args,cwd?{cwd}:undefined);
    return result.ok?result.stdout.split(/\r?\n/).map((line)=>line.trim()).filter(Boolean):[];
  }
  async function createSupervisorSnapshot(label,repoDir) {
    // git stash create folds the (possibly dirty) working tree into a commit
    // object WITHOUT touching the worktree; a clean tree snapshots as HEAD.
    // Undo checks each fixer-touched file back out of this snapshot hash.
    // Runs in the resolved source repo, so it also works when the installed
    // app (no .git under resources\app) asked for the snapshot.
    const cwd=repoDir??requireSupervisorRepoDir();
    const head=await trySupervisorCommand('git',['rev-parse','HEAD'],{cwd});
    const stash=await trySupervisorCommand('git',['stash','create','--include-untracked','-m',label],{cwd});
    const hash=(stash.ok?stash.stdout.trim():'')||(head.ok?head.stdout.trim():'');
    if(!hash) throw new Error(`AI Supervisor could not snapshot the current code with git in ${cwd}. Check that git is on PATH and that the checkout is a valid repository, then retry Auto-Fix.`);
    return hash;
  }
  async function supervisorChangedFilesSince(snapshot,cwd) {
    return [...new Set(await supervisorGitLines(['diff','--name-only',snapshot,'--'],cwd))];
  }
  async function supervisorUntrackedFiles(cwd) {
    return supervisorGitLines(['ls-files','--others','--exclude-standard'],cwd);
  }
  function supervisorRulesPrompt() {
    return `Show: ${SUPERVISOR_PRODUCTION_RULES.show}\nOfficial 12 characters: ${SUPERVISOR_PRODUCTION_RULES.characters.join(', ')}\nFormat: ${SUPERVISOR_PRODUCTION_RULES.format} (1920x1080 widescreen, clean edge-keyed sprites, zero narrator)`;
  }
  function supervisorBufferPrompt() {
    const tail=supervisorBuffer.slice(-12);
    if(!tail.length) return '(no watched events yet)';
    return tail.map((entry)=>`[${entry.kind}] ${entry.timestamp} ${entry.route??''} ${entry.stage??''} — ${entry.message}`).join('\n');
  }
  async function querySupervisorOllama(prompt) {
    // SUPERVISOR_OLLAMA_URL is normalized to clean http://127.0.0.1:11434
    // (no trailing slash), so this URL is exactly
    // http://127.0.0.1:11434/api/generate.
    const endpoint=new URL('/api/generate',SUPERVISOR_OLLAMA_URL).href;
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:SUPERVISOR_OLLAMA_MODEL,prompt,stream:false}),signal:AbortSignal.timeout(60000)});
    if(!response.ok) throw new Error(`Ollama ${SUPERVISOR_OLLAMA_MODEL} responded HTTP ${response.status} at ${SUPERVISOR_OLLAMA_URL}.`);
    const data=await response.json();
    return String(data?.response??'').trim();
  }
  async function applySupervisorFixWithOpenCode(prompt,repoDir) {
    const cwdOptions=repoDir?{cwd:repoDir}:undefined;
    const direct=await trySupervisorCommand('opencode',['run',prompt],{timeout:600000,...cwdOptions});
    if(direct.ok) return direct;
    const failures=[direct.error];
    // Windows npm installs often expose opencode only as a PowerShell shim;
    // run that shim explicitly so the auto-fixer still works there.
    const shim=process.env.APPDATA?path.join(process.env.APPDATA,'npm','opencode.ps1'):null;
    if(shim&&existsSync(shim)) {
      const viaShim=await trySupervisorCommand('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',shim,'run',prompt],{timeout:600000,...cwdOptions});
      if(viaShim.ok) return viaShim;
      failures.push(viaShim.error);
    }
    return {ok:false,stdout:direct.stdout,stderr:direct.stderr,
      error:`opencode CLI unavailable or failed (${failures.filter(Boolean).join('; ')||'not found on PATH'}). The Ollama diagnosis stands, but no code was changed.`};
  }
  async function runSupervisorLint(changedFiles,repoDir) {
    const cwd=repoDir??requireSupervisorRepoDir();
    const targets=changedFiles.filter((file)=>/\.(?:js|jsx|mjs|cjs)$/.test(file)).slice(0,40);
    const files=targets.length?targets:['desktop/main.mjs','desktop/preload.cjs','src/app/obsidian-studio.jsx'];
    const eslintBin=path.join(cwd,'node_modules','eslint','bin','eslint.js');
    const result=existsSync(eslintBin)
      ?await trySupervisorCommand(process.execPath,[eslintBin,...files,'--max-warnings','0'],{timeout:300000,cwd})
      :{ok:false,stdout:'',stderr:'',error:'eslint is not installed (node_modules missing).'};
    return {ok:result.ok,files,output:supervisorTail(result.stdout+result.stderr),error:result.error??null};
  }
  async function runSupervisorBuild(repoDir) {
    // npm is a .cmd shim on Windows, so it needs the shell there; the
    // arguments are fixed literals, never user input. The build always runs
    // in the source repo (which has the vite config + node_modules), even
    // when the app was launched from the installed resources\app tree.
    const win32=process.platform==='win32';
    const result=await trySupervisorCommand(win32?'npm.cmd':'npm',['run','desktop:build'],
      {timeout:900000,shell:win32,cwd:repoDir??requireSupervisorRepoDir()});
    return {ok:result.ok,output:supervisorTail(result.stdout+result.stderr),error:result.error??null};
  }
  async function syncSupervisorBundleToInstalledApp(repoDir,dirs=['dist-desktop','desktop','src']) {
    // After a successful build in the source repo, copy the updated bundle
    // trees into the installed resources\app (appRoot) before the window
    // reloads, so fixes take effect immediately for Start Menu launches.
    // No-ops when running from the source checkout itself.
    const target=path.resolve(appRoot);
    const sourceRoot=repoDir?path.resolve(repoDir):null;
    if(!sourceRoot||samePath(sourceRoot,target)) return {synced:false,skipped:'running-from-source-repo',copied:[],errors:[],target};
    if(!supervisorRunningFromInstalledApp()) return {synced:false,skipped:'not-running-from-installed-app',copied:[],errors:[],target};
    const copied=[];
    const errors=[];
    for(const dir of dirs) {
      const from=path.join(sourceRoot,dir);
      if(!existsSync(from)) {
        errors.push(`${dir}: missing in source repo ${sourceRoot}`);
        continue;
      }
      try {
        await cp(from,path.join(target,dir),{recursive:true,force:true});
        copied.push(dir);
      } catch(error) {
        errors.push(`${dir}: ${error?.message??String(error)}`);
      }
    }
    return {synced:copied.length>0&&errors.length===0,copied,errors,target};
  }
  function reloadSupervisorWindow() {
    if(window&&!window.isDestroyed()) window.webContents.reload();
  }
  ipcMain.handle('ai-supervisor:status',async(event)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid AI Supervisor request origin.');
    return supervisorStatusPayload();
  });
  ipcMain.handle('ai-supervisor:diagnose-and-fix',async(event,payload)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid AI Supervisor request origin.');
    if(supervisorFixInProgress) throw new Error('AI Supervisor is already applying a fix — wait for it to finish.');
    const command=String(typeof payload==='string'?payload:payload?.command??payload?.prompt??payload?.message??'').trim().slice(0,2000);
    supervisorFixInProgress=true;
    const startedAt=new Date().toISOString();
    pushSupervisorEvent('fix-started',{message:command||'Diagnose the latest watched error and apply a targeted fix.',source:'ai-supervisor:diagnose-and-fix'});
    try {
      // Resolve the real source repo first: git, opencode, eslint and the
      // build all run there, even from the installed resources\app tree.
      const repoDir=requireSupervisorRepoDir();
      const snapshot=await createSupervisorSnapshot('ai-supervisor snapshot '+startedAt,repoDir);
      const untrackedBefore=new Set(await supervisorUntrackedFiles(repoDir));
      const latest=supervisorBuffer.at(-1);
      const task=command||(latest?`Fix the latest watched ${latest.kind}: ${latest.message} (${latest.route??latest.stage??'unknown route'})`:'Run a general health pass on the latest watched events.');
      const diagnosisPrompt=[
        'You are the embedded AI Watchdog & Self-Healing Supervisor for Western Wildlife Studio.',
        supervisorRulesPrompt(),
        'Latest watched events (rolling diagnostic buffer, newest last):',
        supervisorBufferPrompt(),
        `User quick command: ${task}`,
        'Diagnose the root cause briefly, name the exact files/functions to change, and give minimal targeted edit instructions for the opencode CLI.',
      ].join('\n');
      let diagnosis='';
      let provider='opencode';
      try {
        diagnosis=await querySupervisorOllama(diagnosisPrompt);
        if(diagnosis) provider=`ollama ${SUPERVISOR_OLLAMA_MODEL} + opencode`;
      } catch(error) {
        pushSupervisorEvent('ollama-unavailable',{message:error?.message??String(error),source:'ai-supervisor:diagnose-and-fix'});
      }
      const fixPrompt=[
        'In the Western Wildlife Studio repository, apply a minimal targeted fix. Change as few files as possible, keep eslint clean, and do not run git commit/stash/reset.',
        supervisorRulesPrompt(),
        `User quick command: ${task}`,
        `Local Ollama diagnosis (${SUPERVISOR_OLLAMA_MODEL}): ${diagnosis||'(Ollama unavailable — diagnose from the watched events yourself.)'}`,
        'Latest watched events:',
        supervisorBufferPrompt(),
      ].join('\n').slice(0,9000);
      const applied=await applySupervisorFixWithOpenCode(fixPrompt,repoDir);
      const changedFiles=await supervisorChangedFilesSince(snapshot,repoDir);
      const createdFiles=(await supervisorUntrackedFiles(repoDir)).filter((file)=>!untrackedBefore.has(file));
      const lint=await runSupervisorLint(changedFiles,repoDir);
      const build=await runSupervisorBuild(repoDir);
      // Build succeeded in the source repo: copy the fresh bundle into the
      // installed app before reloading, so Start Menu launches see the fix.
      const sync=build.ok
        ?await syncSupervisorBundleToInstalledApp(repoDir)
        :{synced:false,skipped:'desktop:build-failed',copied:[],errors:[],target:path.resolve(appRoot)};
      lastSupervisorFix={snapshot,command,provider,startedAt,finishedAt:new Date().toISOString(),changedFiles,createdFiles,repoDir,sync};
      const ok=Boolean(applied.ok&&lint.ok&&build.ok);
      const syncNote=sync.synced?'; synced to installed app':(sync.errors?.length?`; installed-app sync FAILED (${sync.errors.join('; ')})`:'');
      pushSupervisorEvent(applied.ok?'fix-applied':'fix-failed',{
        message:applied.ok?`Auto-fix applied (${changedFiles.length} file(s)); eslint ${lint.ok?'clean':'FAILED'}, desktop:build ${build.ok?'clean':'FAILED'}${syncNote}.`:(applied.error??'opencode could not apply the fix.'),
        source:'ai-supervisor:diagnose-and-fix'});
      if(applied.ok) reloadSupervisorWindow();
      return {ok,snapshot,provider,diagnosis,repoDir,sync,
        appliedOutput:supervisorTail(applied.stdout+applied.stderr),
        fixError:applied.ok?null:(applied.error??'opencode failed.'),
        changedFiles,createdFiles,lint,build,reloaded:Boolean(applied.ok)};
    } catch(error) {
      pushSupervisorEvent('fix-failed',{message:error?.message??String(error),source:'ai-supervisor:diagnose-and-fix'});
      void recordDiagnostic({stage:'AI Supervisor auto-fix',error,source:'ai-supervisor:diagnose-and-fix'});
      throw error;
    } finally {
      supervisorFixInProgress=false;
    }
  });
  ipcMain.handle('ai-supervisor:undo-last-fix',async(event)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid AI Supervisor request origin.');
    if(supervisorFixInProgress) throw new Error('AI Supervisor is busy applying a fix — wait for it to finish.');
    if(!lastSupervisorFix?.snapshot) throw new Error('AI Supervisor: there is no recent fix to undo — no git snapshot was taken. Run Auto-Fix first.');
    const {snapshot,createdFiles=[],repoDir:storedRepoDir}=lastSupervisorFix;
    supervisorFixInProgress=true;
    try {
      // Undo runs in the same source repo the fix ran in (stored at fix
      // time), falling back to fresh resolution for older fix records.
      const repoDir=(storedRepoDir&&isSupervisorGitRoot(path.resolve(storedRepoDir)))
        ?path.resolve(storedRepoDir):requireSupervisorRepoDir();
      const changedFiles=await supervisorChangedFilesSince(snapshot,repoDir);
      const restoredFiles=[];
      for(const file of changedFiles) {
        const result=await trySupervisorCommand('git',['checkout',snapshot,'--',file],{cwd:repoDir});
        if(result.ok) restoredFiles.push(file);
      }
      // Files the fix created (untracked at fix time, absent from the
      // snapshot) are removed so the tree returns to the snapshot state.
      const rootResolved=path.resolve(repoDir);
      for(const file of createdFiles) {
        const target=path.resolve(repoDir,file);
        if(target.startsWith(rootResolved+path.sep)) await rm(target,{force:true}).catch(()=>{});
      }
      lastSupervisorFix=null;
      // Push the restored sources into the installed app (when running from
      // it) before reloading; the built UI bundle is rebuilt on the next
      // Auto-Fix/build, so only the source trees are synced here.
      const sync=await syncSupervisorBundleToInstalledApp(repoDir,['desktop','src']);
      pushSupervisorEvent('fix-undone',{message:`Restored git snapshot ${snapshot.slice(0,12)} (${restoredFiles.length} file(s) restored).`,source:'ai-supervisor:undo-last-fix'});
      reloadSupervisorWindow();
      return {ok:true,restoredSnapshot:snapshot,restoredFiles,repoDir,sync};
    } catch(error) {
      pushSupervisorEvent('fix-failed',{message:error?.message??String(error),source:'ai-supervisor:undo-last-fix'});
      throw error;
    } finally {
      supervisorFixInProgress=false;
    }
  });
  // "Download MP4" / "Download Video": the sandboxed renderer cannot save
  // a file itself (and window.open on the studio:// media URL is denied),
  // so the click is bridged here — a real Windows Save dialog picks the
  // destination, the finished MP4 is copied there, and Explorer reveals
  // the saved file. The exact destination path is returned to the renderer
  // so the UI can display it and offer a 1-click "Open Folder" reveal.
  const resolveMp4Path=(value)=>{
    const text=typeof value==='string'?value.trim():'';
    if(!text) return '';
    return path.isAbsolute(text)?text:path.resolve(workspace,text);
  };
  const mp4FileNameFrom=(value,title)=>{
    const clean=(raw)=>{
      const base=typeof raw==='string'?path.basename(raw.trim()):'';
      const stripped=base.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').replace(/[. ]+$/,'').trim();
      if(!stripped||stripped==='.mp4') return '';
      return /\.mp4$/i.test(stripped)?stripped:stripped+'.mp4';
    };
    return clean(value)||clean(title)||'the-good-side-episode.mp4';
  };
  const handleSaveVideoFile=async(event,payload)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid save request origin.');
    const sourceRaw=typeof payload==='string'?payload:
      payload?.sourcePath??payload?.videoPath??payload?.filePath??payload?.path??payload?.source??'';
    const sourcePath=resolveMp4Path(sourceRaw);
    if(!/\.mp4$/i.test(sourcePath)||!existsSync(sourcePath)) {
      throw new Error('Render the episode first — there is no finished MP4 to save yet.');
    }
    const defaultName=mp4FileNameFrom(payload?.defaultName??payload?.fileName,payload?.title??payload?.episodeTitle);
    const saveOptions={title:'Save rendered video (MP4)',
      defaultPath:path.join(path.dirname(sourcePath),defaultName),
      filters:[{name:'MP4 video',extensions:['mp4']}]};
    const result=window&&!window.isDestroyed()?
      await dialog.showSaveDialog(window,saveOptions):await dialog.showSaveDialog(saveOptions);
    if(result.canceled||!result.filePath) return {canceled:true};
    // Windows dialogs do not always append the filter extension when the
    // user types a bare name — guarantee the saved file is an .mp4.
    const destination=/\.mp4$/i.test(result.filePath)?result.filePath:result.filePath+'.mp4';
    if(path.resolve(destination).toLowerCase()!==path.resolve(sourcePath).toLowerCase()) {
      await copyFile(sourcePath,destination);
    }
    if(!existsSync(destination)) throw new Error('The MP4 could not be written to the chosen location.');
    shell.showItemInFolder(destination);
    return {saved:true,path:destination,filePath:destination,revealed:true};
  };
  const handleRevealVideoFile=async(event,filePath)=>{
    if(!rendererFrameIsTrusted(event)) throw new Error('Invalid reveal request origin.');
    const target=resolveMp4Path(typeof filePath==='string'?filePath:
      filePath?.path??filePath?.filePath??filePath?.sourcePath??filePath?.videoPath??'');
    if(!/\.mp4$/i.test(target)||!existsSync(target)) {
      throw new Error('Render the episode first — there is no finished MP4 to reveal yet.');
    }
    shell.showItemInFolder(target);
    return {revealed:true,path:target,filePath:target};
  };
  ipcMain.handle('save-video-file',handleSaveVideoFile);
  ipcMain.handle('save-rendered-video',handleSaveVideoFile);
  ipcMain.handle('reveal-video-file',handleRevealVideoFile);
  ipcMain.handle('open-video-folder',handleRevealVideoFile);
  ipcMain.handle('reveal-rendered-video',handleRevealVideoFile);
  await createWindow();
  if(proofPath) {
    const result=await runDesktopProof(window,proofMode,proofState,proofPath);
    await saveDesktopProof(proofPath,result);
    app.quit();
    return;
  }
  await phone.restore().catch(()=>{});
  if(process.argv.includes('--enable-phone-access')) {
    try {await phone.request('phone/enable',{});}
    catch(error) {dialog.showErrorBox('Phone access',error.message);}
  }
  window.show();
}

if(!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance',()=>{
    if(window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',()=>{
    quitting=true;
    void phone?.close().catch(()=>{});
    worker?.kill();
  });
  start().catch(async error=>{
    const message=error?.message??'Startup failed.';
    await recordDiagnostic({stage:'Desktop application startup',error,source:'startup failure'});
    if(proofPath&&path.isAbsolute(proofPath)) await saveDesktopProof(proofPath,{...proofState,passed:false,error:message}).catch(()=>{});
    else await app.whenReady().then(()=>dialog.showErrorBox(appName,message));
    worker?.kill();
    app.exit(1);
  });
}
