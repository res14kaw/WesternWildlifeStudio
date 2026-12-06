async function reviewPage(id,recording) {
  const waitFor=async(selector,predicate=Boolean)=>{
    for(let attempt=0;attempt<120;attempt++) {
      const element=document.querySelector(selector);
      if(element&&predicate(element)) return element;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('Review element did not become ready: '+selector);
  };
  const button=(label,scope)=>[...scope.querySelectorAll('button')].find(item=>item.textContent.trim()===label);
  button('Projects',document.querySelector('.workflow-nav')).click();
  (await waitFor('[data-project-id="'+id+'"]')).click();
  const sources=await waitFor('[data-source-preview]');
  const visual=await waitFor('[data-source-preview-asset]',node=>node.tagName==='IMG'?node.naturalWidth>0:node.readyState>=1);
  const trackSelector='[data-source-recording="'+recording+'"]';
  const track=await waitFor(trackSelector);
  const trackResponse=await fetch(track.src,{headers:{Range:'bytes=0-63'}});
  track.muted=true;
  await track.play();
  await waitFor(trackSelector,node=>node.currentTime>0);
  track.pause();

  const final=await waitFor('[data-testid="final-review"]');
  const playerSelector='[data-testid="final-review-player"]';
  const player=await waitFor(playerSelector,node=>node.readyState>=1);
  const thumbnail=await waitFor('img[alt="Final export thumbnail"]',node=>node.naturalWidth>0);
  const midpoint=await waitFor('[data-review-stop="midpoint"]');
  midpoint.click();
  await waitFor(playerSelector,node=>!node.seeking&&Math.abs(node.currentTime-node.duration/2)<1);
  const seekTime=player.currentTime;
  player.muted=true;
  await player.play();
  await waitFor(playerSelector,node=>node.currentTime>seekTime&&node.readyState>=2);
  player.pause();
  const phone=button('Phone preview',final);
  phone.click();
  await waitFor('.final-review-phone');
  const range=await fetch(player.src,{headers:{Range:'bytes=32-95'}});
  const stale=new URL(player.src);
  stale.searchParams.set('sha','0'.repeat(64));
  return {duration:player.duration,width:player.videoWidth,height:player.videoHeight,seekTime,
    markers:[...final.querySelectorAll('[data-review-stop]')].map(node=>node.dataset.reviewStop),
    sourceVisual:visual.tagName,sourceHasCredits:/License|Public domain/i.test(sources.textContent),
    sourceAudio:trackResponse.status,sourceAudioType:trackResponse.headers.get('content-type'),
    sourceAudioDuration:track.duration,videoStatus:range.status,videoBytes:(await range.arrayBuffer()).byteLength,
    wrongVersionStatus:(await fetch(stale,{method:'HEAD'})).status,
    thumbnailWidth:thumbnail.naturalWidth,phonePreview:phone.getAttribute('aria-pressed'),
    reviewPending:final.textContent.includes('Final review pending')};
}

export async function verifyReviewWorkspace(evaluate,projects) {
  const ids=(process.env.WWS_DESKTOP_REVIEW_PROJECTS??'').split(',').filter(Boolean);
  const pair=ids.map(id=>projects.find(project=>project.id===id));
  if(pair.length!==2||pair[0]?.format!=='short'||!pair[0].assets?.call?.url||
    pair[1]?.durationSeconds<300||pair.some(project=>project?.status!=='finished')) {
    throw new Error('Review verification needs a finished recording-based Short and a finished documentary of at least five minutes.');
  }
  const results=[];
  for(const [index,project] of pair.entries()) {
    const args=[project.id,index===0?'Species recording':'mix'].map(value=>JSON.stringify(value)).join(',');
    const result=await evaluate('('+reviewPage.toString()+')('+args+')');
    if(!result.sourceHasCredits||result.sourceAudio!==206||result.videoStatus!==206||result.videoBytes!==64||
      result.wrongVersionStatus!==404||result.phonePreview!=='true'||!result.reviewPending||
      !result.markers.includes('seam')||Math.abs(result.duration-project.export.actualDuration)>1) {
      throw new Error('Installed review failed for '+project.id+': '+JSON.stringify(result));
    }
    results.push({projectId:project.id,sha256:project.export.sha256,composition:project.export.compositionId,...result});
  }
  return results;
}
