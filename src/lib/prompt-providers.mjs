import {enhancementPrompt, resolvePrompt} from './wildlife.mjs';

async function post(endpoint,headers,body) {
  const reply=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...headers},
    body:JSON.stringify(body),signal:AbortSignal.timeout(7000)});
  if (!reply.ok) throw new Error('Provider unavailable (HTTP '+reply.status+').');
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
    });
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

export async function refineBrief(prompt,settings,explicitProvider) {
  const project=await resolvePrompt(prompt);
  const task=enhancementPrompt(project.prompt);
  const order=explicitProvider && Object.hasOwn(provider,explicitProvider)?[explicitProvider]:['openRouter','groq','gemini','pollinations'];
  if(explicitProvider==='openAI' && !settings.openAI) throw new Error('Add an OpenAI API key in settings before using the OpenAI API.');
  for(const name of order) {
    const key=settings[name];
    if(!key) continue;
    try {
      const result=(await provider[name](key,task))?.trim();
      if(!result || result.length>600) continue;
      const rewritten=await resolvePrompt(result);
      const sameSubject=project.species ? rewritten.species?.scientific===project.species.scientific
        : !rewritten.species && rewritten.subject?.toLowerCase()===project.subject?.toLowerCase()
          && rewritten.setting?.toLowerCase()===project.setting?.toLowerCase() && rewritten.audioKind===project.audioKind;
      const same=sameSubject && rewritten.durationSeconds===project.durationSeconds && rewritten.format===project.format &&
        rewritten.location?.label===project.location?.label && rewritten.vibe===project.vibe && rewritten.season===project.season;
      if(same) return {prompt:result,provider:name};
    } catch {}
  }
  return {prompt:makeLocalBrief(project),provider:'local'};
}
