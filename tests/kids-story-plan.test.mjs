import assert from 'node:assert/strict';
import test from 'node:test';
import {KIDS_STORY} from '../src/lib/kids-story-mode.mjs';
import {planKidsStory} from '../src/lib/kids-story-plan.mjs';

const local={useOllama:false};
const cues=(story,key)=>story.scenes.flatMap(scene=>scene.lines.flatMap(line=>line[key]===undefined?[]:[line[key]]));

test('the original pilot keeps five separate lights and rehearses the same count',async()=>{
  const project=await planKidsStory('Pip and Luma count five lanterns',local);
  assert.equal(project.productionMode,KIDS_STORY);
  assert.equal(project.format,'long');
  assert.equal(project.title,'Pip & Luma Count Five Lanterns');
  assert.ok(project.durationSeconds>=60&&project.durationSeconds<=90);
  const {kidsStory:story}=project;
  assert.equal(story.planningSource,'local-authored');
  assert.deepEqual(story.format,{width:1920,height:1080,fps:30});
  assert.equal(story.object,'lantern');
  assert.equal(story.objectCount,5);
  assert.equal(story.scenes.length,8);
  assert.deepEqual(cues(story,'lights'),[1,2,3,4,5]);
  assert.deepEqual(cues(story,'count'),[1,2,3,4,5]);
  assert.ok(story.scenes.every(scene=>scene.objectCount===5&&scene.lines.every(line=>['pip','luma'].includes(line.speaker))));
});

test('an alternate prompt changes both the counted objects and the exact total',async()=>{
  const {kidsStory:story,durationSeconds}=await planKidsStory('Make a 75-second cartoon where Pip and Luma count three stars',local);
  assert.equal(story.title,'Pip & Luma Count Three Stars');
  assert.equal(story.object,'star');
  assert.ok(Math.abs(durationSeconds-75)<.2);
  assert.deepEqual(cues(story,'lights'),[1,2,3]);
  assert.deepEqual(cues(story,'count'),[1,2,3]);
  assert.ok(story.scenes.every(scene=>scene.object==='star'&&scene.objectCount===3));
  assert.match(story.scenes[0].lines[0].text,/sky/);
});

test('the seed prompt grows a plant over multiple scenes, with a single explicit watering action first',async()=>{
  const {kidsStory:story}=await planKidsStory('Pip and Luma help a thirsty seed grow in the woodland garden',local);
  assert.equal(story.activity,'growing');
  assert.ok(story.scenes.every(scene=>scene.setting==='garden'));
  assert.deepEqual(cues(story,'action'),['water']);
  assert.deepEqual(cues(story,'growth'),[1,2,3]);
  assert.deepEqual(story.scenes.map(scene=>scene.growthBefore),[0,0,0,0,1,2,3]);
  assert.match(story.scenes.find(scene=>scene.id==='a-new-sprout').lines[0].text,/days later/);
  assert.deepEqual(cues(story,'lights'),[]);
});

test('sharing and tidying select their own scene sets, events and stable counts',async()=>{
  const {kidsStory:sharing}=await planKidsStory('Pip and Luma take turns and share two berries at a picnic',local);
  const {kidsStory:tidying}=await planKidsStory('Make a story about Pip and Luma cleaning up their three blocks',local);
  assert.equal(sharing.activity,'sharing');
  assert.equal(sharing.setting,'picnic');
  assert.deepEqual(cues(sharing,'items'),[1,2]);
  assert.deepEqual(cues(sharing,'action'),['share','share']);
  assert.equal(tidying.activity,'tidying');
  assert.equal(tidying.setting,'cozy-room');
  assert.deepEqual(cues(tidying,'items'),[1,2,3]);
  assert.deepEqual(cues(tidying,'action'),['tidy','tidy','tidy']);
});

test('an original lighthouse mystery stages three clues before showing the moonlight reveal',async()=>{
  const prompt='Pip and Luma solve a mystery at the old lighthouse';
  const {kidsStory:story,durationSeconds}=await planKidsStory(prompt,local);
  assert.equal(story.activity,'mystery');
  assert.equal(story.setting,'lighthouse');
  assert.equal(story.planningSource,'local-authored');
  assert.ok(durationSeconds>=60&&durationSeconds<=90);
  assert.deepEqual(story.scenes.map(scene=>scene.cluesBefore),[0,0,1,2,3,3,3]);
  assert.deepEqual(cues(story,'clue'),[1,2,3]);
  assert.deepEqual(cues(story,'reveal'),[true]);
  assert.deepEqual(new Set(story.scenes.flatMap(scene=>scene.lines.map(line=>line.speaker))),new Set(['pip','luma']));
  const reveal=story.scenes.find(scene=>scene.lines.some(line=>line.reveal));
  assert.equal(reveal.action,'reveal');
  assert.match(reveal.lines[0].text,/Moonlight bounces off the turning mirror/);
  assert.equal(story.scenes.at(-1).mysteryRevealed,true);
  const {durationSeconds:requested}=await planKidsStory(
    'Make a 75-second gentle detective mystery at the lighthouse without jump scares',local);
  assert.ok(Math.abs(requested-75)<.2);
});

test('unavailable art, cast, quantities and activities surface limits before model access',async()=>{
  const neverFetch=()=>assert.fail('Local model should not decide how to misrepresent an unsupported prompt.');
  const options={fetchImpl:neverFetch};
  const requests=[
    ['Pip and Luma count five trains',/counting object/],
    ['Pip and Luma count eight lanterns',/one to five/],
    ['Pip and Luma count five lanterns underwater',/setting or cast/],
    ['Pip and Luma count lanterns, and grow a seed',/one supported/],
    ['Pip and Luma grow a tree from a seed',/generic flowering plant/],
    ['Pip and Luma share three berries',/two berries/],
    ['Pip and Luma tidy two blocks',/three toy blocks/],
    ['Pip and Luma play baseball',/supported Kids Story/],
    ['Pip and Luma solve a mystery in a haunted mansion',/gentle search for clues at a lighthouse/],
    ['Make a Scooby Doo mystery with Pip and Luma',/setting or cast/],
    ['Make a 10-minute cartoon about counting five lanterns',/60 to 90/],
  ];
  for(const [prompt,expected] of requests) await assert.rejects(planKidsStory(prompt,options),expected);
});

test('local Ollama can choose a compatible closing without altering measured cue requirements',async()=>{
  const paths=[];
  const prompt='Pip and Luma help a seed grow';
  const approved='I like taking care of our garden with you.';
  const fetchImpl=async(url,options)=>{
    paths.push(url);
    const request=JSON.parse(options.body);
    assert.deepEqual(request.format.required,['closing']);
    assert.ok(request.format.properties.closing.enum.includes(approved));
    return Response.json({message:{content:JSON.stringify({closing:approved})}});
  };
  const {kidsStory:story}=await planKidsStory(prompt,{fetchImpl});
  assert.deepEqual(paths,['http://127.0.0.1:11434/api/chat']);
  assert.equal(story.planningSource,'ollama');
  assert.equal(story.scenes.at(-1).lines.at(-1).text,approved);
  assert.deepEqual(cues(story,'growth'),[1,2,3]);
});

test('invalid local output and an unavailable local provider use the same authored fallback',async()=>{
  const prompt='Pip and Luma count two pebbles';
  const original=await planKidsStory(prompt,local);
  const wrong=await planKidsStory(prompt,{fetchImpl:async()=>Response.json({message:{content:'{"closing":"We counted 999 trees!"}'}})});
  const unreachable=await planKidsStory(prompt,{fetchImpl:async()=>{throw Error('offline');}});
  assert.deepEqual(wrong,original);
  assert.deepEqual(unreachable,original);
  assert.equal(original.kidsStory.object,'stone');
  assert.deepEqual(cues(original.kidsStory,'lights'),[1,2]);
});
