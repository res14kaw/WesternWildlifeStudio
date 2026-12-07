'use client';

import {useMemo,useState} from 'react';
import {ArrowDown,ArrowUp,Clapperboard,RotateCcw,Undo2} from 'lucide-react';
import {maximumStoryboardCaption,maximumStoryboardText,storyboardFor} from '../lib/storyboard-edits.mjs';
import {previewPlaybackUrl} from '../video/preview-media.mjs';
import './storyboard-editor.css';

const scenesPerPage=8;
const maximumRequestBytes=60_000;

function formatSeconds(frames,fps) {
  return String(Number((frames/fps).toFixed(3)));
}

function initialRows(model) {
  return model.scenes.map(row=>({...row,seconds:formatSeconds(row.durationFrames,model.fps),replacement:''}));
}

function CaptionField({value,onChange,automatic='spoken words'}) {
  return <div className="storyboard-caption">
    <label><span>On-screen caption</span>
      <textarea rows={2} maxLength={maximumStoryboardCaption} value={value??''}
        placeholder={value===null?`Follows ${automatic}`:'Empty hides the caption'}
        onChange={event=>onChange(event.target.value)}/>
    </label>
    {value!==null&&<button type="button" className="text-button" onClick={()=>onChange(null)}>Use {automatic}</button>}
  </div>;
}

function VisualField({row,onChange}) {
  if(!row.visual) return null;
  const {visual}=row;
  const chosen=visual.choices.find(item=>item.key===row.replacement)??visual;
  const url=previewPlaybackUrl(chosen.url);
  const excerpt=Number.isFinite(chosen.start)?`#t=${chosen.start}${Number.isFinite(chosen.end)?`,${chosen.end}`:''}`:'';
  return <div className="storyboard-visual">
    {url&&(chosen.video?<video key={url+excerpt} src={url+excerpt} preload="none" controls muted playsInline aria-label={chosen.label}/>:
      <img src={url} alt={chosen.label} loading="lazy"/>)}
    {visual.choices.length>0&&<label><span>Visual</span>
      <select value={row.replacement} onChange={event=>onChange(event.target.value)}>
        <option value="">Current · {visual.label}</option>
        {visual.choices.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
      </select>
    </label>}
  </div>;
}

function OwnedVisualField({available,disabled,onUse}) {
  const [selection,setSelection]=useState('');
  const asset=available.find(item=>item.id===selection);
  if(!available.length||!onUse) return null;
  return <div className="storyboard-visual storyboard-owned">
    <label><span>Choose from My media</span>
      <select value={asset?.id??''} onChange={event=>setSelection(event.target.value)} disabled={disabled}>
        <option value="">Select an imported visual</option>
        {available.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
      </select>
    </label>
    {asset&&<>
      {asset.kind==='clip'?<video key={asset.id} src={asset.url} controls muted playsInline preload="none" aria-label={asset.label}/>:
        <img src={asset.url} alt={asset.label}/>}
      <button type="button" className="subbutton" disabled={disabled} onClick={()=>onUse(asset.id)}>Apply imported visual</button>
    </>}
    {disabled&&<p>Apply or reset the pending scene edits before replacing this visual.</p>}
  </div>;
}

function SceneFields({row,model,update,ownedAssets,onUseOwned,dirty}) {
  const setLine=(index,patch)=>update({lines:row.lines.map((line,position)=>position===index?{...line,...patch}:line)});
  return <div className="storyboard-fields">
    <label className="storyboard-duration"><span>Duration (seconds)</span>
      <input type="number" required min={Math.min(1,row.durationFrames/model.fps)} max={Math.max(60,row.durationFrames/model.fps)} step="any"
        value={row.seconds} onChange={event=>update({seconds:event.target.value},'duration')}/>
    </label>
    {row.lines?row.lines.map((line,index)=><div className="storyboard-dialogue" key={index}>
      <label><span>{line.speaker==='pip'?'Pip':line.speaker==='luma'?'Luma':line.speaker||'Character'} dialogue</span>
        <textarea rows={2} required maxLength={maximumStoryboardText} value={line.text}
          onChange={event=>setLine(index,{text:event.target.value})}/>
      </label>
      <CaptionField value={line.caption} onChange={caption=>setLine(index,{caption})}/>
    </div>):<>
      {!model.muted&&<label><span>Narration</span>
        <textarea rows={3} maxLength={maximumStoryboardText} value={row.narrationText}
          onChange={event=>update({narrationText:event.target.value},'narration')}/>
      </label>}
      <CaptionField value={row.caption} automatic={model.muted?'scene text':'spoken words'} onChange={caption=>update({caption},'caption')}/>
    </>}
    <VisualField row={row} onChange={replacement=>update({replacement})}/>
    {row.allowOwned&&<OwnedVisualField available={ownedAssets} disabled={dirty} onUse={onUseOwned}/>}
  </div>;
}

function saveRequest(rows,model) {
  const originals=new Map(model.scenes.map(row=>[row.id,row]));
  const edits=[];
  let total=0;
  for(const [index,row] of rows.entries()) {
    const original=originals.get(row.id);
    const edit={id:row.id};
    const frames=Math.round(Number(row.seconds)*model.fps);
    if(!Number.isSafeInteger(frames)||frames!==original.durationFrames&&(frames<model.fps||frames>60*model.fps)) {
      throw new Error(`Set scene ${index+1} to a duration between 1 and 60 seconds.`);
    }
    total+=frames;
    if(frames!==original.durationFrames) edit.durationFrames=frames;
    if(row.lines) {
      if(row.lines.some(line=>!line.text.trim())) throw new Error(`Enter spoken words for each line in scene ${index+1}.`);
      const lines=row.lines.flatMap((line,lineIndex)=>{
        const previous=original.lines[lineIndex];
        const changed={index:lineIndex};
        if(line.text!==previous.text) changed.text=line.text;
        if(line.caption!==previous.caption) changed.caption=line.caption;
        return Object.keys(changed).length>1?[changed]:[];
      });
      if(lines.length) edit.lines=lines;
    } else {
      if(row.narrationText!==original.narrationText) edit.narrationText=row.narrationText;
      if(row.caption!==original.caption) edit.caption=row.caption;
      if(row.replacement) edit.visual={currentKey:row.visual.key,replacementKey:row.replacement};
    }
    if(Object.keys(edit).length>1) edits.push(edit);
  }
  if(total/model.fps<4||total/model.fps>model.maxSeconds) throw new Error(`Keep the full storyboard between 4 and ${model.maxSeconds} seconds.`);
  const input={revision:model.revision,order:rows.map(row=>row.id),edits};
  if(new TextEncoder().encode(JSON.stringify(input)).length>maximumRequestBytes) {
    throw new Error('The edit is too large to save together. Undo a few changes and save in smaller groups.');
  }
  return input;
}

function Editor({model,busy,onSave,ownedAssets,onUseOwned}) {
  const [draft,setDraft]=useState(()=>({rows:initialRows(model),past:[],group:null}));
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState(model.scenes[0].id);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const rows=draft.rows;
  const disabled=busy||saving;
  const totalFrames=rows.reduce((sum,row)=>sum+(Math.round(Number(row.seconds)*model.fps)||0),0);
  const dirty=rows.some((row,index)=>{
    const earlier=model.scenes[index];
    return row.id!==earlier.id||row.seconds!==formatSeconds(earlier.durationFrames,model.fps)||row.replacement||
      row.caption!==earlier.caption||row.narrationText!==earlier.narrationText||row.lines!==earlier.lines;
  });

  function change(update,group=null) {
    setError('');
    setDraft(current=>({rows:update(current.rows),group,
      past:group&&group===current.group?current.past:[...current.past.slice(-19),current.rows]}));
  }

  function move(index,offset) {
    const next=index+offset;
    const id=rows[index].id;
    change(current=>{
      const revised=[...current];
      [revised[index],revised[next]]=[revised[next],revised[index]];
      return revised;
    });
    setSelected(id);
    setPage(Math.floor(next/scenesPerPage));
  }

  function undo() {
    setError('');
    setDraft(current=>({rows:current.past.at(-1)??current.rows,past:current.past.slice(0,-1),group:null}));
  }

  async function apply(action) {
    setError('');
    setSaving(true);
    try {
      await action();
    } catch(error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  const start=page*scenesPerPage;
  return <form className="storyboard-editor" data-storyboard-editor onSubmit={event=>{
    event.preventDefault();
    void apply(()=>onSave(saveRequest(rows,model)));
  }}>
    <div className="storyboard-header"><Clapperboard size={20} aria-hidden="true"/>
      <div><h2>Storyboard</h2><p>{rows.length} scenes · {formatSeconds(totalFrames,model.fps)} seconds</p></div>
    </div>
    {model.notice&&<p className="storyboard-error" role="status">{model.notice}</p>}
    <fieldset disabled={disabled}>
      <legend className="storyboard-sr">Scene edits</legend>
      {rows.slice(start,start+scenesPerPage).map((row,offset)=>{
        const index=start+offset;
        const open=selected===row.id;
        return <section className="storyboard-scene" key={row.id} aria-label={`Scene ${index+1}`} data-scene-id={row.id}>
          <div className="storyboard-scene-bar">
            <button type="button" className="storyboard-scene-title" aria-expanded={open}
              onClick={()=>setSelected(open?'':row.id)}>
              <span>Scene {index+1}</span><strong>{row.heading||'Untitled scene'}</strong>
            </button>
            <div className="storyboard-arrows">
              <button type="button" onClick={()=>move(index,-1)} disabled={!index} aria-label={`Move scene ${index+1} up`}><ArrowUp size={16}/></button>
              <button type="button" onClick={()=>move(index,1)} disabled={index===rows.length-1} aria-label={`Move scene ${index+1} down`}><ArrowDown size={16}/></button>
            </div>
          </div>
          {open&&<SceneFields row={row} model={model} dirty={dirty} ownedAssets={ownedAssets}
            onUseOwned={onUseOwned?mediaId=>apply(()=>onUseOwned({revision:model.revision,sceneId:row.id,mediaId})):undefined}
            update={(patch,group)=>change(current=>current.map(item=>
              item.id===row.id?{...item,...patch}:item),group?row.id+':'+group:null)}/>}
        </section>;
      })}
      {rows.length>scenesPerPage&&<nav className="storyboard-pages" aria-label="Storyboard pages">
        <button type="button" className="subbutton" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        <span>Scenes {start+1}–{Math.min(start+scenesPerPage,rows.length)} of {rows.length}</span>
        <button type="button" className="subbutton" disabled={start+scenesPerPage>=rows.length} onClick={()=>setPage(page+1)}>Next</button>
      </nav>}
    </fieldset>
    {error&&<p className="storyboard-error" role="alert">{error}</p>}
    <div className="storyboard-actions">
      <button type="button" className="subbutton" onClick={undo} disabled={disabled||!draft.past.length}><Undo2 size={16}/> Undo</button>
      <button type="button" className="subbutton" disabled={disabled||!dirty}
        onClick={()=>{setDraft({rows:initialRows(model),past:[],group:null});setError('');setPage(0);setSelected(model.scenes[0].id);}}>
        <RotateCcw size={16}/> Reset
      </button>
      <button type="submit" className="button-primary" disabled={disabled||!dirty}>{saving?'Applying edits…':'Apply edits'}</button>
    </div>
  </form>;
}

export default function StoryboardEditor({project,busy=false,onSave,ownedAssets=[],onUseOwned}) {
  const model=useMemo(()=>project?.storyboard??storyboardFor(busy&&['queued','preparing'].includes(project?.status)?
    {...project,status:'ready'}:project),[project,busy]);
  if(!model||typeof onSave!=='function') return null;
  const usedAssetIds=new Set([...(project.assets?.photos??[]),...(project.assets?.clips??[])].map(asset=>asset?.sha256));
  const sourceChoices=model.mode==='universal_studio'&&!project.requiresSubjectVisuals&&onUseOwned
    ?(ownedAssets??[]).filter(asset=>['photo','clip'].includes(asset.kind)&&asset.sceneReady&&!usedAssetIds.has(asset.id)):[];
  return <Editor key={project.id+':'+model.revision} model={model} busy={busy}
    ownedAssets={sourceChoices} onUseOwned={onUseOwned} onSave={onSave}/>;
}
