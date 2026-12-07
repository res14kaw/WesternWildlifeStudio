import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {mkdir,mkdtemp,open,realpath,rename,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {binaries,measure,probe,run} from './media.mjs';
import {normalizeMediaId,normalizeMixSettings} from './project-mix.mjs';
import {broadcastVisualRejection} from './visual-quality.mjs';
export {normalizeMixSettings} from './project-mix.mjs';

const imageTypes=new Set(['jpg','jpeg','png','webp']);
const videoTypes=new Set(['mp4','mov','webm','mkv']);
const audioTypes=new Set(['mp3','wav','m4a','flac','ogg','opus']);
const presetIdPattern=/^[a-f0-9-]{36}$/;
const colorPattern=/^#[a-f0-9]{6}$/i;
const mediaLimit=1024**3;
const imageLimit=64*1024**2;
const durationLimit=3600;
const ffmpegArgs=['-hide_banner','-nostdin','-y','-threads','2','-v','error','-xerror','-abort_on','empty_output'];
const sourceCredit='User-supplied media';
const sourceLicense='User-supplied media (rights unverified)';
const fields={name:40,titleText:64};

function readLabel(value,field) {
  const text=typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim() : '';
  if(text.length>fields[field]) throw new Error(`${field==='name'?'Preset name':'Title text'} exceeds ${fields[field]} characters.`);
  return text;
}

async function digest(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function signature(file) {
  const descriptor=await open(file,'r');
  try {
    const head=Buffer.alloc(16);
    const {bytesRead}=await descriptor.read(head);
    if(bytesRead<12) return null;
    if(head.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'png';
    if(head[0]===255&&head[1]===216&&head[2]===255) return 'jpeg';
    const start=head.toString('ascii',0,4);
    const subtype=head.toString('ascii',8,12);
    if(start==='RIFF'&&subtype==='WEBP') return 'webp';
    if(start==='RIFF'&&subtype==='WAVE') return 'wave';
    if(start==='fLaC') return 'flac';
    if(start==='OggS') return 'ogg';
    if(head.toString('ascii',0,3)==='ID3'||(head[0]===0xff&&(head[1]&0xe0)===0xe0)) return 'mp3';
    if(head.toString('ascii',4,8)==='ftyp') return 'mp4';
    if(head.readUInt32BE(0)===0x1a45dfa3) return 'matroska';
    return null;
  } finally {await descriptor.close();}
}

function inside(directory,file) {
  const relative=path.relative(directory,file);
  return relative&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative);
}

function savedLabel(file) {
  return path.basename(file).replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,160);
}

async function localInput(input) {
  if(typeof input!=='string'||!path.isAbsolute(input)||/^[/\\]{2}/.test(input)||
    (process.platform==='win32'&&!/^[a-z]:[/\\][^:]*$/i.test(input))) throw new Error('Choose a file stored on this computer.');
  const extension=path.extname(input).slice(1).toLowerCase();
  const kind=imageTypes.has(extension)?'photo':videoTypes.has(extension)?'clip':audioTypes.has(extension)?'audio':null;
  if(!kind) throw new Error('Use a supported photo, video or audio type.');
  const file=await realpath(input);
  if(/^[/\\]{2}/.test(file)) throw new Error('Choose a file stored on this computer.');
  const info=await stat(file);
  if(!info.isFile()||info.size<12||info.size>(kind==='photo'?imageLimit:mediaLimit)) {
    throw new Error(kind==='photo'?'The photo is empty or exceeds 64 MB.':'The media is empty or exceeds 1 GB.');
  }
  return {kind,file};
}

async function normalizePhoto(file,magic,work) {
  if(!imageTypes.has(magic)) throw new Error('This file is not a supported raster image.');
  const input=sharp(file,{limitInputPixels:64_000_000,failOn:'error'});
  const metadata=await input.metadata();
  if(metadata.format!==magic||!metadata.width||!metadata.height||metadata.pages>1) {
    throw new Error('Use a single, readable JPEG, PNG or WebP image.');
  }
  const extension=metadata.hasAlpha?'png':'jpg';
  const output=path.join(work,`photo.${extension}`);
  const rotated=input.autoOrient().resize(3840,3840,{fit:'inside',withoutEnlargement:true});
  const {width,height}=await (metadata.hasAlpha?rotated.png():rotated.jpeg({quality:94})).toFile(output);
  return {output,extension,width,height,sceneReady:!broadcastVisualRejection(width,height,true)};
}

async function normalizeAV(file,kind,magic,work) {
  const formats=kind==='audio'?['wave','flac','ogg','mp3','mp4']:['mp4','matroska'];
  if(!formats.includes(magic)) throw new Error('The file header does not match a supported media container.');
  const {stdout}=await run(binaries().ffprobe,['-v','error','-protocol_whitelist','file','-show_format','-show_streams','-of','json',file]);
  const info=JSON.parse(stdout.toString());
  const stream=info.streams?.find(item=>kind==='audio'?item.codec_type==='audio':item.codec_type==='video'&&!item.disposition?.attached_pic);
  const duration=Number(stream?.duration??info.format?.duration);
  if(!stream||!Number.isFinite(duration)||duration<=0||duration>durationLimit) {
    throw new Error(`The file needs a readable ${kind==='audio'?'sound':'picture'} track no longer than one hour.`);
  }
  const ffmpeg=binaries().ffmpeg;
  if(kind==='audio') {
    const output=path.join(work,'track.m4a');
    await run(ffmpeg,[...ffmpegArgs,'-protocol_whitelist','file','-i',file,'-map',`0:${stream.index}`,'-map_metadata','-1',
      '-map_chapters','-1','-ac','2','-ar','48000','-c:a','aac','-b:a','192k','-movflags','+faststart',output]);
    const measured=await measure(output);
    if(!Number.isFinite(Number(measured.input_tp))||Number(measured.input_tp)<=-60) throw new Error('The audio has no usable signal.');
    const length=Number((await probe(output)).format.duration);
    if(!Number.isFinite(length)||length<=0) throw new Error('The decoded audio track has no usable duration.');
    return {output,extension:'m4a',duration:length};
  }
  if(![stream.width,stream.height].every(value=>Number.isInteger(value)&&value>=2&&value<=8192)) {
    throw new Error('The video dimensions are outside the supported range.');
  }
  const output=path.join(work,'clip.mp4');
  await run(ffmpeg,[...ffmpegArgs,'-protocol_whitelist','file','-i',file,'-map',`0:${stream.index}`,'-map_metadata','-1',
    '-map_chapters','-1','-an','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1','-pix_fmt','yuv420p','-c:v','libx264',
    '-preset','fast','-crf','18','-movflags','+faststart',output]);
  const inspected=await probe(output);
  const picture=inspected.streams.find(item=>item.codec_type==='video'&&item.codec_name==='h264');
  const length=Number(inspected.format.duration);
  if(!picture||!Number.isFinite(length)||length<=0) throw new Error('No usable picture frames were written.');
  const {width,height}=picture;
  return {output,extension:'mp4',width,height,duration:length,sceneReady:!broadcastVisualRejection(width,height,true)};
}

function publicAsset(record) {
  return {...record,url:`/cache/owned/${record.id}.${record.extension}`};
}

export function createOwnedMediaLibrary(root) {
  const storage=path.join(root,'data');
  const catalog=path.join(storage,'owned-media.json');
  const library=path.join(root,'public','cache','owned');

  function read() {
    try {
      const result=JSON.parse(readFileSync(catalog,'utf8'));
      if(result.schema!==1||!Array.isArray(result.assets)||!Array.isArray(result.presets)) throw new Error('Invalid media library');
      return result;
    } catch(error) {
      if(error.code==='ENOENT') return {schema:1,assets:[],presets:[]};
      throw new Error('The saved media library could not be read.');
    }
  }

  function save(data) {
    mkdirSync(storage,{recursive:true});
    const temp=path.join(storage,`owned-media-${randomUUID()}.tmp`);
    try {
      writeFileSync(temp,`${JSON.stringify(data,null,2)}\n`,{encoding:'utf8',flag:'wx',mode:0o600});
      renameSync(temp,catalog);
    } finally {rmSync(temp,{force:true});}
  }

  function snapshot() {
    const {assets,presets}=read();
    return {assets:assets.map(publicAsset),presets};
  }

  async function resolve(id) {
    if(!normalizeMediaId(id)) throw new Error('Choose a file from your studio library.');
    const asset=read().assets.find(candidate=>candidate.id===id);
    if(!asset||!['m4a','mp4','jpg','png'].includes(asset.extension)) throw new Error('That imported file is unavailable.');
    const directory=await realpath(library);
    const file=await realpath(path.join(directory,`${id}.${asset.extension}`)).catch(()=>null);
    if(!file||!inside(directory,file)||(await stat(file)).size!==asset.bytes||await digest(file)!==id) {
      throw new Error('That imported file changed. Import a clean copy before using it.');
    }
    return {...publicAsset(asset),path:file};
  }

  async function importOne(input) {
    const {kind,file}=await localInput(input);
    await mkdir(storage,{recursive:true});
    const work=await mkdtemp(path.join(storage,'owned-media-'));
    try {
      const magic=await signature(file);
      const {output,extension,...metadata}=kind==='photo'?await normalizePhoto(file,magic,work):await normalizeAV(file,kind,magic,work);
      const sha256=await digest(output);
      const bytes=(await stat(output)).size;
      const record={id:sha256,sha256,bytes,extension,kind,...metadata,label:savedLabel(input),
        credit:sourceCredit,license:sourceLicense,provider:'Local import',importedAt:new Date().toISOString()};
      await mkdir(library,{recursive:true});
      if(read().assets.some(asset=>asset.id===sha256)&&await resolve(sha256).catch(()=>null)) return;
      await rename(output,path.join(library,`${sha256}.${extension}`));
      const data=read();
      if(!data.assets.some(asset=>asset.id===sha256)) save({...data,assets:[record,...data.assets]});
    } finally {await rm(work,{recursive:true,force:true});}
  }

  async function importFiles(files) {
    if(!Array.isArray(files)||files.length>12) throw new Error('Choose up to 12 files per import.');
    const rejected=[];
    for(const file of files) {
      try {await importOne(file);}
      catch(error) {
        const message=error.code||/(?:ffmpeg|ffprobe|input file|unable to open)/i.test(error.message)
          ?'The file could not be opened, decoded or copied.' : error.message;
        rejected.push({name:typeof file==='string'?savedLabel(file):'File',message});
      }
    }
    return {...snapshot(),rejected};
  }

  async function savePreset(input={}) {
    const id=input.id??randomUUID();
    if(typeof id!=='string'||!presetIdPattern.test(id)) throw new Error('Choose an existing brand preset.');
    const name=readLabel(input.name,'name');
    const titleText=readLabel(input.titleText,'titleText');
    const accent=input.accent??'#D6AD68';
    const logoId=normalizeMediaId(input.logoId);
    if(!name||typeof accent!=='string'||!colorPattern.test(accent)) throw new Error('Enter a preset name and a six-digit accent color.');
    if(logoId&&(await resolve(logoId)).kind!=='photo') throw new Error('The brand logo must be a photo from the library.');
    const data=read();
    if(input.id&&!data.presets.some(preset=>preset.id===id)) throw new Error('That brand preset is unavailable.');
    const preset={id,name,titleText,accent:accent.toUpperCase(),logoId};
    const presets=input.id?data.presets.map(item=>item.id===id?preset:item):[preset,...data.presets];
    save({...data,presets});
    return snapshot();
  }

  async function resolvePreset(id) {
    if(!id) return null;
    const preset=read().presets.find(item=>item.id===id);
    if(!preset) throw new Error('That brand preset is unavailable.');
    return {...preset,logo:preset.logoId?await resolve(preset.logoId):null};
  }

  async function resolveMix(input={}) {
    const mix=normalizeMixSettings(input);
    const [music,ambience]=await Promise.all([mix.musicAssetId?resolve(mix.musicAssetId):null,mix.ambienceAssetId?resolve(mix.ambienceAssetId):null]);
    for(const asset of [music,ambience]) {
      if(asset&&(asset.kind!=='audio'||!(asset.duration>=2.2))) throw new Error('For a loopable soundtrack, choose an imported recording at least 2.2 seconds long.');
    }
    return {...mix,music,ambience};
  }

  return {snapshot,importFiles,resolve,savePreset,resolvePreset,resolveMix};
}
