import {enhancementPrompt, resolvePrompt} from './wildlife.mjs';
import {parseOpenIntent} from './universal-intent.mjs';
import {UNIVERSAL_STUDIO} from './production-mode.mjs';
import {maximumVideoBriefLength,normalizeVideoBrief} from './video-brief.mjs';
import {generateGeminiText,geminiModel} from './gemini-provider.mjs';

const endpoints={ollama:'http://127.0.0.1:11434/api/chat',groq:'https://api.groq.com/openai/v1/chat/completions',
  openRouter:'https://openrouter.ai/api/v1/chat/completions'};
const zeroPriceRouter={max_price:{prompt:0,completion:0,request:0}};
const standardOrder=['ollama','openRouter','groq','gemini'];

async function post(endpoint,headers,body,timeoutMs=7000,fetchImpl=globalThis.fetch) {
  const reply=await fetchImpl(endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...headers},
    body:JSON.stringify(body),signal:AbortSignal.timeout(timeoutMs)});
  if (!reply.ok) {
    const error=new Error('Provider request failed.');
    error.status=reply.status;
    throw error;
  }
  return reply.json();
}

async function compatible(endpoint,key,model,input,options={}) {
  const result=await post(endpoint,{Authorization:'Bearer '+key},{
    model,messages:[{role:'user',content:input}],max_tokens:120,temperature:0.2,stream:false,...options,
  });
  return result.choices?.[0]?.message?.content;
}

function freeProjectConfirmed(settings,provider) {
  const flag='WWS_'+provider.toUpperCase()+'_FREE_TIER';
  return (settings?.[provider+'FreeTier']??(process.env[flag]==='1'))===true;
}

function localModel() {
  const configured=process.env.WWS_OLLAMA_MODEL;
  return typeof configured==='string'&&/^[\w.:-]{2,80}$/u.test(configured)&&!/cloud/i.test(configured)?configured:'llama3.2:3b';
}

function assistantText(answer) {
  return answer.choices?.[0]?.message?.content;
}

async function ollamaText(messages,{schema,maxTokens,fetchImpl}={}) {
  const promptBytes=Buffer.byteLength(JSON.stringify(messages),'utf8');
  const requiredContext=schema?Math.ceil(promptBytes/2)+Math.ceil(JSON.stringify(schema).length/3)+(maxTokens??180)+512:2048;
  const context=[2048,4096,8192,16384].find(size=>size>=requiredContext)??16384;
  const data=await post(endpoints.ollama,{}, {model:localModel(),messages,stream:false,keep_alive:0,
    ...(schema?{format:schema}:{}),options:{temperature:.28,num_ctx:context,num_predict:maxTokens??180}},
    schema?65000:12000,fetchImpl);
  return data.message?.content;
}

const provider = {
  ollama:(_key,input)=>ollamaText([{role:'user',content:input}]),
  groq:(key,input)=>compatible(endpoints.groq,key,'openai/gpt-oss-20b',input,
    {reasoning_effort:'low',max_tokens:320}),
  openRouter:(key,input)=>compatible(endpoints.openRouter,key,'openrouter/free',input,{provider:zeroPriceRouter}),
  gemini:generateGeminiText,
  async pollinations(key,input) {
    const response=await fetch('https://gen.pollinations.ai/v1/models',{signal:AbortSignal.timeout(4000)});
    if (!response.ok) throw new Error('Pollinations model list unavailable.');
    const models=(await response.json()).data || [];
    const free=models.find(item=>item.type==='chat' && /^0(?:\.0*)?$/.test(String(item.pricing?.prompt)) && /^0(?:\.0*)?$/.test(String(item.pricing?.completion)));
    if (!free) throw new Error('Pollinations advertises no zero-priced text model in its current list.');
    return compatible('https://gen.pollinations.ai/v1/chat/completions',key,free.id,input);
  },
  async openAI(key,input) {
    const result=await post('https://api.openai.com/v1/responses',{Authorization:'Bearer '+key},{
      model:'gpt-4.1-mini',input,max_output_tokens:100,store:false,
    });
    return result.output?.flatMap(item=>item.content??[]).find(item=>item.type==='output_text')?.text;
  },
};

export async function freeStoryboard({instruction,input,schema,accept,settings={},fetchImpl=globalThis.fetch,
  useOllama=true,maxTokens=2400,attempts=[],preferredProvider='auto'}) {
  if(!['auto','gemini'].includes(preferredProvider)) throw new Error('Unknown storyboard planner.');
  const geminiSelected=preferredProvider==='gemini';
  if(geminiSelected&&!settings.gemini) throw new Error('Gemini storyboard planning needs an API key. Configure Google Gemini in Studio’s provider settings.');
  if(geminiSelected&&!freeProjectConfirmed(settings,'gemini')) {
    throw new Error('Confirm your Google project has free-tier access, then set WWS_GEMINI_FREE_TIER=1 in the Studio workspace .env or environment.');
  }
  const messages=[{role:'system',content:instruction},{role:'user',content:input}];
  const json={type:'json_object'};
  const candidates={
    ollama:()=>ollamaText(messages,{schema,maxTokens,fetchImpl}),
    openRouter:async()=>assistantText(await post(endpoints.openRouter,{Authorization:'Bearer '+settings.openRouter},{
      model:'openrouter/free',provider:zeroPriceRouter,messages,response_format:json,max_tokens:maxTokens,temperature:.28,stream:false,
    },18000,fetchImpl)),
    groq:async()=>assistantText(await post(endpoints.groq,{Authorization:'Bearer '+settings.groq},{
      model:'openai/gpt-oss-20b',messages,response_format:json,reasoning_effort:'low',max_completion_tokens:maxTokens,temperature:.28,stream:false,
    },16000,fetchImpl)),
    gemini:()=>generateGeminiText(settings.gemini,input,{instruction,schema,maxTokens,fetchImpl}),
  };
  for(const name of geminiSelected?['gemini']:standardOrder) {
    if(name==='ollama'?!useOllama:!settings[name]||(['groq','gemini'].includes(name)&&!freeProjectConfirmed(settings,name))) continue;
    let raw;
    try {raw=await candidates[name]();} catch(error) {attempts.push(providerFailure(name,error));continue;}
    if(typeof raw!=='string'||!raw||raw.length>12000) {
      attempts.push({provider:name,code:'invalid-response',detail:'The provider did not return a usable storyboard.'});
      continue;
    }
    let parsed;
    try {parsed=JSON.parse(raw);} catch {
      attempts.push({provider:name,code:'invalid-json',detail:'The provider did not return complete storyboard JSON.'});
      continue;
    }
    const plan=accept(parsed,name);
    if(plan) return plan;
    attempts.push({provider:name,code:'storyboard-rejected',detail:'The storyboard failed its content or format checks.'});
  }
  if(geminiSelected) {
    const failure=attempts.at(-1);
    const status=failure?.httpStatus?' (HTTP '+failure.httpStatus+')':'';
    throw new Error('Gemini storyboard planning failed for '+geminiModel+status+'. '+failure.detail);
  }
  return null;
}

function makeLocalBrief(project) {
  if(!project.species) return project.prompt;
  const scope=project.location.requested?' in '+project.location.label:'';
  const words={ 'fast-fact':'fast-fact','ambient':'ambient','documentary':'documentary','relaxing':'relaxing' };
  const mood=words[project.vibe];
  const timing=project.format==='short'?project.durationSeconds+'-second '+mood+' Short':project.durationSeconds+'-second '+mood+' landscape video';
  return 'Make a '+timing+' about '+project.species.common+scope+(project.season?' in '+project.season:'');
}

function providerFailure(name,error) {
  if(name==='gemini'&&error?.geminiCode) return {provider:name,code:error.geminiCode,detail:error.message};
  const status=Number(error?.status);
  if(Number.isInteger(status) && status>=400 && status<=599){
    const wait=Number.isFinite(error?.retryAfterMs)?' Retry after '+Math.ceil(error.retryAfterMs/1000)+' seconds.':'';
    const detail=error?.schemaTooComplex?'Google rejected the storyboard schema because its constraints are too complex.':
      status===429?'Provider rate or project quota limit.'+wait:status===401||status===403||error?.badKey
      ?'Provider rejected the key or project permissions.':status===404?'Provider model or endpoint not available for this project.'
        :status===400?'Provider rejected the request parameters.':status>=500?'Provider service is temporarily unavailable.'+wait
          :'Provider rejected the request.';
    return {provider:name,code:'provider-http',httpStatus:status,detail};
  }
  if(error?.name==='AbortError' || error?.name==='TimeoutError') return {provider:name,code:'timeout',detail:'Provider timed out.'};
  return {provider:name,code:'unavailable',detail:'Provider did not return a usable response.'};
}

async function enhancementIntent(prompt) {
  const intent=parseOpenIntent(prompt);
  return intent.productionMode===UNIVERSAL_STUDIO?intent:resolvePrompt(prompt);
}

export async function refineBrief(prompt,settings={},explicitProvider) {
  const raw=normalizeVideoBrief(prompt);
  if(raw.length>600||/[\r\n]/u.test(raw)||
    /\b(?:cast|characters?|scenes?|acts?|chapters?|dialogue|timings?|pacing|transitions?|fades?|ad breaks?)\s*[:\d]|\b\d{1,2}:\d{2}\b/iu.test(raw)) {
    return {prompt:raw,provider:'local',preserved:true};
  }
  const project=await enhancementIntent(raw);
  const baseline=makeLocalBrief(project);
  const task=enhancementPrompt(project.prompt)+'\n\nA phrasing that preserves the intended format and details: '+baseline;
  const order=explicitProvider?(Object.hasOwn(provider,explicitProvider)?[explicitProvider]:[]):standardOrder;
  const attempts=[];
  for(const name of order) {
    const key=settings[name];
    if(name!=='ollama'&&!key){
      if(explicitProvider) attempts.push({provider:name,code:'key-needed',detail:'No key is configured for this provider.'});
      continue;
    }
    if(['groq','gemini'].includes(name)&&!freeProjectConfirmed(settings,name)) {
      if(explicitProvider) attempts.push({provider:name,code:'free-tier-unconfirmed',detail:'Configure a confirmed free-tier project before enabling inference.'});
      continue;
    }
    let result;
    try{result=(await provider[name](key,task))?.trim();}
    catch(error){attempts.push(providerFailure(name,error));continue;}
    if(!result || result.length>maximumVideoBriefLength){
      attempts.push({provider:name,code:'invalid-response',detail:'Provider returned empty text or exceeded the brief length limit.'});
      continue;
    }
    const rewritten=await enhancementIntent(result).catch(()=>null);
    const sameSubject=project.species ? rewritten?.species?.scientific===project.species.scientific
      : rewritten && !rewritten.species && rewritten.subject?.toLowerCase()===project.subject?.toLowerCase()
        && rewritten.setting?.toLowerCase()===project.setting?.toLowerCase() && rewritten.audioKind===project.audioKind;
    const same=sameSubject && rewritten.durationSeconds===project.durationSeconds && rewritten.format===project.format &&
      rewritten.location?.label===project.location?.label && rewritten.vibe===project.vibe && rewritten.season===project.season&&
      rewritten.productionMode===project.productionMode;
    if(same) return {prompt:result,provider:name};
    attempts.push({provider:name,code:'intent-changed',detail:'Provider replied, but its rewrite changed the interpreted subject, setting, format, length or style.'});
  }
  return {prompt:project.prompt,provider:'local',...(attempts.length?{fallback:attempts}:{})};
}
