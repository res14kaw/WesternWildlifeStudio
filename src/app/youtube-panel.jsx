'use client';

import {useEffect,useState} from 'react';
import {ArrowUpRight,CloudUpload,Link2} from 'lucide-react';

const cloud='https://console.cloud.google.com/apis/library/youtube.googleapis.com';
const credentials='https://console.cloud.google.com/apis/credentials';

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
    <legend>Quiet Interval YouTube</legend>
    <div className="provider">
      <p>{connection?.connected ? 'Connected to '+connection.channel.title : 'Connect the Google account that manages Quiet Interval.'}</p>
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
  const [visibility,setVisibility]=useState('private');
  const [publishAt,setPublishAt]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const [madeForKids,setMadeForKids]=useState(project.youtubeUpload?.madeForKids ?? false);
  const [synthetic,setSynthetic]=useState(project.youtubeUpload?.synthetic ?? false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const upload=project.youtubeUpload;
  const receipt=upload?.receipt;
  const active=busy || upload?.state==='uploading';
  const canRelease=receipt?.visibility==='private' && receipt?.visibilityConfirmed && !receipt.pendingProcessing &&
    !receipt.thumbnailIssue && receipt.thumbnailSaved && receipt.sha256===project.export?.sha256;

  async function submit(event){
    event.preventDefault();
    setBusy(true);setError('');
    try{
      const date=visibility==='scheduled' ? new Date(publishAt) : null;
      if(date && (!Number.isFinite(date.getTime()) || date.getTime()<=Date.now())) throw new Error('Choose a future publish time.');
      await api('projects/'+project.id+'/youtube',{visibility,publishAt:date?.toISOString() ?? null,
        sha256:project.export.sha256,reviewed,selfDeclaredMadeForKids:madeForKids,containsSyntheticMedia:synthetic});
      await onQueued();
    }catch(failure){setError(failure.message);}
    finally{setBusy(false);}
  }

  return <section className="upload-panel" aria-label="Direct YouTube upload">
    <div className="field-head"><h3>YouTube upload</h3></div>
    {!connection?.connected ? <button type="button" className="subbutton" onClick={onConnect}>Connect Quiet Interval</button> :
    <form onSubmit={submit}>
      <label className="youtube-field">Visibility
        <select value={visibility} onChange={event=>setVisibility(event.target.value)} disabled={active}>
          <option value="private">Private</option>
          <option value="unlisted" disabled={!canRelease}>Unlisted</option>
          <option value="public" disabled={!canRelease}>Public</option>
          <option value="scheduled" disabled={!canRelease}>Scheduled</option>
        </select>
      </label>
      {visibility==='scheduled' && <label className="youtube-field">Local publish time
        <input type="datetime-local" value={publishAt} onChange={event=>setPublishAt(event.target.value)} disabled={active} required/>
      </label>}
      <label className="terms-check"><input type="checkbox" checked={madeForKids} disabled={active || Boolean(receipt?.videoId)} onChange={event=>setMadeForKids(event.target.checked)}/>Made for kids</label>
      <label className="terms-check"><input type="checkbox" checked={synthetic} disabled={active || Boolean(receipt?.videoId)} onChange={event=>setSynthetic(event.target.checked)}/>Disclose realistic altered or synthetic content</label>
      {visibility!=='private' && <label className="terms-check">
        <input type="checkbox" checked={reviewed} onChange={event=>setReviewed(event.target.checked)} disabled={active}/>
        <span>I reviewed the exact video and audio, confirmed source rights, and checked for copyright issues in YouTube Studio.</span>
      </label>}
      <button className="button-primary render-button" disabled={active || (visibility!=='private' && (!canRelease || !reviewed))}>
        <CloudUpload size={17} aria-hidden="true"/><span>{active?'Working with YouTube…':visibility==='private'?(receipt?'Check Private upload':'Upload privately to YouTube'):'Save YouTube visibility'}</span>
      </button>
    </form>}
    {upload?.message && <p aria-live="polite" className="muted hint">{upload.message}</p>}
    {receipt && <div className="youtube-actions">
      {receipt.studioUrl && <a className="text-button" href={receipt.studioUrl} target="_blank" rel="noreferrer">Review in Studio <ArrowUpRight size={13}/></a>}
      {receipt.url && receipt.visibilityConfirmed && ['public','unlisted'].includes(receipt.visibility) &&
        <a className="text-button" href={receipt.url} target="_blank" rel="noreferrer">Watch on YouTube <ArrowUpRight size={13}/></a>}
      {receipt.publishAt && receipt.visibilityConfirmed && <span>{new Date(receipt.publishAt).toLocaleString()}</span>}
    </div>}
    {(error||receipt?.thumbnailIssue||receipt?.releaseIssue) && <p className="job-error" role="alert">{error||receipt.thumbnailIssue||receipt.releaseIssue}</p>}
  </section>;
}

