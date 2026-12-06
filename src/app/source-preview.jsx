'use client';

import {useMemo,useState} from 'react';
import {formatClock} from '../lib/wildlife.mjs';
import {externalSourceUrl,sourcePreviewFor} from './source-preview.mjs';
import {previewPlaybackUrl} from '../video/preview-media.mjs';
import './source-preview.css';

function seekFragment(start,end) {
  if(Number.isFinite(start)&&start>=0) return `#t=${start}${Number.isFinite(end)&&end>start?`,${end}`:''}`;
  return '';
}

function SourceCredits({asset}) {
  const source=externalSourceUrl(asset.source);
  const license=externalSourceUrl(asset.licenseUrl);
  return <dl className="source-preview-credits">
    {asset.credit && <div><dt>Credit</dt><dd>{asset.credit}</dd></div>}
    <div><dt>License</dt><dd>{license?<a href={license} target="_blank" rel="noreferrer">{asset.license||'License terms'}</a>:
      asset.license||'License unavailable'}</dd></div>
    {asset.location && <div><dt>Source location</dt><dd>{asset.location}</dd></div>}
    {source && <div><dt>Provenance</dt><dd><a href={source} target="_blank" rel="noreferrer">Open original source</a></dd></div>}
  </dl>;
}

function SourceVisual({item}) {
  const safeUrl=previewPlaybackUrl(item.asset?.url);
  const [failed,setFailed]=useState(false);
  const reportFailure=event=>{
    console.error('[Studio source preview] Cached visual playback failed.',{type:item.visual,mediaCode:event.currentTarget.error?.code});
    setFailed(true);
  };
  if(!safeUrl) return <p className="source-preview-notice" role="alert" data-testid="source-preview-error">No cached visual is available to preview.</p>;
  return <div className="source-preview-visual">
    {failed?<p className="source-preview-notice" role="alert" data-testid="source-preview-error">The cached visual could not be opened.</p>:
      item.visual==='video'?<video data-source-preview-asset="video" src={safeUrl+seekFragment(item.sourceStart,item.sourceEnd)}
        preload="metadata" controls muted playsInline aria-label={item.asset.label||item.type} onError={reportFailure}/>:
        <img data-source-preview-asset="image" src={safeUrl} alt={item.asset.label||item.type} loading="lazy" onError={reportFailure}/>}
    <div>
      <strong>{item.type}</strong>
      {item.asset.visualNote && <p>{item.asset.visualNote}</p>}
      {item.contextual && !item.asset.visualNote && <p>Context image. Check its subject against the scene before rendering.</p>}
      <SourceCredits asset={item.asset}/>
    </div>
  </div>;
}

function SourceAudio({url,label,recording=label}) {
  const [failed,setFailed]=useState(false);
  if(!url||failed) return <p className="source-preview-notice" role="alert" data-testid="source-preview-error">
    {label} could not be opened from the local cache.
  </p>;
  return <audio data-source-recording={recording} src={url} controls preload="none" aria-label={label}
    onError={event=>{
      console.error('[Studio source preview] Cached audio playback failed.',{mediaCode:event.currentTarget.error?.code});
      setFailed(true);
    }}/>;
}

function Recording({label,asset,maxCallSeconds}) {
  const url=previewPlaybackUrl(asset.url);
  const start=label==='Species recording'&&Number.isFinite(asset.offset)&&asset.offset>0?asset.offset:null;
  const excerpt=start===null?'':seekFragment(start,start+maxCallSeconds);
  return <li className="source-preview-recording">
    <strong>{label}</strong>
    {asset.label && <p>{asset.label}</p>}
    <SourceAudio url={url?url+excerpt:null} label={label}/>
    <SourceCredits asset={asset}/>
  </li>;
}

const candidateLabel=(choice,index)=>`${choice.asset.label||choice.type}${choice.asset.credit?` · ${choice.asset.credit}`:''}${choice.asset.label||choice.asset.credit?'':` ${index+1}`}`;

export default function SourcePreview({project,busy=false,onReplace}) {
  const preview=useMemo(()=>sourcePreviewFor(project),[project]);
  const [selected,setSelected]=useState('');
  const [replacement,setReplacement]=useState('');
  const row=preview.rows.find(item=>item.id===selected)??preview.rows[0];
  const candidate=row?.choices.find(item=>item.key===replacement);
  const canReplace=typeof onReplace==='function'&&project.status==='ready'&&!project.youtubeUpload?.receipt?.videoId;
  const mixUrl=previewPlaybackUrl(preview.mix);
  const mixSource=mixUrl?mixUrl+(preview.universal&&row?seekFragment(row.start,row.end):''):null;

  function selectSource(event) {
    setSelected(event.target.value);
    setReplacement('');
  }

  function applyReplacement() {
    const selection=preview.universal?{sceneId:row.id,currentKey:row.selectionKey,replacementKey:candidate.key}:
      {currentUrl:row.asset.url,replacementUrl:candidate.asset.url};
    return onReplace(selection);
  }

  return <section data-source-preview className="source-preview" aria-label="Source preview">
    <h2>Source preview</h2>
    {preview.warnings.map(message=><p className="source-preview-notice" key={message}>{message}</p>)}
    {row&&<>
      {preview.rows.length>1&&<label className="source-preview-picker">
        <span>{preview.universal?'Scene':'Visual source'}</span>
        <select value={row.id} onChange={selectSource} aria-label={preview.universal?'Source preview scene':'Source preview visual'}>
          {preview.rows.map(item=><option key={item.id} value={item.id}>{preview.universal?`${formatClock(item.start)} · `:''}{item.heading}</option>)}
        </select>
      </label>}
      <SourceVisual key={row.id+':'+(row.selectionKey||row.asset?.url)} item={row}/>
      {row.illustrated && <p className="source-preview-note">Illustration. The image does not document a recorded event.</p>}
      {canReplace&&row.choices.length>0&&<details className="source-preview-alternates">
        <summary>Replace this visual</summary>
        <label className="source-preview-picker"><span>Verified alternatives</span>
          <select value={candidate?.key||''} onChange={event=>setReplacement(event.target.value)} disabled={busy}>
            <option value="">Choose an alternative</option>
            {row.choices.map((item,index)=><option key={item.key} value={item.key}>{candidateLabel(item,index)}</option>)}
          </select>
        </label>
        {candidate&&<>
          <SourceVisual key={candidate.key} item={candidate}/>
          <button type="button" className="subbutton" onClick={applyReplacement} disabled={busy}>Use this visual</button>
        </>}
      </details>}
    </>}
    {!row&&!preview.warnings.length&&<p className="source-preview-notice">This project has no cached visuals.</p>}
    {preview.mix&&<div className="source-preview-mix">
      <strong>{preview.mixLabel}{preview.universal&&row?' for this scene':''}</strong>
      <SourceAudio key={mixSource} url={mixSource} recording="mix" label={preview.mixLabel}/>
    </div>}
    {preview.tracks.length>0&&<ul className="source-preview-recordings" aria-label="Original recordings">
      {preview.tracks.map(item=><Recording key={item.asset.url} {...item} maxCallSeconds={project.format==='short'?12:16}/>)}
    </ul>}
  </section>;
}
