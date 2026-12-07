import {AbsoluteFill, Freeze, getRemotionEnvironment, Img, OffthreadVideo, Sequence, staticFile, useVideoConfig} from 'remotion';
import {clipWindow} from './subject-media.mjs';
import {previewPlaybackUrl} from './preview-media.mjs';

export {clipWindow} from './subject-media.mjs';

export const colors = {
  deep: '#081613',
  cream: '#fff1db',
  soft: '#e9e7d8',
  amber: '#efbc7b',
  line: 'rgba(245, 232, 208, .30)',
};
export const serif = 'Georgia, "Times New Roman", serif';
export const sans = 'Inter, "Segoe UI", Arial, sans-serif';

export function publicUrl(value) {
  if (!value) return '';
  // During final rendering, the media worker assigns its own temporary HTTP origin.
  const preview=getRemotionEnvironment().isPlayer?previewPlaybackUrl(value):null;
  if(preview) return preview;
  if (/^(?:https?:|blob:|data:)/i.test(value)) return value;
  return staticFile(value.replace(/^\/?(?:public\/)?/, ''));
}

export function photosFor(assets) {
  return (assets?.photos ?? []).filter((asset) => Boolean(asset?.url));
}

export function clipsFor(assets) {
  return (assets?.clips ?? []).filter((asset) => Boolean(asset?.url) && clipWindow(asset).seconds >= 2);
}

export function locationName(location) {
  return (typeof location === 'string' ? location : location?.label ?? location?.state ?? location?.region ?? '').trim();
}

function focusPosition(asset, fallback) {
  if (!Number.isFinite(asset.focusX) && !Number.isFinite(asset.focusY)) return fallback;
  const coordinate = (value, defaultValue) => Number.isFinite(value)
    ? Math.max(0, Math.min(100, value * 100))
    : defaultValue;
  return `${coordinate(asset.focusX, 50)}% ${coordinate(asset.focusY, 46)}%`;
}

const grain = 'url("data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="115" height="113"><filter id="n"><feTurbulence baseFrequency=".83" numOctaves="3" stitchTiles="stitch"/></filter><rect width="100%" height="100%" opacity=".85" filter="url(#n)"/></svg>'
) + '")';

export function FilmGrade({frame = 0, portrait = false}) {
  const phase = Math.floor(frame / 3) % 29;
  return (
    <AbsoluteFill aria-hidden style={{pointerEvents: 'none'}}>
      <AbsoluteFill style={{
        boxShadow: 'inset 0 0 350px rgba(5,18,14,.47)',
        background: portrait
          ? 'linear-gradient(180deg, rgba(6,19,16,.62), transparent 29%, transparent 46%, rgba(8,24,18,.20) 59%, rgba(5,15,12,.94) 94%)'
          : 'linear-gradient(90deg, rgba(7,22,17,.74), rgba(7,22,17,.17) 47%, transparent 76%), linear-gradient(0deg, rgba(4,15,12,.79), transparent 44%)',
      }} />
      <AbsoluteFill style={{
        backgroundImage: grain, backgroundPosition: `${(phase * 19) % 115}px ${(phase * 31) % 113}px`,
        mixBlendMode: 'soft-light', opacity: .042, filter: 'grayscale(1)',
      }} />
    </AbsoluteFill>
  );
}

export function CinematicMedia({
  asset, isClip = false, frozen = false, opacity = 1, scale = 1.06,
  x = 0, y = 0, position = '50% 46%', depth = 0, startFrame = 0, playbackRate = 1,
  trimBefore = 0, portrait = false,
}) {
  if (!asset) return null;
  const src = publicUrl(frozen && asset.posterUrl ? asset.posterUrl : asset.url);
  const useVideo = isClip && !(frozen && asset.posterUrl);
  const style = {
    position: 'absolute', inset: 0, width: '100%', height: '100%',
    objectFit: 'cover', objectPosition: focusPosition(asset, position),
    filter: 'contrast(1.065) saturate(.91) sepia(.045) brightness(.965)',
    transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
  };
  if (useVideo) {
    const aspect = Number(asset.width) / Number(asset.height);
    const wideWithoutFocus = portrait && !Number.isFinite(asset.focusX) && (!Number.isFinite(aspect) || aspect > 1.24);
    const footage = <OffthreadVideo
      src={src} muted trimBefore={trimBefore} playbackRate={playbackRate} pauseWhenBuffering
      style={wideWithoutFocus ? {
        ...style, inset: '10% 0 auto', height: '61%', objectFit: 'contain', objectPosition: '50% 50%',
        transform: 'none', maskImage: 'linear-gradient(180deg, transparent, black 13%, black 88%, transparent)',
      } : style}
    />;
    return (
      <Sequence from={startFrame} style={{opacity, overflow: 'hidden'}}>
        {wideWithoutFocus && <AbsoluteFill style={{
          background: 'radial-gradient(ellipse at 53% 42%, #314b43, #142b24 54%, #081713 88%)',
        }} />}
        {wideWithoutFocus && asset.posterUrl && (
          <Img src={publicUrl(asset.posterUrl)} style={{
            ...style, filter: 'blur(30px) brightness(.5) saturate(.7)', transform: 'scale(1.09)',
          }} />
        )}
        {frozen ? <Freeze frame={0}>{footage}</Freeze> : footage}
      </Sequence>
    );
  }
  return (
    <AbsoluteFill style={{opacity, overflow: 'hidden'}}>
      {depth > 0 && <Img src={src} style={{
        ...style,
        filter: 'contrast(1.045) saturate(.86) sepia(.055) brightness(.9) blur(3px)',
        transform: `translate3d(${x * .53}px, ${y * .48}px, 0) scale(${scale + .09})`,
      }} />}
      <Img src={src} style={{
        ...style,
        maskImage: depth > 0 ? 'radial-gradient(ellipse at 51% 45%, #000 44%, rgba(0,0,0,.94) 52%, transparent 93%)' : undefined,
      }} />
    </AbsoluteFill>
  );
}

export function BroadcastMedia({asset, clip, sceneSeconds, motion, backgroundMotion, sourceStartSeconds, playbackRate, still=false, hold=false}) {
  const {width,height,fps}=useVideoConfig();
  const viewport=width/height;
  const ratio=asset.width/asset.height;
  const fit=Number.isFinite(ratio)&&Math.abs(Math.log(ratio/viewport))>.12;
  const source=publicUrl(still&&asset.posterUrl?asset.posterUrl:asset.url);
  const window=clipWindow(asset);
  const track=clip&&!(still&&asset.posterUrl);
  const media=(style)=> {
    if(!track) return <Img src={source} style={style} />;
    const video=<OffthreadVideo src={source} muted trimBefore={Math.round((sourceStartSeconds??window.start)*fps)}
      playbackRate={playbackRate??Math.min(1,Math.max(.55,(window.seconds-.12)/sceneSeconds))} pauseWhenBuffering style={style} />;
    return still||hold
      ? <Freeze frame={hold?Math.max(0,Math.floor(sceneSeconds*fps)-2):0}>{video}</Freeze>
      : video;
  };
  const style={position:'absolute',inset:0,width:'100%',height:'100%',objectPosition:focusPosition(asset,'50% 50%')};
  const backdrop={...style,objectFit:'cover',filter:'blur(32px) brightness(.47) saturate(.76)',transform:backgroundMotion};
  return <AbsoluteFill style={{overflow:'hidden',background:'#1c252b'}}>
    {fit&&(asset.posterUrl?<Img src={publicUrl(asset.posterUrl)} style={backdrop} />:media(backdrop))}
    {media({...style,objectFit:fit?'contain':'cover',transform:motion})}
  </AbsoluteFill>;
}

export function BroadcastGrade({phase=0,archival=false,reviewedStory=false}) {
  if(reviewedStory) return <AbsoluteFill aria-hidden style={{pointerEvents:'none',
    background:'linear-gradient(0deg,#07101a80, #07101a45 9%, transparent 25%)',
  }} />;
  const drift=Math.round(phase*22);
  return <AbsoluteFill aria-hidden style={{pointerEvents:'none'}}>
    <AbsoluteFill style={{
      background:'linear-gradient(180deg,#07101ab3,transparent 25%,transparent 55%,#07101adc 97%)',
      boxShadow:`inset 0 0 ${archival?200:150}px rgba(8,13,21,.32)`,
    }} />
    <AbsoluteFill style={{
      backgroundImage:grain,backgroundPosition:`${drift*19%115}px ${drift*31%113}px`,
      mixBlendMode:'soft-light',opacity:archival ? .16 : .047,
    }} />
  </AbsoluteFill>;
}

export function Eyebrow({children, fontSize = 27, color = colors.amber}) {
  return <div style={{
    color, fontFamily: sans, fontSize, fontWeight: 700, letterSpacing: '.145em',
    lineHeight: 1.21, textTransform: 'uppercase',
  }}>{children}</div>;
}

export function BrandMark({size = 46, name='Quiet Interval', initial='Q'}) {
  return (
    <div style={{display: 'flex', alignItems: 'center', gap: size * .3, color: colors.cream}}>
      <span aria-hidden style={{
        width: size, height: size, boxSizing: 'border-box', border: `${size * .043}px solid ${colors.amber}`,
        borderRadius: '50%', display: 'grid', placeItems: 'center', color: colors.amber,
        fontFamily: serif, fontSize: size * .57, fontWeight: 700, lineHeight: 1,
      }}>{initial}</span>
      <span style={{
        whiteSpace: 'nowrap', fontFamily: sans, fontSize: size * .45, fontWeight: 700,
        lineHeight: 1.1, letterSpacing: '.14em', textTransform: 'uppercase',
      }}>{name}</span>
    </div>
  );
}

export function LocationLabels({visual, audio, speciesCall = false, portrait = false}) {
  if (!visual?.asset && !audio) return null;
  const rows = [
    visual?.asset ? [visual.isClip ? 'FOOTAGE' : 'PHOTO', locationName(visual.asset.location) || 'Location unlisted'] : null,
    audio ? [speciesCall ? 'CALL' : audio.audioRole==='music'?'MUSIC':'AUDIO', locationName(audio.location) || 'Location unlisted'] : null,
  ].filter(Boolean);
  return (
    <div style={{
      display: 'flex', gap: portrait ? 6 : 20, flexDirection: portrait ? 'column' : 'row',
      flexWrap: 'wrap', maxWidth: portrait ? 790 : 1130, color: colors.soft,
      fontFamily: sans, fontSize: portrait ? 25 : 24, lineHeight: 1.2,
    }}>
      {rows.map(([label, place]) => (
        <div key={label} style={{display: 'flex', gap: 12, whiteSpace: 'normal', alignItems: 'baseline'}}>
          <span style={{color: colors.amber, fontSize: '.8em', fontWeight: 700, letterSpacing: '.13em'}}>{label}</span>
          <span>{place}</span>
        </div>
      ))}
    </div>
  );
}
