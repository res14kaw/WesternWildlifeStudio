import {ensureBrowser,makeCancelSignal,renderMedia,renderStill,selectComposition} from '@remotion/renderer';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {access,copyFile,link,mkdir,mkdtemp,readdir,rename,rm,rmdir,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {balanceProgram,binaries,mediaReceipt,mux,probe,run} from './media.mjs';
import {projectSubject,verifiedSubject} from './wildlife.mjs';
import {framesPerSecond,sceneWindow,STUDIO_FPS,VISUAL_LOOP_SECONDS} from './scene-timing.mjs';
import {broadcastVisualShots,kenBurnsSegments,localVisualPath,shotLabel} from '../video/subject-media.mjs';
import {broadcastRenderChunks,broadcastSceneSpans} from '../video/broadcast-scenes.mjs';
import {withDesktopRenderMedia} from './desktop-render-media.mjs';
import {bundleDigest,fileDigest,openRenderCheckpoints,renderFingerprint} from './render-checkpoints.mjs';
import {normalizeCacheUrl} from './cache-media.mjs';
import {subtitlesFor} from './subtitles.mjs';
import {planFormatVariant} from './format-variant.mjs';
import {verifyUploadFile} from './upload-workflow.mjs';
import {timedBreaksFor} from './timed-breaks.mjs';

const root=process.cwd(),origin='http://127.0.0.1:3456';
const desktopApp=process.env.WWS_DESKTOP_APP==='1';
const appRoot=process.env.WWS_APP_ROOT?path.resolve(process.env.WWS_APP_ROOT):root;
let bundlePromise,desktopPromise;
const testedEncoders=new Map();
function broadcastProfile(project) {
  return framesPerSecond(project)===30?'universal-cinematic-v1':'universal-broadcast-v1';
}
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

export async function serveBundle() {
  const compiled=process.env.WWS_REMOTION_BUNDLE||path.join(appRoot,'dist-desktop','render-bundle');
  if(desktopApp&&existsSync(path.join(compiled,'index.html'))) return compiled;
  bundlePromise??=import('@remotion/bundler').then(({bundle})=>bundle({entryPoint:path.join(appRoot,'src/video/index.jsx'),
    rootDir:appRoot,publicDir:null,enableCaching:false,onProgress:()=>{}}));
  try{return await bundlePromise;}
  catch(error){bundlePromise=undefined;throw error;}
}

export function compositionId(project) {
  if (project.productionMode==='kids_story') return 'KidsStory';
  if (project.productionMode==='universal_studio') return project.format==='short'?'UniversalShort':'UniversalVideo';
  return project.format==='short'?'WildlifeShort':'WildlifeLoop';
}

function renderingProps(project) {
  if(project.productionMode==='kids_story') {
    const timeline=project.assets.kidsTimeline;
    const fps=framesPerSecond(project);
    if(project.format!=='long'||!timeline?.title||!timeline.scenes?.length||timeline.format?.fps!==fps||
      timeline.format?.width!==1920||timeline.format?.height!==1080||
      timeline.durationInFrames!==Math.round(project.durationSeconds*fps)) {
      throw new Error('Kids Story needs a prepared 1080p timeline before rendering.');
    }
    return {timeline,brandStyle:project.brandStyle};
  }
  const {species,setting,format,durationSeconds,title,chapters,location,vibe,season,trend,productionMode,
    watermark,coverTitle,coverSide,frameRate,fieldGuide,listeningCue,onScreenCue,overlayText,hook,narrationScript}=project;
  const requiresSubjectVisuals=productionMode==='universal_studio'&&project.requiresSubjectVisuals===true;
  const subject=project.subject?verifiedSubject(project,project.assets):undefined;
  const toPublic=({path:_discard,cachePath:_cachePath, ...record})=>({
    ...record,url:new URL(normalizeCacheUrl(record.url),origin).href,
    ...(record.posterUrl?{posterUrl:new URL(normalizeCacheUrl(record.posterUrl),origin).href}:{}),
  });
  const photos=(project.assets.photos??[]).map(toPublic);
  const clips=(project.assets.clips??[]).map(toPublic);
  const call=project.assets.call?toPublic(project.assets.call):null;
  const ambience=project.assets.ambience?toPublic(project.assets.ambience):null;
  const {generatedPlan,generatedAudio}=project.assets;
  const boundPlan=productionMode==='universal_studio'&&generatedPlan?{
    ...generatedPlan,
    scenes:broadcastVisualShots(project,{...project.assets,photos,clips},{requireFiles:true}).map((subjectVisual,index)=>({
      ...generatedPlan.scenes[index],subjectVisual,
    })),
  }:generatedPlan;
  const generated=boundPlan?{generatedPlan:boundPlan,generatedAudio}:{};
  return {brandStyle:project.brandStyle,project:{species,subject,setting,format,durationSeconds,title,chapters,location,vibe,season,trend,productionMode,
    watermark,coverTitle,coverSide,fieldGuide:fieldGuide??project.assets.fieldGuide,listeningCue,onScreenCue,overlayText,hook,narrationScript,
    ...(productionMode==='universal_studio'&&frameRate?{frameRate}:{}),
    ...(requiresSubjectVisuals?{requiresSubjectVisuals}:{})},
    assets:{photos,clips,call,ambience,waveform:project.assets.waveform,fieldShort:project.assets.fieldShort,
      fieldGuide:project.assets.fieldGuide,fieldGuideAudio:project.assets.fieldGuideAudio,
      synchronizedField:project.assets.synchronizedField,...generated}};
}

async function verifiedRenderProps(project) {
  const props=renderingProps(project);
  if(project.brandStyle?.logoUrl) {
    const url=normalizeCacheUrl(project.brandStyle.logoUrl);
    const file=path.join(root,'public',url.slice(1));
    if(!url.startsWith('/cache/'+project.id+'/')||!/^[a-f0-9]{64}\.(?:jpg|png)$/.test(path.basename(file))||
       await fileDigest(file)!==project.brandStyle.logoSha256) throw new Error('The imported logo has changed. Re-select the original preset.');
  }
  const field=props.assets?.synchronizedField;
  if(field) {
    const clip=props.assets.clips.find(item=>item.sha256===field.sourceSha256);
    const relative=clip&&localVisualPath(clip.url);
    if(!relative||await fileDigest(path.join(root,'public/cache',relative))!==field.sourceSha256||
       !project.mixPath||await fileDigest(project.mixPath)!==field.mixSha256) {
      throw new Error('The verified footage or its synchronized soundtrack has changed. Prepare the project again.');
    }
  } else if(project.requiresSynchronizedWildlife&&project.productionMode==='wildlife_youtube') {
    throw new Error('Prepare verified footage with its original audio before rendering this request.');
  }
  if(project.productionMode!=='universal_studio') return props;
  const requestedBreaks=timedBreaksFor(project.prompt,project.durationSeconds,framesPerSecond(project));
  if(JSON.stringify(requestedBreaks)!==JSON.stringify(props.assets.generatedAudio?.timedBreaks??[])) {
    throw new Error('The prepared soundtrack does not match the timed fades. Reprepare the project before rendering.');
  }
  const scenes=props.assets.generatedPlan?.scenes;
  if(!scenes?.length) throw new Error('The Universal Studio render requires a prepared scene plan.');
  const used=new Map();
  for(const {subjectVisual:{asset}} of scenes) {
    const previous=used.get(asset.url);
    if(previous&&(previous.bytes!==asset.bytes||previous.sha256!==asset.sha256)) {
      throw new Error('Two scenes disagree about the same cached visual. Reprepare the project.');
    }
    used.set(asset.url,asset);
  }
  const verified=await Promise.all([...used.values()].map(async asset=>{
    const relative=localVisualPath(asset.url);
    if(!relative) throw new Error('A subject visual points outside the local cache. Reprepare the project.');
    const file=path.join(root,'public/cache',relative);
    const unavailable=()=>new Error('A verified subject visual is missing or changed in the local cache: '+path.basename(file)+'. Reprepare the project.');
    const info=await stat(/*turbopackIgnore: true*/ file).catch(error=>{
      if(error.code==='ENOENT') throw unavailable();
      throw error;
    });
    if(!info.isFile()||info.size!==asset.bytes) throw unavailable();
    if(await fileDigest(file)!==asset.sha256) throw unavailable();
    return [asset.url,desktopApp?'/cache/'+relative:new URL('/api/media/'+relative,origin).href];
  }));
  const files=new Map(verified);
  for(const {subjectVisual} of scenes) {
    // Keep each shot's own source window and use a verified clip frame instead of an unverified poster.
    const {posterUrl:_unverifiedPoster,...asset}=subjectVisual.asset;
    subjectVisual.asset={...asset,url:files.get(asset.url)};
  }
  props.assets.requireSceneFiles=true;
  return props;
}

function mediaScope(render) {
  return desktopApp?withDesktopRenderMedia(path.join(root,'public/cache'),render):render(null);
}

function localMediaUrl(register,value) {
  const url=new URL(normalizeCacheUrl(value),origin);
  if(!register) {
    if(url.origin===origin&&url.pathname.startsWith('/cache/')) url.pathname='/api/media/'+url.pathname.slice('/cache/'.length);
    return url.href;
  }
  if(url.origin!==origin||url.search||url.hash||!url.pathname.startsWith('/cache/')) {
    throw new Error('This render needs verified media from the local project cache.');
  }
  return register(url.pathname.slice('/cache/'.length));
}

function bindDesktopMedia(props,register) {
  const brandStyle=props.brandStyle?.logoUrl?{...props.brandStyle,logoUrl:localMediaUrl(register,props.brandStyle.logoUrl)}:props.brandStyle;
  if(!props.assets) return {...props,brandStyle};
  const {photos,clips,call,ambience,generatedPlan}=props.assets;
  const bind=asset=>asset&&({...asset,url:localMediaUrl(register,asset.url),
    ...(asset.posterUrl?{posterUrl:localMediaUrl(register,asset.posterUrl)}:{})});
  return {...props,brandStyle,assets:{...props.assets,photos:photos.map(bind),clips:clips.map(bind),call:bind(call),ambience:bind(ambience),
    ...(generatedPlan?{generatedPlan:{...generatedPlan,scenes:generatedPlan.scenes.map(scene=>{
      const shot=scene.subjectVisual;
      return shot?{...scene,subjectVisual:{...shot,asset:bind(shot.asset)}}:scene;
    })}}:{})}};
}

function revision(project,props=renderingProps(project)) {
  const template=project.productionMode==='kids_story'?'kids-story-art-v1':
    project.productionMode==='universal_studio'?broadcastProfile(project)+'-chapter-cinema-v4':
    project.assets.generatedPlan?'2026-12-illustrated-v3':'2026-12-documentary-v2';
  return createHash('sha256').update(template).update(JSON.stringify(props)).digest('hex').slice(0,18);
}

function options(inputProps) {
  return {inputProps,browserExecutable:chromePath(),logLevel:'warn',timeoutInMilliseconds:120000};
}

async function renderWithCancellation(config,signal) {
  signal?.throwIfAborted();
  if(!signal) return renderMedia(config);
  const {cancel,cancelSignal}=makeCancelSignal();
  signal.addEventListener('abort',cancel,{once:true});
  try {return await renderMedia({...config,cancelSignal});}
  finally {signal.removeEventListener('abort',cancel);}
}

async function localPreviewFile(project,prefix,make,signal) {
  const name=prefix+'-'+randomUUID()+'.mp4';
  const route='/cache/'+project.id+'/'+name;
  const destination=path.join(root,'public',route.slice(1));
  await mkdir(path.dirname(destination),{recursive:true});
  const work=await mkdtemp(path.join(root,'data/work',prefix+'-'));
  try {
    const file=path.join(work,'preview.mp4');
    const info=await make(file,work);
    signal?.throwIfAborted();
    const media=await probe(file);
    const video=media.streams?.find(stream=>stream.codec_type==='video');
    const audio=media.streams?.find(stream=>stream.codec_type==='audio');
    if(!video||!audio||video.width!==info.width||video.height!==info.height||
      Math.abs(Number(media.format.duration)-info.seconds)>.12) throw new Error('The alternate MP4 did not match its expected picture, sound or duration.');
    await run(binaries().ffmpeg,['-hide_banner','-v','error','-xerror','-i',file,'-map','0:v:0','-map','0:a:0','-f','null','-']);
    const sha256=await fileDigest(file);
    signal?.throwIfAborted();
    await rename(file,destination);
    return {...info,url:route,sha256};
  } finally {await rm(work,{recursive:true,force:true});}
}

export async function exportDraft(project,emit,signal) {
  const isKids=project.productionMode==='kids_story';
  return localPreviewFile(project,'draft',async (file,work)=>mediaScope(async register=>{
    const props=await verifiedRenderProps(project);
    const render=options(bindDesktopMedia(props,register));
    const serveUrl=await serveBundle();
    const composition=await selectComposition({serveUrl,id:compositionId(project),...render});
    const frames=Math.min(composition.durationInFrames,20*composition.fps);
    const seconds=frames/composition.fps;
    const visual=path.join(work,'visual.mp4');
    await renderWithCancellation({serveUrl,composition,...render,codec:'h264',outputLocation:visual,muted:true,
      scale:.5,crf:24,x264Preset:'ultrafast',frameRange:[0,frames-1],concurrency:2,
      onProgress:({progress})=>emit(10+Math.round(progress*70),'Rendering a 540p review sample'),
    },signal);
    signal?.throwIfAborted();
    await run(binaries().ffmpeg,['-hide_banner','-v','error','-y','-i',visual,'-i',project.mixPath,
      '-map','0:v:0','-map','1:a:0','-t',String(seconds),'-c:v','copy','-c:a','aac','-b:a','160k','-movflags','+faststart',file]);
    return {compositionId:composition.id,seconds,width:composition.width/2,height:composition.height/2,
      partial:seconds<project.durationSeconds,sourceKind:isKids?'story':'video'};
  }),signal);
}

export async function exportVariant(project,source,emit,signal) {
  const original=project.export;
  await verifyUploadFile({...original,files:{...original.files,video:source}});
  const frameRate=original.frameRate??framesPerSecond(project);
  const plan=planFormatVariant({sourceFormat:project.format,durationSeconds:original.videoFrames?original.videoFrames/frameRate:project.durationSeconds,
    frameRate,startSeconds:project.variantStartSeconds});
  const result=await localPreviewFile(project,'variant',async file=>{
    const cache=path.join(root,'public/cache',project.id,'variant-source-'+randomUUID()+'.mp4');
    await copyFile(source,cache);
    try {
      if(await fileDigest(cache)!==original.sha256) throw new Error('The source MP4 changed while preparing the alternate format.');
      return await mediaScope(async register=>{
        const serveUrl=await serveBundle();
        const name='/cache/'+project.id+'/'+path.basename(cache);
        const render=options({...plan,sourceUrl:localMediaUrl(register,name)});
        const composition=await selectComposition({serveUrl,id:plan.compositionId,...render});
        if(composition.width!==plan.width||composition.height!==plan.height||composition.fps!==plan.fps||
            composition.durationInFrames!==plan.durationInFrames) throw new Error('The alternate format composition does not match the selected timeline.');
        await renderWithCancellation({serveUrl,composition,...render,codec:'h264',outputLocation:file,
          crf:19,x264Preset:'fast',pixelFormat:'yuv420p',audioBitrate:'192k',concurrency:2,
          onProgress:({progress})=>emit(10+Math.round(progress*80),'Rendering the alternate aspect ratio'),
        },signal);
        return {...plan,sourceSha256:original.sha256};
      });
    } finally {await rm(cache,{force:true});}
  },signal);
  const text=subtitlesFor(project,{startSeconds:plan.startFrame/plan.fps,durationSeconds:plan.seconds});
  if(text) {
    const subtitlesUrl=result.url.replace(/\.mp4$/,'.srt');
    await writeFile(path.join(root,'public',subtitlesUrl.slice(1)),text,'utf8');
    result.subtitlesUrl=subtitlesUrl;
  }
  return result;
}

export async function thumbnail(project,work) {
  const props=await verifiedRenderProps(project);
  const kids=project.productionMode==='kids_story';
  const target=path.join(root,'public/cache',project.id,'thumbnail-'+revision(project,props)+'.png');
  await mkdir(path.dirname(target),{recursive:true});
  try{await access(target);return '/cache/'+project.id+'/'+path.basename(target);}
  catch{}
  const temp=path.join(work,'thumbnail.png');
  const serveUrl=await serveBundle();
  const renderCover=async register=>{
    const render=options(bindDesktopMedia(props,register));
    const composition=await selectComposition({serveUrl,id:kids?'KidsStoryCover':'WildlifeThumbnail',...render});
    if(composition.width!==1280||composition.height!==720) throw new Error('The thumbnail composition must be 1280×720.');
    await renderStill({serveUrl,composition,...render,imageFormat:'png',output:temp});
  };
  await mediaScope(renderCover);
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
  const compositor=path.join(appRoot,'node_modules','@remotion','compositor-win32-x64-msvc');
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

async function visualMaster(project,work,emit,register,signal) {
  const file=path.join(work,'visual-'+revision(project)+'.mp4');
  const kids=project.productionMode==='kids_story';
  const short=project.format==='short';
  const expected=kids?project.durationSeconds:short?sceneWindow(project):VISUAL_LOOP_SECONDS;
  const id=compositionId(project);
  const serveUrl=await serveBundle();
  const render=options(bindDesktopMedia(await verifiedRenderProps(project),register));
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
  const label=kids?'the animated Kids Story':short?'the Short':'the 90-second visual master';
  const common={
    serveUrl,composition,...render,codec:'h264',hardwareAcceleration:'disable',
    outputLocation:temp,muted:true,pixelFormat:'yuv420p',imageFormat:'jpeg',jpegQuality:87,x264Preset:'fast',
    concurrency:Math.min(3,Math.max(1,Math.floor(os.availableParallelism()/3))),
  };
  const runRender=selected=>renderWithCancellation({...common,
    ...(selected?{videoBitrate:short?'9M':'11M',binariesDirectory:selected.folder,
      ffmpegOverride:({args})=>acceleratedArgs(args,selected.encoder)}:{crf:18}),
    onProgress:({progress})=>emit(12+Math.round(progress*64),
      'Rendering '+label+(selected?' with '+selected.encoder:' with software H.264')),
  },signal);
  try{
    if(hardware){
      try{await withNativeEncoder(work,hardware,runRender);}
      catch(error){
        signal?.throwIfAborted();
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

async function broadcastCheckpointIdentity({chunks,composition,encoding,props,serveUrl,audio,browserExecutable}) {
  const browser=await ensureBrowser({browserExecutable,logLevel:'warn'});
  if(!browser.path) throw new Error('Remotion has no local browser for the chapter render.');
  const [bundle,engine,browserSha,soundtrack]=await Promise.all([
    bundleDigest(serveUrl),fileDigest(path.join(appRoot,'node_modules','@remotion','renderer','package.json')),
    fileDigest(browser.path),fileDigest(audio),
  ]);
  const {id,width,height,fps,durationInFrames}=composition;
  return renderFingerprint({bundle,engine,browserSha,soundtrack,props,chunks,id,width,height,fps,durationInFrames,encoding});
}

async function renderBroadcastChunks({chunks,common,audio,output,work,fps,emit,fingerprint,signal}) {
  const cache=await openRenderCheckpoints(path.join(work,'render-checkpoints'),fingerprint);
  const list=path.join(cache.directory,'join-'+randomUUID()+'.ffconcat');
  const files=[];
  let reusedChapters=0;
  const {width,height,durationInFrames}=common.composition;
  try {
    for (const [index,chunk] of chunks.entries()) {
      signal?.throwIfAborted();
      const count=chunk.end-chunk.start;
      const label=(index+1)+' of '+chunks.length+(chunk.title?' · '+chunk.title:'');
      const {file,reused}=await cache.materialize(index,chunk,{
        render:outputLocation=>renderWithCancellation({...common,muted:true,outputLocation,frameRange:[chunk.start,chunk.end-1],
          onProgress:({progress})=>emit(12+Math.round((chunk.start+progress*count)*75/durationInFrames),
            'Rendering chapter segment '+label),
        },signal),
        inspect:async file=>{
          const info=await probe(file);
          const [video]=info.streams;
          if(info.streams.length!==1||video.codec_type!=='video'||video.codec_name!=='h264'||video.width!==width||video.height!==height||
            video.r_frame_rate!==fps+'/1'||Number(video.nb_frames)!==count||!(Math.abs(Number(video.duration)-count/fps)<=.001)||
            !(Math.abs(Number(video.start_time))<=.001)) {
            throw new Error('Remotion chapter segment '+(index+1)+' did not match its exact frame range.');
          }
        },
      });
      if(reused) {
        reusedChapters++;
        emit(12+Math.round(chunk.end*75/durationInFrames),'Reusing verified chapter segment '+label);
      }
      files.push(path.basename(file));
    }
    signal?.throwIfAborted();
    const playlist=chunks.flatMap((chunk,index)=>[
      'file '+files[index],
      'duration '+((chunk.end-chunk.start)/fps).toFixed(6),
    ]);
    await writeFile(list,['ffconcat version 1.0',...playlist,''].join('\n'),'utf8');
    emit(88,'Joining the Remotion chapters with the continuous soundtrack');
    await run(binaries().ffmpeg,['-hide_banner','-nostdin','-v','error','-xerror','-y','-f','concat','-safe','1','-i',list,'-i',audio,
      '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-ac','2',
      '-t',String(durationInFrames/fps),'-movflags','+faststart',output],{timeout:720000,signal});
    return {resume:{reusedChapters,renderedChapters:chunks.length-reusedChapters},clear:cache.clear};
  } finally {
    await rm(list,{force:true}).catch(()=>{});
  }
}

async function renderBroadcast(project,work,emit,register,signal) {
  const props=await verifiedRenderProps(project);
  const audio=path.basename(project.mixPath)==='calibrated.flac'?project.mixPath:await balanceProgram(project.mixPath,work);
  const fps=framesPerSecond(project);
  const frameCount=Math.round(project.durationSeconds*fps);
  const chunks=broadcastRenderChunks(props.assets.generatedPlan.scenes,props.assets.generatedAudio?.sceneTimings,frameCount,fps);
  if(!chunks.length) {
    const programName='program-'+revision(project,props)+'.flac';
    await copyFile(audio,path.join(root,'public/cache',project.id,programName));
    props.assets.programUrl=localMediaUrl(register,'/cache/'+project.id+'/'+programName);
  }
  const serveUrl=await serveBundle();
  const render=options(bindDesktopMedia(props,register));
  const id=compositionId(project);
  const composition=await selectComposition({serveUrl,id,...render});
  const [width,height]=project.format==='short'?[1080,1920]:[1920,1080];
  if(composition.id!==id||composition.fps!==fps||composition.width!==width||composition.height!==height||
      composition.durationInFrames!==frameCount) {
    throw new Error('The Remotion composition does not match the 1080p'+fps+' broadcast timeline.');
  }
  const output=path.join(work,'export.mp4');
  const encoding={
    codec:'h264',crf:18,pixelFormat:'yuv420p',colorSpace:'bt709',audioCodec:'aac',audioBitrate:'192k',sampleRate:48000,
    hardwareAcceleration:'disable',imageFormat:'jpeg',jpegQuality:92,x264Preset:'fast',
    concurrency:Math.min(3,Math.max(1,Math.floor(os.availableParallelism()/3))),
  };
  const common={serveUrl,composition,...render,...encoding};
  let checkpoint;
  if(chunks.length) {
    // Hash the canonical local props before attaching temporary desktop media URLs.
    const fingerprint=await broadcastCheckpointIdentity({chunks,composition,encoding,props,serveUrl,audio,browserExecutable:render.browserExecutable});
    checkpoint=await renderBroadcastChunks({chunks,common,audio,output,work,fps,emit,fingerprint,signal});
  }
  else await renderWithCancellation({...common,outputLocation:output,
    onProgress:({progress})=>emit(12+Math.round(progress*77),'Rendering the 1080p'+fps+' Remotion master'),
  },signal);
  const plan=props.assets.generatedPlan;
  const spans=broadcastSceneSpans(plan.scenes,props.assets.generatedAudio?.sceneTimings,frameCount);
  // Expand every scene span into reframed sub-cuts of at most four seconds
  // (wide, close-up-crop, slow pan-left, slow pan-right, cycling). Videos built from only
  // 1–3 visual assets therefore still generate a verified multi-cut timeline:
  // each segment gets a unique scene id and a move-qualified signature, and
  // clip segments advance their source window so no two neighbours repeat.
  const visualCuts=spans.flatMap(({start,end,scene})=>{
    const shot=scene.subjectVisual;
    const assetSha256=shot.asset.sha256;
    const segments=kenBurnsSegments(start,end,fps);
    const playbackRate=Number(shot.playbackRate)>0?Number(shot.playbackRate):1;
    const baseSourceSeconds=shot.clip?Number(shot.sourceStartSeconds)||0:null;
    return segments.map((segment,segmentIndex)=>{
      const move=segment.move;
      const qualified=segments.length>1;
      let sourceFrame=null,sourceStartSeconds=null,sourceEndSeconds=null,signature;
      if(shot.clip) {
        const advance=(segment.startFrame-start)/fps*playbackRate;
        sourceStartSeconds=baseSourceSeconds+advance;
        sourceEndSeconds=sourceStartSeconds+(segment.endFrameExclusive-segment.startFrame)/fps*playbackRate;
        sourceFrame=Math.round(sourceStartSeconds*fps);
        signature=shot.kind+':'+assetSha256+'@'+sourceFrame;
      } else {
        signature=shot.kind+':'+assetSha256+(qualified?'#'+move:'');
      }
      return {sceneId:qualified?scene.sceneId+'__kb'+segmentIndex+'-'+move:scene.sceneId,
        startFrame:segment.startFrame,endFrameExclusive:segment.endFrameExclusive,kind:shot.kind,
        signature,assetSha256,cameraMove:move,kenBurnsSegment:segmentIndex,kenBurnsSegments:segments.length,
        sourceStartFrame:sourceFrame,sourceStartSeconds,sourceEndSeconds,
        label:shotLabel(shot),calloutBadge:scene.calloutBadge??null};
    });
  });
  return {output,chunks,plan,visualCuts,checkpoint};
}

function folderName(project) {
  if(project.productionMode==='kids_story') {
    const title=project.assets.kidsTimeline.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim().slice(0,80);
    return new Date().toISOString().replace(/[:.]/g,'')+'-'+title;
  }
  if(project.productionMode==='universal_studio') {
    const timestamp=new Date().toISOString().replace(/[:.]/g,'');
    const slug=projectSubject(project).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
      .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70).replace(/-+$/g,'');
    return timestamp+'-'+(slug||'studio-video');
  }
  const species=projectSubject(project).replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim().slice(0,70);
  const kind=project.format==='short'?' Short':' Wildlife Session';
  const date=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return species+kind+' - '+date;
}

function folderFiles(directory,hasNarration,isBroadcast,hasDialogue,hasSubtitles) {
  const names={video:'video.mp4',thumbnail:'thumbnail.png',title:'title.txt',description:'description.txt',tags:'tags.txt',metadata:'YouTube upload copy.txt',receipt:'render receipt.json',
    ...(hasNarration?{narration:'narration.wav'}:{}),...(hasDialogue?{dialogue:'dialogue.wav'}:{}),
    ...(isBroadcast?{review:'YouTube metadata and credits.md'}:{}),...(hasSubtitles?{subtitles:'subtitles.srt'}:{})};
  return {directory,...Object.fromEntries(Object.entries(names).map(([key,name])=>[key,path.join(directory,name)]))};
}

async function saveBundle(temporary,target,project,verification,{narration,dialogue}={}) {
  const isBroadcast=project.productionMode==='universal_studio';
  const subtitles=subtitlesFor(project);
  const pending=await mkdtemp(path.join(target,'.export-'));
  const drafts=folderFiles(pending,Boolean(narration),isBroadcast,Boolean(dialogue),Boolean(subtitles));
  let destination;
  try {
    const thumb=path.join(root,'public',normalizeCacheUrl(project.thumbnailUrl).slice(1));
    if(thumb.toLowerCase().endsWith('.png')) await copyFile(thumb,drafts.thumbnail);
    else await run(binaries().ffmpeg,['-hide_banner','-v','error','-y','-i',thumb,'-frames:v','1','-threads','1',drafts.thumbnail]);
    await copyFile(temporary,drafts.video);
    if(narration) {
      await copyFile(narration,drafts.narration);
      const {size:bytes}=await stat(/*turbopackIgnore: true*/ drafts.narration);
      verification.generatedMedia.audio={...verification.generatedMedia.audio,voiceover:{
        ...verification.generatedMedia.audio.voiceover,bytes,file:path.basename(drafts.narration),sha256:await fileDigest(drafts.narration),
      }};
    }
    if(dialogue) {
      await copyFile(dialogue.path,drafts.dialogue);
      const {size:bytes}=await stat(/*turbopackIgnore: true*/ drafts.dialogue);
      const sha256=await fileDigest(drafts.dialogue);
      if(sha256!==dialogue.sha256) throw new Error('The Kids Story dialogue changed after preparation. Rebuild the story.');
      verification.kidsAudio.voiceStem={file:path.basename(drafts.dialogue),bytes,sha256};
    }
    await Promise.all([
      writeFile(drafts.title,project.seo.title+'\n','utf8'),
      writeFile(drafts.description,project.seo.description+'\n','utf8'),
      writeFile(drafts.tags,project.seo.tags.join(', ')+'\n','utf8'),
      writeFile(drafts.metadata,project.seo.title+'\n\n'+project.seo.description+'\n\nTags\n'+project.seo.tags.join(', ')+'\n','utf8'),
      ...(isBroadcast?[writeFile(drafts.review,reviewCopy(project,verification),'utf8')]:[]),
      ...(subtitles?[writeFile(drafts.subtitles,subtitles,'utf8')]:[]),
    ]);
    const base=folderName(project);
    destination=path.join(target,base);
    for(let n=2;existsSync(/*turbopackIgnore: true*/ destination);n++) destination=path.join(target,base+' ('+n+')');
    const files=folderFiles(destination,Boolean(narration),isBroadcast,Boolean(dialogue),Boolean(subtitles));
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

function markdownLink(value,label) {
  return typeof value==='string'&&/^https?:\/\/[^<>\s]+$/i.test(value)?' ['+label+'](<'+value+'>)':'';
}

function reviewCopy(project,verification) {
  const chapters=verification.generatedMedia?.plan?.chapters??[];
  const usedImages=new Set(verification.visualCuts?.map(cut=>cut.assetSha256).filter(Boolean));
  const time=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,Math.floor(seconds)%60]
    .map(value=>String(value).padStart(2,'0')).join(':').replace(/^00:/,'');
  const oneLine=value=>String(value??'').replace(/\s+/g,' ').trim();
  const included=verification.sources.filter(source=>!['photo','clip'].includes(source.kind)||usedImages.has(source.sha256));
  const sources=[...new Set(included.map(source=>'- '+(oneLine(source.label)||oneLine(source.kind)||'Media')+' · '+
    (oneLine(source.credit)||'See source credit')+' · '+(oneLine(source.license)||'See source terms')+
    markdownLink(source.source,'Source')+markdownLink(source.licenseUrl,'License')))];
  const facts=[...new Set((verification.visualCuts??[]).flatMap(({calloutBadge:badge})=>{
    if(!badge||typeof badge!=='object'||!markdownLink(badge.sourceUrl,'Reference')) return [];
    return ['- '+oneLine(badge.value)+' · '+oneLine(badge.label)+markdownLink(badge.sourceUrl,'Reference')];
  }))];
  return ['# '+oneLine(project.seo.title),'','## Description','',project.seo.description,'','## Chapters','',
    ...(chapters.length?chapters.map(chapter=>'- '+time(chapter.startSeconds??0)+' '+oneLine(chapter.title)):['Single chapter.']),
    '','## Tags','',project.seo.tags.join(', '),'','## Credits and licenses','',
    ...(sources.length?sources:['Original studio graphics.']),...facts,''].join('\n');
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

export async function exportProject(project,work,emit,signal) {
  const start=Date.now();
  const isKids=project.productionMode==='kids_story';
  const isBroadcast=project.productionMode==='universal_studio';
  const dialogue=isKids?project.assets.kidsAudio?.voiceStem:null;
  if(isKids&&(!dialogue?.path||!/^[0-9a-f]{64}$/.test(dialogue.sha256)||await fileDigest(dialogue.path)!==dialogue.sha256)) {
    throw new Error('Kids Story has no verified local dialogue. Rebuild the story before rendering.');
  }
  const rendered=await mediaScope(register=>{
    return isBroadcast?renderBroadcast(project,work,emit,register,signal):visualMaster(project,work,emit,register,signal);
  });
  signal?.throwIfAborted();
  const visual=isBroadcast?null:rendered;
  const broadcast=isBroadcast?rendered:null;
  const temp=broadcast?.output??path.join(work,'export.mp4');
  if(!isBroadcast){
    emit(79,'Combining the soundtrack and H.264 video');
    const audio=isKids||path.basename(project.mixPath)==='calibrated.flac'?project.mixPath:await balanceProgram(project.mixPath,work);
    await mux(visual,audio,temp,project,time=>emit(79+Math.round(Math.min(1,time/project.durationSeconds)*9),'Packaging the MP4'));
  }
  emit(90,'Checking every frame and measuring the encoded audio');
  const verified=await mediaReceipt(temp,project,{signal});
  signal?.throwIfAborted();
  const sourceOnly=project.assets.fieldShort?.mode==='source-only'||Boolean(project.assets.synchronizedField);
  const universalExports=process.env.WWS_EXPORTS_DIR
    ?path.resolve(/*turbopackIgnore: true*/ process.env.WWS_EXPORTS_DIR)
    :path.join(root,'exports');
  const target=isBroadcast||isKids?universalExports:
    path.join(await desktop(),'Western Wildlife Exports');
  await mkdir(target,{recursive:true});
  const verification={
    ...verified,compositionId:compositionId(project),
    ...(isBroadcast?{renderProfile:broadcastProfile(project),narrationVerification:1,visualReviewVersion:2,
      visualCuts:broadcast.visualCuts,videoCrf:18,audioTargetKbps:192}:{visualMaster:visual}),
    ...(isBroadcast&&project.assets.generatedAudio?.timedBreaks?.length?{timedBreaks:project.assets.generatedAudio.timedBreaks}:{}),
    ...(isKids?{kidsStoryVerification:1,kidsTimeline:project.assets.kidsTimeline,kidsAudio:{
      voiceEngine:project.assets.kidsAudio.voiceEngine,lipSync:project.assets.kidsAudio.lipSync,
    }}:{}),
    ...(broadcast?.chunks.length?{
      renderChunks:broadcast.chunks.map(({start,end,chapter,title})=>({startFrame:start,endFrameExclusive:end,chapter,title})),
      renderResume:broadcast.checkpoint.resume,
    }:{}),
    elapsedSeconds:Math.round((Date.now()-start)/1000),renderedAt:new Date().toISOString(),
    format:project.format,productionMode:project.productionMode??'wildlife_youtube',title:project.seo.title,requestedLocation:project.location??null,
    ...(project.assets.fieldShort?{fieldShort:project.assets.fieldShort}:{}),
    ...(project.assets.synchronizedField?{synchronizedField:project.assets.synchronizedField}:{}),
    subject:projectSubject(project),searchQueries:project.queries??[],
    ...(project.assets.generatedPlan?{generatedMedia:{plan:isBroadcast?broadcast.plan:project.assets.generatedPlan,
      audio:project.assets.generatedAudio,sourceGap:project.assets.sourceGap}}:{}),
    sources:[...(project.assets.photos??[]),...(project.assets.clips??[]),...(project.assets.ownedAudioSources??[]),
      ...(project.assets.generatedAudio?.ownedNarrationSources??[]),
      project.assets.call,...(sourceOnly?[]:[project.assets.ambience,project.assets.background])]
      .filter(Boolean).map(({source,credit,license,licenseUrl,location,kind,label,audioRole,visualMatch,visualNote,sha256,width,height,sceneIds,contextSceneIds,missionIdentity})=>
        ({source,credit,license,licenseUrl,location,kind,label,audioRole,visualMatch,visualNote,sha256,width,height,sceneIds,contextSceneIds,missionIdentity})),
    perceptualReview:'Pending. Technical checks cover codec, duration, complete decode and audio levels.',
  };
  const narration=isBroadcast&&project.assets.generatedAudio?.voiceover?(project.assets.narrationPath??path.join(work,'narration-track.wav')):null;
  const saved=await saveBundle(temp,target,project,verification,{narration,dialogue});
  if(broadcast?.checkpoint) Object.defineProperty(saved,'clearRenderCheckpoints',{value:broadcast.checkpoint.clear});
  return saved;
}
