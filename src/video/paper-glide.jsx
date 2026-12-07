import {AbsoluteFill,Easing,Img,interpolate} from 'remotion';
import {publicUrl} from './visuals.jsx';

const ink='#182d34';
const highlight='#174f51';
const warm='#932f1b';
const stageWidth=1200;
const stageHeight=650;
const paperGlideActions=new Set(['launch','airflow','lift','descent','compare','landing']);

export function usesPaperGlide(scene,asset) {
  return asset?.motionPreset==='paper-glide'&&asset.visualMatch==='generated-illustration'&&
    asset.generated===true&&asset.illustrative===true&&!asset.generatedProvider&&paperGlideActions.has(scene.visualAction);
}

function PlaneSprite({src,x,y,turn=0,scale=1,profile=1,opacity=1}) {
  return <div style={{position:'absolute',left:x/stageWidth*100+'%',top:y/stageHeight*100+'%',width:'39%',height:'41.4%',
    transform:`translate(-50%, -50%) rotate(${turn}deg) scale(${scale}, ${scale*profile})`,opacity}}>
    <Img src={src} style={{width:'100%',height:'100%',filter:'drop-shadow(6px 12px 8px #203e4655)'}}/>
  </div>;
}

const easing=(phase)=>Easing.inOut(Easing.sin)(phase);
const clamp={extrapolateLeft:'clamp',extrapolateRight:'clamp'};

function mainPlane(action,phase) {
  if(action==='lift'||action==='airflow') {
    return {x:585+phase*32,y:298+Math.sin(phase*Math.PI)*9,turn:9,scale:1.24,profile:action==='lift'?.66:.95};
  }
  if(action==='launch') {
    return {x:359+mathPath(phase)*535,y:255+phase*phase*116,turn:8+phase*12,scale:.96};
  }
  if(action==='compare') return {x:254+phase*683,y:292+98*phase*phase,turn:10+phase*10,scale:.82};
  const settled=action==='landing';
  return {x:262+mathPath(phase)*744,y:interpolate(phase,[0,.28,.65,1],settled?[181,232,375,476]:[151,161,273,411],clamp),
    turn:interpolate(phase,[0,.66,1],settled?[9,16,3]:[4,12,16],clamp),scale:settled?.92:.87};
}

function mathPath(phase) {
  return phase*.74+easing(phase)*.26;
}

function Label({x,y,children,anchor='middle',color=ink}) {
  return <text x={x} y={y} fill={color} textAnchor={anchor} fontFamily='Arial, sans-serif' fontWeight={680}
    fontSize={40} paintOrder='stroke' stroke='#ebf0dc' strokeWidth={6} strokeLinejoin='round'>{children}</text>;
}

function ForceArrow({x,start,end,color}) {
  const wing=start<end?-18:18;
  return <path d={`M${x} ${start}V${end}m-13 ${wing}l13 ${-wing} 13 ${wing}`} fill='none' stroke={color}
    strokeWidth={9} strokeLinecap='round' strokeLinejoin='round'/>;
}

function AirLayer({lift,phase}) {
  const rows=lift?[-25,30]:[-75,0,75];
  return <g fill='none' stroke={highlight} strokeWidth={5} opacity={lift?.62:.88}>
    {rows.map(offset=><path key={offset} d={`M1020 ${229+offset}C842 ${225+offset} 759 ${240+offset} 679 ${286+offset}S487 ${309+offset} 403 ${311+offset} 278 ${355+offset} 149 ${391+offset}`}
      strokeDasharray='34 20' strokeDashoffset={66-phase*206} strokeLinecap='round'/>)}
    <path d='M174 370l-25 21 31 5' strokeLinecap='round' strokeLinejoin='round'/>
  </g>;
}

function FlightGuide({action,phase,plane}) {
  const guide=action==='descent'?'M262 151C535 145 781 256 1007 411':
    action==='landing'?'M262 181C533 207 804 399 1007 476':'M254 292 Q604 296 937 390';
  return <svg viewBox={`0 0 ${stageWidth} ${stageHeight}`} preserveAspectRatio='none' width='100%' height='100%' aria-hidden='true'
    style={{display:'block',position:'absolute',inset:0}}>
    {['descent','landing','compare'].includes(action)&&<>
      <path d={guide} fill='none' stroke={highlight} strokeWidth={6} strokeDasharray='12 19' strokeLinecap='round' opacity='.7'/>
      <path d='M167 536h960' fill='none' stroke='#385655' strokeWidth={3} opacity='.56'/>
    </>}
    {action==='launch'&&<>
      <path d='M141 285 H369' fill='none' stroke={highlight} strokeWidth={3} strokeDasharray='11 14' opacity='.53'/>
      <path d='M167 536h960' fill='none' stroke='#385655' strokeWidth={3} opacity='.56'/>
      <Label x={206} y={126}>Flat sheet</Label><Label x={652} y={125}>Folded plane</Label>
    </>}
    {(action==='airflow'||action==='lift')&&<AirLayer lift={action==='lift'} phase={phase}/>}
    {action==='airflow'&&<Label x={875} y={154} color={highlight}>Airflow</Label>}
    {action==='lift'&&<g opacity={interpolate(phase,[0,.12],[.33,1],clamp)}>
      <ForceArrow x={580} start={273} end={123} color={highlight}/>
      <ForceArrow x={668} start={326} end={493} color={warm}/>
      <Label x={617} y={139} anchor='start' color={highlight}>Lift</Label>
      <Label x={715} y={492} anchor='start' color={warm}>Weight</Label>
    </g>}
    {action==='compare'&&<>
      <path d='M254 292Q478 -91 763 503' fill='none' stroke={warm} strokeWidth={6} strokeDasharray='12 19' strokeLinecap='round' opacity='.65'/>
      <Label x={489} y={119} color={warm}>Steep toss</Label>
      <Label x={851} y={250} color={highlight}>Level toss</Label>
    </>}
    {action==='landing'&&<ellipse cx={plane.x+12} cy='533' rx={90+phase*65} ry='14' fill='#233936'
      opacity={interpolate(phase,[0,.49,1],[.06,.18,.35],clamp)}/>}
  </svg>;
}

export function PaperGlideShot({action,asset,phase,portrait,thumbnail}) {
  const src=publicUrl(asset.url);
  const plane=mainPlane(action,phase);
  const stage=portrait?{left:'5%',right:'5%',top:'26%'}:
    {left:thumbnail?'28%':'18%',right:'6%',top:thumbnail?'10%':'15%'};
  const steep={x:254+phase*497,y:interpolate(phase,[0,.34,.56,1],[292,127,186,486],clamp),
    turn:interpolate(phase,[0,.32,.62,1],[-27,-14,28,43],clamp),scale:.64,opacity:.62};
  const falling=Math.min(1,phase*1.5);
  return <AbsoluteFill style={{overflow:'hidden',backgroundColor:'#c0d3c1'}}>
    <AbsoluteFill style={{background:'radial-gradient(ellipse at 74% 10%, #fff3cd 0%, transparent 60%), linear-gradient(155deg, #d8e4d4 0%, #b7cbbb 62%, #7d9b99 100%)'}}/>
    <AbsoluteFill style={{opacity:.15,backgroundImage:'repeating-linear-gradient(177deg, transparent 0px, transparent 17px, #708e86 19px, transparent 20px)'}}/>
    <div style={{position:'absolute',...stage,aspectRatio:`${stageWidth} / ${stageHeight}`}}>
      <FlightGuide action={action} phase={phase} plane={plane}/>
      {action==='launch'&&<div style={{position:'absolute',left:(198+Math.sin(phase*6)*18)/stageWidth*100+'%',
        top:(265+falling*falling*246)/stageHeight*100+'%',width:'11%',aspectRatio:1.44,background:'#f9efd8',
        transform:`translate(-50%, -50%) rotate(${16+falling*153}deg) scaleX(${.62+Math.abs(Math.cos(phase*9))*.38})`,
        outline:'1px solid #8b8773',boxShadow:'4px 8px 20px #30433e44'}}/>}
      {action==='compare'&&<PlaneSprite src={src} {...steep}/>}
      <PlaneSprite src={src} {...plane}/>
    </div>
  </AbsoluteFill>;
}
