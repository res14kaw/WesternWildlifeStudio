import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdir,readFile,readdir,rename,rm,rmdir,writeFile} from 'node:fs/promises';
import path from 'node:path';

const checkpointVersion=1;
const hexDigest=/^[a-f0-9]{64}$/;
const chapterFile=/^chapter-\d+\.(?:mp4|json)$|^pending-[a-f0-9-]+\.(?:mp4|json)$|^join-[a-f0-9-]+\.ffconcat$/;
const weekMs=7*24*60*60*1000;

export async function fileDigest(file) {
  const digest=createHash('sha256');
  for await(const data of createReadStream(/*turbopackIgnore: true*/ file)) digest.update(data);
  return digest.digest('hex');
}

export function renderFingerprint(inputs) {
  return createHash('sha256').update(JSON.stringify([checkpointVersion,inputs])).digest('hex');
}

export async function bundleDigest(bundle) {
  const names=(await readdir(/*turbopackIgnore: true*/ bundle,{withFileTypes:true})).filter(file=>
    file.isFile()&&/\.(?:js|css|html|wasm)$/i.test(file.name)).map(file=>file.name).sort();
  if(!names.includes('index.html')) throw new Error('The Remotion bundle has no HTML entry point.');
  const entries=await Promise.all(names.map(async name=>[name,await fileDigest(path.join(bundle,name))]));
  return renderFingerprint(entries);
}

async function clearChapterFiles(directory) {
  const files=await readdir(/*turbopackIgnore: true*/ directory,{withFileTypes:true});
  await Promise.all(files.filter(file=>file.isFile()&&chapterFile.test(file.name)).map(file=>
    rm(path.join(directory,file.name),{force:true})));
  await rmdir(directory).catch(error=>{
    if(!['ENOTEMPTY','ENOENT'].includes(error.code)) throw error;
  });
}

export async function openRenderCheckpoints(root,fingerprint) {
  if(!hexDigest.test(fingerprint)) throw new Error('Invalid render checkpoint identity.');
  const directory=path.join(root,fingerprint);
  await mkdir(directory,{recursive:true});
  const cutoff=Date.now()-weekMs;
  // A superseded revision can be removed after a week without new progress.
  const siblings=await readdir(/*turbopackIgnore: true*/ root,{withFileTypes:true});
  await Promise.all(siblings.filter(sibling=>sibling.isDirectory()&&sibling.name!==fingerprint&&hexDigest.test(sibling.name)).map(async sibling=>{
    const existing=path.join(root,sibling.name);
    const info=await lstat(/*turbopackIgnore: true*/ existing).catch(()=>null);
    if(info?.isDirectory()&&info.mtimeMs<cutoff) await clearChapterFiles(existing).catch(()=>{});
  }));

  async function reuse(file,sidecar,identity,inspect) {
    try {
      const note=await lstat(/*turbopackIgnore: true*/ sidecar);
      if(!note.isFile()||note.size>1024) return false;
      const record=JSON.parse(await readFile(/*turbopackIgnore: true*/ sidecar,'utf8'));
      if(!record||Object.entries(identity).some(([key,value])=>record[key]!==value)||!hexDigest.test(record.sha256)) return false;
      const info=await lstat(/*turbopackIgnore: true*/ file);
      if(!info.isFile()||info.size<=0||info.size!==record.bytes||await fileDigest(file)!==record.sha256) return false;
      await inspect(file);
      return true;
    } catch {
      return false;
    }
  }

  return {directory,async materialize(index,chunk,{render,inspect}) {
    if(!Number.isSafeInteger(index)||index<0||!Number.isSafeInteger(chunk.start)||!Number.isSafeInteger(chunk.end)||
      chunk.start<0||chunk.end<=chunk.start) throw new Error('Invalid render checkpoint frame range.');
    const name='chapter-'+String(index+1).padStart(3,'0');
    const file=path.join(directory,name+'.mp4');
    const sidecar=path.join(directory,name+'.json');
    const identity={version:checkpointVersion,fingerprint,index,start:chunk.start,end:chunk.end};
    if(await reuse(file,sidecar,identity,inspect)) return {file,reused:true};
    const pending=path.join(directory,'pending-'+randomUUID());
    const movie=pending+'.mp4';
    const note=pending+'.json';
    try {
      await render(movie);
      await inspect(movie);
      const {size}=await lstat(/*turbopackIgnore: true*/ movie);
      if(!size) throw new Error('The Remotion chapter is empty.');
      const record={...identity,bytes:size,sha256:await fileDigest(movie)};
      await writeFile(note,JSON.stringify(record)+'\n',{flag:'wx',flush:true});
      await rename(movie,file);
      await rename(note,sidecar);
      return {file,reused:false};
    } finally {
      await rm(movie,{force:true}).catch(()=>{});
      await rm(note,{force:true}).catch(()=>{});
    }
  },clear:()=>clearChapterFiles(directory)};
}

