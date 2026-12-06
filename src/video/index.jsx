import {Composition, registerRoot, Still} from 'remotion';
import {BROADCAST_FPS, durationInFramesFor, FPS, LOOP_SECONDS, UniversalBroadcast, WildlifeLoop, WildlifeShort, WildlifeThumbnail} from './compositions.jsx';

function WildlifeStudioRoot() {
  return (
    <>
      <Composition
        id="WildlifeShort"
        component={WildlifeShort}
        durationInFrames={42 * FPS}
        calculateMetadata={({props}) => ({durationInFrames: durationInFramesFor({...props.project, format: 'short'})})}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{project: {format: 'short', durationSeconds: 42}, assets: {photos: []}}}
      />
      <Composition
        id="WildlifeLoop"
        component={WildlifeLoop}
        durationInFrames={LOOP_SECONDS * FPS}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{project: {format: 'long', durationSeconds: 900}, assets: {photos: []}}}
      />
      <Composition
        id="UniversalShort"
        component={UniversalBroadcast}
        durationInFrames={42 * BROADCAST_FPS}
        calculateMetadata={({props}) => ({durationInFrames: durationInFramesFor({...props.project, format:'short'})})}
        fps={BROADCAST_FPS}
        width={1080}
        height={1920}
        defaultProps={{project:{format:'short',durationSeconds:42,productionMode:'universal_studio'},assets:{photos:[]}}}
      />
      <Composition
        id="UniversalVideo"
        component={UniversalBroadcast}
        durationInFrames={LOOP_SECONDS * BROADCAST_FPS}
        calculateMetadata={({props}) => ({durationInFrames: durationInFramesFor({...props.project, format:'long'})})}
        fps={BROADCAST_FPS}
        width={1920}
        height={1080}
        defaultProps={{project:{format:'long',durationSeconds:900,productionMode:'universal_studio'},assets:{photos:[]}}}
      />
      <Still
        id="WildlifeThumbnail"
        component={WildlifeThumbnail}
        width={1280}
        height={720}
        defaultProps={{project: {}, assets: {photos: []}}}
      />
    </>
  );
}

registerRoot(WildlifeStudioRoot);

