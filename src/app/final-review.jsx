'use client';

import {useRef,useState} from 'react';
import {Check,ListChecks,Smartphone,Volume2} from 'lucide-react';
import {finalReviewStops,hasCompleteFinalReview,reviewChecks,reviewForExport} from '../lib/final-review.mjs';
import './final-review.css';

function safeSource(value) {
  try {
    const url=new URL(value);
    if(url.protocol==='https:'&&!url.username&&!url.password) return url.href;
  } catch { /* Credits can have plain-text source information. */ }
  return undefined;
}

function ReviewCredits({proof,base}) {
  const usedImageHashes=new Set(proof.visualCuts?.map(cut=>cut.assetSha256).filter(Boolean));
  const sources=(proof.sources??[]).filter(source=>!usedImageHashes.size||
    !['photo','clip'].includes(source.kind)||usedImageHashes.has(source.sha256));
  return <div className="final-review-cover">
    {proof.files.thumbnail && <figure>
      <img src={base+'/download/thumbnail?sha='+encodeURIComponent(proof.sha256)} alt="Final export thumbnail"/>
      <figcaption>Final export thumbnail</figcaption>
    </figure>}
    {!!sources.length && <details>
      <summary>Final source credits ({sources.length})</summary>
      <ul>{sources.map((item,index)=>{
        const source=safeSource(item.source);
        const terms=safeSource(item.licenseUrl);
        return <li key={(item.sha256??'')+index}>
          <strong>{item.label||item.kind||'Media'}</strong>
          <span>{[item.credit,item.location].filter(Boolean).join(' · ')}</span>
          <span>{source&&<a href={source} target="_blank" rel="noreferrer">Source</a>}
            {terms?<a href={terms} target="_blank" rel="noreferrer">{item.license||'License'}</a>:item.license}</span>
        </li>;
      })}</ul>
    </details>}
  </div>;
}

export default function FinalReview({project,busy,onSave}) {
  const proof=project.export;
  const saved=reviewForExport(project);
  const complete=hasCompleteFinalReview(project);
  const reviewPlayer=useRef(null);
  const loopReview=useRef(null);
  const [phone,setPhone]=useState(false);
  const [duration,setDuration]=useState(0);
  const [playbackState,setPlaybackState]=useState('loading');
  const [playbackError,setPlaybackError]=useState('');
  const [reviewer,setReviewer]=useState(saved?.reviewer??'');
  const [checks,setChecks]=useState(()=>Object.fromEntries(reviewChecks.map(({key})=>[key,saved?.checks[key]??false])));
  const base='/api/projects/'+project.id;
  const technicalPass=project.mediaQa?.sha256===proof.sha256&&project.mediaQa.passed;

  function play(video) {
    setPlaybackError('');
    void video.play().catch(error=>{
      console.warn('[Western Wildlife Studio] Final MP4 playback could not start',project.id,error.name);
      setPlaybackError('Playback could not start. Press Play in the video controls to try again.');
    });
  }

  function mediaError(event) {
    const code=event.currentTarget.error?.code;
    console.error('[Western Wildlife Studio] Final MP4 could not open',project.id,code);
    setPlaybackState('error');
    setPlaybackError(code===3?'The exact final MP4 could not be decoded. Check the Media QA report and render again.':
      'The exact final MP4 could not be opened. Check that its export folder is available.');
  }

  function jump(stop) {
    const video=reviewPlayer.current;
    if(!video||!duration) return;
    loopReview.current=stop.acrossEnd?{id:'ending',lead:stop.acrossEnd}:null;
    video.currentTime=stop.time;
    if(stop.acrossEnd) play(video);
  }

  function replayOpening(event) {
    if(loopReview.current?.id!=='ending') return;
    loopReview.current.id='opening';
    event.currentTarget.currentTime=0;
    play(event.currentTarget);
  }

  function stopAtOpening(event) {
    if(loopReview.current?.id==='opening'&&event.currentTarget.currentTime>=loopReview.current.lead) {
      loopReview.current=null;
      event.currentTarget.pause();
    }
  }

  function save(event) {
    event.preventDefault();
    if(busy||!reviewer.trim()) return;
    void onSave({sha256:proof.sha256,reviewer,checks});
  }

  return <section className="final-review" aria-label="Final export review" data-testid="final-review">
    <div className="final-review-player">
      <div className="final-review-toolbar">
        <strong>Final MP4</strong>
        <button type="button" className="subbutton" disabled={playbackState==='error'} onClick={()=>{
          const video=reviewPlayer.current;
          if(!video) return;
          video.muted=false;
          if(video.volume===0) video.volume=1;
          play(video);
        }}><Volume2 size={16} aria-hidden="true"/>Play with sound</button>
        <button type="button" className="subbutton" aria-pressed={phone} onClick={()=>setPhone(!phone)}>
          <Smartphone size={16} aria-hidden="true"/>Phone preview
        </button>
      </div>
      <video ref={reviewPlayer} className={'rendered-player'+(phone?' final-review-phone':'')} controls playsInline preload="metadata"
        aria-label="Exact rendered video" data-testid="final-review-player"
        src={base+'/playback?sha='+encodeURIComponent(proof.sha256)}
        onLoadedMetadata={event=>{setDuration(event.currentTarget.duration);setPlaybackState('ready');}}
        onWaiting={()=>setPlaybackState('buffering')}
        onCanPlay={()=>setPlaybackState('ready')}
        onPlaying={()=>{setPlaybackState('ready');setPlaybackError('');}}
        onError={mediaError}
        onEnded={replayOpening} onTimeUpdate={stopAtOpening}/>
      {['loading','buffering'].includes(playbackState)&&<p className="muted" role="status">{playbackState==='loading'?'Opening final MP4…':'Buffering final MP4…'}</p>}
      <div className="final-review-toolbar final-review-jumps" aria-label="Review playback points">
        {finalReviewStops(project,duration).map(stop=><button className="subbutton" type="button" data-review-stop={stop.id}
          key={stop.id} onClick={()=>jump(stop)}>{stop.label}</button>)}
      </div>
      {playbackError&&<p className="job-error" role="alert">{playbackError}</p>}
    </div>
    <ReviewCredits proof={proof} base={base}/>
    <form className="final-review-form" onSubmit={save}>
      <h2><ListChecks size={18} aria-hidden="true"/>Review checklist</h2>
      <div className="final-review-status">
        <span>{technicalPass?'Technical media checks passed':project.mediaQa?.passed===false?'Technical media checks found issues':'Technical media checks pending'}</span>
        <span>{complete?'Final review complete':'Final review pending'}</span>
      </div>
      <label className="final-review-name">Reviewer
        <input value={reviewer} onChange={event=>setReviewer(event.target.value)} autoComplete="name" maxLength={80} required/>
      </label>
      <fieldset>
        <legend>Checks you completed</legend>
        {reviewChecks.map(({key,label})=><label className="terms-check" key={key}>
          <input type="checkbox" checked={checks[key]} onChange={event=>setChecks({...checks,[key]:event.target.checked})}/>{label}
        </label>)}
      </fieldset>
      <div className="final-review-toolbar">
        <button className="subbutton" type="submit" disabled={busy||!reviewer.trim()}><Check size={16} aria-hidden="true"/>Save final review</button>
        {saved&&<span className="muted" role="status">Saved for {saved.reviewer} · {new Date(saved.reviewedAt).toLocaleString()}</span>}
      </div>
      <details className="final-review-hash">
        <summary>Exact file SHA-256</summary>
        <code>{proof.sha256}</code>
      </details>
    </form>
  </section>;
}
