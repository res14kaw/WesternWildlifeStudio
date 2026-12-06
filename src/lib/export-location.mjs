import {existsSync} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {verifyUploadFile} from './upload-workflow.mjs';

const verifiedMoves=new WeakMap();

function below(directory,file) {
  const relative=path.relative(directory,file);
  return relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)?relative:null;
}

export async function existingExportFile(output,kind,{desktopDirectory,profileDirectory=os.homedir()}) {
  const files=output?.files;
  const original=files?.[kind];
  if(typeof original!=='string'||!path.isAbsolute(original)) return null;
  if(existsSync(original)) return original;
  if(typeof files.video!=='string'||!/^[a-f0-9]{64}$/.test(output.sha256??'')) return null;

  // Windows can move the user's Desktop out of OneDrive without moving the project's saved paths.
  const oldRoot=path.join(profileDirectory,'OneDrive','Desktop','Western Wildlife Exports');
  const oldVideo=below(oldRoot,files.video);
  if(!oldVideo||path.dirname(original)!==path.dirname(files.video)) return null;
  const currentRoot=path.join(await desktopDirectory(),'Western Wildlife Exports');
  try {
    const [resolvedRoot,video]=await Promise.all([realpath(currentRoot),realpath(path.join(currentRoot,oldVideo))]);
    if(!below(resolvedRoot,video)) return null;
    const info=await stat(video,{bigint:true});
    if(!info.isFile()) return null;
    const identity=[video,info.size,info.mtimeNs,info.ctimeNs].join('|');
    if(verifiedMoves.get(output)!==identity) {
      await verifyUploadFile({...output,files:{...files,video}});
      verifiedMoves.set(output,identity);
    }
    const candidate=kind==='video'?video:await realpath(path.join(path.dirname(video),path.basename(original)));
    return path.dirname(candidate)===path.dirname(video)&&(await stat(candidate)).isFile()?candidate:null;
  } catch {
    return null;
  }
}
