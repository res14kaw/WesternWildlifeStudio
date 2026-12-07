import {AbsoluteFill,OffthreadVideo,useVideoConfig} from 'remotion';

const frameStyle={position:'absolute',inset:0,width:'100%',height:'100%'};

export function FormatVariant({sourceUrl,startFrame=0}) {
  const {durationInFrames}=useVideoConfig();
  if(!sourceUrl) return null;
  const trimAfter=startFrame+durationInFrames;
  return <AbsoluteFill style={{backgroundColor:'#141f24',overflow:'hidden'}}>
    <OffthreadVideo src={sourceUrl} muted trimBefore={startFrame} trimAfter={trimAfter} pauseWhenBuffering
      style={{...frameStyle,objectFit:'cover',filter:'blur(34px) brightness(.56)',scale:1.12}}/>
    <OffthreadVideo src={sourceUrl} trimBefore={startFrame} trimAfter={trimAfter} pauseWhenBuffering
      style={{...frameStyle,objectFit:'contain'}}/>
  </AbsoluteFill>;
}
