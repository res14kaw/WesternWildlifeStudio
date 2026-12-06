import {hasCompleteFinalReview} from './final-review.mjs';

const studioChannel='UC0ylLr49b5EY8PB3Zy5uybg';
const videoIdPattern=/^[A-Za-z0-9_-]{11}$/;
const dayMs=86400000;

export const releaseSlots=Object.freeze([
  {id:'short-1',format:'short',label:'Short 1'},
  {id:'short-2',format:'short',label:'Short 2'},
  {id:'long',format:'long',label:'Full video'},
]);

const slotById=new Map(releaseSlots.map(slot=>[slot.id,slot]));

function canonicalZone(value) {
  if(typeof value!=='string'||!/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat('en-US',{timeZone:value}).resolvedOptions().timeZone;
  } catch(error) {
    if(error instanceof RangeError) return null;
    throw error;
  }
}

export function systemCalendarTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
}

function dateFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',calendar:'iso8601',numberingSystem:'latn'});
}

function dayKey(formatter,time) {
  const parts=Object.fromEntries(formatter.formatToParts(time).map(({type,value})=>[type,value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}

function dayAnchor(key) {
  return typeof key==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(key)?Date.parse(key+'T12:00:00Z'):NaN;
}

function validDay(key) {
  const date=dayAnchor(key);
  return Number.isFinite(date)&&new Date(date).toISOString().slice(0,10)===key;
}

function timeOf(instant) {
  return typeof instant==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(instant)?Date.parse(instant):NaN;
}

function safeReceipt(project) {
  const receipt=project.youtubeUpload?.receipt;
  return receipt?.channelId===studioChannel&&videoIdPattern.test(receipt.videoId??'')?receipt:null;
}

function newestReceipts(projects) {
  const byId=new Map();
  for(const project of projects) {
    const receipt=safeReceipt(project);
    if(!receipt) continue;
    const current=byId.get(receipt.videoId);
    const currentTime=timeOf(current?.receipt.verifiedAt)||0;
    const candidateTime=timeOf(receipt.verifiedAt)||0;
    if(!current||candidateTime>currentTime||(candidateTime===currentTime&&!receipt.visibilityConfirmed&&current.receipt.visibilityConfirmed)) {
      byId.set(receipt.videoId,{project,receipt});
    }
  }
  return byId;
}

function hasPlatformRecord(receipt) {
  if(!receipt?.visibilityConfirmed||!Number.isFinite(timeOf(receipt.verifiedAt))||receipt.pendingProcessing||receipt.releaseIssue) return false;
  return receipt.visibility==='scheduled'&&receipt.privacyStatus==='private'&&Number.isFinite(timeOf(receipt.publishAt))||
    receipt.visibility==='public'&&receipt.privacyStatus==='public';
}

function projectName(project,receipt) {
  return receipt?.title||project.seo?.title||project.export?.title||project.title||project.subject||project.prompt||'Untitled project';
}

function displayProject(project,receipt,now) {
  const base={project,id:project.id,title:projectName(project,receipt),videoId:receipt?.videoId,
    format:project.format,screen:receipt?.videoId?'publish':'review',verifiedAt:receipt?.verifiedAt};
  if(receipt?.pendingProcessing||project.youtubeUpload?.state==='uploading') {
    const processing=receipt?.pendingProcessing||project.youtubeUpload.phase==='processing';
    return {...base,state:processing?'processing':'uploading',label:processing?'Processing on YouTube':'Uploading privately'};
  }
  if(receipt?.visibilityConfirmed&&receipt.visibility==='public'&&receipt.privacyStatus==='public') {
    return {...base,state:'public',label:'Public',instant:timeOf(receipt.publishedAt)};
  }
  if(hasPlatformRecord(receipt)&&receipt.visibility==='scheduled') {
    const instant=timeOf(receipt.publishAt);
    return {...base,instant,state:instant>now?'scheduled':'refresh',label:instant>now?'Scheduled by YouTube':'Release status needs refresh'};
  }
  if(receipt?.releaseIssue||receipt?.thumbnailIssue||project.youtubeUpload?.state==='failed'||project.automaticUpload?.state==='blocked') {
    return {...base,state:'held',label:receipt?.privacyStatus==='private'?'Private · on hold':'On hold'};
  }
  if(receipt&&!receipt.visibilityConfirmed) return {...base,state:'held',label:'YouTube status unconfirmed'};
  if(receipt?.visibility==='private'&&receipt.privacyStatus==='private') {
    if(receipt.sha256!==project.export?.sha256) return {...base,state:'held',label:'Private · earlier export'};
    return hasCompleteFinalReview(project)?{...base,state:'private',label:'Private on YouTube'}:
      {...base,screen:'review',state:'held',label:'Private · review needed'};
  }
  if(receipt?.visibilityConfirmed&&receipt.visibility==='unlisted') return {...base,state:'unlisted',label:'Unlisted on YouTube'};
  if(project.status==='finished') {
    if(project.mediaQa&&!project.mediaQa.passed) return {...base,state:'held',label:'Media checks need attention'};
    return hasCompleteFinalReview(project)?{...base,state:'ready',label:'Ready for Private upload',screen:'publish'}:
      {...base,state:'held',label:'Final review needed'};
  }
  if(['failed','interrupted'].includes(project.status)) return {...base,state:'held',label:'Needs attention'};
  return {...base,state:'planned',label:'Local project'};
}

function normalizedCalendar(value) {
  const plans=new Map();
  for(const plan of Array.isArray(value?.plans)?value.plans:[]) {
    if(validDay(plan?.date)&&slotById.has(plan.slot)&&typeof plan.projectId==='string'&&plan.projectId) {
      plans.set(plan.date+'/'+plan.slot,{date:plan.date,slot:plan.slot,projectId:plan.projectId});
    }
  }
  return {timeZone:canonicalZone(value?.timeZone),plans:[...plans.values()]};
}

function replacePlan(state,date,slot,projectId,today,projects) {
  const target=projects.find(project=>project.id===projectId);
  if(!target||target.format!==slotById.get(slot).format) throw new Error('Choose a project that fits this release slot.');
  const receipts=newestReceipts(projects);
  const id=safeReceipt(target)?.videoId;
  if(id&&hasPlatformRecord(receipts.get(id)?.receipt)) throw new Error('This video already has a YouTube release. Keep its existing receipt.');
  const identities=new Set(projects.filter(project=>project.id===projectId||id&&safeReceipt(project)?.videoId===id).map(project=>project.id));
  const remaining=state.plans.filter(plan=>plan.date!==date||plan.slot!==slot);
  if(remaining.some(plan=>plan.date>=today&&identities.has(plan.projectId))) throw new Error('This project is already assigned. Clear its other planned slot first.');
  return [...remaining.filter(plan=>!identities.has(plan.projectId)),{date,slot,projectId}];
}

export function updatePostingCalendar(calendar,input,projects,{now=Date.now(),systemZone=systemCalendarTimeZone()}={}) {
  const state=normalizedCalendar(calendar);
  if(input?.action==='time-zone') {
    if(input.timeZone===null) return {...state,timeZone:null};
    const timeZone=canonicalZone(typeof input.timeZone==='string'?input.timeZone.trim():input.timeZone);
    if(!timeZone) throw new Error('Choose a valid time zone such as America/New_York, Asia/Manila, or UTC.');
    return {...state,timeZone};
  }
  if(!['assign','clear'].includes(input?.action)||!validDay(input.date)||!slotById.has(input.slot)) {
    throw new Error('Choose a valid calendar date and release slot.');
  }
  const {date,slot,projectId}=input;
  if(input.action==='clear') return {...state,plans:state.plans.filter(plan=>plan.date!==date||plan.slot!==slot)};
  const today=dayKey(dateFormatter(state.timeZone??systemZone),now);
  if(date<today) throw new Error('Choose today or a future date for a new plan.');
  return {...state,plans:replacePlan(state,date,slot,projectId,today,projects)};
}

function placeRelease(day,item) {
  const candidates=day.slots.filter(slot=>slot.format===item.format&&!slot.publication);
  const slot=candidates.find(row=>row.planned?.id===item.id||item.videoId&&row.planned?.videoId===item.videoId)??
    candidates.find(row=>!row.planned)??candidates[0];
  if(!slot) { day.extra.push(item); return; }
  slot.publication=item;
  if(slot.planned?.id===item.id||item.videoId&&slot.planned?.videoId===item.videoId) slot.planned=null;
}

export function buildPostingCalendar(projects,calendar,{now=Date.now(),systemZone=systemCalendarTimeZone()}={}) {
  const state=normalizedCalendar(calendar);
  const timeZone=state.timeZone??systemZone;
  const formatter=dateFormatter(timeZone);
  const today=dayKey(formatter,now);
  const first=dayAnchor(today);
  const earliest=new Date(first-7*dayMs).toISOString().slice(0,10);
  const days=Array.from({length:7},(_,i)=>({date:new Date(first+i*dayMs).toISOString().slice(0,10),
    slots:releaseSlots.map(slot=>({...slot,publication:null,planned:null})),extra:[]}));
  const byDate=new Map(days.map(day=>[day.date,day]));
  const receipts=newestReceipts(projects);
  const entries=new Map(projects.map(project=>{
    const recorded=safeReceipt(project);
    return [project.id,displayProject(project,recorded&&receipts.get(recorded.videoId).receipt,now)];
  }));
  const confirmed=[];
  const needsRefresh=[];
  for(const {project,receipt} of receipts.values()) {
    const item=displayProject(project,receipt,now);
    if(!Number.isFinite(item.instant)) continue;
    if(item.state==='refresh') {
      if(dayKey(formatter,item.instant)>=earliest) needsRefresh.push(item);
    } else if(hasPlatformRecord(receipt)) confirmed.push(item);
  }
  const assigned=new Set();
  const assignedVideos=new Set();
  for(const plan of state.plans) {
    const item=entries.get(plan.projectId);
    if(!item||plan.date<today||assigned.has(item.id)||item.videoId&&assignedVideos.has(item.videoId)) continue;
    assigned.add(item.id);
    if(item.videoId) assignedVideos.add(item.videoId);
    const slot=byDate.get(plan.date)?.slots.find(row=>row.id===plan.slot);
    if(slot&&slot.format===item.format) {
      const otherDay=item.state==='scheduled'&&dayKey(formatter,item.instant)!==plan.date;
      slot.planned=otherDay?{...item,state:'scheduled-elsewhere',label:'Scheduled on a different date'}:item;
    }
  }
  const dated=confirmed.sort((a,b)=>a.instant-b.instant).flatMap(item=>{
    const day=byDate.get(dayKey(formatter,item.instant));
    return day?[{day,item}]:[];
  });
  const hasMatchingPlan=({day,item})=>day.slots.some(row=>row.planned?.id===item.id||item.videoId&&row.planned?.videoId===item.videoId);
  for(const {day,item} of [...dated.filter(hasMatchingPlan),...dated.filter(row=>!hasMatchingPlan(row))]) {
    placeRelease(day,item);
  }
  const options={short:[],long:[]};
  const offeredVideos=new Set();
  for(const item of entries.values()) {
    if(!Object.hasOwn(options,item.format)||assigned.has(item.id)||['scheduled','public','refresh'].includes(item.state)||
      item.videoId&&(assignedVideos.has(item.videoId)||offeredVideos.has(item.videoId))) continue;
    if(item.videoId) offeredVideos.add(item.videoId);
    options[item.format].push(item);
  }
  return {today,timeZone,days,needsRefresh,options};
}
