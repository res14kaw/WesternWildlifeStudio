import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';

const prompt='Make a 24-second landscape explainer on how a paper airplane glides';
const editedCaption='Lift keeps the paper airplane gliding.';

export function verifiedOfflineNarration(audio) {
  const expected=process.env.WWS_PROOF_VOICE_PROVIDER;
  return audio?.narration===true&&(expected?audio.voiceProvider===expected:['kokoro','windows-sapi'].includes(audio.voiceProvider));
}

export async function editorPage(phase,params) {
  const button=(name,area=document)=>[...area.querySelectorAll('button')].find(item=>!item.disabled&&item.textContent.trim()===name);
  const find=async(description,read)=>{
    for(let attempt=0;attempt<200;attempt++) {
      const result=read();
      if(result) return result;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error(`The installed editor did not show ${description}.`);
  };
  const setInput=(element,value,type)=>{
    Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(element,String(value));
    element.dispatchEvent(new Event('input',{bubbles:true}));
  };
  if(phase==='open') {
    (await find('Projects',()=>button('Projects'))).click();
    (await find('the isolated proof project',()=>document.querySelector(`[data-project-id="${params.id}"]`))).click();
    return;
  }
  if(phase==='edit') {
    const editor=await find('the editable storyboard',()=>document.querySelector('[data-storyboard-editor]'));
    (await find('the scene reorder control',()=>editor.querySelector('[aria-label="Move scene 2 up"]:enabled'))).click();
    const scene=await find('the first editable scene after reordering',()=>editor.querySelector(
      `[aria-label="Scene 1"][data-scene-id="${params.firstScene}"] .storyboard-fields`));
    const caption=scene.querySelector('.storyboard-caption textarea');
    setInput(caption,'A temporary caption',HTMLTextAreaElement);
    (await find('undo for an unsaved caption',()=>button('Undo',editor))).click();
    await find('the restored empty caption',()=>caption.value==='');
    setInput(caption,params.caption,HTMLTextAreaElement);
    const target=editor.querySelector(`[aria-label="Scene ${params.trimIndex+1}"]`);
    if(!target.querySelector('.storyboard-fields')) target.querySelector('.storyboard-scene-title').click();
    const duration=await find('the editable duration field',()=>target.querySelector('input[type=number]'));
    setInput(duration,params.trimSeconds,HTMLInputElement);
    (await find('Apply edits',()=>button('Apply edits',editor))).click();
    return {reorderedInApp:true,undoBeforeSave:true,editedCaptionInApp:true,trimmedInApp:true};
  }
  if(phase==='button') {
    (await find(params.name,()=>button(params.name))).click();
    return;
  }
  if(phase==='render') {
    (await find('Render final MP4',()=>document.querySelector('[data-testid="render-final"]:enabled'))).click();
    return;
  }
  if(phase==='variant') {
    const form=await find('the portrait excerpt form',()=>[...document.querySelectorAll('form')].find(item=>button('Create 9:16 excerpt',item)));
    setInput(form.querySelector('input[type=number]'),params.startSeconds,HTMLInputElement);
    (await find('Create 9:16 excerpt',()=>button('Create 9:16 excerpt',form))).click();
    return;
  }
  const video=await find(params.selector,()=>document.querySelector(params.selector));
  if(video.closest('details')) video.closest('details').open=true;
  video.muted=true;
  await find('native video metadata',()=>video.readyState>=1);
  if(params.sha256&&new URL(video.src).searchParams.get('sha')!==params.sha256) {
    throw new Error('The video element points to a different final export.');
  }
  const start=video.duration*.30;
  video.currentTime=start;
  await find('a decoded frame after seeking',()=>!video.seeking&&video.readyState>=2&&Math.abs(video.currentTime-start)<.2);
  await video.play();
  await find('native video and audio playback',()=>!video.paused&&video.currentTime>start+.35&&
    video.getVideoPlaybackQuality().totalVideoFrames>0&&video.webkitAudioDecodedByteCount>0);
  video.pause();
  const canvas=document.createElement('canvas');
  canvas.width=160;
  canvas.height=90;
  const context=canvas.getContext('2d');
  context.drawImage(video,0,0,canvas.width,canvas.height);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
  let lit=0,darkest=255,brightest=0;
  for(let offset=0;offset<pixels.length;offset+=4) {
    const light=pixels[offset]*.2126+pixels[offset+1]*.7152+pixels[offset+2]*.0722;
    if(light>34) lit++;
    darkest=Math.min(light,darkest);
    brightest=Math.max(light,brightest);
  }
  const litFraction=lit/(canvas.width*canvas.height);
  if(litFraction<.015||brightest-darkest<28) {
    throw new Error(`The native video preview looks blank (lit fraction ${litFraction.toFixed(3)}, contrast ${(brightest-darkest).toFixed(1)}).`);
  }
  return {width:video.videoWidth,height:video.videoHeight,seconds:video.duration,decodedAudioBytes:video.webkitAudioDecodedByteCount,
    decodedVideoFrames:video.getVideoPlaybackQuality().totalVideoFrames,seekSeconds:start,litFraction};
}

export async function waitForProject(call,id,label,ready,checkUI) {
  const deadline=Date.now()+7*60_000;
  while(Date.now()<deadline) {
    const current=(await call('studio')).projects.find(item=>item.id===id);
    if(!current||current.error||['failed','interrupted'].includes(current.status)) {
      throw new Error(`${label}: ${current?.error||current?.message||'The proof project is unavailable.'}`);
    }
    const visibleError=await checkUI?.();
    if(visibleError) throw new Error(`${label}: ${visibleError}`);
    if(ready(current)) return current;
    await wait(1500);
  }
  throw new Error(`${label}: timed out while waiting for the production worker.`);
}

async function digest(file) {
  const hash=createHash('sha256');
  for await(const data of createReadStream(file)) hash.update(data);
  return hash.digest('hex');
}

async function verifyFiles(evaluate,project) {
  const result=await evaluate(`(async()=>{
    const base='/api/projects/'+${JSON.stringify(project.id)};
    const sha='?sha='+${JSON.stringify(project.export.sha256)};
    const [video,receipt,captions,alternateCaptions]=await Promise.all([
      fetch(base+'/playback'+sha,{headers:{Range:'bytes=32-95'}}),fetch(base+'/download/receipt'+sha),
      fetch(base+'/download/subtitles'+sha),fetch(${JSON.stringify(project.variant.subtitlesUrl)})
    ]);
    return {rangeStatus:video.status,rangeBytes:(await video.arrayBuffer()).byteLength,
      type:video.headers.get('Content-Type'),contentRange:video.headers.get('Content-Range'),
      receiptStatus:receipt.status,receiptSha:(await receipt.json()).sha256,
      subtitlesStatus:captions.status,subtitles:await captions.text(),
      variantSubtitlesStatus:alternateCaptions.status,variantSubtitles:await alternateCaptions.text()};
  })()`);
  if(result.rangeStatus!==206||result.rangeBytes!==64||result.type!=='video/mp4'||!/^bytes 32-95\/\d+$/.test(result.contentRange)||
      result.receiptStatus!==200||result.receiptSha!==project.export.sha256||result.subtitlesStatus!==200||
      result.variantSubtitlesStatus!==200||!result.subtitles.includes(editedCaption)||!result.variantSubtitles.includes(editedCaption)||
      !result.variantSubtitles.startsWith('1\n00:00:00,000 -->')) {
    throw new Error('The exact version’s range, receipt or subtitles could not be read through the Windows app.');
  }
  return {videoRange:[result.rangeStatus,result.rangeBytes,result.contentRange],receiptStatus:result.receiptStatus,
    subtitlesStatus:result.subtitlesStatus,variantSubtitlesStatus:result.variantSubtitlesStatus,rebaseVerified:true};
}

export async function verifyEditor({evaluate,call,projects,proofFile}) {
  if(projects.length) throw new Error('The editor proof requires an empty isolated workspace.');
  const app=(phase,params={})=>evaluate(`(${editorPage.toString()})(${JSON.stringify(phase)},${JSON.stringify(params)})`);
  const initial=await call('projects',{prompt,format:'long',productionMode:'universal_studio',sourceMode:'illustrated',
    offline:true,renderAfterPrepare:false,openOutput:false});
  const {id}=initial;
  const checkUI=()=>evaluate(`document.querySelector('.status-error, .storyboard-error[role="alert"]')?.textContent.trim()`);
  const expect=(label,ready)=>waitForProject(call,id,label,ready,checkUI);
  const progress=async stage=>writeFile(proofFile+'.progress.json',JSON.stringify({projectId:id,stage},null,2)+'\n');
  await progress('created');
  const prepared=await expect('Preparing the original cut',current=>current.status==='ready');
  const {storyboard}=prepared;
  if(!prepared.offline||storyboard?.fps!==30||storyboard.scenes.length<2||prepared.durationSeconds!==24) {
    throw new Error('The offline, 24-second storyboard was not available for editing.');
  }
  const order=[storyboard.scenes[1].id,storyboard.scenes[0].id,...storyboard.scenes.slice(2).map(scene=>scene.id)];
  const sceneTimings=prepared.assets.generatedAudio.sceneTimings;
  const allowance=scene=>{
    const index=storyboard.scenes.indexOf(scene);
    return scene.durationFrames*1000/storyboard.fps-(sceneTimings[index].voiceDurationMs??0);
  };
  const trim=[...storyboard.scenes].sort((first,second)=>allowance(second)-allowance(first))[0];
  const trimFrames=trim.durationFrames-1;
  const trimSeconds=Number((trimFrames/storyboard.fps).toFixed(3));
  await app('open',{id});
  const ui=await app('edit',{caption:editedCaption,firstScene:order[0],trimIndex:order.indexOf(trim.id),trimSeconds});
  const edited=await expect('Applying the scene edits',current=>current.status==='ready'&&current.storyboard.revision!==storyboard.revision);
  if(edited.storyboard.scenes.map(scene=>scene.id).join('/')!==order.join('/')||edited.storyboard.scenes[0].caption!==editedCaption||
      edited.storyboard.scenes.find(scene=>scene.id===trim.id).durationFrames!==trimFrames||!edited.canUndoEdit) {
    throw new Error('The saved storyboard did not preserve the scene order, exact trim and edited caption.');
  }
  await progress('storyboard-saved');
  await app('button',{name:'Render 540p draft'});
  const drafted=await expect('Rendering the 540p draft',current=>current.status==='ready'&&current.draft);
  const draftPlayback=await app('playback',{selector:'video[aria-label="Draft"]'});
  if(draftPlayback.width!==960||draftPlayback.height!==540||drafted.draft.compositionId!=='UniversalVideo'||drafted.export) {
    throw new Error('The draft did not use an isolated 540p Remotion output.');
  }
  await progress('draft-played');
  await app('render');
  const finished=await expect('Rendering the 1080p final',current=>current.status==='finished'&&current.export);
  const result=finished.export;
  const asText=await readFile(result.files.subtitles,'utf8');
  if(result.compositionId!=='UniversalVideo'||result.width!==1920||result.height!==1080||!result.fullDecode||
      result.frameRate!==30||!verifiedOfflineNarration(result.generatedMedia?.audio)||
      finished.mediaQa?.sha256!==result.sha256||!finished.mediaQa?.passed||
      finished.youtubeUpload?.receipt?.videoId||await digest(result.files.video)!==result.sha256||!asText.includes(editedCaption)) {
    throw new Error('The final local export, captions and exact media audit did not agree.');
  }
  const finalPlayback=await app('playback',{selector:'[data-testid="final-review-player"]',sha256:result.sha256});
  await progress('final-played');
  await app('variant',{startSeconds:.5});
  const variant=await expect('Rendering the 9:16 excerpt',current=>current.status==='finished'&&current.variant);
  const variantPlayback=await app('playback',{selector:'video[aria-label="Alternate format"]'});
  if(variant.variant.compositionId!=='StudioFormatVariant'||variant.variant.startFrame!==15||
      variant.variant.sourceSha256!==result.sha256||variant.export.sha256!==result.sha256||
      variantPlayback.width!==1080||variantPlayback.height!==1920||variant.youtubeUpload?.receipt?.videoId) {
    throw new Error('The portrait excerpt did not preserve the source proof and expected native format.');
  }
  const files=await verifyFiles(evaluate,variant);
  await progress('verified');
  return {projectId:id,prompt,ui,sceneOrder:order,trim:{sceneId:trim.id,from:trim.durationFrames,to:trimFrames,fps:30},
    draft:{...drafted.draft,playback:draftPlayback},final:{files:result.files,sha256:result.sha256,seconds:result.actualDuration,
      compositionId:result.compositionId,voiceProvider:result.generatedMedia.audio.voiceProvider,playback:finalPlayback},
    variant:{...variant.variant,playback:variantPlayback},fileProof:files};
}
