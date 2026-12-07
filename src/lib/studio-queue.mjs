const actions = new Set(['prepare','render','swap','storyboard','mix','draft','variant']);

export function restoreStudioQueue(projects) {
  const jobs=[];
  for(const project of projects) {
    const job=project.queuedJob;
    if(project.status==='queued'&&job?.id===project.id&&actions.has(job.action)&&Number.isSafeInteger(job.position)) {
      jobs.push(job);
      continue;
    }
    delete project.queuedJob;
    if(['queued','preparing','rendering','swapping'].includes(project.status)) {
      project.status='interrupted';
      project.message='Interrupted by shutdown. Retry from the saved project files.';
    }
  }
  jobs.sort((a,b)=>a.position-b.position);
  jobs.forEach((job,index)=>{job.position=index;});
  return jobs;
}

export function orderStudioQueue(jobs,id,delta) {
  const current=jobs.findIndex(job=>job.id===id);
  const next=current+delta;
  if(current<0) throw new Error('Only waiting projects can be moved.');
  if(next>=0&&next<jobs.length) [jobs[current],jobs[next]]=[jobs[next],jobs[current]];
  jobs.forEach((job,index)=>{job.position=index;});
}
