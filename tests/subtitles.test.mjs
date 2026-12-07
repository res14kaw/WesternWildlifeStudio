import assert from 'node:assert/strict';
import test from 'node:test';
import {subtitlesFor} from '../src/lib/subtitles.mjs';

test('writes true narrated cue times and custom displayed captions, skipping hidden text',()=>{
  const project={productionMode:'universal_studio',durationSeconds:12,assets:{
    generatedPlan:{scenes:[{caption:'Original'},{editorCaption:'Watch the <left> wing.'},{editorCaption:''}]},
    generatedAudio:{sceneTimings:[{startFrame:0,endFrame:240,voiceStartMs:100,voiceDurationMs:1500,
      words:[{text:'Blue',startMs:30,endMs:260},{text:'bird',startMs:280,endMs:560},{text:'calling.',startMs:1300,endMs:1500}]},
    {startFrame:240,endFrame:480},{startFrame:480,endFrame:720,voiceStartMs:8120,voiceDurationMs:1000,text:'Hear me.'}]}}};
  assert.equal(subtitlesFor(project),[
    '1\n00:00:00,130 --> 00:00:00,660\nBlue bird\n',
    '2\n00:00:01,400 --> 00:00:01,600\ncalling.\n',
    '3\n00:00:04,000 --> 00:00:08,000\nWatch the ‹left› wing.\n',
  ].join('\n'));
});

test('times Kids Story captions to each line and omits files when no captions are present',()=>{
  const project={productionMode:'kids_story',assets:{kidsTimeline:{format:{fps:30},scenes:[{
    startFrame:60,durationInFrames:150,lines:[{fromFrame:15,spokenFrames:30,text:'Original',editorCaption:'The first clue.'},
      {fromFrame:60,spokenFrames:50,text:'Hidden',editorCaption:''},{fromFrame:115,spokenFrames:25,text:'Listen carefully.'}],
  }]}}};
  assert.equal(subtitlesFor(project),'1\n00:00:02,500 --> 00:00:03,500\nThe first clue.\n\n2\n00:00:05,833 --> 00:00:06,667\nListen carefully.\n');
  assert.equal(subtitlesFor(project,{startSeconds:2.75,durationSeconds:3.25}),
    '1\n00:00:00,000 --> 00:00:00,750\nThe first clue.\n\n2\n00:00:03,083 --> 00:00:03,250\nListen carefully.\n');
  assert.equal(subtitlesFor({productionMode:'wildlife_youtube',assets:{}}),'');
});
