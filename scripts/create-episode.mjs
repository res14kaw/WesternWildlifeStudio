#!/usr/bin/env node
// CREATE EPISODE — one-command THE GOOD SIDE episode production.
//
//   npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat"
//   npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — ..." --plan-only
//   npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — Miles joins the youth group" --approve-proposed
//   npm run create-episode -- --scaffold-only
//
// Runs the 9-step pipeline (screenplay → continuity vs the official 12 →
// storyboard → reusable Krita/painted backgrounds → distinct voices →
// lip-sync cues → 1920x1080 animation → ducked music/stinger mix → QC +
// FINAL_EXPORT MP4/thumbnail). Ames/James/Josh/Karen/Kev/Miles are flagged
// PROPOSED / NOT CANON unless --approve-proposed / --approved=Name,... is given.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCreateEpisodeCommand, normalizeApprovedCastIds, PROPOSED_CAST_IDS} from '../src/lib/good-side.mjs';
import {scaffoldGoodSideTree, runCreateEpisodePipeline} from '../src/lib/good-side-production.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = `Usage: npm run create-episode -- "CREATE EPISODE: The Good Side — Episode <N> — <Premise>" [options]

Options:
  --plan-only            Screenplay/storyboard/backgrounds + voice/lip/audio/QC plans (no render)
  --offline              No network (procedural painted backgrounds, Kokoro fallback voices)
  --approve-proposed     Approve Ames/James/Josh/Karen/Kev/Miles as canon for this episode
  --approved=Ames,Kev    Approve only the named proposed members
  --root=<path>          Studio root containing THE_GOOD_SIDE/ (default: this repo)
  --scaffold-only        Only scaffold the THE_GOOD_SIDE/ master folder tree
  -h, --help             This help`;

function main(argv) {
  const args = argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    console.log(USAGE);
    return {help: true};
  }
  const flags = {planOnly: false, offline: false, approveProposed: false, approved: [], scaffoldOnly: false, root: repoRoot};
  const commandParts = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue; // npm separator passthrough tolerance
    else if (arg === '--plan-only' || arg === '--dry-run') flags.planOnly = true;
    else if (arg === '--offline') flags.offline = true;
    else if (arg === '--approve-proposed') flags.approveProposed = true;
    else if (arg.startsWith('--approved=')) flags.approved.push(...normalizeApprovedCastIds(arg.slice('--approved='.length)));
    else if (arg === '--approved') flags.approved.push(...normalizeApprovedCastIds(args[++i] ?? ''));
    else if (arg.startsWith('--root=')) flags.root = path.resolve(arg.slice('--root='.length));
    else if (arg === '--root') flags.root = path.resolve(args[++i] ?? repoRoot);
    else if (arg === '--scaffold-only') flags.scaffoldOnly = true;
    else if (arg.startsWith('--')) throw new Error(`Unrecognized option: ${arg}\n${USAGE}`);
    else commandParts.push(arg);
  }
  if (flags.scaffoldOnly && !commandParts.join(' ').trim()) return {flags, scaffoldOnly: true};
  const command = commandParts.join(' ').trim();
  const parsed = parseCreateEpisodeCommand(command);
  if (!parsed) {
    throw new Error(`Expected a CREATE EPISODE command, e.g.:\n  npm run create-episode -- "CREATE EPISODE: The Good Side — Episode 2 — <Premise>"\nReceived: ${command || '(nothing)'}`);
  }
  const approvedCastIds = flags.approveProposed
    ? [...PROPOSED_CAST_IDS]
    : [...new Set([...parsed.approvedCastIds, ...flags.approved])];
  return {flags, parsed, approvedCastIds};
}

const parsedArgs = (() => {
  try { return main(process.argv); }
  catch (error) { console.error(error.message); process.exit(2); }
})();

if (parsedArgs.help) process.exit(0);

try {
  if (parsedArgs.scaffoldOnly) {
    const result = await scaffoldGoodSideTree(parsedArgs.flags.root);
    console.log(`THE_GOOD_SIDE tree ready at ${result.baseDir} (${result.dirsCreated.length} dirs created, ${result.filesWritten.length} bible files written).`);
    console.log(JSON.stringify({scaffoldOnly: true, baseDir: result.baseDir, dirsCreated: result.dirsCreated.length, filesWritten: result.filesWritten}, null, 2));
    process.exit(0);
  }
  const {flags, parsed, approvedCastIds} = parsedArgs;
  const emit = ({step, message}) => { if (message) console.log(message); void step; };
  const result = await runCreateEpisodePipeline({
    rootDir: flags.root,
    parsed,
    approvedCastIds,
    mode: flags.planOnly ? 'plan' : 'full',
    offline: flags.offline,
    emit,
  });
  console.log(JSON.stringify({
    title: result.title,
    code: result.code,
    mode: result.mode,
    status: result.status,
    episodeDir: result.episodeDir,
    finalExportDir: result.finalExportDir,
    ...(result.videoPath ? {video: result.videoPath} : {}),
    ...(result.thumbnailPath ? {thumbnail: result.thumbnailPath} : {}),
    ...(result.qc ? {qcPassed: result.qc.passed, sha256: result.exports?.sha256 ?? null} : {}),
    proposedNotCanon: result.plan.continuity.proposedSpeakers.filter((id) => !result.plan.continuity.approvedProposedSpeakers.includes(id)),
    approvedCastIds: result.plan.approvedCastIds,
  }, null, 2));
} catch (error) {
  console.error(`CREATE EPISODE failed: ${error.message}`);
  process.exit(1);
}
