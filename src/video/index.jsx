import {Composition, registerRoot, Still} from 'remotion';
import {BROADCAST_FPS, durationInFramesFor, FPS, LOOP_SECONDS, UniversalBroadcast, WildlifeLoop, WildlifeShort, WildlifeThumbnail} from './compositions.jsx';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {KidsStory,KidsStoryCover} from './kids/KidsStory.jsx';
import {FORMAT_VARIANT_COMPOSITION} from '../lib/format-variant.mjs';
import {FormatVariant} from './variant.jsx';
import {withBrand} from './brand-overlay.jsx';
import {SitcomVideo} from './sitcom.jsx';

const BrandedShort=withBrand(WildlifeShort);
const BrandedLoop=withBrand(WildlifeLoop);
const BrandedUniversal=withBrand(UniversalBroadcast);
const BrandedCover=withBrand(WildlifeThumbnail);
const BrandedStory=withBrand(KidsStory);
const BrandedStoryCover=withBrand(KidsStoryCover);
const BrandedSitcom=withBrand(SitcomVideo);

const sitcomDefaults={title:'THE GOOD SIDE',format:'episode',cast:[],scenes:[],segments:[],lines:[],
  watermark:{text:'THE GOOD SIDE™ • Western Wildlife Studio',corner:'top-right'},episodeId:'',durationInFrames:FPS};

function universalMetadata(project,format) {
  const timeline={...project,format,productionMode:'universal_studio'};
  return {durationInFrames:durationInFramesFor(timeline),fps:framesPerSecond(timeline)};
}

function WildlifeStudioRoot() {
  return (
    <>
      <Composition
        id="WildlifeShort"
        component={BrandedShort}
        durationInFrames={42 * FPS}
        calculateMetadata={({props}) => ({durationInFrames: durationInFramesFor({...props.project, format: 'short'})})}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{project: {format: 'short', durationSeconds: 42}, assets: {photos: []}}}
      />
      <Composition
        id="WildlifeLoop"
        component={BrandedLoop}
        durationInFrames={LOOP_SECONDS * FPS}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{project: {format: 'long', durationSeconds: 900}, assets: {photos: []}}}
      />
      <Composition
        id="UniversalShort"
        component={BrandedUniversal}
        durationInFrames={42 * BROADCAST_FPS}
        calculateMetadata={({props}) => universalMetadata(props.project,'short')}
        fps={BROADCAST_FPS}
        width={1080}
        height={1920}
        defaultProps={{project:{format:'short',durationSeconds:42,productionMode:'universal_studio'},assets:{photos:[]}}}
      />
      <Composition
        id="UniversalVideo"
        component={BrandedUniversal}
        durationInFrames={LOOP_SECONDS * BROADCAST_FPS}
        calculateMetadata={({props}) => universalMetadata(props.project,'long')}
        fps={BROADCAST_FPS}
        width={1920}
        height={1080}
        defaultProps={{project:{format:'long',durationSeconds:900,productionMode:'universal_studio'},assets:{photos:[]}}}
      />
      <Still
        id="WildlifeThumbnail"
        component={BrandedCover}
        width={1280}
        height={720}
        defaultProps={{project: {}, assets: {photos: []}}}
      />
      <Composition
        id="KidsStory"
        component={BrandedStory}
        durationInFrames={FPS}
        calculateMetadata={({props}) => ({durationInFrames: props.timeline?.durationInFrames??FPS})}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{timeline:{title:'Pip & Luma',scenes:[]}}}
      />
      <Still
        id="KidsStoryCover"
        component={BrandedStoryCover}
        width={1280}
        height={720}
        defaultProps={{timeline:{title:'Pip & Luma',scenes:[]}}}
      />
      <Composition
        id="SitcomEpisode"
        component={BrandedSitcom}
        durationInFrames={FPS}
        calculateMetadata={({props}) => ({durationInFrames: Math.max(1, Math.round(Number(props.durationInFrames) || FPS)), fps: FPS})}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={sitcomDefaults}
      />
      <Composition
        id="SitcomShort"
        component={BrandedSitcom}
        durationInFrames={FPS}
        calculateMetadata={({props}) => ({durationInFrames: Math.max(1, Math.round(Number(props.durationInFrames) || FPS)), fps: FPS})}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{...sitcomDefaults, format: 'short'}}
      />
      <Composition
        id={FORMAT_VARIANT_COMPOSITION}
        component={FormatVariant}
        durationInFrames={FPS}
        fps={FPS}
        width={1080}
        height={1920}
        defaultProps={{sourceUrl:'',startFrame:0,durationInFrames:FPS,fps:FPS,width:1080,height:1920}}
        calculateMetadata={({props:{durationInFrames,fps,width,height}})=>({durationInFrames,fps,width,height})}
      />
    </>
  );
}

registerRoot(WildlifeStudioRoot);

