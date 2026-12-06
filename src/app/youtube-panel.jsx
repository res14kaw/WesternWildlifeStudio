'use client';

import {useEffect,useState} from 'react';
import {ArrowUpRight,CloudUpload,Link2} from 'lucide-react';
import {hasCompleteFinalReview} from '../lib/final-review.mjs';

const cloud='https://console.cloud.google.com/apis/library/youtube.googleapis.com';
const credentials='https://console.cloud.google.com/apis/credentials';
const visibilityLabels={private:'Private',unlisted:'Unlisted',public:'Public',scheduled:'Scheduled'};

export function YoutubeReceiptBadge({receipt}) {
  if(!receipt?.visibilityConfirmed||!Object.hasOwn(visibilityLabels,receipt.visibility)) return null;
  return <span className="youtube-status-badge" data-visibility={receipt.visibility}>{visibilityLabels[receipt.visibility]}</span>;
}

export function ChannelBadge({connection,onOpen}) {
  const channel=connection?.channel;
  return <button type="button" className="subbutton channel-badge" onClick={onOpen}>
    {channel?.avatarUrl?<img src={channel.avatarUrl} width="20" height="20" alt=""/>:<Link2 size={15} aria-hidden="true"/>}
    <span>{channel?.title || 'Connect YouTube'}</span>
    {channel?.subscriberCount!=null && <small>{Number(channel.subscriberCount).toLocaleString()} subscribers</small>}
  </button>;
}

export function YoutubeSetup({api,connection,onChange}) {
  const [busy,setBusy]=useState(false);
  const [auth,setAuth]=useState(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const update=()=>{void api('youtube/status').then(onChange).catch(()=>{});};
    window.addEventListener('focus',update);
    const timer=connection?.setupWatch==='watching'?setInterval(update,2400):null;
    return ()=>{window.removeEventListener('focus',update);if(timer) clearInterval(timer);};
  },[api,onChange,connection?.setupWatch]);
  async function run(work){
    setBusy(true);setError('');
    try{await work();}
    catch(failure){setError(failure.message);}
    finally{setBusy(false);}
  }
  function importClient(event){
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file) return;
    void run(async()=>{
      if(file.size>32000) throw new Error('Choose the Google Desktop OAuth JSON file.');
      const document=JSON.parse(await file.text());
      onChange(await api('youtube/client',{document}));
      setAuth(null);
    });
  }
  return <fieldset className="provider-group">
    <legend>YouTube connection</legend>
    <div className="provider">
      <p>{connection?.connected ? 'Connected to '+connection.channel.title : 'Connect the Google account that manages Wild Calls of North America.'}</p>
      <div className="youtube-actions">
        <a className="text-button" href={cloud} target="_blank" rel="noreferrer">Enable YouTube Data API <ArrowUpRight size={13}/></a>
        <a className="text-button" href={credentials} target="_blank" rel="noreferrer">Google Cloud credentials <ArrowUpRight size={13}/></a>
      </div>
      {!connection?.configured && <button type="button" className="subbutton" disabled={busy || connection?.setupWatch==='watching'}
        onClick={()=>void run(async()=>{onChange(await api('youtube/watch-downloads',{}));})}>
        {connection?.setupWatch==='watching'?'Watching for Google Desktop OAuth download':'Watch Downloads for OAuth export'}
      </button>}
      {connection?.setupWatch==='select-file' && <p>Choose the intended Desktop OAuth JSON below.</p>}
      <label className="youtube-field">Choose Google Desktop OAuth JSON
        <input type="file" accept=".json,application/json" onChange={importClient} disabled={busy}/>
      </label>
      {connection?.configured && !connection.connected && <button type="button" className="subbutton" disabled={busy}
        onClick={()=>void run(async()=>{setAuth(await api('youtube/connect',{}));})}>Prepare Google sign-in</button>}
      {auth && !connection?.connected && <a className="button-primary youtube-auth" href={auth.authorizationUrl} target="_blank" rel="noreferrer">
        Sign in to Google <ArrowUpRight size={14}/></a>}
      {connection?.configured && <button type="button" className="text-button" disabled={busy}
        onClick={()=>void run(async()=>{onChange(await api('youtube/status',{}));})}>Verify connection</button>}
      {(error || connection?.issue) && <p role="alert" className="job-error">{error || connection.issue}</p>}
    </div>
  </fieldset>;
}

export function UploadPanel({api,project,connection,onConnect,onQueued}) {
  const [visibility,setVisibility]=useState('');
  const [publishAt,setPublishAt]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const [madeForKids,setMadeForKids]=useState(project.youtubeUpload?.madeForKids ?? false);
  const [synthetic,setSynthetic]=useState(project.youtubeUpload?.synthetic ?? false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const upload=project.youtubeUpload;
  const receipt=upload?.receipt;
  const saved=receipt?.visibilityConfirmed&&Object.hasOwn(visibilityLabels,receipt.visibility);
  const draftMatches=!receipt?.videoId||receipt.sha256===project.export?.sha256;
  const exactExport=project.status==='finished'&&Boolean(project.export?.sha256);
  const active=busy || upload?.state==='uploading';
  const savedPrivate=saved&&receipt.visibility==='private';
  const finalReviewed=hasCompleteFinalReview(project);
  const canRelease=savedPrivate&&draftMatches&&exactExport&&!receipt.pendingProcessing&&!receipt.thumbnailIssue&&receipt.thumbnailSaved;
  const canFinishPrivate=savedPrivate&&draftMatches&&exactExport&&!receipt.pendingProcessing&&!receipt.thumbnailIssue&&!receipt.thumbnailSaved;
  const busyLabel=upload?.phase==='processing'?'YouTube is processing the video':upload?.phase==='transfer'?'Uploading to YouTube':'Working with YouTube…';
  const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const issue=error||receipt?.thumbnailIssue||receipt?.releaseIssue||(upload?.state==='failed'?upload.message:'');

  async function run(action){
    setBusy(true);setError('');
    try{
      await action();
      await onQueued();
    }catch(failure){setError(failure.message);}
    finally{setBusy(false);}
  }

  async function submit(event){
    event.preventDefault();
    const next=canRelease?visibility:'private';
    if(active||!exactExport||(!next)||(receipt?.videoId&&!canFinishPrivate&&!canRelease)||
      (next!=='private'&&(!canRelease||!finalReviewed||!reviewed))) return;
    try{
      const date=next==='scheduled' ? new Date(publishAt) : null;
      if(date && (!Number.isFinite(date.getTime()) || date.getTime()<=Date.now())) throw new Error('Choose a future publish time.');
      await run(()=>api('projects/'+project.id+'/youtube',{visibility:next,publishAt:date?.toISOString() ?? null,
        sha256:project.export.sha256,reviewed,
        selfDeclaredMadeForKids:receipt?.videoId?(upload.madeForKids ?? madeForKids):madeForKids,
        containsSyntheticMedia:receipt?.videoId?(upload.synthetic ?? synthetic):synthetic}));
    }catch(failure){setError(failure.message);}
  }

  async function copyId(){
    try {await navigator.clipboard.writeText(receipt.videoId);setCopied(true);}
    catch{setError('Copy the displayed video ID manually.');}
  }

  return <section className="upload-panel" aria-label="YouTube publishing">
    <div className="field-head"><h3>YouTube</h3><YoutubeReceiptBadge receipt={receipt}/></div>
    {connection?.connected && connection.channel?.title && <p className="muted hint">{connection.channel.title}</p>}
    {receipt?.videoId && <div className="youtube-receipt">
      {!saved && <p className="muted hint">Visibility is awaiting confirmation from YouTube.</p>}
      {receipt.pendingProcessing && <p className="muted hint">YouTube is processing this video.</p>}
      {saved && receipt.visibility==='scheduled' && receipt.publishAt && <p>Publishes {new Date(receipt.publishAt).toLocaleString()} ({timeZone})</p>}
      {!draftMatches && <p className="muted hint">This receipt belongs to an earlier export. Open the existing video in Studio.</p>}
      <p className="muted hint">Video ID <code>{receipt.videoId}</code></p>
      <div className="youtube-actions">
        {receipt.url && saved && !receipt.pendingProcessing && <a className="text-button" href={receipt.url} target="_blank" rel="noreferrer">{savedPrivate||receipt.visibility==='scheduled'?'Watch signed in':'Watch on YouTube'} <ArrowUpRight size={13}/></a>}
        {receipt.studioUrl && <a className="text-button" href={receipt.studioUrl} target="_blank" rel="noreferrer">Open YouTube Studio <ArrowUpRight size={13}/></a>}
        <button className="text-button" type="button" onClick={copyId}>{copied?'Copied':'Copy video ID'}</button>
        {connection?.connected && <button className="text-button" type="button" disabled={active}
          onClick={()=>void run(()=>api('projects/'+project.id+'/youtube/refresh',{}))}>Refresh YouTube status</button>}
      </div>
    </div>}
    {!connection?.connected && <button type="button" className="subbutton" onClick={onConnect}>{connection?.configured?'Reconnect YouTube':'Connect YouTube'}</button>}
    {!exactExport&&!receipt?.videoId&&connection?.connected && <p className="muted hint">Render the final video in Review to prepare it for upload.</p>}
    {connection?.connected && (!receipt?.videoId||canFinishPrivate||canRelease) && <form onSubmit={submit}>
      {canRelease ? <>
        {!finalReviewed&&<p className="muted hint">Complete the exact MP4 checklist in Review to enable release.</p>}
        <label className="youtube-field">Release visibility
          <select value={visibility} onChange={event=>{setVisibility(event.target.value);setReviewed(false);}} disabled={active} required>
            <option value="" disabled>Choose a release option</option>
            <option value="unlisted">Unlisted</option>
            <option value="public">Public</option>
            <option value="scheduled">Scheduled</option>
          </select>
        </label>
        {visibility==='scheduled' && <label className="youtube-field">Publish time ({timeZone})
          <input type="datetime-local" value={publishAt} onChange={event=>setPublishAt(event.target.value)} disabled={active} required/>
        </label>}
        {visibility && <label className="terms-check">
          <input type="checkbox" checked={reviewed} onChange={event=>setReviewed(event.target.checked)} disabled={active}/>
          <span>I checked this staged video for copyright issues in YouTube Studio.</span>
        </label>}
      </> : !receipt?.videoId && <>
        <label className="terms-check"><input type="checkbox" checked={madeForKids} disabled={active} onChange={event=>setMadeForKids(event.target.checked)}/>Made for kids</label>
        <label className="terms-check"><input type="checkbox" checked={synthetic} disabled={active} onChange={event=>setSynthetic(event.target.checked)}/>Disclose realistic altered or synthetic content</label>
      </>}
      <button className="button-primary render-button" disabled={active||!exactExport||(canRelease&&(!visibility||!finalReviewed||!reviewed))}>
        <CloudUpload size={17} aria-hidden="true"/><span>{active?busyLabel:canFinishPrivate?'Finish private setup':canRelease?(visibility==='scheduled'?'Schedule video':visibility==='public'?'Publish video':'Save visibility'):'Upload privately to YouTube'}</span>
      </button>
    </form>}
    <div className="youtube-progress" role="status">
      {active && <p className="muted hint">{busy&&!upload?.phase?'Checking YouTube…':busyLabel}</p>}
      {upload?.state==='uploading'&&upload.phase==='transfer'&&Number.isFinite(upload.percent)&&
        <progress aria-label="YouTube upload progress" value={upload.percent} max={100}/>}
      {!active&&!issue&&!saved&&upload?.message&&<p className="muted hint">{upload.message}</p>}
    </div>
    {issue && <p className="job-error" role="alert">{issue}</p>}
  </section>;
}

