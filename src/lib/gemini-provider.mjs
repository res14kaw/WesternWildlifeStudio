import {setTimeout as pause} from 'node:timers/promises';

export const geminiModel='gemini-3.5-flash-lite';
export const geminiModelEndpoint='https://generativelanguage.googleapis.com/v1beta/models/'+geminiModel;
const geminiArtworkFallback=geminiModelEndpoint.replace(geminiModel,'gemini-3.1-flash-lite');

const transientStatuses=new Set([408,500,502,503,504]);
const shortRetryLimit=4000;

function retryDelay(response,details) {
  const header=response.headers.get('Retry-After');
  if(header) {
    const milliseconds=/^\d+(?:\.\d+)?$/u.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
    if(Number.isFinite(milliseconds)) return Math.max(0,milliseconds);
  }
  const delay=details.find(entry=>entry?.['@type']==='type.googleapis.com/google.rpc.RetryInfo')?.retryDelay;
  const seconds=typeof delay==='string'?delay.match(/^(\d+(?:\.\d+)?)s$/u)?.[1]:undefined;
  return seconds===undefined?null:Number(seconds)*1000;
}

function responseError(code,message) {
  return Object.assign(new Error(message),{geminiCode:code});
}

function extractText(answer) {
  const blocked=answer?.promptFeedback?.blockReason;
  if(typeof blocked==='string'&&/^[A-Z_]{1,48}$/u.test(blocked)&&blocked!=='BLOCK_REASON_UNSPECIFIED') {
    throw responseError('prompt-blocked','Google blocked the prompt ('+blocked+').');
  }
  const candidate=answer?.candidates?.[0];
  const reason=candidate?.finishReason;
  if(reason==='MAX_TOKENS') throw responseError('max-tokens','Google reached the output token limit before completing the response.');
  if(reason&&reason!=='STOP'&&reason!=='FINISH_REASON_UNSPECIFIED') {
    const code=typeof reason==='string'&&/^[A-Z_]{1,48}$/u.test(reason)?' ('+reason+')':'';
    throw responseError('generation-stopped','Google stopped generation'+code+' before completing the response.');
  }
  const text=Array.isArray(candidate?.content?.parts)
    ?candidate.content.parts.filter(part=>!part?.thought&&typeof part?.text==='string').map(part=>part.text).join('').trim():'';
  if(!text) throw responseError('empty-response','Google returned no generated text.');
  return text;
}

function compactGeminiSchema(schema) {
  const {type,enum:choices,required,properties,items}=schema;
  // Google rejects deeply constrained schemas even when their JSON is valid.
  // Keep the required response shape. Studio validates scene counts and derives
  // optional visual and editorial metadata from the returned directions.
  return {
    ...(type?{type}:{}),...(choices?{enum:choices}:{}),...(required?{required}:{}),
    ...(properties?{properties:Object.fromEntries(Object.entries(properties)
      .filter(([key])=>!required||required.includes(key))
      .map(([key,value])=>[key,compactGeminiSchema(value)]))}:{}),
    ...(items?{items:compactGeminiSchema(items)}:{}),
  };
}

export async function generateGeminiText(key,input,{instruction,schema,maxTokens=260,artwork=false,fetchImpl=globalThis.fetch}={}) {
  const signal=AbortSignal.timeout(schema?60000:25000);
  const body=JSON.stringify({
    ...(instruction?{systemInstruction:{parts:[{text:instruction}]}}:{}),
    contents:[{role:'user',parts:[{text:input}]}],
    generationConfig:{maxOutputTokens:maxTokens,thinkingConfig:{thinkingLevel:'MINIMAL'},
      ...(schema?{responseMimeType:'application/json',responseJsonSchema:compactGeminiSchema(schema)}:{})},
  });
  // One retry for short-lived overload or a short server-specified quota delay.
  let endpoint=geminiModelEndpoint;
  for(let attempt=0;attempt<2;attempt++) {
    const response=await fetchImpl(endpoint+':generateContent',{
      method:'POST',redirect:'error',signal,body,headers:{'Content-Type':'application/json','x-goog-api-key':key},
    });
    if(response.ok) {
      const answer=await response.json().catch(error=>{
        signal.throwIfAborted();
        if(error instanceof SyntaxError) throw responseError('invalid-json','Google returned an invalid API response.');
        throw error;
      });
      return extractText(answer);
    }
    const failure=(await response.json().catch(()=>null))?.error;
    signal.throwIfAborted();
    const details=Array.isArray(failure?.details)?failure.details:[];
    const delay=retryDelay(response,details);
    if(attempt===0&&((response.status===429&&delay!==null)||transientStatuses.has(response.status))&&
        (delay??0)<=shortRetryLimit) {
      if(artwork&&response.status===503) endpoint=geminiArtworkFallback;
      await pause(Math.max(800,delay??0)+Math.floor(Math.random()*200),undefined,{signal});
      continue;
    }
    const badKey=details.some(entry=>entry?.['@type']==='type.googleapis.com/google.rpc.ErrorInfo'&&entry.reason==='API_KEY_INVALID');
    const schemaTooComplex=response.status===400&&/too many states/iu.test(failure?.message??'');
    throw Object.assign(new Error('Google Gemini request failed.'),{status:response.status,retryAfterMs:delay,badKey,schemaTooComplex});
  }
}
