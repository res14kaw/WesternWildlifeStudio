import assert from 'node:assert/strict';
import test from 'node:test';
import {broadcastVisualShots,localVisualPath,shotLabel,subjectVisualShots} from '../src/video/subject-media.mjs';

const scene=(id)=>({sceneId:id,durationSeconds:5});
const stag=(mark, extra={})=>({
  url:'/cache/deer/stag-'+mark+'.jpg',width:1920,height:1080,bytes:45000,
  sha256:mark.repeat(64),visualMatch:'subject-matched',...extra,
});

test('each required scene uses a verified subject visual even when the source has no scene tags',()=>{
  const plan={scenes:['opening','range','feeding','closing'].map(scene)};
  const assets={generatedPlan:plan,photos:[stag('a'),stag('b',{sceneIds:['opening']}),stag('c')]};
  const shots=subjectVisualShots({durationSeconds:20},assets);
  assert.equal(shots[0].asset.sha256,'b'.repeat(64));
  assert.equal(new Set(shots.slice(0,3).map(shot=>shot.asset.sha256)).size,3);
  assert.ok(shots.every(shot=>shot.asset.visualMatch==='subject-matched'));
  assert.notEqual(shots[2].asset.sha256,shots[3].asset.sha256);
});

test('a short clip cannot make a required subject shot drop to graphics or run past the clip',()=>{
  const assets={generatedPlan:{scenes:[scene('opening')]},photos:[stag('a')],clips:[
    stag('b',{url:'/cache/deer/stag.mp4',duration:2.1,sceneIds:['opening']}),
  ]};
  assert.equal(subjectVisualShots({durationSeconds:5},assets)[0].asset.sha256,'a'.repeat(64));
  assert.throws(()=>subjectVisualShots({durationSeconds:5},{...assets,photos:[]}),/No verified local subject/);
});

test('reusing an exact licensed video uses distinct bounded source intervals',()=>{
  const ids=['opening','feeding','light'];
  const clip=stag('b',{url:'/cache/deer/stag.mp4',duration:30,inPointSeconds:2,outPointSeconds:19,sceneIds:ids});
  const shots=subjectVisualShots({durationSeconds:15},{generatedPlan:{scenes:ids.map(scene)},clips:[clip]});
  assert.deepEqual(shots.map(({sourceStartSeconds,sourceEndSeconds,playbackRate})=>[sourceStartSeconds,sourceEndSeconds,playbackRate]),
    [[2,7,1],[7,12,1],[12,17,1]]);
  assert.equal(new Set(shots.map(shot=>shot.selectionKey)).size,3);
  assert.ok(shots.every(shot=>shot.kind==='clip'&&shot.exact&&shotLabel(shot)==='Source footage'));
});

test('a same-source still cannot cover consecutive required beats when there is no distinct fallback',()=>{
  const plan={scenes:[scene('opening'),scene('light')]};
  assert.throws(()=>subjectVisualShots({durationSeconds:10},{generatedPlan:plan,photos:[stag('a')]}),/covers scene 2/);
});

test('diagram and illustrated scenes retain a truthful visual mode and real scenes use the real source',()=>{
  const plan={scenes:[{...scene('art'),visualMode:'ai_illustration'},{...scene('diagram'),visualMode:'diagram'},scene('real')]};
  const illustration=stag('a',{sceneIds:['art'],visualMatch:'generated-illustration',generated:true});
  const genuine=stag('b',{sceneIds:['real']});
  const shots=subjectVisualShots({durationSeconds:15},{generatedPlan:plan,photos:[illustration,genuine]});
  assert.deepEqual(shots.map(shotLabel),['Illustration','Diagram','Source photo']);
  assert.equal(shots[0].asset.sha256,illustration.sha256);
  assert.equal(shots[1].asset,undefined);
  assert.ok(shots[1].graphicsKey);
  assert.equal(shots[2].asset.sha256,genuine.sha256);
});

test('a generated scene must have a verified local file before export',()=>{
  const project={durationSeconds:10};
  const scenes=[{...scene('art'),visualMode:'ai_illustration'},{...scene('depth'),visualMode:'diagram'}];
  const art=(mark,id,extra={})=>stag(mark,{url:'/cache/art/'+id+'.png',sceneIds:[id],visualMatch:'generated-illustration',...extra});
  const assets={generatedPlan:{scenes},photos:[art('a','art',{generatedProvider:'comfyui'})]};
  assert.throws(()=>broadcastVisualShots(project,assets,{requireFiles:true}),/covers scene 2/);
  assets.photos.push(art('b','depth'));
  const shots=broadcastVisualShots(project,assets,{requireFiles:true});
  assert.deepEqual(shots.map(({asset})=>asset.url),['/cache/art/art.png','/cache/art/depth.png']);
  assert.deepEqual(shots.map(shotLabel),['AI illustration','Diagram']);
});

test('exports reject duplicate scene IDs and saved visuals below the native floor',()=>{
  const project={durationSeconds:10};
  const userPhoto=stag('a',{width:1024,height:576});
  const verifiedPhoto=stag('b',{width:1280,height:720});
  assert.throws(()=>broadcastVisualShots(project,{generatedPlan:{scenes:[scene('open'),scene('open')]},photos:[verifiedPhoto]},{requireFiles:true}),
    /unique scene IDs/);
  const assets={generatedPlan:{scenes:[scene('open')]},photos:[userPhoto]};
  assert.throws(()=>broadcastVisualShots(project,assets,{requireFiles:true}),/No verified local subject/);
  assets.photos.push(verifiedPhoto);
  assert.equal(broadcastVisualShots(project,assets,{requireFiles:true})[0].asset,verifiedPhoto);
});

test('automatic fallback uses the illustration scoped to a beat ahead of a broad stock image',()=>{
  const photo=stag('a');
  const scoped=stag('b',{visualMatch:'generated-illustration',sceneIds:['explain']});
  const plan={scenes:[scene('explain')]};
  const [shot]=broadcastVisualShots({durationSeconds:5},{generatedPlan:plan,photos:[photo,scoped]},{requireFiles:true});
  assert.equal(shot.asset,scoped);
});

test('the exact-scene image wins over unrelated novelty and scoped fallback is editorial context',()=>{
  const plan={scenes:['exact','context','exact','last'].map(scene)};
  const exact=stag('a',{sceneIds:['exact']});
  const context=stag('b',{contextSceneIds:['context'],visualMatch:'related-scene'});
  const broad=stag('c');
  const shots=subjectVisualShots({durationSeconds:20},{generatedPlan:plan,photos:[broad,exact,context]});
  assert.deepEqual(shots.map(({asset})=>asset.sha256[0]),['a','b','a','c']);
  assert.deepEqual(shots.map(({exact})=>exact),[true,false,true,false]);
  assert.equal(shots[1].contextual,true);
  assert.throws(()=>subjectVisualShots({durationSeconds:20},{generatedPlan:plan,photos:[context]}),/No verified local subject/);
});

test('fallback picks circulate across every available relevant image',()=>{
  const sceneIds=['a','b','c','d','e','f'];
  const plan={scenes:sceneIds.map(scene)};
  const scoped=stag('a',{contextSceneIds:sceneIds,visualMatch:'related-scene'});
  const shots=subjectVisualShots({durationSeconds:30},{generatedPlan:plan,photos:[scoped,stag('b'),stag('c')]});
  assert.deepEqual(shots.map(({asset})=>asset.sha256[0]),['a','b','c','a','b','c']);
  assert.ok(shots.every(({contextual,exact})=>contextual&&exact===false));
});

test('an editorial shot does not consume the next scene’s exact image',()=>{
  const plan={scenes:['context','debate'].map(scene)};
  const exact=stag('a',{sceneIds:['debate'],contextSceneIds:['context']});
  const alternative=stag('b',{sceneIds:['campaign']});
  const shots=subjectVisualShots({durationSeconds:10},{generatedPlan:plan,photos:[exact,alternative]});
  assert.deepEqual(shots.map(({asset})=>asset.sha256[0]),['b','a']);
  assert.deepEqual(shots.map(shot=>shot.exact),[false,true]);
});

test('a contradictory mission cannot appear as an exact or fallback shot',()=>{
  const exact=stag('b',{label:'Apollo 12 moonwalk AS12-47-6921',sceneIds:['landing'],contextSceneIds:['landing']});
  const correct=stag('c',{label:'Apollo XI lunar landing imagery',sceneIds:['landing']});
  const plan={scenes:[{...scene('landing'),narrationText:'Apollo Eleven landed on the Moon.'}]};
  const shots=subjectVisualShots({durationSeconds:5},{generatedPlan:plan,photos:[exact,correct]});
  assert.equal(shots[0].asset.sha256,'c'.repeat(64));
});

test('an online URL, unverified subject, or invalid local cache path cannot satisfy required visuals',()=>{
  assert.equal(localVisualPath('http://127.0.0.1:3456/cache/deer/stag-a.jpg'),'deer/stag-a.jpg');
  assert.equal(localVisualPath('http://localhost:3456/cache/deer/stag-a.jpg'),'deer/stag-a.jpg');
  for(const url of ['https://example.com/cache/deer/stag-a.jpg','http://localhost:3457/cache/deer/stag-a.jpg','/cache/../other.jpg','/cache/deer%2Fa.jpg','/cache/deer/error.html']) {
    assert.equal(localVisualPath(url),null);
  }
  const photos=[stag('a',{url:'https://example.com/deer.jpg'}),stag('b',{visualMatch:'related-scene'}),stag('c',{bytes:0})];
  assert.throws(()=>subjectVisualShots({durationSeconds:5},{generatedPlan:{scenes:[scene('opening')]},photos}),/No verified local subject/);
});
