import {createHash,randomUUID} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const origin='http://127.0.0.1:8188';
const localNodes=new Set([
  'CheckpointLoaderSimple','CLIPTextEncode','CLIPTextEncodeSDXL','CLIPLoader','DualCLIPLoader','VAELoader','UNETLoader',
  'LoraLoader','LoraLoaderModelOnly','EmptyLatentImage','EmptySD3LatentImage','ModelSamplingFlux','FluxGuidance',
  'KSampler','KSamplerAdvanced','RandomNoise','KSamplerSelect','BasicGuider','CFGGuider','BasicScheduler',
  'SamplerCustom','SamplerCustomAdvanced','ConditioningZeroOut','ConditioningConcat','VAEDecode','VAEDecodeTiled',
  'LatentUpscale','LatentUpscaleBy','ImageScale','ImageScaleBy','PreviewImage','SaveImage',
]);
const seedInput={KSampler:'seed',KSamplerAdvanced:'noise_seed',RandomNoise:'noise_seed'};
const apiNodeId=value=>typeof value==='string'&&/^[1-9]\d{0,8}$/.test(value);

function outputLocator(image,prefix) {
  if(image?.type!=='output'||typeof image.filename!=='string'||typeof image.subfolder!=='string')return null;
  const folder=image.subfolder.replace(/\\/g,'/');
  if(folder!=='WesternWildlifeStudio'||!image.filename.startsWith(prefix+'_')||!/^studio-[0-9a-f-]+_\d{1,12}_\.png$/i.test(image.filename))return null;
  return new URLSearchParams({filename:image.filename,subfolder:folder,type:'output'});
}

function prepareWorkflow(raw,clipNode) {
  if(!raw||Array.isArray(raw)||typeof raw!=='object')return null;
  const nodes=Object.entries(raw);
  const clip=raw[clipNode];
  if(!nodes.length||nodes.length>100||clip?.class_type!=='CLIPTextEncode'||typeof clip.inputs?.text!=='string'||
    !nodes.every(([id,node])=>apiNodeId(id)&&localNodes.has(node?.class_type)&&
      node.inputs&&typeof node.inputs==='object'&&!Array.isArray(node.inputs)))return null;
  const outputs=nodes.filter(([,node])=>node.class_type==='SaveImage').map(([id])=>id);
  return outputs.length?{raw,outputs}:null;
}

async function runLocalWorkflow(workflow,clipNode,project,scene,{fetchImpl,timeoutMs,pollMs}) {
  const stop=AbortSignal.timeout(timeoutMs);
  const send=(suffix,options={})=>fetchImpl(new URL(suffix,origin),{
    ...options,signal:stop,redirect:'error',credentials:'omit',cache:'no-store',
  });
  const graph=structuredClone(workflow.raw);
  const prefix='studio-'+randomUUID();
  const identity=String(project.prompt)+'|'+scene.sceneId;
  const seed=createHash('sha256').update(identity).digest().readUInt32LE();
  const story=project.generatedPlan?.storyBrief;
  const positive=[scene.authoredDirection??scene.exactVisualQuery??scene.exactVisualEntities?.[0],
    story?.artStyle,project.subject,project.setting,
    story?.vehicle,scene.narrationText??scene.caption,'original illustrated scene',project.generatedPlan?.style]
    .filter(value=>typeof value==='string'&&value);
  graph[clipNode].inputs.text=positive.join('. ').slice(0,1000);
  graph[clipNode].inputs.text=graph[clipNode].inputs.text||'Original editorial illustration';
  for(const node of Object.values(graph)) {
    const key=seedInput[node.class_type];
    if(key&&Number.isInteger(node.inputs[key]))node.inputs[key]=seed;
  }
  for(const id of workflow.outputs)graph[id].inputs.filename_prefix='WesternWildlifeStudio/'+prefix;
  const queued=await send('/prompt',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({prompt:graph,client_id:prefix})});
  if(!queued.ok)return null;
  const {prompt_id:jobId}=await queued.json();
  if(typeof jobId!=='string'||!/^[0-9a-f-]{36}$/i.test(jobId))return null;
  while(!stop.aborted) {
    const poll=await send('/history/'+encodeURIComponent(jobId));
    if(!poll.ok)return null;
    const entry=(await poll.json())[jobId];
    if(entry?.status?.status_str==='error')return null;
    for(const id of workflow.outputs) {
      for(const image of entry?.outputs?.[id]?.images??[]) {
        const locator=outputLocator(image,prefix);
        if(!locator)continue;
        const downloaded=await send('/view?'+locator);
        if(downloaded.ok&&/^image\/png(?:;|$)/i.test(downloaded.headers.get('content-type')??''))return downloaded;
        await downloaded.body?.cancel();
      }
    }
    if(entry?.status?.completed)return null;
    await delay(pollMs,undefined,{signal:stop});
  }
  return null;
}

export async function configuredLocalComfyUI({env=process.env,fetchImpl=globalThis.fetch,timeoutMs=40_000,pollMs=700}={}) {
  const workflowFile=env.WWS_COMFYUI_WORKFLOW;
  const clipNode=env.WWS_COMFYUI_CLIP_NODE;
  if(!workflowFile||!apiNodeId(clipNode))return null;
  try {
    const info=await stat(workflowFile);
    if(!info.isFile()||info.size>256*1024)return null;
    const workflow=prepareWorkflow(JSON.parse((await readFile(workflowFile,'utf8')).replace(/^\ufeff/,'')),clipNode);
    if(!workflow)return null;
    let available=true;
    return async (project,scene)=>{
      if(!available||scene.visualMode==='diagram')return null;
      try {
        const result=await runLocalWorkflow(workflow,clipNode,project,scene,{fetchImpl,timeoutMs,pollMs});
        available=Boolean(result);
        return result;
      } catch {
        available=false;
        return null;
      }
    };
  } catch {
    return null;
  }
}
