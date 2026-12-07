import {app,BrowserWindow,dialog,ipcMain,Menu,protocol,session,shell,utilityProcess} from 'electron';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {appOrigin,desktopProtocol} from './media-protocol.mjs';
import {runDesktopProof,saveDesktopProof} from './proof.mjs';
import {createPhoneControl} from './phone-control.mjs';

const appName='Western Wildlife Studio';
const appId='com.westernwildlife.studio';
const legacyWorkspace=path.join(app.getPath('home'),'WesternWildlifeStudio');
const localAppData=process.env.LOCALAPPDATA??path.join(app.getPath('appData'),'..','Local');
const requestedWorkspace=process.env.WWS_WORKSPACE?.trim();
const proofPath=process.env.WWS_DESKTOP_PROOF?.trim();
const proofMode=process.env.WWS_DESKTOP_PROOF_MODE??'offline';
const workspace=requestedWorkspace?path.resolve(requestedWorkspace):
  existsSync(path.join(legacyWorkspace,'data','studio.json'))?legacyWorkspace:path.join(localAppData,'WesternWildlifeStudio','library');
const samePath=(first,second)=>path.resolve(first).toLowerCase()===path.resolve(second).toLowerCase();
const appRoot=app.getAppPath();
const ui=path.join(appRoot,'dist-desktop','ui');
const runtime=app.isPackaged?path.join(process.resourcesPath,'runtime'):path.join(appRoot,'.desktop-runtime');
const proofState={package:app.isPackaged,version:app.getVersion(),executable:process.execPath,workspace,mode:proofMode};
let window;
let worker;
let phone;
const pending=new Map();

app.setName(appName);
app.setAppUserModelId(appId);
if(requestedWorkspace&&!samePath(workspace,legacyWorkspace)) {
  const identity=createHash('sha256').update(workspace.toLowerCase()).digest('hex').slice(0,12);
  const profile=path.join(app.getPath('appData'),appName,'profiles',identity);
  mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
}
protocol.registerSchemesAsPrivileged([{scheme:'studio',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);

function isStudioDocument(value) {
  return value===appOrigin+'/';
}

function requestWorker(method,route,body) {
  return new Promise((resolve,reject)=>{
    const id=randomUUID();
    const timeout=setTimeout(()=>{
      pending.delete(id);
      reject(new Error('The Studio worker took too long to answer.'));
    },route==='owned-media/import'?1_800_000:120_000);
    pending.set(id,{resolve,reject,timeout});
    try {
      worker.postMessage({id,method,path:route,body});
    } catch {
      clearTimeout(timeout);
      pending.delete(id);
      reject(new Error('The Studio worker is unavailable. Restart the app.'));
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
    const task=pending.get(message?.id);
    if(!task) return;
    pending.delete(message.id);
    clearTimeout(task.timeout);
    if(message.ok) task.resolve(message.data);
    else task.reject(new Error(typeof message.error==='string'?message.error:'The Studio operation failed.'));
  });
  worker.on('exit',()=>{
    worker=null;
    for(const task of pending.values()) {
      clearTimeout(task.timeout);
      task.reject(new Error('The Studio worker stopped. Restart the app to check interrupted projects.'));
    }
    pending.clear();
  });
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
  window.on('closed',()=>{window=null;});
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
  return window.loadURL(appOrigin+'/');
}

async function start() {
  await app.whenReady();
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
    const frame=event.senderFrame;
    const mainFrame=window?.webContents.mainFrame;
    if(!frame||!mainFrame||event.sender!==window.webContents||frame.routingId!==mainFrame.routingId||
      frame.processId!==mainFrame.processId||!isStudioDocument(frame.url)) throw new Error('Invalid Studio request origin.');
    const {path:route,body}=request??{};
    if(typeof route!=='string'||route.length>160||!/^[-a-z0-9]+(?:\/[-a-z0-9]+)*$/i.test(route)) {
      throw new Error('Invalid Studio request route.');
    }
    if(body!==undefined) {
      if(!body||typeof body!=='object'||Array.isArray(body)) throw new Error('Expected a Studio request object.');
      let size;
      try {size=JSON.stringify(body).length;}
      catch {throw new Error('The Studio request contains data that cannot be sent as JSON.');}
      if(size>65536) throw new Error('The Studio request is too large. Save fewer storyboard edits at once.');
    }
    if(route==='owned-media/import') {
      const selected=await dialog.showOpenDialog(window,{title:'Import your media',properties:['openFile','multiSelections'],
        filters:[{name:'Images, video and audio',extensions:['png','jpg','jpeg','webp','mp4','mov','mkv','webm','wav','m4a','mp3','flac','ogg','opus']}]});
      return requestWorker('POST',route,{files:selected.filePaths});
    }
    return route.startsWith('phone/')?phone.request(route,body):requestWorker(body===undefined?'GET':'POST',route,body);
  });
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
    void phone?.close().catch(()=>{});
    worker?.kill();
  });
  start().catch(async error=>{
    const message=error?.message??'Startup failed.';
    if(proofPath&&path.isAbsolute(proofPath)) await saveDesktopProof(proofPath,{...proofState,passed:false,error:message}).catch(()=>{});
    else await app.whenReady().then(()=>dialog.showErrorBox(appName,message));
    worker?.kill();
    app.exit(1);
  });
}
