import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {binaries} from './media.mjs';
import {UNIVERSAL_STUDIO} from './production-mode.mjs';
import {programFile} from './studio-runtime.mjs';

const execute=promisify(execFile);
export const MEDIA_AUDIT_POLICY=7;
// 'Visual cut pacing' is a non-fatal QA warning: a finished MP4 is never
// discarded for a long visual hold alone (Ken Burns sub-cuts normally pass).
const WARNING_CHECKS=new Set(['Visual cut pacing']);

export function automaticUploadRequest(input,productionMode) {
  if(input==null) return null;
  if(productionMode!==UNIVERSAL_STUDIO) throw new Error('Automatic uploads are available only in Universal Studio.');
  if(!['private','dry-run'].includes(input.mode)) throw new Error('Choose private upload or dry run.');
  const {mode,selfDeclaredMadeForKids,containsSyntheticMedia}=input;
  if(typeof selfDeclaredMadeForKids!=='boolean'||typeof containsSyntheticMedia!=='boolean') {
    throw new Error('Choose the audience and realistic synthetic media settings for this video.');
  }
  return {mode,selfDeclaredMadeForKids,containsSyntheticMedia,state:'queued'};
}

export async function verifyUploadFile(proof) {
  const sha=createHash('sha256');
  for await (const bytes of createReadStream(proof.files.video)) sha.update(bytes);
  if (sha.digest('hex')!==proof.sha256) throw new Error('The current MP4 no longer matches its render receipt.');
}

export async function auditRenderedMedia(proof,root=process.cwd()) {
  if(!proof?.fullDecode||!proof.files?.video||!proof.files?.receipt||!proof.sha256) {
    return {passed:false,checks:[{name:'Render receipt',passed:false,detail:'A complete Remotion export is required.'}]};
  }
  const venv=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  const python=process.env.WWS_AUDIT_PYTHON || (existsSync(venv)?venv:
    (process.env.WWS_PYTHON||(process.platform==='win32'?'python':'python3')));
  const {ffmpeg,ffprobe}=binaries();
  const args=[process.env.WWS_APP_ROOT?programFile('scripts','studio_auditor.py'):path.join(root,'scripts','studio_auditor.py'),
    '--media',proof.files.video,'--receipt',proof.files.receipt,
    '--ffmpeg',ffmpeg,'--ffprobe',ffprobe];
  let stdout;
  let processFailure;
  try {
    ({stdout}=await execute(python,args,{windowsHide:true,timeout:720000,maxBuffer:256*1024}));
  } catch (error) {
    ({stdout}=error);
    processFailure=error;
  }
  try {
    const audit=JSON.parse(stdout);
    if(!Array.isArray(audit.checks)||typeof audit.passed!=='boolean'||audit.policyVersion!==MEDIA_AUDIT_POLICY) throw new Error('invalid report');
    if(audit.passed&&(audit.sha256!==proof.sha256||audit.compositionId!==proof.compositionId)) {
      return {passed:false,checks:[{name:'Render identity',passed:false,detail:'Audit identity differs from the Studio export.'}]};
    }
    if(audit.passed&&proof.narrationVerification===1&&audit.narrationVerification!==1) {
      return {passed:false,checks:[{name:'Narration policy',passed:false,detail:'The export receipt lost its narration verification marker.'}]};
    }
    if(audit.passed&&proof.visualReviewVersion!==undefined&&audit.visualReviewVersion!==proof.visualReviewVersion) {
      return {passed:false,checks:[{name:'Visual policy',passed:false,detail:'The export receipt lost its cut verification marker.'}]};
    }
    // Defensive normalization for audits recorded before pacing became a
    // warning: demote pacing failures to warnings instead of failing the MP4.
    for(const check of audit.checks) {
      if(!check.passed&&WARNING_CHECKS.has(check.name)) Object.assign(check,{warning:true,severity:'warning'});
    }
    audit.warnings=audit.checks.filter(check=>!check.passed&&check.warning).map(check=>check.name);
    if(audit.checks.every(check=>check.passed||check.warning)) audit.passed=true;
    return audit;
  } catch {
    let detail='The media auditor did not return a valid result.';
    if(processFailure?.code==='ENOENT') detail='The Python media auditor executable could not be started.';
    else if(processFailure?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') detail='The media audit exceeded its report size limit.';
    else if(processFailure?.killed||processFailure?.code==='ETIMEDOUT') detail='The media audit exceeded its 12-minute timeout.';
    return {passed:false,checks:[{name:'Media auditor',passed:false,detail}]};
  }
}

export function auditFailure(audit) {
  return (audit?.checks ?? []).filter(check=>!check.passed&&!check.warning&&!WARNING_CHECKS.has(check.name))
    .map(check=>check.name).slice(0,4).join(', ')||'media verification';
}

export function auditWarnings(audit) {
  return (audit?.checks ?? []).filter(check=>!check.passed&&(check.warning||WARNING_CHECKS.has(check.name)))
    .map(check=>check.name);
}
