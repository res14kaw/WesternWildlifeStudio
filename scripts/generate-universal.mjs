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
  const prompt=args.filter(arg=>arg!=='--illustrated').join(' ').trim();
  if(!prompt) throw new Error('Usage: npm run generate:universal -- "Your video prompt" [--illustrated]');
  const {app}=await request('health').catch(()=>{throw new Error('Start Western Wildlife Studio on this computer before running the generator.');});
  if(app!=='Western Wildlife Studio') throw new Error('Port 3456 did not identify as Western Wildlife Studio.');
  const {id}=await request('projects',{
    prompt,productionMode:'universal_studio',sourceMode:args.includes('--illustrated')?'illustrated':'auto',
    renderAfterPrepare:true,openOutput:false,
  });
  const deadline=Date.now()+120*60_000;
  let last='';
  while(Date.now()<deadline) {
    const {projects}=await request('studio');
    const job=projects.find(project=>project.id===id);
    if(!job) throw new Error('The queued Studio project could not be located.');
    const current=job.status+' '+job.progress+'% '+job.message;
    if(current!==last){console.error(current);last=current;}
    if(job.status==='failed' || job.status==='interrupted') throw new Error(job.error || job.message);
    if(job.status==='finished') {
      const {files,sha256,compositionId,fullDecode,integratedLufs,generatedMedia}=job.export;
      if(!fullDecode || !['UniversalShort','UniversalVideo'].includes(compositionId)) throw new Error('The export did not pass the universal Remotion gate.');
      const hash=createHash('sha256');
      for await(const bytes of createReadStream(files.video)) hash.update(bytes);
      if(hash.digest('hex')!==sha256) throw new Error('The saved MP4 hash differs from the render receipt.');
      console.log(JSON.stringify({id,video:files.video,receipt:files.receipt,sha256,compositionId,integratedLufs,
        voice:generatedMedia?.audio?.voiceProvider},null,2));
      return;
    }
    await pause(3000);
  }
  throw new Error('Timed out waiting. Check the existing project '+id+' in Studio before retrying.');
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
