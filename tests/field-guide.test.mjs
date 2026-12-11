import assert from 'node:assert/strict';
import test from 'node:test';
import {fieldGuideFor, fieldGuideScript, planFieldGuideAudio} from '../src/lib/field-guide.mjs';
import {parsePrompt, seoFor} from '../src/lib/wildlife.mjs';
import {pairedLongPromptFor, recommendNextVideo, summarizeChannel} from '../src/lib/channel-strategist.mjs';

test('every named species resolves a full field guide card', () => {
  const cases = [
    ['Elk bugling sounds Short', 'Elk', 'Cervus canadensis', /Bugle/],
    ['wolves howling Short', 'Gray Wolf', 'Canis lupus', /Howl/],
    ['Great Horned Owl hooting Short', 'Great Horned Owl', 'Bubo virginianus', /Hoot/],
    ['American Bullfrog croaking sounds Short', 'American Bullfrog', 'Lithobates catesbeianus', /Croak/],
    ['cows mooing', 'Domestic Cow', 'Bos taurus', /Moo|Bellow/],
    ['Horse neighing sounds Short', 'Horse', 'Equus caballus', /Neigh/],
    ['Sheep bleating sounds Short', 'Domestic Sheep', 'Ovis aries', /Bleat/],
    ['Rooster crowing sounds Short', 'Rooster', 'Gallus gallus', /Crow/],
    ['birds chirping sounds', null, null, null],
  ];
  for (const [prompt, common, scientific, callPattern] of cases) {
    const project = parsePrompt(prompt);
    const guide = project.fieldGuide;
    assert.ok(guide, prompt);
    assert.ok(guide.commonName.length > 0, prompt);
    assert.ok(guide.habitatRange.length > 0, prompt);
    assert.ok(guide.callType.length > 0, prompt);
    assert.ok(guide.behavioralMeaning.length > 20, prompt);
    assert.match(guide.quizPrompt, /Listen & identify/i, prompt);
    if (common) assert.equal(guide.commonName, common, prompt);
    if (scientific) assert.equal(guide.scientificName, scientific, prompt);
    if (callPattern) assert.match(guide.callType, callPattern, prompt);
  }
});

test('field guide narration script interleaves quiz after the call teaching', () => {
  const short = fieldGuideScript(parsePrompt('Elk bugling sounds Short'));
  assert.deepEqual(short.map((line) => line.id), ['intro', 'call', 'quiz']);
  assert.match(short[0].text, /Cervus canadensis/);
  assert.match(short[1].text, /bugle/i);
  assert.match(short[2].text, /Listen & identify/i);
  const long = fieldGuideScript(parsePrompt('Elk bugling sounds 9 minute long video'));
  assert.equal(long.length, 5);
  assert.equal(long.at(-1).id, 'quiz');
  for (const line of [...short, ...long]) assert.ok(line.text.length > 20 && line.text.length < 500, line.id);
});

test('short audio plan voices narration between isolated calls inside the runtime', () => {
  const plan = planFieldGuideAudio({durationSeconds: 42, format: 'short', narrationDurations: [4, 7, 6], callClipSeconds: 5});
  assert.deepEqual(plan.events.map((event) => event.type),
    ['narration', 'call', 'narration', 'call', 'narration']);
  assert.equal(plan.callCount, 2);
  assert.equal(plan.narrationCount, 3);
  let cursor = 0;
  for (const event of plan.events) {
    assert.ok(event.startSeconds >= cursor, 'events must not overlap');
    assert.ok(event.startSeconds + event.durationSeconds <= 42 - 0.39, 'events fit the program');
    cursor = event.startSeconds + event.durationSeconds;
  }
});

test('long audio plan spreads narration beats and fill calls across the runtime', () => {
  const plan = planFieldGuideAudio({durationSeconds: 540, format: 'long', narrationDurations: [5, 6, 6, 5, 5], callClipSeconds: 8});
  assert.equal(plan.narrationCount, 5);
  assert.ok(plan.callCount >= 5);
  const narrationStarts = plan.events.filter((event) => event.type === 'narration').map((event) => event.startSeconds);
  assert.ok(narrationStarts.at(-1) > 300, 'last narration beat sits late in the program');
  for (const event of plan.events) {
    assert.ok(event.startSeconds + event.durationSeconds <= 540 - 0.39);
  }
  const sorted = [...plan.events].sort((a, b) => a.startSeconds - b.startSeconds);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(sorted[i].startSeconds >= sorted[i - 1].startSeconds + sorted[i - 1].durationSeconds - 1e-9);
  }
});

test('seo package carries the field guide block in the description', () => {
  const project = parsePrompt('make a video of cows mooing');
  const seo = seoFor(project, {photos: [], clips: [], call: {label: 'Cow mooing', credit: 'Recorder', license: 'CC0 1.0', source: 'https://example.com/cow'}});
  assert.equal(seo.fieldGuide.scientificName, 'Bos taurus');
  assert.match(seo.description, /Field Guide — Listen & Identify/);
  assert.match(seo.description, /Scientific name: Bos taurus/);
  assert.match(seo.description, /Call type: .*Moo/);
  assert.ok(seo.narrationScript.length >= 3);
  assert.match(seo.chapters, /Listen & Identify quiz/);
});

test('strategist follows the 3-Shorts-to-1-deep-dive rhythm with paired topics', () => {
  const fresh = recommendNextVideo([]);
  assert.equal(fresh.format, 'short');
  assert.match(fresh.formatLabel, /Discovery Short/);
  assert.ok(fresh.reason.length > 40);
  assert.equal(fresh.pairedTopic, fresh.topic);
  assert.ok(fresh.script.length >= 3);

  const history = [
    {projectId: '1', topic: 'Gray Wolf', format: 'short', createdAt: '2026-01-01T00:00:00.000Z'},
    {projectId: '2', topic: 'Elk', format: 'short', createdAt: '2026-01-02T00:00:00.000Z'},
    {projectId: '3', topic: 'Domestic Cow', format: 'short', createdAt: '2026-01-03T00:00:00.000Z'},
  ];
  const summary = summarizeChannel(history);
  assert.equal(summary.shortsSinceLong, 3);
  const deepDive = recommendNextVideo(history);
  assert.equal(deepDive.format, 'long');
  assert.match(deepDive.formatLabel, /8–10 Min/);
  assert.equal(deepDive.durationSeconds, 540);
  assert.equal(deepDive.pairedTopic, 'Domestic Cow');
  assert.equal(deepDive.pairedWith.topic, 'Domestic Cow');
  const parsed = parsePrompt(deepDive.prompt, 'long');
  assert.equal(parsed.format, 'long');
  assert.equal(parsed.durationSeconds, 540);
  assert.equal(parsed.species.scientific, 'Bos taurus');
});

test('paired long prompt keeps explicit durations and adds a 9-minute deep-dive otherwise', () => {
  assert.match(pairedLongPromptFor('elk bugling'), /9 minute long video$/);
  assert.equal(pairedLongPromptFor('elk bugling 12 minute'), 'elk bugling 12 minute');
  const parsed = parsePrompt(pairedLongPromptFor('elk bugling'), 'long');
  assert.equal(parsed.format, 'long');
  assert.equal(parsed.species.scientific, 'Cervus canadensis');
});

test('eight minute long-form briefs are accepted as mid-roll eligible', () => {
  const project = parsePrompt('Gray Wolf sounds 8 minute long video', 'long');
  assert.equal(project.durationSeconds, 480);
  assert.equal(project.fieldGuide.scientificName, 'Canis lupus');
  assert.ok(fieldGuideFor(project).quizPrompt.length > 10);
});
