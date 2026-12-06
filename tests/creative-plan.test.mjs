import assert from 'node:assert/strict';
import test from 'node:test';
import {createCreativePlan} from '../src/lib/creative-plan.mjs';
import {parsePrompt} from '../src/lib/wildlife.mjs';

const airplane = parsePrompt('Make a short about how to fold a paper airplane');
const lantern = parsePrompt('Make an imaginary short of a lantern train crossing a glass bridge in the clouds');

test('the standard paper plane tutorial keeps its paired caption and fold diagrams even if a model is enabled', async () => {
  let contactedProvider = false;
  const plan = await createCreativePlan(airplane, {
    geminiKey:'saved-key',
    useGemini:true,
    fetchImpl:async () => {
      contactedProvider = true;
      throw new Error('Should use the fixed tutorial');
    },
  });
  assert.equal(contactedProvider, false);
  assert.equal(plan.provider, 'local');
  assert.equal(plan.fictional, false);
  assert.deepEqual(plan.scenes.map(scene => scene.heading), [
    'Make a center crease', 'Fold the top corners in', 'Narrow the nose', 'Fold the body and wings', 'Test the glide',
  ]);
  assert.match(plan.scenes[0].caption, /short edge facing away/);
  assert.match(plan.scenes[0].visual, /unfolded sheet.+short edge facing away/);
  assert.match(plan.scenes[3].caption, /folds outside.+wing down on each side/);
});

test('the fallback preserves the actual premise and sequences supplied steps', async () => {
  const story = await createCreativePlan(lantern, {useOllama:false});
  assert.equal(story.fictional, true);
  assert.match(story.scenes[0].caption, /lantern train begins crossing a glass bridge in the clouds/i);
  assert.ok(story.scenes.slice(1).every(scene => /lantern train/i.test(scene.caption)));
  const alternate = parsePrompt('A 36 second original animated story about a lantern train crossing a glass bridge in the clouds');
  assert.equal((await createCreativePlan(alternate, {useOllama:false})).title, story.title);

  const instruction = parsePrompt('How to set up a study timer. First open the clock app. Next set twenty five minutes. Then start the timer.');
  const plan = await createCreativePlan(instruction, {useOllama:false});
  assert.deepEqual(plan.scenes.slice(1,-1).map(scene => scene.caption), [
    'Open the clock app', 'Set twenty five minutes', 'Start the timer',
  ]);
});

test('the installed Ollama provider returns a valid story without transmitting the Google key', async () => {
  const storyboard = {
    title:'Lantern Train', style:'cinematic',
    scenes:[
      {heading:'Departure', caption:'A lantern train leaves its station.', visual:'Train rolls away from the platform', kind:'opening'},
      {heading:'Bridge crossing', caption:'Clouds bend around the glass bridge.', visual:'Train crossing a glass bridge', kind:'scene'},
      {heading:'The last light', caption:'One lantern stays lit above the clouds.', visual:'An amber lantern lights the cloud bank', kind:'summary'},
    ],
  };
  const plan = await createCreativePlan(lantern, {geminiKey:'saved-key', fetchImpl:async (input, request) => {
    assert.equal(input, 'http://127.0.0.1:11434/api/chat');
    assert.equal('x-goog-api-key' in request.headers, false);
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'llama3.2:3b');
    assert.equal(body.stream, false);
    return Response.json({message:{content:JSON.stringify(storyboard)}});
  }});
  assert.equal(plan.provider, 'ollama');
  assert.deepEqual(plan.scenes, storyboard.scenes);
});

test('a model direction beneath the bridge cannot replace the requested crossing', async () => {
  const storyboard = {
    title:'Lantern Train Crossing a Glass Bridge', style:'cinematic',
    scenes:[
      {heading:'Departure', caption:'A lantern train leaves its station.', visual:'Train rolls away from the platform', kind:'opening'},
      {heading:'Bridge crossing', caption:'The train passes beneath the glass bridge.', visual:'Train glides across the glass bridge', kind:'scene'},
      {heading:'The last light', caption:'One lantern stays lit above the clouds.', visual:'An amber lantern lights the cloud bank', kind:'summary'},
    ],
  };
  const plan = await createCreativePlan(lantern, {fetchImpl:async () =>
    Response.json({message:{content:JSON.stringify(storyboard)}})});
  assert.equal(plan.provider, 'local');
  assert.equal(plan.scenes[2].heading, 'Across the span');
  assert.match(plan.scenes[2].caption, /crosses the middle of the bridge/);
  assert.match(plan.scenes[2].visual, /cross along the top/);
  storyboard.scenes[1] = {
    heading:'The Train Passes Below', caption:'The train glides across the glass bridge.',
    visual:'The train passes above the glass bridge.', kind:'scene',
  };
  const conflicting=await createCreativePlan(lantern, {fetchImpl:async () =>
    Response.json({message:{content:JSON.stringify(storyboard)}})});
  assert.equal(conflicting.scenes[2].heading, 'Across the span');
});

test('a declined provider output with false provenance falls back to local', async () => {
  const calls = [];
  const plan = await createCreativePlan(lantern, {geminiKey:'configured', useGemini:true, fetchImpl:async (input, request) => {
    calls.push(input);
    if (input.startsWith('https://')) {
      assert.equal(request.headers['x-goog-api-key'], 'configured');
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({
        title:'Lantern train', style:'cinematic', scenes:[
          {heading:'Start', caption:'Authentic footage of the lantern train', visual:'Train at the platform', kind:'opening'},
          {heading:'Bridge', caption:'A bridge across the clouds', visual:'Train on bridge', kind:'scene'},
          {heading:'End', caption:'The train vanishes', visual:'Train fades out', kind:'summary'},
        ],
      })}]}}]});
    }
    assert.equal('x-goog-api-key' in request.headers, false);
    return new Response(null, {status:503});
  }});
  assert.equal(calls.length, 2);
  assert.equal(plan.provider, 'local');
  assert.equal(plan.fictional, true);
});
