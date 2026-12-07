import {createHash, createHmac, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, realpath, rename, rm, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {streamStudioFile} from './media-protocol.mjs';
import {maximumVideoBriefLength,normalizeVideoBrief} from '../src/lib/video-brief.mjs';

const loopback='127.0.0.1';
const pairAge=5*60_000;
const sessionAge=30*24*60*60_000;
const ticketAge=45*60_000;
const maximumGuesses=5;
const maximumBody=4096;
// JSON may escape a single code unit as six ASCII bytes. Leave room for the request envelope.
const maximumProjectBody=6*maximumVideoBriefLength+1024;
const maximumRequests=128;
const requestAge=24*60*60_000;
const shaPattern=/^[0-9a-f]{64}$/;
const uuidPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hostPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net:8443$/;
const productionModes=new Set(['auto','wildlife_youtube','universal_studio','kids_story']);
const staticFiles=new Map([['/',{filename:'index.html',type:'text/html; charset=utf-8'}]]);
for(const [filename,type] of [
  ['app.mjs','text/javascript; charset=utf-8'], ['styles.css','text/css; charset=utf-8'],
  ['manifest.webmanifest','application/manifest+json'], ['icon-192.png','image/png'],
  ['icon-512.png','image/png'], ['apple-touch-icon.png','image/png'],
]) staticFiles.set('/'+filename,{filename,type});

const headers={
  'cache-control':'private, no-store',
  'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy':'same-origin',
  'referrer-policy':'no-referrer',
  'x-content-type-options':'nosniff',
  'x-frame-options':'DENY',
  'permissions-policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const projectMessages={
  new:'Waiting for the Windows app', queued:'Waiting in the Windows render queue',
  preparing:'Preparing the project and media', ready:'Ready to render on Windows',
  rendering:'Rendering and checking the video', swapping:'Updating project media',
  finished:'Video ready on the Windows PC', failed:'This job needs attention in the Windows app',
  interrupted:'This job was interrupted. Open the Windows app to resume it.',
};

class PhoneError extends Error {
  constructor(status,message) {
    super(message);
    this.status=status;
  }
}

const hash=value=>createHash('sha256').update(value).digest('hex');
const safeEquals=(one,two)=>one.length===two.length&&timingSafeEqual(Buffer.from(one),Buffer.from(two));
const json=(data,status=200)=>Response.json(data,{status});
const missing=()=>{throw new PhoneError(404,'This page is unavailable.');};

async function loadSession(file,binding) {
  try {
    if((await stat(file)).size>4096) return null;
    const record=JSON.parse(await readFile(file,'utf8'));
    if(record?.binding!==binding||!shaPattern.test(record.digest??'')||
      !Number.isSafeInteger(record.expiresAt)||record.expiresAt<=Date.now()||record.expiresAt>Date.now()+sessionAge) return null;
    return record;
  } catch(error) {
    if(error.code==='ENOENT'||error instanceof SyntaxError) return null;
    throw error;
  }
}

async function saveSession(file,record) {
  const temporary=file+'.'+randomBytes(12).toString('hex')+'.tmp';
  try {
    await writeFile(temporary,JSON.stringify(record)+'\n',{flag:'wx',mode:0o600});
    await rename(temporary,file);
  } finally {
    await rm(temporary,{force:true});
  }
}

async function readJsonBody(req,fields,limit=maximumBody) {
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'')) {
    throw new PhoneError(415,'Send the request as JSON.');
  }
  if(Number(req.headers['content-length']??0)>limit) {
    req.resume();
    throw new PhoneError(413,'This request is too large.');
  }
  const chunks=[];
  let length=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})) {
    length+=chunk.length;
    if(length>limit) {
      req.resume();
      throw new PhoneError(413,'This request is too large.');
    }
    chunks.push(chunk);
  }
  let value;
  try {value=JSON.parse(Buffer.concat(chunks,length).toString('utf8'));}
  catch {throw new PhoneError(400,'This request could not be read.');}
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).length!==fields.length||!fields.every(field=>Object.hasOwn(value,field))) {
    throw new PhoneError(400,'This request contains unsupported options.');
  }
  return value;
}

function videoIdentity(project) {
  return project?.status==='finished'&&project.mediaQa?.passed===true&&
    shaPattern.test(project.export?.sha256??'')&&project.mediaQa.sha256===project.export.sha256?
    project.export.sha256:null;
}

function phoneProject(project) {
  if(!uuidPattern.test(project?.id??'')) return null;
  const title=[project.seo?.title,project.title,project.subject,project.primarySubject]
    .find(value=>typeof value==='string'&&value.trim());
  const status=Object.hasOwn(projectMessages,project.status)?project.status:'failed';
  const videoSha=videoIdentity(project);
  return {
    id:project.id,title:title?.trim().slice(0,160)??'Untitled project',
    productionMode:productionModes.has(project.productionMode)?project.productionMode:'auto',status,
    progress:Number.isFinite(project.progress)?Math.min(100,Math.max(0,Math.round(project.progress))):0,
    message:projectMessages[status],
    durationSeconds:Number.isFinite(project.durationSeconds)&&project.durationSeconds>0?project.durationSeconds:0,
    ...(videoSha?{videoSha}:{}),format:project.format==='short'?'short':'long',
  };
}

function fileIdentity(info) {
  return [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join(':');
}

async function verifiedVideoFile(file,sha,cache) {
  if(typeof file!=='string'||!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.mp4') return null;
  const target=await realpath(file);
  const info=await stat(target,{bigint:true});
  if(!info.isFile()||info.size<=0n) return null;
  const identity=fileIdentity(info);
  const previous=cache.get(target);
  if(previous?.sha===sha&&previous.identity===identity) return await previous.check?target:null;
  const check=(async()=>{
    const digest=createHash('sha256');
    for await(const chunk of createReadStream(target)) digest.update(chunk);
    const current=await stat(target,{bigint:true});
    return identity===fileIdentity(current)&&digest.digest('hex')===sha;
  })();
  if(cache.size>=32) cache.delete(cache.keys().next().value);
  cache.set(target,{sha,identity,check});
  try {return await check?target:null;}
  catch(error) {
    if(cache.get(target)?.check===check) cache.delete(target);
    throw error;
  }
}

async function respond(req,res,response) {
  res.writeHead(response.status,{...Object.fromEntries(response.headers),...headers});
  if(req.method==='HEAD'||!response.body) {res.end();return;}
  await pipeline(Readable.fromWeb(response.body),res);
}

export async function startPhoneBridge({ui,requestWorker,host,ownerLogin,sessionFile,port=3499}) {
  if(typeof host!=='string'||!hostPattern.test(host)||host.length>253) throw new Error('An exact Tailscale HTTPS hostname on port 8443 is required.');
  if(typeof ownerLogin!=='string'||!/^\S{1,254}$/.test(ownerLogin)) throw new Error('A Tailscale owner identity is required.');
  if(typeof sessionFile!=='string'||!path.isAbsolute(sessionFile)||typeof requestWorker!=='function') {
    throw new Error('Phone access requires a Windows Studio worker and local session file.');
  }
  if(!Number.isInteger(port)||port<0||port>65535) throw new Error('The phone access port is invalid.');
  const origin='https://'+host;
  const uiRoot=await realpath(ui);
  await mkdir(path.dirname(sessionFile),{recursive:true});
  const binding=hash(host+'\0'+ownerLogin);
  const ticketKey=randomBytes(32);
  let session=await loadSession(sessionFile,binding);
  let pairing=null;
  let revision=0;
  let writes=Promise.resolve();
  let closed=false;
  const requests=new Map();
  const videoChecks=new Map();

  function persist(record) {
    const next=writes.then(()=>saveSession(sessionFile,record));
    writes=next.catch(()=>{});
    return next;
  }

  function authenticated(req) {
    const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization??'')?.[1];
    return Boolean(token&&session&&session.expiresAt>Date.now()&&safeEquals(hash(token),session.digest));
  }

  async function revoke() {
    pairing=null;
    session=null;
    revision++;
    await persist(null);
  }

  async function redeem(req) {
    const {code}=await readJsonBody(req,['code']);
    if(typeof code!=='string'||!/^\d{8}$/.test(code)) throw new PhoneError(400,'Enter the eight-digit code shown on the PC.');
    if(!pairing||pairing.expiresAt<=Date.now()||pairing.guesses>=maximumGuesses) {
      pairing=null;
      throw new PhoneError(409,'Ask the Windows app for a new pairing code.');
    }
    if(!safeEquals(hash(code),pairing.digest)) {
      pairing.guesses++;
      throw new PhoneError(401,'The pairing code did not match.');
    }
    pairing=null;
    const current=++revision;
    const token=randomBytes(32).toString('base64url');
    const record={binding,digest:hash(token),expiresAt:Date.now()+sessionAge};
    await persist(record);
    if(revision!==current||closed) throw new PhoneError(409,'Pairing changed. Request a new code on the PC.');
    session=record;
    return json({paired:true,token});
  }

  async function studioList() {
    try {
      const result=await requestWorker('GET','studio');
      if(Array.isArray(result?.projects)) return result.projects;
    } catch { /* Do not return local worker details over the phone connection. */ }
    throw new PhoneError(503,'The Windows Studio worker is unavailable. Open Studio on the PC.');
  }

  async function requestProject(req) {
    const body=await readJsonBody(req,['prompt','productionMode','requestId'],maximumProjectBody);
    let prompt;
    try {prompt=normalizeVideoBrief(body.prompt);}
    catch(error) {throw new PhoneError(400,error.message);}
    if(!productionModes.has(body.productionMode)||
      typeof body.requestId!=='string'||!uuidPattern.test(body.requestId)) {
      throw new PhoneError(400,'Choose a supported mode and send a valid job request.');
    }
    const fingerprint=hash(JSON.stringify([prompt,body.productionMode]));
    const prior=requests.get(body.requestId);
    if(prior&&prior.until>Date.now()) {
      if(prior.fingerprint!==fingerprint) throw new PhoneError(409,'This job request was already used for a different prompt.');
      return json({project:await prior.task},202);
    }
    for(const [key,entry] of requests) if(entry.until<=Date.now()) requests.delete(key);
    if(requests.size>=maximumRequests) {
      const evict=[...requests].find(([,entry])=>entry.done);
      if(!evict) throw new PhoneError(429,'The Windows app is busy. Try again after it accepts the queued jobs.');
      requests.delete(evict[0]);
    }
    const request={fingerprint,until:Date.now()+requestAge,done:false};
    request.task=(async()=>{
      try {
        const item=await requestWorker('POST','projects',{prompt,productionMode:body.productionMode,
          renderAfterPrepare:true,openOutput:false});
        const project=phoneProject(item);
        if(project) return project;
      } catch { /* Provider and filesystem errors stay in the Windows app. */ }
      throw new PhoneError(422,'The Windows app could not start this job. Check the prompt and the PC for details.');
    })().finally(()=>{request.done=true;});
    requests.set(body.requestId,request);
    return json({project:await request.task},202);
  }

  async function requireCurrentVideo(id,sha) {
    const project=(await studioList()).find(item=>item.id===id);
    if(sha!==videoIdentity(project)) missing();
  }

  function mediaSignature(id,sha,kind,expiresAt) {
    return createHmac('sha256',ticketKey).update(JSON.stringify([session.digest,id,sha,kind,expiresAt])).digest('base64url');
  }

  async function issueTicket(req,id) {
    if(!authenticated(req)) throw new PhoneError(401,'Pair this phone with Western Wildlife Studio on the PC.');
    const {sha}=await readJsonBody(req,['sha']);
    if(typeof sha!=='string'||!shaPattern.test(sha)) throw new PhoneError(400,'Select a current video export.');
    await requireCurrentVideo(id,sha);
    if(!authenticated(req)) throw new PhoneError(401,'The phone session changed. Pair it with the PC again.');
    const expiresAt=Math.min(session.expiresAt,Date.now()+ticketAge);
    const url=kind=>'/api/projects/'+id+'/'+kind+'?sha='+sha+'&ticket='+expiresAt+'.'+mediaSignature(id,sha,kind,expiresAt);
    return json({playbackUrl:url('playback'),downloadUrl:url('download'),expiresAt:new Date(expiresAt).toISOString()});
  }

  function ticketMatches(ticket,id,sha,kind) {
    const parts=/^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(ticket??'');
    if(!parts||!session) return false;
    const now=Date.now();
    const expiresAt=Number(parts[1]);
    if(expiresAt<=now||expiresAt>now+ticketAge||expiresAt>session.expiresAt) return false;
    return safeEquals(parts[2],mediaSignature(id,sha,kind,expiresAt));
  }

  async function projectMedia(req,url,id,kind) {
    if([...url.searchParams].length!==2||url.searchParams.getAll('sha').length!==1||
      url.searchParams.getAll('ticket').length!==1) missing();
    const sha=url.searchParams.get('sha');
    const ticket=url.searchParams.get('ticket');
    if(!shaPattern.test(sha)) missing();
    const forbidden=()=>{throw new PhoneError(401,'Open the video again from the paired phone app.');};
    if(!ticketMatches(ticket,id,sha,kind)) forbidden();
    await requireCurrentVideo(id,sha);
    let verified;
    try {
      const route='projects/'+id+(kind==='download'?'/download/video':'/playback');
      const {file}=await requestWorker('file',route,{sha});
      verified=await verifiedVideoFile(file,sha,videoChecks);
    } catch { /* Exact output no longer matches or is unavailable. */ }
    if(!ticketMatches(ticket,id,sha,kind)) forbidden();
    if(!verified) missing();
    return streamStudioFile({method:req.method,headers:new Headers(req.headers)},verified,
      {type:'video/mp4',attachment:kind==='download'});
  }

  async function route(req) {
    if(req.socket.remoteAddress!==loopback||req.headers.host!==host||req.headers['x-forwarded-host']!==host||
      req.headers['x-forwarded-proto']!=='https'||req.headers['tailscale-user-login']!==ownerLogin||
      req.headers['tailscale-funnel-request']!==undefined) {
      throw new PhoneError(403,'Open this address through the owner’s Tailscale connection.');
    }
    if(!['GET','HEAD','POST'].includes(req.method)) throw new PhoneError(405,'This request method is unavailable.');
    if(req.method==='POST'&&(req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')) {
      throw new PhoneError(403,'Open the phone app before sending a request.');
    }
    if(!/^\/(?!\/)[a-z0-9._/-]*(?:\?[a-z0-9.=_&%-]*)?$/i.test(req.url??'')||
      /(?:^|\/)\.{1,2}(?:\/|\?|$)/.test(req.url)) missing();
    const url=new URL(req.url,origin);
    const pathname=url.pathname;
    if(req.method!=='POST'&&staticFiles.has(pathname)&&!url.search) {
      const {filename,type}=staticFiles.get(pathname);
      try {
        const file=await realpath(path.join(uiRoot,filename));
        if(path.dirname(file)===uiRoot) return await streamStudioFile({method:req.method,headers:new Headers()},file,{type});
      } catch { /* The packaged shell is unavailable. */ }
      missing();
    }
    if(req.method==='GET'&&pathname==='/api/session'&&!url.search) return json({paired:authenticated(req)});
    if(req.method==='POST'&&pathname==='/api/pair'&&!url.search) return redeem(req);
    if(req.method==='POST'&&pathname==='/api/logout'&&!url.search) {
      await readJsonBody(req,[]);
      if(authenticated(req)) await revoke();
      return json({paired:false});
    }
    const media=pathname.match(/^\/api\/projects\/([0-9a-f-]{36})\/(playback|download|media-ticket)$/);
    if(media&&uuidPattern.test(media[1])) {
      if(media[2]==='media-ticket'&&req.method==='POST'&&!url.search) return issueTicket(req,media[1]);
      if(media[2]!=='media-ticket'&&req.method!=='POST') return projectMedia(req,url,media[1],media[2]);
      missing();
    }
    if(pathname!=='/api/projects'||url.search) missing();
    if(!authenticated(req)) throw new PhoneError(401,'Pair this phone with Western Wildlife Studio on the PC.');
    if(req.method==='GET') return json({projects:(await studioList()).map(phoneProject).filter(Boolean)});
    if(req.method==='POST') return requestProject(req);
    throw new PhoneError(405,'This request method is unavailable.');
  }

  const server=createServer({maxHeaderSize:8192,requestTimeout:15_000,headersTimeout:10_000},async(req,res)=>{
    let response;
    try {response=await route(req);}
    catch(error) {
      response=error instanceof PhoneError?json({error:error.message},error.status):
        json({error:'The Windows app could not complete this request.'},500);
    }
    try {await respond(req,res,response);}
    catch {res.destroy();}
  });
  server.maxHeadersCount=48;
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen({host:loopback,port,exclusive:true},()=>{
      server.off('error',reject);
      resolve();
    });
  });
  const listeningPort=server.address().port;
  return {
    pair(){
      if(closed) throw new Error('Enable phone access before pairing.');
      const code=randomInt(100_000_000).toString().padStart(8,'0');
      pairing={digest:hash(code),expiresAt:Date.now()+pairAge,guesses:0};
      return {code,expiresAt:new Date(pairing.expiresAt).toISOString()};
    },
    revoke,
    status(){
      return {listening:server.listening,port:listeningPort,url:origin+'/',
        paired:Boolean(session&&session.expiresAt>Date.now()),
        pairingExpiresAt:pairing?.expiresAt>Date.now()&&pairing.guesses<maximumGuesses?new Date(pairing.expiresAt).toISOString():null};
    },
    async close(){
      if(closed) return;
      closed=true;
      pairing=null;
      await new Promise((resolve,reject)=>{
        server.close(error=>error?reject(error):resolve());
        server.closeAllConnections();
      });
      await writes;
    },
  };
}
