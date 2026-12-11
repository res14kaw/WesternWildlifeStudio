import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {prepareAssets} from '../src/lib/asset-engine.mjs';
import {binaries} from '../src/lib/media.mjs';
import {parseOpenIntent} from '../src/lib/universal-intent.mjs';
import {broadcastVisualRejection,describeVisualSearchFailure,discoverUniversalVisuals} from '../src/lib/universal-visuals.mjs';
import {apolloMissionConflict,apolloMissionIds} from '../src/lib/visual-identity.mjs';
import {configuredLocalComfyUI} from '../src/lib/local-comfyui.mjs';
import {seoFor} from '../src/lib/wildlife.mjs';

const licenseUrl='https://creativecommons.org/licenses/by/4.0/';

function image(id,title,tags=[]) {
  return {title,provider:'flickr',creator:'Photographer',license_url:licenseUrl,width:2048,height:1280,
    url:`https://live.staticflickr.com/1/${id}.jpg`,foreign_landing_url:`https://www.flickr.com/photos/media/${id}`,
    tags:tags.map(name=>({name}))};
}

function visualSources(items,requests) {
  return {
    plain:value=>String(value??''),
    openLicense:input=>input===licenseUrl?{license:'CC BY 4.0',licenseUrl}:null,
    getJson:async(url,params)=>{
      requests.push({url,params});
      return url.startsWith('https://api.openverse.org/')?{results:items}:{};
    },
    validate:async(items,_kind,limit)=>items.slice(0,limit),
  };
}

test('a broad wildlife eagle search keeps the bird and excludes similarly named teams and aircraft',async()=>{
  const requests=[];
  const intent=parseOpenIntent('A video short with eagles.');
  const result=await discoverUniversalVisuals(intent,{},visualSources([
    image('1','Eagles Cheerleaders',['birds']),
    image('2','F-15E Strike Eagles',['birds']),
    image('3','Golden eagle',['aquila']),
  ],requests));
  assert.deepEqual(result.photos.map(({label})=>label),['Golden eagle']);
  assert.ok(requests.some(({params})=>params.q==='eagle bird of prey'));
  assert.ok(result.discovery.some(row=>row.provider==='Openverse' && row.verifiedMatches===1));
});

test('a sound prompt finds relevant infant pictures without requiring the recorded action in their title',async()=>{
  const requests=[];
  const intent=parseOpenIntent('make a short of cooing human babies');
  const result=await discoverUniversalVisuals(intent,{},visualSources([
    image('1','Rolleiflex Baby camera'),
    image('2','Baby gorilla with mother'),
    image('3','Newborn baby dragged in a container'),
    image('4','Sleeping newborn in a crib'),
  ],requests));
  assert.deepEqual(result.photos.map(({label})=>label),['Sleeping newborn in a crib']);
  assert.equal(result.photos[0].visualNote,'This photograph illustrates the subject of the narration.');
  assert.ok(requests.some(({params})=>params.q==='baby infant'));
});

test('baby photos use a licensed Commons full-HD derivative and reject mislabeled unsuitable photos',async()=>{
  const requests=[];
  const intent=parseOpenIntent('make a short of cooing human babies');
  const provider=visualSources([],requests);
  const file=(title,description)=>({title,imageinfo:[{
    width:5616,height:3744,mime:'image/jpeg',size:14_980_491,
    thumbwidth:1920,thumbheight:1280,
    thumburl:'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/29/Newborn.jpg/1920px-Newborn.jpg?utm_source=commons.wikimedia.org',
    url:'https://upload.wikimedia.org/wikipedia/commons/2/29/Newborn.jpg',
    descriptionurl:'https://commons.wikimedia.org/wiki/'+encodeURI(title),
    extmetadata:{LicenseUrl:{value:licenseUrl},Artist:{value:'Source photographer'},ImageDescription:{value:description}},
  }]});
  const getImages=provider.getJson;
  provider.getJson=async (url,params)=>{
    if(url.startsWith('https://api.openverse.org/')) return {results:[{
      ...image('960','Warm infant portrait',['family']),url:'https://cdn.stocksnap.io/img-thumbs/960w/TEST.jpg',
    }]};
    if (!params.titles) return getImages(url,params);
    requests.push({url,params});
    return {query:{pages:[
      file('File:Sleeping newborn infant.jpg','Sleeping newborn infant'),
      file("File:Sleeping baby, Baby's dreams, Moscow, Russia.jpg",'Sleeping newborn infant'),
      file('File:Cute baby portrait.jpg','A baby girl photographed out of focus'),
      file('File:Portrait of a newborn baby.jpg','A technician performs a hearing test on a newborn baby'),
    ]}};
  };
  const {photos}=await discoverUniversalVisuals(intent,{},provider);
  assert.deepEqual(photos.map(({label})=>label),['Sleeping newborn infant']);
  assert.ok(requests.some(({params})=>params.iiurlwidth===1920 && params.titles?.includes('File:Sleeping newborn infant.jpg')));
  assert.equal(photos[0].mediaUrl,'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/29/Newborn.jpg/1920px-Newborn.jpg');
  assert.equal(photos[0].width,1920);
  assert.equal(photos[0].source,'https://commons.wikimedia.org/wiki/File:Sleeping%20newborn%20infant.jpg');
});

test('general gorilla imagery agrees with the recorded western lowland subspecies',async()=>{
  const requests=[];
  const intent=parseOpenIntent('make a short of gorillas');
  const result=await discoverUniversalVisuals(intent,{},visualSources([
    image('1','Mountain Gorilla',['Gorilla beringei']),
    image('2','Gorilla in a treetop'),
    image('3','Western lowland gorilla',['Gorilla gorilla gorilla']),
  ],requests));
  assert.deepEqual(result.photos.map(({label})=>label),['Western lowland gorilla']);
  assert.ok(requests.some(({params})=>params.q==='western lowland gorilla'));
});

test('laughing baby narration searches clips first and falls back to relevant photographs',async()=>{
  const requests=[];
  const intent=parseOpenIntent('funny babies laughing');
  const result=await discoverUniversalVisuals(intent,{},visualSources([
    image('1','Sleeping newborn in a crib',['family']),
    image('2','Laughing baby walrus',['animal']),
    image('3','Laughing infant in a crib',['family']),
  ],requests));
  assert.deepEqual(result.photos.map(({label})=>label),['Laughing infant in a crib']);
  assert.deepEqual(result.clips,[]);
  assert.equal(result.discovery[0].kind,'clip');
  assert.ok(result.discovery.some(({kind})=>kind==='photo'));
  assert.ok(requests.some(({params})=>params.q==='smiling infant'));
});

test('broadcast source dimensions accept native full-HD in either orientation and reject narrow or stretched media',()=>{
  for(const [width,height] of [[1920,1080],[1080,1920],[3840,2160],[2000,1200]]) {
    assert.equal(broadcastVisualRejection(width,height),null);
  }
  assert.equal(broadcastVisualRejection(1280,720),'low-resolution');
  assert.equal(broadcastVisualRejection(1920,800),'low-resolution');
  assert.equal(broadcastVisualRejection(3500,1080),'aspect-ratio');
  assert.equal(broadcastVisualRejection(1920,Number.NaN),'invalid-dimensions');
  for(const [width,height] of [[1280,720],[720,1280],[1024,1024]]) {
    assert.equal(broadcastVisualRejection(width,height,true),null);
  }
  for(const [width,height] of [[640,360],[1024,576],[768,768],[1920,480]]) {
    assert.equal(broadcastVisualRejection(width,height,true),'low-resolution');
  }
});

test('Male Deer uses independent buck and stag searches and verifies Wikipedia leads through Commons',async()=>{
  const requests=[];
  const providers=visualSources([],requests);
  const file=(title,description,{license=licenseUrl}={})=>({title:'File:'+title,imageinfo:[{
    width:2500,height:1700,mime:'image/jpeg',size:580_000,
    url:'https://upload.wikimedia.org/wikipedia/commons/1/11/'+encodeURIComponent(title),
    descriptionurl:'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(title),
    extmetadata:{LicenseUrl:{value:license},Artist:{value:'Field photographer'},ImageDescription:{value:description}},
  }]});
  providers.getJson=async(url,params,options)=>{
    requests.push({url,params,headers:options?.headers});
    if(url==='https://en.wikipedia.org/w/api.php') return {query:{pages:[
      {title:'Mule deer',pageimage:'Mule_buck_in_forest.jpg'},{title:'Red deer',pageimage:'Red_stag_stock.jpg'},
    ]}};
    if(url!=='https://commons.wikimedia.org/w/api.php') return {};
    if(params.titles) return {query:{pages:[
      file('Mule buck in forest.jpg','Mule deer buck in a forest'),
      file('Red stag stock.jpg','Red deer stag',{license:'https://creativecommons.org/licenses/by-nc/4.0/'}),
    ]}};
    if(!params.gsrsearch.includes('filetype:bitmap')) return {};
    return {query:{pages:[
      file('White-tailed deer male outdoors.jpg','Adult male white-tailed deer'),
      file('Red deer stag.jpg','Photograph of a red deer stag'),
      file('White-tailed deer doe.jpg','A female deer without antlers'),
      file('Engraving of a male deer.jpg','Engraving of a male red deer'),
    ]}};
  };
  const result=await discoverUniversalVisuals({productionMode:'universal_studio',prompt:'Male Deer',
    primarySubject:'Male Deer'}, {},providers);
  assert.deepEqual(new Set(result.photos.map(asset=>asset.label)),new Set([
    'White-tailed deer male outdoors','Red deer stag','Mule buck in forest',
  ]));
  assert.ok(result.photos.every(asset=>asset.visualMatch==='subject-matched'));
  assert.ok(requests.some(({url,params,headers})=>url==='https://en.wikipedia.org/w/api.php'&&
    params.generator==='search'&&params.pilicense==='free'&&params.prop==='pageimages'&&params.pithumbsize===1280&&
    headers['user-agent']==='WildCallsOfNorthAmericaStudio/1.5.22 (Desktop Wildlife Pipeline; contact@wildcalls.local)'));
  assert.ok(requests.some(({url,params})=>url==='https://commons.wikimedia.org/w/api.php'&&
    params.titles?.includes('File:Mule buck in forest.jpg')));
  assert.ok(requests.some(({params})=>params.gsrsearch?.startsWith('stag deer filetype:bitmap')));
  assert.ok(requests.some(({params})=>params.gsrsearch?.startsWith('white-tailed deer buck filetype:bitmap')));
});

test('the strict deer search reports safe per-provider HTTP failures when no visual qualifies',async()=>{
  const providers=visualSources([],[]);
  providers.getJson=async(url)=>{
    if(url==='https://commons.wikimedia.org/w/api.php')throw Object.assign(new Error('private api key'),{providerStatus:503});
    if(url==='https://en.wikipedia.org/w/api.php')throw Object.assign(new Error('private api key'),{providerStatus:429});
    return {};
  };
  const result=await discoverUniversalVisuals({productionMode:'universal_studio',prompt:'Male Deer',subject:'Male Deer'}, {},providers);
  assert.equal(result.photos.length+result.clips.length,0);
  const detail=describeVisualSearchFailure(result.discovery);
  assert.match(detail,/Wikimedia Commons HTTP 503/);
  assert.match(detail,/Wikipedia PageImages HTTP 429/);
  assert.doesNotMatch(detail,/private api key/);
});

function publicFixturePhoto(label,description,{mime='image/jpeg',extra={}}={}) {
  const title='File:'+label+(mime==='image/svg+xml'?'.svg':'.jpg');
  const filename=encodeURIComponent(title.slice(5));
  return {title,imageinfo:[{width:1200,height:900,mime,size:215_000,
    url:'https://upload.wikimedia.org/wikipedia/commons/1/11/'+filename,
    descriptionurl:'https://commons.wikimedia.org/wiki/'+encodeURI(title),
    extmetadata:{LicenseUrl:{value:licenseUrl},Artist:{value:'Fixture photographer'},ImageDescription:{value:description}},...extra}]};
}

test('beat media groups shared entity requests and keeps exact, context and diagrams separate',async()=>{
  const requests=[];
  const providers=visualSources([],requests);
  const original=providers.getJson;
  providers.getJson=async(url,params)=>{
    if(url!=='https://commons.wikimedia.org/w/api.php')return original(url,params);
    requests.push({url,params});
    const lookup=params.gsrsearch??'';
    const pages=lookup.startsWith('cloud formation filetype:bitmap')?[
      publicFixturePhoto('Molecular Cloud Formation','A stellar gas simulation of cloud formation.'),
      publicFixturePhoto('Cloud formation at a weather front','Cloud formation in Earth’s atmosphere.'),
    ]:lookup.startsWith('water cycle evaporation diagram filetype:drawing')?[
      publicFixturePhoto('Aquarium Nitrogen Cycle','This aquarium chart is compared with water cycle evaporation.'),
      publicFixturePhoto('Water cycle evaporation diagram','Evaporation and the water cycle',{mime:'image/svg+xml',extra:{thumbwidth:1920,thumbheight:1440,
        thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/WaterCycle.svg/1920px-WaterCycle.svg.png'}}),
    ]:lookup.startsWith('cumulus cloud filetype:bitmap')?[
      publicFixturePhoto('Cumulus clouds above a field','A meteorological cumulus cloud over the open ground.'),
    ]:[];
    return {query:{pages}};
  };
  providers.validateVisual=async asset=>({asset:{...asset,sha256:asset.mediaUrl,url:'/cache/'+asset.mediaUrl.split('/').at(-1)}});
  const scene=(sceneId,primary,fallback,mediaPreference)=>({sceneId,exactVisualEntities:[primary],fallbackSearchTerms:[fallback],mediaPreference});
  const out=await discoverUniversalVisuals({productionMode:'universal_studio',prompt:'How clouds come together',subject:'Cloud formation',
    generatedPlan:{genre:'science',scenes:[scene('first','Cloud formation','Cloud','archival_photo'),
      scene('repeat','Cloud formation','Cloud','archival_photo'),scene('cycle','Water cycle evaporation diagram','Water cycle','diagram'),
      scene('missing','Cumulus cloud condensation','Cumulus cloud','archival_photo')]}},{},providers);
  assert.equal(requests.filter(({params})=>params.gsrsearch?.startsWith('cloud formation filetype:bitmap')).length,1);
  assert.deepEqual(out.photos.map(item=>item.label).sort(),['Cloud formation at a weather front','Cumulus clouds above a field','Water cycle evaporation diagram']);
  assert.deepEqual(out.photos.find(item=>item.label.startsWith('Cloud formation')).sceneIds,['first','repeat']);
  const illustration=out.photos.find(item=>item.label.startsWith('Water cycle'));
  assert.deepEqual(illustration.sceneIds,['cycle']);
  assert.match(illustration.mediaUrl,/\.svg\.png$/);
  const context=out.photos.find(item=>item.label.startsWith('Cumulus clouds'));
  assert.deepEqual(context.contextSceneIds,['missing']);
  assert.deepEqual(context.sceneIds,[]);
  assert.equal(context.visualMatch,'related-scene');
  assert.ok(out.discovery.find(row=>row.query==='cloud formation').verifiedMatches);
});

test('archival preferred footage needs verified public-domain metadata from a known collection',async()=>{
  const requests=[];
  const providers=visualSources([],requests);
  const original=providers.getJson;
  providers.getJson=async(url,params)=>{
    if(url==='https://archive.org/advancedsearch.php') {
      requests.push({url,params});
      return {response:{docs:[{identifier:'good'},{identifier:'unverified'},{identifier:'restricted'}]}};
    }
    if(url.startsWith('https://archive.org/metadata/')) {
      const item=url.split('/').at(-1);
      return {metadata:{title:'John F Kennedy inauguration, 1961',description:'National Archives footage of the oath of office.',
        creator:'National Archives',collection:['universal_newsreels'],date:'1961',rights:item==='unverified'?'':item==='restricted'?'All rights reserved':'Public domain'},
        files:[{name:item+'-small.mp4',source:'original',size:380_000,width:640,height:360},
          {name:item+'.mp4',source:'original',size:1_280_000,width:1280,height:720}]};
    }
    return original(url,params);
  };
  const validation=[];
  providers.validateVisual=async asset=>{
    validation.push(asset.mediaUrl);
    return {asset:{...asset,sha256:asset.mediaUrl,duration:10,url:'/cache/archival.mp4'}};
  };
  const out=await discoverUniversalVisuals({productionMode:'universal_studio',prompt:'Historical film about JFK',subject:'John F Kennedy',
    generatedPlan:{genre:'archival',scenes:[{sceneId:'oath',exactVisualEntities:['JFK inauguration 1961'],mediaPreference:'video'}]}},{},providers);
  assert.deepEqual(validation,['https://archive.org/download/good/good.mp4']);
  assert.equal(out.clips[0].provider,'Internet Archive');
  assert.equal(out.clips[0].license,'Public domain');
  assert.deepEqual(out.clips[0].sceneIds,['oath']);
  assert.equal(out.discovery.find(({provider})=>provider==='Internet Archive').lowResolutionRejected,1);
});

test('Kennedy biography context excludes later archival launches unless the beat asks for the launch',async()=>{
  const recent=publicFixturePhoto('John F Kennedy Library Digital Archives launch in 2011 with Caroline Kennedy',
    'John F Kennedy Library Digital Archives launch with Caroline Kennedy and Edwin Schlossberg, January 2011.');
  const period=publicFixturePhoto('John F Kennedy Navy portrait',
    'A period John F Kennedy portrait preserved in the archive.');
  const providers=visualSources([],[]);
  providers.getJson=async(url,params)=>url==='https://commons.wikimedia.org/w/api.php'&&
    /john f kennedy (?:archive|library digital archives launch)/.test(params.gsrsearch??'')?
    {query:{pages:[recent,period]}}:{};
  providers.validateVisual=async asset=>({asset:{...asset,sha256:asset.mediaUrl,url:'/cache/'+asset.mediaUrl.split('/').at(-1)}});
  const result=async exactVisualEntities=>discoverUniversalVisuals({
    productionMode:'universal_studio',prompt:'A historical brief on President John F. Kennedy',subject:'John F Kennedy',
    generatedPlan:{genre:'history',scenes:[{sceneId:'scene-001',mediaPreference:'archival_photo',exactVisualEntities,
      fallbackSearchTerms:['John F Kennedy archive']}]},
  },{},providers);
  const biography=await result(['John F Kennedy early education']);
  assert.deepEqual(biography.photos.map(asset=>asset.label),['John F Kennedy Navy portrait']);
  const launch=await result(['John F Kennedy Library Digital Archives launch 2011']);
  assert.deepEqual(launch.photos[0].sceneIds,['scene-001']);
  assert.match(launch.photos[0].label,/2011/);
});

test('Apollo mission aliases agree while known conflicting missions are excluded from exact and contextual beats',async()=>{
  assert.deepEqual([...apolloMissionIds(['Apollo XI','Apollo Eleven','Apollo 11'])],[11]);
  assert.equal(apolloMissionConflict('Apollo 11','Apollo XII photograph'),true);
  assert.equal(apolloMissionConflict('Apollo Eleven','Apollo Twelve on the lunar surface'),true);
  assert.equal(apolloMissionConflict('Apollo XI','https://example.test/Apollo/AS12-47-6921.jpg'),true);
  assert.equal(apolloMissionConflict('Apollo Eleven','Apollo program press portrait'),false);
  assert.equal(apolloMissionConflict('Compare Apollo 11 and Apollo XII','Apollo Twelve'),false);
  const wrong=publicFixturePhoto('Apollo XII lunar surface in 1969','Apollo 12 follows Apollo Eleven to the Moon.');
  const right=publicFixturePhoto('Apollo 11 lunar surface in 1969','Apollo XI on the lunar surface.');
  const both=visualSources([],[]);
  both.getJson=async(url,params)=>url==='https://commons.wikimedia.org/w/api.php'&&/apollo/.test(params.gsrsearch??'')?
    {query:{pages:[wrong,right]}}:{};
  both.validateVisual=async asset=>({asset:{...asset,sha256:asset.mediaUrl,url:'/cache/'+asset.mediaUrl.split('/').at(-1)}});
  const out=await discoverUniversalVisuals({productionMode:'universal_studio',prompt:'Historical documentary on John F. Kennedy',
    subject:'John F Kennedy',generatedPlan:{genre:'history',scenes:[
      {sceneId:'eleven',exactVisualEntities:['Apollo Eleven lunar surface 1969'],mediaPreference:'archival_photo'},
      {sceneId:'twelve',exactVisualEntities:['Apollo Twelve lunar surface 1969'],mediaPreference:'archival_photo'},
    ]}},{},both);
  assert.deepEqual(out.photos.map(({missionIdentity,sceneIds})=>({missionIdentity,sceneIds})).sort((a,b)=>
    a.missionIdentity.localeCompare(b.missionIdentity)),[
    {missionIdentity:'Apollo 11',sceneIds:['eleven']},{missionIdentity:'Apollo 12',sceneIds:['twelve']},
  ]);
});

test('3,700 m badge uses the actual Enigma observation and other cuts get independent footage windows',async()=>{
  const providers=visualSources([],[]);
  providers.validateVisual=async(asset,kind)=>({asset:{...asset,kind,sha256:asset.expectedHash,url:'/cache/noaa'}});
  const beat=(sceneId,exactVisualQuery)=>({sceneId,exactVisualQuery,visualMode:'real_media',mediaPreference:'video'});
  const project={...parseOpenIntent('A 45-second explainer about deep sea jellyfish in the midnight zone'),
    generatedPlan:{scenes:[beat('swimming','NOAA jellyfish bell pulsing swimming open ocean ROV'),
      beat('observed-depth','NOAA Crossota Enigma Seamount jellyfish 2016 3700 meters'),
      beat('extended','NOAA Crossota Enigma Seamount still bell extended tentacles 2016')]}};
  const result=await discoverUniversalVisuals(project,{},providers);
  assert.equal(result.clips.length,3);
  const [swimming,depth,extended]=result.clips;
  assert.match(swimming.source,/ex2205-dive02/);
  assert.equal(swimming.depthMeters,undefined);
  assert.match(depth.source,/Marianas_expedition/);
  assert.equal(depth.depthMeters,3700);
  assert.deepEqual(depth.sceneIds,['observed-depth']);
  assert.equal(depth.sha256,extended.sha256);
  assert.ok(depth.inPointSeconds>extended.outPointSeconds);
  const verify=providers.validateVisual;
  providers.validateVisual=async(asset,kind)=>kind==='clip'&&asset.depthMeters===3700?{reason:'quality'}:verify(asset,kind);
  const fallback=await discoverUniversalVisuals(project,{},providers);
  const still=fallback.photos.find(asset=>asset.sceneIds.includes('observed-depth'));
  assert.match(still.label,/Enigma Seamount observation/);
  assert.equal(still.depthMeters,3700);
});

test('original illustrated beats produce decoded native PNGs entirely offline',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-art-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('Illustrated mode must work offline');});
  const intent={productionMode:'universal_studio',sourceMode:'illustrated',format:'short',prompt:'A fictional illustrated moon story',
    subject:'Moon story',generatedPlan:{fictional:true,scenes:[
      {sceneId:'moon-01',heading:'Moon rises',exactVisualQuery:'moon over a sea',visualMode:'ai_illustration'},
      {sceneId:'moon-02',heading:'Jellyfish adventure',exactVisualQuery:'jellyfish underwater',visualMode:'ai_illustration'},
      {sceneId:'atolla-01',heading:'A crown jelly',exactVisualQuery:'Atolla swimming',visualMode:'ai_illustration'},
      {sceneId:'atolla-02',heading:'A single trailing tentacle',exactVisualQuery:'Atolla trailing tentacle',visualMode:'diagram'},
      {sceneId:'atolla-03',heading:'Prey contact',exactVisualQuery:'Atolla trailing tentacle and prey',visualMode:'diagram'},
    ]}};
  const result=await prepareAssets(intent,{}, {...binaries(),root});
  assert.equal(result.clips.length,0);
  assert.equal(result.photos.length,5);
  assert.equal(new Set(result.photos.map(asset=>asset.sha256)).size,5);
  for(const [index,asset] of result.photos.entries()) {
    assert.deepEqual([asset.width,asset.height],[1080,1920]);
    assert.equal(asset.visualMatch,'generated-illustration');
    assert.equal(asset.illustrative,true);
    assert.equal(asset.generated,true);
    assert.deepEqual(asset.sceneIds,[intent.generatedPlan.scenes[index].sceneId]);
    assert.equal((await readFile(asset.path)).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  }
});

const localComfyGraph={
  1:{class_type:'CLIPTextEncode',inputs:{text:'Unmodified workflow prompt'}},
  2:{class_type:'KSampler',inputs:{seed:42}},
  3:{class_type:'SaveImage',inputs:{filename_prefix:'Old prefix'}},
};

test('auto mode fills an uncovered beat with a verified local image while retaining matched footage',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-auto-visual-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const ff=binaries();
  const path=join(root,'media-fixture.mp4');
  await promisify(execFile)(ff.ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=12',
    '-t','6','-c:v','libx264','-threads','2','-preset','ultrafast',path]);
  const clip=await readFile(path);
  t.mock.method(globalThis,'fetch',async target=>{
    const url=new URL(target);
    if(url.host==='api.pexels.com'&&url.pathname==='/v1/videos/search'&&url.searchParams.get('query')==='marble ramp drop') {
      return Response.json({videos:[{url:'https://www.pexels.com/video/marble-ramp-drop-4/',duration:6,user:{name:'Ramp Operator'},
        video_files:[{width:1920,height:1080,file_type:'video/mp4',link:'https://videos.pexels.com/video-files/4/test.mp4'}]}]});
    }
    if(url.host==='videos.pexels.com') return new Response(clip);
    return Response.json({});
  });
  const project={...parseOpenIntent('Explain how a marble rolls down a ramp'),sourceMode:'auto',durationSeconds:10,
    primarySubject:'marble ramp',visualQueries:['marble ramp'],generatedPlan:{scenes:[
      {sceneId:'drop',exactVisualQuery:'marble ramp drop',visualMode:'real_media',mediaPreference:'video',durationSeconds:5},
      {sceneId:'bounce',heading:'Elastic rebound',exactVisualQuery:'elastic rebound blue laboratory',
        visualMode:'real_media',mediaPreference:'video',durationSeconds:5},
    ]}};
  const {clips,photos}=await prepareAssets(project,{pexels:'fixture-key'},{...ff,root});
  assert.deepEqual(clips.map(({sceneIds})=>sceneIds),[['drop']]);
  assert.deepEqual(photos.map(({sceneIds,generated,width})=>[sceneIds,generated,width]),[[['bounce'],true,1080]]);
  assert.equal((await readFile(photos[0].path)).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const recorded=await prepareAssets({...project,sourceMode:'recorded'},{pexels:'fixture-key'},{...ff,root});
  assert.equal(recorded.photos.length,0);
});

const mockComfyId='c7d50ab7-efc3-4197-93c3-726e6742f280';

test('configured ComfyUI submits a seeded graph and retrieves only its scoped local PNG',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-comfy-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const workflowFile=join(root,'workflow.json');
  await writeFile(workflowFile,JSON.stringify(localComfyGraph));
  const env={WWS_COMFYUI_WORKFLOW:workflowFile,WWS_COMFYUI_CLIP_NODE:'1'};
  let queued;
  let historyPolls=0;
  const paths=[];
  const fetchImpl=async (url,options)=>{
    assert.equal(url.origin,'http://127.0.0.1:8188');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    paths.push(url.pathname);
    if(url.pathname==='/prompt'){
      assert.equal(options.method,'POST');
      queued=JSON.parse(options.body);
      assert.match(queued.prompt[1].inputs.text,/Moon over a lake/);
      assert.equal(queued.prompt[2].inputs.seed,1863024659);
      assert.match(queued.prompt[3].inputs.filename_prefix,/^WesternWildlifeStudio\/studio-/);
      return Response.json({prompt_id:mockComfyId});
    }
    const filename=queued.prompt[3].inputs.filename_prefix.split('/').at(-1)+'_00001_.png';
    if(url.pathname==='/history/'+mockComfyId){
      if(historyPolls++===0)return Response.json({});
      return Response.json({[mockComfyId]:{status:{completed:true},outputs:{3:{images:[
        {type:'input',filename,subfolder:'WesternWildlifeStudio'},
        {type:'output',filename:'../'+filename,subfolder:'WesternWildlifeStudio'},
        {type:'output',filename,subfolder:'../WesternWildlifeStudio'},
        {type:'output',filename,subfolder:'WesternWildlifeStudio'},
      ]}}}});
    }
    assert.equal(url.pathname,'/view');
    assert.deepEqual(Object.fromEntries(url.searchParams),{filename,subfolder:'WesternWildlifeStudio',type:'output'});
    return new Response('PNG response body',{headers:{'content-type':'image/png'}});
  };
  const generate=await configuredLocalComfyUI({env,fetchImpl,pollMs:1});
  const project={subject:'Moon forest',prompt:'Make a Moon story'};
  const scene={sceneId:'scene-01',exactVisualQuery:'Moon over a lake',visualMode:'ai_illustration'};
  assert.equal(await generate(project,{...scene,visualMode:'diagram'}),null);
  assert.equal(paths.length,0);
  assert.equal(await (await generate(project,scene)).text(),'PNG response body');
  assert.deepEqual(paths,['/prompt','/history/'+mockComfyId,'/history/'+mockComfyId,'/view']);
  assert.deepEqual(JSON.parse(await readFile(workflowFile,'utf8')),localComfyGraph);
});

test('configured ComfyUI rejects workflows containing billing nodes and falls back after a local service failure',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-comfy-guard-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const workflowFile=join(root,'workflow.json');
  const env={WWS_COMFYUI_WORKFLOW:workflowFile,WWS_COMFYUI_CLIP_NODE:'1'};
  let calls=0;
  const fetchImpl=async()=>{calls++;throw new TypeError('fetch failed');};
  await writeFile(workflowFile,JSON.stringify({...localComfyGraph,4:{class_type:'OpenAIDalle3',inputs:{}}}));
  assert.equal(await configuredLocalComfyUI({env,fetchImpl}),null);
  assert.equal(calls,0);
  await writeFile(workflowFile,JSON.stringify(localComfyGraph));
  const generate=await configuredLocalComfyUI({env,fetchImpl});
  const scene={sceneId:'test',visualMode:'ai_illustration'};
  assert.equal(await generate({prompt:'An illustrated story'},scene),null);
  assert.equal(await generate({prompt:'An illustrated story'},scene),null);
  assert.equal(calls,1);
});

test('studio checks ComfyUI PNGs with the media decoder and replaces invalid files with original local art',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-comfy-png-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const workflowFile=join(root,'workflow.json');
  await writeFile(workflowFile,JSON.stringify(localComfyGraph));
  const env={WWS_COMFYUI_WORKFLOW:workflowFile,WWS_COMFYUI_CLIP_NODE:'1'};
  const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined)delete process.env[key];
      else process.env[key]=value;
    }
  });
  const {default:sharp}=await import('sharp');
  const genuine=await sharp({create:{width:1024,height:1024,channels:3,background:'#3dc7c8'}}).png().toBuffer();
  let localPostCount=0;
  let prefix;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url.origin,'http://127.0.0.1:8188');
    if(url.pathname==='/prompt'){
      localPostCount++;
      prefix=JSON.parse(options.body).prompt[3].inputs.filename_prefix.split('/').at(-1);
      return Response.json({prompt_id:mockComfyId});
    }
    if(url.pathname==='/history/'+mockComfyId)return Response.json({[mockComfyId]:{status:{completed:true},outputs:{
      3:{images:[{type:'output',filename:prefix+'_00001_.png',subfolder:'WesternWildlifeStudio'}]},
    }}});
    assert.equal(url.pathname,'/view');
    return new Response(localPostCount===1?genuine:Buffer.from('this is HTML, not a PNG'),{headers:{'content-type':'image/png'}});
  });
  const project={productionMode:'universal_studio',sourceMode:'illustrated',format:'long',prompt:'A fictional ocean story',
    generatedPlan:{fictional:true,scenes:[
      {sceneId:'art-01',heading:'Life underwater',exactVisualQuery:'jellyfish swimming',visualMode:'ai_illustration'},
      {sceneId:'diagram-01',heading:'Ocean layers',exactVisualQuery:'midnight zone depth chart',visualMode:'diagram'},
      {sceneId:'art-02',heading:'A place to explore',exactVisualQuery:'deep ocean canyon',visualMode:'ai_illustration'},
    ]}};
  const {photos}=await prepareAssets(project,{}, {...binaries(),root});
  assert.equal(localPostCount,2);
  assert.deepEqual(photos.map(({width,height,generatedProvider,sceneIds})=>[width,height,generatedProvider,sceneIds[0]]),[
    [1024,1024,'comfyui','art-01'],[1920,1080,undefined,'diagram-01'],[1920,1080,undefined,'art-02'],
  ]);
});

test('broadcast discovery prefers vetted video, records failed variants, and preserves scene association and credits',async()=>{
  const requests=[];
  const intent={
    ...parseOpenIntent('Explain how marbles roll down a ramp'),
    primarySubject:'marble ramp',visualQueries:['marble ramp'],
    generatedPlan:{title:'How Marbles Roll',scenes:[
      {sceneId:'ramp-drop',beatType:'hook',heading:'The drop',videoSearchQueries:['marble ramp drop'],imageFallbackQueries:['marble ramp']},
    ]},
  };
  const provider=visualSources([],requests);
  const original=provider.getJson;
  const clip=(id,width,height,more={})=>({
    url:'https://www.pexels.com/video/marble-ramp-drop-'+id+'/',duration:8,user:{name:'Ramp Operator'},
    video_files:[{width,height,file_type:'video/mp4',link:'https://videos.pexels.com/video-files/'+id+'/ramp.mp4'}],...more,
  });
  provider.getJson=async (url,params,options)=>{
    if(url==='https://api.pexels.com/v1/videos/search') {
      assert.equal(options.headers.Authorization,'fixture-key');
      requests.push({url,params});
      return {videos:[
        clip(1,1280,720),clip(2,1080,1920),
        clip(3,1920,1080,{watermarked:true}),
        clip(4,1920,1080),
      ]};
    }
    return original(url,params);
  };
  provider.validateVisual=async asset=>asset.mediaUrl.includes('/4/')?{reason:'low-resolution'}:
    {asset:{...asset,duration:7.94,url:'/cache/verified.mp4',sha256:'verified-by-fixture'}};
  const result=await discoverUniversalVisuals(intent,{pexels:'fixture-key'},provider);
  assert.equal(result.clips.length,1);
  assert.equal(result.clips[0].durationSeconds,7.94);
  assert.deepEqual(result.clips[0].sceneIds,['ramp-drop']);
  assert.equal(result.clips[0].width,1080);
  assert.equal(result.clips[0].credit,'Ramp Operator');
  const row=result.discovery.find(item=>item.provider==='Pexels'&&item.query==='marble ramp drop'&&item.kind==='clip');
  assert.equal(row.hdMatches,1);
  assert.equal(row.lowResolutionRejected,2);
  assert.equal(row.qualityRejected,1);
  assert.ok(requests.findIndex(call=>call.url.includes('/v1/videos'))<requests.findIndex(call=>call.url.includes('/v1/images')));
  const description=seoFor(intent,{...result,generatedPlan:intent.generatedPlan,generatedAudio:{narration:true}}).description;
  assert.match(description,/Footage credits/);
  assert.match(description,/Ramp Operator/);
  assert.match(description,/pexels\.com\/license/);
});

test('broadcast media checks decode actual downloads instead of trusting provider dimensions',async(t)=>{
  const root=await mkdtemp(join(tmpdir(),'wws-broadcast-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const ff=binaries();
  const run=promisify(execFile);
  const make=async(name,dimensions,tag)=>{
    const file=join(root,name+'.mp4');
    await run(ff.ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size='+dimensions+':rate=12',
      '-t','2.2','-c:v','libx264','-threads','2','-preset','ultrafast','-metadata','title='+tag,file]);
    return readFile(file);
  };
  const low=await make('low','1280x720','Clean source');
  const clean=await make('native','1080x1920','Clean source');
  const marked=await make('marked','1080x1920','Stock footage preview - watermark');
  const broken=Buffer.from('0000ftyp00000000 damaged fixture');
  const contents={1:low,2:clean,3:marked,4:broken};
  t.mock.method(globalThis,'fetch',async target=>{
    const url=new URL(target);
    if(url.host==='api.pexels.com'&&url.pathname==='/v1/videos/search') {
      return Response.json({videos:Object.keys(contents).map(id=>({
        url:'https://www.pexels.com/video/marble-ramp-'+id+'/',duration:13,user:{name:'Fixture credit'},
        video_files:[{width:1920,height:1080,file_type:'video/mp4',
          link:'https://videos.pexels.com/video-files/'+id+'/test.mp4'}],
      }))});
    }
    if(url.host==='videos.pexels.com') return new Response(contents[url.pathname.split('/')[2]]);
    return Response.json({});
  });
  const intent={...parseOpenIntent('Explain why a marble rolls'),primarySubject:'marble ramp',visualQueries:['marble ramp']};
  const result=await prepareAssets(intent,{pexels:'local-test-key'},{...ff,root});
  assert.equal(result.clips.length,1);
  assert.equal(result.clips[0].width,1080);
  assert.equal(result.clips[0].height,1920);
  assert.match(result.clips[0].sha256,/^[0-9a-f]{64}$/);
  assert.ok(result.clips[0].durationSeconds>=2.1&&result.clips[0].durationSeconds<2.3);
  const row=result.discovery.find(item=>item.provider==='Pexels'&&item.kind==='clip');
  assert.equal(row.hdMatches,1);
  assert.equal(row.lowResolutionRejected,1);
  assert.equal(row.qualityRejected,2);
});

test('Wikipedia PageImages discovers licensed Commons files even when Commons search fails',async()=>{
  const requests=[];
  const intent={...parseOpenIntent('Explain how a sundial works'),primarySubject:'sundial',visualQueries:['sundial']};
  const provider=visualSources([],requests);
  const query=provider.getJson;
  const detail=(name,rights)=>({title:'File:'+name,imageinfo:[{
      width:2400,height:1200,mime:'image/jpeg',size:750000,
      descriptionurl:'https://commons.wikimedia.org/wiki/File:'+name,
      url:'https://upload.wikimedia.org/wikipedia/commons/a/af/'+name,
      extmetadata:{LicenseUrl:{value:rights},Artist:{value:'Known author'},ImageDescription:{value:'Sundial photographed in a garden'}},
  }]});
  provider.getJson=async(url,params,options)=>{
    if(url==='https://en.wikipedia.org/w/api.php') {
      requests.push({url,params,headers:options.headers});
      return {query:{pages:[{pageimage:'Sundial.jpg',thumbnail:{source:'https://untrusted.invalid/preview.jpg'}},
        {pageimage:'Sundial.jpg'},{pageimage:'SundialUnlicensed.jpg'},{pageimage:'Not_an_image.html'}]}};
    }
    if(url!=='https://commons.wikimedia.org/w/api.php')return query(url,params);
    requests.push({url,params,headers:options.headers});
    if(params.generator==='search')throw Object.assign(new Error('service unavailable'),{providerStatus:503});
    return {query:{pages:[detail('Sundial.jpg',licenseUrl),detail('SundialUnlicensed.jpg','https://example.com/no-license') ]}};
  };
  const result=await discoverUniversalVisuals(intent,{},provider);
  assert.deepEqual(result.photos.map(photo=>photo.source),['https://commons.wikimedia.org/wiki/File:Sundial.jpg']);
  assert.ok(requests.some(({params,headers})=>params.generator==='search'&&params.gsrnamespace===6&&
    params.iiprop==='url|size|mime|extmetadata'&&headers['user-agent']==='WildCallsOfNorthAmericaStudio/1.5.22 (Desktop Wildlife Pipeline; contact@wildcalls.local)'));
  assert.deepEqual(requests.filter(({params})=>params.titles).map(({params})=>params.titles),
    ['File:Sundial.jpg|File:SundialUnlicensed.jpg']);
  assert.ok(result.discovery.some(row=>row.provider==='Wikimedia Commons'&&row.failure==='HTTP 503'));
  assert.ok(result.discovery.some(row=>row.provider==='Wikipedia PageImages'&&row.verifiedMatches===1));
});
