'use client';

import {useEffect, useMemo, useState} from 'react';
import {Player} from '@remotion/player';
import {durationInFramesFor, isLandscape, WildlifePreview} from './compositions.jsx';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {hasGeneratedScenes} from './generated.jsx';
import {clipsFor, colors, photosFor, sans} from './visuals.jsx';
import {displayPeaks,waveformDurationFor} from './waveform.mjs';
import {verifiedSubject} from '../lib/wildlife.mjs';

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

export default function PlayerPreview({project, assets, onFrameChange, seekRef}) {
  const inputProps = useMemo(() => ({
    project: !project || project.species ? project : {...project,subject:verifiedSubject(project,assets)},
    assets
  }), [project, assets]);
  const [player, setPlayer] = useState(null);
  const landscape = isLandscape(project);
  const durationInFrames = durationInFramesFor(project);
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

  const generated = hasGeneratedScenes(assets);
  if (!(project?.species || project?.subject) || !(generated || photosFor(assets).length || clipsFor(assets).length)) return null;
  const playerKey = `${project.id ?? project.species?.slug ?? project.species?.common ?? project.subject}-${project.format}`;
  const audioLabel = generated ? (assets.generatedAudio?.narration ? 'NARRATION AND SCORE' : 'ORIGINAL SCORE') : 'FIELD AUDIO';
  return (
    <div className="wildlife-player" style={{width: landscape ? '100%' : 'min(100%, 324px)', marginInline: 'auto'}}>
      <Player
        ref={setPlayer}
        key={playerKey}
        component={WildlifePreview}
        inputProps={inputProps}
        durationInFrames={durationInFrames}
        fps={fps}
        compositionWidth={landscape ? 1920 : 1080}
        compositionHeight={landscape ? 1080 : 1920}
        controls
        moveToBeginningWhenEnded
        style={{width: '100%'}}
      />
      <AudioScrubber player={player} peaks={peaks} durationInFrames={durationInFrames} fps={fps} onFrameChange={onFrameChange} audioLabel={audioLabel} />
    </div>
  );
}
