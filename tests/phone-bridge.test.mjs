import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {request} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {startPhoneBridge} from '../desktop/phone-bridge.mjs';
import {maximumVideoBriefLength} from '../src/lib/video-brief.mjs';

const host='studio.example-test.ts.net:8443';
const origin='https://'+host;
const ownerLogin='owner@example.test';
const id='8f962de0-2aca-4bb9-9945-f6c2e8f76c11';
const unverifiedId='57ce3540-7317-403f-bfdb-a67ebc1f93bc';
const requestId='84bd3534-e7df-4a19-be0e-95248ea869e4';
const video=Buffer.from('studio-media-fixture');
const sha=createHash('sha256').update(video).digest('hex');

async function fixture(t,{queue}={}) {
  const root=await mkdtemp(path.join(os.tmpdir(),'wws-phone-bridge-'));
  const ui=path.join(root,'ui');
  const file=path.join(root,'finished.mp4');
  const sessionFile=path.join(root,'private','session.json');
  await mkdir(ui);
  await Promise.all([
    writeFile(path.join(ui,'index.html'),'<title>Phone Studio</title>'),
    writeFile(path.join(ui,'app.mjs'),'export {};'),
    writeFile(path.join(ui,'manifest.webmanifest'),'{"name":"Phone Studio"}'),
    writeFile(path.join(ui,'hidden.json'),'{"apiKey":"not public"}'),
    writeFile(file,video),
  ]);
  const item={id,title:'Kids story',format:'long',productionMode:'kids_story',status:'finished',
    durationSeconds:68,progress:100,error:'C:/private/source',apiKey:'do not expose',
    export:{sha256:sha,files:{video:file}},mediaQa:{sha256:sha,passed:true},
  };
  const worker=async(method,route,payload)=>{
    if(method==='GET'&&route==='studio') return {projects:[item,{...item,id:unverifiedId,mediaQa:{passed:false}}],
      vault:{key:'secret'} , settings:{credential:'secret'}};
    if(method==='POST'&&route==='projects'&&queue) return queue(payload);
    if(method==='file'&&route.startsWith('projects/'+id+'/')) {
      assert.equal(payload.sha,sha);
      return {file};
    }
    assert.fail('Unexpected worker route '+method+' '+route);
  };
  const bridges=[];
  const start=async()=>{
    const bridge=await startPhoneBridge({ui,host,ownerLogin,requestWorker:worker,sessionFile,port:0});
    bridges.push(bridge);
    return bridge;
  };
  t.after(async()=>{
    await Promise.all(bridges.map(bridge=>bridge.close()));
    await rm(root,{recursive:true,force:true});
  });
  return {start,file,sessionFile};
}

function send(bridge,url,{method='GET',body,token,headers={}}={}) {
  return new Promise((resolve,reject)=>{
    const data=body===undefined?undefined:JSON.stringify(body);
    const req=request({host:'127.0.0.1',port:bridge.status().port,path:url,method,headers:{Host:host,
      'Tailscale-User-Login':ownerLogin,'X-Forwarded-Proto':'https','X-Forwarded-Host':host,
      ...(token?{Authorization:'Bearer '+token}:{}),
      ...(data!==undefined?{Origin:origin,'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{}),
      ...headers}},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>{
        const text=Buffer.concat(chunks).toString('utf8');
        resolve({status:res.statusCode,headers:res.headers,text,json:()=>JSON.parse(text)});
      });
      res.on('error',reject);
    });
    req.on('error',reject);
    req.end(data);
  });
}

async function pair(bridge,code=bridge.pair().code) {
  const result=await send(bridge,'/api/pair',{method:'POST',body:{code}});
  assert.equal(result.status,200,result.text);
  assert.equal(result.headers['set-cookie'],undefined);
  const {paired,token}=result.json();
  assert.equal(paired,true);
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  return token;
}

async function mediaTickets(bridge,token) {
  const result=await send(bridge,`/api/projects/${id}/media-ticket`,{method:'POST',token,body:{sha}});
  assert.equal(result.status,200,result.text);
  const links=result.json();
  assert.ok(Date.parse(links.expiresAt)>Date.now());
  assert.match(links.playbackUrl,/^\/api\/projects\//);
  assert.ok(!links.playbackUrl.includes(token));
  assert.ok(!links.downloadUrl.includes(token));
  return links;
}

test('tailnet host and owner identity gate the shell, project API and media',async t=>{
  const {start}=await fixture(t);
  const bridge=await start();
  const home=await send(bridge,'/');
  assert.equal(home.status,200);
  assert.match(home.text,/Phone Studio/);
  assert.match(home.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.equal(home.headers['access-control-allow-origin'],undefined);
  assert.match(home.headers['cache-control'],/no-store/);
  assert.equal((await send(bridge,'/app.mjs')).headers['content-type'],'text/javascript; charset=utf-8');
  assert.equal((await send(bridge,'/manifest.webmanifest')).headers['content-type'],'application/manifest+json');
  for(const headers of [{'Tailscale-User-Login':''},{'Tailscale-User-Login':'other@example.test'},
    {'Tailscale-Funnel-Request':'?1'},{'X-Forwarded-Proto':'http'},{'X-Forwarded-Host':'wrong.example.test:8443'},
    {Host:'localhost:3499'},{Host:host,'Tailscale-User-Login':ownerLogin+', '+ownerLogin}]) {
    assert.equal((await send(bridge,'/',{headers})).status,403);
    assert.equal((await send(bridge,'/api/session',{headers})).status,403);
  }
  assert.deepEqual((await send(bridge,'/api/session')).json(),{paired:false});
  assert.equal((await send(bridge,'/api/projects')).status,401);
  assert.equal((await send(bridge,`/api/projects/${id}/media-ticket`,{method:'POST',body:{sha}})).status,401);
  assert.equal((await send(bridge,`/api/projects/${id}/playback?sha=${sha}&ticket=missing`)).status,401);
  for(const route of ['/hidden.json','/app.mjs/extra','/test/../app.mjs','/cache/photo.jpg','/api/studio',
    '/api/vault','/api/settings','/api/youtube/status','/api/calendar','/api/projects/'+id+'/download/receipt']) {
    assert.equal((await send(bridge,route)).status,404,route);
  }
});

test('pair codes are one-use, guess-capped and only accepted from the configured origin',async t=>{
  const {start}=await fixture(t);
  const bridge=await start();
  const {code,expiresAt}=bridge.pair();
  assert.match(code,/^\d{8}$/);
  assert.equal(bridge.status().pairingExpiresAt,expiresAt);
  const wrong=code==='00000000'?'00000001':'00000000';
  for(let i=0;i<5;i++) assert.equal((await send(bridge,'/api/pair',{method:'POST',body:{code:wrong}})).status,401);
  assert.equal((await send(bridge,'/api/pair',{method:'POST',body:{code}})).status,409);
  assert.equal(bridge.status().pairingExpiresAt,null);
  const fresh=bridge.pair().code;
  for(const headers of [{Origin:'https://another.example.test'},{Origin:'http://'+host},{'Sec-Fetch-Site':'cross-site'}]) {
    assert.equal((await send(bridge,'/api/pair',{method:'POST',body:{code:fresh},headers})).status,403);
  }
  const token=await pair(bridge,fresh);
  assert.equal((await send(bridge,'/api/pair',{method:'POST',body:{code:fresh}})).status,409);
  assert.deepEqual((await send(bridge,'/api/session',{token})).json(),{paired:true});
});

test('a paired session persists only a hash and can be revoked without restarting the app',async t=>{
  const {start,sessionFile}=await fixture(t);
  const first=await start();
  const token=await pair(first);
  const saved=await readFile(sessionFile,'utf8');
  assert.equal(saved.includes(token),false);
  assert.equal(JSON.parse(saved).digest,createHash('sha256').update(token).digest('hex'));
  await first.close();
  const reopened=await start();
  assert.deepEqual((await send(reopened,'/api/session',{token})).json(),{paired:true});
  assert.deepEqual((await send(reopened,'/api/session',{headers:{Cookie:'__Host-wws-phone='+token}})).json(),{paired:false});
  await reopened.revoke();
  assert.equal((await send(reopened,'/api/projects',{token})).status,401);
  const again=await pair(reopened);
  await send(reopened,'/api/logout',{method:'POST',body:{},token:'wrong'});
  assert.equal((await send(reopened,'/api/projects',{token:again})).status,200);
  const loggedOut=await send(reopened,'/api/logout',{method:'POST',body:{},token:again});
  assert.equal(loggedOut.status,200);
  assert.equal(loggedOut.headers['set-cookie'],undefined);
  assert.equal((await send(reopened,'/api/projects',{token:again})).status,401);
});

test('remote jobs disclose a small safe DTO, use only creation inputs, and deduplicate requests',async t=>{
  const queued=[];
  const {start}=await fixture(t,{queue:async input=>{
    queued.push(input);
    return {id,title:'Pip and Luma',status:'queued',format:'long',productionMode:'kids_story',settings:{key:'secret'}};
  }});
  const bridge=await start();
  const token=await pair(bridge);
  const list=(await send(bridge,'/api/projects',{token})).json();
  assert.deepEqual(Object.keys(list),['projects']);
  assert.deepEqual(Object.keys(list.projects[0]),['id','title','productionMode','status','progress','message','durationSeconds','videoSha','format']);
  assert.equal(list.projects[0].videoSha,sha);
  assert.equal(Object.hasOwn(list.projects[1],'videoSha'),false);
  const body={prompt:' Pip and Luma count rocks. ',productionMode:'kids_story',requestId};
  for(const route of ['/api/settings','/api/youtube/connect','/api/calendar','/api/projects/'+id+'/youtube',
    '/api/projects/'+id+'/render','/api/projects/'+id+'/retry']) {
    assert.equal((await send(bridge,route,{method:'POST',token,body:{}})).status,404,route);
  }
  assert.equal((await send(bridge,'/api/projects',{method:'POST',token,body:{...body,automaticUpload:{mode:'private'}}})).status,400);
  assert.equal((await send(bridge,'/api/projects',{method:'POST',token,body,headers:{Origin:'http://wrong'}})).status,403);
  assert.equal(queued.length,0);
  const replies=await Promise.all([1,2].map(()=>send(bridge,'/api/projects',{method:'POST',token,body})));
  assert.ok(replies.every(result=>result.status===202));
  assert.deepEqual(replies[0].json(),replies[1].json());
  assert.deepEqual(queued,[{prompt:'Pip and Luma count rocks.',productionMode:'kids_story',renderAfterPrepare:true,openOutput:false}]);
  assert.equal((await send(bridge,'/api/projects',{method:'POST',token,body:{...body,prompt:'different'}})).status,409);
});

test('phone creation preserves a full-size multiline brief with quotes and Unicode',async t=>{
  const queued=[];
  const {start}=await fixture(t,{queue:async input=>{
    queued.push(input);
    return {id,title:'Lantern story',status:'queued',format:'long',productionMode:'universal_studio'};
  }});
  const bridge=await start();
  const token=await pair(bridge);
  const opening='A 20-minute cartoon.\nCast: Élodie in a green coat goes through “雪”.\nCharacter line: "Keep moving."\n';
  const ending='\nFade at 15:00. Leave the last line intact.';
  const prompt=opening+'森'.repeat(maximumVideoBriefLength-opening.length-ending.length)+ending;
  const body={prompt,productionMode:'universal_studio',requestId};
  assert.equal(prompt.length,maximumVideoBriefLength);
  assert.ok(Buffer.byteLength(JSON.stringify(body))>4096);
  const excess=await send(bridge,'/api/projects',{method:'POST',token,body:{...body,prompt:prompt+'!'}});
  assert.equal(excess.status,400);
  assert.match(excess.json().error,/6,000 characters/);
  const result=await send(bridge,'/api/projects',{method:'POST',token,body});
  assert.equal(result.status,202,result.text);
  assert.deepEqual(queued,[{prompt,productionMode:'universal_studio',renderAfterPrepare:true,openOutput:false}]);
});

test('the phone streams only the matching verified export and supports Safari byte-range seeks',async t=>{
  const {start,file}=await fixture(t);
  const bridge=await start();
  const token=await pair(bridge);
  const {playbackUrl,downloadUrl}=await mediaTickets(bridge,token);
  const head=await send(bridge,playbackUrl,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers['content-length'],String(video.length));
  assert.equal(head.headers['content-type'],'video/mp4');
  assert.equal(head.text,'');
  const range=await send(bridge,playbackUrl,{headers:{Range:'bytes=2-5'}});
  assert.equal(range.status,206);
  assert.equal(range.headers['content-range'],`bytes 2-5/${video.length}`);
  assert.equal(range.text,video.subarray(2,6).toString());
  const badRange=await send(bridge,playbackUrl,{headers:{Range:'bytes=999-'}});
  assert.equal(badRange.status,416);
  const download=await send(bridge,downloadUrl);
  assert.equal(download.status,200);
  assert.match(download.headers['content-disposition'],/^attachment;/);
  assert.equal(download.text,video.toString());
  assert.equal((await send(bridge,playbackUrl+'&sha='+sha)).status,404);
  for(const invalid of [playbackUrl.replace(sha,'0'.repeat(64)),playbackUrl.replace(id,unverifiedId),
    playbackUrl.replace('/playback?','/download?')]) {
    assert.equal((await send(bridge,invalid)).status,401);
  }
  assert.equal((await send(bridge,playbackUrl,{headers:{'Tailscale-User-Login':'other@example.test'}})).status,403);
  // Replacing the file after an earlier verified request must invalidate the stat-keyed hash cache.
  await writeFile(file,'not the audited file');
  assert.equal((await send(bridge,playbackUrl)).status,404);
});

test('media tickets expire and are invalidated on new pairing and local revocation',async t=>{
  const {start}=await fixture(t);
  const bridge=await start();
  const first=await pair(bridge);
  const {playbackUrl:firstUrl}=await mediaTickets(bridge,first);
  assert.equal((await send(bridge,firstUrl)).status,200);
  const second=await pair(bridge);
  assert.equal((await send(bridge,firstUrl)).status,401);
  assert.equal((await send(bridge,'/api/projects',{token:first})).status,401);
  const {playbackUrl:secondUrl}=await mediaTickets(bridge,second);
  const future=Date.now()+46*60_000;
  const clock=t.mock.method(Date,'now',()=>future);
  assert.equal((await send(bridge,secondUrl)).status,401);
  clock.mock.restore();
  assert.equal((await send(bridge,secondUrl)).status,200);
  await bridge.revoke();
  assert.equal((await send(bridge,secondUrl)).status,401);
});
