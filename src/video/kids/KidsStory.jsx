import {Audio,AbsoluteFill,Easing,Sequence,interpolate,useCurrentFrame,useVideoConfig} from 'remotion';
import {Pip,Luma} from './Characters.jsx';
import {CountProps,GrowingProp,ItemProps,StorySetting} from './StoryProps.jsx';
import {LighthouseMystery,MysteryNotebook} from './LighthouseMystery.jsx';

const W=1600;
const H=900;
const font='"Trebuchet MS","Segoe UI",sans-serif';
const speakerName={pip:'Pip',luma:'Luma'};
const numberWords=['','one','two','three','four','five','six','seven','eight','nine','ten'];
const stageWords=['Seed','Sprout','Leaves','Flower'];
const eased={extrapolateLeft:'clamp',extrapolateRight:'clamp',easing:Easing.bezier(.2,.66,.37,1)};

function Caption({line,frame}) {
  const caption=line?.editorCaption??line?.text;
  if(!caption) return null;
  return <div style={{position:'absolute',bottom:48,left:94,right:94,display:'flex',justifyContent:'center',
    opacity:interpolate(frame-line.fromFrame,[0,4],[.72,1],eased),color:'#fff6dd',fontFamily:font,fontSize:37,fontWeight:700}}>
    <div style={{display:'flex',alignItems:'baseline',gap:15,maxWidth:1160,padding:'11px 22px 13px',
      background:'#0d1832ed',border:'1px solid #a0b7bb5e',borderRadius:18,boxShadow:'0px 8px 20px #050c204a'}}>
      <span style={{color:line.speaker==='pip'?'#bde0ce':'#ffe29c',fontSize:28,flexShrink:0}}>{speakerName[line.speaker]}</span>
      <span>{caption}</span>
    </div>
  </div>;
}

function SeriesTitle({title,cover=false}) {
  return <>
    <div style={{fontFamily:font,fontSize:29,color:'#fee297',letterSpacing:'.16em',textTransform:'uppercase',fontWeight:700}}>Pip &amp; Luma</div>
    <div style={{fontFamily:'Georgia,serif',fontWeight:700,fontSize:title.length>43?64:83,color:'#fff3d9',lineHeight:1.05,
      paddingTop:7,textShadow:'0 7px 25px #101c35',maxWidth:cover?774:962,textWrap:'balance'}}>{title.replace(/^Pip\s*(?:&|and)\s*Luma\s+/i,'')}</div>
  </>;
}

function CountRow({count,total,focus,age,prompt}) {
  const pop=interpolate(age,[0,5,20],[1,1.15,1],eased);
  return <div style={{position:'absolute',display:'flex',alignItems:'center',gap:12,top:94,left:133,fontFamily:font}}>
    {prompt&&<span style={{fontFamily:'Georgia,serif',fontWeight:700,color:'#fff4db',fontSize:37,
      textShadow:'0 3px 9px #101a2e',marginRight:10}}>Count with us</span>}
    {Array.from({length:total},(_,index)=>{
      const n=index+1;
      const lit=n<=count;
      return <div key={n} style={{width:61,height:61,display:'grid',placeItems:'center',borderRadius:18,
        color:lit?'#39242f':'#cbd4da',background:lit?'#ffdd92':'#0c1931ce',fontSize:35,fontWeight:700,
        border:focus===n?'3px solid #fff2bd':'2px solid #adbec56b',
        scale:focus===n?pop:1,boxShadow:lit?'0 6px 16px #e9963f45':undefined}}>{n}</div>;
    })}
  </div>;
}

function NumberSpot({n,age,fps,star}) {
  return <div style={{position:'absolute',left:'50%',top:star?227:211,display:'grid',justifyItems:'center',
    opacity:interpolate(age,[0,.16*fps,1.05*fps,1.40*fps],[0,1,1,0],eased),
    scale:interpolate(age,[0,.17*fps,.38*fps],[.75,1.08,1],eased),translate:'-50% 0',fontFamily:font,
    color:'#fff0b8',textShadow:'0 4px 14px #132144'}}>
    <div style={{fontFamily:'Georgia,serif',fontSize:107,fontWeight:700,lineHeight:1}}>{n}</div>
    <div style={{fontSize:29,fontWeight:800,textTransform:'uppercase',letterSpacing:'.11em'}}>{numberWords[n]}</div>
  </div>;
}

function ActivityLabel({text}) {
  return <div style={{position:'absolute',left:133,top:95,display:'inline-flex',alignItems:'center',height:61,padding:'0 22px',
    borderRadius:18,border:'2px solid #cbd5b77a',background:'#17323edc',color:'#fff3d4',fontFamily:font,
    fontWeight:700,fontSize:33,letterSpacing:'.015em',boxShadow:'0 6px 16px #17294134'}}>{text}</div>;
}

function voiceAt(line,frame,fps) {
  const time=(frame-line.fromFrame)/fps;
  return line.mouthCues.find(cue=>time>=cue.start&&time<cue.end)?.value??'X';
}

function sceneLayout(scene,index) {
  const activity=scene.activity??'counting';
  const setting=scene.setting??'woodland';
  const defaults=activity==='counting'?[[367,684],[1226,630]]:[[403,764],[1223,654]];
  return {activity,setting,pip:scene.pip??defaults[0],luma:scene.luma??defaults[1],
    camera:scene.camera??[1,index%2?1.045:1.015,800,470]};
}

function StoryScene({scene,index,title}) {
  const frame=useCurrentFrame();
  const {fps,width}=useVideoConfig();
  const {activity,setting,pip,luma,camera}=sceneLayout(scene,index);
  const line=scene.lines.find(item=>frame>=item.fromFrame&&frame<item.fromFrame+item.spokenFrames);
  const mouth=line?voiceAt(line,frame,fps):'X';
  const highlighted=scene.lines.findLast(item=>frame>=item.beatFrame&&(
    item.count||item.lights||item.growth||item.items||item.action==='water'));
  const growth=scene.lines.findLast(item=>typeof item.growth==='number'&&frame>=item.beatFrame);
  const lamps=scene.lines.findLast(item=>typeof item.lights==='number'&&frame>=item.beatFrame);
  const moved=scene.lines.findLast(item=>typeof item.items==='number'&&frame>=item.beatFrame);
  const prior=scene.lines.findLast(item=>typeof item.items==='number'&&item.beatFrame<(moved?.beatFrame??frame))?.items??scene.itemsBefore??0;
  const clue=scene.lines.findLast(item=>item.clue&&frame>=item.beatFrame);
  const revealed=scene.lines.findLast(item=>item.reveal&&frame>=item.beatFrame);
  const clues=clue?.clue??scene.cluesBefore??0;
  const mysterySolved=Boolean(revealed||scene.mysteryRevealed);
  const detective=activity==='mystery';
  const action=scene.action;
  const isIntro=action==='intro'||index===0;
  const reviewing=action==='review';
  const total=scene.objectCount??5;
  const count=lamps?.lights??scene.litBefore??0;
  const focus=highlighted?.count??highlighted?.lights??0;
  const age=highlighted?frame-highlighted.beatFrame:-1;
  const growthAge=growth?frame-growth.beatFrame:fps;
  const [startZoom,endZoom,cx,cy]=camera;
  const zoom=interpolate(frame,[0,scene.durationInFrames-1],[startZoom,endZoom],eased);
  const arriving=index>0&&frame<scene.lines[0].fromFrame;
  const step=arriving?interpolate(frame,[0,Math.max(1,scene.lines[0].fromFrame)],[-34,0],eased):0;
  const floating=Math.sin(frame/fps*1.83+1.3);
  const celebrating=(action==='celebrate'||focus>0)&&age>=0&&age<23;
  const watering=line?.action==='water'&&frame>=line.beatFrame;
  const actorAction=speaker=>{
    if(detective&&line?.speaker===speaker&&line.action&&frame>=line.beatFrame) return line.action;
    if(line?.speaker===speaker) return watering||(age>=0&&age<17&&focus>0)?'point':'talk';
    if(celebrating) return 'celebrate';
    if(detective&&mysterySolved&&action==='celebrate') return 'celebrate';
    if(arriving) return speaker==='pip'?'walk':'hop';
    return reviewing?'point':'idle';
  };
  const stage=growth?.growth??scene.growthBefore??0;
  const headerFade=interpolate(frame,[0,.38*fps,3.8*fps,4.6*fps],[0,1,1,0],eased);
  return <AbsoluteFill data-testid="kids-story-scene" data-activity={activity} style={{background:'#172645',overflow:'hidden'}}>
    <div style={{position:'absolute',width:W,height:H,scale:width/W,transformOrigin:'top left',overflow:'hidden'}}>
      <div style={{position:'absolute',inset:0,scale:zoom,transformOrigin:cx+'px '+cy+'px'}}>
        {detective?<LighthouseMystery frame={scene.startFrame+frame} fps={fps} clue={clues}
          clueAge={clue?frame-clue.beatFrame:-1} revealed={mysterySolved}
          revealAge={revealed?frame-revealed.beatFrame:fps}/>:<StorySetting setting={setting}/>}
        {activity==='counting'&&<CountProps object={scene.object??'lantern'} count={count} total={total}
          focus={focus} beatFrame={highlighted?.beatFrame??0} frame={frame}/>}
        {activity==='growing'&&<GrowingProp stage={stage} watering={watering} age={growthAge} frame={frame} fps={fps}/>}
        {['sharing','tidying'].includes(activity)&&<ItemProps activity={activity} count={moved?.items??scene.itemsBefore??0}
          previous={prior} age={moved?frame-moved.beatFrame:fps} fps={fps}/>}
        <Pip x={pip[0]+step} y={pip[1]} scale={activity==='counting'?.82:.86} action={actorAction('pip')}
          mouth={line?.speaker==='pip'?mouth:'X'} mood={isIntro?'wonder':'happy'} detective={detective}/>
        <Luma x={luma[0]+floating*11} y={luma[1]+floating*9} scale={.83} facing={-1} action={actorAction('luma')}
          mouth={line?.speaker==='luma'?mouth:'X'} mood={isIntro?'wonder':'happy'} detective={detective}/>
      </div>
      {isIntro&&<div style={{position:'absolute',top:102,left:133,opacity:headerFade}}><SeriesTitle title={title}/></div>}
      {!isIntro&&activity==='counting'&&<CountRow count={count} total={total} focus={focus} age={age} prompt={reviewing}/>}
      {!isIntro&&activity==='growing'&&<ActivityLabel text={watering?'Water gently':stageWords[stage]}/>}
      {!isIntro&&activity==='sharing'&&<ActivityLabel text="Take turns"/>}
      {!isIntro&&activity==='tidying'&&<ActivityLabel text="One block at a time"/>}
      {detective&&<MysteryNotebook clues={clues} revealed={mysterySolved}/>}
      {activity==='counting'&&lamps&&focus>0&&age>=0&&age<1.4*fps&&<NumberSpot n={focus} age={age} fps={fps} star={scene.object==='star'}/>}
      <Caption line={line} frame={frame}/>
    </div>
  </AbsoluteFill>;
}

export function KidsStory({timeline,audioSrc}) {
  const {fps}=useVideoConfig();
  return <AbsoluteFill style={{background:'#172645'}}>
    {(timeline?.scenes??[]).map((scene,index)=><Sequence key={scene.id} name={scene.id}
      from={scene.startFrame} durationInFrames={scene.durationInFrames} premountFor={fps}>
      <StoryScene scene={scene} title={timeline.title} index={index}/>
    </Sequence>)}
    {audioSrc&&<Audio src={audioSrc}/>}
  </AbsoluteFill>;
}

export function KidsStoryCover({timeline}) {
  const {width}=useVideoConfig();
  const scene=timeline?.scenes?.[0]??{};
  const {activity,setting}=sceneLayout(scene,0);
  const detective=activity==='mystery';
  return <AbsoluteFill style={{background:'#172645',overflow:'hidden'}}>
    <div style={{position:'absolute',width:W,height:H,scale:width/W,transformOrigin:'top left',overflow:'hidden'}}>
      {detective?<LighthouseMystery frame={32} fps={30}/>:<StorySetting setting={setting}/>}
      <AbsoluteFill style={{background:'linear-gradient(105deg,#14233be0 3%,#17294566 53%,#00152b16 86%)'}}/>
      {activity==='counting'&&<CountProps object={scene.object??'lantern'} count={scene.objectCount??5} total={scene.objectCount??5} frame={0}/>}
      {activity==='growing'&&<GrowingProp stage={3} age={29} frame={0} fps={30}/>}
      {['sharing','tidying'].includes(activity)&&<ItemProps activity={activity} count={0} previous={0} age={30} fps={30}/>}
      <Pip x={1073} y={794} scale={1.45} action="point" mouth="D" mood="wonder" detective={detective}/>
      <Luma x={1393} y={532} scale={1.15} facing={-1} action="celebrate" mood="wonder" detective={detective}/>
      <div style={{position:'absolute',left:111,top:162,maxWidth:780,padding:'27px 34px 33px',borderRadius:30,
        background:'#10213aaf',border:'2px solid #a1b3b759',boxShadow:'0 16px 29px #1420345e'}}>
        <SeriesTitle title={timeline?.title??'Pip & Luma'} cover/>
      </div>
    </div>
  </AbsoluteFill>;
}
