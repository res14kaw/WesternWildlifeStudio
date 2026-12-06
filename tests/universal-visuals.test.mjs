import assert from 'node:assert/strict';
import test from 'node:test';
import {parseOpenIntent} from '../src/lib/universal-intent.mjs';
import {discoverUniversalVisuals} from '../src/lib/universal-visuals.mjs';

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

test('laughing baby narration uses relevant photographs without searching for clips',async()=>{
  const requests=[];
  const intent=parseOpenIntent('funny babies laughing');
  const result=await discoverUniversalVisuals(intent,{},visualSources([
    image('1','Sleeping newborn in a crib',['family']),
    image('2','Laughing baby walrus',['animal']),
    image('3','Laughing infant in a crib',['family']),
  ],requests));
  assert.deepEqual(result.photos.map(({label})=>label),['Laughing infant in a crib']);
  assert.deepEqual(result.clips,[]);
  assert.ok(result.discovery.every(({kind})=>kind==='photo'));
  assert.ok(requests.some(({params})=>params.q==='smiling infant'));
});

test('DuckDuckGo fallback follows only Commons file references and still checks the license',async()=>{
  const requests=[];
  const intent=parseOpenIntent('Explain how a sundial works');
  const provider=visualSources([],requests);
  const query=provider.getJson;
  provider.getText=async (url,params)=>{
    requests.push({url,params});
    const target=encodeURIComponent('https://commons.wikimedia.org/wiki/File:Sundial.jpg');
    return '<a href="//duckduckgo.com/l/?uddg='+target+'&amp;rut=ref">Sundial</a>'+
      '<a href="https://untrusted.invalid/wiki/File:Sundial.jpg">Untrusted</a>';
  };
  provider.getJson=async(url,params)=>{
    if (!params.titles) return query(url,params);
    requests.push({url,params});
    return {query:{pages:[{title:'File:Sundial.jpg',imageinfo:[{
      width:2400,height:1200,mime:'image/jpeg',size:750000,
      descriptionurl:'https://commons.wikimedia.org/wiki/File:Sundial.jpg',
      url:'https://upload.wikimedia.org/wikipedia/commons/a/af/Sundial.jpg',
      extmetadata:{LicenseUrl:{value:licenseUrl},Artist:{value:'Known author'},ImageDescription:{value:'Sundial photographed in a garden'}},
    }]}]}};
  };
  const result=await discoverUniversalVisuals({...intent,primarySubject:'sundial',visualQueries:['sundial']},{},provider);
  assert.deepEqual(result.photos.map(photo=>photo.source),['https://commons.wikimedia.org/wiki/File:Sundial.jpg']);
  assert.ok(requests.some(({params})=>params.titles==='File:Sundial.jpg'));
  assert.equal(result.discovery.at(-1).provider,'DuckDuckGo Commons discovery');
  provider.getText=async()=>'<form id="challenge-form">Verification required</form>';
  const challenge=await discoverUniversalVisuals({...intent,primarySubject:'sundial',visualQueries:['sundial']},{},provider);
  assert.equal(challenge.discovery.at(-1).state,'unavailable');
  assert.deepEqual(challenge.photos,[]);
});
