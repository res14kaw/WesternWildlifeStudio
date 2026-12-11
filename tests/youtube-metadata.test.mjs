import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePrompt,seoFor} from '../src/lib/wildlife.mjs';
import {YOUTUBE_TAG_LIMIT,youtubeTagBytes} from '../src/lib/youtube-metadata.mjs';

const credit={credit:'Exact CC author',license:'CC BY 2.0',licenseUrl:'https://creativecommons.org/licenses/by/2.0/',
  source:'https://example.org/source#license'};
const photo={...credit,kind:'photo',label:'A photographed scene'};
const call={...credit,kind:'call',label:'Coyotes yipping and howling',location:'Mojave National Preserve, California'};
const plan={title:'How a Paper Airplane Glides',scenes:[{heading:'The shape of the wings'},{heading:'Air pushes on the wings'}]};

function assertPackaging(value,short=false){
  assert.ok([...value.title].length>0&&[...value.title].length<60,value.title);
  assert.ok(value.hashtags.length>=4&&value.hashtags.length<=5,JSON.stringify(value.hashtags));
  assert.equal(value.description.split('\n').at(-1),value.hashtags.join(' '));
  assert.equal((value.description.replace(/https?:\/\/\S+/g,'').match(/#[\p{L}\p{N}]+/gu)??[]).length,value.hashtags.length);
  assert.ok(value.hashtags.every(tag=>/^#[\p{L}\p{M}\p{N}]+$/u.test(tag)));
  assert.doesNotMatch(value.description,/#(?:viral|fyp|trending)\b/i);
  const tags=value.tags.map(tag=>tag.toLowerCase());
  assert.equal(new Set(tags).size,tags.length);
  assert.ok(tags.length>=12&&tags.length<=15,JSON.stringify(value.tags));
  assert.ok(youtubeTagBytes(value.tags)<=YOUTUBE_TAG_LIMIT);
  assert.ok(!value.tags.some(tag=>/[,#<\r\n>]/.test(tag)));
  if(short) {
    assert.equal(value.hashtags[0],'#Shorts');
    assert.equal(tags.filter(tag=>tag==='shorts').length,1);
  } else assert.ok(!value.hashtags.includes('#Shorts'));
}

test('recorded wildlife Short suggestions use the verified call and retain attribution after imported credits',()=>{
  const project=parsePrompt('Coyote','short');
  const output=seoFor({...project,metadataEdits:{intro:'Listen along #FYP. See https://example.org/map#park.'}},
    {photos:[photo],call,ownedAudioSources:[{...credit,credit:'Owner-supplied source'}]});
  assertPackaging(output,true);
  assert.match(output.title,/Listen for the Yips and Howls/);
  assert.ok(output.tags.includes('Coyote howling'));
  assert.ok(output.tags.includes('Coyote in California'));
  assert.match(output.description,/Listen along FYP\. See https:\/\/example\.org\/map#park\./);
  assert.match(output.description,/Imported audio credits\nOwner-supplied source/);
  assert.match(output.description,/https:\/\/example\.org\/source#license/);
  assert.match(output.description,/Picture and sound were sourced separately/);
});

test('same-capture claims require matching verified source and describe the exact vocalization',()=>{
  const project={...parsePrompt('Coyote','short'),requiresSynchronizedWildlife:true};
  const sha256='f'.repeat(64);
  const clip={...credit,kind:'clip',label:'Coyote yelping',location:'San Jose, California',sha256,
    notes:'Both picture and sound come from this recording. Background dogs are audible.'};
  const asset={...clip,kind:'call',captureSha256:sha256};
  const synchronizedField={sourceSha256:sha256,segmentFrames:630,callLabel:'Listen for the sharp yelps'};
  const output=seoFor(project,{photos:[],clips:[clip],call:asset,synchronizedField});
  assertPackaging(output,true);
  assert.match(output.title,/Listen for the Sharp Yelps/);
  assert.match(output.description,/original sound captured with this footage in San Jose, California/);
  assert.match(output.description,/The synchronized excerpt repeats\. Background dogs are audible\./);
  assert.doesNotMatch(output.description,/separately|howl/i);
  assert.doesNotMatch(output.tags.join(','),/howl/i);
  assert.match(seoFor(project,{photos:[],clips:[clip],call:{...asset,captureSha256:'1'.repeat(64)},synchronizedField}).description,
    /Picture and sound were sourced separately/);
});

test('music, nonfiction, fiction, and Kids Story all package accurate distinct discovery metadata',()=>{
  const wildlife=seoFor(parsePrompt('Coyote','long'),{photos:[photo],ambience:{...credit,audioRole:'music',label:'Piano'}});
  assertPackaging(wildlife);
  assert.doesNotMatch(wildlife.hashtags.join(' '),/CoyoteHowl|CoyoteCalls|WildlifeSounds/i);
  const universal=seoFor({format:'short',productionMode:'universal_studio',primarySubject:'paper airplane glides',
    prompt:'Explain how a paper airplane glides'},{photos:[photo],generatedPlan:plan,generatedAudio:{narration:true}});
  assertPackaging(universal,true);
  assert.match(universal.description,/licensed photographs/);
  assert.match(universal.description,/Computer-generated narration\./);
  const story=seoFor({format:'short',productionMode:'universal_studio',subject:'Ollie Finds a Lantern'},
    {photos:[{generated:true}],generatedPlan:{...plan,title:'Ollie Finds a Lantern',fictional:true},generatedAudio:{narration:true}});
  assertPackaging(story,true);
  assert.ok(story.hashtags.includes('#Storytelling'));
  assert.match(story.title,/Illustrated Story$/);
  assert.match(story.description,/original illustrations/);
  const kids=seoFor({format:'long',title:'Pip and Luma Grow a Seed',productionMode:'kids_story'},
    {kidsTimeline:{lesson:'A seed needs water, light, and time.'}});
  assertPackaging(kids);
  assert.match(kids.description,/water, light, and time/);
  assert.ok(kids.hashtags.includes('#PipAndLuma'));
});

test('Universal metadata attributes the exact selected shots and fits the description without clipping source links',()=>{
  const first={...photo,credit:'First recordist',sha256:'a'.repeat(64),url:'/cache/first.jpg',width:1920,height:1080,bytes:100_000,
    source:'https://example.org/first-'+ 'a'.repeat(1880),sceneIds:['first']};
  const second={...photo,credit:'Second recordist',sha256:'b'.repeat(64),url:'/cache/second.jpg',width:1920,height:1080,bytes:100_000,
    source:'https://example.org/second-'+ 'b'.repeat(1880),sceneIds:['second']};
  const unused={...first,credit:'Unused alternate',source:'https://example.org/alternate',sha256:'c'.repeat(64),url:'/cache/alternate.jpg'};
  const chapters=Array.from({length:3},(_,index)=>({startSeconds:index*10,title:'Optional chapter '+ 'notes '.repeat(50)}));
  const reference={title:'Original research',url:'https://example.org/research#record'};
  const generatedPlan={title:'Verified birds on a lake',scenes:[{sceneId:'first',heading:'First shot'},{sceneId:'second',heading:'Second shot'}],
    chapters,references:[reference]};
  const project={format:'long',productionMode:'universal_studio',primarySubject:'Birds by the lake',durationSeconds:30,
    metadataEdits:{intro:'Field notes kept in the description.'}};
  const assets={photos:[first,second,unused],generatedPlan,generatedAudio:{narration:true}};
  const output=seoFor(project,assets);
  assertPackaging(output);
  assert.ok(Buffer.byteLength(output.description,'utf8')<=5000);
  for(const url of [first.source,second.source,first.licenseUrl,reference.url]) assert.ok(output.description.includes(url));
  assert.match(output.description,/Field notes kept in the description/);
  assert.doesNotMatch(output.description,/Unused alternate|Optional chapter/);
  assert.match(output.chapters,/Optional chapter/);
  const longCredit={...credit,source:'https://example.org/audio-'+ 'c'.repeat(1400)};
  const local=seoFor(project,{...assets,ownedAudioSources:[longCredit]});
  assert.ok(Buffer.byteLength(local.description,'utf8')>5000);
  assert.ok(local.description.includes(longCredit.source));
  assert.doesNotMatch(local.description,/Optional chapter/);
  assert.equal(local.description.split('\n').at(-1),local.hashtags.join(' '));
});

test('multibyte titles and tag budgets are bounded without changing a manually approved title',()=>{
  const title='コハクチョウとカモを観察する川辺の長い映画の題名'.repeat(4);
  const format='long';
  const project={format,productionMode:'universal_studio',primarySubject:title,prompt:'a nature documentary'};
  const assets={photos:[photo],generatedPlan:{title,scenes:[{heading:'冒頭'},{heading:'解説'}]},generatedAudio:{narration:true}};
  assertPackaging(seoFor(project,assets));
  const manual='An intentionally longer custom title approved in the review editor';
  assert.equal(seoFor({...project,metadataEdits:{title:manual}},assets).title,manual);
  assert.equal(youtubeTagBytes(['seal','gray wolf','鶴']),20);
});
