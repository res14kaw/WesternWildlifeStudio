import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const legacyPrompt='Create a 42-second Coyote Short in California.';
const prompt='Create a 42-second Coyote Short in California with synchronized animal calls.';

async function interact(phase,{prompt,id,sha256,previewOnly,expectedMetadata}={}) {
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
    const label=previewOnly?'Build preview':'Create video';
    (await waitFor('an enabled '+label+' button',()=>button(label))).click();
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

  const player=await waitFor('the exact Final Review player',()=>document.querySelector('[data-testid="final-review-player"]'));
  await waitFor('downloaded MP4 metadata',()=>player.readyState>=1);
  if(new URL(player.src).searchParams.get('sha')!==sha256) throw new Error('Final Review opened a different export revision.');
  const copies=[];
  if(expectedMetadata) {
    const section=await waitFor('the YouTube details next to the player',()=>document.querySelector('section[aria-labelledby="package-heading"]'));
    for(const [label,text] of Object.entries(expectedMetadata)) {
      const copy=await waitFor('the Copy '+label+' control',()=>section.querySelector('button[aria-label="Copy '+label+'"]:enabled'));
      if(copy.closest('.metadata-field')?.querySelector('pre')?.textContent!==text) {
        throw new Error('The visible '+label+' is different from the final export metadata.');
      }
      copies.push(label);
    }
  }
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
  const review=document.querySelector('[data-testid="final-review"]');
  const playWithSound=expectedMetadata?await waitFor('Play with sound',()=>button('Play with sound',review)):button('Play with sound',review);
  const sample=async seconds=>{
    await jump(seconds);
    const picture=capture();
    const from=player.currentTime;
    if(playWithSound) {
      player.muted=true;
      player.volume=0;
      playWithSound.click();
    } else await player.play();
    await waitFor('unmuted MP4 playback after seeking',()=>!player.muted&&player.volume>0&&clock(player)>from+.5);
    const advancedSeconds=player.currentTime-from;
    player.pause();
    return {...picture,advancedSeconds};
  };
  const opening=await sample(.75);
  const midpoint=await sample(player.duration/2);
  return {width:player.videoWidth,height:player.videoHeight,duration:player.duration,
    advancedSeconds:midpoint.advancedSeconds,decodedVideoFrames:player.getVideoPlaybackQuality().totalVideoFrames,
    decodedAudioBytes:player.webkitAudioDecodedByteCount??null,unmuted:!player.muted&&player.volume>0,
    usedPlayWithSound:Boolean(playWithSound),copies,opening,midpoint};
}

async function waitForProject(call,match,stage,minutes,ready=project=>project?.status===stage) {
  const end=Date.now()+minutes*60_000;
  let project;
  while(Date.now()<end) {
    project=(await call('studio')).projects.find(match);
    if(['failed','interrupted'].includes(project?.status)) {
      throw new Error(project.error||project.message||'Coyote production stopped.');
    }
    if(ready(project)) return project;
    await wait(1500);
  }
  throw new Error('The Coyote project did not reach '+stage+' in '+minutes+' minutes. '+(project?.message??''));
}

function verifySynchronizedSource({assets,requiresSynchronizedWildlife}) {
  const field=assets.synchronizedField;
  const clip=assets.clips.find(candidate=>candidate.sha256===field?.sourceSha256);
  const call=assets.call;
  if(!requiresSynchronizedWildlife||field?.version!==1||!clip?.url||clip.source!==field.source||call.source!==field.source||
    clip.license!==call.license||clip.location!==call.location||!/California/i.test(field.location??'')||
    !/^[a-f0-9]{64}$/.test(clip.sha256)||!/^[a-f0-9]{64}$/.test(call.sha256)||clip.sha256===call.sha256||
    !/^[a-f0-9]{64}$/.test(field.mixSha256??'')||!Number.isInteger(field.segmentFrames)||field.segmentFrames<=0||
    !(field.callOnsetSeconds>=0&&field.callOnsetSeconds<1)) {
    throw new Error('The Coyote visual and retained call do not identify the same verified California capture.');
  }
  return {field,clipSha256:clip.sha256,callSha256:call.sha256};
}

function verifyMetadata(seo) {
  const {title,description,hashtags,tags}=seo??{};
  const tagsLength=tags?.map(tag=>tag.includes(' ')?'"'+tag+'"':tag).join(',').length;
  const hashtagLine=description?.trimEnd().split('\n').at(-1);
  if(!title||[...title].length>=60||!Array.isArray(hashtags)||hashtags.length<4||hashtags.length>5||
    hashtagLine!==hashtags.join(' ')||!hashtags.every(tag=>/^#[\p{L}\d]+$/u.test(tag))||
    !Array.isArray(tags)||tags.length<12||tags.length>15||tagsLength>500||
    !hashtags.some(tag=>/^#coyote/i.test(tag))||!tags.some(tag=>/coyote/i.test(tag))) {
    throw new Error('The Coyote output is missing its generated YouTube title, hashtags or search tags.');
  }
  return {title,description,hashtags,tags};
}

export async function verifyCoyoteWorkspace({evaluate,call,projects,mode,proofFile}) {
  const reviewOnly=mode==='coyote-review';
  const previewOnly=mode==='coyote-preview';
  if(reviewOnly?(projects.length!==1||![legacyPrompt,prompt].includes(projects[0].prompt)||projects[0].status!=='finished'):projects.length>0) {
    throw new Error(reviewOnly?'The Coyote review proof needs the completed isolated Coyote proof project.':
      'The Coyote proof requires a fresh separate Studio library with no projects.');
  }
  const inApp=(phase,props)=>evaluate('('+interact.toString()+')('+JSON.stringify(phase)+','+JSON.stringify(props??{})+')');
  if(!reviewOnly) await inApp('create',{prompt,previewOnly});
  const prepared=reviewOnly?projects[0]:await waitForProject(call,item=>item.prompt===prompt,previewOnly?'ready':'prepared',12,
    project=>previewOnly?project?.status==='ready':Boolean(project?.assets?.synchronizedField));
  const {assets,species}=prepared;
  if(prepared.productionMode!=='wildlife_youtube'||species?.scientific!=='Canis latrans'||prepared.durationSeconds!==42||
    !assets?.call?.url||!assets.call.license||!assets.call.source||!assets.mixUrl||
    !assets.photos.length&&!assets.clips.length||assets.photos.some(photo=>photo.generated)||assets.generatedPlan) {
    throw new Error('The automatic Coyote prompt did not resolve to the authentic call and local wildlife visuals.');
  }
  const strict=prepared.prompt===prompt;
  const synchronized=strict?verifySynchronizedSource(prepared):null;
  const seo=strict?verifyMetadata(prepared.seo):null;
  const result={projectId:prepared.id,prompt:prepared.prompt,productionMode:prepared.productionMode,subject:species.scientific,
    photos:assets.photos.length,clips:assets.clips.length,call:{source:assets.call.source,license:assets.call.license}};
  if(synchronized) Object.assign(result,{synchronized,metadata:seo});
  if(reviewOnly) {
    await inApp('open',{id:prepared.id});
  } else if(previewOnly) {
    const preview=await inApp('preview');
    if(!preview.mediaUrl.startsWith('studio://app/cache/')||!preview.audioUrl.startsWith('studio://app/cache/')||
      preview.audioDuration<41||preview.decodedAudioBytes===0) {
      throw new Error('The desktop Remotion preview did not decode the verified local picture and sound.');
    }
    result.preview=preview;
    return result;
  } else {
    await writeFile(proofFile+'.prepared.json',JSON.stringify(result,null,2)+'\n');
  }
  const finished=reviewOnly?prepared:await waitForProject(call,item=>item.id===prepared.id,'finished',25);
  const final=finished.export;
  if(final?.compositionId!=='WildlifeShort'||final.actualDuration!==42||final.frameRate!==30||final.videoFrames!==1260||
    !final.fullDecode||!finished.mediaQa?.passed||finished.mediaQa.sha256!==final.sha256||finished.youtubeUpload?.receipt?.videoId) {
    throw new Error('The Coyote export failed the exact Remotion and media QA checks.');
  }
  if(strict&&(!final.synchronizedField||final.synchronizedField.sourceSha256!==synchronized.clipSha256||
    final.synchronizedField.mixSha256!==synchronized.field.mixSha256||
    !final.sources?.some(source=>source.kind==='clip'&&source.sha256===synchronized.clipSha256)||
    !final.sources?.some(source=>source.kind==='call'&&source.sha256===synchronized.callSha256))) {
    throw new Error('The exact Remotion receipt lost the verified synchronized visual or audio source.');
  }
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(final.files.video)) hash.update(chunk);
  if(hash.digest('hex')!==final.sha256) throw new Error('The exported file does not match its saved SHA-256.');
  if(strict&&final.title!==seo.title) throw new Error('The saved YouTube title disagrees with the reviewed project.');
  const playback=await inApp('final',{sha256:final.sha256,expectedMetadata:strict?{
    title:seo.title,description:seo.description,'search tags':seo.tags.join(', '),
  }:null});
  if(playback.width!==1080||playback.height!==1920||Math.abs(playback.duration-42)>.1||
    !playback.decodedVideoFrames||playback.decodedAudioBytes===0||!playback.unmuted||
    strict&&(!playback.usedPlayWithSound||playback.copies.length!==3)) {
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
