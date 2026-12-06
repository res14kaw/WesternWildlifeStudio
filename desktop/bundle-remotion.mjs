import path from 'node:path';
import {access, mkdir, readdir, realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {bundle} from '@remotion/bundler';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'dist-desktop', 'render-bundle');
const publicDir = path.join(root, 'dist-desktop', 'empty-remotion-public');
await mkdir(publicDir, {recursive: true});
if (path.relative(await realpath(root), await realpath(publicDir)) !== path.join('dist-desktop', 'empty-remotion-public') ||
    (await readdir(publicDir)).length) {
  throw new Error('The packaged Remotion bundle must use its empty public directory.');
}
await Promise.all([
  bundle({
    entryPoint: path.join(root, 'src', 'video', 'index.jsx'),
    rootDir: root,
    outDir,
    publicDir,
    enableCaching: false,
    keyboardShortcutsEnabled: false,
    askAIEnabled: false,
    interactivityEnabled: false,
  }),
  sharp(path.join(root, 'launcher', 'WesternWildlifeStudio.png'))
    .resize(256, 256)
    .toFile(path.join(root, 'dist-desktop', 'installer-icon.png')),
]);
await access(path.join(outDir, 'bundle.js.map'));
console.log('Built the local Remotion composition bundle.');
