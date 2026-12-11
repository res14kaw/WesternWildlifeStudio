// THE GOOD SIDE — CREATE EPISODE production runner (Node side).
//
// Scaffolds the master THE_GOOD_SIDE/ folder tree, discovers reusable assets
// dropped into it (Krita-painted 1920x1080 background plates, edge-keyed
// character sprites in CHARACTER_REFERENCES/<ID>/, OpenToonz/Blender source
// projects, music/SFX), then runs the 9-step pipeline end-to-end:
//   1 screenplay · 2 continuity vs the official 12 · 3 storyboard ·
//   4 backgrounds · 5 voices · 6 lip-sync cues · 7 1920x1080 animation ·
//   8 ducked music/stinger mix · 9 automated QC + FINAL_EXPORT/ MP4 &
//   1280x720 thumbnail.
// Full mode delegates steps 5–8 to renderSitcom (Edge/SAPI/Kokoro voices,
// measured lip envelopes, Remotion 1920x1080 stage, sidechain-ducked bed +
// stingers) and records its receipt; plan mode stops after step 4's art and
// writes the voice/lip/audio/QC plans without rendering.
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, readFile, readdir, stat, writeFile, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {
  GOOD_SIDE_ROSTER, GOOD_SIDE_BACKGROUND_SOURCE_DIRS,
  GOOD_SIDE_EPISODE_SUBDIRS, buildCreateEpisodePlan, buildLipSyncCues,
  evaluateFinalExportQc, goodSideEpisodeRelPath, goodSideFinalExportRelPath, goodSideFolderTree,
} from './good-side.mjs';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.bmp', '.avif']);
const SOURCE_PROJECT_KINDS = new Map([
  ['.kra', 'krita'], ['.toon', 'opentoonz'], ['.blend', 'blender'], ['.psd', 'photoshop'],
]);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a']);
const MAX_ASSET_BYTES = 12 * 1024 * 1024;

const slug = (value) => String(value ?? '')
  .normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '') || 'episode';

async function writeJsonIfAbsent(filePath, value) {
  if (existsSync(filePath)) return false;
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return true;
}
async function writeTextIfAbsent(filePath, text) {
  if (existsSync(filePath)) return false;
  await writeFile(filePath, text, 'utf8');
  return true;
}
async function writeJsonAlways(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
async function imageDataUrl(filePath) {
  const info = await stat(filePath).catch(() => null);
  if (!info || info.size > MAX_ASSET_BYTES) return null;
  const ext = path.extname(filePath).toLowerCase();
  const mime = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif'}[ext];
  if (!mime) return null;
  const buffer = await readFile(filePath);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}
async function imageSize(filePath) {
  try {
    const sharpModule = await import('sharp').catch(() => null);
    const sharp = sharpModule?.default || sharpModule;
    if (typeof sharp !== 'function') return {width: 0, height: 0};
    const meta = await sharp(filePath).metadata();
    return {width: meta.width || 0, height: meta.height || 0};
  } catch { return {width: 0, height: 0}; }
}

function showBibleReadme() {
  const table = GOOD_SIDE_ROSTER.map((m) => `| ${m.name} | ${m.id} | ${m.canonStatus} | ${m.edgeVoice} | ${m.voice} |`).join('\n');
  return `# THE GOOD SIDE — Series Bible

One-command episode production:

\`\`\`powershell
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>"
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>" --plan-only
npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>" --approve-proposed
\`\`\`

The same command works in the Studio Director input. It writes the screenplay,
validates continuity against the official 12-character ensemble, builds the
scene list/storyboard, loads reusable painted backgrounds, synthesizes distinct
Kokoro/SAPI/Edge voices, computes lip-sync cues, animates at 1920x1080, mixes
ducked music + stingers, runs QC (resolution, audio stream, zero black frames)
and exports the MP4 + 1280x720 thumbnail to \`SEASON_01/EPISODE_<NN>/FINAL_EXPORT/\`.

## Official 12-character ensemble

| Character | Cast ID | Canon status | Edge voice | Kokoro voice |
|---|---|---|---|---|
${table}

Ames, James, Josh, Karen, Kev and Miles are **PROPOSED / NOT CANON** until
approved. Gabriel (left) and Duke (right) anchor only to Noah's shoulders.

## Asset pickup (drop files in, they are used automatically)

- Background plates (export from Krita at 1920x1080 PNG): \`BACKGROUNDS/PAINTED_1920x1080/\`
  (also scanned: \`BACKGROUNDS/\` recursively). Krita \`.kra\` sources belong in
  \`BACKGROUNDS/KRITA_SOURCES/\` — they are inventoried; export the plate to PNG.
- OpenToonz scenes: \`BACKGROUNDS/OPENTOONZ/\` · Blender scenes: \`BACKGROUNDS/BLENDER/\`
  (inventoried as reusable source projects).
- Character sprites (edge-keyed clean PNGs): \`CHARACTER_REFERENCES/<CAST_ID>/\`
  (+ optional \`-talking-open\` / \`-talking-wide\` mouth frames).
- Props: \`PROPS/\` · Music beds: \`MUSIC/\` · SFX/stingers: \`SOUND_EFFECTS/\` ·
  Voice references: \`VOICE_LIBRARY/<CAST_ID>/\`.
`;
}

// Scaffold the master tree (idempotent; never overwrites existing files).
export async function scaffoldGoodSideTree(rootDir) {
  const root = path.resolve(String(rootDir ?? process.cwd()));
  const base = path.join(root, 'THE_GOOD_SIDE');
  const dirsCreated = [];
  for (const rel of goodSideFolderTree()) {
    const dir = path.join(root, ...rel.split('/'));
    if (!existsSync(dir)) dirsCreated.push(rel);
    await mkdir(dir, {recursive: true});
  }
  const filesWritten = [];
  const bibleFiles = [
    [path.join(base, 'SERIES_BIBLE', 'README.md'), () => writeTextIfAbsent(path.join(base, 'SERIES_BIBLE', 'README.md'), showBibleReadme())],
    [path.join(base, 'SERIES_BIBLE', 'show-bible.json'), () => writeJsonIfAbsent(path.join(base, 'SERIES_BIBLE', 'show-bible.json'), {
      show: 'THE GOOD SIDE',
      ensemble: GOOD_SIDE_ROSTER.map((m) => ({...m, sapiVoices: [...m.sapiVoices]})),
      formats: {episode: '1920x1080 16:9', thumbnail: '1280x720'},
      createEpisode: 'CREATE EPISODE: The Good Side — Episode <N> — <Premise>',
    })],
    [path.join(base, 'CHARACTER_DATABASE', 'characters.json'), () => writeJsonIfAbsent(path.join(base, 'CHARACTER_DATABASE', 'characters.json'), GOOD_SIDE_ROSTER.map((m) => ({...m, sapiVoices: [...m.sapiVoices]})))],
    [path.join(base, 'CHARACTER_DATABASE', 'voice-map.json'), () => writeJsonIfAbsent(path.join(base, 'CHARACTER_DATABASE', 'voice-map.json'), {
      edge: Object.fromEntries(GOOD_SIDE_ROSTER.map((m) => [m.id, m.edgeVoice])),
      sapi: Object.fromEntries(GOOD_SIDE_ROSTER.map((m) => [m.id, [...m.sapiVoices]])),
      kokoro: Object.fromEntries(GOOD_SIDE_ROSTER.map((m) => [m.id, m.voice])),
    })],
  ];
  for (const [file, write] of bibleFiles) {
    if (await write()) filesWritten.push(path.relative(root, file).replace(/\\/g, '/'));
  }
  // .gitkeep so empty asset folders survive in a fresh checkout.
  const keepDirs = [
    ...GOOD_SIDE_BACKGROUND_SOURCE_DIRS.map((d) => path.join(base, 'BACKGROUNDS', d)),
    path.join(base, 'PROPS'), path.join(base, 'MUSIC'), path.join(base, 'SOUND_EFFECTS'),
    ...GOOD_SIDE_ROSTER.map((m) => path.join(base, 'CHARACTER_REFERENCES', m.id)),
    ...GOOD_SIDE_ROSTER.map((m) => path.join(base, 'VOICE_LIBRARY', m.id)),
  ];
  for (const dir of keepDirs) {
    const keep = path.join(dir, '.gitkeep');
    if (!existsSync(keep)) { await writeFile(keep, '', 'utf8'); filesWritten.push(path.relative(root, keep).replace(/\\/g, '/')); }
  }
  return {rootDir: root, baseDir: base, dirsCreated, filesWritten, tree: goodSideFolderTree()};
}

async function walkFiles(dir, results = []) {
  let entries = [];
  try { entries = await readdir(dir, {withFileTypes: true}); } catch { return results; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walkFiles(full, results);
    else if (entry.isFile() && entry.name !== '.gitkeep') results.push(full);
  }
  return results;
}

export async function discoverGoodSideAssets(rootDir) {
  const root = path.resolve(String(rootDir ?? process.cwd()));
  const base = path.join(root, 'THE_GOOD_SIDE');
  const all = await walkFiles(base);
  const rel = (file) => path.relative(root, file).replace(/\\/g, '/');
  const backgrounds = [];
  const characterReferences = {};
  const props = [];
  const music = [];
  const soundEffects = [];
  const sourceProjects = [];
  for (const file of all) {
    const ext = path.extname(file).toLowerCase();
    const relative = rel(file);
    const info = await stat(file).catch(() => null);
    const record = {file: relative, path: file, ext, bytes: info?.size ?? 0};
    if (SOURCE_PROJECT_KINDS.has(ext)) sourceProjects.push({...record, kind: SOURCE_PROJECT_KINDS.get(ext)});
    if (relative.includes('/BACKGROUNDS/') && IMAGE_EXTS.has(ext)) backgrounds.push(record);
    const refMatch = /CHARACTER_REFERENCES\/([A-Z0-9]+)\//.exec(relative);
    if (refMatch && IMAGE_EXTS.has(ext)) (characterReferences[refMatch[1]] ??= []).push(record);
    if (relative.includes('/PROPS/')) props.push(record);
    if (relative.includes('/MUSIC/') && AUDIO_EXTS.has(ext)) music.push(record);
    if (relative.includes('/SOUND_EFFECTS/') && AUDIO_EXTS.has(ext)) soundEffects.push(record);
  }
  return {backgrounds, characterReferences, props, music, soundEffects, sourceProjects};
}

function backgroundMatchScore(scene, filePath) {
  const hay = path.basename(filePath).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const needles = [
    scene.backdropPreset, scene.name,
    ...String(scene.backdropPreset ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/),
  ].filter(Boolean).map((s) => String(s).toLowerCase());
  let score = 0;
  for (const needle of needles) {
    if (needle.length >= 3 && hay.includes(needle)) score += needle === scene.backdropPreset ? 3 : 1;
  }
  if (/coffee|grind/.test(hay) && /coffee|cafe/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/bedroom/.test(hay) && /bedroom/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/youth/.test(hay) && /youth/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/hallway|school/.test(hay) && /hallway|school/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/town|square/.test(hay) && /town/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/porch|house/.test(hay) && /porch|house/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  if (/church|sanctuary/.test(hay) && /church|sanctuary/.test(`${scene.name} ${scene.backdropPreset}`)) score += 3;
  return score;
}

export function matchBackgroundForScene(scene, assets) {
  const candidates = (assets?.backgrounds ?? [])
    .map((b) => ({...b, score: backgroundMatchScore(scene, b.path)}))
    .filter((b) => b.score > 0)
    .sort((a, b) => b.score - a.score || b.bytes - a.bytes);
  return candidates[0] ?? null;
}

export async function runFinalExportQc(filePath, {width = 1920, height = 1080} = {}) {
  const {binaries, probe: probeFile, run} = await import('./media.mjs');
  const probeInfo = await probeFile(filePath);
  let blackDetectLog = '';
  try {
    const result = await run(binaries().ffmpeg, [
      '-hide_banner', '-nostdin', '-v', 'info', '-i', filePath,
      '-vf', 'blackdetect=d=0.1:pix_th=0.10', '-an', '-f', 'null', '-',
    ], {timeout: 300000});
    blackDetectLog = result.stderr ?? '';
  } catch (error) {
    blackDetectLog = String(error?.message ?? '');
  }
  const qc = evaluateFinalExportQc({probeInfo, expectedWidth: width, expectedHeight: height, blackDetectLog});
  return {...qc, probe: {width: qc.width, height: qc.height, durationSeconds: qc.durationSeconds, hasAudio: qc.hasAudio}};
}

function estimatedTimings(panels) {
  let cursor = 0;
  return panels.map((panel) => {
    const words = panel.text.split(/\s+/).filter(Boolean).length;
    const durationSeconds = Math.max(0.8, words / 2.4);
    const line = {
      speaker: panel.speaker,
      text: panel.text,
      startSeconds: Number(cursor.toFixed(3)),
      endSeconds: Number((cursor + durationSeconds).toFixed(3)),
      startFrame: Math.round(cursor * 30),
      endFrame: Math.round((cursor + durationSeconds) * 30),
      durationSeconds: Number(durationSeconds.toFixed(3)),
      sceneName: panel.sceneName,
    };
    cursor += durationSeconds + 0.4;
    return line;
  });
}

export async function runCreateEpisodePipeline({
  rootDir, command = null, parsed = null, approvedCastIds = [],
  mode = 'full', offline = false, emit = () => {}, settings = {},
} = {}) {
  const root = path.resolve(String(rootDir ?? process.cwd()));
  const plan = buildCreateEpisodePlan(parsed ?? command, {approvedCastIds});
  const episodeRel = goodSideEpisodeRelPath(plan.episodeNumber, plan.season);
  const episodeDir = path.join(root, ...episodeRel.split('/'));
  const finalExportRel = goodSideFinalExportRelPath(plan.episodeNumber, plan.season);
  const finalExportDir = path.join(root, ...finalExportRel.split('/'));
  const log = (step, message) => emit({step, message});
  const manifest = {
    show: 'THE GOOD SIDE',
    title: plan.title,
    code: plan.code,
    episodeNumber: plan.episodeNumber,
    season: plan.season,
    premise: plan.premise,
    mode,
    approvedCastIds: plan.approvedCastIds,
    createdAt: new Date().toISOString(),
    steps: plan.steps.map((s) => ({...s, status: 'pending'})),
    folders: plan.folders,
  };
  const setStep = (stepId, status, detail) => {
    const entry = manifest.steps.find((s) => s.id === stepId);
    if (entry) { entry.status = status; if (detail) entry.detail = detail; }
  };

  log(0, `CREATE EPISODE ${plan.code} — scaffolding THE_GOOD_SIDE master folder tree…`);
  const scaffold = await scaffoldGoodSideTree(root);
  manifest.scaffold = {dirsCreated: scaffold.dirsCreated.length, filesWritten: scaffold.filesWritten};
  for (const sub of GOOD_SIDE_EPISODE_SUBDIRS) await mkdir(path.join(episodeDir, sub), {recursive: true});

  // 1 — Screenplay
  log(1, `Step 1/9 Screenplay: writing ${plan.screenplayScenes.length}-scene script for “${plan.title}”…`);
  await writeFile(path.join(episodeDir, 'SCREENPLAY', 'screenplay.txt'), `${plan.scriptText}\n`, 'utf8');
  await writeJsonAlways(path.join(episodeDir, 'SCREENPLAY', 'screenplay.json'), {
    title: plan.title, code: plan.code, premise: plan.premise, scenes: plan.screenplayScenes,
  });
  setStep('screenplay', 'complete', `${plan.screenplayScenes.length} scenes`);

  // 2 — Continuity vs the official 12
  log(2, 'Step 2/9 Continuity: validating against the official 12-character ensemble…');
  await writeJsonAlways(path.join(episodeDir, 'SCREENPLAY', 'continuity-report.json'), plan.continuity);
  for (const warning of plan.continuity.warnings) {
    log(2, `  ⚠ ${warning.status}: ${warning.message}`);
  }
  setStep('continuity', plan.continuity.ok ? 'complete' : 'failed',
    `${plan.continuity.speakers.length} speakers (${plan.continuity.canonSpeakers.length} canon, ${plan.continuity.proposedSpeakers.length} proposed)`);
  if (!plan.continuity.ok) {
    await writeJsonAlways(path.join(episodeDir, 'QC', 'production-manifest.json'), manifest);
    throw new Error(`Continuity validation failed: ${plan.continuity.errors.map((e) => e.message).join(' ')}`);
  }

  // 3 — Scene list + storyboard
  log(3, `Step 3/9 Storyboard: ${plan.storyboard.sceneCount} scenes, ${plan.storyboard.panelCount} panels at 1920x1080…`);
  await writeJsonAlways(path.join(episodeDir, 'STORYBOARD', 'scene-list.json'), plan.sceneList);
  await writeJsonAlways(path.join(episodeDir, 'STORYBOARD', 'storyboard.json'), plan.storyboard);
  await writeFile(path.join(episodeDir, 'STORYBOARD', 'scene-list.md'),
    [`# ${plan.title} — scene list`, '', ...plan.sceneList.map((s) => `${s.index}. **${s.name}** (${s.backdropPreset}, ${s.seating}) — ${s.castIds.join(', ') || 'no speakers'} · ~${s.estimatedSeconds}s · shoulders: ${s.shoulderLeftId || '—'}/${s.shoulderRightId || '—'}`), ''].join('\n'), 'utf8');
  setStep('storyboard', 'complete', `${plan.storyboard.panelCount} panels`);

  // 4 — Backgrounds (reusable plates first, then painted generation)
  log(4, 'Step 4/9 Backgrounds: scanning reusable Krita/painted plates in THE_GOOD_SIDE/BACKGROUNDS…');
  const assets = await discoverGoodSideAssets(root);
  manifest.assetInventory = {
    backgrounds: assets.backgrounds.length,
    characterReferences: Object.fromEntries(Object.entries(assets.characterReferences).map(([k, v]) => [k, v.length])),
    props: assets.props.length, music: assets.music.length, soundEffects: assets.soundEffects.length,
    sourceProjects: assets.sourceProjects.map((s) => `${s.kind}: ${s.file}`),
  };
  const {generateScenePaintedBackground, buildSitcomAudioPlan} = await import('./sitcom-render.mjs');
  const backgroundResults = [];
  const sceneBackdrops = new Map();
  for (const [idx, scene] of plan.scenesAdd.entries()) {
    const match = matchBackgroundForScene(scene, assets);
    let dataUrl = null;
    let source = 'painted-generation';
    if (match) {
      dataUrl = await imageDataUrl(match.path);
      if (dataUrl) source = `reusable:${match.file}`;
    }
    if (!dataUrl) {
      const painted = await generateScenePaintedBackground({
        location: `${scene.backdropPrompt} — ${scene.name}`,
        timeOfDay: 'day',
        jobDir: path.join(episodeDir, 'BACKGROUNDS'),
        sceneIndex: idx,
        offline: offline || mode === 'plan',
        emit: (_pct, message) => log(4, `  ${message}`),
      });
      dataUrl = painted.dataUrl;
      source = painted.source;
      backgroundResults.push({scene: scene.name, source, file: path.join(episodeDir, 'BACKGROUNDS', painted.fileName), seed: painted.seed, width: painted.width, height: painted.height});
    } else {
      backgroundResults.push({scene: scene.name, source, file: match.file, width: 1920, height: 1080});
    }
    sceneBackdrops.set(idx, {dataUrl, source});
  }
  await writeJsonAlways(path.join(episodeDir, 'BACKGROUNDS', 'background-manifest.json'), backgroundResults);
  setStep('backgrounds', 'complete', `${backgroundResults.filter((b) => b.source.startsWith('reusable:')).length} reusable, ${backgroundResults.length} total`);

  const estimatedLines = estimatedTimings(plan.storyboard.panels);
  const segments = plan.sceneList.map((scene, idx) => ({
    sceneName: scene.name,
    startSeconds: estimatedLines.find((l) => l.sceneName === scene.name)?.startSeconds ?? 0,
    startFrame: estimatedLines.find((l) => l.sceneName === scene.name)?.startFrame ?? idx * 900,
  })).map((seg, idx, arr) => ({...seg, endSeconds: arr[idx + 1]?.startSeconds ?? estimatedLines.at(-1)?.endSeconds ?? 0}));

  if (mode === 'plan') {
    // 5–9 plans (no synthesis/render in plan mode — honest labeling).
    log(5, 'Step 5/9 Voices (plan): distinct Edge/SAPI/Kokoro casting per speaker…');
    await writeJsonAlways(path.join(episodeDir, 'VOICES', 'voice-plan.json'), {engineChain: ['edge-tts', 'windows-sapi', 'kokoro'], cast: plan.voicePlan});
    setStep('voices', 'planned', `${plan.voicePlan.length} distinct voices`);
    log(6, 'Step 6/9 Lip-sync (plan): syllable-fallback cues estimated from dialogue (measured envelopes + Rhubarb run in full mode)…');
    const cues = buildLipSyncCues(estimatedLines, {});
    await writeJsonAlways(path.join(episodeDir, 'LIP_SYNC', 'lip-sync-cues.json'), {source: 'syllable-fallback-plan', fps: 30, cues});
    setStep('lip-sync', 'planned', `${cues.length} cues`);
    log(7, 'Step 7/9 Animation (plan): shot list at 1920x1080…');
    await writeJsonAlways(path.join(episodeDir, 'ANIMATION', 'animation-plan.json'), {
      width: 1920, height: 1080, fps: 30,
      shots: plan.storyboard.panels.map((p) => ({panel: p.panel, scene: p.sceneName, speaker: p.speaker, shot: p.shot})),
    });
    setStep('animation', 'planned', `${plan.storyboard.panelCount} shots`);
    log(8, 'Step 8/9 Audio mix (plan): ducked music bed + scene stingers…');
    const audioPlan = buildSitcomAudioPlan({lines: estimatedLines, segments, totalSeconds: estimatedLines.at(-1)?.endSeconds ?? 0, mixer: {}});
    await writeJsonAlways(path.join(episodeDir, 'MUSIC_MIX', 'audio-plan.json'), audioPlan);
    setStep('audio-mix', 'planned', `${audioPlan.stingers.length} stingers, autoDuck=${audioPlan.music.duckEnabled}`);
    log(9, 'Step 9/9 QC (plan): checks recorded — run without --plan-only to render and verify the MP4…');
    await writeJsonAlways(path.join(episodeDir, 'QC', 'qc-report.json'), {
      mode: 'plan-only', passed: null,
      checks: [
        {name: 'resolution', expected: '1920x1080', status: 'not-run'},
        {name: 'audio-stream', status: 'not-run'},
        {name: 'zero-black-frames', status: 'not-run'},
      ],
      finalExportDir: finalExportRel,
    });
    setStep('qc-export', 'planned', `see ${finalExportRel}/`);
    manifest.status = 'planned';
    await writeJsonAlways(path.join(episodeDir, 'QC', 'production-manifest.json'), manifest);
    return {...manifest, plan, episodeDir, finalExportDir, mode, planned: true};
  }

  // Full render — steps 5–8 run inside renderSitcom; we record its receipt.
  log(7, 'Steps 5–7/9 Rendering: distinct voices, measured lip-sync and 1920x1080 animation (Remotion)…');
  const {renderSitcom, renderSitcomThumbnail} = await import('./sitcom-render.mjs');
  const castPayload = [];
  for (const member of GOOD_SIDE_ROSTER.filter((m) => plan.speakers.includes(m.id))) {
    const refs = (assets.characterReferences[member.id] ?? []).filter((r) => IMAGE_EXTS.has(r.ext));
    const baseRef = refs.find((r) => !/talking/i.test(r.file)) ?? refs[0] ?? null;
    const openRef = refs.find((r) => /talking-open|open/i.test(r.file)) ?? null;
    const wideRef = refs.find((r) => /talking-wide|wide/i.test(r.file)) ?? null;
    const [baseUrl, openUrl, wideUrl] = await Promise.all([
      baseRef ? imageDataUrl(baseRef.path) : null,
      openRef ? imageDataUrl(openRef.path) : null,
      wideRef ? imageDataUrl(wideRef.path) : null,
    ]);
    const size = baseRef ? await imageSize(baseRef.path) : {width: 0, height: 0};
    castPayload.push({
      id: member.id, name: member.name, role: member.role, personality: member.personality,
      outfit: member.outfit, color: member.color, portrait: member.portrait,
      spriteUrl: baseUrl ?? '', talkingOpenSprite: openUrl ?? '', talkingWideSprite: wideUrl ?? '',
      spriteWidth: size.width, spriteHeight: size.height,
      voice: member.voice, edgeVoice: member.edgeVoice, sapiVoice: member.sapiVoices[0] ?? '',
      speed: member.speed, pitch: member.pitch,
      canonStatus: member.canonStatus, shoulderSlot: member.shoulderSlot ?? '',
    });
  }
  // renderSitcom serves materialized media from an ephemeral local server
  // in desktop mode (WWS_DESKTOP_APP=1) instead of assuming a Studio server
  // on 127.0.0.1:3456 — the CLI has none, so enable it for this render. It
  // also resolves work/cache/export dirs from process.cwd(), so render from
  // the pipeline root and restore both afterwards.
  const previousDesktopApp = process.env.WWS_DESKTOP_APP;
  const previousCwd = process.cwd();
  let renderResult;
  try {
    process.env.WWS_DESKTOP_APP = '1';
    if (path.resolve(previousCwd) !== root) process.chdir(root);
    renderResult = await renderSitcom({
      format: 'episode',
      title: plan.title,
      cast: castPayload,
      scenes: plan.scenesAdd.map((scene, idx) => ({
        name: scene.name,
        backdropPreset: scene.backdropPreset,
        backdropPrompt: scene.backdropPrompt,
        backdropImageUrl: sceneBackdrops.get(idx)?.dataUrl ?? '',
        paintedBackgroundUrl: sceneBackdrops.get(idx)?.dataUrl ?? '',
        paintedBackdropSource: sceneBackdrops.get(idx)?.source ?? '',
        camera: scene.camera,
        shoulderLeftId: scene.shoulderLeftId,
        shoulderRightId: scene.shoulderRightId,
        placements: scene.placeCharacters,
        props: [],
      })),
      scriptText: plan.scriptText,
      mixer: {musicVolume: 0.3, sfxVolume: 0.85, dialogVolume: 1, autoDuck: true, duckAmount: 0.7},
    }, {settings, offline, emit: (pct, message) => log(7, `  [${pct}%] ${message}`)});
  } finally {
    if (previousDesktopApp === undefined) delete process.env.WWS_DESKTOP_APP;
    else process.env.WWS_DESKTOP_APP = previousDesktopApp;
    if (path.resolve(process.cwd()) !== path.resolve(previousCwd)) process.chdir(previousCwd);
  }

  log(5, `Step 5/9 Voices: engine=${renderResult.voiceEngine}${renderResult.voiceFallbackLines ? ` (${renderResult.voiceFallbackLines} Kokoro fallback line(s))` : ''}`);
  await writeJsonAlways(path.join(episodeDir, 'VOICES', 'voices.json'), {
    engine: renderResult.voiceEngine, fallbackLines: renderResult.voiceFallbackLines,
    cast: plan.voicePlan,
  });
  setStep('voices', 'complete', renderResult.voiceEngine);

  log(6, 'Step 6/9 Lip-sync: converting measured amplitude envelopes to cues…');
  const lipCues = buildLipSyncCues(renderResult.lipSyncLines ?? [], {
    envelopes: (renderResult.lipSyncLines ?? []).map((l) => l.lipEnvelope),
  });
  await writeJsonAlways(path.join(episodeDir, 'LIP_SYNC', 'lip-sync-cues.json'), {
    source: 'amplitude-envelope (measured in render; Rhubarb phonemes cross-checked when a Rhubarb runtime + WAVs are present)',
    fps: 30, cues: lipCues,
  });
  setStep('lip-sync', 'complete', `${lipCues.length} cues`);

  log(8, `Step 8/9 Audio mix: music bed ${renderResult.audioBed?.music?.duckEnabled ? 'auto-ducking under dialogue' : ''}+ ${renderResult.audioBed?.stingers?.length ?? 0} stinger(s)`);
  await writeJsonAlways(path.join(episodeDir, 'MUSIC_MIX', 'audio-plan.json'), renderResult.audioBed ?? {});
  setStep('animation', 'complete', `${renderResult.width}x${renderResult.height} @ ${renderResult.fps}fps, ${renderResult.durationSeconds}s`);
  setStep('audio-mix', 'complete', `${renderResult.audioBed?.stingers?.length ?? 0} stingers`);

  // 9 — QC + exports into FINAL_EXPORT
  log(9, 'Step 9/9 QC + export: probing resolution/audio/black frames and writing FINAL_EXPORT…');
  const videoName = `${plan.code}-${slug(plan.premise)}.mp4`;
  const thumbName = `${plan.code}-${slug(plan.premise)}-thumbnail-1280x720.png`;
  const finalVideo = path.join(finalExportDir, videoName);
  await copyFile(renderResult.files.video, finalVideo);
  const thumb = await renderSitcomThumbnail({
    title: plan.title,
    showName: 'THE GOOD SIDE',
    scene: {name: plan.scenesAdd[0]?.name, timeOfDay: 'day', backdropImageUrl: sceneBackdrops.get(0)?.dataUrl ?? ''},
    cast: castPayload,
  });
  await writeFile(path.join(finalExportDir, thumbName), thumb.buffer);
  if (renderResult.files.subtitles && existsSync(renderResult.files.subtitles)) {
    await copyFile(renderResult.files.subtitles, path.join(episodeDir, 'SCREENPLAY', 'subtitles.srt')).catch(() => {});
  }
  const qc = await runFinalExportQc(finalVideo, {width: 1920, height: 1080});
  const thumbSize = thumb.width === 1280 && thumb.height === 720;
  const qcReport = {
    ...qc,
    checks: [...qc.checks, {name: 'thumbnail-1280x720', label: 'Thumbnail is 1280x720', passed: thumbSize, detail: `${thumb.width}x${thumb.height}`}],
    passed: qc.passed && thumbSize,
    sha256: createHash('sha256').update(await readFile(finalVideo)).digest('hex'),
    video: videoName, thumbnail: thumbName,
  };
  await writeJsonAlways(path.join(episodeDir, 'QC', 'qc-report.json'), qcReport);
  setStep('qc-export', qcReport.passed ? 'complete' : 'failed', `${finalExportRel}/${videoName}`);
  manifest.status = qcReport.passed ? 'complete' : 'qc-failed';
  manifest.exports = {video: finalVideo, thumbnail: path.join(finalExportDir, thumbName), qcPassed: qcReport.passed, sha256: qcReport.sha256};
  await writeJsonAlways(path.join(episodeDir, 'QC', 'production-manifest.json'), manifest);
  if (!qcReport.passed) {
    throw new Error(`QC failed for ${finalVideo}: ${qcReport.checks.filter((c) => !c.passed).map((c) => c.name).join(', ')}`);
  }
  return {...manifest, plan, episodeDir, finalExportDir, mode, videoPath: finalVideo, thumbnailPath: path.join(finalExportDir, thumbName), qc: qcReport};
}
