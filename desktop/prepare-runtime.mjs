import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {copyFile, cp, mkdir, readFile, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {ensureBrowser} from '@remotion/renderer';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows installer on x64 Windows.');
}

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const staging = path.join(root, '.desktop-runtime');
const tools = path.join(process.env.LOCALAPPDATA, 'WesternWildlifeStudio', 'tools');
const sourcePython = process.env.WWS_BUILD_PYTHON_HOME || path.join(tools, 'python312');
const sourceFfmpeg = process.env.WWS_BUILD_FFMPEG_HOME || path.join(tools, 'ffmpeg-9.1-essentials_build');
const buildVenv = path.join(root, '.venv', 'Scripts', 'python.exe');
const buildPython = process.env.WWS_BUILD_PYTHON || (existsSync(buildVenv) ? buildVenv : 'python.exe');
const requirements = path.join(root, 'requirements.txt');
const processOptions = {windowsHide: true, cwd: root, timeout: 180_000};
const pythonPaths = 'python312.zip\n.\nLib/site-packages\n../../app/scripts\n../../scripts\n';
const pythonWheelTarget = ['--platform', 'win_amd64', '--implementation', 'cp',
  '--python-version', '3.12', '--abi', 'cp312'];
const pythonImports = ['-I', '-B', '-c',
  'import sys, aiohttp, edge_tts, ssl, sqlite3; assert sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32'];

await mkdir(staging, {recursive: true});
const stagingReal = await realpath(staging);
if (path.relative(await realpath(root), stagingReal) !== '.desktop-runtime') {
  throw new Error('The installer staging directory must be local to this repository.');
}

async function currentStagedDirectory(name) {
  const directory = path.join(stagingReal, name);
  const existing = await realpath(directory).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing && path.relative(stagingReal, existing) !== name) {
    throw new Error('Refusing to use a redirected runtime directory.');
  }
  return {directory, existing};
}

async function replaceStagedDirectory(name) {
  const {directory, existing} = await currentStagedDirectory(name);
  if (existing) {
    await rm(existing, {force: true, recursive: true});
  }
  await mkdir(directory, {recursive: true});
  return directory;
}

async function preparePython() {
  const sourceInfo = await run(path.join(sourcePython, 'python.exe'), ['--version'], processOptions).catch(() => null);
  if (!sourceInfo?.stdout.trim().startsWith('Python 3.12.')) {
    throw new Error('Set WWS_BUILD_PYTHON_HOME to the official x64 Python 3.12 embeddable runtime folder.');
  }
  const stamp = createHash('sha256')
    .update(await readFile(requirements))
    .update(await readFile(path.join(sourcePython, 'python312.dll')))
    .update(pythonPaths)
    .update(JSON.stringify(pythonWheelTarget))
    .digest('hex');
  const {directory: target} = await currentStagedDirectory('python');
  const marker = path.join(target, 'studio-runtime.sha256');
  const python = path.join(target, 'python.exe');
  const isCurrent = (await readFile(marker, 'utf8').catch(() => null)) === stamp &&
    await run(python, pythonImports, processOptions).then(() => true, () => false);
  if (!isCurrent) {
    await replaceStagedDirectory('python');
    const files = await readdir(sourcePython, {withFileTypes: true});
    await Promise.all(files.filter(entry => entry.isFile() &&
      /^(?:pythonw?\.exe|python\d+\.zip|[^.]+\.(?:dll|pyd|cat)|license\.txt)$/i.test(entry.name))
      .map(({name}) => copyFile(path.join(sourcePython, name), path.join(target, name))));
    await writeFile(path.join(target, 'python312._pth'), pythonPaths, 'utf8');
    await run(buildPython, ['-I', '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check', '--no-compile',
      '--only-binary=:all:', ...pythonWheelTarget, '--target', path.join(target, 'Lib', 'site-packages'),
      '--requirement', requirements],
    processOptions).catch(error => {
      throw new Error('Unable to stage the pinned Windows Python speech runtime. ' + (error.stderr || error.message).trim());
    });
    await run(python, pythonImports, processOptions).catch(error => {
      throw new Error('The staged x64 Python 3.12 runtime could not load its pinned speech dependencies. ' +
        (error.stderr || error.message).trim());
    });
    await writeFile(marker, stamp, 'ascii');
  }
}

async function prepareFfmpeg() {
  if (!existsSync(path.join(sourceFfmpeg, 'bin', 'ffmpeg.exe')) ||
      !existsSync(path.join(sourceFfmpeg, 'bin', 'ffprobe.exe')) ||
      !existsSync(path.join(sourceFfmpeg, 'LICENSE'))) {
    throw new Error('Set WWS_BUILD_FFMPEG_HOME to the Windows FFmpeg folder containing bin/ffmpeg.exe, bin/ffprobe.exe and LICENSE.');
  }
  const target = await replaceStagedDirectory('ffmpeg');
  await Promise.all([
    copyFile(path.join(sourceFfmpeg, 'LICENSE'), path.join(target, 'LICENSE')),
    ...['ffmpeg.exe', 'ffprobe.exe'].map(async file => {
      const executable = path.join(target, file);
      await copyFile(path.join(sourceFfmpeg, 'bin', file), executable);
      await run(executable, ['-version'], processOptions);
    }),
  ]);
  if (existsSync(path.join(sourceFfmpeg, 'README.txt'))) {
    await copyFile(path.join(sourceFfmpeg, 'README.txt'), path.join(target, 'README.txt'));
  }
}

async function prepareChromium() {
  const browser = await ensureBrowser({logLevel: 'error'});
  const target = await replaceStagedDirectory('chrome');
  if (path.basename(browser.path) !== 'chrome-headless-shell.exe') throw new Error('Remotion did not supply the Windows headless renderer.');
  await cp(path.dirname(browser.path), target, {recursive: true});
  await run(path.join(target, 'chrome-headless-shell.exe'), ['--version'], processOptions);
}

await Promise.all([preparePython(), prepareFfmpeg(), prepareChromium()]);
console.log('Staged and verified FFmpeg, FFprobe, Chromium and Python for the Windows installer.');
