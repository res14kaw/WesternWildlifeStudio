import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePrompt,WILDLIFE_COPYRIGHT,WILDLIFE_SERIES_BIBLE,nextWildlifeEpisode,wildlifeEpisodePrompt} from '../src/lib/wildlife.mjs';
import {parseOpenIntent} from '../src/lib/universal-intent.mjs';
import {kenBurnsMove,kenBurnsSegments} from '../src/video/subject-media.mjs';

test('animal and nature sound prompts route to wildlife_youtube',()=>{
  for(const prompt of [
    'cow mooing sounds','cattle sounds','cows in a field mooing','horse neighing','horse sounds short',
    'sheep bleating sounds','rooster crowing','rooster crow short','birds chirping sounds','deer sounds',
    'elk bugling','wolves howling','owl hooting','frog sounds','frog chorus pond night',
    'crickets chirping at night','cricket sounds','rain sounds','thunder sounds','rain and thunder soundscape',
    'forest sounds','forest ambience with birds','waterfall sounds','waterfall in forest sounds',
  ]) assert.equal(parseOpenIntent(prompt).productionMode,'wildlife_youtube',prompt);
});

test('explainer, story, cartoon and no-sound animal briefs stay universal',()=>{
  for(const prompt of [
    'Why wolves howl','Five facts about bald eagles','How red foxes hunt','A cartoon coyote howling',
    'Coyote with no calls','Tell a story with narration about a wolf','A documentary on grizzly bears',
    'funny babies laughing',
  ]) assert.equal(parseOpenIntent(prompt).productionMode,'universal_studio',prompt);
});

test('new farm and pond species resolve locally without a taxon lookup',()=>{
  assert.equal(parsePrompt('Domestic Cow sounds Short').species.scientific,'Bos taurus');
  assert.equal(parsePrompt('Horse neighing sounds Short').species.scientific,'Equus caballus');
  assert.equal(parsePrompt('Rooster crowing sounds Short').species.common,'Rooster');
  assert.equal(parsePrompt('American Bullfrog croaking sounds Short').species.scientific,'Lithobates catesbeianus');
  assert.equal(parsePrompt('Field Cricket chirping sounds Short').species.scientific,'Gryllus campestris');
});

test('wildlife series bible embeds 24 episodes with chapters, tags and copyright',()=>{
  assert.equal(WILDLIFE_SERIES_BIBLE.episodes.length,24);
  assert.equal(WILDLIFE_COPYRIGHT,'Western Wildlife Studio™');
  assert.equal(WILDLIFE_SERIES_BIBLE.copyright,'Western Wildlife Studio™');
  assert.equal(new Set(WILDLIFE_SERIES_BIBLE.episodes.map(episode=>episode.number)).size,24);
  for(const episode of WILDLIFE_SERIES_BIBLE.episodes) {
    assert.ok(episode.title&&episode.habitat&&episode.description,episode.title);
    assert.ok(episode.chapters.length>=3,episode.title);
    assert.ok(episode.tags.includes('Western Wildlife Studio'),episode.title);
    assert.ok(episode.prompt.length>3,episode.title);
  }
  assert.equal(WILDLIFE_SERIES_BIBLE.episodes[0].number,1);
  assert.equal(WILDLIFE_SERIES_BIBLE.episodes.at(-1).format,'long');
});

test('next wildlife episode advances past completed series subjects',()=>{
  assert.equal(nextWildlifeEpisode([]).number,1);
  assert.equal(nextWildlifeEpisode([{species:{common:'Bald Eagle'}}]).number,2);
  assert.equal(nextWildlifeEpisode([{species:{common:'Bald Eagle'}},{subject:'Gray Wolf'}]).number,3);
  assert.match(wildlifeEpisodePrompt(nextWildlifeEpisode([])),/Bald Eagle/);
});

test('reframed segments split long holds into at most four second cuts',()=>{
  assert.deepEqual([0,1,2,3,4].map(kenBurnsMove),['wide','close-up-crop','pan-left','pan-right','wide']);
  const segments=kenBurnsSegments(0,30*30,30);
  assert.ok(segments.length>=7);
  assert.ok(segments.every(segment=>segment.endFrameExclusive-segment.startFrame<=4*30));
  assert.deepEqual(segments.slice(0,4).map(segment=>segment.move),['wide','close-up-crop','pan-left','pan-right']);
  assert.equal(kenBurnsSegments(0,90,30).length,1);
});

test('any animal prompt is packaged with a listening hook, cue and chapters',()=>{
  const project=parsePrompt('make a video of cows mooing');
  assert.equal(project.species.scientific,'Bos taurus');
  assert.equal(project.title,'Pasture Cow Calls | Listen for the Low Bellow');
  assert.equal(project.listeningCue.overlayText,'Listen for the Low Bellow · Count the Calls');
  assert.ok(project.chapters.length>=3);
  assert.equal(project.chapters[0].seconds,0);
  assert.match(project.chapters[0].label,/Listen for the Low Bellow/);
  assert.ok(project.locationContext.length>0);
});
