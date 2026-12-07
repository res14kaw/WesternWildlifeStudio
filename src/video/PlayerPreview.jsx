'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import {Player} from '@remotion/player';
import {durationInFramesFor, isLandscape, WildlifePreview} from './compositions.jsx';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {hasGeneratedScenes} from './generated.jsx';
import {colors, publicUrl, sans} from './visuals.jsx';
import {displayPeaks,waveformDurationFor} from './waveform.mjs';
import {verifiedSubject} from '../lib/wildlife.mjs';
import {inspectPreviewMedia,previewMediaChecks} from './preview-media.mjs';
import {KIDS_STORY} from '../lib/kids-story-mode.mjs';
import {KidsStory} from './kids/KidsStory.jsx';
import {withBrand} from './brand-overlay.jsx';

function KidsStoryPreview({assets}) {
  return <KidsStory timeline={assets.kidsTimeline} audioSrc={publicUrl(assets.mixUrl)}/>;
}

const BrandedKidsPreview=withBrand(KidsStoryPreview);
const BrandedWildlifePreview=withBrand(WildlifePreview);

function clock(frame, fps) {
  const seconds = Math.floor(frame / fps);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function AudioScrubber({player, peaks, durationInFrames, fps, onFrameChange, audioLabel}) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!player) return;
    const onUpdate = ({detail}) => {
      const next = detail.frame;
      setFrame(next);
      onFrameChange?.(next);
    };
    onUpdate({detail: {frame: player.getCurrentFrame()}});
    player.addEventListener('frameupdate', onUpdate);
    return () => player.removeEventListener('frameupdate', onUpdate);
  }, [player, onFrameChange]);
  if (!peaks.length) return null;

  const position = Math.min(1, Math.max(0, frame / (durationInFrames - 1)));
  const seek = (event) => {
    const target = Number(event.currentTarget.value);
    setFrame(target);
    player?.seekTo(target);
  };

  return (
    <div className="wildlife-waveform" style={{
      padding: '9px 12px 8px', marginTop: 8, borderRadius: 8, border: '1px solid rgba(235,224,203,.16)',
      background: '#10221b', color: colors.soft, fontFamily: sans,
    }}>
      <div style={{position: 'relative', height: 37, display: 'flex', alignItems: 'center'}}>
        <svg aria-hidden width="100%" height="37" preserveAspectRatio="none" viewBox="0 0 384 37" style={{display: 'block'}}>
          {peaks.map((peak, index) => {
            const height = 2 + 32 * Math.sqrt(peak);
            return <rect key={index} x={index * 4} width="2.25" rx="1" y={(37 - height) / 2} height={height} fill={index / 96 <= position ? colors.amber : '#4e6d5f'} />;
          })}
          <line x1={position * 382 + 1} x2={position * 382 + 1} y1="0" y2="37" stroke={colors.cream} strokeWidth="1" />
        </svg>
        <input
          type="range"
          aria-label="Seek through the soundtrack"
          aria-valuetext={clock(frame, fps) + ' of ' + clock(durationInFrames, fps)}
          title="Seek through the soundtrack"
          min="0"
          max={durationInFrames - 1}
          value={Math.min(durationInFrames - 1, frame)}
          onChange={seek}
          className="wildlife-waveform__range"
          style={{position: 'absolute', inset: 0, width: '100%', height: '100%', margin: 0, opacity: .015, cursor: 'ew-resize'}}
        />
      </div>
      <div className="wildlife-waveform__label" style={{
        display: 'flex', justifyContent: 'space-between', fontSize: 10, letterSpacing: '.08em', fontVariantNumeric: 'tabular-nums',
      }}><span>{audioLabel}</span><span>{clock(frame, fps)} / {clock(durationInFrames, fps)}</span></div>
    </div>
  );
}

function PreviewError({message,onRetry}) {
  return <div className="job-error" role="alert" data-testid="remotion-preview-error">
    <p>{message}</p>
    {onRetry&&<button type="button" className="subbutton" onClick={onRetry}>Retry preview</button>}
  </div>;
}

function FailedPlayback({error,onFailure,onRetry}) {
  useEffect(()=>{onFailure(error);},[error,onFailure]);
  return <PreviewError message="The player could not open a cached visual or the prepared soundtrack. Check Source preview or prepare the project again."
    onRetry={onRetry}/>;
}

function renderLoading({isBuffering}) {
  return <p className="muted" role="status" style={{padding:'12px'}}>{isBuffering?'Buffering media…':'Loading preview…'}</p>;
}

function PreviewPlayer({inputProps,onFrameChange,seekRef,onRetry}) {
  const {project,assets}=inputProps;
  const [player, setPlayer] = useState(null);
  const [playback,setPlayback]=useState('ready');
  const [nativeError,setNativeError]=useState('');
  const landscape = isLandscape(project);
  const kids=project.productionMode===KIDS_STORY;
  const durationInFrames = kids?assets.kidsTimeline.durationInFrames:durationInFramesFor(project);
  const fps = framesPerSecond(project);
  const waveform = assets?.waveform;
  const waveformSeconds = waveformDurationFor(assets,project,durationInFrames/fps);
  const visibleProportion = Math.min(1, durationInFrames / (fps * waveformSeconds));
  const peaks = useMemo(() => Array.isArray(waveform) && waveform.length
    ? displayPeaks(waveform, visibleProportion)
    : [], [waveform, visibleProportion]);

  useEffect(() => {
    if (!seekRef || !player) return;
    seekRef.current = (frame) => player.seekTo(Math.max(0, Math.min(durationInFrames - 1, Math.round(frame))));
    return () => { seekRef.current = null; };
  }, [seekRef, player, durationInFrames]);

  useEffect(()=>{
    if(!player) return;
    const waiting=()=>setPlayback(state=>state==='error'?state:'buffering');
    const resume=()=>setPlayback(state=>state==='error'?state:'ready');
    player.addEventListener('waiting',waiting);
    player.addEventListener('resume',resume);
    player.addEventListener('pause',resume);
    return ()=>{
      player.removeEventListener('waiting',waiting);
      player.removeEventListener('resume',resume);
      player.removeEventListener('pause',resume);
    };
  },[player]);

  const reportFailure=useCallback(error=>{
    const name=/^[A-Za-z]{1,40}$/.test(error?.name)?error.name:'PlaybackError';
    console.error('[Studio preview] Remotion playback failed.',{projectId:project.id,errorType:name});
    setPlayback('error');
  },[project.id]);
  const errorFallback=useCallback(({error})=><FailedPlayback error={error} onFailure={reportFailure} onRetry={onRetry}/>,[onRetry,reportFailure]);

  function checkNativePlayback(event) {
    const media=event.target;
    if(!(media instanceof HTMLMediaElement)||!media.error||media.error.code===1||
      !/\/(?:cache|api\/media)\//.test(media.currentSrc||media.getAttribute('src')||'')) return;
    const soundtrack=media.localName==='audio';
    console.error('[Studio preview] Browser could not decode cached media.',{
      projectId:project.id,kind:soundtrack?'soundtrack':'video',mediaCode:media.error.code,
    });
    player?.pause();
    setPlayback('error');
    setNativeError(soundtrack?(kids?'The prepared dialogue and music could not play. Rebuild the preview.':
      'The prepared soundtrack could not play. Check it in Source preview or prepare the project again.'):
      'A cached video clip could not play. Check it in Source preview or prepare the project again.');
  }

  const generated = hasGeneratedScenes(assets);
  const audioLabel = kids?'DIALOGUE AND SCORE':generated?
    (assets.generatedAudio?.narration?'NARRATION AND SCORE':'ORIGINAL SCORE'):'FIELD AUDIO';
  return (
    <div className="wildlife-player" data-testid="remotion-preview" data-preview-state={playback}
      onErrorCapture={checkNativePlayback}
      style={{width: landscape ? '100%' : 'min(100%, 324px)', marginInline: 'auto'}}>
      {nativeError?<PreviewError message={nativeError} onRetry={onRetry}/>:<>
        <Player
          ref={setPlayer}
          component={kids?BrandedKidsPreview:BrandedWildlifePreview}
          inputProps={inputProps}
          durationInFrames={durationInFrames}
          fps={fps}
          compositionWidth={landscape ? 1920 : 1080}
          compositionHeight={landscape ? 1080 : 1920}
          controls
          showVolumeControls
          autoPlay={false}
          errorFallback={errorFallback}
          renderLoading={renderLoading}
          moveToBeginningWhenEnded
          style={{width: '100%'}}
        />
        <AudioScrubber player={player} peaks={peaks} durationInFrames={durationInFrames} fps={fps} onFrameChange={onFrameChange} audioLabel={audioLabel} />
      </>}
    </div>
  );
}

export default function PlayerPreview({project,assets,onFrameChange,seekRef}) {
  const inputProps=useMemo(()=>({
    project:!project||project.species||project.productionMode===KIDS_STORY?project:{...project,subject:verifiedSubject(project,assets)},assets,
  }),[project,assets]);
  const manifest=useMemo(()=>{
    try { return {checks:previewMediaChecks(inputProps.project,inputProps.assets)}; }
    catch(error) { return {problem:error.message}; }
  },[inputProps]);
  const [validation,setValidation]=useState(null);
  const [attempt,setAttempt]=useState(0);
  const projectId=project?.id;
  const checksKey=manifest.checks?JSON.stringify(manifest.checks):'';
  const key=JSON.stringify([projectId,project?.format,project?.thumbnailUrl,attempt,checksKey]);
  const retry=useCallback(()=>setAttempt(value=>value+1),[]);

  useEffect(()=>{
    if(!checksKey) return;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]);
    const complete=problem=>{
      if(controller.signal.aborted) return;
      if(problem) console.error('[Studio preview] Cached media check failed.',{projectId,...problem});
      setValidation({key,problem});
    };
    void inspectPreviewMedia(JSON.parse(checksKey),{signal}).then(complete,()=>complete({status:'timed out'}));
    return ()=>controller.abort();
  },[checksKey,key,projectId]);

  const problem=validation?.key===key?validation.problem:null;
  if(manifest.problem||problem) {
    const asset=problem?.kind==='visual'?'opening visual':problem?.kind==='soundtrack'?'prepared soundtrack':'preview media';
    return <div data-testid="remotion-preview" data-preview-state="error">
      <PreviewError message={manifest.problem||`The ${asset} could not be loaded from the local cache. Prepare the project again if retrying does not help.`}
        onRetry={manifest.problem?undefined:retry}/>
    </div>;
  }
  if(validation?.key!==key) return <div data-testid="remotion-preview" data-preview-state="loading">
    <p className="muted" role="status">Checking the opening visual and soundtrack…</p>
  </div>;
  return <PreviewPlayer key={key} inputProps={inputProps} onFrameChange={onFrameChange} seekRef={seekRef} onRetry={retry}/>;
}
