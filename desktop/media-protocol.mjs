import {createReadStream} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';

export const appOrigin='studio://app';
const types={
  html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
  jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',avif:'image/avif',svg:'image/svg+xml',gif:'image/gif',bmp:'image/bmp',ico:'image/x-icon',
  mp4:'video/mp4',webm:'video/webm',ogv:'video/ogg',m4a:'audio/mp4',wav:'audio/wav',flac:'audio/flac',mp3:'audio/mpeg',
  ogg:'audio/ogg',opus:'audio/ogg',json:'application/json',txt:'text/plain; charset=utf-8',md:'text/plain; charset=utf-8',
  srt:'application/x-subrip; charset=utf-8',
};
const appCsp=[
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data: studio:", "connect-src 'self' blob:", "worker-src 'self' blob:", "font-src 'self'",
  "form-action 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
].join('; ');
const safeSegment=/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const projectFile=/^projects\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:playback|download\/(?:video|thumbnail|title|description|tags|metadata|review|receipt|subtitles))$/i;

async function localPath(directory,segments) {
  if(!segments.length||!segments.every(segment=>safeSegment.test(segment))) return null;
  const root=await realpath(directory);
  const file=await realpath(path.join(root,...segments));
  const relative=path.relative(root,file);
  return relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)?file:null;
}

function rangeFor(header,size) {
  if(!header) return null;
  const fields=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!fields||(!fields[1]&&!fields[2])) return false;
  const first=fields[1]?Number(fields[1]):null;
  const last=fields[2]?Number(fields[2]):null;
  if((first!==null&&!Number.isSafeInteger(first))||(last!==null&&!Number.isSafeInteger(last))) return false;
  const start=first??Math.max(0,size-last);
  const end=first===null||last===null?size-1:Math.min(size-1,last);
  return start<=end&&start<size?{start,end}:false;
}

export async function streamStudioFile(request,file,{type,attachment=false,html=false}={}) {
  const info=await stat(file);
  const mime=type??types[path.extname(file).slice(1).toLowerCase()];
  if(!info.isFile()||!mime) return new Response(null,{status:404});
  const headers=new Headers({'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Accept-Ranges':'bytes'});
  if(html) headers.set('Content-Security-Policy',appCsp);
  if(attachment) headers.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(path.basename(file)));
  const range=rangeFor(request.headers.get('range'),info.size);
  if(range===false) {
    headers.set('Content-Range','bytes */'+info.size);
    return new Response(null,{status:416,headers});
  }
  if(range) headers.set('Content-Range','bytes '+range.start+'-'+range.end+'/'+info.size);
  headers.set('Content-Length',String(range?range.end-range.start+1:info.size));
  const body=request.method==='HEAD'||info.size===0?null:Readable.toWeb(createReadStream(file,range??{}));
  return new Response(body,{status:range?206:200,headers});
}

export function desktopProtocol({workspace,ui,requestWorker}) {
  return async request=>{
    if(!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    try {
      const url=new URL(request.url);
      if(url.protocol!=='studio:'||url.host!=='app'||url.username||url.password) return new Response(null,{status:404});
      const segments=url.pathname.slice(1).split('/').map(decodeURIComponent);
      if(segments[0]==='cache') {
        if(!['image','video','audio'].includes(types[segments.at(-1).split('.').at(-1).toLowerCase()]?.split('/')[0])&&
            !/^variant-[a-f0-9-]{36}\.srt$/.test(segments.at(-1)))
          return new Response(null,{status:404});
        const file=await localPath(path.join(workspace,'public','cache'),segments.slice(1));
        return file?await streamStudioFile(request,file):new Response(null,{status:404});
      }
      if(segments[0]==='cartoon'&&segments.length===3&&
          /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(segments[1])&&segments[2]==='playback') {
        const result=await requestWorker('file','cartoon/file',{jobId:segments[1]});
        if(typeof result?.file!=='string'||!path.isAbsolute(result.file)) return new Response(null,{status:404});
        return await streamStudioFile(request,result.file,{type:'video/mp4'});
      }
      if(segments[0]==='api') {
        const route=segments.slice(1).join('/');
        if(!projectFile.test(route)) return new Response(null,{status:404});
        const sha=url.searchParams.get('sha')??undefined;
        const result=await requestWorker('file',route,sha===undefined?undefined:{sha});
        if(typeof result?.file!=='string'||!path.isAbsolute(result.file)) return new Response(null,{status:404});
        const playback=segments.at(-1)==='playback';
        const display=playback||segments.at(-1)==='thumbnail'&&sha!==undefined;
        return await streamStudioFile(request,result.file,{type:playback?'video/mp4':undefined,attachment:!display});
      }
      if(url.pathname!=='/'&&segments[0]!=='assets') return new Response(null,{status:404});
      const html=url.pathname==='/';
      const file=await localPath(ui,html?['index.html']:segments);
      return file?await streamStudioFile(request,file,{html}):new Response(null,{status:404});
    } catch {
      return new Response(null,{status:404});
    }
  };
}
