import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {setTimeout as pause} from 'node:timers/promises';

const base='http://127.0.0.1:3456/api/';

async function request(endpoint, body) {
  const response=await fetch(base+endpoint,{
    signal:AbortSignal.timeout(15000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
  });
  const result=await response.json();
  if(!response.ok) throw new Error(result.error || 'Studio request failed with HTTP '+response.status);
  return result;
}

async function main() {
  const args=process.argv.slice(2);
  const options=new Set(['--illustrated','--publish','--dry-run','--made-for-kids','--not-made-for-kids','--synthetic','--no-synthetic']);
  if(args.some(arg=>arg.startsWith('--')&&!options.has(arg))) throw new Error('Unrecognized generator option.');
  const prompt=args.filter(arg=>!options.has(arg)).join(' ').trim();
  if(!prompt) throw new Error('Usage: npm run generate:universal -- "Your video prompt" [--illustrated] [--publish | --dry-run]');
  const publish=args.includes('--publish');
  const dryRun=args.includes('--dry-run');
  const selected=(yes,no)=>{
    if(args.includes(yes)&&args.includes(no)) throw new Error('Choose one of '+yes+' or '+no+'.');
    return args.includes(yes)?true:args.includes(no)?false:undefined;
  };
  const madeForKids=selected('--made-for-kids','--not-made-for-kids');
  const synthetic=selected('--synthetic','--no-synthetic');
  if(publish&&!dryRun&&(madeForKids===undefined||synthetic===undefined)) {
    throw new Error('For Private upload, choose --made-for-kids or --not-made-for-kids and --synthetic or --no-synthetic.');
  }
  const automaticUpload=publish||dryRun?{mode:dryRun?'dry-run':'private',selfDeclaredMadeForKids:madeForKids??false,
    containsSyntheticMedia:synthetic??false}:undefined;
  const {app}=await request('health').catch(()=>{throw new Error('Start Western Wildlife Studio on this computer before running the generator.');});
  if(app!=='Western Wildlife Studio') throw new Error('Port 3456 did not identify as Western Wildlife Studio.');
  const {id}=await request('projects',{
    prompt,productionMode:'universal_studio',sourceMode:args.includes('--illustrated')?'illustrated':'auto',
    renderAfterPrepare:true,openOutput:false,automaticUpload,
  });
  const deadline=Date.now()+120*60_000;
  let last='';
  while(Date.now()<deadline) {
    const {projects}=await request('studio');
    const job=projects.find(project=>project.id===id);
    if(!job) throw new Error('The queued Studio project could not be located.');
    const current=job.status+' '+job.progress+'% '+job.message+(job.automaticUpload?.message?' · '+job.automaticUpload.message:'');
    if(current!==last){console.error(current);last=current;}
    if(job.status==='failed' || job.status==='interrupted') throw new Error(job.error || job.message);
    if(job.status==='finished') {
      const {files,sha256,compositionId,fullDecode,integratedLufs,generatedMedia,width,height,frameRate,actualDuration,renderProfile}=job.export;
      const dimensions=job.format==='short'?[1080,1920]:[1920,1080];
      const profileFps={'universal-broadcast-v1':60,'universal-cinematic-v1':30};
      if(!fullDecode || !['UniversalShort','UniversalVideo'].includes(compositionId) ||
          !Object.hasOwn(profileFps,renderProfile)||frameRate!==profileFps[renderProfile]||width!==dimensions[0]||height!==dimensions[1]) {
        throw new Error('The export did not pass the 1080p Universal Remotion gate.');
      }
      if(job.mediaQa&&!job.mediaQa.passed) throw new Error('Media QA blocked the export: '+job.mediaQa.checks.filter(check=>!check.passed).map(check=>check.name).join(', '));
      const upload=job.automaticUpload;
      if(automaticUpload&&['blocked','interrupted'].includes(upload?.state)) throw new Error(upload.message);
      if(automaticUpload&&!['dry-run','uploaded','review'].includes(upload?.state)){await pause(3000);continue;}
      if(dryRun&&(upload.state!=='dry-run'||upload.simulation?.simulation!==true||upload.videoId)) throw new Error('No verified offline upload simulation was returned.');
      const hash=createHash('sha256');
      for await(const bytes of createReadStream(files.video)) hash.update(bytes);
      if(hash.digest('hex')!==sha256) throw new Error('The saved MP4 hash differs from the render receipt.');
      console.log(JSON.stringify({id,video:files.video,thumbnail:files.thumbnail,receipt:files.receipt,sha256,compositionId,
        resolution:width+'x'+height,fps:frameRate,durationSec:actualDuration,integratedLufs,
        voice:generatedMedia?.audio?.voiceProvider,
        ...(upload?{upload}:{}),mediaQa:job.mediaQa?.passed??null},null,2));
      return;
    }
    await pause(3000);
  }
  throw new Error('Timed out waiting. Check the existing project '+id+' in Studio before retrying.');
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
