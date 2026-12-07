const offline=process.env.WWS_OFFLINE==='1';
const parent=process.parentPort;
if(!parent) throw new Error('The Studio worker requires the desktop process.');
let activeRequest=null;

globalThis.__WWS_REPORT_DIAGNOSTIC__=record=>{
  try {parent.postMessage({type:'diagnostic',record});} catch {}
};
process.on('uncaughtExceptionMonitor',error=>globalThis.__WWS_REPORT_DIAGNOSTIC__?.({
  stage:'Studio worker crash',error:{name:error?.name,message:error?.message,stack:error?.stack,code:error?.code},source:'uncaughtException',
}));
process.on('unhandledRejection',reason=>globalThis.__WWS_REPORT_DIAGNOSTIC__?.({
  stage:'Studio worker async error',error:reason,source:'unhandledRejection',
}));

const nativeFetch=globalThis.fetch.bind(globalThis);
globalThis.fetch=async(input,options)=>{
  const url=(()=>{try{return new URL(input instanceof Request?input.url:input);}catch{return null;}})();
  const loopback=url&&['127.0.0.1','[::1]','localhost'].includes(url.hostname);
  const requestPayload=activeRequest?.body??null;
  const details={route:activeRequest?.path??url?.origin??'network request',method:activeRequest?.method??options?.method??'GET',requestPayload};
  if(offline&&!loopback) return nativeFetch(input,options);
  try {
    const response=await nativeFetch(input,options);
    if([401,403,408,429].includes(response.status)||response.status>=500) {
      const rawResponse=await response.clone().text().catch(()=>'(response body unavailable)');
      globalThis.__WWS_REPORT_DIAGNOSTIC__?.({
        ...details,stage:'API authentication / HTTP network',source:'HTTP response interceptor',
        error:{name:'HttpResponseError',message:`HTTP ${response.status} ${response.statusText||''}`.trim(),
          statusCode:response.status,rawResponse:rawResponse.slice(0,12000),stack:null},
      });
    }
    return response;
  } catch(error) {
    globalThis.__WWS_REPORT_DIAGNOSTIC__?.({
      ...details,stage:'API network / timeout',source:'fetch interceptor',
      error:{name:error?.name??'NetworkError',message:error?.message??'Network request failed.',
        code:error?.code??null,stack:error?.stack??null,rawResponse:null},
    });
    throw error;
  }
};

if(offline) {
  const localFetch=globalThis.fetch;
  globalThis.fetch=(input,options)=>{
    const url=new URL(input instanceof Request?input.url:input);
    if(!['127.0.0.1','[::1]'].includes(url.hostname)) {
      return Promise.reject(new Error('Internet access is disabled for this Studio worker.'));
    }
    return localFetch(input,{...options,redirect:'error'});
  };
}

const [{createStudioRequests},{beginDesktopOAuth}]=await Promise.all([
  import('../src/lib/studio-requests.mjs'),import('./oauth.mjs'),
]);
const dispatch=createStudioRequests({desktop:true,offline,startConnection:beginDesktopOAuth});

function diagnosticDetails(error,route) {
  const response=error?.response;
  let rawResponse=error?.rawResponse??error?.responseBody??error?.body??error?.details??response?.data??response?.body??null;
  if(rawResponse instanceof Error) rawResponse={name:rawResponse.name,message:rawResponse.message};
  return {
    stage:route.startsWith('cartoon/')?'Cartoon scene generation / audio / render':
      route.includes('youtube')||route.includes('metadata')?'YouTube metadata / API / upload':
        route==='enhance'||route==='vault/check'?'AI API authentication / network':
          route.endsWith('/render')||route.endsWith('/resume-render')?'Remotion / FFmpeg render':
            route.endsWith('/mix')?'Audio / SFX synthesis':'Video generation / Studio API',
    error:{name:error?.name??'Error',message:typeof error?.message==='string'?error.message:'Studio could not complete the request.',
      stack:typeof error?.stack==='string'?error.stack:null,statusCode:error?.statusCode??error?.status??response?.status??null,
      code:error?.code??null,rawResponse},
    source:'Studio worker request',
  };
}

parent.on('message',async ({data})=>{
  const {id,method,path,body}=data??{};
  if(typeof id!=='string'||!/^[-a-f0-9]{36}$/i.test(id)) return;
  activeRequest={id,method,path,body};
  try {
    const result=await dispatch(method,path,body);
    if(method==='POST'&&result?.status==='failed') {
      globalThis.__WWS_REPORT_DIAGNOSTIC__?.({stage:path.startsWith('cartoon/')?'Cartoon scene generation / audio / render':'Video / audio generation',
        route:path,method,requestPayload:body,error:new Error(result.error??result.message??'The pipeline returned a failed state.'),
        source:'pipeline result'});
    }
    parent.postMessage({id,ok:true,data:result});
  } catch(error) {
    const detail=typeof error?.message==='string'?error.message:'Studio could not complete the request.';
    const diagnostic=diagnosticDetails(error,path);
    parent.postMessage({id,ok:false,error:detail.replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,950),diagnostic});
    globalThis.__WWS_REPORT_DIAGNOSTIC__?.({...diagnostic,route:path,method,requestPayload:body});
  } finally {
    if(activeRequest?.id===id) activeRequest=null;
  }
});
