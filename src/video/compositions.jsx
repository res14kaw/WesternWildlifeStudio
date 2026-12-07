import {useMemo} from 'react';
import {AbsoluteFill, Easing, Html5Audio, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {
  BrandMark, CinematicMedia, Eyebrow, FilmGrade, LocationLabels, clipWindow, clipsFor,
  colors, locationName, photosFor, publicUrl, sans, serif,
} from './visuals.jsx';
import {GeneratedVideo, hasGeneratedScenes} from './generated.jsx';
import {framesPerSecond,sceneWindow,STUDIO_FPS,UNIVERSAL_FPS,VISUAL_LOOP_SECONDS} from '../lib/scene-timing.mjs';
import {fieldShortCuts} from '../lib/field-short.mjs';

export const FPS = STUDIO_FPS;
export const BROADCAST_FPS = UNIVERSAL_FPS;
export const LOOP_SECONDS = VISUAL_LOOP_SECONDS;
const emptyWaveform=Object.freeze([]);

const ease = Easing.bezier(.37, 0, .63, 1);
const clamped = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'};
const moveStyles = [
  {zoom: [1.055, 1.15], x: [0, -23], y: [0, -13], position: '42% 43%'},
  {zoom: [1.18, 1.075], x: [23, -7], y: [19, 5], position: '55% 48%'},
  {zoom: [1.085, 1.19], x: [-11, 38], y: [9, -18], position: '40% 42%'},
  {zoom: [1.155, 1.065], x: [-25, 5], y: [-12, 18], position: '57% 51%'},
  {zoom: [1.07, 1.16], x: [7, -15], y: [14, -17], position: '49% 44%'},
];

export function isLandscape(project) {
  return ['long', 'long-form', 'longForm', 'landscape', '16:9'].includes(project?.format);
}

export function durationInFramesFor(project) {
  if(project?.productionMode==='universal_studio' && Number.isFinite(project.durationSeconds) && project.durationSeconds>0) {
    return Math.round(sceneWindow(project) * framesPerSecond(project));
  }
  if (isLandscape(project)) return LOOP_SECONDS * FPS;
  const seconds = Number(project?.durationSeconds);
  return Math.round((Number.isFinite(seconds) && seconds > 0 ? Math.max(30, Math.min(58, seconds)) : 42) * FPS);
}

function waveformAt(waveform, ratio) {
  const index = Math.round((waveform.length - 1) * Math.max(0, Math.min(1, ratio)));
  return Math.max(0, Math.min(1, Math.abs(Number(waveform[index])) || 0));
}

function RecordingBadge({waveform, frame, durationInFrames, fps}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 18, width: 'fit-content',
      minHeight: 58, padding: '0 18px', borderRadius: 32,
      border: `1px solid ${colors.line}`, background: 'rgba(8, 23, 18, .84)',
    }}>
      {waveform.length > 0 && (
        <div aria-hidden style={{display: 'flex', alignItems: 'center', gap: 4, height: 36}}>
          {Array.from({length: 11}, (_, bar) => {
            const offset = (bar - 5) * fps * .075;
            const level = waveformAt(waveform, (frame + offset) / (durationInFrames - 1));
            return (
              <span key={bar} style={{
                backgroundColor: colors.amber, borderRadius: 8, width: 4,
                height: 4 + 27 * Math.sqrt(level), opacity: bar === 5 ? 1 : .62,
              }} />
            );
          })}
        </div>
      )}
      <Eyebrow fontSize={22}>Field audio</Eyebrow>
    </div>
  );
}

function visualReel(assets) {
  const photos = photosFor(assets).map((asset) => ({asset, isClip: false}));
  const clips = clipsFor(assets).map((asset) => ({asset, isClip: true}));
  if (!clips.length) return photos;
  const sequence = [];
  for (let index = 0; index < Math.max(photos.length, clips.length); index++) {
    if (clips[index]) sequence.push(clips[index]);
    if (photos[index]) sequence.push(photos[index]);
  }
  return sequence;
}

function shortCadence({vibe, trend} = {}) {
  const planned = Number(trend?.cadenceSeconds);
  if (Number.isFinite(planned) && planned > 0) return Math.max(4, Math.min(6, planned));
  if (vibe === 'fast-fact') return 4.35;
  if (vibe === 'ambient' || vibe === 'relaxing') return 5.75;
  return 5.05;
}

function shortBoundaries(durationInFrames, fps, cadence, waveform) {
  const seconds = durationInFrames / fps;
  const count = Math.max(Math.ceil(seconds / 6), Math.min(Math.floor(seconds / 4), Math.round(seconds / cadence)));
  const boundaries = [0];
  for (let shot = 1; shot < count; shot++) {
    const nominal = Math.round(shot * durationInFrames / count);
    const minimum = Math.max(boundaries.at(-1) + 4 * fps, durationInFrames - (count - shot) * 6 * fps);
    const maximum = Math.min(boundaries.at(-1) + 6 * fps, durationInFrames - (count - shot) * 4 * fps);
    const low = Math.max(minimum, nominal - Math.round(.27 * fps));
    const high = Math.min(maximum, nominal + Math.round(.27 * fps));
    let best = Math.max(minimum, Math.min(maximum, nominal));
    let score = .09;
    for (let candidate = low; candidate <= high && waveform.length > 0; candidate++) {
      const rise = waveformAt(waveform, candidate / durationInFrames)
        - waveformAt(waveform, (candidate - Math.round(fps * .10)) / durationInFrames);
      const weightedRise = rise - .006 * Math.abs(candidate - nominal);
      if (weightedRise > score) {
        score = weightedRise;
        best = candidate;
      }
    }
    boundaries.push(best);
  }
  return [...boundaries, durationInFrames];
}

function ShortPictures({reel, boundaries, index, frame, fps, fade}) {
  const renderLayer = (shot, opacity) => {
    const media = reel[shot % reel.length];
    const start = boundaries[shot];
    const span = boundaries[shot + 1] - start;
    const move = moveStyles[shot % moveStyles.length];
    const progress = interpolate(frame - start, [0, span], [0, 1], {...clamped, easing: ease});
    const openingZoom = shot === 0 ? interpolate(frame, [0, fps * .42, fps * 2], [.07, 0, 0], {...clamped, easing: ease}) : 0;
    const driftX = 2.9 * Math.sin(frame * .036 + shot);
    const driftY = 2.1 * Math.sin(frame * .022 + .8 * shot);
    const sourceWindow = clipWindow(media.asset);
    const wantedSeconds = span / fps + .38;
    const playbackRate = media.isClip ? Math.min(1, (sourceWindow.seconds - .08) / wantedSeconds) : 1;
    const spareSeconds = Math.max(0, sourceWindow.seconds - wantedSeconds - .12);
    const sourceStart = sourceWindow.start + (shot === 0 ? 0 : spareSeconds * ((shot * .382) % .82));
    return (
      <CinematicMedia
        key={shot}
        {...media}
        startFrame={start}
        playbackRate={playbackRate}
        opacity={opacity}
        scale={interpolate(progress, [0, 1], move.zoom) + openingZoom}
        trimBefore={Math.floor(fps * sourceStart)}
        portrait
        x={interpolate(progress, [0, 1], move.x) + driftX}
        y={interpolate(progress, [0, 1], move.y) + driftY}
        position={move.position}
        depth={.45}
      />
    );
  };
  return (
    <AbsoluteFill>
      {index > 0 && fade < 1 && renderLayer(index - 1, 1)}
      {renderLayer(index, fade)}
      <FilmGrade frame={frame} portrait />
    </AbsoluteFill>
  );
}

function speciesTitleSize(name) {
  if (name.length > 28) return 86;
  if (name.length > 19) return 104;
  if (name.length > 13) return 118;
  return 142;
}

function guideLabel(project, visual, isHook) {
  const local = locationName(project.location);
  if (local) return isHook ? `${local} field guide` : local;
  if(!project.species) return isHook?'Listen closely':'Sound and scene';
  return isHook && visual?.isClip ? 'Wildlife in motion' : isHook ? 'Listen closely' : 'Wildlife field guide';
}

function ShortCopy({project, assets, visual, frame, durationInFrames, fps}) {
  const {species} = project;
  const name=species?.common ?? project.subject;
  const hook = frame < fps * 2;
  const last = frame >= durationInFrames - fps * 3;
  const scene = frame / durationInFrames;
  const clue = species?.clue ?? species?.soundClue ?? species?.note ?? assets?.ambience?.label;
  const habitat = project?.location?.habitat ?? species?.habitat ?? project.setting;
  const label = last ? (species?'More field recordings':'More soundscapes') : guideLabel(project, visual, hook);
  const caption = last ? (species?'Subscribe for wildlife sounds':'Subscribe for more soundscapes')
    : scene > .38 && scene < .70 && clue ? clue
      : scene > .19 && scene < .38 && habitat ? habitat
        : species?.scientific ?? (visual?.asset?.visualMatch==='related-scene'?'Illustrative footage and photographs':'');
  const hasScientific = caption && caption === species?.scientific;
  return (
    <div style={{position: 'absolute', left: 82, right: 165, bottom: 255, color: colors.cream}}>
      <div style={{display: 'flex', alignItems: 'center', gap: 17, marginBottom: 22}}>
        <div aria-hidden style={{
          width: hook ? 13 : 45, height: hook ? 13 : 2, borderRadius: hook ? 12 : 0,
          flexShrink: 0, backgroundColor: colors.amber, boxShadow: hook ? '0 0 32px #e2ad72' : undefined,
        }} />
        <Eyebrow fontSize={hook ? 30 : 25}>{label}</Eyebrow>
      </div>
      <div style={{
        fontFamily: sans, fontSize: speciesTitleSize(name), lineHeight: .90,
        fontWeight: 800, textWrap: 'balance', letterSpacing: '-.060em',
        textShadow: '0 6px 28px rgba(0,0,0,.40)',
      }}>{name}</div>
      {caption && <div style={{
        fontFamily: hasScientific ? serif : sans, fontStyle: hasScientific ? 'italic' : 'normal',
        fontSize: caption.length > 104 ? 38 : 46, lineHeight: 1.14, color: colors.soft,
        marginTop: 24, fontWeight: hasScientific ? 400 : 500,
      }}>{caption}</div>}
      {(visual || assets?.call || assets?.ambience) && <div style={{
        marginTop: 24, padding: '16px 20px', background: 'rgba(7, 25, 19, .71)',
        borderRadius: 15, border: `1px solid ${colors.line}`, width: 'fit-content',
      }}>
        <LocationLabels visual={visual} audio={assets?.call || assets?.ambience} speciesCall={Boolean(species && assets?.call)} portrait />
      </div>}
    </div>
  );
}

export function WildlifeShort({project, assets, playAudio = true}) {
  if (assets?.synchronizedField) return <SynchronizedField project={project} assets={assets} playAudio={playAudio}/>;
  if (assets?.fieldShort?.version===1) return <SoundFirstShort project={project} assets={assets} playAudio={playAudio}/>;
  if (!hasGeneratedScenes(assets)) return <FieldShort project={project} assets={assets} playAudio={playAudio} />;
  return (
    <>
      <GeneratedVideo project={project} assets={assets} />
      {playAudio && assets?.mixUrl && <Html5Audio src={publicUrl(assets.mixUrl)} />}
    </>
  );
}

function SynchronizedField({project,assets,playAudio}) {
  const frame=useCurrentFrame();
  const {width,height}=useVideoConfig();
  const portrait=height>width;
  const {startFrame,segmentFrames,sourceSha256,callLabel,location}=assets.synchronizedField;
  const footage=assets.clips?.find(clip=>clip.sha256===sourceSha256);
  if(!footage||!Number.isInteger(segmentFrames)||segmentFrames<1) throw new Error('The verified synchronized recording is unavailable.');
  const take=Math.floor(frame/segmentFrames);
  const title=project.species?.common??project.subject;
  const channel=project.watermark||'Wild Calls of North America';
  return <AbsoluteFill style={{backgroundColor:colors.deep,overflow:'hidden'}}>
    <CinematicMedia key={take} asset={footage} isClip startFrame={take*segmentFrames} trimBefore={startFrame}
      portrait={portrait} scale={take%2===0?1.02:1.12}/>
    <FilmGrade frame={frame} portrait={portrait}/>
    <div style={{position:'absolute',left:portrait?76:94,top:portrait?106:72}}><BrandMark size={42} name={channel} initial={channel[0]}/></div>
    <div style={{position:'absolute',left:portrait?76:94,right:portrait?160:710,bottom:portrait?233:106,color:colors.cream}}>
      <Eyebrow fontSize={portrait?23:20}>{take?'Replay · original sound':'Original field audio'}</Eyebrow>
      <div style={{fontFamily:serif,fontSize:portrait?92:81,fontWeight:700,lineHeight:1.05,marginTop:10}}>{title}</div>
      <div style={{fontFamily:sans,fontSize:portrait?38:28,marginTop:10,fontWeight:650}}>{callLabel}</div>
      <div style={{fontFamily:sans,fontSize:portrait?29:22,color:colors.soft,marginTop:12}}>{location}</div>
    </div>
    {playAudio&&assets.mixUrl&&<Html5Audio src={publicUrl(assets.mixUrl)}/>}
  </AbsoluteFill>;
}

function SoundFirstShort({project,assets,playAudio}) {
  const frame=useCurrentFrame();
  const {fps,durationInFrames}=useVideoConfig();
  const seconds=frame/fps;
  const timing=assets.fieldShort;
  const reel=useMemo(()=>visualReel(assets),[assets]);
  const cuts=fieldShortCuts(durationInFrames/fps,timing);
  const index=Math.max(0,cuts.findIndex(cut=>cut>seconds)-1);
  const span=cuts[index+1]-cuts[index];
  const preferred=reel[index%reel.length];
  const visual=preferred?.isClip&&clipWindow(preferred.asset).seconds<span+.12
    ? reel.find(({isClip})=>!isClip)??preferred
    : preferred;
  const source=clipWindow(visual?.asset);
  const sourceRate=visual?.isClip?Math.min(1,(source.seconds-.08)/span):1;
  const phase=Math.max(0,Math.min(1,(seconds-cuts[index])/span));
  const title=project.species?.common??project.subject;
  const showClue=seconds>=timing.callDurationSeconds+.18&&seconds<cuts[1]+2.4;
  const showTitle=seconds<timing.callDurationSeconds+.2;
  const showReplay=timing.replayAtSeconds!==null&&seconds>=timing.replayAtSeconds&&seconds<timing.replayAtSeconds+2.4;
  const picturePlace=locationName(visual?.asset?.location);
  const recordingPlace=locationName(assets.call?.location);
  const channel=project.watermark||'Wild Calls of North America';
  return <AbsoluteFill style={{backgroundColor:colors.deep,overflow:'hidden'}}>
    {visual&&<CinematicMedia key={index} {...visual} startFrame={Math.round(cuts[index]*fps)} playbackRate={sourceRate}
      scale={visual.isClip?1.015:1.035+.055*phase} trimBefore={Math.floor(fps*source.start)} portrait/>}
    <AbsoluteFill style={{background:'linear-gradient(180deg,#11231aaa 0,transparent 17%,transparent 62%,#07150eed 100%)'}}/>
    <div style={{position:'absolute',left:76,top:115}}><BrandMark size={40} name={channel} initial={channel[0]}/></div>
    <div style={{position:'absolute',left:76,right:165,bottom:282,fontFamily:sans,color:colors.cream}}>
      {showTitle&&<><Eyebrow fontSize={22}>Field recording</Eyebrow>
        <div style={{fontSize:title.length>22?76:92,lineHeight:.96,fontWeight:780,letterSpacing:'-.045em',textWrap:'balance',marginTop:16}}>{title}</div></>}
      {showClue&&<div style={{fontSize:52,lineHeight:1.11,fontWeight:650,maxWidth:630,textWrap:'balance'}}>{timing.clue}</div>}
      {showReplay&&<Eyebrow fontSize={25}>Hear that call again</Eyebrow>}
    </div>
    <div style={{position:'absolute',left:76,right:172,bottom:171,color:colors.soft,fontFamily:sans,fontSize:30,lineHeight:1.22}}>
      <div>{recordingPlace?`Field audio · ${recordingPlace}`:'Field audio · Location unlisted'}</div>
      {visual&&<div>{visual.isClip?'Separate footage':'Separate photograph'}{picturePlace?' · '+picturePlace:''}</div>}
    </div>
    {playAudio&&assets.mixUrl&&<Html5Audio src={publicUrl(assets.mixUrl)}/>}
  </AbsoluteFill>;
}

function FieldShort({project, assets, playAudio}) {
  const frame = useCurrentFrame();
  const {fps, durationInFrames} = useVideoConfig();
  const reel = useMemo(() => visualReel(assets), [assets]);
  const waveform = Array.isArray(assets?.waveform) ? assets.waveform : emptyWaveform;
  const cadence = shortCadence(project);
  const boundaries = useMemo(
    () => shortBoundaries(durationInFrames, fps, cadence, waveform),
    [durationInFrames, fps, cadence, waveform],
  );
  const index = Math.max(0, boundaries.findIndex((boundary) => boundary > frame) - 1);
  const current = reel[index % reel.length];
  const previous = reel[(index - 1) % reel.length];
  const canDissolve = previous && current && (previous.asset.url !== current.asset.url || current.isClip);
  const fade = canDissolve
    ? interpolate(frame - boundaries[index], [0, Math.round(fps * .36)], [0, 1], {...clamped, easing: ease})
    : 1;
  const visual = fade >= .5 ? current : previous;
  return (
    <AbsoluteFill style={{backgroundColor: colors.deep, overflow: 'hidden'}}>
      {reel.length > 0 && <ShortPictures reel={reel} boundaries={boundaries} index={index} frame={frame} fps={fps} fade={fade} />}
      <div style={{position: 'absolute', left: 82, top: 118}}><BrandMark /></div>
      {(project?.species?.common || project?.subject) && <ShortCopy project={project} assets={assets} visual={visual} frame={frame} durationInFrames={durationInFrames} fps={fps} />}
      {(assets?.call || assets?.mixUrl || waveform.length > 0) && (
        <div style={{position: 'absolute', left: 82, bottom: 169}}>
          <RecordingBadge frame={frame} durationInFrames={durationInFrames} waveform={waveform} fps={fps} />
        </div>
      )}
      {playAudio && assets?.mixUrl && <Html5Audio src={publicUrl(assets.mixUrl)} />}
    </AbsoluteFill>
  );
}

function longScene({photos, clip, chapter, phase, frame, fps}) {
  const position = phase * 3 - chapter;
  const base = photos[chapter % photos.length];
  const following = photos[((chapter + 1) % 3) % photos.length];
  const dissolve = interpolate(position, [.79, 1], [0, 1], {...clamped, easing: ease});
  const angle = phase * Math.PI * 2;
  const picture = (media, opacity) => (
    <CinematicMedia
      {...media}
      frozen={media.isClip}
      trimBefore={Math.floor(fps * clipWindow(media.asset).start)}
      opacity={opacity}
      scale={1.075 + .017 * Math.cos(angle)}
      x={35 * Math.sin(angle)}
      y={12 * Math.cos(angle * 2)}
      depth={.34}
    />
  );
  const startFrame = (chapter * 30 + 4) * fps;
  const footageWindow = clipWindow(clip);
  const clipLength = Math.min(20, footageWindow.seconds - .10) * fps;
  const fadeFrames = Math.min(fps * 1.4, clipLength / 4);
  const relativeFrame = frame - startFrame;
  const showClip = clip && relativeFrame >= 0 && relativeFrame < clipLength;
  const footageOpacity = showClip
    ? interpolate(relativeFrame, [0, fadeFrames, clipLength - fadeFrames, clipLength], [0, 1, 1, 0], {...clamped, easing: ease})
    : 0;
  const source = footageOpacity >= .5 ? {asset: clip, isClip: true}
    : dissolve >= .5 && following ? following : base;
  return {source, render: (
    <AbsoluteFill>
      {base && picture(base, 1)}
      {dissolve > 0 && following?.asset?.url !== base?.asset?.url && picture(following, dissolve)}
      {showClip && <CinematicMedia asset={clip} isClip startFrame={startFrame} opacity={footageOpacity}
        scale={1.02} trimBefore={Math.floor(fps * footageWindow.start)} />}
      <FilmGrade frame={frame} />
    </AbsoluteFill>
  )};
}

function FieldNote({project, assets, phase, visual}) {
  const {species} = project;
  const name=species?.common ?? project.subject;
  const labels=species?['Species','Habitat','Field note']:['Scene','Setting','Audio source'];
  const notes = [
    species?.scientific || (visual?.asset?.visualMatch==='related-scene'?'Illustrative imagery':name),
    project?.location?.habitat ?? species?.habitat ?? (project.setting || 'See source credits'),
    species?.clue ?? species?.soundClue ?? species?.note ?? assets.ambience?.label ?? 'See source credits',
  ];
  const section = phase * labels.length;
  const index = Math.floor(section);
  const fade = interpolate(section - index, [0, .055, .92, 1], [0, 1, 1, 0], clamped);
  return (
    <div style={{
      position: 'absolute', left: 108, right: 820, bottom: 96, color: colors.cream,
    }}>
      <div style={{display: 'flex', alignItems: 'center', gap: 24, marginBottom: 24}}>
        <div aria-hidden style={{height: 2, width: 60, background: colors.amber}} />
        <Eyebrow fontSize={30}>{guideLabel(project, visual, true)}</Eyebrow>
      </div>
      <div style={{
        fontFamily: serif, fontSize: name.length > 24 ? 94 : name.length>19 ? 106 : 131, fontWeight: 700,
        lineHeight: .92, letterSpacing: '-.052em', textShadow: '0 6px 28px rgba(0,0,0,.36)', textWrap: 'balance',
      }}>{name}</div>
      <div style={{
        display: 'flex', flexDirection: 'column', justifyContent: 'end', gap: 11,
        marginTop: 23, minHeight: 110, opacity: fade, paddingBottom: 23,
      }}>
        <Eyebrow fontSize={23}>{labels[index]}</Eyebrow>
        <div style={{
          fontFamily: index === 0 ? serif : sans, fontStyle: index === 0 ? 'italic' : 'normal',
          fontSize: notes[index].length > 110 ? 31 : 39, color: colors.soft, lineHeight: 1.12,
        }}>{notes[index]}</div>
      </div>
      <LocationLabels visual={visual} audio={assets?.call || assets?.ambience} speciesCall={Boolean(species && assets?.call)} />
    </div>
  );
}

export function WildlifeLoop({project, assets}) {
  if(assets?.synchronizedField) return <SynchronizedField project={project} assets={assets} playAudio={false}/>;
  return hasGeneratedScenes(assets)
    ? <GeneratedVideo project={project} assets={assets} landscape />
    : <FieldLoop project={project} assets={assets} />;
}

function FieldLoop({project, assets}) {
  const currentFrame = useCurrentFrame();
  const {durationInFrames, fps} = useVideoConfig();
  // Reuse the exact same frame state at the boundary, including noise and source labels.
  const frame = currentFrame === durationInFrames - 1 ? 0 : currentFrame;
  const phase = frame / Math.max(1, durationInFrames - 1);
  const chapter = Math.floor(phase * 3);
  const clips = clipsFor(assets);
  const stills = photosFor(assets);
  const photos = stills.length ? stills.map((asset) => ({asset, isClip: false}))
    : clips.slice(0, 1).map((asset) => ({asset, isClip: true}));
  const clip = clips[chapter % clips.length];
  const sequence = longScene({photos, clip, chapter, phase, frame, fps});
  return (
    <AbsoluteFill style={{backgroundColor: colors.deep}}>
      {sequence.render}
      <div style={{position: 'absolute', left: 108, top: 92}}><BrandMark size={52} /></div>
      {(project?.species?.common || project?.subject) && <FieldNote project={project} assets={assets} phase={phase} visual={sequence.source} />}
    </AbsoluteFill>
  );
}

export function WildlifeThumbnail({project, assets}) {
  if (hasGeneratedScenes(assets)) return <GeneratedVideo project={project} assets={assets} landscape thumbnail />;
  const photo = photosFor(assets)[0];
  const clip = clipsFor(assets)[0];
  const name = project?.species?.common || project?.subject || '';
  return (
    <AbsoluteFill style={{backgroundColor: colors.deep, overflow: 'hidden'}}>
      {photo
        ? <CinematicMedia asset={photo} scale={1.025} />
        : clip && <CinematicMedia
          asset={clip} isClip frozen scale={1.025}
          trimBefore={Math.floor(FPS * clipWindow(clip).start)}
        />}
      <FilmGrade />
      <div style={{position: 'absolute', top: 54, left: 66}}><BrandMark size={40} /></div>
      {name && (
        <div style={{position: 'absolute', left: 66, bottom: 66, width: 660, color: colors.cream}}>
          <Eyebrow fontSize={26}>{project.species && assets?.call ? 'Wildlife sounds' : 'Soundscape'}</Eyebrow>
          <div style={{
            fontFamily: sans, fontWeight: 800, fontSize: name.length > 21 ? 79 : name.length > 15 ? 89 : 102,
            lineHeight: .95, textWrap: 'balance', letterSpacing: '-.066em', marginTop: 15,
            textShadow: '0 4px 22px rgba(0,0,0,.45)',
          }}>{name}</div>
        </div>
      )}
    </AbsoluteFill>
  );
}

export function WildlifePreview({project, assets}) {
  if (!isLandscape(project)) return <WildlifeShort project={project} assets={assets} />;
  return (
    <>
      <WildlifeLoop project={project} assets={assets} />
      {assets?.mixUrl && <Html5Audio src={publicUrl(assets.mixUrl)} />}
    </>
  );
}

export function UniversalBroadcast({project, assets}) {
  if (!hasGeneratedScenes(assets)) {
    if(project.requiresSubjectVisuals||assets?.programUrl||assets?.requireSceneFiles) {
      throw new Error('This video requires a prepared scene plan with verified subject visuals.');
    }
    return <AbsoluteFill style={{background:colors.deep,color:colors.cream,display:'grid',placeItems:'center',
      padding:'0 10%',textAlign:'center',fontFamily:sans,fontSize:43}}>Prepare a project to preview its scenes.</AbsoluteFill>;
  }
  return <>
    <GeneratedVideo project={project} assets={assets} landscape={isLandscape(project)} />
    {assets.programUrl && <Html5Audio src={publicUrl(assets.programUrl)} />}
  </>;
}
