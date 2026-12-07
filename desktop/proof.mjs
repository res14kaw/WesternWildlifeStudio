import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {verifyReviewWorkspace} from './review-proof.mjs';
import {verifyCalendarWorkspace,verifyRenderResume} from './production-proof.mjs';
import {verifyCoyoteWorkspace} from './coyote-proof.mjs';
import {verifyKidsStory} from './kids-story-proof.mjs';
import {verifiedOfflineNarration,verifyEditor} from './editor-proof.mjs';
import {verifyEditorialCuts} from './editorial-proof.mjs';

export async function saveDesktopProof(file,proof) {
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,JSON.stringify(proof,null,2)+'\n');
}

export async function runDesktopProof(window,mode,details,proofFile) {
  const evaluate=code=>window.webContents.executeJavaScript(code,true);
  const call=(route,body)=>evaluate(`window.studio.request(${JSON.stringify(route)},${JSON.stringify(body)})`);
  const health=await call('health');
  if(!health.desktop||health.status!=='ready'||health.app!=='Western Wildlife Studio') {
    throw new Error('Desktop UI could not reach its local worker.');
  }
  for(let attempt=0;attempt<30;attempt++) {
    if(await evaluate("document.querySelector('.brand-lockup strong')?.textContent === 'Western Wildlife Studio'")) break;
    if(attempt===29) throw new Error('The installed React interface did not mount.');
    await wait(200);
  }
  const before=await call('studio');
  const proof={...details,ui:window.webContents.getURL(),health,projects:before.projects.length};
  if(mode==='editor') {
    if(!health.offline) throw new Error('The editor proof must run with offline production enabled.');
    await mkdir(path.dirname(proofFile),{recursive:true});
    return {...proof,editor:await verifyEditor({evaluate,call,projects:before.projects,proofFile}),passed:true};
  }
  if(mode==='editorial') return {...proof,editorial:await verifyEditorialCuts({evaluate,call,projects:before.projects,proofFile}),passed:true};
  if(['kids-story','kids-story-review','kids-story-resume'].includes(mode)) {
    await mkdir(path.dirname(proofFile),{recursive:true});
    const story=await verifyKidsStory({evaluate,call,projects:before.projects,proofMode:mode,proofFile});
    return {...proof,story,passed:true};
  }
  if(['coyote','coyote-preview','coyote-review'].includes(mode)) {
    await mkdir(path.dirname(proofFile),{recursive:true});
    const coyote=await verifyCoyoteWorkspace({evaluate,call,projects:before.projects,mode,proofFile});
    return {...proof,coyote,passed:true};
  }
  if(mode==='review') return {...proof,media:await verifyReviewWorkspace(evaluate,before.projects),passed:true};
  if(mode==='calendar') return {...proof,calendar:await verifyCalendarWorkspace(evaluate,call,before.projects,health.workspace),passed:true};
  if(['resume-prepare','checkpoint','resume'].includes(mode)) {
    return {...proof,...await verifyRenderResume(call,mode,health.workspace),passed:true};
  }
  if(mode==='youtube') {
    const status=await call('youtube/status',{});
    return {...proof,passed:status.connected&&status.channel?.id==='UC0ylLr49b5EY8PB3Zy5uybg',
      youtube:{connected:status.connected,state:status.state,channel:status.channel&&{id:status.channel.id,title:status.channel.title}}};
  }
  if(mode==='library') {
    const sample=before.projects.find(project=>project.status==='finished'&&project.export?.files?.video);
    if(!sample) throw new Error('No saved export is available to verify the existing library.');
    return {...proof,...await verifyPlayback(evaluate,sample.id),passed:true};
  }
  if(mode!=='offline'||!health.offline) throw new Error('Unknown or unavailable desktop verification mode.');
  const created=await call('projects',{
    prompt:'Make a 24-second landscape explainer on how a paper airplane glides',
    productionMode:'universal_studio',sourceMode:'illustrated',format:'long',offline:true,renderAfterPrepare:true,openOutput:false,
  });
  for(let attempt=0;attempt<120;attempt++) {
    await wait(2500);
    const project=(await call('studio')).projects.find(item=>item.id===created.id);
    if(!project||['failed','interrupted'].includes(project.status)) {
      throw new Error(project?.error??project?.message??'The local render stopped.');
    }
    if(project.status!=='finished') continue;
    const result=project.export;
    if(result.actualDuration!==24||result.width!==1920||result.height!==1080||result.compositionId!=='UniversalVideo'||
      !project.mediaQa?.passed||project.mediaQa.sha256!==result.sha256||!verifiedOfflineNarration(result.generatedMedia?.audio)) {
      throw new Error('The offline export did not satisfy the Remotion, speech and media checks.');
    }
    return {...proof,...await verifyPlayback(evaluate,project.id),passed:true,projectId:project.id,
      render:{file:result.files.video,receipt:result.files.receipt,sha256:result.sha256,composition:result.compositionId,
        dimensions:[result.width,result.height],duration:result.actualDuration,voice:result.generatedMedia.audio.voiceProvider}};
  }
  throw new Error('The offline render did not finish in five minutes.');
}

async function verifyPlayback(evaluate,id) {
  const proof=await evaluate(`(async()=>{
    const base='/api/projects/'+${JSON.stringify(id)};
    const video=await fetch(base+'/playback',{headers:{Range:'bytes=32-95'}});
    const metadata=await fetch(base+'/download/receipt',{method:'HEAD'});
    return {videoStatus:video.status,videoBytes:(await video.arrayBuffer()).byteLength,
      videoType:video.headers.get('content-type'),receiptStatus:metadata.status};
  })()`);
  if(proof.videoStatus!==206||proof.videoBytes!==64||proof.videoType!=='video/mp4'||proof.receiptStatus!==200) {
    throw new Error('The installed app could not read or seek the verified local export.');
  }
  return {playback:proof};
}
