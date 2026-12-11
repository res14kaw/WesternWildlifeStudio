import {
  cartoonProviderCredentials,checkProviderVault,createProject,enhance,importOwnedMedia,projectAction,projectDownload,refreshYoutubeUpload,
  saveBrandPreset,savePostingCalendar,sitcomBackdrop,sitcomDirect,sitcomPaintedBackground,sitcomRender,sitcomShowrunner,sitcomSynthesize,sitcomThumbnail,sitcomVoiceCatalogue,startYoutubeUpload,stripHeavyMediaForDirector,studioSnapshot,trends,updateSettings,vaultSnapshot,
} from './studio.mjs';
import {cancelCartoonJob,cartoonJobFile,cartoonJobStatus,cartoonRecentJob,startCartoonJob} from './cartoon-jobs.mjs';
import {beginYoutubeOAuth,importYoutubeClient,youtubeStatus} from './youtube.mjs';
import {watchForYoutubeDesktopExport,youtubeSetupStatus} from './youtube-setup.mjs';
import {KOKORO_VOICES,localNarrationRuntime,synthesizeKokoroLines} from './universal-audio.mjs';
import {openOutputFolder} from './renderer.mjs';

export class StudioRouteError extends Error {
  constructor(message,status=400) {
    super(message);
    this.status=status;
  }
}

// Request-size guard (mirrored in desktop/main.mjs at the IPC boundary):
// every Studio request gets at least a 25 MB budget, and the media-heavy
// sitcom render/thumbnail routes keep their larger 64 MB budget, so a
// payload carrying base64 cast sprites or painted backdrops never fails
// with "The Studio request is too large." The text-only AI Director is
// stripped of sprite/backdrop base64 below before this guard is measured.
export const STUDIO_REQUEST_MAX_BYTES=25*1024*1024;
export const SITCOM_MEDIA_REQUEST_MAX_BYTES=64*1024*1024;
export function studioRequestSizeLimit(route) {
  return route==='sitcom/render'||route==='sitcom/thumbnail'?SITCOM_MEDIA_REQUEST_MAX_BYTES:STUDIO_REQUEST_MAX_BYTES;
}

// Worker-timeout budget (mirrored in desktop/main.mjs requestWorker, where
// "The Studio worker timed out before completing this request." is thrown):
// render/video jobs — above all 'sitcom/render' — get 30 minutes
// (1800000 ms) so a full 6-minute (360s) 1080p Remotion render always
// completes; every other Studio request keeps the 120s (120000 ms) budget.
export const STUDIO_REQUEST_TIMEOUT_MS=120_000;
export const STUDIO_RENDER_TIMEOUT_MS=1_800_000;
export function studioRequestTimeoutMs(route) {
  if(route==='sitcom/render'||route==='sitcom/thumbnail'||route==='owned-media/import') return STUDIO_RENDER_TIMEOUT_MS;
  if(/^projects\/[^/]+\/(render|resume-render|reprepare)$/.test(String(route??''))) return STUDIO_RENDER_TIMEOUT_MS;
  return STUDIO_REQUEST_TIMEOUT_MS;
}
export {stripHeavyMediaForDirector};

export function createStudioRequests({offline=false,desktop=false,startConnection=beginYoutubeOAuth}={}) {
  const unavailable=()=>{throw new StudioRouteError('This action needs an internet connection.');};
  const connectionStatus=async(refresh=false)=>({
    ...await youtubeStatus({refresh:refresh&&!offline}),...youtubeSetupStatus(),
  });
  return async function studioRequest(method,route,input) {
    if(typeof route!=='string'||route.length>200) throw new StudioRouteError('Invalid Studio endpoint.');
    const segments=route.split('/');
    const project=segments[0]==='projects'&&segments[1];
    if(method==='file') {
      if(project&&segments[2]==='playback'&&segments.length===3) return {file:await projectDownload(project,'video',input?.sha),playback:true};
      if(project&&segments[2]==='download'&&segments.length===4) return {file:await projectDownload(project,segments[3],input?.sha)};
      if(desktop&&route==='cartoon/file') return cartoonJobFile(input?.jobId);
    }
    if(method==='GET') {
      if(route==='health') return {app:'Western Wildlife Studio',status:'ready',...(desktop?{desktop,offline,workspace:process.cwd()}:{})};
      if(route==='studio') return studioSnapshot();
      if(route==='vault') return vaultSnapshot();
      if(route==='trends') return trends();
      if(route==='youtube/status') return connectionStatus();
      if(route==='kokoro/voices') return {voices:KOKORO_VOICES,onnxRuntimeAvailable:Boolean(localNarrationRuntime())};
      if(route==='sitcom/voices') return {...sitcomVoiceCatalogue(),kokoroVoices:KOKORO_VOICES};
      if(desktop&&route==='cartoon/recent') return cartoonRecentJob();
    }
    if(method==='POST') {
      if(!input||typeof input!=='object'||Array.isArray(input)) throw new StudioRouteError('Expected a Studio request object.');
      // The AI Director is text-only: drop heavy base64 sprite/backdrop
      // strings from its context BEFORE sizing/dispatch so its payload
      // stays tiny however much art the project carries.
      if(route==='sitcom/direct') input=stripHeavyMediaForDirector(input);
      let serialized;
      try {serialized=JSON.stringify(input);}
      catch {throw new StudioRouteError('The Studio request contains data that cannot be sent as JSON.');}
      if(serialized.length>studioRequestSizeLimit(route)) {
        throw new StudioRouteError('The Studio request is too large. Save fewer storyboard edits at once.',413);
      }
      if(route==='projects') return createProject(offline?{...input,offline:true}:input);
      if(route==='settings') return updateSettings(input);
      if(desktop&&route==='cartoon/start') return startCartoonJob(input,cartoonProviderCredentials());
      if(desktop&&route==='cartoon/status') return cartoonJobStatus(input.jobId);
      if(desktop&&route==='cartoon/cancel') return cancelCartoonJob(input.jobId);
      if(desktop&&route==='owned-media/import') return importOwnedMedia(input.files);
      if(desktop&&route==='owned-media/preset') return saveBrandPreset(input);
      if(route==='calendar') return savePostingCalendar(input);
      if(route==='kokoro/synthesize') return synthesizeKokoroLines(input.lines,{rate:input.rate??0});
      if(route==='sitcom/direct') return sitcomDirect({...input,offline});
      if(route==='sitcom/showrunner') return sitcomShowrunner(input);
      if(route==='sitcom/synthesize') return sitcomSynthesize(input);
      if(route==='sitcom/backdrop') return sitcomBackdrop(input);
      if(route==='sitcom/painted-background') return sitcomPaintedBackground(input);
      if(route==='sitcom/scene-painted-background') return sitcomPaintedBackground(input);
      if(route==='sitcom/render') return sitcomRender(input);
      if(route==='sitcom/thumbnail') return sitcomThumbnail(input);
      if(route==='sitcom/open-output') {
        await openOutputFolder({video:input?.video});
        return {opened:true};
      }
      if(route==='trends') return trends(!offline);
      if(route==='enhance') return offline?unavailable():enhance(input.prompt,input.provider);
      if(route==='vault/check') return offline?unavailable():checkProviderVault();
      if(route==='youtube/client') return offline?unavailable():importYoutubeClient(input.document);
      if(route==='youtube/connect') return offline?unavailable():startConnection();
      if(route==='youtube/watch-downloads') {
        if(offline) return unavailable();
        return {...await watchForYoutubeDesktopExport({startConnection}),...await youtubeStatus()};
      }
      if(route==='youtube/status') return connectionStatus(true);
      if(project&&segments[2]==='youtube') {
        if(segments[3]==='refresh'&&segments.length===4) return offline?unavailable():refreshYoutubeUpload(project);
        if(segments.length===3) return offline?unavailable():startYoutubeUpload(project,input);
      }
      if(project&&segments.length===3) {
        if(offline&&segments[2]==='retry-upload') return unavailable();
        const request=offline&&['retry','reprepare','render','resume-render'].includes(segments[2])?{...input,localOnly:true}:input;
        return projectAction(project,segments[2],request);
      }
    }
    throw new StudioRouteError('Unknown Studio endpoint.',404);
  };
}
