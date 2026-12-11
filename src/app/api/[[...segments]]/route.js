import {stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createStudioRequests,StudioRouteError} from '../../../lib/studio-requests.mjs';
import {finishYoutubeOAuth} from '../../../lib/youtube.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const dispatch=createStudioRequests();
const origins = new Set(['http://localhost:3456','http://127.0.0.1:3456','http://[::1]:3456']);
const hosts = new Set(['localhost:3456','127.0.0.1:3456','[::1]:3456']);
const types = {jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', avif:'image/avif', svg:'image/svg+xml', gif:'image/gif', bmp:'image/bmp', m4a:'audio/mp4', wav:'audio/wav', flac:'audio/flac', mp3:'audio/mpeg', ogg:'audio/ogg', opus:'audio/ogg', ogv:'video/ogg', mp4:'video/mp4', webm:'video/webm', srt:'application/x-subrip; charset=utf-8'};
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
  const extension = filename.split('.').at(-1).toLowerCase();
  const type = types[extension];
  if (!type || !segments.every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)) ||
      (extension==='srt'&&!/^variant-[a-f0-9-]{36}\.srt$/i.test(filename))) return new Response(null,{status:404});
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
  if (request.method==='GET' && segments.join('/')==='youtube/callback') return oauthCallback(request);
  const action=segments.join('/');
  const sha=new URL(request.url).searchParams.get('sha')??undefined;
  if (segments[0]==='projects' && segments[2]==='playback' && segments.length===3) {
    try {
      const {file}=await dispatch('file',action,{sha});
      return await mediaResponse(request,file,
        {'Content-Type':'video/mp4','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'});
    }catch{return json({error:'The exact rendered video is unavailable.'},404);}
  }
  if (segments[0]==='projects' && segments[2]==='download' && segments.length===4) {
    try {
      const {file}=await dispatch('file',action,{sha});
      const type=types[path.extname(file).slice(1).toLowerCase()] ?? (file.endsWith('.json')?'application/json':'text/plain; charset=utf-8');
      const info=await stat(file);
      return new Response(request.method==='HEAD'?null:Readable.toWeb(createReadStream(file)),{headers:{
        'Content-Type':type,'Content-Length':String(info.size),'Cache-Control':'private,no-store',
        ...(segments[3]!=='thumbnail'||sha===undefined?{'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(path.basename(file))}:{}),
      }});
    }catch{return json({error:'The requested output is unavailable.'},404);}
  }
  try {
    return json(await dispatch('GET',action));
  } catch(error) {
    return json({error:error.message},error instanceof StudioRouteError?error.status:400);
  }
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
    const queued=action==='projects'||(segments[0]==='projects'&&segments.length===3);
    return json(await dispatch('POST',action,body),queued?202:200);
  } catch (error) {
    return json({error:error.message},error instanceof StudioRouteError?error.status:400);
  }
}
