import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,rmdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {YOUTUBE_CALLBACK_URL,YOUTUBE_CHANNEL_ID,createYoutubeConnector} from '../src/lib/youtube.mjs';
import {parsePrompt,seoFor} from '../src/lib/wildlife.mjs';

const syntheticClient = {installed:{
  client_id:'synthetic.apps.googleusercontent.com',client_secret:'SYNTHETIC_TEST_ONLY',
  auth_uri:'https://accounts.google.com/o/oauth2/auth',token_uri:'https://oauth2.googleapis.com/token',
}};
const scope='https://www.googleapis.com/auth/youtube.force-ssl';
const videoId='abcDEF12_XY';
const epoch=Date.parse('2026-12-04T12:00:00Z');
const session='https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=fake';

function mockGoogle(){
  const records=new Map();
  let inserts=0;
  let putCalls=0;
  let mediaSends=0;
  let thumbnails=0;
  let visibilityWrites=0;
  let pauseTransfer=false;
  let inspectPartial=false;
  let denyThumbnail=false;
  let channelId=YOUTUBE_CHANNEL_ID;
  let uploadUri=session;
  let visibilityDisclosureEcho;
  let resource;
  const store={
    read:async key=>structuredClone(records.get(key)??null),
    write:async(key,value)=>records.set(key,structuredClone(value)),
  };
  const api=async(input,request)=>{
    const url=new URL(input);
    const target=url.pathname;
    assert.equal(request.redirect,'manual');
    if(url.hostname==='oauth2.googleapis.com'){
      assert.match(request.body.get('code_verifier')??'',/^[A-Za-z0-9_-]{43,128}$/);
      assert.equal(request.body.get('redirect_uri'),YOUTUBE_CALLBACK_URL);
      return Response.json({access_token:'dummy-bearer',refresh_token:'dummy-refresh',expires_in:3600,scope});
    }
    assert.equal(request.headers.Authorization,'Bearer dummy-bearer');
    if(target==='/youtube/v3/channels'){
      return Response.json({items:[{id:channelId,snippet:{title:'Quiet Interval'},statistics:{subscriberCount:'9'}}]});
    }
    if(target==='/upload/youtube/v3/videos'&&request.method==='POST'){
      inserts++;
      const data=JSON.parse(request.body);
      assert.equal(data.status.privacyStatus,'private');
      assert.equal(data.status.selfDeclaredMadeForKids,false);
      assert.equal(data.status.containsSyntheticMedia,false);
      assert.match(data.snippet.description,/#Shorts/);
      resource={...data,id:videoId,snippet:{...data.snippet,channelId},contentDetails:{hasCustomThumbnail:false},
        processingDetails:{processingStatus:'succeeded'}};
      return new Response(null,{headers:{location:uploadUri}});
    }
    if(target==='/upload/youtube/v3/videos'&&request.method==='PUT'){
      assert.equal(url.href,session);
      const index=putCalls++;
      const range=request.headers['Content-Range'];
      if(request.body.length)mediaSends++;
      if(pauseTransfer)return new Response(null,{status:503});
      if(inspectPartial){
        assert.equal(range,'bytes */1024');
        assert.equal(request.body.length,0);
        return new Response(null,{status:308,headers:{range:'bytes=0-255'}});
      }
      if(index===0){
        assert.equal(range,'bytes 0-1023/1024');
        return new Response(null,{status:503});
      }
      if(index===1){
        assert.equal(range,'bytes */1024');
        assert.equal(request.body.length,0);
        return new Response(null,{status:308,headers:{range:'bytes=0-255'}});
      }
      assert.equal(range,'bytes 256-1023/1024');
      assert.equal(request.body.length,768);
      return Response.json(resource,{status:201});
    }
    if(target==='/youtube/v3/videos'&&request.method==='PUT'){
      visibilityWrites++;
      const data=JSON.parse(request.body);
      assert.equal(data.id,videoId);
      resource.status={...resource.status,...data.status};
      return Response.json(visibilityDisclosureEcho===undefined?resource:
        {...resource,status:{...resource.status,containsSyntheticMedia:visibilityDisclosureEcho}});
    }
    if(target==='/youtube/v3/videos')return Response.json({items:[resource]});
    if(target==='/upload/youtube/v3/thumbnails/set'){
      thumbnails++;
      if(denyThumbnail)return Response.json({error:{errors:[{reason:'uploadRateLimitExceeded'}]}},{status:403});
      assert.equal(url.searchParams.get('videoId'),videoId);
      assert.equal(request.headers['Content-Type'],'image/png');
      resource.contentDetails.hasCustomThumbnail=true;
      return Response.json({items:[{}]});
    }
    throw Error('Unexpected connector request '+target);
  };
  return {store,api,inserts:()=>inserts,putCalls:()=>putCalls,mediaSends:()=>mediaSends,thumbnails:()=>thumbnails,
    snippet:()=>structuredClone(resource?.snippet),
    visibilityWrites:()=>visibilityWrites,setRemoteStatus:status=>{resource.status={...resource.status,...status};},
    setPublishedAt:value=>{resource.snippet.publishedAt=value;},
    setVisibilityDisclosureEcho:value=>{visibilityDisclosureEcho=value;},
    setChannel:id=>{channelId=id;},setUploadUri:uri=>{uploadUri=uri;},
    setPause:on=>{pauseTransfer=on;},setInspectPartial:on=>{inspectPartial=on;},setDenyThumbnail:on=>{denyThumbnail=on;}};
}

async function connect(google,options={}){
  const connector=createYoutubeConnector({fetch:google.api,store:google.store,now:()=>epoch,processingWaitMs:0,delay:async()=>{},...options});
  await connector.importYoutubeClient(JSON.stringify(syntheticClient));
  const {authorizationUrl}=await connector.beginYoutubeOAuth();
  const link=new URL(authorizationUrl);
  assert.equal(link.origin,'https://accounts.google.com');
  assert.equal(link.searchParams.get('code_challenge_method'),'S256');
  assert.equal(link.searchParams.get('scope'),scope);
  assert.equal(link.searchParams.get('redirect_uri'),YOUTUBE_CALLBACK_URL);
  const state=link.searchParams.get('state');
  await assert.rejects(connector.finishYoutubeOAuth({state:'wrong-state',code:'stub-code'}),{code:'oauth_state'});
  return {connector,permission:()=>connector.finishYoutubeOAuth({state,code:'stub-code'})};
}

async function fixture(run){
  const directory=await mkdtemp(path.join(os.tmpdir(),'wws-youtube-test-'));
  try{
    const videoFile=path.join(directory,'video.mp4');
    const thumbnailFile=path.join(directory,'thumbnail.png');
    const data=Buffer.alloc(1024);
    data.write('ftyp',4,'ascii');
    await writeFile(videoFile,data);
    await writeFile(thumbnailFile,Buffer.from('89504e470d0a1a0a0000000000000000','hex'));
    const sha256=createHash('sha256').update(data).digest('hex');
    return await run({projectId:'fixture',title:'Wildlife Short',description:'Recorded wildlife.',tags:['bird'],
      format:'short',videoFile,thumbnailFile,sha256,selfDeclaredMadeForKids:false,containsSyntheticMedia:false});
  }finally{
    await rm(path.join(directory,'video.mp4'),{force:true});
    await rm(path.join(directory,'thumbnail.png'),{force:true});
    await rmdir(directory);
  }
}

test('OAuth requires the right state and the exact Wild Calls of North America channel',async ()=>{
  const google=mockGoogle();
  google.setChannel('UCwrong-other-channel-id');
  const {connector,permission}=await connect(google);
  await assert.rejects(permission(),{code:'wrong_channel'});
  const state=await connector.youtubeStatus();
  assert.equal(state.state,'consent-required');
  assert.equal(state.connected,false);
  assert.equal(google.inserts(),0);
});

test('the actual upload request preserves all fields from the generated Short package',async()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  await permission();
  const seo=seoFor(parsePrompt('Coyote','short'),{photos:[],call:{label:'Coyote yelping',
    location:'San Jose, California',credit:'Recordist',license:'CC BY 2.0',source:'https://example.org/field#license'}});
  await fixture(async input=>{
    const receipt=await connector.uploadYoutube({...input,title:seo.title,description:seo.description,tags:seo.tags});
    assert.equal(receipt.visibility,'private');
    const {title,description,tags}=google.snippet();
    assert.equal(title,seo.title);
    assert.equal(description,seo.description);
    assert.deepEqual(tags,seo.tags);
    assert.equal((description.match(/#Shorts\b/g)??[]).length,1);
    assert.equal(google.inserts(),1);
  });
});

test('overlong required description credits block an upload before network writes',async()=>{
  const google=mockGoogle();
  const connector=createYoutubeConnector({fetch:google.api,store:google.store});
  await fixture(async input=>{
    await assert.rejects(connector.uploadYoutube({...input,description:'Owner notes. https://example.org/source?credit='+ '名'.repeat(1800)}),
      /5,000-byte limit.*without removing any required credit.*local export is available/);
    assert.equal(google.inserts(),0);
  });
});

test('authorizes, resumes a partial upload, attaches a thumbnail, then schedules the existing ID once',async ()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  const status=await permission();
  assert.equal(status.channel.id,YOUTUBE_CHANNEL_ID);
  assert.equal(status.channel.subscriberCount,'9');
  assert.equal(status.connected,true);
  await fixture(async input=>{
    await assert.rejects(connector.uploadYoutube({...input,visibility:'public'}),{code:'review_required'});
    const saved=await connector.uploadYoutube(input);
    assert.equal(saved.videoId,videoId);
    assert.equal(saved.visibility,'private');
    assert.equal(saved.thumbnailSaved,true);
    assert.equal(saved.copyrightChecks,'open-studio');
    assert.equal(google.inserts(),1);
    assert.equal(google.putCalls(),3);
    const publishAt=new Date(epoch+600000).toISOString();
    const scheduled=await connector.uploadYoutube({...input,visibility:'scheduled',publishAt,approvedForRelease:true});
    assert.equal(scheduled.visibility,'scheduled');
    assert.equal(scheduled.privacyStatus,'private');
    assert.equal(scheduled.publishAt,publishAt);
    assert.equal(scheduled.visibilityConfirmed,true);
    assert.equal(scheduled.videoId,saved.videoId);
    assert.equal(google.inserts(),1);
  });
});

test('refreshing a saved receipt reads changes made in Studio without another transfer or visibility write',async ()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    const receipt=await connector.uploadYoutube(input);
    const request={projectId:input.projectId,format:input.format,receipt};
    const publishAt=new Date(epoch+600000).toISOString();
    google.setPublishedAt(publishAt);
    google.setRemoteStatus({privacyStatus:'private',publishAt});
    const scheduled=await connector.readYoutubeUpload(request);
    assert.equal(scheduled.visibility,'scheduled');
    assert.equal(scheduled.publishAt,publishAt);
    assert.equal(scheduled.publishedAt,undefined);
    google.setRemoteStatus({privacyStatus:'public',publishAt:null});
    const published=await connector.readYoutubeUpload(request);
    assert.equal(published.visibility,'public');
    assert.equal(published.visibilityConfirmed,true);
    assert.equal(published.publishedAt,publishAt);
    assert.equal(published.videoId,receipt.videoId);
    assert.equal(published.thumbnailSaved,true);
    assert.equal(published.pendingProcessing,false);
    await assert.rejects(connector.readYoutubeUpload({...request,projectId:'different-project'}),{code:'missing_upload_receipt'});
    await google.store.write('uploads',{});
    await assert.rejects(connector.uploadYoutube({...input,existingVideoId:receipt.videoId}),{code:'missing_upload_receipt'});
    assert.equal(google.inserts(),1);
    assert.equal(google.thumbnails(),1);
    assert.equal(google.visibilityWrites(),0);
  });
});

test('a conflicting disclosure in the write response leaves the release unconfirmed',async()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    const saved=await connector.uploadYoutube(input);
    const approved={...input,visibility:'public',approvedForRelease:true,existingVideoId:saved.videoId};
    google.setVisibilityDisclosureEcho(true);
    const held=await connector.uploadYoutube(approved);
    assert.equal(held.videoId,saved.videoId);
    assert.equal(held.visibilityConfirmed,false);
    assert.match(held.releaseIssue,/different synthetic media setting/);
    assert.equal(google.inserts(),1);
    assert.equal(google.visibilityWrites(),1);
  });
});

test('rejects a wrong export hash and untrusted Google upload session addresses before transferring bytes',async ()=>{
  const google=mockGoogle();
  google.setUploadUri('https://media.invalid/upload/youtube/v3/videos?upload_id=illegal');
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    await assert.rejects(connector.uploadYoutube({...input,sha256:'e'.repeat(64)}),{code:'changed_file'});
    assert.equal(google.inserts(),0);
    await assert.rejects(connector.uploadYoutube(input),{code:'invalid_upload_session'});
    assert.equal(google.putCalls(),0);
  });
});

test('corrupt saved upload records block duplicate initiation and preserve the registry',async ()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    for(const registry of [[],{[input.sha256]:null},{[input.sha256]:{sha256:input.sha256,size:'1024'}}]){
      await google.store.write('uploads',registry);
      await assert.rejects(connector.uploadYoutube(input),{code:'upload_state_invalid'});
      assert.deepEqual(await google.store.read('uploads'),registry);
    }
    assert.equal(google.inserts(),0);
    assert.equal(google.putCalls(),0);
  });
});

test('a resumable session cannot include conflicting upload IDs',async ()=>{
  const google=mockGoogle();
  google.setUploadUri(session+'&upload_id=duplicate');
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    await assert.rejects(connector.uploadYoutube(input),{code:'invalid_upload_session'});
    assert.equal(google.putCalls(),0);
  });
});

test('a legacy interrupted record without exact metadata does not authorize another transfer',async ()=>{
  const google=mockGoogle();
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    const saved={projectId:input.projectId,sha256:input.sha256,channelId:YOUTUBE_CHANNEL_ID,title:input.title,size:1024,
      sessionUrl:session,hasSent:true,selfDeclaredMadeForKids:false,containsSyntheticMedia:false};
    const registry={[input.sha256]:saved};
    await google.store.write('uploads',registry);
    await assert.rejects(connector.uploadYoutube(input),{code:'legacy_upload_state'});
    assert.deepEqual(await google.store.read('uploads'),registry);
    assert.equal(google.inserts(),0);
    assert.equal(google.putCalls(),0);
  });
});

test('an interrupted earlier upload permits a status probe and blocks a second transfer',async ()=>{
  const google=mockGoogle();
  google.setPause(true);
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    await assert.rejects(connector.uploadYoutube(input),{code:'upload_interrupted'});
    await assert.rejects(connector.uploadYoutube({...input,description:'Changed'}),{code:'existing_upload'});
    assert.equal(google.inserts(),1);
    assert.equal(google.mediaSends(),1);
    google.setPause(false);
    google.setInspectPartial(true);
    await assert.rejects(connector.uploadYoutube(input),{code:'incomplete_existing_upload'});
    assert.equal(google.inserts(),1);
    assert.equal(google.mediaSends(),1);
  });
});

test('a denied thumbnail keeps the approved upload Private without repeating the image transfer',async ()=>{
  const google=mockGoogle();
  google.setDenyThumbnail(true);
  const {connector,permission}=await connect(google);
  await permission();
  await fixture(async input=>{
    const approved={...input,visibility:'public',approvedForRelease:true};
    const first=await connector.uploadYoutube(approved);
    assert.equal(first.visibility,'private');
    assert.match(first.thumbnailIssue,/thumbnail upload limit/);
    const second=await connector.uploadYoutube(approved);
    assert.equal(second.visibility,'private');
    assert.equal(second.videoId,first.videoId);
    assert.equal(second.thumbnailIssue,first.thumbnailIssue);
    assert.equal(google.inserts(),1);
    assert.equal(google.thumbnails(),1);
  });
});

test('automation uses the saved Python session on retry and cannot write scheduling or visibility',async ()=>{
  const google=mockGoogle();
  await fixture(async input=>{
    let calls=0;
    const {connector,permission}=await connect(google,{pythonTransfer:async spec=>{
      const registry=await google.store.read('uploads');
      assert.equal(registry[input.sha256].sessionUrl,session);
      assert.equal(registry[input.sha256].hasSent,true);
      assert.equal(registry[input.sha256].transferEngine,'python');
      assert.equal(spec.sessionUrl,session);
      assert.equal(spec.simulation,false);
      assert.equal(spec.accessToken,'dummy-bearer');
      assert.equal(spec.sha256,input.sha256);
      assert.equal(spec.resume,calls>0);
      if(++calls===1) throw Object.assign(new Error('interrupted'),{code:'upload_interrupted'});
      return {id:videoId,snippet:{channelId:YOUTUBE_CHANNEL_ID}};
    }});
    await permission();
    const options={...input,automationMode:'universal_studio',transport:'python',visibility:'private'};
    await assert.rejects(connector.uploadYoutube({...options,automationMode:'wildlife_youtube'}),{code:'automation_requires_private'});
    await assert.rejects(connector.uploadYoutube({...options,visibility:'scheduled',publishAt:new Date(epoch+600000).toISOString(),
      approvedForRelease:true}),{code:'automation_requires_private'});
    assert.equal(google.inserts(),0);
    await assert.rejects(connector.uploadYoutube(options),{code:'upload_interrupted'});
    await assert.rejects(connector.uploadYoutube({...options,description:'Changed'}),{code:'existing_upload'});
    const receipt=await connector.uploadYoutube(options);
    assert.equal(receipt.visibility,'private');
    assert.equal(receipt.videoId,videoId);
    const existing=await connector.uploadYoutube({...input,existingVideoId:videoId});
    assert.equal(existing.videoId,videoId);
    assert.equal(calls,2);
    assert.equal(google.inserts(),1);
    assert.equal(google.visibilityWrites(),0);
  });
});

test('the real Python dry run verifies and resumes the local file without OAuth or a network request',async ()=>{
  const connector=createYoutubeConnector({
    fetch:async()=>assert.fail('a dry run must not call Google'),
    store:{
      read:async()=>assert.fail('a dry run must not open the OAuth registry'),
      write:async()=>assert.fail('a dry run must not write the upload registry'),
    },
  });
  await fixture(async input=>{
    const options={...input,automationMode:'universal_studio',visibility:'private'};
    const receipt=await connector.dryRunYoutubeUpload(options);
    assert.deepEqual(receipt,{simulation:true,sha256:input.sha256,visibility:'private',transport:'python',probes:1});
    await assert.rejects(connector.dryRunYoutubeUpload({...options,sha256:'e'.repeat(64)}),{code:'changed_file'});
  });
});

