import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {open,realpath} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';

const mimeTypes=new Map(Object.entries({
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.avif':'image/avif',
  // Sitcom painted backgrounds materialize as local files before validation,
  // and the procedural painterly fallback is an .svg plate (Pollinations can
  // also return .gif) — both are verified local render media, not failures.
  '.svg':'image/svg+xml','.gif':'image/gif','.bmp':'image/bmp',
  '.mp4':'video/mp4','.webm':'video/webm','.ogv':'video/ogg',
  '.wav':'audio/wav','.flac':'audio/flac','.m4a':'audio/mp4','.mp3':'audio/mpeg','.ogg':'audio/ogg','.opus':'audio/ogg',
}));
const cacheName=/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/;

function within(directory,file) {
  const relative=path.relative(directory,file);
  return Boolean(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}

function byteRange(header,size) {
  if(!header) return {start:0,end:size-1,status:200};
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!match||(!match[1]&&!match[2])) return null;
  const first=match[1]?Number(match[1]):null;
  const last=match[2]?Number(match[2]):null;
  if((first!==null&&!Number.isSafeInteger(first))||(last!==null&&!Number.isSafeInteger(last))) return null;
  const start=first??Math.max(0,size-last);
  const end=first===null||last===null?size-1:Math.min(last,size-1);
  if(start>end||start>=size) return null;
  return {start,end,status:206};
}

export async function withDesktopRenderMedia(cacheRoot,render) {
  const directory=await realpath(cacheRoot);
  const token=randomBytes(18).toString('hex');
  const files=new Map();
  const originHeaders={
    'Access-Control-Allow-Origin':'*',
    'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers':'Range',
    'Access-Control-Expose-Headers':'Accept-Ranges, Content-Range, Content-Length',
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
  };
  let authority;
  const reply=async(request,response)=>{
    const relative=files.get(request.url);
    if(request.headers.host!==authority||!relative) return response.writeHead(404).end();
    if(request.method==='OPTIONS') return response.writeHead(204,originHeaders).end();
    if(!['GET','HEAD'].includes(request.method)) return response.writeHead(405,{Allow:'GET, HEAD, OPTIONS'}).end();
    const file=await realpath(path.join(directory,relative));
    if(!within(directory,file)) return response.writeHead(404).end();
    const handle=await open(file,'r');
    try {
      const info=await handle.stat();
      if(!info.isFile()||info.size===0) return response.writeHead(404).end();
      const range=byteRange(request.headers.range,info.size);
      if(!range) return response.writeHead(416,{...originHeaders,'Content-Range':`bytes */${info.size}`}).end();
      const {start,end,status}=range;
      const headers={...originHeaders,'Accept-Ranges':'bytes',
        'Content-Type':mimeTypes.get(path.extname(relative).toLowerCase()),'Content-Length':end-start+1};
      if(status===206) headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
      response.writeHead(status,headers);
      if(request.method==='HEAD') return response.end();
      await pipeline(handle.createReadStream({start,end,autoClose:false}),response);
    } finally {
      await handle.close();
    }
  };
  const server=createServer((request,response)=>void reply(request,response).catch(()=>{
    if(response.headersSent) response.destroy();
    else response.writeHead(404).end();
  }));
  const listening=once(server,'listening');
  server.listen(0,'127.0.0.1');
  await listening;
  authority='127.0.0.1:'+server.address().port;
  try {
    return await render(relative=>{
      if(typeof relative!=='string'||!cacheName.test(relative)||!mimeTypes.has(path.extname(relative).toLowerCase())) {
        throw new Error('The renderer needs a verified local media file in the project cache.');
      }
      const pathname='/media/'+token+'/'+relative;
      files.set(pathname,relative);
      return 'http://'+authority+pathname;
    });
  } finally {
    const closed=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    server.closeAllConnections();
    await closed;
  }
}
