import assert from 'node:assert/strict';
import test from 'node:test';
import {isKidsStoryRequest,KIDS_STORY} from '../src/lib/kids-story-mode.mjs';
import {seoFor} from '../src/lib/wildlife.mjs';

test('Kids Story is selectable and Pip and Luma prompts preserve explicit mode choices',()=>{
  assert.equal(isKidsStoryRequest('Teach counting',KIDS_STORY),true);
  assert.equal(isKidsStoryRequest('Pip and Luma water a seed','auto'),true);
  assert.equal(isKidsStoryRequest('Luma & Pip count three lanterns'),true);
  assert.equal(isKidsStoryRequest('Pip and Luma water a seed','universal_studio'),false);
  assert.equal(isKidsStoryRequest('Coyote calls in California','auto'),false);
  assert.equal(isKidsStoryRequest('Babies laughing','auto'),false);
});

test('the animated story has truthful metadata without field recording claims',()=>{
  const seo=seoFor({title:'Pip and Luma Grow a Seed',productionMode:KIDS_STORY,metadataEdits:{intro:'A short garden story.'}},
    {kidsTimeline:{lesson:'A seed needs water, light, and time.'}});
  assert.equal(seo.title,'Pip and Luma Grow a Seed');
  assert.match(seo.description,/A short garden story/);
  assert.match(seo.description,/water, light, and time/);
  assert.match(seo.description,/locally generated character voices/);
  assert.doesNotMatch(seo.description,/field recording|recorded in/i);
});
