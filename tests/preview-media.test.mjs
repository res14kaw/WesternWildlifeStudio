import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cachedPreviewPath,inspectPreviewMedia,previewExportUrls,previewMediaChecks,previewPlaybackUrl} from '../src/video/preview-media.mjs';

test('preview paths migrate both old Studio origins and preserve the desktop versus web media routes',()=>{
  const photo='/cache/project/coyote.jpg';
  assert.equal(previewPlaybackUrl('http://localhost:3456'+photo,'studio:'),photo);
  assert.equal(previewPlaybackUrl('http://127.0.0.1:3456'+photo,'http:'),'/api/media/project/coyote.jpg');
  assert.equal(previewPlaybackUrl(photo,'studio:'),photo);
  assert.equal(cachedPreviewPath('http://127.0.0.1:54321'+photo),null);
  assert.equal(cachedPreviewPath('https://media.example'+photo),null);
  assert.equal(cachedPreviewPath('/cache/project/../coyote.jpg'),null);
  assert.equal(cachedPreviewPath('/cache/project/not-a-photo.html'),null);
});

test('draft and alternate exports bind only to the matching project and use playable web or desktop URLs',()=>{
  const id='f77e98e4-376e-48d8-a61a-68bcb10784a1';
  const variant=`/cache/${id}/variant-0da14c15-467c-4f43-b411-e17828836ae0`;
  const media={url:variant+'.mp4',subtitlesUrl:variant+'.srt'};
  assert.deepEqual(previewExportUrls(media,id,'variant','studio:'),{source:media.url,video:media.url,subtitles:media.subtitlesUrl});
  assert.deepEqual(previewExportUrls(media,id,'variant','http:'),{
    source:media.url,video:media.url.replace('/cache/','/api/media/'),subtitles:media.subtitlesUrl.replace('/cache/','/api/media/'),
  });
  assert.equal(previewExportUrls(media,id,'draft','studio:'),null);
  assert.equal(previewExportUrls(media,'another-project','variant','studio:'),null);
  assert.equal(previewExportUrls({...media,subtitlesUrl:'/cache/other.srt'},id,'variant','studio:').subtitles,null);
});

test('a rendered preview rejects a non-MP4 response that would fail in the browser',async()=>{
  const checks=[{path:'/cache/project/preview.mp4',kind:'mp4'}];
  const fetcher=type=>async()=>new Response(null,{headers:{'Content-Type':type,'Content-Length':'1200'}});
  assert.equal(await inspectPreviewMedia(checks,{fetcher:fetcher('video/mp4'),protocol:'http:'}),null);
  assert.deepEqual(await inspectPreviewMedia(checks,{fetcher:fetcher('text/html'),protocol:'http:'}),{kind:'mp4',status:200,typeValid:false});
});

test('the wildlife preview requires both a visual and the prepared soundtrack',()=>{
  const project={subject:'Coyote',productionMode:'wildlife_youtube'};
  const photos=[{url:'http://localhost:3456/cache/coyote.jpg'}];
  assert.throws(()=>previewMediaChecks(project,{mixUrl:'/cache/preview.m4a'}),/no prepared photos or clips/);
  assert.throws(()=>previewMediaChecks(project,{photos}),/soundtrack is unavailable/);
  assert.deepEqual(previewMediaChecks(project,{photos,mixUrl:'/cache/preview.m4a'}),[
    {path:'/cache/coyote.jpg',kind:'visual'},{path:'/cache/preview.m4a',kind:'soundtrack'},
  ]);
});

test('the Universal preview checks its authored opening shot instead of the first unused photo',()=>{
  const project={subject:'Coyote',productionMode:'universal_studio'};
  const assets={
    generatedPlan:{scenes:[{subjectVisual:{asset:{url:'/cache/opening.webm'}}}]},
    photos:[{url:'/cache/unused.jpg'}],mixUrl:'/cache/preview.m4a',
  };
  assert.deepEqual(previewMediaChecks(project,assets),[
    {path:'/cache/opening.webm',kind:'visual'},{path:'/cache/preview.m4a',kind:'soundtrack'},
  ]);
});

test('Kids Story verifies an animated timeline and its real soundtrack without a stock-media search',()=>{
  const project={subject:'A garden for Pip and Luma',productionMode:'kids_story'};
  assert.throws(()=>previewMediaChecks(project,{mixUrl:'/cache/preview.m4a'}),/timeline is unavailable/);
  const kidsTimeline={scenes:[{id:'seed'}],durationInFrames:1800};
  assert.throws(()=>previewMediaChecks(project,{kidsTimeline}),/soundtrack is unavailable/);
  assert.deepEqual(previewMediaChecks(project,{kidsTimeline,mixUrl:'/cache/preview.m4a'}),[
    {path:'/cache/preview.m4a',kind:'soundtrack'},
  ]);
});

test('a preview is only ready after both valid media responses; an HTML OK and empty audio both fail',async()=>{
  const checks=[{path:'/cache/coyote.jpg',kind:'visual'},{path:'/cache/preview.m4a',kind:'soundtrack'}];
  const seen=[];
  const fetcher=async(path,options)=>{
    seen.push({path,method:options.method});
    return new Response(null,{headers:{'Content-Type':path.endsWith('.jpg')?'image/jpeg':'audio/mp4','Content-Length':'24000'}});
  };
  assert.equal(await inspectPreviewMedia(checks,{fetcher,protocol:'http:'}),null);
  assert.deepEqual(seen,[{path:'/api/media/coyote.jpg',method:'HEAD'},{path:'/api/media/preview.m4a',method:'HEAD'}]);
  assert.deepEqual(await inspectPreviewMedia([checks[0]],{protocol:'studio:',fetcher:async()=>
    new Response(null,{headers:{'Content-Type':'text/html','Content-Length':'24000'}}),
  }),{kind:'visual',status:200,typeValid:false});
  assert.deepEqual(await inspectPreviewMedia([checks[1]],{protocol:'studio:',fetcher:async()=>
    new Response(null,{headers:{'Content-Type':'audio/mp4','Content-Length':'0'}}),
  }),{kind:'soundtrack',status:200,typeValid:true});
});
