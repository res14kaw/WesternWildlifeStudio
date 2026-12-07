import assert from 'node:assert/strict';
import test from 'node:test';
import {applyStoryboardEdits,storyboardFor} from '../src/lib/storyboard-edits.mjs';
import {planNarrationTimeline} from '../src/lib/broadcast-timing.mjs';

const photo=(key,sceneId)=>({url:`/cache/${key}.jpg`,bytes:45000,width:1920,height:1080,
  sha256:key.repeat(64),sceneId,visualMatch:'subject-matched',license:'Public domain'});

function documentary() {
  const scenes=[{sceneId:'first',heading:'The first call',narrationText:'Listen to the bird.',chapterId:'a',chapterTitle:'The call'},
    {sceneId:'second',heading:'Listen closer',narrationText:'Wait for the next call.',chapterId:'b',chapterTitle:'The answer'}];
  return {id:'bird',status:'ready',productionMode:'universal_studio',format:'short',durationSeconds:10,requiresSubjectVisuals:true,
    assets:{photos:[photo('a','first'),photo('b','second'),photo('c','second')],generatedPlan:{scenes},
      generatedAudio:{sceneTimings:[{startFrame:0,endFrame:240},{startFrame:240,endFrame:600}]}}};
}

test('reorders stable IDs, locks edited frame spans and applies only a verified scene visual',()=>{
  const project=documentary();
  const model=storyboardFor(project);
  const [first,second]=model.scenes;
  const input={revision:model.revision,order:[second.id,first.id],edits:[
    {id:second.id,durationFrames:255,narrationText:'Listen for the reply.',caption:'One call, then a reply.',
      visual:{currentKey:second.visual.key,replacementKey:second.visual.choices[0].key}},
  ]};
  const result=applyStoryboardEdits(project,input);
  assert.equal(result.durationSeconds,8.25);
  assert.equal(result.audioChanged,true);
  assert.equal(result.timingChanged,true);
  assert.deepEqual(result.plan.scenes.map(scene=>[scene.sceneId,scene.editorDurationFrames,scene.editorCaption]),
    [['second',255,'One call, then a reply.'],['first',240,undefined]]);
  assert.deepEqual(result.plan.chapters.map(({title,startSeconds})=>[title,startSeconds]),[['The answer',0],['The call',4.25]]);
  assert.equal(result.assets.visualOverrides.second,'photo:'+'c'.repeat(64));
  assert.equal(project.assets.generatedPlan.scenes[0].sceneId,'first');
  assert.equal(project.assets.visualOverrides,undefined);
  const timing=planNarrationTimeline({...project,durationSeconds:8.25},result.plan.scenes,60,[{durationMs:6500},{durationMs:80}]);
  assert.deepEqual(timing.slots.map(({startFrame,endFrame})=>[startFrame,endFrame]),[[0,255],[255,495]]);
  assert.throws(()=>timing.build([{durationMs:5100},{durationMs:300}]),/scene 1.*Shorten/);
});

test('rejects stale, duplicate, out-of-range and uploaded edits',()=>{
  const project=documentary();
  const {revision}=storyboardFor(project);
  const request={revision,order:['first','second'],edits:[]};
  assert.throws(()=>applyStoryboardEdits(project,{...request,revision:'old'}),/storyboard changed/);
  assert.throws(()=>applyStoryboardEdits(project,{...request,order:['first','first']}),/exactly once/);
  assert.throws(()=>applyStoryboardEdits(project,{...request,edits:[{id:'first',durationFrames:59}]}),/1 and 60/);
  assert.throws(()=>applyStoryboardEdits(project,{...request,edits:[{id:'first',caption:'a'.repeat(161)}]}),/160 characters/);
  assert.throws(()=>applyStoryboardEdits({...project,youtubeUpload:{receipt:{videoId:'verified'}}},request),/without an export or YouTube upload/);
  assert.equal(storyboardFor({...project,status:'finished',export:{sha256:'a'.repeat(64)}}),null);
});

test('keeps caption and dialogue separate and reuses the soundtrack for a caption-only Kids Story change',()=>{
  const line={speaker:'pip',text:'Let us find the clue.'};
  const raw={id:'start',action:'intro',minSeconds:5,lines:[line]};
  const timeline={format:{fps:30},scenes:[{...raw,startFrame:0,durationInFrames:150,
    lines:[{...line,fromFrame:10,spokenFrames:70}]}]};
  const project={id:'story',status:'ready',productionMode:'kids_story',kidsStory:{scenes:[raw]},assets:{kidsTimeline:timeline}};
  const {revision}=storyboardFor(project);
  const result=applyStoryboardEdits(project,{revision,order:['start'],edits:[{id:'start',lines:[{index:0,caption:''}]}]});
  assert.equal(result.audioChanged,false);
  assert.equal(result.story.scenes[0].lines[0].text,line.text);
  assert.equal(result.assets.kidsTimeline.scenes[0].lines[0].editorCaption,'');
  assert.equal(result.assets.kidsTimeline.scenes[0].lines[0].spokenFrames,70);
  const changed=applyStoryboardEdits(project,{revision,order:['start'],edits:[{id:'start',lines:[{index:0,text:'Follow me.'}]}]});
  assert.equal(changed.audioChanged,true);
  assert.equal(changed.story.scenes[0].editorDurationFrames,150);
  assert.equal(changed.story.scenes[0].lines[0].text,'Follow me.');
  assert.equal(timeline.scenes[0].lines[0].editorCaption,undefined);
});
