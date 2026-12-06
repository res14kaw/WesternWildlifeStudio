import {existsSync} from 'node:fs';
import path from 'node:path';
import {binaries,run} from '../src/lib/media.mjs';
import {chromePath} from '../src/lib/renderer.mjs';

const venv=path.resolve('.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const python=process.env.WWS_PYTHON||(existsSync(venv)?venv:(process.platform==='win32'?'python':'python3'));
const {ffmpeg,ffprobe}=binaries();
const results=await Promise.allSettled([
  run(ffmpeg,['-hide_banner','-filters'],{timeout:10000}),
  run(ffprobe,['-version'],{timeout:10000}),
  run(python,['-c','import sys,importlib.util as u; assert sys.version_info >= (3,12); print(sys.version.split()[0]); print(*(f"{name}={u.find_spec(name) is not None}" for name in ("edge_tts","kokoro","faster_whisper")))'],{timeout:10000}),
]);
const stdout=(result)=>result.status==='fulfilled'?result.value.stdout.toString('utf8'):'';
const ffmpegFilters=stdout(results[0]);
const pythonInfo=stdout(results[2]).trim();
const report={
  node:process.version,
  chrome:Boolean(chromePath()),
  ffmpeg:['sidechaincompress','loudnorm','ebur128','blackdetect'].every(filter=>ffmpegFilters.includes(filter)),
  ffprobe:results[1].status==='fulfilled',
  python:pythonInfo.split(/\s+/)[0]||null,
  edgeTts:pythonInfo.includes('edge_tts=True'),
  optionalKokoro:pythonInfo.includes('kokoro=True'),
  optionalWhisper:pythonInfo.includes('faster_whisper=True'),
};
console.log(JSON.stringify(report,null,2));
if(!report.chrome||!report.ffmpeg||!report.ffprobe||!report.python||!report.edgeTts) process.exitCode=1;
