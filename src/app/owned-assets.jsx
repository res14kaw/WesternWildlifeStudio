'use client';

import {useId,useState} from 'react';
import {FileAudio,Film,FolderPlus,Image as Picture,Palette,SlidersHorizontal} from 'lucide-react';
import './owned-assets.css';

const emptyPreset={name:'',titleText:'',accent:'#D6AD68',logoId:null};
const emptyMix={voiceDb:0,musicDb:0,ambienceDb:0,musicAssetId:null,ambienceAssetId:null};
const kindNames={photo:'Photo',clip:'Clip',audio:'Audio'};
const kindIcons={photo:Picture,clip:Film,audio:FileAudio};

function assetDetails(asset) {
  if(asset.kind==='audio') return `${Number(asset.duration).toFixed(1)} s audio`;
  const resolution=`${asset.width} × ${asset.height}`;
  return asset.kind==='clip'?`${resolution} · ${Number(asset.duration).toFixed(1)} s silent footage`:resolution;
}

function PresetEditor({preset,assets,busy,onSave,onCancel}) {
  const [draft,setDraft]=useState(preset??emptyPreset);
  const update=(field,value)=>setDraft(current=>({...current,[field]:value}));
  const logo=assets.find(asset=>asset.id===draft.logoId);
  return <form className="owned-form" onSubmit={event=>{event.preventDefault();onSave(draft);}}>
    <label>Preset name <input required maxLength={40} value={draft.name} onChange={event=>update('name',event.target.value)}/></label>
    <label>On-screen title <input maxLength={64} placeholder="Use the project title" value={draft.titleText}
      onChange={event=>update('titleText',event.target.value)}/></label>
    <label className="owned-color">Accent color <input type="color" value={draft.accent} onChange={event=>update('accent',event.target.value)}/></label>
    <label>Logo <select value={draft.logoId??''} onChange={event=>update('logoId',event.target.value||null)}>
      <option value="">No logo</option>
      {assets.filter(asset=>asset.kind==='photo').map(asset=><option key={asset.id} value={asset.id}>{asset.label}</option>)}
    </select></label>
    {logo&&<img className="owned-logo" src={logo.url} alt="Selected logo"/>}
    <div className="owned-actions">
      <button className="subbutton" type="submit" disabled={busy}>Save preset</button>
      <button className="text-button" type="button" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

export function OwnedAssets({library={},busy,onImport,onSavePreset}) {
  const [preview,setPreview]=useState(null);
  const [editor,setEditor]=useState(null);
  const [error,setError]=useState('');
  const [rejected,setRejected]=useState([]);
  const {assets=[],presets=[]}=library??{};
  const selected=assets.find(asset=>asset.id===preview);
  const run=async action=>{
    setError('');
    try {return await action();}
    catch(problem) {setError(problem.message||'The library action could not be completed.');return null;}
  };
  const importMedia=async()=>{
    setRejected([]);
    const result=await run(onImport);
    if(result?.rejected?.length) setRejected(result.rejected);
  };
  const savePreset=async draft=>{
    const result=await run(()=>onSavePreset(draft));
    if(result!==null) setEditor(null);
  };
  return <div className="owned-library">
    <div className="owned-heading">
      <h3>My media <span>{assets.length}</span></h3>
      <button className="subbutton" type="button" disabled={busy||!onImport} onClick={importMedia}>
        <FolderPlus size={14} aria-hidden="true"/> {busy?'Working…':'Import files'}
      </button>
    </div>
    {error&&<p className="owned-error" role="alert">{error}</p>}
    {rejected.length>0&&<ul className="owned-error" role="alert">
      {rejected.map(({name,message},index)=><li key={`${name}-${index}`}>{name} · {message}</li>)}
    </ul>}
    {assets.length===0?<p className="owned-hint">Import photos, silent picture from video clips, or audio you have rights to use.</p>
      :<ul className="owned-items">{assets.map(asset=>{
        const Icon=kindIcons[asset.kind];
        return <li key={asset.id}><button type="button" aria-pressed={preview===asset.id} onClick={()=>setPreview(preview===asset.id?null:asset.id)}>
          <span className="asset-icon"><Icon size={15} aria-hidden="true"/></span>
          <span><strong title={asset.label}>{asset.label}</strong><small>{kindNames[asset.kind]} · {assetDetails(asset)}</small></span>
        </button></li>;
      })}</ul>}
    {selected&&<div className="owned-preview" key={selected.id}>
      {selected.kind==='photo'?<img src={selected.url} alt={selected.label}/>:selected.kind==='clip'
        ?<video src={selected.url} controls muted playsInline preload="metadata" aria-label={selected.label}/>
        :<audio src={selected.url} controls preload="metadata" aria-label={selected.label}/>}
      {!selected.sceneReady&&selected.kind!=='audio'&&<p className="owned-hint">
        {selected.kind==='photo'?'Available for logos. This photo is below the native scene requirements.'
          :'This clip is below the native scene requirements.'}
      </p>}
    </div>}
    <div className="owned-heading">
      <h3><Palette size={14} aria-hidden="true"/> Brand presets</h3>
      <button className="subbutton" type="button" disabled={busy||!onSavePreset} onClick={()=>setEditor(emptyPreset)}>New</button>
    </div>
    {presets.length>0&&<ul className="owned-presets">
      {presets.map(preset=><li key={preset.id}>
        <button className="text-button" type="button" onClick={()=>setEditor(preset)}>
          <i style={{background:preset.accent}} aria-hidden="true"/>{preset.name}
        </button>
      </li>)}
    </ul>}
    {editor&&<PresetEditor key={editor.id??'new'} preset={editor} assets={assets} busy={busy}
      onSave={savePreset} onCancel={()=>setEditor(null)}/>}
  </div>;
}

function Gain({label,value,change,disabled}) {
  const id=useId();
  return <div className="owned-gain">
    <label htmlFor={id}>{label}</label><output htmlFor={id}>{value>0?'+':''}{value} dB</output>
    <input id={id} type="range" min={-24} max={12} step={0.5} value={value} disabled={disabled}
      onChange={event=>change(event.target.valueAsNumber)}/>
  </div>;
}

function MixEditor({project,library,busy,onSave}) {
  const [mix,setMix]=useState({...emptyMix,...project.mixSettings});
  const [brand,setBrand]=useState(project.brandPresetId??'');
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const {assets=[],presets=[]}=library??{};
  const tracks=assets.filter(asset=>asset.kind==='audio'&&asset.duration>=2.2);
  const wildlife=project.productionMode==='wildlife_youtube';
  const set=(field,value)=>setMix(current=>({...current,[field]:value}));
  const previous={...emptyMix,...project.mixSettings};
  const dirty=brand!==(project.brandPresetId??'')||Object.keys(emptyMix).some(key=>previous[key]!==mix[key]);
  const save=async event=>{
    event.preventDefault();setError('');setSaving(true);
    try {await onSave({brandPresetId:brand||null,mixSettings:mix});}
    catch(problem) {setError(problem.message||'The project settings could not be saved.');}
    finally {setSaving(false);}
  };
  return <form className="owned-form" onSubmit={save}>
    <label>Brand preset <select value={brand} onChange={event=>setBrand(event.target.value)} disabled={busy||saving}>
      <option value="">Studio default</option>
      {presets.map(preset=><option key={preset.id} value={preset.id}>{preset.name}</option>)}
    </select></label>
    {[['musicAssetId','Music',wildlife?'Project soundtrack':'Original score'],
      ['ambienceAssetId','Ambience',wildlife?'Project ambience':'No separate ambience']].map(([field,label,defaultText])=><label key={field}>
      {label} source <select value={mix[field]??''} onChange={event=>set(field,event.target.value||null)} disabled={busy||saving}>
        <option value="">{defaultText}</option>
        {tracks.map(asset=><option key={asset.id} value={asset.id}>{asset.label}</option>)}
      </select>
    </label>)}
    <Gain label={wildlife?'Featured call':'Dialogue'} value={mix.voiceDb} change={value=>set('voiceDb',value)} disabled={busy||saving}/>
    <Gain label="Music gain" value={mix.musicDb} change={value=>set('musicDb',value)} disabled={busy||saving}/>
    <Gain label="Ambience gain" value={mix.ambienceDb} change={value=>set('ambienceDb',value)} disabled={busy||saving}/>
    <p className="owned-hint">Gains are relative to the default mix. Output loudness is normalized after mixing.</p>
    {error&&<p className="owned-error" role="alert">{error}</p>}
    <button className="subbutton" type="submit" disabled={!dirty||busy||saving||!onSave}>{saving?'Saving…':'Save project settings'}</button>
  </form>;
}

export function ProjectMix({project,library,busy,onSave}) {
  if(!project) return null;
  const saved=JSON.stringify([project.id,project.brandPresetId??null,project.mixSettings??emptyMix]);
  return <details className="project-sources owned-mix">
    <summary><SlidersHorizontal size={14} aria-hidden="true"/> Project brand and audio mix</summary>
    <MixEditor key={saved} project={project} library={library} busy={busy} onSave={onSave}/>
  </details>;
}
