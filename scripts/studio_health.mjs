// Local, read-only readiness checks. This does not create projects or export videos.
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {binaries} from '../src/lib/media.mjs';
import {chromePath} from '../src/lib/renderer.mjs';
import {providerRegistry} from '../src/lib/api-vault.mjs';
import {YOUTUBE_CALLBACK_URL,YOUTUBE_CHANNEL_ID} from '../src/lib/youtube.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];
function record(name, ok, detail) {
  checks.push({name, ok, detail});
}

const versions = ['remotion', '@remotion/bundler', '@remotion/player', '@remotion/renderer'].map(name => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
  return manifest.version;
});
record('Remotion packages', new Set(versions).size === 1, `Installed versions: ${versions.join(', ')}`);
record('Remotion entry point', existsSync(path.join(root, 'src/video/index.jsx')), 'src/video/index.jsx must exist.');
for (const [name, executable] of Object.entries(binaries())) {
  const result = spawnSync(executable, ['-version'], {timeout: 10000, windowsHide: true, encoding: 'utf8'});
  record(name, result.status === 0 && !result.error, result.status === 0 ? 'Executable responds to -version.' : 'Executable is unavailable or timed out.');
}
record('Chrome render browser', Boolean(chromePath()), 'An installed Chrome executable is required by the existing renderer.');
const registered=new Set(providerRegistry().map(provider=>provider.id));
record('Provider registry',['commons','iNaturalist','archive','openverse','nasa','gbif','youtubeFeed','jamendo'].every(id=>registered.has(id)),
  'Public discovery, reference, and optional providers are registered.');
const callback=new URL(YOUTUBE_CALLBACK_URL);
record('YouTube local OAuth',callback.hostname==='127.0.0.1' && callback.pathname==='/api/youtube/callback' &&
  YOUTUBE_CHANNEL_ID==='UC0ylLr49b5EY8PB3Zy5uybg','Loopback callback and exact channel binding. Google authorization and upload checks run separately.');
record('Node runtime', Number(process.versions.node.split('.')[0]) >= 20, `Node ${process.versions.node}`);
console.log(JSON.stringify({ok: checks.every(check => check.ok), scope: 'local readiness; not an export test', checks}));
process.exitCode = checks.every(check => check.ok) ? 0 : 1;
