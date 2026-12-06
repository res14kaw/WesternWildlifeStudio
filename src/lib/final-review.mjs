import {VISUAL_LOOP_SECONDS} from './scene-timing.mjs';

export const reviewChecks=Object.freeze([
  {key:'listening',label:'I listened to the final audio.'},
  {key:'visual',label:'I checked the picture, captions, and thumbnail.'},
  {key:'transitions',label:'I checked transitions and the ending or loop seam.'},
  {key:'rights',label:'I checked the sources, licenses, and credits.'},
]);

function hasChecks(checks) {
  return Boolean(checks)&&reviewChecks.every(({key})=>typeof checks[key]==='boolean');
}

export function reviewForExport(project) {
  const record=project?.finalReview;
  const identified=typeof record?.reviewer==='string'&&record.reviewer.trim()&&Number.isFinite(Date.parse(record.reviewedAt));
  return project?.status==='finished'&&Boolean(project.export?.sha256)&&record?.sha256===project.export.sha256&&
    identified&&hasChecks(record.checks)?record:null;
}

export function hasCompleteFinalReview(project) {
  const review=reviewForExport(project);
  return Boolean(review)&&reviewChecks.every(({key})=>review.checks[key]);
}

export function createFinalReview(project,input) {
  const proof=project.export;
  if(project.status!=='finished'||!proof?.files?.video||!proof.sha256||input.sha256!==proof.sha256) {
    throw new Error('Open the current final MP4 before saving a review.');
  }
  if(typeof input.reviewer!=='string'||!input.reviewer.trim()||input.reviewer.trim().length>80||/[\u0000-\u001f\u007f]/.test(input.reviewer)) {
    throw new Error('Enter the reviewer’s name, up to 80 characters.');
  }
  if(!hasChecks(input.checks)) throw new Error('Record each final review check explicitly.');
  return {sha256:proof.sha256,reviewer:input.reviewer.trim(),reviewedAt:new Date().toISOString(),
    checks:Object.fromEntries(reviewChecks.map(({key})=>[key,input.checks[key]]))};
}

export function finalReviewStops(project,duration) {
  if(!Number.isFinite(duration)||duration<=0) return [];
  const lead=Math.min(2,duration/4);
  const stops=[{id:'start',label:'Start',time:0},{id:'midpoint',label:'Midpoint',time:duration/2}];
  const proof=project.export;
  const chapterFrame=proof.renderChunks?.[1]?.startFrame;
  const chapter=Number.isFinite(chapterFrame)?chapterFrame/proof.frameRate:proof.generatedMedia?.plan?.chapters?.[1]?.startSeconds;
  if(Number.isFinite(chapter)&&chapter>0&&chapter<duration) {
    stops.push({id:'seam',label:'Chapter transition',time:Math.max(0,chapter-lead)});
  } else if(proof.productionMode!=='universal_studio'&&proof.format==='long'&&duration>VISUAL_LOOP_SECONDS+lead) {
    stops.push({id:'seam',label:'Visual loop transition',time:VISUAL_LOOP_SECONDS-lead});
  } else if(proof.format==='short') {
    stops.push({id:'seam',label:'Play end into start',time:duration-lead,acrossEnd:lead});
  } else {
    const cut=(proof.visualCuts?.[1]?.startFrame??proof.generatedMedia?.audio?.sceneTimings?.[1]?.startFrame)/proof.frameRate;
    if(Number.isFinite(cut)&&cut>0&&cut<duration) {
      stops.push({id:'seam',label:'Scene transition',time:Math.max(0,cut-lead)});
    }
  }
  return [...stops,{id:'end',label:'Ending',time:duration-lead}];
}
