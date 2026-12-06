import {bundle} from '@remotion/bundler';
import {renderMedia,renderStill,selectComposition} from '@remotion/renderer';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {access,copyFile,link,mkdir,mkdtemp,readdir,rename,rm,rmdir,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {balanceProgram,binaries,mediaReceipt,mux,probe,run} from './media.mjs';
import {projectSubject,verifiedSubject} from './wildlife.mjs';
import {framesPerSecond,sceneWindow,STUDIO_FPS,VISUAL_LOOP_SECONDS} from './scene-timing.mjs';
import {localVisualPath,subjectVisualShots} from '../video/subject-media.mjs';

const root=process.cwd(), origin='http://127.0.0.1:3456';
let bundlePromise,desktopPromise;
const testedEncoders=new Map();
const broadcastProfile='universal-broadcast-v1';
export function desktop() {
  desktopPromise??=(async()=>{
    if(process.env.WWS_DESKTOP) return path.resolve(process.env.WWS_DESKTOP);
    if(process.platform!=='win32') return path.join(os.homedir(),'Desktop');
    const result=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('DesktopDirectory')"],{timeout:15000});
    return result.stdout.toString('utf8').trim()||path.join(os.homedir(),'Desktop');
  })();
  return desktopPromise;
}

export function chromePath() {
  return [
    process.env.WWS_CHROME,
    process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'],'Google/Chrome/Application/chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe'),
  ].find(candidate=>candidate&&existsSync(candidate));
}

async function serveBundle() {
  bundlePromise??=bundle({entryPoint:path.join(root,'src/video/index.jsx'),publicDir:null,enableCaching:false,onProgress:()=>{}});
  try{return await bundlePromise;}
  catch(error){bundlePromise=undefined;throw error;}
}

export function compositionId(project) {
  if (project.productionMode==='universal_studio') return project.format==='short'?'UniversalShort':'UniversalVideo';
  return project.format==='short'?'WildlifeShort':'WildlifeLoop';
}

function renderingProps(project) {
  const {species,setting,format,durationSeconds,title,chapters,location,vibe,season,trend,productionMode,
    watermark,coverTitle,coverSide}=project;
  const requiresSubjectVisuals=productionMode==='universal_studio'&&project.requiresSubjectVisuals===true;
  const subject=project.subject?verifiedSubject(project,project.assets):undefined;
  const toPublic=({path:_discard,cachePath:_cachePath, ...record})=>({
    ...record,url:new URL(record.url,origin).href,
    ...(record.posterUrl?{posterUrl:new URL(record.posterUrl,origin).href}:{}),
  });
  const photos=project.assets.photos.map(toPublic);
  const clips=(project.assets.clips??[]).map(toPublic);
  const call=project.assets.call?toPublic(project.assets.call):null;
  const ambience=project.assets.ambience?toPublic(project.assets.ambience):null;
  const {generatedPlan,generatedAudio}=project.assets;
  const boundPlan=requiresSubjectVisuals?{
    ...generatedPlan,
    scenes:subjectVisualShots(project,{...project.assets,photos,clips}).map(({asset,clip},index)=>({
      ...generatedPlan.scenes[index],subjectVisual:{asset,clip},
    })),
  }:generatedPlan;
  const generated=boundPlan?{generatedPlan:boundPlan,generatedAudio}:{};
  return {project:{species,subject,setting,format,durationSeconds,title,chapters,location,vibe,season,trend,productionMode,
    watermark,coverTitle,coverSide,...(requiresSubjectVisuals?{requiresSubjectVisuals}:{})},
    assets:{photos,clips,call,ambience,waveform:project.assets.waveform,...generated}};
}

async function verifySubjectVisualFiles(props) {
  if(!props.project.requiresSubjectVisuals) return;
  const used=new Map(props.assets.generatedPlan.scenes.map(({subjectVisual:{asset}})=>[asset.url,asset]));
  await Promise.all([...used.values()].map(async asset=>{
    const relative=localVisualPath(asset.url);
    if(!relative) throw new Error('A subject visual points outside the local cache. Reprepare the project.');
    const file=path.join(root,'public/cache',relative);
    const unavailable=()=>new Error('A verified subject visual is missing or changed in the local cache: '+path.basename(file)+'. Reprepare the project.');
    const info=await stat(/*turbopackIgnore: true*/ file).catch(error=>{
      if(error.code==='ENOENT') throw unavailable();
      throw error;
    });
    if(!info.isFile()||info.size!==asset.bytes) throw unavailable();
    const digest=createHash('sha256');
    for await(const chunk of createReadStream(/*turbopackIgnore: true*/ file)) digest.update(chunk);
    if(digest.digest('hex')!==asset.sha256) throw unavailable();
  }));
}

function revision(project,props=renderingProps(project)) {
  const template=project.productionMode==='universal_studio'?broadcastProfile:
    project.assets.generatedPlan?'2026-12-illustrated-v3':'2026-12-documentary-v2';
  return createHash('sha256').update(template).update(JSON.stringify(props)).digest('hex').slice(0,18);
}

function options(inputProps) {
  return {inputProps,browserExecutable:chromePath(),logLevel:'warn',timeoutInMilliseconds:120000};
}

export async function thumbnail(project,work) {
  const props=renderingProps(project);
  await verifySubjectVisualFiles(props);
  const target=path.join(root,'public/cache',project.id,'thumbnail-'+revision(project,props)+'.png');
  await mkdir(path.dirname(target),{recursive:true});
  try{await access(target);return '/cache/'+project.id+'/'+path.basename(target);}
  catch{}
  const temp=path.join(work,'thumbnail.png');
  const serveUrl=await serveBundle();
  const render=options(props);
  const composition=await selectComposition({serveUrl,id:'WildlifeThumbnail',...render});
  await renderStill({serveUrl,composition,...render,imageFormat:'png',output:temp});
  await rename(temp,target);
  return '/cache/'+project.id+'/'+path.basename(target);
}

function workingEncoder(composition) {
  const {width,height,fps}=composition;
  const {ffmpeg}=binaries();
  const key=[ffmpeg,width,height,fps].join('|');
  if (!testedEncoders.has(key)) testedEncoders.set(key,(async()=>{
    const folder=path.dirname(ffmpeg);
    if(process.platform!=='win32' || process.arch!=='x64' || !path.isAbsolute(ffmpeg) ||
      !existsSync(path.join(folder,'ffprobe.exe'))) return null;
    for(const encoder of ['h264_qsv','h264_nvenc']) {
      try {
        await run(ffmpeg,['-hide_banner','-v','error','-nostdin','-f','lavfi','-i','color=c=black:s='+width+'x'+height+':r='+fps,
          '-vf','format=nv12','-c:v',encoder,'-frames:v','4','-b:v','9M','-f','null','-'],{timeout:8000});
        return {encoder,folder};
      } catch {}
    }
    return null;
  })());
  return testedEncoders.get(key);
}

async function withNativeEncoder(work,hardware,render) {
  // The override directory must include Remotion's compositor and its native DLLs too.
  const compositor=path.join(root,'node_modules','@remotion','compositor-win32-x64-msvc');
  const native=(await readdir(/*turbopackIgnore: true*/ compositor)).filter(name=>name==='remotion.exe'||name.endsWith('.dll'));
  if(!native.includes('remotion.exe')) throw new Error('Remotion compositor runtime is missing.');
  const binaryDir=await mkdtemp(path.join(work,'native-'));
  const sources=[...native.map(name=>[name,compositor]),...['ffmpeg.exe','ffprobe.exe'].map(name=>[name,hardware.folder])];
  try {
    for(const [name,folder] of sources){
      const source=path.join(folder,name),target=path.join(binaryDir,name);
      try{await link(source,target);}
      catch{await copyFile(source,target);}
    }
    return await render({...hardware,folder:binaryDir});
  } finally {
    for(const [name] of sources) await rm(path.join(binaryDir,name),{force:true}).catch(()=>{});
    await rmdir(binaryDir).catch(()=>{});
  }
}

function acceleratedArgs(args,encoder) {
  return args.flatMap((value,index)=>{
    if(value==='libx264') return [encoder];
    if(value==='yuv420p' && args[index-1]==='-pix_fmt' && encoder==='h264_qsv') return ['nv12'];
    return [value];
  });
}

async function visualMaster(project,work,emit) {
  const file=path.join(work,'visual-'+revision(project)+'.mp4');
  const short=project.format==='short';
  const expected=short?sceneWindow(project):VISUAL_LOOP_SECONDS;
  const id=compositionId(project);
  const serveUrl=await serveBundle();
  const render=options(renderingProps(project));
  const composition=await selectComposition({serveUrl,id,...render});
  if(composition.id!==id || composition.fps!==STUDIO_FPS || composition.durationInFrames!==Math.round(expected*STUDIO_FPS)
    || composition.width!==(short?1080:1920) || composition.height!==(short?1920:1080)) {
    throw new Error('The Remotion composition does not match the prepared format and timeline.');
  }
  try{
    const existing=await probe(file);
    const video=existing.streams?.find(stream=>stream.codec_type==='video');
    if (video?.width===composition.width && video?.height===composition.height
      && Math.abs(Number(existing.format.duration)-expected)<=0.08) {
      emit(77,'Reusing the verified Remotion visual master');
      return file;
    }
  }catch{}
  const temp=path.join(work,'visual-in-progress.mp4');
  const hardware=await workingEncoder(composition);
  const common={
    serveUrl,composition,...render,codec:'h264',hardwareAcceleration:'disable',
    outputLocation:temp,muted:true,pixelFormat:'yuv420p',imageFormat:'jpeg',jpegQuality:87,x264Preset:'fast',
    concurrency:Math.min(3,Math.max(1,Math.floor(os.availableParallelism()/3))),
  };
  const runRender=selected=>renderMedia({...common,
    ...(selected?{videoBitrate:short?'9M':'11M',binariesDirectory:selected.folder,
      ffmpegOverride:({args})=>acceleratedArgs(args,selected.encoder)}:{crf:18}),
    onProgress:({progress})=>emit(12+Math.round(progress*64),
      'Rendering '+(short?'the Short':'the 90-second visual master')+(selected?' with '+selected.encoder:' with software H.264')),
  });
  try{
    if(hardware){
      try{await withNativeEncoder(work,hardware,runRender);}
      catch(error){
        console.warn('Hardware encoder '+hardware.encoder+' failed: '+String(error?.message??error).split('\n')[0]);
        emit(13,'Retrying the Remotion export with software H.264');
        await rm(temp,{force:true});
        await runRender(null);
      }
    }else await runRender(null);
    await rename(temp,file);
    return file;
  } finally {
    await rm(temp,{force:true}).catch(()=>{});
  }
}

async function renderBroadcast(project,work,emit) {
  if (!project.assets.generatedPlan?.scenes?.length) throw new Error('The Universal Studio render requires a prepared scene plan.');
  const props=renderingProps(project);
  await verifySubjectVisualFiles(props);
  const audio=path.basename(project.mixPath)==='calibrated.flac'?project.mixPath:await balanceProgram(project.mixPath,work);
  const programName='program-'+revision(project,props)+'.flac';
  await copyFile(audio,path.join(root,'public/cache',project.id,programName));
  props.assets.programUrl=origin+'/cache/'+project.id+'/'+programName;
  const serveUrl=await serveBundle();
  const render=options(props);
  const id=compositionId(project);
  const composition=await selectComposition({serveUrl,id,...render});
  const fps=framesPerSecond(project);
  const [width,height]=project.format==='short'?[1080,1920]:[1920,1080];
  if(composition.id!==id||composition.fps!==fps||composition.width!==width||composition.height!==height||
      composition.durationInFrames!==Math.round(project.durationSeconds*fps)) {
    throw new Error('The Remotion composition does not match the 1080p60 broadcast timeline.');
  }
  const output=path.join(work,'export.mp4');
  await renderMedia({serveUrl,composition,...render,outputLocation:output,
    codec:'h264',crf:18,pixelFormat:'yuv420p',colorSpace:'bt709',audioCodec:'aac',audioBitrate:'192k',sampleRate:48000,
    hardwareAcceleration:'disable',imageFormat:'jpeg',jpegQuality:92,x264Preset:'fast',
    concurrency:Math.min(3,Math.max(1,Math.floor(os.availableParallelism()/3))),
    onProgress:({progress})=>emit(12+Math.round(progress*77),'Rendering the 1080p60 Remotion master'),
  });
  return output;
}

function folderName(project) {
  const species=projectSubject(project).replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim().slice(0,70);
  const kind=project.format==='short'?' Short':' Wildlife Session';
  const date=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return species+kind+' - '+date;
}

function folderFiles(directory) {
  const names={video:'video.mp4',thumbnail:'thumbnail.png',title:'title.txt',description:'description.txt',tags:'tags.txt',metadata:'YouTube upload copy.txt',receipt:'render receipt.json'};
  return {directory,...Object.fromEntries(Object.entries(names).map(([key,name])=>[key,path.join(directory,name)]))};
}

async function saveBundle(temporary,target,project,verification) {
  const pending=await mkdtemp(path.join(target,'.export-'));
  const drafts=folderFiles(pending);
  let destination;
  try {
    const thumb=path.join(root,'public',project.thumbnailUrl.slice(1));
    if(thumb.toLowerCase().endsWith('.png')) await copyFile(thumb,drafts.thumbnail);
    else await run(binaries().ffmpeg,['-hide_banner','-v','error','-y','-i',thumb,'-frames:v','1','-threads','1',drafts.thumbnail]);
    await copyFile(temporary,drafts.video);
    await Promise.all([
      writeFile(drafts.title,project.seo.title+'\n','utf8'),
      writeFile(drafts.description,project.seo.description+'\n','utf8'),
      writeFile(drafts.tags,project.seo.tags.join(', ')+'\n','utf8'),
      writeFile(drafts.metadata,project.seo.title+'\n\n'+project.seo.description+'\n\nTags\n'+project.seo.tags.join(', ')+'\n','utf8'),
    ]);
    const base=folderName(project);
    destination=path.join(target,base);
    for(let n=2;existsSync(/*turbopackIgnore: true*/ destination);n++) destination=path.join(target,base+' ('+n+')');
    const files=folderFiles(destination);
    const result={...verification,files};
    await writeFile(drafts.receipt,JSON.stringify(result,null,2)+'\n','utf8');
    await rename(pending,destination);
    return result;
  } finally {
    if(existsSync(pending)) {
      for(const [kind,file] of Object.entries(drafts)) if(kind!=='directory') await rm(file,{force:true}).catch(()=>{});
      await rmdir(pending).catch(()=>{});
    }
  }
}

export function openOutputFolder(files) {
  if(!files?.video || !existsSync(files.video)) throw new Error('Render an export before opening its output folder.');
  const directory=files.directory??path.dirname(files.video);
  const cmd=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open';
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,[directory],{stdio:'ignore',detached:true,windowsHide:false});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve();});
  });
}

export async function exportProject(project,work,emit) {
  const start=Date.now();
  const isBroadcast=project.productionMode==='universal_studio';
  const visual=isBroadcast?null:await visualMaster(project,work,emit);
  const temp=isBroadcast?await renderBroadcast(project,work,emit):path.join(work,'export.mp4');
  if(!isBroadcast){
    emit(79,'Combining the soundtrack and H.264 video');
    const audio=path.basename(project.mixPath)==='calibrated.flac'?project.mixPath:await balanceProgram(project.mixPath,work);
    await mux(visual,audio,temp,project,time=>emit(79+Math.round(Math.min(1,time/project.durationSeconds)*9),'Packaging the MP4'));
  }
  emit(90,'Checking every frame and measuring the encoded audio');
  const verified=await mediaReceipt(temp,project);
  const target=path.join(await desktop(),'Western Wildlife Exports');
  await mkdir(target,{recursive:true});
  const verification={
    ...verified,compositionId:compositionId(project),
    ...(isBroadcast?{renderProfile:broadcastProfile,videoCrf:18,audioTargetKbps:192}:{visualMaster:visual}),
    elapsedSeconds:Math.round((Date.now()-start)/1000),renderedAt:new Date().toISOString(),
    format:project.format,productionMode:project.productionMode??'wildlife_youtube',title:project.seo.title,requestedLocation:project.location??null,
    subject:projectSubject(project),searchQueries:project.queries??[],
    ...(project.assets.generatedPlan?{generatedMedia:{plan:isBroadcast&&project.requiresSubjectVisuals?renderingProps(project).assets.generatedPlan:project.assets.generatedPlan,
      audio:project.assets.generatedAudio,sourceGap:project.assets.sourceGap}}:{}),
    sources:[...project.assets.photos,...(project.assets.clips??[]),project.assets.call,project.assets.ambience,project.assets.background]
      .filter(Boolean).map(({source,credit,license,licenseUrl,location,kind,label,audioRole,visualMatch,visualNote,sha256,width,height,sceneIds})=>
        ({source,credit,license,licenseUrl,location,kind,label,audioRole,visualMatch,visualNote,sha256,width,height,sceneIds})),
    perceptualReview:'Pending. Technical checks cover codec, duration, complete decode and audio levels.',
  };
  return saveBundle(temp,target,project,verification);
}
