'use client';

import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {
  Activity,ArrowDown,ArrowDownToLine,ArrowRight,ArrowUp,ArrowUpRight,AudioLines,Bird,Check,ChevronRight,CircleAlert,Clapperboard,Clock3,Copy,FileText,Film,
  FolderOpen,Image as ImageIcon,Layers3,ListVideo,MapPin,Plus,RefreshCw,SlidersHorizontal,Sparkles,Trees,TrendingUp,Wind,X,
} from 'lucide-react';
import {WILDLIFE_COPYRIGHT,formatClock,nextWildlifeEpisode,projectSubject,enhancementPrompt,wildlifeEpisodePrompt} from '../lib/wildlife.mjs';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {KIDS_STORY,isKidsStoryRequest} from '../lib/kids-story-mode.mjs';
import {maximumVideoBriefLength} from '../lib/video-brief.mjs';
import {ChannelBadge,UploadPanel,YoutubeReceiptBadge,YoutubeSetup} from './youtube-panel.jsx';
import FinalReview from './final-review.jsx';
import PostingCalendar from './posting-calendar.jsx';
import SourcePreview from './source-preview.jsx';
import PhoneAccess from './phone-access.jsx';
import StoryboardEditor from './storyboard-editor.jsx';
import {OwnedAssets,ProjectMix} from './owned-assets.jsx';
import DiagnosticsPanel,{reportUiFailure} from './diagnostics-panel.jsx';
import {inspectPreviewMedia,previewExportUrls,previewPlaybackUrl} from '../video/preview-media.mjs';
import {GROWTH_STORAGE_KEY,clusterForTopic,pairedLongPromptFor,recommendNextVideo,sanitizeGrowthHistory,summarizeChannel,topicFromProject} from '../lib/channel-strategist.mjs';

const Preview = lazy(()=>import('../video/PlayerPreview.jsx'));
const activeStatuses = new Set(['queued','preparing','rendering','swapping']);
const jobLabels = {ready:'Ready to review',finished:'Rendered',failed:'Needs attention',interrupted:'Interrupted',queued:'Queued',preparing:'Preparing',rendering:'Rendering',swapping:'Updating'};
const workspaceViews = [['queue','All projects',ListVideo],['vault','Asset vault',FolderOpen],['trends','Trends',Activity],['brand','Brand kit',Layers3]];
const screens = [['projects','Projects',ListVideo],['create','Create',Plus],['cartoons','Cartoon Studio',Film],['publish','Publishing',Clapperboard]];
const steps = [['create','Create'],['review','Review'],['publish','Publish']];
const formats = [['auto','From prompt','Choose based on your brief'],['short','Short','9:16 · 30–58 sec'],['long','Full video','16:9 · 8–20 min · mid-roll deep-dive']];
const maxStoryboardImages=12;
const minStoryboardImages=3;
const providerGroups = [
  {title:'Wildlife media', entries:[
    ['pexels','Pexels','https://www.pexels.com/api/','Photo and footage search. New key issuance is currently paused.'],
    ['pixabay','Pixabay','https://pixabay.com/api/docs/','Photo and footage search.'],
    ['xenoCanto','Xeno-canto','https://xeno-canto.org/account','Version 3 field-recording search.'],
    ['freesound','Freesound','https://freesound.org/apiv2/apply','Commercial use of the API needs separate permission.'],
    ['jamendo','Jamendo','https://devportal.jamendo.com/','Music discovery with commercial API permission.'],
  ]},
  {title:'Prompt enhancement', entries:[
    ['groq','Groq','https://console.groq.com/keys','Optional inference within the provider’s free allowance.'],
    ['gemini','Google Gemini','https://aistudio.google.com/app/apikey','Use a project with free-tier access.'],
    ['openRouter','OpenRouter','https://openrouter.ai/keys','Free model routing.'],
    ['pollinations','Pollinations','https://enter.pollinations.ai/keys','Optional keyed access, subject to the provider’s balance and limits.'],
    ['openAI','OpenAI','https://platform.openai.com/api-keys','Optional metered API, separate from ChatGPT.'],
  ]},
  {title:'Public YouTube research', entries:[
    ['youtube','YouTube Data API','https://developers.google.com/youtube/data/guides/authentication','Adds public search and statistics within your project quota.'],
  ]},
];
const trendLabels = {baseline:'Editorial baseline',recent:'Recent snapshot',stale:'Past snapshot',unavailable:'Data unavailable'};
const packageFiles = [['video','video.mp4'],['title','title.txt'],['description','description.txt'],['tags','tags.txt'],['thumbnail','thumbnail.png'],['subtitles','subtitles.srt'],['review','YouTube metadata and credits.md']];
const vibeLabels = {ambient:'Ambient soundscape',asmr:'Ambient soundscape',dramatic:'Dramatic documentary',documentary:'Mini documentary','mini-documentary':'Mini documentary','fast-fact':'Fast facts','fast-fact-viral':'Fast facts',relaxing:'Relaxation',relaxation:'Relaxation'};
const narrationProviders={kokoro:'Local neural voice', 'edge-tts':'Online neural voice','windows-sapi':'Windows system voice',
  'macos-say':'macOS system voice','espeak-ng':'eSpeak NG','owner-recording':'Imported narration'};

async function api(path, body) {
  if (window.studio?.request) return window.studio.request(path,body);
  const response = await fetch('/api/' + path, body === undefined ? {cache:'no-store'} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The studio request failed.');
  return data;
}

function Mark({large = false}) {
  return <span className={'mark' + (large ? ' mark-large' : '')} aria-hidden="true">
    <svg viewBox="0 0 40 40" fill="none">
      <path d="m6 25 9-12 5 7 5-10 9 15" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round"/>
      <path d="M6 30h7l2-4 3 7 4-9 3 6h9" stroke="var(--warm)" strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round"/>
    </svg>
  </span>;
}

function Settings({snapshot, connection, onConnection, onClose, onSaved}) {
  const dialog = useRef(null);
  const [inputs,setInputs] = useState({});
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const settings = snapshot.settings || {};
  const [vault,setVault]=useState(null);
  const [checking,setChecking]=useState(false);
  useEffect(()=>{void api('vault').then(setVault).catch(failure=>setError(failure.message));},[]);
  async function checkKeys(){
    setChecking(true);setError('');
    try{setVault(await api('vault/check',{}));}
    catch(failure){setError(failure.message);}
    finally{setChecking(false);}
  }
  const healthById=new Map((vault?.health?.providers ?? []).map(item=>[item.id,item]));
  const sourceNames={saved:'Saved in studio',environment:'Windows environment','project-env':'Project .env'};
  const healthLabels={ready:'Ready',connected:'Connected','key-needed':'Optional key','permission-needed':'Permission needed',
    invalid:'Check key',limited:'Rate limited',unavailable:'Unavailable'};

  useEffect(()=>{
    const drawer = dialog.current;
    const opener = document.activeElement;
    drawer.showModal();
    return ()=>{drawer.close();opener?.focus();};
  },[]);

  function update(id,value) {setInputs(current=>({...current,[id]:value}));}

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {await api('settings',inputs);onSaved();}
    catch (failure) {setError(failure.message);}
    finally {setSaving(false);}
  }

  return <dialog className="preferences" ref={dialog} aria-labelledby="settings-heading" onCancel={event=>{event.preventDefault();onClose();}}
    onClick={event=>{if (event.target===event.currentTarget) onClose();}}>
    <form className="settings-drawer" onSubmit={save}>
      <header className="section-head drawer-heading"><div><h2 id="settings-heading">Studio settings</h2></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings" autoFocus><X size={21}/></button>
      </header>
      <div className="preferences-body">
        {typeof window!=='undefined'&&window.studio?.request&&<PhoneAccess api={api}/>}
        <div className="default-engines">
          <h3>Available without keys</h3>
          <p>Local prompt parsing, Remotion rendering, and public sources such as Wikimedia Commons, iNaturalist, and Internet Archive.</p>
          <p>The vault checks named environment variables and this project’s .env. It displays key sources and health.</p>
          <button type="button" className="subbutton" disabled={checking} onClick={()=>void checkKeys()}>{checking?'Checking providers…':'Auto-locate & test keys'}</button>
          {vault?.providers && <div className="vault-health">{vault.providers.filter(item=>item.tier==='zero-key').map(item=>{
            const health=healthById.get(item.id);
            return <span key={item.id} className="provider-health" data-health={health?.status}>{item.label} · {healthLabels[health?.status] ?? 'Available to check'}</span>;
          })}</div>}
        </div>
        <YoutubeSetup api={api} connection={connection} onChange={onConnection}/>
        {providerGroups.map(group=><fieldset key={group.title} className="provider-group">
          <legend>{group.title}</legend>
          {group.entries.map(([id,label,href,note])=>{
            const removePending = Boolean(settings.sources?.[id]==='saved' && inputs[id]==='');
            const source=sourceNames[vault?.settings?.sources?.[id] || settings.sources?.[id]];
            const health=healthById.get(id);
            const flag=id==='freesound'?'freesoundCommercial':id==='jamendo'?'jamendoCommercial':null;
            return <div key={id} className="provider">
              <div className="provider-head">
                <label htmlFor={'provider-' + id}>{label}</label>
                {removePending ? <small className="remove-pending">Removal pending</small> : source && <small>{source}</small>}
                {health && <small className="provider-health" data-health={health.status} title={health.detail}>{healthLabels[health.status]}</small>}
                <a href={href} target="_blank" rel="noreferrer" className="provider-link" aria-label={'Get a ' + label + ' API key'}>
                  Setup <ArrowUpRight size={13} aria-hidden="true"/>
                </a>
              </div>
              <div className="provider-input">
                <input id={'provider-' + id} type="password" autoComplete="off" maxLength={400} spellCheck={false} aria-describedby={'provider-note-' + id}
                  placeholder={settings[id] ? 'Paste a replacement key' : 'Optional API key'} value={inputs[id] ?? ''} onChange={event=>{
                    if (event.target.value || inputs[id] === '') update(id,event.target.value);
                    else setInputs(current=>{const next={...current};delete next[id];return next;});
                  }}/>
                <button type="button" className="subbutton" aria-label={'Remove ' + label + ' key'} disabled={settings.sources?.[id]!=='saved' && !inputs[id]} onClick={()=>update(id,'')}>Clear</button>
              </div>
              <p id={'provider-note-' + id}>{note}</p>
              {flag && <label className="terms-check">
                <input type="checkbox" checked={inputs[flag] ?? settings[flag] ?? false} onChange={event=>update(flag,event.target.checked)}/>
                <span>My {label} API agreement permits commercial use.</span>
              </label>}
            </div>;
          })}
        </fieldset>)}
      </div>
      <footer className="drawer-footer">
        {error && <p className="job-error" role="alert">{error}</p>}
        <button type="button" className="subbutton" onClick={onClose}>Cancel</button>
        <button className="button-primary" disabled={saving || !Object.keys(inputs).length}>{saving ? 'Saving…' : 'Save settings'}</button>
      </footer>
    </form>
  </dialog>;
}

function TrendPanel({trend,loading,error,onRefresh,hasKey,onSettings}) {
  const status = trend?.status || (loading ? 'loading' : 'unavailable');
  const checked = trend?.checkedAt ? new Date(trend.checkedAt) : null;
  return <div className="trend-panel">
    <div className="trend-block-head">
      <h3>Discovery evidence</h3>
      <span className={'trend-tag ' + status}>{trendLabels[status] || 'Checking…'}</span>
    </div>
    {trend?.source && <p className="trend-source">{trend.source}</p>}
    {checked && !Number.isNaN(checked.getTime()) && <time dateTime={trend.checkedAt}>Checked {checked.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</time>}
    {trend?.observations?.length > 0 && <ul className="trend-observations">{trend.observations.map(observation=><li key={observation}>{observation}</li>)}</ul>}
    {trend?.profile && <dl className="trend-profile">
      {trend.profile.hook && <div><dt>Hook</dt><dd>{trend.profile.hook}</dd></div>}
      {trend.profile.titleStyle && <div><dt>Title style</dt><dd>{trend.profile.titleStyle}</dd></div>}
      {Number.isFinite(trend.profile.cadenceSeconds) && <div><dt>Baseline pacing</dt><dd>Every {trend.profile.cadenceSeconds}s</dd></div>}
    </dl>}
    {trend?.limits?.length > 0 && <ul className="trend-limits">{trend.limits.map(limit=><li key={limit}>{limit}</li>)}</ul>}
    {trend?.sources?.length > 0 && <details className="trend-links"><summary>Source links</summary>
      <ul>{trend.sources.map(item=><li key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.title}<ArrowUpRight size={12} aria-hidden="true"/></a></li>)}</ul>
    </details>}
    {!trend && !loading && <p className="muted">No verified public snapshot is available.</p>}
    {error && <p className="job-error" role="alert">{error}</p>}
    <button className="subbutton" onClick={onRefresh} disabled={loading}><RefreshCw size={14} className={loading?'spin':''} aria-hidden="true"/>{loading?'Checking sources…':'Refresh public data'}</button>
    {!hasKey && <button className="text-button trend-key" onClick={onSettings}>Add optional YouTube key<ChevronRight size={14} aria-hidden="true"/></button>}
  </div>;
}

function Sidebar({snapshot,selected,onSelect,onNew,tab,setTab,trend,trendLoading,trendError,onTrendRefresh,onSettings,onImport,onSavePreset}) {
  const projects=[...snapshot.projects].sort((a,b)=>(a.queuePosition??Infinity)-(b.queuePosition??Infinity));
  return <section className="sidebar panel project-library">
    <div className="section-head"><h1>Projects</h1><button className="button-primary" onClick={onNew}><Plus size={17} aria-hidden="true"/>New project</button></div>
    <nav className="side-tabs" aria-label="Workspace views">
      {workspaceViews.map(([id,label,Icon])=><button key={id} className={tab===id ? 'selected' : ''} aria-pressed={tab===id} onClick={()=>setTab(id)}><Icon size={16} aria-hidden="true"/><span>{label}</span></button>)}
    </nav>
    {tab === 'queue' && <div className="queue">
      <h3>Projects <span>{snapshot.projects.length}</span></h3>
      {!snapshot.projects.length && <p className="muted hint">Your prepared and exported projects appear here.</p>}
      {projects.map(item=><ProjectRow key={item.id} project={item} selected={selected?.id===item.id} onSelect={onSelect}/>)}
    </div>}
    {tab==='vault' && <div className="vault">
      <h3>Source records <span>{snapshot.vault.length}</span></h3>
      {!snapshot.vault.length && <p className="muted hint">Prepare a project to cache its photographs and recordings.</p>}
      {snapshot.vault.map(asset=><a className="asset-line" key={asset.url} target="_blank" rel="noreferrer" href={asset.source}>
        <span className="asset-icon">{asset.kind==='clip' ? <Film size={15}/> : asset.width ? <ImageIcon size={15}/> : <AudioLines size={15}/>}</span><span><strong>{asset.credit}</strong><small>{asset.license}</small></span><ArrowUpRight size={13} aria-hidden="true"/>
      </a>)}
    </div>}
    {tab==='trends' && <TrendPanel trend={trend} loading={trendLoading} error={trendError} onRefresh={onTrendRefresh} hasKey={snapshot.settings?.youtube} onSettings={onSettings}/>}
    {tab==='brand' && <div className="brand-card">
      <Mark large/><h3>{snapshot.brand?.name || 'Quiet Interval'}</h3><p>Current video watermark</p>
      <div className="swatches">{(snapshot.brand?.colors || []).map(color=><div key={color} style={{background:color}} title={color}/>)}</div>
      <div className="brand-spec">Photographic imagery, real field audio and editorial field notes.</div>
    </div>}
    {['vault','brand'].includes(tab)&&onImport&&<OwnedAssets library={snapshot.ownedMedia} onImport={onImport} onSavePreset={onSavePreset}/>}
  </section>;
}

function ProjectRow({project,selected,onSelect}) {
  const upload=project.youtubeUpload;
  const receipt=upload?.receipt;
  const progress=upload?.state==='uploading' ? (upload.phase==='processing'?'Processing':'Uploading') : receipt?.pendingProcessing?'Processing':null;
  return <button type="button" className={'project-row' + (selected ? ' selected' : '')} data-project-id={project.id}
    aria-current={selected ? 'true' : undefined} onClick={()=>onSelect(project.id)}>
    <div className="project-icon">{project.assets?.photos?.[0] ? <img src={project.assets.photos[0].url} alt=""/> : <Bird size={18} aria-hidden="true"/>}</div>
    <div className="project-info"><strong>{projectSubject(project)}</strong><span>{project.format==='short'?'Short':'Full video'} · {formatClock(project.durationSeconds)}</span></div>
    {receipt?.visibilityConfirmed && !progress ? <YoutubeReceiptBadge receipt={receipt}/> :
      <span className="project-state"><span className={'dot ' + (progress?'queued':project.status)} aria-hidden="true"/>{progress || jobLabels[project.status] || 'Draft'}</span>}
    <ChevronRight size={16} className="project-chevron" aria-hidden="true"/>
  </button>;
}

function SourceLine({label,asset,icon:Icon}) {
  if (!asset) return null;
  return <div className="plan-source">
    <Icon size={16} aria-hidden="true"/>
    <div><strong>{label}</strong><span>{asset.location || 'Source location unspecified'}</span></div>
    {asset.source && <a className="source-credit" href={asset.source} target="_blank" rel="noreferrer">
      {asset.credit || 'Source'} {asset.license ? '· ' + asset.license : ''}<ArrowUpRight size={12} aria-hidden="true"/>
    </a>}
  </div>;
}

function ProjectPlan({project,onTrends}) {
  const {assets,location,species,vibe,trend} = project;
  const kids=project.productionMode===KIDS_STORY;
  const illustrated=Boolean(assets?.generatedPlan);
  const requested = typeof location==='string' ? location : location?.label || location?.state || location?.region;
  const locationLabel = location?.requested === false || location?.inferred ? 'Planned backdrop' : 'Requested backdrop';
  const habitat = location?.habitat || species?.habitat || project.setting;
  const mood = typeof vibe === 'string' ? (vibeLabels[vibe] || vibe.replace(/[-_]/g,' ')) : vibe?.label;
  const primaryVisual = assets?.clips?.[0] || assets?.photos?.[0];
  const audio=assets?.generatedAudio;
  const usedGemini=assets?.generatedPlan?.provider==='gemini';
  const planningFallback=assets?.generatedPlan?.planningFallback;
  const voice=audio?.narration?(narrationProviders[audio.voiceProvider]??'Studio narration'):null;
  const media=[...(assets?.clips??[]),...(assets?.photos??[])];
  const hasArt=media.some(asset=>asset.generated===true||asset.illustrative===true);
  const hasSourcedMedia=media.some(asset=>!asset.generated&&!asset.illustrative);
  const visualTreatment=kids?'Original animation':illustrated?
    (hasSourcedMedia?(hasArt?'Sourced media and illustration':'Sourced media'):'Original illustration'):
    mood || (project.format==='short'?'Short':'Ambient soundscape');
  const tags = [
    [Bird,species?'Species':'Subject',projectSubject(project)],
    [Trees,species?'Habitat':'Setting',habitat],
    [MapPin,locationLabel,requested || (species?'Species range':null)],
    [Wind,'Treatment',visualTreatment],
  ].filter(([, ,value])=>Boolean(value));

  const hookCue=project.listeningCue ?? project.seo?.listeningCue;
  return <section className="project-plan" aria-label="Project plan and source locations">
    <dl className="plan-tags">{tags.map(([Icon,label,value])=><div className="plan-tag" key={label}><Icon size={16} aria-hidden="true"/><div><dt>{label}</dt><dd>{value}</dd></div></div>)}</dl>
    {hookCue && !kids && <div className="generation-note" role="status">
      <strong>{hookCue.hook}</strong>
      <p>On-screen listening cue: {hookCue.overlayText}{hookCue.locationLabel ? ' · ' + hookCue.locationLabel : ''}</p>
    </div>}
    {project.fieldGuide && !kids && <div className="generation-note" role="status">
      <strong>{project.fieldGuide.cardTitle}</strong>
      <p>{project.fieldGuide.habitatRange} · {project.fieldGuide.callType} — {project.fieldGuide.behavioralMeaning}</p>
      <p>{project.fieldGuide.quizPrompt}</p>
    </div>}
    {illustrated && <div className="generation-note">
      <strong>{[voice,audio?.music?.profile==='soft-underscore'?'Soft underscore':project.mixSettings?.musicAssetId?'Imported music':'Original score'].filter(Boolean).join(' · ')}</strong>
      {usedGemini&&<p>Storyboard by Gemini</p>}
      {assets.sourceGap && <p>{assets.sourceGap}</p>}
      {Boolean(planningFallback?.length)&&<details>
        <summary>Local storyboard used after a provider issue</summary>
        <ul>{planningFallback.map(({provider,detail},index)=><li key={provider+':'+index}>{provider}. {detail}</li>)}</ul>
      </details>}
      {Boolean(audio?.voiceFallbacks?.length)&&<details>
        <summary>Voice fallback details</summary>
        <ul>{audio.voiceFallbacks.map(({provider,reason},index)=><li key={provider+':'+index}>{narrationProviders[provider]??provider}. {reason}</li>)}</ul>
      </details>}
    </div>}
    {kids&&assets?.kidsTimeline&&<div className="generation-note">
      <strong>{assets.kidsTimeline.scenes.length} scenes · Pip and Luma · On-device dialogue and music</strong>
      <p>{assets.kidsTimeline.lesson}</p>
    </div>}
    {!kids && assets && (!illustrated || primaryVisual) && <details className="project-sources">
      <summary>Source locations and rights</summary>
      <div className="source-table">
        <SourceLine label={assets.clips?.[0]?'Lead footage':'Lead photo'} asset={primaryVisual} icon={ImageIcon}/>
        <SourceLine label={species?'Animal recording':'Featured sound'} asset={assets.call} icon={AudioLines}/>
        <SourceLine label={assets.ambience?.audioRole==='featured'?'Featured sound':assets.ambience?.audioRole==='music'?'Music':'Ambience bed'} asset={assets.ambience} icon={Wind}/>
        <SourceLine label="Background recording" asset={assets.background} icon={Wind}/> 
        {primaryVisual?.visualNote && <p className="muted hint">{primaryVisual.visualNote}</p>}
      </div>
    </details>}
    {project.queries?.length>0 && <details className="project-sources"><summary>Search queries</summary>
      <ul>{project.queries.map(query=><li key={query}>{query}</li>)}</ul>
    </details>}
    {trend?.status && <button className="text-button plan-trend" onClick={onTrends}><Activity size={14} aria-hidden="true"/>{trendLabels[trend.status] || 'Trend research'}<ChevronRight size={14} aria-hidden="true"/></button>}
  </section>;
}

function DownloadPackage({project}) {
  const files = project?.status === 'finished' ? project.export?.files : null;
  if (!files) return null;
  return <div className="package-block">
    <h3>{files.review?'Local export files':'Upload package'}</h3>
    <div className="package-grid">{packageFiles.map(([key,name])=>files[key] &&
      <a className="package-file" href={'/api/projects/' + project.id + '/download/' + key} download key={key}>
        {key==='video' ? <Film size={14} aria-hidden="true"/> : key==='thumbnail' ? <ImageIcon size={14} aria-hidden="true"/> : <FileText size={14} aria-hidden="true"/>}
        <span>{key==='thumbnail' && typeof files[key]==='string' && files[key].endsWith('.jpg') ? 'thumbnail.jpg' : name}</span><ArrowDownToLine size={13} aria-hidden="true"/>
      </a>)}</div>
  </div>;
}

function ProjectProgress({project,busy,onRetry,onAction}) {
  if (!project) return null;
  const working=activeStatuses.has(project.status);
  const needsRetry=['failed','interrupted'].includes(project.status);
  if (!working && !needsRetry&&!project.error) return null;
  return <div className="workflow-progress" role="status">
    <div className="job-status"><span>{project.message}</span>{working && <span>{project.progress}%</span>}</div>
    {working && <progress max="100" value={project.progress} aria-label="Project progress"/>}
    {project.error && <p className="job-error" role="alert">{project.error}</p>}
    {working&&<div className="workflow-actions">
      <button type="button" className="subbutton" onClick={()=>onAction('cancel-job')} disabled={busy||project.message?.startsWith('Cancelling')}>Cancel job</button>
      {project.status==='queued'&&<>
        <button type="button" className="subbutton" onClick={()=>onAction('queue-up')} disabled={busy||!project.queuePosition}>Move earlier</button>
        <button type="button" className="subbutton" onClick={()=>onAction('queue-down')} disabled={busy}>Move later</button>
      </>}
    </div>}
    {needsRetry && <button type="button" className="subbutton" disabled={busy} onClick={onRetry}><RefreshCw size={16} aria-hidden="true"/>{project.lastAction==='render'?'Resume render':'Retry project'}</button>}
  </div>;
}

function PreviewExport({media,projectId,kind,label}) {
  const urls=previewExportUrls(media,projectId,kind);
  const source=urls?.source;
  const videoSrc=typeof urls?.video==='string'&&urls.video.trim()?urls.video.trim():'';
  const [attempt,setAttempt]=useState(0);
  const [status,setStatus]=useState('checking');

  useEffect(()=>{
    if(!source) return;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]);
    const complete=problem=>{
      if(controller.signal.aborted) return;
      if(problem) console.error('[Studio export preview] Local MP4 could not be opened.',{projectId,kind,status:problem.status});
      setStatus(problem?'error':'loading');
    };
    void inspectPreviewMedia([{path:source,kind:'mp4'}],{signal}).then(complete,()=>complete({status:'timed out'}));
    return ()=>controller.abort();
  },[source,projectId,kind,attempt]);

  if(!urls||!videoSrc) return <p className="job-error" role="alert">This preview is unavailable. Render a new {kind==='draft'?'draft':'alternate format'}.</p>;
  return <>
    {videoSrc&&!['checking','error'].includes(status)&&<video controls playsInline preload="metadata" src={videoSrc} aria-label={label}
      onLoadedMetadata={()=>setStatus('ready')} onCanPlay={()=>setStatus('ready')} onWaiting={()=>setStatus('buffering')}
      onError={event=>{
        console.error('[Studio export preview] Browser could not decode MP4.',{projectId,kind,mediaCode:event.currentTarget.error?.code});
        setStatus('error');
      }}/>}
    {['checking','loading','buffering'].includes(status)&&<p className="muted" role="status">{status==='buffering'?'Buffering picture and sound…':'Opening picture and sound…'}</p>}
    {status==='error'&&<div className="job-error" role="alert">
      <p>The {label.toLowerCase()} MP4 could not play. Retry the player or render a new copy.</p>
      <button type="button" className="subbutton" onClick={()=>{setStatus('checking');setAttempt(value=>value+1);}}>Retry playback</button>
    </div>}
    <a className="subbutton" href={videoSrc} download={kind+'.mp4'}>Save MP4</a>
    {urls.subtitles&&<a className="subbutton" href={urls.subtitles} download="subtitles.srt">Save subtitles</a>}
  </>;
}

function ReviewExports({project,busy,canRender,finished,onAction}) {
  const [startSeconds,setStartSeconds]=useState('0');
  return <section className="project-sources preview-exports" aria-label={canRender?'Rough cut':'Alternate formats'}>
    {canRender&&<>
      <h2>Rough cut</h2>
      <p className="muted">Play the opening with sound. Check that the first shot draws you in and the picture matches what you hear.</p>
      <button className="subbutton" type="button" disabled={busy} onClick={()=>onAction('draft')}>{project.draft?'Render a new 540p draft':'Render 540p draft'}</button>
    </>}
    {finished&&<form className="creation-options" onSubmit={event=>{event.preventDefault();onAction('variant',{startSeconds:Number(startSeconds)});}}>
      {project.format==='long'&&<label>Portrait excerpt starts at (seconds)
        <input type="number" required min="0" max={Math.max(0,project.durationSeconds-1)} step="0.1" value={startSeconds} onChange={event=>setStartSeconds(event.target.value)}/>
      </label>}
      <button className="subbutton" type="submit" disabled={busy}>{project.format==='long'?'Create 9:16 excerpt':'Create 16:9 edition'}</button>
    </form>}
    {(finished?[['draft','Draft'],['variant','Alternate format']]:[['draft','Draft']]).map(([key,label])=>{
      const media=project[key];
      if(!media) return null;
      return <details key={media.sha256+':'+media.url} open={canRender||undefined}>
        <summary>{label} · {formatClock(media.seconds)} · {media.width}×{media.height}</summary>
        <PreviewExport media={media} projectId={project.id} kind={key} label={label}/>
      </details>;
    })}
  </section>;
}

function SceneNarration({project,library,busy,onSave}) {
  const [selected,setSelected]=useState('');
  const [mediaChoice,setMediaChoice]=useState(undefined);
  const voices=(library?.assets??[]).filter(asset=>asset.kind==='audio');
  const scenes=project.storyboard?.scenes.filter(scene=>scene.narrationText?.trim())??[];
  if(project.productionMode!=='universal_studio'||project.storyboard?.muted||!voices.length||!scenes.length) return null;
  const scene=scenes.find(item=>item.id===selected)??scenes[0];
  const original=project.ownedNarration?.[scene.id]??'';
  const mediaId=mediaChoice??original;
  const save=()=>onSave({revision:project.storyboard.revision,sceneId:scene.id,mediaId});
  return <details className="project-sources owned-mix">
    <summary>Replace scene narration</summary>
    <div className="owned-form">
      <label>Scene <select value={scene.id} disabled={busy} onChange={event=>{setSelected(event.target.value);setMediaChoice(undefined);}}>
        {scenes.map((item,index)=><option key={item.id} value={item.id}>{index+1}. {item.heading}</option>)}
      </select></label>
      <label>Voice recording <select value={mediaId} disabled={busy} onChange={event=>setMediaChoice(event.target.value)}>
        <option value="">Studio voice</option>
        {voices.map(asset=><option key={asset.id} value={asset.id}>{asset.label}</option>)}
      </select></label>
      <p className="muted">Record the scene’s exact narration text. The recording must fit the cut. Caption timing may be estimated.</p>
      <button className="subbutton" type="button" onClick={save} disabled={busy||mediaId===original}>Apply recording</button>
    </div>
  </details>;
}

function MetadataField({label,text,onCopy}) {
  return <div className="metadata-field">
    <div className="metadata-field-heading"><h3>{label}</h3>
      <button type="button" className="subbutton" disabled={!text} onClick={()=>onCopy(text)} aria-label={'Copy '+label.toLowerCase()}>
        <Copy size={15} aria-hidden="true"/>Copy
      </button>
    </div>
    <pre className="copy-text" tabIndex={text?0:undefined}>{text||'Available after preparation.'}</pre>
  </div>;
}

function Packaging({project,busy,onSave,onCopy,standalone=false}) {
  const {seo}=project;
  const [title,setTitle]=useState(seo?.title ?? '');
  const [intro,setIntro]=useState(project.metadataEdits?.intro ?? '');
  const editable=project.status==='ready' && !project.youtubeUpload?.receipt?.videoId;
  const changed=title.trim()!==seo?.title || intro.trim()!==(project.metadataEdits?.intro ?? '');
  const cover=standalone&&project.export?.files?.thumbnail&&project.export.sha256?
    '/api/projects/'+project.id+'/download/thumbnail?sha='+encodeURIComponent(project.export.sha256):
    !project.export?.sha256?previewPlaybackUrl(project.thumbnailUrl):null;
  return <section className={standalone?'panel workflow-section packaging':'packaging metadata-in-review'} aria-labelledby="package-heading">
    <h2 id="package-heading">YouTube details</h2>
    <div className={cover?'packaging-grid':undefined}>
      {cover&&<figure className="packaging-cover"><div className="thumbnail-box"><img src={cover} alt={'Cover featuring '+projectSubject(project)}/></div><figcaption>Cover preview</figcaption></figure>}
      <div className="metadata-fields">
        <MetadataField label="Title" text={seo?.title} onCopy={onCopy}/>
        {seo?.listeningCue && <MetadataField label="Listening hook"
          text={seo.hook + ' — ' + seo.overlayText + (seo.locationContext ? ' · ' + seo.locationContext : '')} onCopy={onCopy}/>}
        {seo?.fieldGuide && <MetadataField label="Field Guide — Listen & Identify"
          text={`${seo.fieldGuide.cardTitle}\nHabitat & range: ${seo.fieldGuide.habitatRange}\nCall type: ${seo.fieldGuide.callType} — ${seo.fieldGuide.behavioralMeaning}\n${seo.fieldGuide.quizPrompt}`} onCopy={onCopy}/>}
        <MetadataField label="Description" text={seo?.description} onCopy={onCopy}/>
        <MetadataField label="Search tags" text={seo?.tags?.join(', ')} onCopy={onCopy}/>
        {seo?.chapters&&<details className="project-sources"><summary>Chapters</summary>
          <MetadataField label="Chapter timestamps" text={seo.chapters} onCopy={onCopy}/>
        </details>}
        {editable&&<details className="project-sources"><summary>Edit title and opening description</summary>
          <form className="packaging-form" onSubmit={event=>{event.preventDefault();onSave({title, intro});}}>
            <label>Title<input required maxLength={100} value={title} onChange={event=>setTitle(event.target.value)}/></label>
            <label>Description opener <span className="muted">Optional</span><textarea rows={3} maxLength={1000} value={intro} onChange={event=>setIntro(event.target.value)} placeholder="Add a short introduction"/></label>
            <p className="muted">Your opener appears above the generated description and source credits.</p>
            <button className="subbutton" type="submit" disabled={busy || !title.trim() || !changed}>Save YouTube details</button>
          </form>
        </details>}
      </div>
    </div>
  </section>;
}

function StoryboardImages({images,selected,onChange,onImport,busy}) {
  const choices=images.filter(image=>!selected.includes(image.id));
  const full=selected.length>=maxStoryboardImages;
  function move(index,direction) {
    const order=[...selected];
    const next=index+direction;
    [order[index],order[next]]=[order[next],order[index]];
    onChange(order);
  }
  return <fieldset className="format-picker creation-options" aria-describedby="storyboard-images-help">
    <legend>Storyboard images <span className="muted">Optional</span></legend>
    <p id="storyboard-images-help" className="muted">Use 3–12 images from My media, one per shot. Arrange them in the order you want them to appear.</p>
    <div className="workflow-actions">
      <button type="button" className="subbutton" onClick={onImport} disabled={busy||full}>
        <FolderOpen size={16} aria-hidden="true"/>Import images
      </button>
      {selected.length>0&&<button type="button" className="text-button" disabled={busy} onClick={()=>onChange([])}>Clear images</button>}
    </div>
    <label htmlFor="add-storyboard-image">Add from My media</label>
    <select id="add-storyboard-image" value="" disabled={busy||full||!choices.length}
      onChange={event=>event.target.value&&onChange([...selected,event.target.value])}>
      <option value="">{full?'12 images selected':choices.length?'Choose an image':'No more eligible images'}</option>
      {choices.map(image=><option key={image.id} value={image.id}>{image.label}</option>)}
    </select>
    {selected.length>0&&<>
      <p className="muted" role="status">{selected.length} / {maxStoryboardImages} selected{selected.length<minStoryboardImages?' · Choose at least 3 images to continue.':''}</p>
      <ol aria-label="Storyboard shot order" style={{paddingInlineStart:24,marginBlock:0}}>
        {selected.map((id,index)=>{
          const label=images.find(image=>image.id===id)?.label??'Unavailable image';
          return <li key={id}>
            <div style={{display:'flex',gap:8,alignItems:'center',justifyContent:'space-between',marginBlock:6}}>
              <span title={label} style={{minWidth:0,overflowWrap:'anywhere'}}>{label}</span>
              <div style={{display:'flex',gap:3,flexShrink:0}}>
                <button type="button" className="icon-button" disabled={busy||index===0} onClick={()=>move(index,-1)} aria-label={`Move ${label} earlier`} title="Move earlier"><ArrowUp size={14} aria-hidden="true"/></button>
                <button type="button" className="icon-button" disabled={busy||index===selected.length-1} onClick={()=>move(index,1)} aria-label={`Move ${label} later`} title="Move later"><ArrowDown size={14} aria-hidden="true"/></button>
                <button type="button" className="icon-button" disabled={busy} onClick={()=>onChange(selected.filter(item=>item!==id))} aria-label={`Remove ${label}`} title="Remove image"><X size={14} aria-hidden="true"/></button>
              </div>
            </div>
          </li>;
        })}
      </ol>
    </>}
  </fieldset>;
}

function loadGrowthHistory() {
  try {return sanitizeGrowthHistory(JSON.parse(localStorage.getItem(GROWTH_STORAGE_KEY) || '[]'));}
  catch {return [];}
}

function GrowthPanel({history, recommendation, summary, busy, connected, onCreateNext, onReset}) {
  const recent = [...history].slice(-6).reverse();
  return <section className="panel growth-panel" aria-labelledby="growth-heading">
    <div className="growth-head">
      <div>
        <h2 id="growth-heading"><TrendingUp size={17} aria-hidden="true"/> Channel Growth &amp; Upload Strategist</h2>
        <p className="muted">3 Discovery Shorts → 1 eight-to-ten-minute deep-dive. Shorts build reach in the 9:16 feed; the paired long-form Field Guide converts that audience into mid-roll watch time.</p>
      </div>
      <div className="growth-rhythm" aria-label={`Rhythm: ${summary.shorts} Shorts and ${summary.longs} deep-dives created, ${summary.shortsSinceLong} Shorts since the last deep-dive`}>
        {summary.rhythm.map((slot, index) => (
          <span key={slot.label + index} className={'growth-slot ' + slot.state} title={slot.label}>
            <span aria-hidden="true">{slot.format === 'long' ? 'L' : 'S'}</span><small>{slot.label}</small>
          </span>
        ))}
        <span className="growth-counts">{summary.shorts} Shorts · {summary.longs} Deep-Dives</span>
      </div>
    </div>
    <div className="growth-grid">
      <div className="growth-next">
        <p className="growth-why-label">Why this next upload</p>
        <p className="growth-why">{recommendation.reason}</p>
        <dl className="growth-meta">
          <div><dt>Recommended</dt><dd>{recommendation.formatLabel} · {formatClock(recommendation.durationSeconds)}</dd></div>
          <div><dt>Topic</dt><dd>{recommendation.topic} <span className="muted">({clusterForTopic(recommendation.topic)})</span></dd></div>
          <div><dt>Funnel pairing</dt><dd>{recommendation.funnel}</dd></div>
          <div><dt>Field Guide</dt><dd>{recommendation.fieldGuide.cardTitle} — {recommendation.fieldGuide.callType}</dd></div>
        </dl>
        <div className="workflow-actions">
          <button type="button" className="button-primary" disabled={busy || !connected} onClick={onCreateNext}>
            <Sparkles size={16} aria-hidden="true"/>Create Next Recommended Video<ArrowRight size={16} aria-hidden="true"/>
          </button>
          <button type="button" className="subbutton" disabled={!history.length} onClick={onReset}>Reset history</button>
        </div>
      </div>
      <div className="growth-detail">
        <details className="project-sources" open>
          <summary>Educational narration script (Kokoro)</summary>
          <ol className="growth-script">
            {recommendation.script.map((line) => <li key={line.id}><strong>{line.label}:</strong> {line.text}</li>)}
          </ol>
        </details>
        <details className="project-sources">
          <summary>YouTube SEO &amp; chapters</summary>
          <p className="growth-seo-title">{recommendation.seoTitle}</p>
          <pre className="copy-text growth-chapters">{recommendation.chapters.join('\n')}</pre>
          <p className="muted">{recommendation.tags.join(', ')}</p>
        </details>
        {recent.length > 0 && <details className="project-sources">
          <summary>Tracked uploads ({history.length})</summary>
          <ul className="growth-history">
            {recent.map((entry, index) => <li key={(entry.projectId || entry.topic) + ':' + index}>
              <strong>{entry.topic}</strong> · {entry.format === 'long' ? 'Deep-Dive' : 'Discovery Short'}
              {entry.createdAt && entry.createdAt !== new Date(0).toISOString()
                ? ' · ' + new Date(entry.createdAt).toLocaleDateString(undefined, {month: 'short', day: 'numeric'})
                : ''}
            </li>)}
          </ul>
        </details>}
      </div>
    </div>
  </section>;
}

export default function Studio() {
  const [snapshot,setSnapshot] = useState({projects:[],vault:[],settings:{}});
  const [id,setId] = useState('');
  const [screen,setScreen] = useState('create');
  const [prompt,setPrompt] = useState('');
  const briefLength=prompt.trim().length;
  const briefLimit=maximumVideoBriefLength.toLocaleString('en-US');
  const briefTooLong=briefLength>maximumVideoBriefLength;
  const [format,setFormat] = useState('auto');
  const [brandPresetId,setBrandPresetId] = useState('');
  const [sourceMode,setSourceMode] = useState('auto');
  const [productionMode,setProductionMode] = useState('');
  const [storyPlanner,setStoryPlanner] = useState('auto');
  const [storyboardImageIds,setStoryboardImageIds] = useState([]);
  const [offline,setOffline] = useState(false);
  const [autoPrivate,setAutoPrivate] = useState(false);
  const [autoAudience,setAutoAudience] = useState('');
  const [autoDisclosure,setAutoDisclosure] = useState('');
  const [tab,setTab] = useState('queue');
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [flash,setFlash] = useState('');
  const [refineStatus,setRefineStatus]=useState('');
  const [connected,setConnected] = useState(false);
  const [connectionError,setConnectionError] = useState('');
  const [youtube,setYoutube] = useState(null);
  const [trend,setTrend] = useState(null);
  const [trendLoading,setTrendLoading] = useState(true);
  const [trendError,setTrendError] = useState('');
  const [pairedFunnel,setPairedFunnel]=useState(false);
  const [growthHistory,setGrowthHistory]=useState(()=>typeof window==='undefined'?[]:loadGrowthHistory());
  const [growthResetAt,setGrowthResetAt]=useState(()=>{
    try {return Number(localStorage.getItem(GROWTH_STORAGE_KEY + '.resetAt')) || 0;}
    catch {return 0;}
  });
  const [cartoonBrief,setCartoonBrief]=useState('');
  const [cartoonStyle,setCartoonStyle]=useState('painted-cel');
  const [cartoonJob,setCartoonJob]=useState(null);
  const [cartoonStarting,setCartoonStarting]=useState(false);

  const project = id ? snapshot.projects.find(row=>row.id===id) : snapshot.projects[0];
  const assets = project?.assets;
  const creatingKidsStory=isKidsStoryRequest(prompt,productionMode);
  const reviewingKidsStory=project?.productionMode===KIDS_STORY;
  const supportsOffline=typeof window!=='undefined'&&Boolean(window.studio?.request)&&!creatingKidsStory&&productionMode!=='wildlife_youtube';
  const desktopStudio=typeof window!=='undefined'&&Boolean(window.studio?.request);
  const localRender=supportsOffline&&offline;
  const canChooseStoryPlanner=!creatingKidsStory&&productionMode!=='wildlife_youtube'&&!localRender;
  const canChooseStoryboardImages=desktopStudio&&canChooseStoryPlanner&&productionMode==='universal_studio'&&
    sourceMode==='illustrated'&&storyPlanner==='gemini'&&Boolean(snapshot.settings?.gemini);
  const storyboardImages=(snapshot.ownedMedia?.assets??[]).filter(asset=>asset.kind==='photo');
  const selectedStoryboardImages=canChooseStoryboardImages?storyboardImageIds:[];
  const storyboardImagesIncomplete=selectedStoryboardImages.length>0&&selectedStoryboardImages.length<minStoryboardImages;
  const finished = project?.status==='finished' && Boolean(project.export?.files?.video);
  const canRender = project?.status==='ready' && Boolean(assets?.mixUrl && project.thumbnailUrl);
  const needsRebuild=project?.needsWildlifeReprepare||project?.needsBriefReprepare;
  const hasPreview=Boolean(assets&&!needsRebuild&&project?.status!=='preparing'&&
    !(project?.status==='queued'&&project.lastAction==='prepare')&&
    !(project?.status==='failed'&&project.lastAction==='prepare'));
  const receipt=project?.youtubeUpload?.receipt;
  const previewAr = project?.format==='long' ? 'wide' : 'portrait';
  const freeEnhancers=['groq','gemini','openRouter','pollinations'].filter(key=>snapshot.settings?.[key]);
  const selectedEnhancer=freeEnhancers.length===1?freeEnhancers[0]:undefined;
  const savedTrend = snapshot.trends;
  const shownTrend = trend && (!savedTrend || (trend.checkedAt===savedTrend.checkedAt && ['unavailable','stale'].includes(trend.status)))
    ? trend : savedTrend || trend;
  const deliveredProjects=snapshot.projects.filter(item=>item.status==='finished' || item.youtubeUpload?.receipt?.videoId);
  const growthSummary=summarizeChannel(growthHistory);
  const growthRecommendation=recommendNextVideo(growthHistory);

  function recordGrowth(entry) {
    setGrowthHistory(current=>sanitizeGrowthHistory([...current,entry]).slice(-120));
  }
  useEffect(()=>{
    try {localStorage.setItem(GROWTH_STORAGE_KEY,JSON.stringify(growthHistory));}
    catch { /* private-mode storage failures keep the in-memory history */ }
  },[growthHistory]);
  useEffect(()=>{
    try {localStorage.setItem(GROWTH_STORAGE_KEY + '.resetAt',String(growthResetAt));}
    catch { /* ignore storage failures */ }
  },[growthResetAt]);
  // Mirror every generated wildlife project into the persistent history so
  // the strategist rhythm survives reloads and stays in step with Studio.
  useEffect(()=>{
    if(!snapshot.projects?.length) return;
    setGrowthHistory(current=>{
      const known=new Set(current.map(entry=>entry.projectId).filter(Boolean));
      const additions=snapshot.projects
        .filter(item=>item.id&&!known.has(item.id)&&(item.productionMode==='wildlife_youtube'||item.species))
        .filter(item=>!growthResetAt||new Date(item.createdAt||0).getTime()>=growthResetAt)
        .map(item=>({projectId:item.id,topic:topicFromProject(item),format:item.format==='long'?'long':'short',
          prompt:item.prompt||'',title:item.title||'',createdAt:item.createdAt||new Date(0).toISOString()}));
      return additions.length?sanitizeGrowthHistory([...current,...additions]).slice(-120):current;
    });
  },[snapshot.projects,growthResetAt]);

  async function refresh() {
    const data = await api('studio');
    setSnapshot(data);
    setConnected(true);
    setConnectionError('');
  }

  useEffect(()=>{
    let ended = false;
    let timer;
    async function poll() {
      try {
        const data=await api('studio');
        if(!ended) {setSnapshot(data);setConnected(true);setConnectionError('');}
      } catch(failure) {
        if(!ended) {setConnected(false);setConnectionError(failure.message||'Studio could not load the project library.');}
      } finally {
        if(!ended) timer=setTimeout(poll,1500);
      }
    }
    const syncConnection=()=>{void api('youtube/status').then(data=>{if(!ended)setYoutube(data);}).catch(()=>{});};
    if(window.studio?.request) api('cartoon/recent').then(data=>{if(!ended&&data)setCartoonJob(data);}).catch(()=>{});
    poll();
    syncConnection();
    window.addEventListener('focus',syncConnection);
    api('trends').then(data=>{if(!ended)setTrend(data);}).catch(()=>{}).finally(()=>{if(!ended)setTrendLoading(false);});
    return ()=>{ended=true;clearTimeout(timer);window.removeEventListener('focus',syncConnection);};
  },[]);

  useEffect(()=>{
    if(!window.studio?.reportDiagnostic)return undefined;
    const onError=event=>{
      const error=event.error instanceof Error?event.error:new Error(event.message||'An unhandled UI error occurred.');
      reportUiFailure('UI runtime',error,{source:'window error event',rawResponse:event.filename?`${event.filename}:${event.lineno??0}:${event.colno??0}`:null});
    };
    const onRejection=event=>reportUiFailure('UI async operation',event.reason,{source:'unhandled promise rejection'});
    const onMediaError=event=>{
      const media=event.target;
      if(!(media instanceof HTMLMediaElement))return;
      // Never report (or chase) a media load for an element with no source:
      // an empty src resolves to the page URL in Chromium and surfaces only
      // as a spurious SOURCE_NOT_SUPPORTED with an empty file name.
      if(!media.getAttribute('src')?.trim())return;
      const code=media.error?.code;
      const names={1:'ABORTED',2:'NETWORK',3:'DECODE',4:'SOURCE_NOT_SUPPORTED'};
      reportUiFailure('UI media playback',new Error(`Media playback failed${code?` (${names[code]??code})`:''}.`),{
        source:'HTML media element',route:'playback',requestPayload:{fileName:media.currentSrc?.split(/[?#]/)[0]?.split('/').pop()??'',action:media.tagName.toLowerCase()},
        rawResponse:media.error?.message??null,
      });
    };
    window.addEventListener('error',onError);
    window.addEventListener('unhandledrejection',onRejection);
    document.addEventListener('error',onMediaError,true);
    return ()=>{
      window.removeEventListener('error',onError);
      window.removeEventListener('unhandledrejection',onRejection);
      document.removeEventListener('error',onMediaError,true);
    };
  },[]);

  useEffect(()=>{
    if(cartoonJob?.status!=='running'||!cartoonJob.jobId) return undefined;
    let ended=false;
    let timer;
    async function poll(){
      try {
        const next=await api('cartoon/status',{jobId:cartoonJob.jobId});
        if(!ended) setCartoonJob(next);
      } catch(failure) {
        if(!ended) setCartoonJob(current=>({...current,status:'failed',error:failure.message}));
      } finally {
        if(!ended&&cartoonJob.status==='running') timer=setTimeout(poll,1800);
      }
    }
    timer=setTimeout(poll,900);
    return ()=>{ended=true;clearTimeout(timer);};
  },[cartoonJob?.jobId,cartoonJob?.status]);

  useEffect(()=>{
    if (!flash) return undefined;
    const timer = setTimeout(()=>setFlash(''),4400);
    return ()=>clearTimeout(timer);
  },[flash]);

  async function perform(work) {
    setBusy(true);
    setError('');
    try {await work();}
    catch (failure) {setError(failure.message);}
    finally {setBusy(false);}
  }

  function goTo(next,focus='studio-stage') {
    setScreen(next);
    setError('');
    window.scrollTo(0,0);
    window.requestAnimationFrame(()=>document.getElementById(focus)?.focus({preventScroll:true}));
  }
  function select(projectId,next='review') {
    setId(projectId);
    goTo(next);
  }
  function newProject() {
    setPairedFunnel(false);
    setPrompt('');
    setFormat('auto');
    setSourceMode('auto');
    setProductionMode('');
    setStoryPlanner('auto');
    setStoryboardImageIds([]);
    setOffline(false);
    setAutoPrivate(false);
    setAutoAudience('');
    setAutoDisclosure('');
    setRefineStatus('');
    goTo('create','prompt');
  }
  const nextAnimal=nextWildlifeEpisode(snapshot.projects);
  async function createNextAnimalVideo() {
    if(busy||!connected) return;
    const episode=nextWildlifeEpisode(snapshot.projects);
    await perform(async()=>{
      const item=await api('projects',{prompt:wildlifeEpisodePrompt(episode),format:episode.format,
        sourceMode:'auto',productionMode:'wildlife_youtube',renderAfterPrepare:true,openOutput:false});
      recordGrowth({projectId:item.id,topic:topicFromProject(item),format:item.format||episode.format,
        prompt:item.prompt||wildlifeEpisodePrompt(episode),title:item.title||episode.title,
        createdAt:item.createdAt||new Date().toISOString()});
      setSnapshot(current=>({...current,projects:[item,...current.projects.filter(row=>row.id!==item.id)]}));
      select(item.id);
      await refresh();
    });
  }
  // 1-click strategist creation: populate the prompt, format and wildlife
  // Field Guide production mode from the recommendation, then start
  // preparation immediately (renderAfterPrepare) instead of waiting for a
  // second click on the create form.
  async function createNextRecommended() {
    if(busy||!connected) return;
    const rec=recommendNextVideo(growthHistory);
    setPrompt(rec.prompt);
    setFormat(rec.format);
    setProductionMode('wildlife_youtube');
    setSourceMode('auto');
    setOffline(false);
    await perform(async()=>{
      const item=await api('projects',{prompt:rec.prompt,format:rec.format,
        sourceMode:'auto',productionMode:'wildlife_youtube',renderAfterPrepare:true,openOutput:false});
      recordGrowth({projectId:item.id,topic:rec.topic,format:rec.format,prompt:rec.prompt,
        title:item.title||rec.seoTitle,createdAt:item.createdAt||new Date().toISOString()});
      setSnapshot(current=>({...current,projects:[item,...current.projects.filter(row=>row.id!==item.id)]}));
      select(item.id);
      setFlash(`Started ${rec.formatLabel}: ${rec.topic} — Field Guide narration and SEO package in preparation.`);
      await refresh();
    });
  }
  function resetGrowthHistory() {
    setGrowthHistory([]);
    setGrowthResetAt(Date.now());
    setFlash('Channel growth history reset. The next upload starts a fresh 3-Shorts rhythm.');
  }
  async function prepare(event) {
    event.preventDefault();
    if(busy || !connected || !briefLength || briefTooLong || storyboardImagesIncomplete) return;
    const previewOnly=event.nativeEvent.submitter?.value==='preview';
    await perform(async()=>{
      if(pairedFunnel&&!creatingKidsStory) {
        const specs=[
          {format:'long',prompt:pairedLongPromptFor(prompt.trim())},
          {format:'short',prompt:prompt.trim()},
        ];
        let shortItem=null;
        for(const spec of specs) {
          const item=await api('projects',{prompt:spec.prompt,format:spec.format,sourceMode:'auto',
            productionMode:'wildlife_youtube',renderAfterPrepare:!previewOnly,openOutput:false});
          recordGrowth({projectId:item.id,topic:topicFromProject(item),format:spec.format,prompt:spec.prompt,
            title:item.title||spec.prompt,createdAt:item.createdAt||new Date().toISOString()});
          if(spec.format==='short') shortItem=item;
          setSnapshot(current=>({...current,projects:[item,...current.projects.filter(row=>row.id!==item.id)]}));
        }
        setFlash('Paired set started: 9-minute Educational Deep-Dive plus its matching Discovery Short.');
        if(shortItem) select(shortItem.id);
        await refresh();
        return;
      }
      const automaticUpload=!previewOnly&&productionMode==='universal_studio'&&!localRender&&autoPrivate?{
        mode:'private',selfDeclaredMadeForKids:autoAudience==='yes',containsSyntheticMedia:autoDisclosure==='yes',
      }:undefined;
      const item=await api('projects',{prompt,format:creatingKidsStory?'long':format,
        sourceMode:creatingKidsStory||localRender?'illustrated':sourceMode,
        productionMode:creatingKidsStory?KIDS_STORY:localRender?'universal_studio':productionMode||undefined,
        ...(canChooseStoryPlanner&&storyPlanner==='gemini'?{storyPlanner}:{}),
        ...(selectedStoryboardImages.length?{storyboardImageIds:selectedStoryboardImages}:{}),
        ...(localRender?{offline:true}:{}),
        renderAfterPrepare:!previewOnly,openOutput:false,automaticUpload,brandPresetId});
      if(item.productionMode==='wildlife_youtube'||item.species) {
        recordGrowth({projectId:item.id,topic:topicFromProject(item),format:item.format||format,
          prompt:item.prompt||prompt,title:item.title||'',createdAt:item.createdAt||new Date().toISOString()});
      }
      setSnapshot(current=>({...current,projects:[item,...current.projects.filter(row=>row.id!==item.id)]}));
      select(item.id);
      await refresh();
    });
  }
  async function action(name,body={}) {
    if (!project) return;
    await perform(async()=>{
      await api('projects/' + project.id + '/' + name,body);
      if (name==='open-output') setFlash('Opened output folder');
      else {
        await refresh();
        if(name==='metadata') setFlash('YouTube details saved');
      }
    });
  }
  async function ownedAction(route,body) {
    const value=await api(route,body);
    await refresh();
    return value;
  }
  async function importStoryboardImages() {
    await perform(async()=>{
      const existing=new Set(storyboardImages.map(asset=>asset.id));
      const result=await ownedAction('owned-media/import',{});
      const added=(result.assets??[]).filter(asset=>asset.kind==='photo'&&!existing.has(asset.id)).reverse();
      setStoryboardImageIds(current=>[...new Set([...current,...added.map(asset=>asset.id)])].slice(0,maxStoryboardImages));
      if(result.rejected?.length) setError(result.rejected.map(({name,message})=>name+' · '+message).join(' '));
    });
  }
  async function copy(content, confirmation = 'Copied to clipboard') {
    if (!content) return;
    try {await navigator.clipboard.writeText(content);setFlash(confirmation);}
    catch {setError('Clipboard unavailable. Select and copy the text directly.');}
  }
  function freeEnhance() {
    copy(enhancementPrompt(prompt.trim()),'Prompt copied. Paste it into ChatGPT.');
    window.open('https://chatgpt.com/','_blank','noopener,noreferrer');
  }
  function apiEnhance() {
    setRefineStatus('');
    return perform(async()=>{
      const data=await api('enhance',{prompt,provider:selectedEnhancer});
      setPrompt(current=>current===prompt?data.prompt:current);
      if(data.preserved) {
        setRefineStatus('Your detailed brief was kept intact.');
        return;
      }
      const fallback=data.fallback?.at(-1);
      setRefineStatus(fallback
        ? 'Your original brief was kept. '+(fallback.provider==='gemini'?'Gemini':fallback.provider)+
          (fallback.httpStatus?' HTTP '+fallback.httpStatus:'')+'. '+fallback.detail
        : data.provider==='local'?'Your original brief was kept.':
          'Prompt refined with '+(data.provider==='gemini'?'Gemini':data.provider)+'.');
    });
  }
  function showTrends() {setTab('trends');goTo('projects');}
  async function refreshTrends() {
    if (trendLoading) return;
    setTrendLoading(true);
    setTrendError('');
    try {setTrend(await api('trends',{}));}
    catch (failure) {setTrendError(failure.message);}
    finally {setTrendLoading(false);}
  }
  async function startCartoon(mode,resumeJobId) {
    if(!desktopStudio||cartoonStarting||cartoonJob?.status==='running') return;
    setCartoonStarting(true);setError('');
    try {
      setCartoonJob(await api('cartoon/start',resumeJobId?{resumeJobId}:{mode,brief:cartoonBrief,style:cartoonStyle}));
    } catch(failure) {setError(failure.message);}
    finally {setCartoonStarting(false);}
  }
  async function cancelCartoon() {
    if(!cartoonJob?.jobId||cartoonJob.status!=='running') return;
    try {setCartoonJob(await api('cartoon/cancel',{jobId:cartoonJob.jobId}));}
    catch(failure) {setError(failure.message);}
  }
  const cartoonGeminiReady=Boolean(snapshot.settings?.gemini&&snapshot.settings?.geminiFreeTier);

  return <main className="studio workflow-studio">
    <header className="topbar">
      <a href="/" className="brand-lockup" aria-label="Western Wildlife Studio home"><Mark/><span><strong>Western Wildlife Studio</strong><small>Wildlife & original stories</small></span></a>
      <div className="top-tools">
        <span className="local-status"><span className={'dot ' + (connected?'ready':'queued')}/>{connected?'Studio ready':'Connecting'}</span>
        <ChannelBadge connection={youtube} onOpen={()=>setSettingsOpen(true)}/>
        <DiagnosticsPanel/>
        <button type="button" className="subbutton settings-button" onClick={()=>setSettingsOpen(true)}><SlidersHorizontal size={17} aria-hidden="true"/>Settings</button>
      </div>
    </header>
    <div className="workflow-shell">
      <nav className="workflow-nav" aria-label="Studio navigation">
        {screens.map(([name,label,Icon])=><button type="button" className="workflow-nav-item" key={name}
          aria-current={(screen==='review'?'create':screen)===name?'page':undefined}
          onClick={()=>name==='projects' ? (setTab('queue'),goTo(name)) : goTo(name)}>
          <Icon size={20} aria-hidden="true"/><span>{label}</span>
        </button>)}
      </nav>
      <div className="workflow-stage" id="studio-stage" tabIndex={-1}>
        {!['projects','cartoons'].includes(screen) && <nav className="workflow-steps" aria-label="Video workflow">
          {steps.map(([name,label],index)=><button type="button" key={name} aria-current={screen===name?'step':undefined}
            disabled={name==='review'&&!project || name==='publish'&&!finished&&!receipt} onClick={()=>goTo(name)}>
            <span aria-hidden="true">{index+1}</span>{label}
          </button>)}
        </nav>}
        {error && <div role="alert" className="status-error"><CircleAlert size={17} aria-hidden="true"/><span>{error}</span><button type="button" className="icon-button" onClick={()=>setError('')} aria-label="Dismiss error"><X size={15} aria-hidden="true"/></button></div>}
        {connectionError && <div role="alert" className="status-error"><CircleAlert size={17} aria-hidden="true"/><span>Studio worker unavailable. {connectionError} Retrying…</span></div>}
        {screen!=='cartoons' && <GrowthPanel history={growthHistory} recommendation={growthRecommendation} summary={growthSummary}
          busy={busy} connected={connected} onCreateNext={()=>void createNextRecommended()} onReset={resetGrowthHistory}/>}
        {screen==='projects' && <Sidebar snapshot={snapshot} selected={project} onSelect={select} onNew={newProject} tab={tab} setTab={setTab}
          trend={shownTrend} trendLoading={trendLoading} trendError={trendError} onTrendRefresh={refreshTrends} onSettings={()=>setSettingsOpen(true)}
          onImport={desktopStudio?()=>ownedAction('owned-media/import',{}):undefined} onSavePreset={data=>ownedAction('owned-media/preset',data)}/>}
        {screen==='create' && <section className="panel workflow-section create-screen" aria-labelledby="create-heading">
          <h1 id="create-heading">Create a video</h1>
          <div className="workflow-actions create-actions">
            <button type="button" className="button-primary" aria-label="Next Animal Video" disabled={busy||!connected} onClick={()=>void createNextAnimalVideo()}>
              <Bird size={17} aria-hidden="true"/>Next Animal Video
            </button>
            <span className="muted">Next up: {nextAnimal.hookTitle || nextAnimal.title} · © {WILDLIFE_COPYRIGHT}</span>
          </div>
          <form className="create-form" onSubmit={prepare}>
            <div className="creation-options">
              <label htmlFor="production-mode">Production mode</label>
              <select id="production-mode" value={productionMode} onChange={event=>setProductionMode(event.target.value)}>
                <option value="">Automatic</option>
                <option value={KIDS_STORY}>Kids Story</option>
                <option value="universal_studio">Universal studio</option>
                <option value="wildlife_youtube">Wildlife and nature</option>
              </select>
            </div>
            <label htmlFor="prompt">Video prompt</label>
            <textarea id="prompt" rows={4} value={prompt} onChange={event=>setPrompt(event.target.value)} required
              aria-describedby="video-brief-help video-brief-length" aria-invalid={briefTooLong||undefined}
              placeholder={creatingKidsStory?'Pip and Luma help a thirsty seed grow in the woodland garden.':'Show how to fold a paper airplane'}/>
            <p id="video-brief-length" className="muted">{briefTooLong
              ?'Shorten the brief to '+briefLimit+' characters to continue.'
              :briefLength.toLocaleString('en-US')+' / '+briefLimit+' characters'}</p>
            <p id="video-brief-help" className="muted">{creatingKidsStory
              ?'Create a 16:9 episode with Pip and Luma. Try a lighthouse mystery, counting lanterns, growing a seed, or sharing berries.'
              :'Describe the video. For an authentic wildlife video, name the animal and the sound you want to hear — any brief is packaged with an interactive listening hook, e.g. “make a video of cows mooing” becomes “Pasture Cow Calls | Listen for the Low Bellow” with a “Count the Calls” on-screen cue.'}</p>
            {!creatingKidsStory&&<fieldset className="format-picker">
              <legend>Format</legend>
              <div className="format-options">{formats.map(([value,label,detail])=><label key={value}>
                <input type="radio" name="video-format" value={value} checked={format===value} onChange={()=>setFormat(value)}/>
                <span><strong>{label}</strong><small>{detail}</small></span>
              </label>)}</div>
            </fieldset>}
            {!creatingKidsStory&&<label className="terms-check paired-toggle">
              <input type="checkbox" checked={pairedFunnel} disabled={busy} onChange={event=>setPairedFunnel(event.target.checked)}/>
              <span>Generate Paired 8-Min Deep-Dive + Discovery Short
                <small className="muted"> From this prompt, Studio queues a 9-minute 16:9 Educational Deep-Dive and its matching 9:16 Discovery Short, both with Field Guide narration, a Listen &amp; Identify quiz and the full SEO package.</small>
              </span>
            </label>}
            <details className="project-sources create-more">
              <summary>Creation options</summary>
              <div className="creation-options">
                {Boolean(snapshot.ownedMedia?.presets?.length)&&<label>Brand preset
                  <select value={brandPresetId} onChange={event=>setBrandPresetId(event.target.value)}>
                    <option value="">Channel default</option>
                    {snapshot.ownedMedia.presets.map(preset=><option key={preset.id} value={preset.id}>{preset.name}</option>)}
                  </select>
                </label>}
                {!creatingKidsStory&&<><label htmlFor="media-treatment">Visuals and sound</label>
                <select id="media-treatment" value={localRender?'illustrated':sourceMode} disabled={localRender} onChange={event=>setSourceMode(event.target.value)}>
                  <option value="auto">Auto</option>
                  <option value="illustrated">Original animation</option>
                  <option value="recorded">Real sources only</option>
                </select></>}
                {supportsOffline&&<label className="terms-check">
                  <input type="checkbox" checked={offline} onChange={event=>{setOffline(event.target.checked);if(event.target.checked)setAutoPrivate(false);}}/>
                  Use offline illustrations and on-device narration
                </label>}
                {canChooseStoryPlanner&&snapshot.settings?.gemini&&<>
                  <label htmlFor="story-planner">Story planner</label>
                  <select id="story-planner" value={storyPlanner} onChange={event=>setStoryPlanner(event.target.value)}>
                    <option value="auto">Automatic</option>
                    <option value="gemini">Gemini</option>
                  </select>
                </>}
                {canChooseStoryboardImages&&<StoryboardImages images={storyboardImages} selected={storyboardImageIds}
                  onChange={setStoryboardImageIds} onImport={importStoryboardImages} busy={busy}/>}
                {productionMode==='universal_studio'&&!localRender && <>
                  <label className="terms-check">
                     <input type="checkbox" checked={autoPrivate} onChange={event=>setAutoPrivate(event.target.checked)}/>
                    Upload privately after media QA
                  </label>
                  {autoPrivate&&<>
                    <label htmlFor="auto-audience">Made for kids</label>
                    <select id="auto-audience" required value={autoAudience} onChange={event=>setAutoAudience(event.target.value)}>
                      <option value="">Choose audience</option><option value="yes">Yes</option><option value="no">No</option>
                    </select>
                    <label htmlFor="auto-disclosure">Contains realistic synthetic media</label>
                    <select id="auto-disclosure" required value={autoDisclosure} onChange={event=>setAutoDisclosure(event.target.value)}>
                      <option value="">Choose disclosure</option><option value="yes">Yes</option><option value="no">No</option>
                    </select>
                  </>}
                </>}
              </div>
            </details>
            <div className="workflow-actions create-actions">
              <button className="button-primary workflow-primary" type="submit" value="render" disabled={busy || !briefLength || briefTooLong || storyboardImagesIncomplete || !connected}>{busy?'Starting project…':'Create video'}<ChevronRight size={17} aria-hidden="true"/></button>
              <button className="subbutton" type="submit" value="preview" disabled={busy || !briefLength || briefTooLong || storyboardImagesIncomplete || !connected || productionMode==='universal_studio'&&autoPrivate}>Build preview</button>
            </div>
          </form>
          {!creatingKidsStory&&<details className="project-sources create-more"><summary>Prompt tools</summary>
            <div className="enhance-row">
              <button type="button" className="text-button" disabled={!prompt.trim()} onClick={freeEnhance}><Sparkles size={15} aria-hidden="true"/>Copy prompt for ChatGPT <ArrowUpRight size={13} aria-hidden="true"/></button>
              <button type="button" className="text-button" disabled={busy||!briefLength||briefTooLong||!connected} onClick={apiEnhance}><Sparkles size={15} aria-hidden="true"/>{selectedEnhancer==='gemini'?'Refine with Gemini':freeEnhancers.length?'Enhance with free-tier engines':'Refine locally'}</button>
            </div>
            {refineStatus && <p className="muted hint" role="status">{refineStatus}</p>}
          </details>}
        </section>}
        {screen==='cartoons'&&<section className="panel workflow-section cartoon-screen" aria-labelledby="cartoon-heading">
          <div className="screen-heading"><div><h1 id="cartoon-heading">Cartoon Studio</h1><p>Build an original series with recurring characters, voiced dialogue, animated shots, and resumable renders.</p></div></div>
          {!desktopStudio&&<p className="job-error" role="alert">Cartoon Studio rendering is available in the installed Windows app.</p>}
          <label htmlFor="cartoon-brief">Episode idea</label>
          <textarea id="cartoon-brief" rows={5} maxLength={5000} value={cartoonBrief} onChange={event=>setCartoonBrief(event.target.value)}
            placeholder="Mara and Zip follow a trail of lanterns to discover why the old harbor clock has stopped."/>
          <p className="muted">For a full episode, describe the story, important beats, and ending. The cast and series world stay consistent.</p>
          <label htmlFor="cartoon-style">Animation treatment</label>
          <select id="cartoon-style" value={cartoonStyle} onChange={event=>setCartoonStyle(event.target.value)} disabled={cartoonJob?.status==='running'}>
            <option value="painted-cel">Original painted cel animation</option>
            <option value="soft-dimensional">Soft dimensional 2D</option>
            <option value="dimensional-3d">Original dimensional 3D</option>
          </select>
          <div className="cartoon-actions">
            <button type="button" className="subbutton" disabled={!desktopStudio||cartoonStarting||cartoonJob?.status==='running'}
              onClick={()=>void startCartoon('pilot')}>{cartoonStarting?'Starting…':'Render 20-second pilot'}</button>
            <button type="button" className="button-primary" disabled={!desktopStudio||!cartoonGeminiReady||cartoonBrief.trim().length<12||cartoonStarting||cartoonJob?.status==='running'}
              onClick={()=>void startCartoon('full-episode')}>{cartoonStarting?'Starting…':'Create 25-minute episode'}</button>
          </div>
          <p className="muted">Full-episode planning uses the Gemini key already saved in Studio Settings, only when marked free-tier. It does not enable billing. Local Kokoro/Rhubarb speech tools are required for dialogue.</p>
          {cartoonJob?.status==='interrupted'||cartoonJob?.status==='failed'&&cartoonJob.jobId&&<button type="button" className="subbutton" disabled={cartoonStarting}
            onClick={()=>void startCartoon(undefined,cartoonJob.jobId)}>{cartoonStarting?'Resuming…':'Resume from last checkpoint'}</button>}
          {cartoonJob&&<section className="cartoon-job" aria-live="polite">
            <div className="screen-heading"><div><h2>{cartoonJob.title|| (cartoonJob.mode==='pilot'?'20-second pilot':'25-minute episode')}</h2>
              <p>{cartoonJob.status==='running'?'Rendering locally…':cartoonJob.status==='complete'?'Render complete and hash verified':cartoonJob.status==='cancelled'?'Render cancelled':cartoonJob.status==='failed'?'Render needs attention':'Queued'}</p></div>
              {cartoonJob.status==='running'&&<button type="button" className="subbutton" onClick={()=>void cancelCartoon()}>Cancel render</button>}
            </div>
            {cartoonJob.status==='running'&&<progress className="cartoon-progress" aria-label="Cartoon render in progress"/>}
            {cartoonJob.error&&<p className="job-error" role="alert">{cartoonJob.error}</p>}
            {cartoonJob.status==='complete'&&typeof cartoonJob.videoUrl==='string'&&cartoonJob.videoUrl.trim()&&<>
              <video className="cartoon-player" controls preload="metadata" src={cartoonJob.videoUrl.trim()}/>
              <p className="muted">{cartoonJob.fileName} · SHA-256 <code>{cartoonJob.sha256}</code></p>
            </>}
            {!!cartoonJob.log?.length&&<details className="project-sources"><summary>Render log</summary><ol className="cartoon-log">{cartoonJob.log.slice(-16).map((line,index)=><li key={index}>{line}</li>)}</ol></details>}
          </section>}
        </section>}
        {screen==='review' && <>
          <section className="panel workflow-section review-screen" aria-labelledby="review-heading">
            <div className="screen-heading"><div><h1 id="review-heading">Review video</h1>{project && <p>{projectSubject(project)} · {formatClock(project.durationSeconds)}</p>}</div>
              {project && <span className="ratio">{previewAr==='wide'?'16:9':'9:16'}</span>}
            </div>
            <ProjectProgress project={project} busy={busy} onAction={action} onRetry={()=>action(project?.lastAction==='render'?'resume-render':'retry')}/>
            {needsRebuild&&!activeStatuses.has(project.status)&&<p className="job-error" role="alert">{project.needsBriefReprepare?
              'This preview uses an older storyboard or artwork format. Rebuild it to apply the original brief.':
              'This older preview used illustrations and narration. Render the project to rebuild it with matching wildlife visuals and the recorded call.'}</p>}
            {canRender&&!needsRebuild&&<ReviewExports key={project.id} project={project} busy={busy} canRender onAction={action}/>}
            {hasPreview&&assets?.generatedPlan?.storyBrief?.fictional&&<p className="generation-note" role="status">
              This cut uses illustrated scenes and instrumental music{assets.generatedAudio?.narration?', with brief narration from the supplied scene directions':''}.
            </p>}
            {canRender && <div className="workflow-actions">
              <button type="button" className="button-primary workflow-primary" data-testid="render-final" disabled={busy}
                onClick={()=>action('render')}><Film size={17} aria-hidden="true"/>Render final MP4</button>
            </div>}
            {project?.mediaQa && <details className="project-sources">
              <summary>{project.mediaQa.passed
                ? (project.mediaQa.checks.some(check=>!check.passed&&check.warning)||project.mediaQa.warnings?.length?'Media QA passed with warnings':'Media QA passed')
                : 'Media QA blocked upload'}</summary>
              <ul>{project.mediaQa.checks.map(check=><li key={check.name}>{check.name} · {check.passed?'Passed':check.warning?'Warning — '+check.detail:check.detail}</li>)}</ul>
            </details>}
            {project?.automaticUpload?.message && <div className="generation-note" role="status">
              {project.automaticUpload.message}
              {['blocked','interrupted'].includes(project.automaticUpload.state)&&project.mediaQa?.passed&&
                <button type="button" className="subbutton" disabled={busy} onClick={()=>action('retry-upload')}>Retry exact private transfer</button>}
            </div>}
            {finished ? <FinalReview key={project.id+':'+project.export.sha256} project={project} busy={busy} onSave={body=>action('final-review',body)}/> :
              <div className={'preview-canvas ' + previewAr}>
                {hasPreview ? <div className="player-shell"><Suspense fallback={<p className="muted" role="status">Loading picture and sound…</p>}>
                  <Preview key={project.id} project={project} assets={assets}/>
                </Suspense></div> :
                  <div className="empty-preview"><Bird size={40} aria-hidden="true"/><h3>{project ?
                    ['failed','interrupted'].includes(project.status)||needsRebuild&&!activeStatuses.has(project.status)?'Preview unavailable':'Preparing your preview' : 'Choose a project'}</h3></div>}
              </div>}
            {project && <div className="preview-footer"><span><AudioLines size={16} aria-hidden="true"/>{finished?'Final MP4':hasPreview?'Remotion preview':activeStatuses.has(project.status)?'Preparing media':'Preview unavailable'}</span><span><Clock3 size={15} aria-hidden="true"/>{formatClock(project.durationSeconds)} · {finished?project.export?.frameRate??framesPerSecond(project):framesPerSecond(project)} fps</span></div>}
            {project?.seo && !needsRebuild && <Packaging key={JSON.stringify([project.id,project.seo.title,project.metadataEdits?.intro])}
              project={project} busy={busy} onSave={data=>action('metadata',data)} onCopy={copy}/>}
            {(!project || finished) && <div className="workflow-actions">
              {!project ? <button type="button" className="button-primary workflow-primary" onClick={newProject}>Create a project<ChevronRight size={17} aria-hidden="true"/></button> :
                <button type="button" className="button-primary workflow-primary" onClick={()=>goTo('publish')}>Continue to Publish<ChevronRight size={17} aria-hidden="true"/></button>}
            </div>}
            {!reviewingKidsStory&&(finished||hasPreview)&&assets && <SourcePreview key={project.id} project={project} busy={busy} onReplace={selection=>action('swap',selection)}/>}
            {project&&!needsRebuild&&<StoryboardEditor project={project} busy={busy||activeStatuses.has(project.status)} onSave={data=>action('storyboard',data)}
              ownedAssets={snapshot.ownedMedia?.assets} onUseOwned={data=>action('owned-visual',data)}/>}
            {canRender&&project.canUndoEdit&&<button type="button" className="subbutton" disabled={busy} onClick={()=>action('undo-edit')}>Undo saved edit</button>}
            {canRender&&!needsRebuild&&<ProjectMix project={project} library={snapshot.ownedMedia} busy={busy} onSave={data=>action('mix',data)}/>}
            {canRender&&!needsRebuild&&<SceneNarration key={project.id+':'+project.storyboard?.revision} project={project} library={snapshot.ownedMedia} busy={busy}
              onSave={data=>action('owned-narration',data)}/>}
            {finished&&<ReviewExports key={project.id} project={project} busy={busy} finished onAction={action}/>}
            {canRender&&(!project.offline||reviewingKidsStory)&&!receipt?.videoId&&!project.export&&<button type="button" className="subbutton" disabled={busy}
              onClick={()=>action('reprepare',{reviewFirst:true})}><RefreshCw size={16} aria-hidden="true"/>Rebuild preview</button>}
            {assets&&!needsRebuild&&<ProjectPlan project={project} onTrends={showTrends}/>}
          </section>
        </>}
        {screen==='publish' && <>
          <PostingCalendar calendar={snapshot.calendar} projects={snapshot.projects}
            onSave={async input=>{await api('calendar',input);await refresh();}} onOpen={(projectId,next)=>select(projectId,next)}/>
          <section className="panel workflow-section publish-screen" aria-labelledby="publish-heading">
            <div className="screen-heading"><div><h1 id="publish-heading">Publish video</h1>{project && <p>{project.seo?.title || projectSubject(project)}</p>}</div></div>
            {finished || receipt ? <>
              <UploadPanel key={project.id+':'+(project.export?.sha256??'')} api={api} project={project} connection={youtube} onConnect={()=>setSettingsOpen(true)} onQueued={refresh}/>
              {finished && <details className="project-sources export-files"><summary>Export files</summary>
                <DownloadPackage project={project}/>
                <button type="button" className="subbutton" disabled={busy} onClick={()=>action('open-output')}><FolderOpen size={16} aria-hidden="true"/>Open output folder</button>
              </details>}
            </> : <div className="publish-empty">
              <p>{project?'A final render is required before uploading.':'Create a video and render it to prepare an upload.'}</p>
              <button type="button" className="button-primary workflow-primary" onClick={()=>project?goTo('review'):newProject()}>{project?'Go to Review':'Create a project'}<ChevronRight size={17} aria-hidden="true"/></button>
            </div>}
          </section>
          {project?.seo && (finished||receipt) && <Packaging key={project.id} project={project} busy={busy} onCopy={copy} standalone/>}
          {deliveredProjects.length>0 && <section className="panel workflow-section publish-queue" aria-labelledby="publish-queue-heading">
            <h2 id="publish-queue-heading">Publishing queue</h2>
            {deliveredProjects.map(item=><ProjectRow key={item.id} project={item} selected={item.id===project?.id} onSelect={itemId=>select(itemId,'publish')}/>)}
          </section>}
        </>}
      </div>
    </div>
    {flash && <output className="toast" role="status"><Check size={17} aria-hidden="true"/>{flash}</output>}
    {settingsOpen && <Settings snapshot={snapshot} connection={youtube} onConnection={setYoutube} onClose={()=>setSettingsOpen(false)} onSaved={()=>{setSettingsOpen(false);refresh().catch(()=>{});setFlash('Settings saved');}}/>}
  </main>;
}
