import {spawn} from 'node:child_process';
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {constants as fs} from 'node:fs';
import {copyFile, mkdir, open, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {runPythonYoutubeUpload} from './youtube-python.mjs';
import {YOUTUBE_DESCRIPTION_LIMIT,YOUTUBE_TAG_LIMIT,youtubeTagBytes} from './youtube-metadata.mjs';

export const YOUTUBE_CHANNEL_ID = 'UC0ylLr49b5EY8PB3Zy5uybg';
export const YOUTUBE_CALLBACK_URL = 'http://127.0.0.1:3456/api/youtube/callback';

const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const API = 'https://youtube.googleapis.com/youtube/v3/';
const UPLOAD = 'https://youtube.googleapis.com/upload/youtube/v3/';
const CHUNK = 8 * 1024 * 1024;
const THUMBNAIL_LIMIT = 50 * 1024 * 1024;
const TOKEN_TTL = 10 * 60 * 1000;
const CLIENT = /^[A-Za-z0-9_-]{4,180}\.apps\.googleusercontent\.com$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const SOURCES = new Set(['connection','uploads']);
const TRANSIENT = new Set([429,500,502,503,504]);
const MP4_MAGIC = Buffer.from('ftyp');
const PNG_MAGIC = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);

export class YoutubeConnectorError extends Error {
  constructor(message,{code,status}={}){
    super(message);
    this.name='YoutubeConnectorError';
    this.code=code;
    this.status=status;
  }
}

function fail(message, code='invalid_request') {
  return new YoutubeConnectorError(message,{code});
}

function uploadStateProblem() {
  return fail('The saved YouTube upload state needs reconciliation in Studio before another transfer.','upload_state_invalid');
}

function uploadRegistry(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)) throw uploadStateProblem();
  return value;
}

function endpoint(base, method, params) {
  const url = new URL(method,base);
  for(const [key,value] of Object.entries(params ?? {})) url.searchParams.set(key,String(value));
  return url.href;
}

function protect(data, action) {
  if(process.platform!=='win32') return Promise.reject(fail('YouTube token storage requires your Windows user account.','dpapi_unavailable'));
  const windows=process.env.SystemRoot||process.env.WINDIR;
  const exe=windows?path.join(windows,'System32','WindowsPowerShell','v1.0','powershell.exe'):'powershell.exe';
  const script=[
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+action+
      '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))',
  ].join(';');
  return new Promise((resolve,reject)=>{
    const helper=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    const chunks=[];
    let bytes=0;
    const timeout=setTimeout(()=>helper.kill(),12000);
    helper.stdout.on('data',chunk=>{
      bytes+=chunk.length;
      if(bytes>4*1024*1024) helper.kill(); else chunks.push(chunk);
    });
    const secureError=()=>fail('Windows could not access this studio’s encrypted YouTube store.','dpapi_unavailable');
    helper.once('error',()=>{clearTimeout(timeout);reject(secureError());});
    helper.once('close',code=>{
      clearTimeout(timeout);
      if(code!==0 || bytes===0) return reject(secureError());
      resolve(Buffer.from(Buffer.concat(chunks).toString('ascii'),'base64'));
    });
    helper.stdin.on('error',()=>{});
    helper.stdin.end(Buffer.from(data).toString('base64'));
  });
}

function windowsStore(directory){
  const fileFor=name=>{
    if(!SOURCES.has(name)) throw fail('Unknown YouTube store.');
    return path.join(directory,'youtube-'+name+'.dpapi');
  };
  return {
    async read(name){
      const file=fileFor(name);
      let ciphertext;
      try{ciphertext=await readFile(file);}
      catch(error){if(error.code==='ENOENT')return null;throw error;}
      if(ciphertext.length>2*1024*1024) throw fail('The encrypted YouTube store exceeded its size limit.','dpapi_unavailable');
      const clear=await protect(ciphertext,'Unprotect');
      try{
        const value=JSON.parse(clear.toString('utf8'));
        return name==='uploads'?uploadRegistry(value):value;
      }catch(error){
        if(!(error instanceof SyntaxError)&&error.code!=='upload_state_invalid') throw error;
        if(name!=='uploads') throw fail('The encrypted YouTube connection could not be read.','dpapi_unavailable');
        // Keep both encrypted records: removing the live marker would make a retry look like a first upload.
        try{await copyFile(file,file+'.corrupt.dpapi',fs.COPYFILE_EXCL);}
        catch(archiveError){if(archiveError.code!=='EEXIST') throw uploadStateProblem();}
        throw uploadStateProblem();
      }
    },
    async write(name,value){
      const file=fileFor(name);
      const temporary=file+'.'+randomBytes(8).toString('hex')+'.tmp';
      const ciphertext=await protect(Buffer.from(JSON.stringify(value),'utf8'),'Protect');
      await mkdir(directory,{recursive:true});
      try{
        await writeFile(temporary,ciphertext,{flag:'wx'});
        await rename(temporary,file);
      }finally{
        await rm(temporary,{force:true}).catch(()=>{});
      }
    },
  };
}

function readClient(raw) {
  let body;
  try{
    if(typeof raw==='string'){
      if(Buffer.byteLength(raw,'utf8')>32768) throw Error();
      body=JSON.parse(raw.replace(/^\uFEFF/,''));
    } else body=raw;
  }catch{
    throw fail('Select the Desktop app OAuth JSON downloaded from Google Cloud.','bad_client_file');
  }
  const app=body?.installed;
  if(!app || body.web || !CLIENT.test(app.client_id ?? '') ||
    !/^[A-Za-z0-9_-]{8,250}$/.test(app.client_secret ?? '')){
    throw fail('This file is not a Google Cloud Desktop app OAuth client.','bad_client_file');
  }
  if(app.token_uri && app.token_uri!==TOKEN) throw fail('The Desktop OAuth JSON names an unexpected token service.','bad_client_file');
  if(app.auth_uri && ![AUTH,'https://accounts.google.com/o/oauth2/auth'].includes(app.auth_uri)){
    throw fail('The Desktop OAuth JSON names an unexpected sign-in service.','bad_client_file');
  }
  return {clientId:app.client_id,clientSecret:app.client_secret};
}

function currentChannel(body,now) {
  const channels=body.items ?? [];
  if(channels.length!==1 || channels[0]?.id!==YOUTUBE_CHANNEL_ID){
    throw fail('Google authorized a different or ambiguous channel. Choose the account for Wild Calls of North America (formerly Quiet Interval).','wrong_channel');
  }
  const channel=channels[0];
  const options=channel.snippet?.thumbnails ?? {};
  const avatar=options.medium?.url || options.default?.url || options.high?.url;
  const subscriberCount=channel.statistics?.hiddenSubscriberCount ? null : channel.statistics?.subscriberCount;
  return {
    id:channel.id,title:channel.snippet?.title || 'Wild Calls of North America',
    avatarUrl:typeof avatar==='string' && /^https:\/\/(?:yt3\.(?:googleusercontent\.com|ggpht\.com)|[a-z0-9-]+\.googleusercontent\.com)\//i.test(avatar)?avatar:null,
    subscriberCount:typeof subscriberCount==='string' && /^\d+$/.test(subscriberCount)?subscriberCount:null,
    verifiedAt:new Date(now()).toISOString(),
  };
}

function normalizeRelease(input, now) {
  const visibility=input.visibility ?? input.privacyStatus ?? 'private';
  if(!['private','unlisted','public','scheduled'].includes(visibility)) throw fail('Select Private, Unlisted, Public or Scheduled.');
  const scheduled=visibility==='scheduled'||Boolean(input.publishAt);
  if(scheduled&&visibility!=='scheduled'&&visibility!=='private') throw fail('A scheduled video must start Private.');
  const state=scheduled?'scheduled':visibility;
  if(state!=='private'&&input.approvedForRelease!==true) throw fail('The exact final export needs explicit release approval.','review_required');
  if(!scheduled) return {visibility:state,privacyStatus:state,publishAt:null};
  const supplied=input.publishAt;
  const at=typeof supplied==='string'&&/T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(supplied)?Date.parse(supplied):NaN;
  if(!Number.isFinite(at)||at<now()+120000) throw fail('Choose a publish time at least two minutes ahead and include its time zone.');
  return {visibility:'scheduled',privacyStatus:'private',publishAt:new Date(at).toISOString()};
}

function autonomousPrivate(input,release) {
  if(input.automationMode!=='universal_studio'||release.visibility!=='private'||release.publishAt){
    throw fail('Automatic transfers only stage universal exports privately.','automation_requires_private');
  }
}

function metadataFor(input) {
  const title=typeof input.title==='string'?input.title.trim():'';
  let description=typeof input.description==='string'?input.description.replace(/\r\n?/g,'\n').trim():'';
  if(!title||[...title].length>100||/[<>\r\n]/.test(title)) throw fail('The YouTube title must be 1–100 characters on one line.');
  if(input.format==='short'&&!/(?:^|\s)#shorts\b/i.test(description)) description+=(description?'\n\n':'')+'#Shorts';
  if(Buffer.byteLength(description,'utf8')>YOUTUBE_DESCRIPTION_LIMIT)
    throw fail('This description exceeds YouTube’s 5,000-byte limit. Shorten your opener or use fewer sources without removing any required credit. The local export is available.');
  if(/[<>]/.test(description)) throw fail('The YouTube description cannot contain angle brackets.');
  if(input.tags!==undefined&&!Array.isArray(input.tags)) throw fail('YouTube tags must be an array.');
  const selected=(input.tags ?? []).filter(tag=>typeof tag==='string').map(tag=>tag.trim()).filter(Boolean);
  if(input.format==='short'&&!selected.some(tag=>tag.toLowerCase()==='shorts')) selected.push('Shorts');
  const tags=[...new Map(selected.map(tag=>[tag.toLowerCase(),tag])).values()];
  if(youtubeTagBytes(tags)>YOUTUBE_TAG_LIMIT||tags.some(tag=>/[<>\r\n]/.test(tag))){
    throw fail('YouTube tags exceed the 500-character limit or contain unsupported characters.');
  }
  const categoryId=String(input.categoryId ?? '15');
  if(!/^\d{1,2}$/.test(categoryId)) throw fail('Invalid YouTube video category.');
  if(typeof input.selfDeclaredMadeForKids!=='boolean') throw fail('Set the video’s audience before uploading.','audience_required');
  if(typeof input.containsSyntheticMedia!=='boolean') throw fail('Set the altered or synthetic media disclosure before uploading.','disclosure_required');
  return {snippet:{title,description,tags,categoryId},status:{
    privacyStatus:'private',license:'youtube',embeddable:true,publicStatsViewable:true,
    selfDeclaredMadeForKids:input.selfDeclaredMadeForKids,containsSyntheticMedia:input.containsSyntheticMedia,
  }};
}

function allowedSession(value) {
  if(typeof value!=='string'||!value.length||value.length>8192||/[^!-~]|#/.test(value)){
    throw fail('YouTube returned an unexpected resumable upload address.','invalid_upload_session');
  }
  try{
    const url=new URL(value);
    const allowed=['youtube.googleapis.com','www.googleapis.com'].includes(url.hostname);
    const ids=url.searchParams.getAll('upload_id');
    if(url.protocol==='https:'&&allowed&&!url.port&&!url.username&&!url.password&&
       url.pathname==='/upload/youtube/v3/videos'&&ids.length===1&&/^[A-Za-z0-9._~-]+$/.test(ids[0])) return url.href;
  }catch(error){if(!(error instanceof TypeError)) throw error;}
  throw fail('YouTube returned an unexpected resumable upload address.','invalid_upload_session');
}

function savedUpload(queue,sha256) {
  if(!Object.hasOwn(queue,sha256)) return null;
  const job=queue[sha256];
  if(!job||typeof job!=='object'||Array.isArray(job)||job.sha256!==sha256||
      typeof job.projectId!=='string'||!job.projectId||typeof job.title!=='string'||!job.title||
      !Number.isSafeInteger(job.size)||job.size<32||
      (job.metadataDigest!==undefined&&(typeof job.metadataDigest!=='string'||!SHA256.test(job.metadataDigest)))||
      (job.videoId!==undefined&&(typeof job.videoId!=='string'||!VIDEO_ID.test(job.videoId)))) throw uploadStateProblem();
  if(!job.videoId) allowedSession(job.sessionUrl);
  return job;
}

async function imageFor(file) {
  if(!file) return null;
  const size=(await stat(file)).size;
  if(size<4||size>THUMBNAIL_LIMIT) throw fail('The custom thumbnail must be a JPEG or PNG under 50 MiB.');
  const bytes=await readFile(file);
  const mime=bytes.subarray(0,8).equals(PNG_MAGIC)?'image/png':
    (bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff?'image/jpeg':null);
  if(!mime||bytes.length!==size) throw fail('The selected thumbnail is not a stable JPEG or PNG file.');
  return {bytes,mime,sha256:createHash('sha256').update(bytes).digest('hex')};
}

async function fileHash(file) {
  const hash=createHash('sha256');
  for await(const chunk of file.createReadStream({start:0,autoClose:false})) hash.update(chunk);
  return hash.digest('hex');
}

function oauthStateMatches(observed, expected) {
  if(typeof observed!=='string'||observed.length!==expected.length) return false;
  const value=Buffer.from(observed);
  const secret=Buffer.from(expected);
  return value.length===secret.length&&timingSafeEqual(value,secret);
}

export function createYoutubeConnector({
  fetch: network=globalThis.fetch,
  store=windowsStore(path.resolve('data')),
  now=Date.now,
  delay=sleep,
  processingWaitMs=90000,
  pythonTransfer=runPythonYoutubeUpload,
}={}){
  let pending;
  let cachedAccess;
  let refreshJob;
  let linking=false;
  let writing=false;
  let connectionVersion=0;

  async function http(url,init={},timeout=18000){
    try{
      return await network(url,{...init,redirect:'manual',signal:AbortSignal.timeout(timeout)});
    }catch{
      throw fail('Could not reach Google. Check the connection and retry.','network_error');
    }
  }

  async function checked(response){
    const body=await response.json().catch(()=>null);
    if(response.ok&&body&&typeof body==='object')return body;
    const raw=body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? body?.error;
    const code=typeof raw==='string'&&/^[a-z0-9_]{1,80}$/i.test(raw)?raw:'google_error';
    const errors={
      invalid_grant:'Google sign-in expired or was revoked. Reconnect YouTube to continue.',
      invalid_client:'Google rejected the Desktop OAuth client. Import the correct Google Cloud JSON.',
      accessNotConfigured:'Enable YouTube Data API v3 in this credential’s Google Cloud project.',
      SERVICE_DISABLED:'Enable YouTube Data API v3 in this credential’s Google Cloud project.',
      insufficientPermissions:'YouTube permissions are incomplete. Connect again and grant the requested access.',
      quotaExceeded:'YouTube Data API quota has been reached. Retry after the project quota resets.',
      uploadLimitExceeded:'YouTube reports that this channel reached its upload limit.',
      uploadRateLimitExceeded:'YouTube reports that this channel reached its thumbnail upload limit.',
    };
    throw new YoutubeConnectorError(errors[code] || 'YouTube reported '+code+' (HTTP '+response.status+').',
      {code,status:response.status});
  }

  async function youtube(url,token,init={}){
    const response=await http(url,{...init,headers:{Authorization:'Bearer '+token,...init.headers}});
    return checked(response);
  }

  async function tokenRequest(client, choice){
    const form=new URLSearchParams({client_id:client.clientId,client_secret:client.clientSecret,...choice});
    const response=await http(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form});
    const data=await checked(response);
    if(typeof data.access_token!=='string'||/[\s\r\n]/.test(data.access_token)||!Number.isFinite(Number(data.expires_in))){
      throw fail('Google did not issue a usable access token.','invalid_token');
    }
    return data;
  }

  async function inspectChannel(token) {
    const body=await youtube(endpoint(API,'channels',{part:'snippet,statistics',mine:true,maxResults:5}),token);
    return currentChannel(body,now);
  }

  function rememberAccess(client,refreshToken,traits){
    cachedAccess={clientId:client.clientId,refreshToken,token:traits.access_token,expiresAt:now()+Number(traits.expires_in)*1000};
    return cachedAccess.token;
  }

  async function access(connection, force=false) {
    if(!connection?.refreshToken || !connection.client) throw fail('Connect Wild Calls of North America to YouTube first.','consent_required');
    if(connection.refreshExpiresAt&&connection.refreshExpiresAt<=now()) throw fail('Google sign-in expired. Reconnect YouTube to continue.','invalid_grant');
    if(!force&&cachedAccess?.clientId===connection.client.clientId&&cachedAccess.refreshToken===connection.refreshToken&&cachedAccess.expiresAt>now()+60000){
      return cachedAccess.token;
    }
    if(!refreshJob){
      const version=connectionVersion;
      refreshJob=(async()=>{
        const fresh=await tokenRequest(connection.client,{grant_type:'refresh_token',refresh_token:connection.refreshToken});
        if(version!==connectionVersion) throw fail('The saved Google connection changed. Retry with the current connection.','changed_connection');
        const refreshToken=fresh.refresh_token || connection.refreshToken;
        const refreshExpiresAt=fresh.refresh_token_expires_in ? now()+Number(fresh.refresh_token_expires_in)*1000 : connection.refreshExpiresAt;
        if(refreshToken!==connection.refreshToken||refreshExpiresAt!==connection.refreshExpiresAt){
          Object.assign(connection,{refreshToken,refreshExpiresAt});
          await store.write('connection',connection);
        }
        return rememberAccess(connection.client,refreshToken,fresh);
      })().finally(()=>{refreshJob=null;});
    }
    return refreshJob;
  }

  async function youtubeStatus({refresh=false}={}){
    const connection=await store.read('connection');
    if(!connection?.client) return {state:'setup-required',configured:false,connected:false,channel:null};
    if(!connection.refreshToken) return {state:'consent-required',configured:true,connected:false,channel:null};
    if(!refresh&&connection.channel&&connection.refreshExpiresAt>0&&connection.refreshExpiresAt<=now()){
      return {state:'consent-required',configured:true,connected:false,channel:null};
    }
    const state={state:'connected',configured:true,connected:true,channel:connection.channel};
    if(!refresh) return state;
    try{
      const version=connectionVersion;
      const token=await access(connection);
      const channel=await inspectChannel(token);
      if(version!==connectionVersion) throw fail('The Google connection changed. Refresh the channel again.','changed_connection');
      await store.write('connection',{...connection,channel});
      return {...state,channel};
    }catch(error){
      return {state:'connection-needs-attention',configured:true,connected:false,channel:null,issue:error.message,code:error.code};
    }
  }

  async function importYoutubeClient(raw){
    if(linking||writing||refreshJob) throw fail('Finish the active YouTube connection or transfer before replacing the OAuth client.','youtube_busy');
    const client=readClient(raw);
    linking=true;
    try {
      connectionVersion++;
      pending=null;
      cachedAccess=null;
      await store.write('connection',{client});
      return youtubeStatus();
    } finally {
      linking=false;
    }
  }

  async function beginYoutubeOAuth({redirectUri=YOUTUBE_CALLBACK_URL}={}){
    if(linking||writing) throw fail('Finish the active YouTube operation before connecting again.','youtube_busy');
    const callback=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/api\/youtube\/callback$/.exec(redirectUri);
    if(!callback||Number(callback[1])>65535) throw fail('The Desktop OAuth callback must use a local loopback port.','oauth_callback');
    const connection=await store.read('connection');
    if(!connection?.client) throw fail('Import the selected Google Cloud Desktop OAuth JSON first.','setup_required');
    const state=randomBytes(32).toString('base64url');
    const verifier=randomBytes(56).toString('base64url');
    const expires=now()+TOKEN_TTL;
    pending={state,verifier,expires,clientId:connection.client.clientId,redirectUri};
    const url=new URL(AUTH);
    url.search=new URLSearchParams({
      client_id:connection.client.clientId,redirect_uri:redirectUri,response_type:'code',
      scope:SCOPE,access_type:'offline',prompt:'consent select_account',state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
    });
    return {authorizationUrl:url.href,expiresAt:new Date(expires).toISOString()};
  }

  async function finishYoutubeOAuth({state,code,error}={}){
    const signIn=pending;
    if(!signIn||signIn.expires<=now()||!oauthStateMatches(state,signIn.state)){
      throw fail('This sign-in link expired or did not match the studio request. Open a fresh connection link.','oauth_state');
    }
    pending=null;
    if(error) throw fail('Google did not grant YouTube access. Existing videos and settings were untouched.','oauth_denied');
    if(typeof code!=='string'||code.length<4||code.length>2048||/[\s\r\n]/.test(code)) throw fail('Google did not return an authorization code.','oauth_code');
    if(linking||writing||refreshJob) throw fail('Finish the active YouTube operation before connecting again.','youtube_busy');
    linking=true;
    try{
      const connection=await store.read('connection');
      if(connection?.client?.clientId!==signIn.clientId) throw fail('OAuth credentials changed. Begin the connection again.','changed_connection');
      const client=connection.client;
      const traits=await tokenRequest(client,{
        grant_type:'authorization_code',code,code_verifier:signIn.verifier,redirect_uri:signIn.redirectUri,
      });
      if(!String(traits.scope??'').split(' ').includes(SCOPE)) throw fail('Grant the requested YouTube permission to finish connection.','oauth_scope');
      if(typeof traits.refresh_token!=='string'||!traits.refresh_token) throw fail('Google did not issue a persistent connection token. Sign in again.','oauth_token');
      const channel=await inspectChannel(traits.access_token);
      const refreshToken=traits.refresh_token;
      const refreshExpiresAt=traits.refresh_token_expires_in?now()+Number(traits.refresh_token_expires_in)*1000:null;
      await store.write('connection',{client,refreshToken,refreshExpiresAt,channel});
      connectionVersion++;
      rememberAccess(client,refreshToken,traits);
      return youtubeStatus();
    }finally{
      linking=false;
    }
  }

  async function videoRecord(id,token){
    const body=await youtube(endpoint(API,'videos',{part:'snippet,status,processingDetails,contentDetails',id}),token);
    const video=body.items?.[0];
    if(video&&(video.id!==id||video.snippet?.channelId!==YOUTUBE_CHANNEL_ID)){
      throw fail('The YouTube video receipt does not match Wild Calls of North America.','wrong_channel');
    }
    return video ?? null;
  }

  function rejectFailed(video){
    const phase=video.status?.uploadStatus;
    const processing=video.processingDetails?.processingStatus;
    if(['rejected','failed','deleted'].includes(phase)||['failed','terminated'].includes(processing)){
      const issue=video.status?.rejectionReason||video.status?.failureReason||video.processingDetails?.processingFailureReason||phase||processing;
      const reason=/^[A-Za-z_]+$/.test(issue)?' ('+issue+')':'';
      throw fail('YouTube could not process this video'+reason+'. Check the existing video in Studio.','processing_rejected');
    }
  }

  async function initiate(metadata,token,size) {
    const address=endpoint(UPLOAD,'videos',{uploadType:'resumable',part:'snippet,status'});
    const response=await http(address,{method:'POST',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json; charset=utf-8',
      'X-Upload-Content-Type':'video/mp4','X-Upload-Content-Length':String(size),
    },body:JSON.stringify(metadata)});
    if(!response.ok) await checked(response);
    await response.body?.cancel();
    return allowedSession(response.headers.get('location'));
  }

  async function transferWithPython(job,input,size,connection,token) {
    const request={videoFile:input.videoFile,sha256:job.sha256,size,resume:Boolean(job.hasSent),
      simulation:false,sessionUrl:allowedSession(job.sessionUrl),accessToken:token};
    try{
      return await pythonTransfer(request,input.onProgress);
    }catch(error){
      if(error.code!=='oauth_retry') throw error;
      const refreshed=await access(connection,true);
      await inspectChannel(refreshed);
      return pythonTransfer({...request,resume:true,accessToken:refreshed},input.onProgress);
    }
  }

  async function transfer(job,file,size,connection,token,onProgress){
    const url=allowedSession(job.sessionUrl);
    let statusProbe=job.hasSent;
    let offset=0;
    let interruptions=0;
    while(interruptions<5){
      let chunk;
      if(!statusProbe){
        const amount=Math.min(CHUNK,size-offset);
        if(amount>0){
          chunk=Buffer.allocUnsafe(amount);
          const read=await file.read(chunk,0,amount,offset);
          if(read.bytesRead!==amount) throw fail('The final export changed while uploading. The upload remains Private.','changed_file');
        }else statusProbe=true;
      }
      const range=statusProbe?'bytes */'+size:'bytes '+offset+'-'+(offset+chunk.length-1)+'/'+size;
      const headers=()=>({
        Authorization:'Bearer '+token,'Content-Length':String(statusProbe?0:chunk.length),
        'Content-Range':range,...(statusProbe?{}:{'Content-Type':'video/mp4'}),
      });
      let response;
      try{
        const send=()=>http(url,{method:'PUT',headers:headers(),body:statusProbe?Buffer.alloc(0):chunk},90000);
        response=await send();
        if(response.status===401){
          await response.body?.cancel();
          token=await access(connection,true);
          response=await send();
        }
      }catch(error){
        if(error.code!=='network_error') throw error;
      }
      if(!response||TRANSIENT.has(response.status)){
        await response?.body?.cancel();
        statusProbe=true;
        interruptions++;
        await delay(350*2**interruptions);
        continue;
      }
      if(response.status===404||response.status===410){
        await response.body?.cancel();
        throw fail('The resumable session expired. Check Studio for the exact upload before retrying to prevent a duplicate.','upload_session_expired');
      }
      if(response.status===308){
        const ack=response.headers.get('range');
        await response.body?.cancel();
        if(job.hasSent){
          throw fail('A previous attempt left an incomplete YouTube transfer. Inspect Studio before attempting another transfer.','incomplete_existing_upload');
        }
        const matched=ack?.match(/^bytes=0-(\d+)$/i);
        const next=matched?Number(matched[1])+1:0;
        if(!Number.isSafeInteger(next)||next>size||(ack&&!matched)){
          throw fail('The upload server returned an invalid byte position.','upload_range');
        }
        interruptions=(next===offset&&!statusProbe)||next===size?interruptions+1:0;
        offset=next;
        statusProbe=offset>=size;
        onProgress?.({phase:'uploading',bytesSent:offset,totalBytes:size});
        if(statusProbe) await delay(800);
        continue;
      }
      const receipt=await checked(response);
      if(!VIDEO_ID.test(receipt.id??'')||receipt.snippet?.channelId!==YOUTUBE_CHANNEL_ID){
        throw fail('The upload returned no verifiable video ID for Wild Calls of North America. Check Studio before retrying.','unconfirmed_upload');
      }
      return receipt;
    }
    throw fail('YouTube did not confirm the upload. Check its saved status before creating another transfer.','upload_interrupted');
  }

  function publicReceipt(video,job,footer={}){
    const privacy=video.status?.privacyStatus;
    const publishAt=video.status?.publishAt??null;
    const publicTime=privacy==='public'?Date.parse(video.snippet?.publishedAt):NaN;
    return {
      videoId:video.id,id:video.id,projectId:job.projectId,channelId:YOUTUBE_CHANNEL_ID,title:video.snippet?.title,
      sha256:job.sha256,visibility:publishAt&&privacy==='private'?'scheduled':privacy,
      privacyStatus:privacy,publishAt,visibilityConfirmed:['private','unlisted','public'].includes(privacy),
      ...(Number.isFinite(publicTime)?{publishedAt:new Date(publicTime).toISOString()}:{}),
      url:'https://www.youtube.com/watch?v='+video.id,studioUrl:'https://studio.youtube.com/video/'+video.id+'/edit',
      uploadStatus:video.status?.uploadStatus??null,processingStatus:video.processingDetails?.processingStatus??null,
      thumbnailSaved:video.contentDetails?.hasCustomThumbnail===true,thumbnailSha256:job.thumbnailSha256??null,
      copyrightChecks:'open-studio',verifiedAt:new Date(now()).toISOString(),...footer,
    };
  }

  function processingComplete(video,isShort){
    const processing=video.processingDetails?.processingStatus;
    return processing==='succeeded'||(!isShort&&!processing&&video.status?.uploadStatus==='processed');
  }

  async function readYoutubeUpload({projectId,receipt,format}={}){
    const sha256=receipt?.sha256;
    if(!projectId||!SHA256.test(sha256??'')||!VIDEO_ID.test(receipt?.videoId??'')||receipt.channelId!==YOUTUBE_CHANNEL_ID){
      throw fail('This project has no verifiable YouTube receipt.','missing_upload_receipt');
    }
    const uploads=uploadRegistry((await store.read('uploads'))??{});
    const job=savedUpload(uploads,sha256);
    if(job?.projectId!==projectId||job.videoId!==receipt.videoId||job.channelId!==YOUTUBE_CHANNEL_ID){
      throw fail('The receipt does not match this project’s saved YouTube upload. Open the video in Studio.','missing_upload_receipt');
    }
    const version=connectionVersion;
    const token=await access(await store.read('connection'));
    await inspectChannel(token);
    const video=await videoRecord(receipt.videoId,token);
    if(version!==connectionVersion) throw fail('The Google connection changed. Refresh the video again.','changed_connection');
    if(!video) throw fail('YouTube did not return the saved video. Open Studio to check whether it is still available.','missing_upload_receipt');
    rejectFailed(video);
    const refreshed=publicReceipt(video,job,{pendingProcessing:!processingComplete(video,format==='short')});
    if(!refreshed.thumbnailSaved&&receipt.thumbnailIssue) refreshed.thumbnailIssue=receipt.thumbnailIssue;
    if(refreshed.visibility===receipt.visibility&&receipt.releaseIssue) refreshed.releaseIssue=receipt.releaseIssue;
    return refreshed;
  }

  async function waitForVideo(id,token,onProgress,isShort){
    const deadline=now()+processingWaitMs;
    let video;
    do{
      video=await videoRecord(id,token);
      if(video){
        rejectFailed(video);
        if(processingComplete(video,isShort))return {video,complete:true};
      }
      onProgress?.({phase:'processing',videoId:id});
      if(now()<deadline) await delay(Math.min(2900,deadline-now()));
    }while(now()<deadline);
    return {video,complete:false};
  }

  async function saveThumbnail(videoId,token,thumbnail){
    const response=await http(endpoint(UPLOAD,'thumbnails/set',{videoId,uploadType:'media'}),{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':thumbnail.mime,'Content-Length':String(thumbnail.bytes.length)},
      body:thumbnail.bytes,
    });
    const result=await checked(response);
    if(!Array.isArray(result.items)||!result.items.length) throw fail('YouTube did not return a custom thumbnail receipt.','thumbnail_unconfirmed');
  }

  function uploadedMetadataMatches(video,metadata) {
    return video.snippet?.title===metadata.snippet.title &&
      video.status?.selfDeclaredMadeForKids===metadata.status.selfDeclaredMadeForKids;
  }

  async function setVisibility(video,meta,release,token){
    if(release.publishAt&&Date.parse(release.publishAt)<now()+15000){
      throw fail('The scheduled time is too close or passed during processing. This upload remains Private.','schedule_elapsed');
    }
    const status={...meta.status,privacyStatus:release.privacyStatus};
    if(release.publishAt) status.publishAt=release.publishAt;
    const response=await youtube(endpoint(API,'videos',{part:'status'}),token,{
      method:'PUT',headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify({id:video.id,status}),
    });
    if(response.id!==video.id) throw fail('YouTube did not confirm the visibility write for this video.','visibility_unconfirmed');
    const echoedDisclosure=response.status?.containsSyntheticMedia;
    if(typeof echoedDisclosure==='boolean'&&echoedDisclosure!==status.containsSyntheticMedia){
      throw fail('YouTube returned a different synthetic media setting after the visibility write. Check both settings in Studio.',
        'disclosure_unconfirmed');
    }
    return videoRecord(video.id,token);
  }

  async function uploadYoutube(input={}){
    if(writing||linking) throw fail('Finish the active YouTube transfer or connection before starting another.','youtube_busy');
    const sha256=typeof input.sha256==='string'?input.sha256.toLowerCase():'';
    if(!SHA256.test(sha256)||typeof input.videoFile!=='string'||!input.projectId){
      throw fail('Pick an exact completed export with a SHA-256 receipt.','invalid_export');
    }
    const release=normalizeRelease(input,now);
    const autonomous=input.transport==='python';
    if(autonomous) autonomousPrivate(input,release);
    const metadata=metadataFor(input);
    const metadataDigest=createHash('sha256').update(JSON.stringify(metadata)).digest('hex');
    writing=true;
    let file;
    try{
      const connection=await store.read('connection');
      const token=await access(connection);
      await inspectChannel(token);
      file=await open(/*turbopackIgnore: true*/ input.videoFile,'r');
      const data=await file.stat();
      const header=Buffer.alloc(12);
      await file.read(header,0,header.length,0);
      if(!data.isFile()||data.size<32||!header.subarray(4,8).equals(MP4_MAGIC)||await fileHash(file)!==sha256){
        throw fail('The exported MP4 does not match its render receipt.','changed_file');
      }
      const thumbnail=await imageFor(input.thumbnailFile);
      const queue=uploadRegistry((await store.read('uploads'))??{});
      let job=savedUpload(queue,sha256);
      const persist=()=>store.write('uploads',{...queue,[sha256]:job});
      if(input.existingVideoId&&(job?.videoId!==input.existingVideoId||job.projectId!==input.projectId)){
        throw fail('The existing video could not be matched to the saved transfer. Open it in Studio instead of retrying the upload.','missing_upload_receipt');
      }
      if(job&&(job.title!==metadata.snippet.title||job.channelId!==YOUTUBE_CHANNEL_ID||job.size!==data.size)){
        throw fail('This exact file already has an upload identity. Review its existing video in Studio.','existing_upload');
      }
      if(job?.metadataDigest && job.metadataDigest!==metadataDigest){
        throw fail('Keep the exact metadata of the saved upload when retrying this file.','existing_upload');
      }
      if(job&&!job.videoId&&!job.metadataDigest){
        throw fail('This interrupted upload predates exact metadata records. Check the existing transfer in Studio before sending another copy.','legacy_upload_state');
      }
      if(autonomous&&job&&(job.projectId!==input.projectId||(!job.videoId&&job.transferEngine!=='python'))){
        throw fail('This file has a different saved upload job. Review it in Studio.','existing_upload');
      }
      if(!job){
        const sessionUrl=await initiate(metadata,token,data.size);
        job={projectId:input.projectId,sha256,title:metadata.snippet.title,channelId:YOUTUBE_CHANNEL_ID,size:data.size,sessionUrl,
          metadataDigest,selfDeclaredMadeForKids:metadata.status.selfDeclaredMadeForKids,containsSyntheticMedia:metadata.status.containsSyntheticMedia};
        if(autonomous) job.transferEngine='python';
        await persist();
      }
      if(job.selfDeclaredMadeForKids!==metadata.status.selfDeclaredMadeForKids||job.containsSyntheticMedia!==metadata.status.containsSyntheticMedia){
        throw fail('This exact file is linked to a different saved audience or disclosure selection. Review its existing video in Studio.','existing_upload');
      }
      if(!job.videoId){
        const currentFile=await file.stat();
        if(currentFile.size!==data.size||currentFile.mtimeMs!==data.mtimeMs) throw fail('The final export changed before transfer.','changed_file');
        const starting={...job};
        job.hasSent=true;
        await persist();
        const result=autonomous
          ? await transferWithPython(starting,input,data.size,connection,token)
          : await transfer(starting,file,data.size,connection,token,input.onProgress);
        if(!VIDEO_ID.test(result?.id??'')||result.snippet?.channelId!==YOUTUBE_CHANNEL_ID){
          throw fail('The upload returned no verifiable video ID for this channel. Check Studio before retrying.','unconfirmed_upload');
        }
        job.videoId=result.id;
        if(typeof result.status?.containsSyntheticMedia==='boolean') job.disclosureEcho=result.status.containsSyntheticMedia;
        delete job.sessionUrl;
        await persist();
      }
      const activeToken=await access(connection);
      const ready=await waitForVideo(job.videoId,activeToken,input.onProgress,input.format==='short');
      if(!ready.video){
        return {videoId:job.videoId,id:job.videoId,studioUrl:'https://studio.youtube.com/video/'+job.videoId+'/edit',
          projectId:job.projectId,channelId:YOUTUBE_CHANNEL_ID,sha256,title:job.title,pendingProcessing:true,visibilityConfirmed:false};
      }
      let video=ready.video;
      if(!uploadedMetadataMatches(video,metadata)){
        throw fail('YouTube’s saved title or audience setting differs from the requested exact export. Open the existing video in Studio.','metadata_unconfirmed');
      }
      if(typeof job.disclosureEcho==='boolean'&&job.disclosureEcho!==metadata.status.containsSyntheticMedia){
        return publicReceipt(video,job,{releaseIssue:'YouTube echoed a different synthetic media setting. Review this video in Studio.'});
      }
      if(!ready.complete) return publicReceipt(video,job,{pendingProcessing:true});
      if(video.status?.privacyStatus!=='private'||video.status?.publishAt){
        const existing=publicReceipt(video,job);
        if(existing.visibility===release.visibility&&(!release.publishAt||existing.publishAt&&Date.parse(existing.publishAt)===Date.parse(release.publishAt))) return existing;
        return {...existing,existingRelease:true};
      }
      if(thumbnail&&(job.thumbnailSha256!==thumbnail.sha256||video.contentDetails?.hasCustomThumbnail!==true)){
        if(job.thumbnailAttempt){
          return publicReceipt(video,job,{thumbnailIssue:job.thumbnailAttempt.issue||
            'A custom thumbnail submission is already recorded. Check the existing video in Studio.'});
        }
        if(video.contentDetails?.hasCustomThumbnail===true){
          return publicReceipt(video,job,{thumbnailIssue:'The existing video already has a custom thumbnail. Check its exact image in Studio.'});
        }
        job.thumbnailAttempt={sha256:thumbnail.sha256,at:new Date(now()).toISOString()};
        await persist();
        try{
          await saveThumbnail(video.id,activeToken,thumbnail);
          job.thumbnailSha256=thumbnail.sha256;
          await persist();
          video=await videoRecord(video.id,activeToken)??video;
        }catch(error){
          job.thumbnailAttempt.issue=error.message;
          await persist();
          return publicReceipt(video,job,{thumbnailIssue:error.message});
        }
      }
      if(release.visibility==='private')return publicReceipt(video,job);
      if(thumbnail&&video.contentDetails?.hasCustomThumbnail!==true){
        return publicReceipt(video,job,{thumbnailIssue:'YouTube accepted the thumbnail. Its saved state has not appeared yet.'});
      }
      const currentFile=await file.stat();
      if(currentFile.size!==data.size||currentFile.mtimeMs!==data.mtimeMs||await fileHash(file)!==sha256){
        return publicReceipt(video,job,{releaseIssue:'The final export changed during transfer. The existing upload remains Private.'});
      }
      try{
        const saved=await setVisibility(video,metadata,release,activeToken);
        if(!saved||saved.status?.privacyStatus!==release.privacyStatus||
          (release.publishAt&&Date.parse(saved.status?.publishAt)!==Date.parse(release.publishAt))){
          return publicReceipt(saved??video,job,{visibilityConfirmed:false,releaseIssue:'YouTube has not confirmed the selected visibility.'});
        }
        return publicReceipt(saved,job,{visibilityConfirmed:true});
      }catch(error){
        return publicReceipt(video,job,{visibilityConfirmed:false,releaseIssue:error.message});
      }
    }finally{
      if(file) await file.close().catch(()=>{});
      writing=false;
    }
  }

  async function dryRunYoutubeUpload(input={}){
    autonomousPrivate(input,normalizeRelease(input,now));
    metadataFor(input);
    const sha256=typeof input.sha256==='string'?input.sha256.toLowerCase():'';
    if(!SHA256.test(sha256)||typeof input.videoFile!=='string'||!input.projectId){
      throw fail('Pick an exact completed export with a SHA-256 receipt.','invalid_export');
    }
    await imageFor(input.thumbnailFile);
    const data=await stat(/*turbopackIgnore: true*/ input.videoFile);
    const receipt=await pythonTransfer({videoFile:input.videoFile,sha256,size:data.size,resume:false,
      simulation:true,sessionUrl:null,accessToken:null},input.onProgress);
    if(receipt?.simulation!==true||receipt.sha256!==sha256||receipt.visibility!=='private'||!(receipt.probes>0)){
      throw fail('The upload simulation did not return a matching Private receipt.','python_upload_failed');
    }
    return {simulation:true,sha256,visibility:'private',transport:'python',probes:receipt.probes};
  }

  return {youtubeStatus,importYoutubeClient,beginYoutubeOAuth,finishYoutubeOAuth,uploadYoutube,readYoutubeUpload,dryRunYoutubeUpload};
}

const connector=globalThis[Symbol.for('western-wildlife.youtube-connector')]??=createYoutubeConnector();
export const {youtubeStatus,importYoutubeClient,beginYoutubeOAuth,finishYoutubeOAuth,uploadYoutube,readYoutubeUpload,dryRunYoutubeUpload}=connector;

