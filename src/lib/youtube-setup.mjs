import {spawn} from 'node:child_process';
import {lstat,readFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {beginYoutubeOAuth,importYoutubeClient,youtubeStatus} from './youtube.mjs';

const downloadFolder=path.join(os.homedir(),'Downloads');
const state=globalThis[Symbol.for('western-wildlife.youtube-setup')]??={status:'idle',timer:null,checking:false};

export function youtubeSetupStatus() {
  return {setupWatch:state.status,setupWatchExpiresAt:state.until?new Date(state.until).toISOString():null};
}

function stop(status) {
  clearInterval(state.timer);
  state.timer=null;
  state.status=status;
}

function openGoogle(url) {
  const verified=new URL(url);
  if(verified.origin!=='https://accounts.google.com' || process.platform!=='win32') return;
  const system=process.env.SystemRoot || 'C:/Windows';
  const browser=spawn(path.join(system,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',verified.href],
    {stdio:'ignore',detached:true,windowsHide:true});
  browser.on('error',()=>{});
  browser.unref();
}

async function lookForDownload(startConnection) {
  if(state.checking || state.status!=='watching') return;
  if(Date.now()>=state.until){stop('expired');return;}
  state.checking=true;
  try{
    if((await youtubeStatus()).configured){stop('configured');return;}
    const downloads=await readdir(downloadFolder,{withFileTypes:true});
    const candidates=[];
    for(const entry of downloads){
      if(!entry.isFile() || !/^client_secret[\p{L}\p{N}._ -]{0,190}\.json$/iu.test(entry.name)) continue;
      const file=path.join(downloadFolder,entry.name);
      const stat=await lstat(file).catch(()=>null);
      if(!stat?.isFile() || stat.isSymbolicLink() || stat.size>32000 || stat.size<40 ||
        Math.max(stat.birthtimeMs,stat.mtimeMs)<state.started) continue;
      try{
        const record=JSON.parse(await readFile(file,'utf8'));
        if(record?.installed?.client_id && record.installed.auth_uri==='https://accounts.google.com/o/oauth2/auth' &&
          record.installed.token_uri==='https://oauth2.googleapis.com/token') candidates.push(record);
      }catch { /* A file can be incomplete while the browser writes it. */ }
    }
    if(candidates.length>1){stop('select-file');return;}
    if(!candidates.length) return;
    try{
      await importYoutubeClient(candidates[0]);
      const flow=await startConnection();
      stop('authorization-opened');
      openGoogle(flow.authorizationUrl);
    }catch{stop('select-file');}
  }catch { /* Downloads may be temporarily unavailable. The watcher has a fixed expiry. */ }
  finally {state.checking=false;}
}

export async function watchForYoutubeDesktopExport({startConnection=beginYoutubeOAuth}={}) {
  if((await youtubeStatus()).configured) return youtubeSetupStatus();
  if(state.status==='watching') return youtubeSetupStatus();
  state.started=Date.now();
  state.until=state.started+15*60000;
  state.status='watching';
  state.timer=setInterval(()=>void lookForDownload(startConnection),2400);
  state.timer.unref?.();
  void lookForDownload(startConnection);
  return youtubeSetupStatus();
}
