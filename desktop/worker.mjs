const offline=process.env.WWS_OFFLINE==='1';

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
const parent=process.parentPort;
if(!parent) throw new Error('The Studio worker requires the desktop process.');
parent.on('message',async ({data})=>{
  const {id,method,path,body}=data??{};
  if(typeof id!=='string'||!/^[-a-f0-9]{36}$/i.test(id)) return;
  try {
    parent.postMessage({id,ok:true,data:await dispatch(method,path,body)});
  } catch(error) {
    const detail=typeof error?.message==='string'?error.message:'Studio could not complete the request.';
    parent.postMessage({id,ok:false,error:detail.replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,950)});
  }
});
