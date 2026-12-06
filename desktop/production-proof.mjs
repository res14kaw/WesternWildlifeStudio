import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

async function calendarPage(shortId,longId) {
  const waitFor=async selector=>{
    for(let attempt=0;attempt<100;attempt++) {
      const found=document.querySelector(selector);
      if(found) return found;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('Calendar view is missing '+selector);
  };
  const nav=document.querySelector('.workflow-nav');
  [...nav.querySelectorAll('button')].find(item=>item.textContent.trim()==='Publishing').click();
  const calendar=await waitFor('[data-posting-calendar]');
  const days=[...calendar.querySelectorAll('[data-calendar-day]')];
  if(days.length!==7) throw new Error('The calendar must show seven days.');
  const today=days[0].dataset.calendarDay;
  for(const [slot,id] of [['short-1',shortId],['long',longId]]) {
    const card='[data-calendar-day="'+today+'"] [data-calendar-slot="'+slot+'"]';
    if(document.querySelector(card)?.dataset.slotStatus==='planned') continue;
    const select=await waitFor(card+' [data-calendar-plan-choice]:not(:disabled)');
    select.value=id;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    await waitFor(card+'[data-slot-status="planned"]');
  }
  const count=status=>calendar.querySelectorAll('[data-slot-status="'+status+'"]').length;
  return {date:today,days:days.length,planned:count('planned'),open:count('open'),
    confirmed:count('scheduled')+count('public')};
}

export async function verifyCalendarWorkspace(evaluate,call,projects,workspace) {
  const short=projects.find(project=>project.format==='short'&&project.status==='finished');
  const long=projects.find(project=>project.format==='long'&&project.status==='finished');
  if(!short||!long||projects.some(project=>project.youtubeUpload?.receipt?.videoId)) {
    throw new Error('Calendar verification requires local-only Short and long video fixtures.');
  }
  const args=[short.id,long.id].map(value=>JSON.stringify(value)).join(',');
  const view=await evaluate('('+calendarPage.toString()+')('+args+')');
  const calendar=JSON.parse(await readFile(path.join(workspace,'data','posting-calendar.json'),'utf8'));
  const saved=(await call('studio')).calendar;
  if(view.days!==7||view.confirmed!==0||view.planned!==2||view.open!==19||
    JSON.stringify(saved)!==JSON.stringify(calendar)||calendar.plans?.length!==2) {
    throw new Error('Local posting plans did not persist separately from YouTube receipts.');
  }
  return {...view,plannedProjects:[short.id,long.id],persisted:true};
}

async function waitForProject(call,id,onProject) {
  const deadline=Date.now()+9*60*1000;
  while(Date.now()<deadline) {
    const {projects}=await call('studio');
    const project=projects.find(item=>item.id===id);
    if(!project||project.status==='failed') throw new Error(project?.error??'The verification project is unavailable.');
    const result=await onProject(project);
    if(result) return result;
    await wait(2000);
  }
  throw new Error('The local render verification timed out.');
}

async function completedChapter(directory) {
  const revisions=await readdir(directory,{withFileTypes:true}).catch(error=>{
    if(error.code==='ENOENT') return [];
    throw error;
  });
  for(const entry of revisions.filter(item=>item.isDirectory())) {
    const revision=path.join(directory,entry.name);
    const files=await readdir(revision);
    const completed=files.find(name=>/^chapter-\d+\.json$/i.test(name));
    if(!completed) continue;
    const marker=JSON.parse(await readFile(path.join(revision,completed),'utf8'));
    if(/^[a-f0-9]{64}$/.test(marker.sha256??'')) return marker;
  }
  return null;
}

export async function verifyRenderResume(call,mode,workspace) {
  if(mode==='resume-prepare') {
    const {id}=await call('projects',{
      prompt:'Make a 181-second 1080p30 landscape explainer on why a paper airplane glides',
      productionMode:'universal_studio',sourceMode:'illustrated',format:'long',offline:true,renderAfterPrepare:false,openOutput:false,
    });
    return waitForProject(call,id,project=>{
      if(project.status!=='ready') return null;
      if(project.durationSeconds!==181) throw new Error('The prepared project needs an exact 181-second active duration.');
      return {projectId:id,duration:project.durationSeconds,scenes:project.assets.generatedPlan.scenes.length};
    });
  }
  const id=process.env.WWS_DESKTOP_RESUME_PROJECT;
  if(!/^[a-f0-9-]{36}$/i.test(id??'')) throw new Error('Supply the isolated render project ID.');
  const project=(await call('studio')).projects.find(item=>item.id===id);
  if(mode==='checkpoint') {
    if(project?.status!=='ready') throw new Error('The isolated test project is not prepared.');
    await call('projects/'+id+'/render',{});
    const directory=path.join(workspace,'data','work',id,'render-checkpoints');
    return waitForProject(call,id,async current=>{
      if(current.status==='finished') throw new Error('The render finished before the restart checkpoint was observed.');
      const checkpoint=await completedChapter(directory);
      return checkpoint?{projectId:id,checkpoint}:null;
    });
  }
  if(project?.status!=='interrupted'||project.lastAction!=='render') {
    throw new Error('A restart must recognize the incomplete test render.');
  }
  await call('projects/'+id+'/resume-render',{});
  return waitForProject(call,id,current=>{
    if(current.status!=='finished') return null;
    const output=current.export;
    if(!current.mediaQa?.passed||current.mediaQa.sha256!==output.sha256||output.actualDuration!==181||
      output.compositionId!=='UniversalVideo'||!output.renderResume?.reusedChapters) {
      throw new Error('The final MP4 did not pass media QA or did not reuse a verified chapter.');
    }
    return {projectId:id,render:output.renderResume,duration:output.actualDuration,sha256:output.sha256,files:output.files};
  });
}
