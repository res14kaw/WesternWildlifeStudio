'use client';

import dynamic from 'next/dynamic';
import {useEffect,useRef,useState} from 'react';
import {
  Activity,ArrowDownToLine,ArrowUpRight,AudioLines,Bird,Check,ChevronRight,CircleAlert,Clapperboard,Clock3,Copy,FileText,Film,
  FolderOpen,Image as ImageIcon,Layers3,ListVideo,MapPin,Plus,RefreshCw,Shuffle,SlidersHorizontal,Sparkles,Trees,Wind,X,
} from 'lucide-react';
import {formatClock,projectSubject,enhancementPrompt} from '../lib/wildlife.mjs';
import {ChannelBadge,UploadPanel,YoutubeSetup} from './youtube-panel.jsx';

const Preview = dynamic(()=>import('../video/PlayerPreview.jsx'),{ssr:false,loading:()=> <p className="muted">Loading player…</p>});
const activeStatuses = new Set(['queued','preparing','rendering','swapping']);
const jobLabels = {ready:'Ready',finished:'Exported',failed:'Needs attention',interrupted:'Interrupted',queued:'Queued',preparing:'Preparing',rendering:'Rendering',swapping:'Updating'};
const workspaceViews = [['queue','Projects',ListVideo],['vault','Asset vault',FolderOpen],['trends','YouTube trends',Activity],['brand','Brand kit',Layers3]];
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
const packageFiles = [['video','video.mp4'],['title','title.txt'],['description','description.txt'],['tags','tags.txt'],['thumbnail','thumbnail.png']];
const vibeLabels = {ambient:'Ambient soundscape',asmr:'Ambient soundscape',dramatic:'Dramatic documentary',documentary:'Mini documentary','mini-documentary':'Mini documentary','fast-fact':'Fast facts','fast-fact-viral':'Fast facts',relaxing:'Relaxation',relaxation:'Relaxation'};

async function api(path, body) {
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
      <header className="section-head drawer-heading"><div><h2 id="settings-heading">Free API &amp; Keys Vault</h2><p>Local studio settings</p></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings" autoFocus><X size={21}/></button>
      </header>
      <div className="preferences-body">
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

function Sidebar({snapshot,selected,onSelect,onNew,tab,setTab,trend,trendLoading,trendError,onTrendRefresh,onSettings}) {
  return <aside className="sidebar panel" id="workspace" tabIndex={-1}>
    <div className="section-head"><h2>Workspace</h2><button aria-label="New project" title="New project" className="icon-button" onClick={onNew}><Plus size={19} aria-hidden="true"/></button></div>
    <nav className="side-tabs" aria-label="Workspace views">
      {workspaceViews.map(([id,label,Icon])=><button key={id} className={tab===id ? 'selected' : ''} aria-pressed={tab===id} onClick={()=>setTab(id)}><Icon size={16} aria-hidden="true"/><span>{label}</span></button>)}
    </nav>
    {tab === 'queue' && <div className="queue">
      <h3>Projects <span>{snapshot.projects.length}</span></h3>
      {!snapshot.projects.length && <p className="muted hint">Your prepared and exported projects appear here.</p>}
      {snapshot.projects.map(item=><button key={item.id} className={'project-row' + (selected?.id===item.id ? ' selected' : '')} aria-pressed={selected?.id===item.id} onClick={()=>onSelect(item.id)}>
        <div className="project-icon">{item.assets?.photos?.[0] ? <img src={item.assets.photos[0].url} alt=""/> : <Bird size={16} aria-hidden="true"/>}</div>
        <div className="project-info"><strong>{projectSubject(item)}</strong><span>{item.format==='short'?'Short':'Landscape'} · {formatClock(item.durationSeconds)}</span></div>
        <span className={'dot ' + item.status} title={jobLabels[item.status]} aria-label={jobLabels[item.status]}/>
      </button>)}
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
      <Mark large/><h3>{snapshot.brand?.name || 'Quiet Interval'}</h3><p>Wildlife documentary</p>
      <div className="swatches">{(snapshot.brand?.colors || []).map(color=><div key={color} style={{background:color}} title={color}/>)}</div>
      <div className="brand-spec">Photographic imagery, real field audio and editorial field notes.</div>
    </div>}
  </aside>;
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
  const requested = typeof location==='string' ? location : location?.label || location?.state || location?.region;
  const locationLabel = location?.requested === false || location?.inferred ? 'Planned backdrop' : 'Requested backdrop';
  const habitat = location?.habitat || species?.habitat || project.setting;
  const mood = typeof vibe === 'string' ? (vibeLabels[vibe] || vibe.replace(/[-_]/g,' ')) : vibe?.label;
  const primaryVisual = assets?.clips?.[0] || assets?.photos?.[0];
  const tags = [
    [Bird,species?'Species':'Subject',projectSubject(project)],
    [Trees,species?'Habitat':'Setting',habitat],
    [MapPin,locationLabel,requested || (species?'Species range':null)],
    [Wind,'Treatment',mood || (project.format==='short'?'Short':'Ambient soundscape')],
  ].filter(([, ,value])=>Boolean(value));

  return <section className="project-plan" aria-label="Project plan and source locations">
    <dl className="plan-tags">{tags.map(([Icon,label,value])=><div className="plan-tag" key={label}><Icon size={16} aria-hidden="true"/><div><dt>{label}</dt><dd>{value}</dd></div></div>)}</dl>
    {assets && <details className="project-sources" open>
      <summary>Source locations</summary>
      <div className="source-table">
        <SourceLine label={assets.clips?.[0]?'Lead footage':'Lead photo'} asset={primaryVisual} icon={ImageIcon}/>
        <SourceLine label={species?'Animal recording':'Featured sound'} asset={assets.call} icon={AudioLines}/>
        <SourceLine label={assets.ambience?.audioRole==='music'?'Music':'Ambience bed'} asset={assets.ambience} icon={Wind}/>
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
    <h3>Upload package</h3>
    <div className="package-grid">{packageFiles.map(([key,name])=>files[key] &&
      <a className="package-file" href={'/api/projects/' + project.id + '/download/' + key} download key={key}>
        {key==='video' ? <Film size={14} aria-hidden="true"/> : key==='thumbnail' ? <ImageIcon size={14} aria-hidden="true"/> : <FileText size={14} aria-hidden="true"/>}
        <span>{key==='thumbnail' && typeof files[key]==='string' && files[key].endsWith('.jpg') ? 'thumbnail.jpg' : name}</span><ArrowDownToLine size={13} aria-hidden="true"/>
      </a>)}</div>
  </div>;
}

export default function Studio() {
  const [snapshot,setSnapshot] = useState({projects:[],vault:[],settings:{}});
  const [id,setId] = useState('');
  const [isNew,setNew] = useState(false);
  const [prompt,setPrompt] = useState('');
  const [tab,setTab] = useState('queue');
  const [metadataTab,setMetadataTab] = useState('description');
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [flash,setFlash] = useState('');
  const [refineStatus,setRefineStatus]=useState('');
  const [connected,setConnected] = useState(false);
  const [youtube,setYoutube] = useState(null);
  const [trend,setTrend] = useState(null);
  const [trendLoading,setTrendLoading] = useState(true);
  const [trendError,setTrendError] = useState('');

  const project = isNew ? null : snapshot.projects.find(row=>row.id===id) || snapshot.projects[0];
  const assets = project?.assets;
  const isActive = activeStatuses.has(project?.status);
  const canRender = Boolean(assets && project.thumbnailUrl && !isActive);
  const seo = project?.seo;
  const previewAr = project?.format==='long' ? 'wide' : 'portrait';
  const freeEnhancers=['groq','gemini','openRouter','pollinations'].filter(key=>snapshot.settings?.[key]);
  const selectedEnhancer=freeEnhancers.length===1?freeEnhancers[0]:undefined;
  const savedTrend = snapshot.trends;
  const shownTrend = trend && (!savedTrend || (trend.checkedAt===savedTrend.checkedAt && ['unavailable','stale'].includes(trend.status)))
    ? trend : savedTrend || trend;

  async function refresh() {
    const data = await api('studio');
    setSnapshot(data);
    setConnected(true);
  }

  useEffect(()=>{
    let ended = false;
    function poll() {
      api('studio').then(data=>{if(!ended){setSnapshot(data);setConnected(true);}}).catch(()=>{if(!ended)setConnected(false);});
    }
    poll();
    void api('youtube/status').then(data=>{if(!ended)setYoutube(data);}).catch(()=>{});
    const interval=setInterval(poll,1500);
    api('trends').then(data=>{if(!ended)setTrend(data);}).catch(()=>{}).finally(()=>{if(!ended)setTrendLoading(false);});
    return ()=>{ended=true;clearInterval(interval);};
  },[]);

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

  function select(projectId) {setId(projectId);setNew(false);setError('');}
  function newProject() {setPrompt('');setNew(true);setError('');document.getElementById('prompt')?.focus();}
  async function prepare(event) {
    event.preventDefault();
    const renderAfterPrepare=event.nativeEvent.submitter?.value!=='preview';
    await perform(async()=>{
      const item=await api('projects',{prompt,renderAfterPrepare,openOutput:renderAfterPrepare});
      select(item.id);setTab('queue');await refresh();
    });
  }
  async function action(name, body = {}) {
    if (!project) return;
    await perform(async()=>{
      await api('projects/' + project.id + '/' + name,body);
      if (name==='open-output') setFlash('Opened output folder');
      else await refresh();
    });
  }
  async function copy(content, confirmation = 'Copied to clipboard') {
    if (!content) return;
    try {await navigator.clipboard.writeText(content);setFlash(confirmation);}
    catch {setError('Clipboard unavailable. Select and copy the text directly.');}
  }
  function freeEnhance() {
    const instruction = enhancementPrompt(prompt.trim());
    copy(instruction,'Prompt copied. Paste it into ChatGPT.');
    window.open('https://chatgpt.com/','_blank','noopener,noreferrer');
  }
  function apiEnhance() {
    setRefineStatus('');
    return perform(async()=>{
      const data=await api('enhance',{prompt,provider:selectedEnhancer});
      setPrompt(data.prompt);
      const fallback=data.fallback?.at(-1);
      setRefineStatus(fallback
        ? 'Local refinement. '+(fallback.provider==='gemini'?'Gemini':fallback.provider)+
          (fallback.httpStatus?' HTTP '+fallback.httpStatus:'')+'. '+fallback.detail
        : 'Prompt refined with '+(data.provider==='gemini'?'Gemini':data.provider || 'the local engine')+'.');
    });
  }
  function showTrends() {
    setTab('trends');
    const workspace = document.getElementById('workspace');
    workspace?.focus({preventScroll:true});
    workspace?.scrollIntoView({block:'nearest'});
  }
  async function refreshTrends() {
    if (trendLoading) return;
    setTrendLoading(true);
    setTrendError('');
    try {setTrend(await api('trends',{}));}
    catch (failure) {setTrendError(failure.message);}
    finally {setTrendLoading(false);}
  }

  const copyText = metadataTab==='description' ? seo?.description : metadataTab==='tags' ? seo?.tags?.join(', ') : seo?.chapters;
  const finished = project?.status==='finished';
  const sourceCount = (assets?.photos?.length || 0) + (assets?.alternates?.length || 0);
  return <main className="studio">
    <header className="topbar">
      <a href="/" className="brand-lockup" aria-label="Western Wildlife Studio home"><Mark/><span><strong>Western Wildlife Studio</strong><small>Quiet Interval</small></span></a>
      <div className="top-tools">
        <span className="local-status"><span className={'dot ' + (connected?'ready':'queued')}/>{connected?'Local studio':'Connecting'}</span>
        <button className="subbutton top-trends" onClick={showTrends}><Activity size={16} aria-hidden="true"/> Trends</button>
        <ChannelBadge connection={youtube} onOpen={()=>setSettingsOpen(true)}/>
        <button className="subbutton settings-button" onClick={()=>setSettingsOpen(true)}><SlidersHorizontal size={16} aria-hidden="true"/>Settings</button>
      </div>
    </header>
    <div className="studio-grid">
      <Sidebar snapshot={snapshot} selected={project} onSelect={select} onNew={newProject} tab={tab} setTab={setTab}
        trend={shownTrend} trendLoading={trendLoading} trendError={trendError} onTrendRefresh={refreshTrends} onSettings={()=>setSettingsOpen(true)}/>
      <div className="center">
        <section className="panel compose">
          <h1>Build a video</h1>
          <form onSubmit={prepare}>
            <label htmlFor="prompt" className="sr-only">Video prompt</label>
            <div className="prompt-box"><Sparkles size={19} aria-hidden="true"/><input id="prompt" value={prompt} onChange={event=>setPrompt(event.target.value)} maxLength={600} placeholder="Describe a subject, setting and format"/><button type="submit" value="render" className="button-primary" disabled={busy || !prompt.trim() || !connected}>Create video <ChevronRight size={17} aria-hidden="true"/></button></div>
            <button type="submit" value="preview" className="text-button" disabled={busy || !prompt.trim() || !connected}>Prepare preview</button>
          </form>
          <div className="enhance-row">
            <button className="text-button" disabled={!prompt.trim()} onClick={freeEnhance} title="Copy the enhancement prompt and open ChatGPT for you to paste it"><Sparkles size={14} aria-hidden="true"/> Open ChatGPT &amp; copy prompt <ArrowUpRight size={13} aria-hidden="true"/></button>
            <button className="text-button" disabled={busy||!prompt.trim()||!connected} onClick={apiEnhance}><Sparkles size={14} aria-hidden="true"/>{selectedEnhancer==='gemini'?'Refine with Gemini':freeEnhancers.length?'Enhance with free-tier engines':'Refine locally'}</button>
          </div>
          {refineStatus && <p className="muted hint" role="status">{refineStatus}</p>}
        </section>
        <section className="panel preview-panel">
          <div className="section-head">
            <div className="preview-heading"><Film size={17} aria-hidden="true"/><h2>Remotion preview</h2></div>
            <div className="preview-actions">{assets && <button className="subbutton" disabled={isActive || busy || sourceCount<2} onClick={()=>action('swap')} title="Rotate to another verified photo"><Shuffle size={15} aria-hidden="true"/> Swap photo</button>}
            {project && <span className="ratio">{previewAr==='wide'?'16:9':'9:16'}</span>}</div>
          </div>
          {error && <div role="alert" className="status-error"><CircleAlert size={17} aria-hidden="true"/><span>{error}</span><button className="icon-button" onClick={()=>setError('')} aria-label="Dismiss error"><X size={14} aria-hidden="true"/></button></div>}
          <div className={'preview-canvas ' + previewAr}>
            {assets ? <div className="player-shell"><Preview key={project.id} project={project} assets={assets}/></div> :
              <div className="empty-preview"><span className="sight"><Bird size={44} strokeWidth={1.1} aria-hidden="true"/></span>
              <h3>{project ? projectSubject(project) : 'Your video preview'}</h3>
              <p>{project ? project.message : 'Prepare a prompt to preview sourced visuals and audio.'}</p></div>}
          </div>
          {project && <div className="preview-footer"><span><AudioLines size={16} aria-hidden="true"/>{assets ? (assets.ambience?.audioRole==='music'?'Music and ambience':'Sourced audio') : (jobLabels[project.status] || 'Preparing')}</span><span><Clock3 size={15} aria-hidden="true"/>{formatClock(project.durationSeconds)} · 30 fps</span></div>}
          {project && <ProjectPlan project={project} onTrends={showTrends}/>}
        </section>
      </div>
      <aside className="panel delivery">
        <div className="section-head"><div className="preview-heading"><Clapperboard size={17} aria-hidden="true"/><h2>YouTube export</h2></div></div>
        <div className="thumbnail-box">
          {project?.thumbnailUrl ? <img src={project.thumbnailUrl} alt={'Thumbnail featuring ' + projectSubject(project)}/> :
            <div><ImageIcon size={27} strokeWidth={1.3} aria-hidden="true"/><span>Thumbnail preview</span></div>}
        </div>
        <div className="metadata-block">
          <div className="field-head"><h3>Video title</h3><button className="icon-button" disabled={!seo} onClick={()=>copy(seo?.title)} aria-label="Copy video title"><Copy size={14} aria-hidden="true"/></button></div>
          <div className={'title-field ' + (!seo?'muted':'')}>{seo?.title || 'Title appears after preparation'}</div>
        </div>
        <div className="metadata-block">
          <div className="meta-tabs" aria-label="YouTube metadata">{['description','tags','chapters'].map(item=><button className={metadataTab===item?'selected':''} aria-pressed={metadataTab===item} key={item} onClick={()=>setMetadataTab(item)}>{item}</button>)}
          <button className="icon-button copy-meta" disabled={!copyText} onClick={()=>copy(copyText)} aria-label={'Copy ' + metadataTab}><Copy size={14} aria-hidden="true"/></button></div>
          <pre className={'copy-text ' + (!copyText?'muted':'')}>{copyText || (seo&&metadataTab==='chapters'?'Chapters are available for landscape projects.':'Metadata and source credits appear here.')}</pre>
        </div>
        <div className="export-controls">
          {project && <div className="job-status"><span>{project.message}</span>{isActive&&<span>{project.progress}%</span>}</div>}
          {isActive && <progress max="100" value={project.progress} aria-label="Project progress"/>}
          {project?.error && <p className="job-error" role="alert">{project.error}</p>}
          {['failed','interrupted'].includes(project?.status) && <button className="subbutton retry" disabled={busy} onClick={()=>action('retry')}><RefreshCw size={14} aria-hidden="true"/>Retry project</button>}
          {finished && <p className="success"><Check size={16} aria-hidden="true"/><span>{Number.isFinite(project.export?.integratedLufs) ? project.export.integratedLufs + ' LUFS · ' : ''}Verified MP4 and upload package.</span></p>}
          {finished ? <button className="button-primary render-button" disabled={busy} onClick={()=>action('open-output')}><FolderOpen size={17} aria-hidden="true"/><span>Open Output Folder</span></button> :
            <button className="button-primary render-button" disabled={!canRender || busy} onClick={()=>action('render',{openOutput:true})}><ArrowDownToLine size={17} aria-hidden="true"/><span>Render &amp; Open Output Folder</span></button>}
          <p className="export-note">Local MP4, stereo audio, thumbnail and source credits.</p>
          <DownloadPackage project={project}/>
          {finished && <UploadPanel key={project.id} api={api} project={project} connection={youtube} onConnect={()=>setSettingsOpen(true)} onQueued={refresh}/>} 
        </div>
      </aside>
    </div>
    {flash && <output className="toast" role="status"><Check size={17} aria-hidden="true"/>{flash}</output>}
    {settingsOpen && <Settings snapshot={snapshot} connection={youtube} onConnection={setYoutube} onClose={()=>setSettingsOpen(false)} onSaved={()=>{setSettingsOpen(false);refresh().catch(()=>{});setFlash('Settings saved');}}/>}
  </main>;
}
