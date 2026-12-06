import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const prompt='Create a 42-second Coyote Short in California.';

async function interact(phase,{prompt,id,sha256}={}) {
  const waitFor=async (description,check)=>{
    for(let attempt=0;attempt<150;attempt++) {
      const previewError=document.querySelector('[data-testid="remotion-preview-error"]');
      if(previewError) throw new Error(previewError.textContent.trim());
      const result=check();
      if(result) return result;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('The desktop did not show '+description+'.');
  };
  const button=(label,scope=document)=>[...scope.querySelectorAll('button')]
    .find(element=>element.textContent.trim()===label&&!element.disabled);
  const clock=(media)=>{
    if(media?.error) throw new Error('The desktop media could not decode (code '+media.error.code+').');
    return media?.readyState>=2&&!media.paused?media.currentTime:0;
  };

  if(phase==='create') {
    const field=await waitFor('the Create prompt',()=>document.querySelector('#prompt'));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,prompt);
    field.dispatchEvent(new Event('input',{bubbles:true}));
    (await waitFor('an enabled preview button',()=>button('Build preview'))).click();
    return;
  }

  if(phase==='open') {
    (await waitFor('the Projects view',()=>document.querySelector('.workflow-nav')&&
      button('Projects',document.querySelector('.workflow-nav')))).click();
    (await waitFor('the isolated Coyote export',()=>document.querySelector('[data-project-id="'+id+'"]'))).click();
    return;
  }

  if(phase==='preview') {
    const preview=await waitFor('the ready Remotion preview',()=>document.querySelector(
      '[data-testid="remotion-preview"][data-preview-state="ready"]'));
    const visual=await waitFor('a loaded photo or clip inside Remotion',()=>[...preview.querySelectorAll('img,video')]
      .find(element=>element.getBoundingClientRect().height>0&&
        (element instanceof HTMLImageElement?element.naturalWidth>0:element.videoWidth>0)));
    const play=await waitFor('the Remotion play control',()=>preview.querySelector('[aria-label="Play video"]'));
    play.click();
    const track=await waitFor('audible-track decoding and advancing preview time',()=>[...document.querySelectorAll('audio')]
      .find(element=>new URL(element.currentSrc||element.src,location.href).pathname.endsWith('/preview.m4a')&&
        !element.closest('[data-source-preview]')&&clock(element)>.35));
    const playback={visual:visual.tagName,visualWidth:visual.naturalWidth||visual.videoWidth,
      mediaUrl:visual.currentSrc||visual.src,audioUrl:track.currentSrc,audioDuration:track.duration,
      playedSeconds:track.currentTime,decodedAudioBytes:track.webkitAudioDecodedByteCount??null};
    preview.querySelector('[aria-label="Pause video"]')?.click();
    return playback;
  }

  if(phase==='render') {
    (await waitFor('an enabled final render button',()=>document.querySelector('[data-testid="render-final"]:enabled'))).click();
    return;
  }

  const player=await waitFor('the exact Final Review player',()=>document.querySelector('[data-testid="final-review-player"]'));
  await waitFor('downloaded MP4 metadata',()=>player.readyState>=1);
  if(new URL(player.src).searchParams.get('sha')!==sha256) throw new Error('Final Review opened a different export revision.');
  const jump=async seconds=>{
    player.currentTime=seconds;
    await waitFor('an exact seek to '+seconds+' seconds',()=>!player.seeking&&player.readyState>=2&&Math.abs(player.currentTime-seconds)<.3);
  };
  const capture=()=>{
    const canvas=document.createElement('canvas');
    canvas.height=480;
    canvas.width=Math.round(canvas.height*player.videoWidth/player.videoHeight);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(player,0,0,canvas.width,canvas.height);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const colors=new Set();
    let visible=0;
    for(let offset=0;offset<pixels.length;offset+=4) {
      const [red,green,blue]=[pixels[offset],pixels[offset+1],pixels[offset+2]];
      if(.2126*red+.7152*green+.0722*blue>28) visible++;
      colors.add((red>>5)*64+(green>>5)*8+(blue>>5));
    }
    const nonBlackFraction=visible/(pixels.length/4);
    if(colors.size<12||nonBlackFraction<.15) throw new Error('The exact MP4 contains a blank or nearly black sampled frame.');
    return {time:player.currentTime,colors:colors.size,nonBlackFraction,png:canvas.toDataURL('image/png').split(',')[1]};
  };
  await jump(.75);
  const opening=capture();
  await jump(player.duration/2);
  const midpoint=capture();
  const from=player.currentTime;
  await player.play();
  await waitFor('actual MP4 playback after seeking',()=>clock(player)>from+.5);
  const report={width:player.videoWidth,height:player.videoHeight,duration:player.duration,
    advancedSeconds:player.currentTime-from,decodedVideoFrames:player.getVideoPlaybackQuality().totalVideoFrames,
    decodedAudioBytes:player.webkitAudioDecodedByteCount??null,opening,midpoint};
  player.pause();
  return report;
}

async function waitForProject(call,match,status,minutes) {
  const end=Date.now()+minutes*60_000;
  let project;
  while(Date.now()<end) {
    project=(await call('studio')).projects.find(match);
    if(project?.status===status) return project;
    if(['failed','interrupted'].includes(project?.status)) {
      throw new Error(project.error||project.message||'Coyote production stopped.');
    }
    await wait(1500);
  }
  throw new Error('The Coyote project did not reach '+status+' in '+minutes+' minutes. '+(project?.message??''));
}

export async function verifyCoyoteWorkspace({evaluate,call,projects,mode,proofFile}) {
  const reviewOnly=mode==='coyote-review';
  if(reviewOnly?(projects.length!==1||projects[0].prompt!==prompt||projects[0].status!=='finished'):projects.length>0) {
    throw new Error(reviewOnly?'The Coyote review proof needs the completed isolated Coyote proof project.':
      'The Coyote proof requires a fresh separate Studio library with no projects.');
  }
  const inApp=(phase,props)=>evaluate('('+interact.toString()+')('+JSON.stringify(phase)+','+JSON.stringify(props??{})+')');
  if(!reviewOnly) await inApp('create',{prompt});
  const prepared=reviewOnly?projects[0]:await waitForProject(call,item=>item.prompt===prompt,'ready',12);
  const {assets,species}=prepared;
  if(prepared.productionMode!=='wildlife_youtube'||species?.scientific!=='Canis latrans'||prepared.durationSeconds!==42||
    !assets?.call?.url||!assets.call.license||!assets.call.source||!assets.mixUrl||
    !assets.photos.length&&!assets.clips.length||assets.photos.some(photo=>photo.generated)||assets.generatedPlan) {
    throw new Error('The automatic Coyote prompt did not resolve to the authentic call and local wildlife visuals.');
  }
  const result={projectId:prepared.id,productionMode:prepared.productionMode,subject:species.scientific,
    photos:assets.photos.length,clips:assets.clips.length,call:{source:assets.call.source,license:assets.call.license}};
  if(reviewOnly) {
    await inApp('open',{id:prepared.id});
  } else {
    const preview=await inApp('preview');
    if(!preview.mediaUrl.startsWith('studio://app/cache/')||!preview.audioUrl.startsWith('studio://app/cache/')||
      preview.audioDuration<41||preview.decodedAudioBytes===0) {
      throw new Error('The desktop Remotion preview did not decode the verified local picture and sound.');
    }
    result.preview=preview;
    if(mode==='coyote-preview') return result;
    await writeFile(proofFile+'.preview.json',JSON.stringify(result,null,2)+'\n');
    await inApp('render');
  }
  const finished=reviewOnly?prepared:await waitForProject(call,item=>item.id===prepared.id,'finished',25);
  const final=finished.export;
  if(final?.compositionId!=='WildlifeShort'||final.actualDuration!==42||final.frameRate!==30||final.videoFrames!==1260||
    !final.fullDecode||!finished.mediaQa?.passed||finished.mediaQa.sha256!==final.sha256||finished.youtubeUpload?.receipt?.videoId) {
    throw new Error('The Coyote export failed the exact Remotion and media QA checks.');
  }
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(final.files.video)) hash.update(chunk);
  if(hash.digest('hex')!==final.sha256) throw new Error('The exported file does not match its saved SHA-256.');
  const playback=await inApp('final',{sha256:final.sha256});
  if(playback.width!==1080||playback.height!==1920||Math.abs(playback.duration-42)>.1||
    !playback.decodedVideoFrames||playback.decodedAudioBytes===0) {
    throw new Error('The installed Final Review player did not decode the exact audiovisual export.');
  }
  for(const sample of ['opening','midpoint']) {
    const {png,...metadata}=playback[sample];
    const file=path.resolve(proofFile+'.'+sample+'.png');
    await writeFile(file,Buffer.from(png,'base64'));
    playback[sample]={...metadata,file};
  }
  return {...result,playback,render:{file:final.files.video,sha256:final.sha256,composition:final.compositionId,
    frames:final.videoFrames,integratedLufs:final.integratedLufs,truePeakDbtp:final.truePeakDbtp,fullDecode:final.fullDecode,
    checks:finished.mediaQa.checks.map(({name,passed})=>({name,passed}))}};
}
