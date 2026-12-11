import assert from 'node:assert/strict';
import test from 'node:test';
import {composeWorld, describeWorld, inferWorldArchetype} from '../src/lib/sitcom-world.mjs';
import {auditDialogueLine, auditSitcomDialogue, pauseAfterLine, repairShowDontTellLine, SHOW_DONT_TELL_RULES} from '../src/lib/sitcom-dialogue.mjs';
import {deriveStageAction, expressionForEmotion, eyeLineToward, parseBeatTag, sanitizeStagePose} from '../src/lib/sitcom-action.mjs';
import {planSeasonOne, seasonOneEpisode, SEASON_ONE_EPISODES} from '../src/lib/sitcom-season.mjs';
import {CAST_EDGE_VOICES, CAST_SAPI_VOICES, edgeProfileForCast, edgeVoiceForCast, isEdgeVoiceId, sapiProfileForCast, sapiProfileForLine, sapiVoiceForCast} from '../src/lib/sitcom-voice-catalog.mjs';
import {directSitcomScene, extractPastedScript, sanitizeDirectorPlan, stripNarratorLines} from '../src/lib/sitcom-director.mjs';
import {buildSitcomTimings, canonicalBackdropPreset, normalizeSitcomPayload, parseSitcomScript} from '../src/lib/sitcom-render.mjs';

test('infinite world composes any requested location, not a shortlist', () => {
  const cases = [
    [{name: 'Trailhead', backdropPrompt: 'woods campground with tent and campfire'}, 'campground', 'logSeats'],
    [{name: 'Back seat parliament', backdropPrompt: 'inside the car on a road trip'}, 'carInterior', 'carSeats'],
    [{name: 'Food court', backdropPrompt: 'shopping mall food court'}, 'mall', 'mallBenches'],
    [{name: 'Token raid', backdropPrompt: 'arcade with pinball cabinets'}, 'arcade', 'arcadeStools'],
    [{name: 'Sunday rehearsal', backdropPrompt: 'church sanctuary with pews'}, 'churchSanctuary', 'pews'],
    [{name: 'Pancake summit', backdropPrompt: 'diner booth by the window'}, 'dinerBooth', 'booth'],
    [{name: 'Porch lights', backdropPrompt: 'front porch of the house'}, 'houseExterior', 'porchSteps'],
    [{name: 'Study hall', backdropPrompt: 'library reading room'}, 'library', 'readingTables'],
  ];
  for (const [scene, archetype, seating] of cases) {
    const world = composeWorld(scene);
    assert.equal(world.archetype, archetype, scene.name);
    assert.equal(world.seating, seating, scene.name);
    assert.ok(world.motifs.length >= 2, `${scene.name} motifs`);
    assert.ok(world.props.length >= 1, `${scene.name} props`);
    assert.ok(world.palette.skyTop, `${scene.name} palette`);
  }
  assert.equal(composeWorld({name: 'X', backdropPrompt: 'inside the car'}).scrolling, true);
  assert.equal(inferWorldArchetype('a quiet diner booth'), 'dinerBooth');
  assert.match(describeWorld({name: 'Camp', backdropPrompt: 'campground tent'}), /campground/i);
});

test('unknown future locations still compose a distinct layered set', () => {
  const a = composeWorld({name: 'Underwater Tea Studio', backdropPrompt: 'underwater tea studio with glass windows'});
  const b = composeWorld({name: 'Volcano Laundromat', backdropPrompt: 'volcano laundromat with lava rocks'});
  assert.equal(a.archetype, 'custom');
  assert.equal(b.archetype, 'custom');
  assert.ok(a.motifs.includes('waterBand') && a.motifs.includes('windows'));
  assert.ok(b.motifs.includes('rocks'));
  assert.notEqual(a.seed, b.seed);
  assert.notDeepEqual(a.motifs, b.motifs);
});

test('canonical presets fold legacy spellings and infer new archetypes', () => {
  assert.equal(canonicalBackdropPreset('coffeeShop'), 'cafe');
  assert.equal(canonicalBackdropPreset('diner'), 'dinerBooth');
  assert.equal(canonicalBackdropPreset('custom', 'a mall food court'), 'mall');
  assert.equal(canonicalBackdropPreset('anything', 'car interior with scrolling road'), 'carInterior');
  assert.equal(canonicalBackdropPreset('bedroom'), 'bedroom');
});

test('show-don\'t-tell audit bans visible-action narration and repairs it', () => {
  assert.ok(auditDialogueLine('I am walking to the movies').length);
  assert.ok(auditDialogueLine('I am sitting down now').length);
  assert.ok(auditDialogueLine('I am looking at you').length);
  assert.equal(auditDialogueLine('Shotgun was called — and yes, I called it before we parked.').length, 0);
  assert.equal(auditDialogueLine('I am going to choose the brave one.').length, 0);
  const repaired = repairShowDontTellLine('I am walking to the movies');
  assert.equal(repaired.repaired, true);
  assert.equal(auditDialogueLine(repaired.text).length, 0);
  assert.match(repaired.text, /movies/i);
  const clean = repairShowDontTellLine('Is that my third pancake or yours?');
  assert.equal(clean.repaired, false);
  assert.equal(clean.text, 'Is that my third pancake or yours?');
  const audit = auditSitcomDialogue([{speaker: 'NOAH', text: 'I am walking to the movies'}, {speaker: 'GRACE', text: 'Nice.'}]);
  assert.equal(audit.clean, false);
  assert.equal(audit.issues.length, 1);
  assert.equal(audit.issues[0].speaker, 'NOAH');
});

test('expressive pauses stretch ellipses and scene turns, tighten banter', () => {
  const tight = pauseAfterLine({speaker: 'NOAH', text: 'Nope.'}, {speaker: 'GRACE'});
  const hang = pauseAfterLine({speaker: 'NOAH', text: 'Wait...'}, {speaker: 'GRACE'});
  const turn = pauseAfterLine({speaker: 'NOAH', text: '...', sceneName: 'A'}, {speaker: 'GRACE', sceneName: 'B'});
  assert.ok(hang > tight);
  assert.ok(turn > hang);
  const timings = buildSitcomTimings(
    [{speaker: 'NOAH', text: 'one', sceneName: 'A'}, {speaker: 'GRACE', text: 'two', sceneName: 'A'}],
    [2, 2],
    {fps: 30, gapSeconds: [0.5, 0]},
  );
  assert.equal(timings.lines[1].startFrame, Math.round(2.5 * 30));
});

test('stage actions derive sitting, sipping, eating, kneeling and bending', () => {
  assert.equal(deriveStageAction({text: 'Can I sip this coffee slowly?' }).pose, 'holdingCup');
  assert.equal(deriveStageAction({text: 'Is that my pancake plate?' }).pose, 'eating');
  assert.equal(deriveStageAction({text: 'Okay, deep breath.', seating: 'booth'}).pose, 'sitting');
  assert.equal(deriveStageAction({text: 'Let me pick that up, I dropped it'}).pose, 'bending');
  assert.equal(deriveStageAction({text: 'Hang on, on my knees—'}).pose, 'kneeling');
  assert.equal(deriveStageAction({text: 'Deal.', placementPose: 'leaning'}).pose, 'leaning');
  assert.equal(sanitizeStagePose('holdingCup'), 'holdingCup');
  assert.equal(sanitizeStagePose('flying'), '');
  const up = eyeLineToward({fromX: 70, toX: 40, speakerIsShoulder: true, speakerSpeaking: true});
  assert.equal(up.dy, -1);
  assert.ok(up.dx < 0);
});

test('season 1 showrunner plans 12 six-minute episodes across 6-8 scenes', () => {
  const plan = planSeasonOne();
  assert.equal(plan.episodeCount, 12);
  assert.equal(plan.target.runtimeSeconds, 360);
  assert.deepEqual(plan.target.scenesPerEpisode, [6, 8]);
  assert.equal(SEASON_ONE_EPISODES.length, 12);
  for (const ep of plan.episodes) {
    assert.ok(ep.scenes.length >= 6 && ep.scenes.length <= 8, ep.code);
    assert.match(ep.code, /^S01E\d{2}$/);
    assert.ok(ep.shoulderDebate.includes('Gabriel') && ep.shoulderDebate.includes('Duke'), ep.code);
    assert.ok(ep.tag.length > 3, ep.code);
  }
  const allLocations = plan.episodes.flatMap((e) => e.scenes.map((s) => s.location)).join(' ');
  for (const needle of [/campground/i, /car interior/i, /mall/i, /arcade/i, /sanctuary/i, /diner booth/i, /porch/i]) {
    assert.match(allLocations, needle);
  }
  assert.equal(seasonOneEpisode(2).title, 'Camp Capers');
  assert.equal(seasonOneEpisode(99), null);
});

test('neural casting gives every principal a distinct Edge voice and teen profile', () => {
  const voices = Object.values(CAST_EDGE_VOICES);
  assert.equal(new Set(voices).size, voices.length);
  for (const voice of voices) assert.ok(isEdgeVoiceId(voice), voice);
  assert.equal(edgeVoiceForCast('NOAH'), CAST_EDGE_VOICES.NOAH);
  assert.equal(edgeVoiceForCast({id: 'NEWKID', voice: 'af_bella'}), 'en-US-SaraNeural');
  assert.equal(edgeVoiceForCast({id: 'NEWKID', voice: 'am_adam'}), 'en-US-GuyNeural');
  assert.deepEqual(edgeProfileForCast('NOAH'), {rate: 15, pitchHz: 10});
  assert.deepEqual(edgeProfileForCast('GRACE'), {rate: 15, pitchHz: 10});
  assert.ok(edgeProfileForCast('DUKE').pitchHz < 0);
  assert.ok(edgeProfileForCast('PASTORMIKE').rate < edgeProfileForCast('NOAH').rate);
});

test('payload normalization carries world spec, pose and neural voice per scene/cast', () => {
  const normalized = normalizeSitcomPayload({
    cast: [
      {id: 'NOAH', name: 'Noah', voice: 'am_adam'},
      {id: 'GRACE', name: 'Grace', voice: 'af_sarah'},
    ],
    scenes: [{
      name: 'Back seat', backdropPreset: 'custom', backdropPrompt: 'car interior with scrolling road',
      placements: [{castId: 'NOAH', x: 40, y: 88, scale: 1, pose: 'sitting'}],
    }],
    scriptText: '[NOAH] Shotgun rules apply.',
  });
  assert.equal(normalized.scenes[0].world.archetype, 'carInterior');
  assert.equal(normalized.scenes[0].seating, 'carSeats');
  assert.equal(normalized.scenes[0].placements[0].pose, 'sitting');
  assert.notEqual(normalized.cast[0].edgeVoice, normalized.cast[1].edgeVoice);
  assert.ok(isEdgeVoiceId(normalized.narratorEdgeVoice));
});

test('strict narration ban covers we/now/contractions and repairs every form clean', () => {
  const banned = [
    'I am walking to the movies',
    'We are driving to the diner',
    'Now I am eating pancakes',
    "We're walking to school",
    "I'm sipping my coffee",
    'Now we are sitting down',
    'We are going to the mall',
    'I am heading to church',
    "Now I'm driving to work",
  ];
  for (const line of banned) {
    assert.ok(auditDialogueLine(line).length, line);
    const repaired = repairShowDontTellLine(line);
    assert.equal(repaired.repaired, true, line);
    assert.equal(auditDialogueLine(repaired.text).length, 0, repaired.text);
  }
  // Intentions, proposals and feelings are not narration and survive.
  for (const line of [
    'I am going to choose the brave one.',
    "Let's walk to the movies together.",
    'We are going to win this thing.',
    'Is that my third pancake or yours?',
    'Shotgun was called — and yes, I called it before we parked.',
  ]) {
    assert.equal(auditDialogueLine(line).length, 0, line);
  }
  // The director-facing rulebook names the banned stage directions verbatim.
  const rules = SHOW_DONT_TELL_RULES.join('\n');
  assert.match(rules, /We are driving to the diner/);
  assert.match(rules, /Now I am eating/);
  assert.match(rules, /pose=/);
  assert.match(rules, /eyeLine=/);
});

test('per-beat blocking metadata parses from speaker tags and rides the timings', () => {
  const tag = parseBeatTag('NOAH pose=sipping prop="Coffee cup" emotion=nervous eyeLine=GRACE');
  assert.deepEqual(tag, {speaker: 'NOAH', pose: 'holdingCup', prop: 'Coffee cup', emotion: 'nervous', eyeLineTarget: 'GRACE'});
  assert.equal(parseBeatTag('PASTOR MIKE').speaker, 'PASTORMIKE');
  assert.equal(parseBeatTag('SFX: Record Scratch'), null);
  assert.equal(sanitizeStagePose('sipping'), 'holdingCup');
  assert.equal(expressionForEmotion('nervous'), 'shocked');
  assert.equal(expressionForEmotion('bogus'), '');

  const parsed = parseSitcomScript([
    'SCENE 1: Grind Coffee Shop - Morning',
    '[NOAH pose=sitting prop="Coffee cup" emotion=nervous eyeLine=GRACE] Is that syrup mine or yours?',
    '[GRACE pose=leaning prop=none emotion=smug eyeLine=NOAH] Bold of you to assume sharing.',
    '[CALEB] Trade you one fry for the good seat.',
  ].join('\n'));
  assert.equal(parsed.dialogue[0].text, 'Is that syrup mine or yours?');
  assert.equal(parsed.dialogue[0].pose, 'sitting');
  assert.equal(parsed.dialogue[0].prop, 'Coffee cup');
  assert.equal(parsed.dialogue[0].emotion, 'nervous');
  assert.equal(parsed.dialogue[0].eyeLineTarget, 'GRACE');
  assert.equal(parsed.dialogue[2].pose, '');

  const timings = buildSitcomTimings(parsed.dialogue, [2, 2, 2], {fps: 30, gapSeconds: 0.4});
  assert.equal(timings.lines[1].pose, 'leaning');
  assert.equal(timings.lines[1].emotion, 'smug');
  assert.equal(timings.lines[1].eyeLineTarget, 'NOAH');

  const normalized = normalizeSitcomPayload({
    cast: [{id: 'NOAH', name: 'Noah', voice: 'am_adam'}, {id: 'GRACE', name: 'Grace', voice: 'af_sarah'}],
    scenes: [{name: 'Cafe', backdropPreset: 'cafe'}],
    scriptText: '[NOAH] Hi.',
  });
  assert.ok(normalized.cast[0].sapiVoice);
  assert.notEqual(normalized.cast[0].sapiVoice, normalized.cast[1].sapiVoice);
});

test('AI Director prompt bans narration and requires beat blocking metadata', async () => {
  let sentSystem = '';
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    sentSystem = body.messages[0].content;
    return {ok: true, status: 200, json: async () => ({message: {content: '{"summary":"ok"}'}})};
  };
  const result = await directSitcomScene({
    prompt: 'write a coffee shop scene', provider: 'ollama', ollamaModel: 'test-model', fetchImpl,
  });
  assert.equal(result.provider, 'ollama');
  assert.match(sentSystem, /We are driving to the diner/);
  assert.match(sentSystem, /Now I am eating/);
  assert.match(sentSystem, /pose=sitting/);
  assert.match(sentSystem, /sipping/);
  assert.match(sentSystem, /eyeLine=partner/);
  assert.match(sentSystem, /Family Guy \/ American Dad pacing/);
  assert.match(sentSystem, /windows-sapi|SAPI/i);
});

test('director honors a pasted episode verbatim and bans the narrator voice', async () => {
  const pasted = [
    'Write this episode:',
    'TITLE: THE GOOD SIDE — The Holy Group Chat',
    '',
    'SCENE 1: Noah\'s Bedroom - Night',
    '[NOAH] I made a prayer group chat.',
    '[GRACE] Of course you did.',
    '[NARRATOR] Meanwhile, nobody prayed.',
    '',
    'SCENE 2: Church Lobby - Morning',
    '[PASTORMIKE] Let us pray first, then check the chat.',
  ].join('\n');
  const extracted = extractPastedScript(pasted);
  assert.equal(extracted.title, 'THE GOOD SIDE — The Holy Group Chat');
  assert.deepEqual(extracted.blocks.map((b) => b.sceneName), ["Noah's Bedroom", 'Church Lobby']);
  assert.deepEqual(extracted.blocks[0].speakers, ['NOAH', 'GRACE']);
  assert.doesNotMatch(extracted.scriptText, /NARRATOR/);

  const sanitized = sanitizeDirectorPlan({
    summary: 'generic',
    scriptText: '[NARRATOR] winding road ahead\n[NOAH] If you touch the aux again I am walking.',
    scenesAdd: [{name: 'Car Interior', backdropPreset: 'carInterior'}],
  }, pasted);
  assert.match(sanitized.scriptText, /prayer group chat/);
  assert.doesNotMatch(sanitized.scriptText, /aux|NARRATOR/);
  assert.deepEqual(sanitized.scenesAdd.map((s) => s.name), ["Noah's Bedroom", 'Church Lobby']);
  assert.deepEqual(sanitized.scenesAdd.map((s) => s.backdropPreset), ['bedroom', 'churchSanctuary']);
  assert.deepEqual(sanitized.scenesAdd[0].placeCharacters.map((p) => p.castId), ['NOAH', 'GRACE']);
  assert.ok(sanitized.scenesAdd.every((s) => s.placeCharacters.every((p) => p.y === 88)));

  assert.equal(stripNarratorLines('[FOO] keep\n[NARRATOR pose=standing] drop'), '[FOO] keep');

  // The provider-facing system prompt must not teach a narrator tag.
  let sentSystem = '';
  const result = await directSitcomScene({
    prompt: pasted,
    provider: 'ollama',
    ollamaModel: 'test-model',
    fetchImpl: async (_url, init) => {
      sentSystem = JSON.parse(init.body).messages[0].content;
      return {ok: true, status: 200, json: async () => ({message: {content: JSON.stringify({summary: 'ok'} ) }})};
    },
  });
  assert.doesNotMatch(sentSystem, /\[NARRATOR[ \]]/);
  assert.match(sentSystem, /PASTED SCRIPT \/ PREMISE FIDELITY/);
  assert.match(sentSystem, /NO NARRATOR/);
  assert.match(result.plan.scriptText, /Holy Group Chat/);
});

test('Windows SAPI casting gives every principal a distinct tuned voice profile', () => {
  // Official 12-character ensemble (Ames/James/Josh/Karen/Kev/Miles proposed).
  const ids = ['AMES', 'CALEB', 'DUKE', 'GABRIEL', 'GRACE', 'JAMES', 'JOSH', 'KAREN', 'KEV', 'MILES', 'NOAH', 'PASTORMIKE'];
  const firstPicks = ids.map((id) => CAST_SAPI_VOICES[id][0]);
  assert.equal(new Set(firstPicks).size, firstPicks.length, firstPicks.join(','));
  for (const id of ids) assert.ok(CAST_SAPI_VOICES[id].length >= 3, id);
  assert.equal(sapiVoiceForCast('NOAH'), CAST_SAPI_VOICES.NOAH[0]);
  const teen = sapiProfileForCast('NOAH');
  assert.ok(teen.rate > 0 && teen.pitchSemitones > 0);
  assert.equal(sapiProfileForCast('GRACE').pitchSemitones, 2);
  assert.equal(sapiProfileForCast('GRACE').rate, teen.rate);
  assert.ok(sapiProfileForCast('DUKE').pitchSemitones < 0);
  assert.ok(sapiProfileForCast('PASTORMIKE').rate < teen.rate);
  // A line with only an Edge voice id still resolves to the same character's
  // Windows profile, and an explicit sapiVoice preference wins.
  assert.deepEqual(sapiProfileForLine({voice: CAST_EDGE_VOICES.GRACE}).voicePreferences, [...CAST_SAPI_VOICES.GRACE]);
  assert.deepEqual(sapiProfileForLine({speaker: 'NOAH', sapiVoice: 'Mark;David'}).voicePreferences, ['Mark', 'David']);
});
