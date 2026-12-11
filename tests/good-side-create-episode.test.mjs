import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CANON_CAST_IDS, GOOD_SIDE_CAST_IDS, GOOD_SIDE_ROSTER, PROPOSED_CAST_IDS,
  buildCreateEpisodePlan, buildCreateEpisodeScreenplay, buildLipSyncCues, buildStoryboard,
  canonicalCastIdForTag, evaluateFinalExportQc, goodSideFinalExportRelPath, goodSideFolderTree,
  isCreateEpisodeCommand, parseBlackDetectCount, parseCreateEpisodeCommand, parseRhubarbTsv,
  mentionedCastIds, validateContinuity,
} from '../src/lib/good-side.mjs';
import {CAST_EDGE_VOICES, CAST_SAPI_VOICES, edgeVoiceForCast, isEdgeVoiceId, sapiVoiceForCast} from '../src/lib/sitcom-voice-catalog.mjs';
import {createEpisodeDirectorPlan, directSitcomScene, sanitizeDirectorPlan} from '../src/lib/sitcom-director.mjs';
import {parseSitcomScript} from '../src/lib/sitcom-render.mjs';
import {parseBeatTag} from '../src/lib/sitcom-action.mjs';
import {discoverGoodSideAssets, matchBackgroundForScene, runCreateEpisodePipeline, scaffoldGoodSideTree} from '../src/lib/good-side-production.mjs';

test('official roster is exactly the 12 approved ensemble names with canon/proposed split', () => {
  assert.deepEqual(GOOD_SIDE_ROSTER.map((m) => m.name), ['Ames', 'Caleb', 'Duke', 'Gabriel', 'Grace', 'James', 'Josh', 'Karen', 'Kev', 'Miles', 'Noah', 'Pastor Mike']);
  assert.deepEqual([...GOOD_SIDE_CAST_IDS], ['AMES', 'CALEB', 'DUKE', 'GABRIEL', 'GRACE', 'JAMES', 'JOSH', 'KAREN', 'KEV', 'MILES', 'NOAH', 'PASTORMIKE']);
  assert.deepEqual([...CANON_CAST_IDS], ['CALEB', 'DUKE', 'GABRIEL', 'GRACE', 'NOAH', 'PASTORMIKE']);
  assert.deepEqual([...PROPOSED_CAST_IDS], ['AMES', 'JAMES', 'JOSH', 'KAREN', 'KEV', 'MILES']);
  for (const member of GOOD_SIDE_ROSTER) {
    assert.equal(member.canonStatus, PROPOSED_CAST_IDS.includes(member.id) ? 'PROPOSED / NOT CANON' : 'CANON', member.name);
  }
  const gabriel = GOOD_SIDE_ROSTER.find((m) => m.id === 'GABRIEL');
  const duke = GOOD_SIDE_ROSTER.find((m) => m.id === 'DUKE');
  assert.equal(gabriel.shoulderSlot, 'left');
  assert.equal(gabriel.anchorCastId, 'NOAH');
  assert.equal(duke.shoulderSlot, 'right');
  assert.equal(duke.anchorCastId, 'NOAH');
});

test('voice maps cover exactly the official 12 with distinct Edge, SAPI and Kokoro voices', () => {
  assert.deepEqual(Object.keys(CAST_EDGE_VOICES).sort(), [...GOOD_SIDE_CAST_IDS].sort());
  assert.deepEqual(Object.keys(CAST_SAPI_VOICES).sort(), [...GOOD_SIDE_CAST_IDS].sort());
  assert.equal(new Set(Object.values(CAST_EDGE_VOICES)).size, 12);
  for (const voice of Object.values(CAST_EDGE_VOICES)) assert.ok(isEdgeVoiceId(voice), voice);
  const sapiFirstPicks = GOOD_SIDE_CAST_IDS.map((id) => CAST_SAPI_VOICES[id][0]);
  assert.equal(new Set(sapiFirstPicks).size, 12, sapiFirstPicks.join(','));
  for (const id of GOOD_SIDE_CAST_IDS) {
    assert.ok(CAST_SAPI_VOICES[id].length >= 3, id);
    assert.equal(edgeVoiceForCast(id), CAST_EDGE_VOICES[id]);
    assert.equal(sapiVoiceForCast(id), CAST_SAPI_VOICES[id][0]);
  }
  const kokoro = GOOD_SIDE_ROSTER.map((m) => m.voice);
  assert.equal(new Set(kokoro).size, 12, kokoro.join(','));
  // Legacy principals stay playable without polluting the official maps.
  assert.equal('EZEKIEL' in CAST_EDGE_VOICES, false);
  assert.equal(edgeVoiceForCast('EZEKIEL'), 'en-US-EricNeural');
});

test('CREATE EPISODE parser handles the documented command shapes and approval flags', () => {
  const full = parseCreateEpisodeCommand('CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat');
  assert.equal(full.episodeNumber, 2);
  assert.equal(full.code, 'S01E02');
  assert.match(full.premise, /prayer group chat/);
  assert.equal(full.title, 'THE GOOD SIDE — Episode 2 — Noah starts a prayer group chat');

  const leadingSpace = parseCreateEpisodeCommand(' CREATE EPISODE: The Good Side — Episode 12 — Miles joins the youth group');
  assert.equal(leadingSpace.episodeNumber, 12);
  assert.equal(leadingSpace.code, 'S01E12');

  const bare = parseCreateEpisodeCommand('create episode: episode 3 - Grace bets Caleb he stays chill');
  assert.equal(bare.episodeNumber, 3);
  assert.match(bare.premise, /Grace bets Caleb/);

  const seasonEp = parseCreateEpisodeCommand('CREATE EPISODE: The Good Side - S01E04 - arcade rematch');
  assert.equal(seasonEp.episodeNumber, 4);
  assert.equal(seasonEp.premise, 'arcade rematch');

  const approved = parseCreateEpisodeCommand('CREATE EPISODE: The Good Side — Episode 5 — Kev and Karen plan the bake sale --approve-proposed');
  assert.deepEqual(approved.approvedCastIds.sort(), [...PROPOSED_CAST_IDS].sort());
  assert.doesNotMatch(approved.premise, /approve/);

  const approvedSome = parseCreateEpisodeCommand('CREATE EPISODE: The Good Side — Episode 5 — Kev plans [approved: Kev]');
  assert.deepEqual(approvedSome.approvedCastIds, ['KEV']);

  assert.equal(parseCreateEpisodeCommand('write a coffee shop scene'), null);
  assert.equal(isCreateEpisodeCommand('CREATE EPISODE: The Good Side — Episode 2 — x'), true);
  assert.equal(isCreateEpisodeCommand('hello'), false);
});

test('tag canonicalization maps roster spellings (Kevin -> KEV, Pastor Mike -> PASTORMIKE)', () => {
  assert.equal(canonicalCastIdForTag('Kevin'), 'KEV');
  assert.equal(canonicalCastIdForTag('Pastor Mike'), 'PASTORMIKE');
  assert.equal(canonicalCastIdForTag('PASTOR-MIKE'), 'PASTORMIKE');
  assert.equal(parseBeatTag('Pastor-Mike').speaker, 'PASTORMIKE');
  assert.deepEqual(mentionedCastIds('Karen tells Kev and Pastor Mike the news'), ['KAREN', 'KEV', 'PASTORMIKE']);
  const parsed = parseSitcomScript('[Kevin] Hey everyone!\n[Pastor Mike] Welcome in.');
  assert.deepEqual(parsed.dialogue.map((d) => d.speaker), ['KEV', 'PASTORMIKE']);
});

test('continuity flags proposed members, unknowns and missing shoulder anchor', () => {
  const clean = validateContinuity({scriptText: '[NOAH] Hi.\n[GRACE] Hey.\n[GABRIEL] Brave.', premise: 'Noah says hi'});
  assert.equal(clean.ok, true);
  assert.equal(clean.warnings.length, 0);

  const proposed = validateContinuity({scriptText: '[NOAH] Hi.\n[KEV] Yo.\n[KAREN] Hello.', premise: 'Kev and Karen arrive'});
  assert.equal(proposed.ok, true, 'proposed use is a warning, not an error');
  assert.deepEqual(proposed.proposedSpeakers.sort(), ['KAREN', 'KEV']);
  assert.ok(proposed.warnings.every((w) => w.status === 'PROPOSED / NOT CANON' && w.code === 'PROPOSED_NOT_CANON'));

  const approved = validateContinuity({scriptText: '[KEV] Yo.', premise: 'Kev arrives', approvedCastIds: ['KEV']});
  assert.equal(approved.warnings.length, 0);
  assert.deepEqual(approved.approvedProposedSpeakers, ['KEV']);

  const unknown = validateContinuity({scriptText: '[NOAH] Hi.\n[UNCLEHANK] Howdy.', premise: ''});
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.unknownSpeakers, ['UNCLEHANK']);

  const shoulder = validateContinuity({scriptText: '[GABRIEL] Be brave.\n[DUKE] Or snack.', premise: ''});
  assert.equal(shoulder.errors.some((e) => e.code === 'SHOULDER_WITHOUT_NOAH'), true);
});

test('screenplay generator writes a multi-scene episode with shoulder debate and mentor tag', () => {
  const screenplay = buildCreateEpisodeScreenplay({episodeNumber: 2, premise: 'Noah starts a prayer group chat and Grace keeps everyone honest'});
  assert.match(screenplay.scriptText, /^TITLE: THE GOOD SIDE — Episode 2 — /);
  assert.equal(screenplay.scenes.length, 6);
  assert.ok(screenplay.scenes.every((s) => s.lines.length >= 3));
  assert.doesNotMatch(screenplay.scriptText, /NARRATOR/);
  const debate = screenplay.scenes.find((s) => s.castIds.includes('GABRIEL') && s.castIds.includes('DUKE'));
  assert.ok(debate, 'a Gabriel/Duke shoulder debate scene exists');
  assert.ok(debate.castIds.includes('NOAH'), 'shoulders anchor to Noah');
  const last = screenplay.scenes.at(-1);
  assert.ok(last.lines.some((l) => l.speaker === 'PASTORMIKE'), 'Pastor Mike tag closes the episode');
  assert.equal(screenplay.continuity.ok, true);
  // Beat tags are sanitized (pose names only).
  const parsed = parseSitcomScript(screenplay.scriptText);
  assert.ok(parsed.dialogue.every((d) => d.speaker.length > 0 && d.text.length > 0));
  assert.ok(parsed.dialogue.some((d) => d.pose === 'holdingCup' || d.pose === 'sitting' || d.pose === 'gesturing'));
});

test('screenplay gives mentioned proposed members lines and flags them until approved', () => {
  const screenplay = buildCreateEpisodeScreenplay({episodeNumber: 7, premise: 'Miles and Karen organize the town square bake sale with Noah'});
  assert.ok(screenplay.speakers.includes('MILES') && screenplay.speakers.includes('KAREN'));
  assert.ok(screenplay.scriptText.includes('[MILES '));
  assert.ok(screenplay.scriptText.includes('[KAREN '));
  assert.deepEqual(screenplay.continuity.proposedSpeakers.sort(), ['KAREN', 'MILES']);
  const approved = buildCreateEpisodeScreenplay({episodeNumber: 7, premise: 'Miles and Karen organize the bake sale', approvedCastIds: ['MILES', 'KAREN']});
  assert.equal(approved.continuity.warnings.length, 0);
});

test('storyboard covers every line with rotating sitcom shots at 1920x1080', () => {
  const plan = buildCreateEpisodePlan('CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat');
  assert.equal(plan.width, 1920);
  assert.equal(plan.height, 1080);
  assert.equal(plan.thumbnail.width, 1280);
  assert.equal(plan.storyboard.sceneCount, 6);
  assert.ok(plan.storyboard.panelCount >= 20);
  assert.equal(plan.storyboard.panels[0].shot, 'wide-establishing');
  assert.ok(plan.storyboard.panels.every((p) => p.width === 1920 && p.height === 1080));
  const gabrielPanel = plan.storyboard.panels.find((p) => p.speaker === 'GABRIEL');
  assert.equal(gabrielPanel.shot, 'medium-two-shot');
  assert.equal(gabrielPanel.eyeLineTarget, 'shoulder-left');
  const shoulderScene = plan.sceneList.find((s) => s.speakers.includes('GABRIEL'));
  assert.equal(shoulderScene.shoulderLeftId, 'GABRIEL');
  assert.equal(shoulderScene.shoulderRightId, 'DUKE');
  assert.ok(shoulderScene.castIds.includes('NOAH'));
  assert.ok(plan.voicePlan.length >= 4);
  assert.equal(new Set(plan.voicePlan.map((v) => v.edgeVoice)).size, plan.voicePlan.length, 'distinct Edge voice per speaker');
  assert.deepEqual(plan.steps.map((s) => s.id), ['screenplay', 'continuity', 'storyboard', 'backgrounds', 'voices', 'lip-sync', 'animation', 'audio-mix', 'qc-export']);
  assert.deepEqual(buildStoryboard(plan.scriptText).sceneList.map((s) => s.name), plan.sceneList.map((s) => s.name));
});

test('AI Director handles CREATE EPISODE deterministically without a provider call', async () => {
  const plan = createEpisodeDirectorPlan('CREATE EPISODE: The Good Side — Episode 9 — Karen runs the bake sale');
  assert.ok(plan);
  assert.equal(plan.showFormat, 'episode');
  assert.match(plan.episodeTitle, /Episode 9/);
  assert.match(plan.scriptText, /SCENE 1:/);
  assert.ok(plan.createEpisode.continuity.warnings.some((w) => w.speaker === 'KAREN' && w.status === 'PROPOSED / NOT CANON'));
  assert.equal(plan.createEpisode.finalExportDir, 'THE_GOOD_SIDE/SEASON_01/EPISODE_09/FINAL_EXPORT');

  const result = await directSitcomScene({
    prompt: 'CREATE EPISODE: The Good Side — Episode 9 — Karen runs the bake sale',
    provider: 'ollama',
    fetchImpl: async () => { throw new Error('provider must not be called for CREATE EPISODE'); },
  });
  assert.equal(result.provider, 'create-episode');
  assert.match(result.plan.scriptText, /Karen runs the bake sale/);

  const sanitized = sanitizeDirectorPlan({summary: 'generic', scriptText: '[NOAH] stock'}, 'CREATE EPISODE: The Good Side — Episode 9 — Karen runs the bake sale');
  assert.match(sanitized.scriptText, /Episode 9/);
  assert.doesNotMatch(sanitized.scriptText, /stock/);
});

test('lip-sync cues come from envelopes, syllable fallback, or Rhubarb TSV', () => {
  const lines = [
    {speaker: 'NOAH', text: 'Hello there.', startFrame: 0, endFrame: 90},
    {speaker: 'GRACE', text: 'Hi yourself.', startFrame: 90, endFrame: 180},
  ];
  const cues = buildLipSyncCues(lines, {envelopes: [Array(30).fill(0.9), []]});
  const noahCues = cues.filter((c) => c.speaker === 'NOAH');
  const graceCues = cues.filter((c) => c.speaker === 'GRACE');
  assert.ok(noahCues.length > 0 && noahCues.every((c) => c.source === 'amplitude-envelope'));
  assert.ok(graceCues.length > 0 && graceCues.every((c) => c.source === 'syllable-fallback'));
  assert.ok([...noahCues, ...graceCues].every((c) => c.amplitude >= 0 && c.amplitude <= 1));

  const rhubarb = parseRhubarbTsv('#\n0.00\tX\n0.10\tA\n0.25\tO\n', {speaker: 'NOAH', startFrame: 0, fps: 30});
  assert.equal(rhubarb.length, 3);
  assert.deepEqual(rhubarb.map((c) => c.phoneme), ['X', 'A', 'O']);
  assert.equal(rhubarb[1].viseme, 'wideOpen');
  assert.equal(rhubarb[1].frame, 3);
});

test('QC evaluator checks resolution, audio stream and zero black frames', () => {
  const good = evaluateFinalExportQc({
    probeInfo: {streams: [{codec_type: 'video', width: 1920, height: 1080, codec_name: 'h264'}, {codec_type: 'audio', codec_name: 'aac', channels: 2}], format: {duration: '42.5'}},
    blackFrameCount: 0,
  });
  assert.equal(good.passed, true);
  const wrongSize = evaluateFinalExportQc({
    probeInfo: {streams: [{codec_type: 'video', width: 1280, height: 720, codec_name: 'h264'}], format: {duration: '10'}},
    blackDetectLog: 'black_start:1 black_end:2',
  });
  assert.equal(wrongSize.passed, false);
  assert.equal(wrongSize.checks.find((c) => c.name === 'resolution').passed, false);
  assert.equal(wrongSize.checks.find((c) => c.name === 'audio-stream').passed, false);
  assert.equal(wrongSize.checks.find((c) => c.name === 'zero-black-frames').passed, false);
  assert.equal(parseBlackDetectCount('black_start:1\nblack_start:5'), 2);
});

test('master folder tree spec covers the bible layout and all 12 season episodes', () => {
  const tree = goodSideFolderTree();
  for (const dir of ['THE_GOOD_SIDE/SERIES_BIBLE', 'THE_GOOD_SIDE/CHARACTER_DATABASE', 'THE_GOOD_SIDE/CHARACTER_REFERENCES', 'THE_GOOD_SIDE/VOICE_LIBRARY', 'THE_GOOD_SIDE/BACKGROUNDS', 'THE_GOOD_SIDE/PROPS', 'THE_GOOD_SIDE/MUSIC', 'THE_GOOD_SIDE/SOUND_EFFECTS']) {
    assert.ok(tree.includes(dir), dir);
  }
  for (let ep = 1; ep <= 12; ep++) {
    const rel = `THE_GOOD_SIDE/SEASON_01/EPISODE_${String(ep).padStart(2, '0')}/FINAL_EXPORT`;
    assert.ok(tree.includes(rel), rel);
  }
  assert.equal(goodSideFinalExportRelPath(2), 'THE_GOOD_SIDE/SEASON_01/EPISODE_02/FINAL_EXPORT');
});

test('scaffold creates the bible tree idempotently and assets are discovered automatically', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wws-goodside-'));
  const first = await scaffoldGoodSideTree(root);
  assert.ok(first.dirsCreated.length > 100);
  assert.ok(existsSync(path.join(root, 'THE_GOOD_SIDE', 'SERIES_BIBLE', 'show-bible.json')));
  assert.ok(existsSync(path.join(root, 'THE_GOOD_SIDE', 'CHARACTER_DATABASE', 'characters.json')));
  assert.ok(existsSync(path.join(root, 'THE_GOOD_SIDE', 'SEASON_01', 'EPISODE_12', 'FINAL_EXPORT')));
  const bible = JSON.parse(await readFile(path.join(root, 'THE_GOOD_SIDE', 'CHARACTER_DATABASE', 'characters.json'), 'utf8'));
  assert.equal(bible.length, 12);
  const second = await scaffoldGoodSideTree(root);
  assert.equal(second.dirsCreated.length, 0);
  assert.equal(second.filesWritten.length, 0);

  // Drop reusable assets in: a painted plate + a Krita source + a Miles sprite.
  const plateDir = path.join(root, 'THE_GOOD_SIDE', 'BACKGROUNDS', 'PAINTED_1920x1080');
  await writeFile(path.join(plateDir, 'coffee-shop-morning.png'), Buffer.from('89504e470d0a1a0a' + '00'.repeat(64), 'hex'));
  await writeFile(path.join(root, 'THE_GOOD_SIDE', 'BACKGROUNDS', 'KRITA_SOURCES', 'hallway.kra'), Buffer.from('fake kra'));
  await mkdir(path.join(root, 'THE_GOOD_SIDE', 'CHARACTER_REFERENCES', 'MILES'), {recursive: true});
  await writeFile(path.join(root, 'THE_GOOD_SIDE', 'CHARACTER_REFERENCES', 'MILES', 'miles.png'), Buffer.from('89504e470d0a1a0a' + '00'.repeat(64), 'hex'));
  const assets = await discoverGoodSideAssets(root);
  assert.equal(assets.backgrounds.length, 1);
  assert.equal(assets.sourceProjects[0].kind, 'krita');
  assert.equal(assets.characterReferences.MILES.length, 1);
  const matched = matchBackgroundForScene({name: 'Grind Coffee Shop', backdropPreset: 'coffeeShop'}, assets);
  assert.ok(matched && matched.file.includes('coffee-shop-morning.png'));
});

test('plan-mode pipeline writes screenplay, storyboard, backgrounds and QC plan into the episode folder', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wws-goodside-pipe-'));
  const result = await runCreateEpisodePipeline({
    rootDir: root,
    command: 'CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat and Kev keeps the snacks coming',
    mode: 'plan',
    offline: true,
  });
  assert.equal(result.mode, 'plan');
  assert.equal(result.status, 'planned');
  const episodeDir = path.join(root, 'THE_GOOD_SIDE', 'SEASON_01', 'EPISODE_02');
  assert.ok(existsSync(path.join(episodeDir, 'SCREENPLAY', 'screenplay.txt')));
  assert.ok(existsSync(path.join(episodeDir, 'SCREENPLAY', 'continuity-report.json')));
  assert.ok(existsSync(path.join(episodeDir, 'STORYBOARD', 'storyboard.json')));
  assert.ok(existsSync(path.join(episodeDir, 'STORYBOARD', 'scene-list.md')));
  assert.ok(existsSync(path.join(episodeDir, 'BACKGROUNDS', 'background-manifest.json')));
  assert.ok(existsSync(path.join(episodeDir, 'VOICES', 'voice-plan.json')));
  assert.ok(existsSync(path.join(episodeDir, 'LIP_SYNC', 'lip-sync-cues.json')));
  assert.ok(existsSync(path.join(episodeDir, 'MUSIC_MIX', 'audio-plan.json')));
  assert.ok(existsSync(path.join(episodeDir, 'QC', 'qc-report.json')));
  assert.ok(existsSync(path.join(episodeDir, 'FINAL_EXPORT')));
  // Kev is proposed: flagged in the continuity report, present in the script.
  const continuity = JSON.parse(await readFile(path.join(episodeDir, 'SCREENPLAY', 'continuity-report.json'), 'utf8'));
  assert.ok(continuity.warnings.some((w) => w.speaker === 'KEV' && w.status === 'PROPOSED / NOT CANON'));
  const manifest = JSON.parse(await readFile(path.join(episodeDir, 'QC', 'production-manifest.json'), 'utf8'));
  assert.equal(manifest.steps.length, 9);
  assert.ok(manifest.steps.every((s) => ['complete', 'planned'].includes(s.status)));
});

test('studio sources wire the roster, proposed badges and CREATE EPISODE command', async () => {
  const [studio, catalog] = await Promise.all([
    readFile(new URL('../src/app/obsidian-studio.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/sitcom-voice-catalog.mjs', import.meta.url), 'utf8'),
  ]);
  assert.ok(studio.includes('GOOD_SIDE_ROSTER.map'), 'cast cards come from the official roster');
  assert.ok(studio.includes('PROPOSED_CAST_STATUS'), 'proposed badge present');
  assert.ok(studio.includes('parseCreateEpisodeCommand'), 'studio director parses CREATE EPISODE');
  assert.ok(studio.includes('CREATE EPISODE: The Good Side — Episode 2'), 'example command chip present');
  assert.ok(!studio.includes('8-character'), 'no stale 8-character bible copy');
  assert.ok(catalog.includes('GOOD_SIDE_ROSTER'), 'voice maps derive from the roster');
});
