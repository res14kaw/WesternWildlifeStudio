import {stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createProject,enhance,projectAction,projectDownload,refreshYoutubeUpload,startYoutubeUpload,studioSnapshot,trends,updateSettings,vaultSnapshot,checkProviderVault} from '../../../lib/studio.mjs';
import {beginYoutubeOAuth,finishYoutubeOAuth,importYoutubeClient,youtubeStatus} from '../../../lib/youtube.mjs';
import {watchForYoutubeDesktopExport,youtubeSetupStatus} from '../../../lib/youtube-setup.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const title = 'Western Wildlife Studio';
const origins = new Set(['http://localhost:3456','http://127.0.0.1:3456','http://[::1]:3456']);
const hosts = new Set(['localhost:3456','127.0.0.1:3456','[::1]:3456']);
const types = {jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', avif:'image/avif', m4a:'audio/mp4', wav:'audio/wav', flac:'audio/flac', mp3:'audio/mpeg', ogg:'audio/ogg', opus:'audio/ogg', ogv:'video/ogg', mp4:'video/mp4', webm:'video/webm'};
const json = (object, status = 200) => Response.json(object,{status,headers:{'Cache-Control':'no-store'}});

async function mediaResponse(request,file,options) {
  const info=await stat(file).catch(()=>null);
  if (!info?.isFile() || !info.size) return new Response(null,{status:404});
  const {size}=info;
  const headers = new Headers({'Accept-Ranges':'bytes',...options});
  const range = request.headers.get('range');
  const stream = (options) => request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file,options));
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match ? (match[1] ? Number(match[1]) : Math.max(0,size - Number(match[2]))) : size;
    const end = match?.[1] && match[2] ? Math.min(size - 1,Number(match[2])) : size - 1;
    if (!match || !match[1] && !match[2] || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start < 0 || start >= size) {
      headers.set('Content-Range','bytes */' + size);
      return new Response(null,{status:416,headers});
    }
    headers.set('Content-Range','bytes ' + start + '-' + end + '/' + size);
    headers.set('Content-Length',String(end - start + 1));
    return new Response(stream({start,end}),{status:206,headers});
  }
  headers.set('Content-Length',String(size));
  return new Response(stream(),{headers});
}

async function assetResponse(request, segments) {
  const filename = segments.at(-1) || '';
  const type = types[filename.split('.').at(-1).toLowerCase()];
  if (!type || !segments.every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part))) return new Response(null,{status:404});
  const file = path.join(process.cwd(),'public/cache',...segments);
  return mediaResponse(request,file,{'Content-Type':type,'Access-Control-Allow-Origin':'*','Cache-Control':'public,max-age=86400'});
}

async function oauthCallback(request) {
  const query=new URL(request.url).searchParams;
  let result='Google sign-in did not complete. Return to Western Wildlife Studio to reconnect.';
  let status=400;
  try{
    await finishYoutubeOAuth({state:query.get('state'),code:query.get('code'),error:query.get('error')});
    status=200;
    result='Wild Calls of North America is connected. You can close this tab and return to Western Wildlife Studio.';
  }catch(error){
    if(typeof error?.message==='string') result=error.message;
  }
  return new Response(result,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}

export async function GET(request, context) {
  if (!hosts.has(request.headers.get('host'))) return json({error:'This studio is local to this computer.'},403);
  const {segments = []} = await context.params;
  if (segments[0] === 'media') return assetResponse(request,segments.slice(1));
  if (segments.join('/') === 'health') return json({app:title,status:'ready'});
  if (request.method==='GET' && segments.join('/')==='youtube/callback') return oauthCallback(request);
  if (segments.join('/')==='youtube/status') return json({...await youtubeStatus(),...youtubeSetupStatus()});
  if (segments.join('/')==='vault') return json(vaultSnapshot());
  if (segments.join('/') === 'studio') return json(studioSnapshot());
  if (segments.join('/') === 'trends') return json(await trends());
  if (segments[0]==='projects' && segments[2]==='playback' && segments.length===3) {
    try {
      return await mediaResponse(request,projectDownload(segments[1],'video'),
        {'Content-Type':'video/mp4','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'});
    }catch{return json({error:'The exact rendered video is unavailable.'},404);}
  }
  if (segments[0]==='projects' && segments[2]==='download' && segments.length===4) {
    try {
      const file=projectDownload(segments[1],segments[3]);
      const type=types[path.extname(file).slice(1).toLowerCase()] ?? (file.endsWith('.json')?'application/json':'text/plain; charset=utf-8');
      const info=await stat(file);
      return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(file)),{headers:{
        'Content-Type':type,'Content-Length':String(info.size),'Cache-Control':'private,no-store',
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(path.basename(file)),
      }});
    }catch{return json({error:'The requested output is unavailable.'},404);}
  }
  return json({error:'Unknown studio endpoint.'},404);
}

export async function HEAD(request, context) {
  return GET(request,context);
}

export async function POST(request, context) {
  const origin = request.headers.get('origin');
  if (!hosts.has(request.headers.get('host')) || (origin && !origins.has(origin)) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return json({error:'Only the local studio window can change projects.'},403);
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({error:'Expected JSON.'},415);
  try {
    const {segments = []} = await context.params;
    const action = segments.join('/');
    const body = await request.json();
    if (action === 'projects') return json(await createProject(body),202);
    if (action==='vault/check') return json(await checkProviderVault());
    if (action==='youtube/client') return json(await importYoutubeClient(body.document));
    if (action==='youtube/connect') return json(await beginYoutubeOAuth());
    if (action==='youtube/watch-downloads') return json({...await youtubeStatus(),...await watchForYoutubeDesktopExport()});
    if (action==='youtube/status') return json(await youtubeStatus({refresh:true}));
    if (segments[0]==='projects' && segments[2]==='youtube' && segments[3]==='refresh' && segments.length===4) {
      return json(await refreshYoutubeUpload(segments[1]));
    }
    if (segments[0]==='projects' && segments[2]==='youtube' && segments.length===3) return json(await startYoutubeUpload(segments[1],body),202);
    if (segments[0] === 'projects' && segments.length === 3) return json(await projectAction(segments[1],segments[2],body),202);
    if (action === 'settings') return json(updateSettings(body));
    if (action === 'trends') return json(await trends(true));
    if (action === 'enhance') return json(await enhance(body.prompt,body.provider));
    return json({error:'Unknown studio endpoint.'},404);
  } catch (error) {
    return json({error:error.message},400);
  }
}
