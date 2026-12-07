import assert from 'node:assert/strict';
import test from 'node:test';
import {buildKidsTimeline} from '../src/lib/kids-story-audio.mjs';

const story={title:'Pip and Luma count',scenes:[
  {id:'first',leadSeconds:.5,minSeconds:5,lines:[{speaker:'pip',text:'Count with us.',pauseAfter:.4}]},
  {id:'second',leadSeconds:.5,minSeconds:3,lines:[{speaker:'luma',text:'One!',pauseAfter:.5,count:1}]},
]};
const recording=(line,file)=>({...line,file,sha256:'f'.repeat(64),durationSeconds:1,durationSamples:24000,
  mouthCues:[{start:0,end:.1,value:'X'},{start:.1,end:.7,value:'A'},{start:.7,end:1,value:'B'}]});
const receipt={sampleRate:24000,scenes:story.scenes.map((scene,index)=>({
  lines:[recording(scene.lines[0],`scene-${index+1}.wav`)],
}))};

test('Kids Story keeps consecutive scenes and maps measured speech and beats to exact frames',()=>{
  const timeline=buildKidsTimeline(story,receipt);
  assert.deepEqual(timeline.format,{width:1920,height:1080,fps:30});
  assert.equal(timeline.durationInFrames,240);
  assert.equal(timeline.seconds,8);
  assert.equal(timeline.scenes[1].startFrame,150);
  assert.equal(timeline.scenes[1].lines[0].count,1);
  assert.equal(timeline.scenes[0].lines[0].fromFrame,15);
  assert.equal(timeline.scenes[0].lines[0].spokenFrames,30);
  assert.equal(timeline.scenes[0].lines[0].beatFrame,21);
});

test('Kids Story rejects changed words, unsafe paths, and invalid mouth timing',()=>{
  for(const [change,error] of [
    [{text:'Different words.'},/Missing verified/],
    [{file:'../outside.wav'},/Missing verified/],
    [{mouthCues:[{start:.5,end:1.1,value:'B'}]},/Invalid Kids Story mouth timing/],
    [{mouthCues:[{start:0,end:1,value:'X'}]},/Missing verified/],
  ]) {
    const bad=structuredClone(receipt);
    Object.assign(bad.scenes[0].lines[0],change);
    assert.throws(()=>buildKidsTimeline(story,bad),error);
  }
});
