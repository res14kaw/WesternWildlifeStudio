import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';

const prompt='Pip and Luma help a thirsty seed grow in the woodland garden.';
const mode='kids_story';

async function interact(phase,props) {
  const waitFor=async(description,check)=>{
    for(let attempt=0;attempt<240;attempt++) {
      const error=document.querySelector('[data-testid="remotion-preview-error"], .job-error[role="alert"]');
      if(error&&phase!=='open'&&phase!=='retry') throw new Error(error.textContent.trim());
      const result=check();
      if(result) return result;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('Kids Story did not show '+description+'.');
  };
  if(phase==='create') {
    const mode=await waitFor('the Create mode selector',()=>document.querySelector('#production-mode'));
    mode.value='kids_story';
    mode.dispatchEvent(new Event('change',{bubbles:true}));
    const prompt=await waitFor('the Kids Story prompt',()=>document.querySelector('#prompt'));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(prompt,props.prompt);
    prompt.dispatchEvent(new Event('input',{bubbles:true}));
    const build=await waitFor('an enabled Build preview button',()=>Array.from(document.querySelectorAll('form button'))
      .find(button=>!button.disabled&&button.textContent.trim()==='Build preview'));
    build.click();
    return;
  }
  if(phase==='preview') {
    const preview=await waitFor('the ready Remotion Player',()=>document.querySelector(
      '[data-testid="remotion-preview"][data-preview-state="ready"]'));
    await waitFor('the visibly drawn story',()=>preview.querySelector('[data-testid="kids-story-scene"]'));
    const play=await waitFor('the Remotion play button',()=>preview.querySelector('[aria-label="Play video"]'));
    play.click();
    const track=await waitFor('a decoded story soundtrack',()=>Array.from(preview.querySelectorAll('audio')).find(media=>
      media.currentSrc.includes('/cache/')&&media.readyState>=2&&!media.paused&&media.currentTime>.4));
    const result={storyStageDrawn:true,playedSeconds:track.currentTime,audioDuration:track.duration,
      audioBytesDecoded:track.webkitAudioDecodedByteCount};
    preview.querySelector('[aria-label="Pause video"]')?.click();
    return result;
  }
  if(phase==='render') {
    (await waitFor('the final MP4 action',()=>document.querySelector('[data-testid="render-final"]:enabled'))).click();
    return;
  }
  if(phase==='retry') {
    const retry=await waitFor('the interrupted render action',()=>Array.from(document.querySelectorAll('button'))
      .find(button=>!button.disabled&&button.textContent.trim()==='Resume render'));
    retry.click();
    await waitFor('the accepted retry',()=>!document.querySelector('.job-error[role="alert"]'));
    return;
  }
  if(phase==='open') {
    (await waitFor('Projects navigation',()=>Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='Projects'))).click();
    (await waitFor('the saved exact project',()=>document.querySelector('[data-project-id="'+props.id+'"]'))).click();
    return;
  }
  const media=await waitFor('the exact final player',()=>document.querySelector('[data-testid="final-review-player"]'));
  await waitFor('final MP4 metadata',()=>media.readyState>=1);
  if(new URL(media.src).searchParams.get('sha')!==props.sha256) throw new Error('The installed player opened another export version.');
  const seek=async time=>{
    media.currentTime=time;
    await waitFor('decodable frames at '+time+' seconds',()=>!media.seeking&&media.readyState>=2&&Math.abs(media.currentTime-time)<.3);
  };
  const capture=()=>{
    const canvas=document.createElement('canvas');
    canvas.width=720;
    canvas.height=405;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(media,0,0,720,405);
    const rgba=ctx.getImageData(0,0,720,405).data;
    let visible=0;
    for(let i=0;i<rgba.length;i+=4) if(rgba[i]*.2126+rgba[i+1]*.7152+rgba[i+2]*.0722>30) visible++;
    if(visible<720*405*.16) throw new Error('A sampled final frame is blank.');
    return canvas.toDataURL('image/png').split(',')[1];
  };
  await seek(3);
  const opening=capture();
  await seek(media.duration*.73);
  const later=capture();
  const start=media.currentTime;
  await media.play();
  await waitFor('final playback after seeking',()=>!media.paused&&media.currentTime>start+.5);
  media.pause();
  return {width:media.videoWidth,height:media.videoHeight,duration:media.duration,
    decodedVideoFrames:media.getVideoPlaybackQuality().totalVideoFrames,
    audioBytesDecoded:media.webkitAudioDecodedByteCount,advancedSeconds:media.currentTime-start,opening,later};
}

async function findProject(call,status) {
  const deadline=Date.now()+16*60_000;
  while(Date.now()<deadline) {
    const project=(await call('studio')).projects.find(row=>row.productionMode===mode&&row.prompt===prompt);
    if(project?.status===status) return project;
    if(['failed','interrupted'].includes(project?.status)) throw new Error(project.error||project.message);
    await wait(1500);
  }
  throw new Error('The Kids Story did not reach '+status+'.');
}

export async function verifyKidsStory({evaluate,call,projects,proofMode,proofFile}) {
  const inApp=(phase,props={})=>evaluate('('+interact.toString()+')('+JSON.stringify(phase)+','+JSON.stringify(props)+')');
  let preview;
  if(proofMode!=='kids-story') {
    const retry=proofMode==='kids-story-resume';
    const expected=retry?['failed','interrupted']:['finished'];
    if(projects.length!==1||!expected.includes(projects[0].status)||projects[0].productionMode!==mode||projects[0].prompt!==prompt) {
      throw new Error('Kids Story verification uses only the exact isolated story in the expected state.');
    }
    await inApp('open',{id:projects[0].id});
    if(retry) await inApp('retry');
  } else {
    if(projects.length) throw new Error('Kids Story creation verification needs an empty isolated workspace.');
    await inApp('create',{prompt});
    const prepared=await findProject(call,'ready');
    const timeline=prepared.assets?.kidsTimeline;
    if(!timeline||!timeline.scenes.some(scene=>scene.setting==='garden')||
      !timeline.scenes.flatMap(scene=>scene.lines).some(line=>line.mouthCues.some(cue=>cue.value!=='X'))||
      prepared.durationSeconds<55||prepared.durationSeconds>95||!prepared.offline) {
      throw new Error('The new prompt did not produce a verified local garden story.');
    }
    preview=await inApp('preview');
    if(preview.audioBytesDecoded===0||Math.abs(preview.audioDuration-prepared.durationSeconds)>.16) {
      throw new Error('The native storyboard preview audio differs from its prepared timeline.');
    }
    await writeFile(proofFile+'.preview.json',JSON.stringify({projectId:prepared.id,title:prepared.title,preview},null,2)+'\n');
    await inApp('render');
  }
  const finished=await findProject(call,'finished');
  const result=finished.export;
  if(result.compositionId!=='KidsStory'||result.width!==1920||result.height!==1080||result.frameRate!==30||
    !result.fullDecode||!finished.mediaQa?.passed||result.sha256!==finished.mediaQa.sha256||finished.youtubeUpload?.receipt?.videoId) {
    throw new Error('The finished MP4 did not pass the exact Kids Story media checks.');
  }
  const digest=createHash('sha256');
  for await(const buffer of createReadStream(result.files.video)) digest.update(buffer);
  if(digest.digest('hex')!==result.sha256) throw new Error('The Kids Story MP4 no longer matches its receipt.');
  const {opening,later,...playback}=await inApp('final',{sha256:result.sha256});
  if(playback.width!==1920||playback.height!==1080||!playback.decodedVideoFrames||playback.audioBytesDecoded===0) {
    throw new Error('The final Kids Story did not play picture and audio in the Windows app.');
  }
  const stills=[proofFile+'.opening.png',proofFile+'.later.png'];
  await Promise.all(stills.map((file,index)=>writeFile(file,Buffer.from([opening,later][index],'base64'))));
  return {projectId:finished.id,prompt,title:finished.title,preview,playback,stills,
    file:result.files.video,receipt:result.files.receipt,sha256:result.sha256,composition:result.compositionId,
    seconds:result.actualDuration,scenes:finished.assets.kidsTimeline.scenes.length,
    checks:finished.mediaQa.checks.map(({name,passed})=>({name,passed}))};
}
