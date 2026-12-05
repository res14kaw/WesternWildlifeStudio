import {enhancementPrompt, resolvePrompt} from './wildlife.mjs';

async function post(endpoint,headers,body,timeoutMs=7000) {
  const reply=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...headers},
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

const provider = {
  groq:(key,input)=>compatible('https://api.groq.com/openai/v1/chat/completions',key,'openai/gpt-oss-20b',input,
    {reasoning_effort:'low',max_tokens:320}),
  openRouter:(key,input)=>compatible('https://openrouter.ai/api/v1/chat/completions',key,'openrouter/free',input),
  async gemini(key,input) {
    const result=await post('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',{'x-goog-api-key':key},{
      contents:[{parts:[{text:input}]}],generationConfig:{maxOutputTokens:260,temperature:0.2,thinkingConfig:{thinkingLevel:'MINIMAL'}},
    },20000);
    return result.candidates?.[0]?.content?.parts?.find(part=>!part.thought && typeof part.text==='string')?.text;
  },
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

function makeLocalBrief(project) {
  if(!project.species) return project.prompt;
  const scope=project.location.requested?' in '+project.location.label:'';
  const words={ 'fast-fact':'fast-fact','ambient':'ambient','documentary':'documentary','relaxing':'relaxing' };
  const mood=words[project.vibe];
  const timing=project.format==='short'?project.durationSeconds+'-second '+mood+' Short':project.durationSeconds+'-second '+mood+' landscape video';
  return 'Make a '+timing+' about '+project.species.common+scope+(project.season?' in '+project.season:'');
}

function providerFailure(name,error) {
  const status=Number(error?.status);
  if(Number.isInteger(status) && status>=400 && status<=599){
    const detail=status===429?'Provider rate or project quota limit.':status===401||status===403
      ?'Provider rejected the key or project permissions.':status===404?'Provider model or endpoint not available for this project.'
        :'Provider rejected the request.';
    return {provider:name,code:'provider-http',httpStatus:status,detail};
  }
  if(error?.name==='AbortError' || error?.name==='TimeoutError') return {provider:name,code:'timeout',detail:'Provider timed out.'};
  return {provider:name,code:'unavailable',detail:'Provider did not return a usable response.'};
}

export async function refineBrief(prompt,settings,explicitProvider) {
  const project=await resolvePrompt(prompt);
  const baseline=makeLocalBrief(project);
  const task=enhancementPrompt(project.prompt)+'\n\nA phrasing that preserves the intended format and details: '+baseline;
  const order=explicitProvider ? (Object.hasOwn(provider,explicitProvider)?[explicitProvider]:[]) : ['openRouter','groq','gemini','pollinations'];
  const attempts=[];
  for(const name of order) {
    const key=settings[name];
    if(!key){
      if(explicitProvider) attempts.push({provider:name,code:'key-needed',detail:'No key is configured for this provider.'});
      continue;
    }
    let result;
    try{result=(await provider[name](key,task))?.trim();}
    catch(error){attempts.push(providerFailure(name,error));continue;}
    if(!result || result.length>600){
      attempts.push({provider:name,code:'invalid-response',detail:'Provider returned empty text or exceeded the brief length limit.'});
      continue;
    }
    const rewritten=await resolvePrompt(result).catch(()=>null);
    const sameSubject=project.species ? rewritten?.species?.scientific===project.species.scientific
      : rewritten && !rewritten.species && rewritten.subject?.toLowerCase()===project.subject?.toLowerCase()
        && rewritten.setting?.toLowerCase()===project.setting?.toLowerCase() && rewritten.audioKind===project.audioKind;
    const same=sameSubject && rewritten.durationSeconds===project.durationSeconds && rewritten.format===project.format &&
      rewritten.location?.label===project.location?.label && rewritten.vibe===project.vibe && rewritten.season===project.season;
    if(same) return {prompt:result,provider:name};
    attempts.push({provider:name,code:'intent-changed',detail:'Provider replied, but its rewrite changed the interpreted subject, setting, format, length or style.'});
  }
  return {prompt:baseline,provider:'local',...(attempts.length?{fallback:attempts}:{})};
}
