import {normalizeCacheUrl} from '../lib/cache-media.mjs';
import {KIDS_STORY} from '../lib/kids-story-mode.mjs';
import {broadcastVisualShots,clipWindow} from './subject-media.mjs';

const cachePath=/^\/cache\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif|mp4|webm|ogv|m4a|wav|flac|mp3|ogg|opus)$/i;
const previewExportPath=/^\/cache\/([\da-f-]{36})\/(draft|variant)-[\da-f-]{36}\.mp4$/i;

export function cachedPreviewPath(value) {
  const normalized=normalizeCacheUrl(value);
  return typeof normalized==='string'&&cachePath.test(normalized)?normalized:null;
}

function cachePlaybackUrl(cached,protocol) {
  // Next's media endpoint can serve new cache entries without rebuilding public files.
  return protocol==='http:'||protocol==='https:'?cached.replace('/cache/','/api/media/'):cached;
}

export function previewPlaybackUrl(value,protocol=globalThis.location?.protocol) {
  const cached=cachedPreviewPath(value);
  return cached?cachePlaybackUrl(cached,protocol):null;
}

export function previewExportUrls(media,projectId,kind,protocol=globalThis.location?.protocol) {
  const source=cachedPreviewPath(media?.url);
  const match=source&&previewExportPath.exec(source);
  if(!match||match[1]!==projectId||match[2]!==kind) return null;
  const subtitlesPath=source.replace(/\.mp4$/,'.srt');
  const subtitles=kind==='variant'&&normalizeCacheUrl(media.subtitlesUrl)===subtitlesPath?
    cachePlaybackUrl(subtitlesPath,protocol):null;
  return {source,video:cachePlaybackUrl(source,protocol),subtitles};
}

export function previewMediaChecks(project,assets) {
  const scenes=assets?.generatedPlan?.scenes;
  const hasScenes=Array.isArray(scenes)&&scenes.length>0;
  if(!project?.subject&&!project?.species) throw new Error('This preview does not have a subject yet.');
  const firstPhoto=assets?.photos?.[0];
  const firstClip=assets?.clips?.find(clip=>clipWindow(clip).seconds>=2);
  let visuals=[firstPhoto,firstClip].filter(Boolean);
  if(project.productionMode===KIDS_STORY) {
    if(!assets?.kidsTimeline?.scenes?.length||!Number.isInteger(assets.kidsTimeline.durationInFrames)||
      assets.kidsTimeline.durationInFrames<1) throw new Error('The Kids Story timeline is unavailable. Rebuild the preview.');
    visuals=[];
  } else if(project.productionMode==='universal_studio') {
    if(!hasScenes) throw new Error('This preview does not have a prepared visual plan. Prepare the project again.');
    const opening=scenes.every(scene=>scene.subjectVisual)?scenes[0].subjectVisual:broadcastVisualShots(project,assets)[0];
    if(opening?.asset) visuals=[opening.asset];
    else if(opening?.graphicsKey&&!assets.requireSceneFiles) visuals=[];
    else throw new Error('The opening scene has no verified local visual. Prepare the project again.');
  } else if(!visuals.length&&!hasScenes) {
    throw new Error('There are no prepared photos or clips to preview. Prepare the project again.');
  }
  const checks=visuals.map(({url})=>({path:cachedPreviewPath(url),kind:'visual'}));
  if(checks.some(check=>!check.path)) throw new Error('A preview visual is outside the local asset cache. Prepare the project again.');
  const audio=cachedPreviewPath(assets?.mixUrl);
  if(!audio) throw new Error('The prepared soundtrack is unavailable. Prepare the project again.');
  return [...checks,{path:audio,kind:'soundtrack'}];
}

export async function inspectPreviewMedia(checks,{signal,fetcher=fetch,protocol}={}) {
  const results=await Promise.all(checks.map(async({path,kind})=>{
    try {
      const response=await fetcher(previewPlaybackUrl(path,protocol),{method:'HEAD',cache:'no-store',signal});
      const type=response.headers.get('Content-Type')||'';
      const validType=kind==='soundtrack'?type.startsWith('audio/'):kind==='mp4'?/^video\/mp4(?:;|$)/i.test(type):/^(image|video)\//.test(type);
      const playable=response.ok&&validType&&Number(response.headers.get('Content-Length'))>0;
      return playable?null:{kind,status:response.status,typeValid:validType};
    } catch(error) {
      if(signal?.aborted) throw error;
      return {kind,status:'unavailable'};
    }
  }));
  return results.find(Boolean)??null;
}
