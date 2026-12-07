import assert from 'node:assert/strict';
import test from 'node:test';
import {externalSourceUrl,localSourceUrl,sourcePreviewFor} from '../src/app/source-preview.mjs';
import {broadcastVisualShots,replaceBroadcastVisual} from '../src/video/subject-media.mjs';

const photo=(key,sceneIds,extra={})=>({url:'/cache/'+key+'.jpg',bytes:45000,width:1920,height:1080,
  sha256:key.repeat(64),sceneIds,visualMatch:'subject-matched',license:'Public domain',...extra});
const scenes=[{sceneId:'one',heading:'Open'},{sceneId:'two',heading:'Look closer'},{sceneId:'three',heading:'Close'}];
const project={productionMode:'universal_studio',format:'long',frameRate:30,durationSeconds:90,sourceMode:'recorded',requiresSubjectVisuals:true};

function preparedScenes() {
  return {photos:[photo('a',['one']),photo('b',['two']),photo('c',['three']),photo('d',['two']),
    photo('e',['two'],{visualMatch:'generated-illustration',illustrative:true}),photo('f',[],{url:'https://example.org/file.jpg'})],
  generatedPlan:{scenes},generatedAudio:{narration:true,sceneTimings:[{startFrame:0,endFrame:450},
    {startFrame:450,endFrame:2250},{startFrame:2250,endFrame:2700}]},mixUrl:'/cache/doc/preview.m4a'};
}

test('source preview uses the planned shot, timed mix and only appropriate prepared replacements',()=>{
  const preview=sourcePreviewFor({...project,assets:preparedScenes()});
  assert.equal(preview.mix,'/cache/doc/preview.m4a');
  assert.equal(preview.mixLabel,'Narration and score mix');
  assert.deepEqual(preview.rows.map(row=>[row.asset.url,row.start,row.end]),[
    ['/cache/a.jpg',0,15],['/cache/b.jpg',15,75],['/cache/c.jpg',75,90],
  ]);
  assert.deepEqual(preview.rows[1].choices.map(choice=>choice.asset.url),['/cache/d.jpg']);
});

test('a selected replacement affects one shot and cannot target a stale or unverified selection',()=>{
  const assets=preparedScenes();
  const [,original]=broadcastVisualShots(project,assets,{requireFiles:true,includeChoices:true});
  const input={sceneId:'two',currentKey:original.selectionKey,replacementKey:original.choices[0].selectionKey};
  const revised=replaceBroadcastVisual(project,assets,input);
  assert.equal(assets.visualOverrides,undefined);
  assert.deepEqual(broadcastVisualShots(project,revised,{requireFiles:true}).map(shot=>shot.asset.url),[
    '/cache/a.jpg','/cache/d.jpg','/cache/c.jpg',
  ]);
  assert.throws(()=>replaceBroadcastVisual(project,revised,input),/scene changed/);
  assert.throws(()=>replaceBroadcastVisual(project,assets,{...input,replacementKey:'photo:'+'e'.repeat(64)}),/verified visual offered/);
  assert.throws(()=>replaceBroadcastVisual(project,assets,{...input,replacementKey:'https://example.org/file.jpg'}),/verified visual offered/);
});

test('recorded wildlife preview distinguishes the actual call, the mix and missing field audio',()=>{
  const call={url:'/cache/bird.ogg',license:'CC0 1.0'};
  const ambience={url:'/cache/woods.mp3',license:'Public domain'};
  const active={productionMode:'wildlife_youtube',species:{common:'American Robin'},
    assets:{call,ambience,photos:[photo('a')],alternates:[photo('b')],mixUrl:'/cache/work/preview.m4a'}};
  const preview=sourcePreviewFor(active);
  assert.deepEqual(preview.tracks,[{label:'Species recording',asset:call},{label:'Ambience',asset:ambience}]);
  assert.equal(preview.rows[0].choices[0].key,'/cache/b.jpg');
  assert.match(sourcePreviewFor({...active,assets:{...active.assets,call:null}}).warnings[0],/No matching call recording/);
});

test('completed legacy projects expose dated scene references without weakening preparation criteria',()=>{
  const old={...preparedScenes(),photos:[photo('a',['one'],{bytes:undefined}),
    photo('b',['two'],{bytes:undefined}),photo('c',['two'],{bytes:undefined})]};
  const finished=sourcePreviewFor({...project,status:'finished',export:{sha256:'e'.repeat(64)},assets:old});
  assert.match(finished.warnings[0],/Older export/);
  assert.equal(finished.rows[0].type,'Saved source photo');
  assert.equal(finished.rows[0].asset.url,'/cache/a.jpg');
  assert.deepEqual(finished.rows[0].choices,[]);
  assert.equal(finished.rows[1].asset,undefined);
  assert.equal(finished.rows[2].asset,undefined);
  const pending=sourcePreviewFor({...project,status:'ready',assets:old});
  assert.match(pending.warnings[0],/No verified local subject/);
  assert.deepEqual(pending.rows,[]);
});

test('previews use only local cached media, with HTTPS links for source evidence',()=>{
  assert.equal(localSourceUrl('http://localhost:3456/cache/saved/audio.m4a'),'/cache/saved/audio.m4a');
  assert.equal(localSourceUrl('https://example.org/cache/saved/audio.m4a'),null);
  assert.equal(localSourceUrl('/cache/../wrong.jpg'),null);
  assert.equal(localSourceUrl('/cache/saved/photo.html'),null);
  assert.equal(externalSourceUrl('javascript:alert(1)'),null);
  assert.equal(externalSourceUrl('https://photos.example.org/license'),'https://photos.example.org/license');
});
