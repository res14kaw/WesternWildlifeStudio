import {
  cartoonProviderCredentials,checkProviderVault,createProject,enhance,importOwnedMedia,projectAction,projectDownload,refreshYoutubeUpload,
  saveBrandPreset,savePostingCalendar,startYoutubeUpload,studioSnapshot,trends,updateSettings,vaultSnapshot,
} from './studio.mjs';
import {cancelCartoonJob,cartoonJobFile,cartoonJobStatus,cartoonRecentJob,startCartoonJob} from './cartoon-jobs.mjs';
import {beginYoutubeOAuth,importYoutubeClient,youtubeStatus} from './youtube.mjs';
import {watchForYoutubeDesktopExport,youtubeSetupStatus} from './youtube-setup.mjs';

export class StudioRouteError extends Error {
  constructor(message,status=400) {
    super(message);
    this.status=status;
  }
}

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
      if(desktop&&route==='cartoon/recent') return cartoonRecentJob();
    }
    if(method==='POST') {
      if(!input||typeof input!=='object'||Array.isArray(input)) throw new StudioRouteError('Expected a Studio request object.');
      if(route==='projects') return createProject(offline?{...input,offline:true}:input);
      if(route==='settings') return updateSettings(input);
      if(desktop&&route==='cartoon/start') return startCartoonJob(input,cartoonProviderCredentials());
      if(desktop&&route==='cartoon/status') return cartoonJobStatus(input.jobId);
      if(desktop&&route==='cartoon/cancel') return cancelCartoonJob(input.jobId);
      if(desktop&&route==='owned-media/import') return importOwnedMedia(input.files);
      if(desktop&&route==='owned-media/preset') return saveBrandPreset(input);
      if(route==='calendar') return savePostingCalendar(input);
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
