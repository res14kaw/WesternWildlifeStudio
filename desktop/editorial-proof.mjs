import {writeFile} from 'node:fs/promises';
import {editorPage,waitForProject} from './editor-proof.mjs';

export async function verifyEditorialCuts({evaluate,call,projects,proofFile}) {
  const bird=projects[0];
  if(projects.length!==1||bird.status!=='ready'||bird.format!=='short'||bird.export||bird.automaticUpload||
    bird.assets?.fieldShort?.version!==1||bird.assets.fieldShort.sourceSha256!==bird.assets.call?.sha256) {
    throw new Error('The editorial proof needs one fresh, locally prepared recording-based Short.');
  }
  const demo=await call('projects',{
    prompt:'Make a 24-second landscape explainer on how a paper airplane glides',
    productionMode:'universal_studio',sourceMode:'illustrated',format:'long',offline:true,renderAfterPrepare:false,
  });
  const interact=(phase,params={})=>evaluate(`(${editorPage.toString()})(${JSON.stringify(phase)},${JSON.stringify(params)})`);
  const results=[];
  for(const project of [bird,demo]) {
    const until=(label,ready)=>waitForProject(call,project.id,label,ready);
    const prepared=await until('Editorial preparation',item=>item.status==='ready');
    await interact('open',{id:project.id});
    await interact('button',{name:'Render 540p draft'});
    const draft=await until('Rough cut',item=>item.status==='ready'&&item.draft);
    if(draft.export||draft.draft.seconds!==Math.min(20,prepared.durationSeconds)) {
      throw new Error('The rough cut must be a separate opening sample.');
    }
    const draftPlayback=await interact('playback',{selector:'video[aria-label="Draft"]'});
    await writeFile(proofFile+'.progress.json',JSON.stringify({projectId:project.id,stage:'rough-cut-played',draft:draft.draft,draftPlayback},null,2)+'\n');
    await interact('render');
    const finished=await until('Final MP4',item=>item.status==='finished'&&item.export);
    const {export:video}=finished;
    const finalPlayback=await interact('playback',{selector:'[data-testid="final-review-player"]',sha256:video.sha256});
    const audio=video.generatedMedia?.audio;
    const field=video.fieldShort;
    const cuts=video.visualCuts?.map(({startFrame,endFrameExclusive})=>endFrameExclusive-startFrame);
    if(!video.fullDecode||finished.mediaQa?.sha256!==video.sha256||!finished.mediaQa?.passed||finished.youtubeUpload?.receipt?.videoId||
        (project===bird?(video.compositionId!=='WildlifeShort'||video.width!==1080||video.height!==1920||field?.version!==1||
          field.sourceSha256!==bird.assets.call.sha256||field.callOnsetSeconds>1):
          (video.compositionId!=='UniversalVideo'||video.width!==1920||video.height!==1080||video.actualDuration!==24||
            audio?.voiceProvider!=='kokoro'||audio.narrationTake?.mode!=='continuous'||!cuts?.length||new Set(cuts).size<2))) {
      throw new Error('The exact local export did not meet the editorial media checks.');
    }
    results.push({projectId:project.id,media:video.files.video,receipt:video.files.receipt,sha256:video.sha256,
      composition:video.compositionId,seconds:video.actualDuration,frameRate:video.frameRate,
      draft:draft.draft,draftPlayback,finalPlayback,field,cuts,narrationTake:audio?.narrationTake});
  }
  return results;
}
