import {AbsoluteFill,Easing,Img,interpolate} from 'remotion';
import {publicUrl} from './visuals.jsx';

const ink='#182d34';
const highlight='#174f51';
const warm='#932f1b';
const stageWidth=1200;
const stageHeight=650;
const paperGlideActions=new Set(['launch','airflow','lift','descent','compare','landing','payoff']);
const backgrounds={
  launch:'linear-gradient(90deg, #e8e3d6 0%, #d7d1c3 49.85%, #829995 50.15%, #d4e1d5 100%)',
  lift:'radial-gradient(ellipse at 66% 21%, #eef9f8 0%, #bddbdf 65%, #8cb3bc 100%)',
  landing:'linear-gradient(165deg, #f0e7d0 3%, #e7dbc5 53%, #bd9e7e 100%)',
  payoff:'radial-gradient(ellipse at 64% 26%, #f5e7ce 4%, #e4caa9 59%, #c09d78 100%)',
};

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
  if(action==='lift') return {x:617+phase*27,y:310+Math.sin(phase*Math.PI)*8,turn:9,scale:1.67,profile:.59};
  if(action==='airflow') return {x:585+phase*32,y:298+Math.sin(phase*Math.PI)*9,turn:9,scale:1.24};
  if(action==='launch') {
    return {x:729+mathPath(phase)*277,y:245+phase*phase*104,turn:7+phase*10,scale:.66};
  }
  if(action==='compare') return {x:254+phase*683,y:292+98*phase*phase,turn:10+phase*10,scale:.82};
  if(action==='landing') {
    return {x:interpolate(phase,[0,.68,.9,1],[136,917,1025,1025],clamp),
      y:interpolate(phase,[0,.28,.55,.71,.83,1],[156,210,387,495,495,495],clamp),
      turn:interpolate(phase,[0,.55,.73,.88,1],[7,16,11,0,0],clamp),scale:.56,profile:.82};
  }
  if(action==='payoff') return {x:997,y:323,turn:18,scale:.71,profile:1};
  return {x:201+mathPath(phase)*820,y:interpolate(phase,[0,.28,.65,1],[153,171,271,405],clamp),
    turn:interpolate(phase,[0,.66,1],[4,12,16],clamp),scale:.95};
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
  const guide=action==='descent'?'M201 153C515 152 761 257 1021 405':'M254 292 Q604 296 937 390';
  return <svg viewBox={`0 0 ${stageWidth} ${stageHeight}`} preserveAspectRatio='none' width='100%' height='100%' aria-hidden='true'
    style={{display:'block',position:'absolute',inset:0}}>
    {(action==='descent'||action==='compare')&&<>
      <path d={guide} fill='none' stroke={highlight} strokeWidth={6} strokeDasharray='12 19' strokeLinecap='round' opacity='.7'/>
      <path d='M137 536h990' fill='none' stroke='#385655' strokeWidth={3} opacity='.56'/>
    </>}
    {action==='launch'&&<>
      <path d='M600 40v554' fill='none' stroke='#354b47' strokeWidth={2} opacity='.42'/>
      <path d='M108 245H1092' fill='none' stroke={highlight} strokeWidth={3} strokeDasharray='11 14' opacity='.53'/>
      <path d='M105 524h990' fill='none' stroke='#385655' strokeWidth={3} opacity='.56'/>
      <Label x={296} y={135}>Flat sheet</Label><Label x={894} y={135}>Folded plane</Label>
    </>}
    {(action==='airflow'||action==='lift')&&<AirLayer lift={action==='lift'} phase={phase}/>}
    {action==='airflow'&&<Label x={875} y={154} color={highlight}>Airflow</Label>}
    {action==='lift'&&<g opacity={interpolate(phase,[0,.16,.35],[.18,.48,1],clamp)}>
      <ForceArrow x={575} start={277} end={113} color={highlight}/>
      <ForceArrow x={692} start={353} end={516} color={warm}/>
      <Label x={605} y={134} anchor='start' color={highlight}>Lift</Label>
      <Label x={731} y={514} anchor='start' color={warm}>Weight</Label>
    </g>}
    {action==='compare'&&<>
      <path d='M254 292Q478 -91 763 503' fill='none' stroke={warm} strokeWidth={6} strokeDasharray='12 19' strokeLinecap='round' opacity='.65'/>
      <Label x={489} y={119} color={warm}>Steep toss</Label>
      <Label x={851} y={250} color={highlight}>Level toss</Label>
    </>}
    {action==='landing'&&<>
      <path d='M0 426H1200V650H0Z' fill='#a4785c' opacity='.14'/>
      <path d='M0 426H1200M0 538H1200' fill='none' stroke='#674f40' strokeWidth='3' opacity='.3'/>
      <path d='M258 426L104 650M658 426L716 650M1023 426L1200 583' fill='none' stroke='#674f40' strokeWidth='2' opacity='.23'/>
      <path d='M60 117L297 115L551 426H235Z' fill='#fff7db' opacity='.24'/>
      <ellipse cx={plane.x+11} cy='537' rx={interpolate(phase,[0,.7,1],[117,83,62],clamp)} ry='12' fill='#4b3528'
        opacity={interpolate(phase,[0,.47,.78,1],[.05,.13,.31,.37],clamp)}/>
    </>}
    {action==='payoff'&&<>
      <path d='M82 159H1119M82 515H1119' fill='none' stroke='#674f40' strokeWidth='2' opacity='.22'/>
      <path d='M168 364v107' fill='none' stroke={highlight} strokeWidth={5}/>
      <path d='M1001 365v106' fill='none' stroke={highlight} strokeWidth={5}
        opacity={interpolate(phase,[.15,.3],[0,1],clamp)}/>
      <path d='M178 437H991' pathLength='100' stroke={highlight} strokeWidth='6' strokeLinecap='round'
        strokeDasharray='100' strokeDashoffset={interpolate(phase,[.16,.5],[100,0],clamp)}/>
      <Label x={170} y={553} color={highlight}>Release</Label>
      <g opacity={interpolate(phase,[.23,.4],[0,1],clamp)}><Label x={1001} y={553} color={highlight}>Landing</Label></g>
    </>}
  </svg>;
}

export function PaperGlideShot({action,asset,phase,portrait,thumbnail}) {
  const src=publicUrl(asset.url);
  const plane=mainPlane(action,phase);
  const stage=portrait?{left:'5%',right:'5%',top:action==='lift'?'23%':'27%'}:
    {left:thumbnail?'28%':action==='lift'?'10%':'8%',right:action==='lift'?'8%':'6%',top:thumbnail?'10%':'12%'};
  const steep={x:254+phase*497,y:interpolate(phase,[0,.34,.56,1],[292,127,186,486],clamp),
    turn:interpolate(phase,[0,.32,.62,1],[-27,-14,28,43],clamp),scale:.64,opacity:.62};
  const falling=Math.min(1,phase*1.95);
  const fallScale=interpolate(falling,[0,.53,.82,1],[1,.48,.75,1],clamp);
  return <AbsoluteFill style={{overflow:'hidden',backgroundColor:'#c0d3c1'}}>
    <AbsoluteFill style={{background:backgrounds[action]??'radial-gradient(ellipse at 71% 10%, #ffffea 0%, transparent 60%), linear-gradient(155deg, #d6e4d0 0%, #b2cdaf 64%, #7d9a84 100%)'}}/>
    {action!=='landing'&&<AbsoluteFill style={{opacity:.075,backgroundImage:'repeating-linear-gradient(177deg, transparent 0px, transparent 17px, #708e86 19px, transparent 20px)'}}/>}
    <div style={{position:'absolute',...stage,aspectRatio:`${stageWidth} / ${stageHeight}`}}>
      <FlightGuide action={action} phase={phase} plane={plane}/>
      {action==='launch'&&<div style={{position:'absolute',left:(296+Math.sin(falling*5)*39)/stageWidth*100+'%',
        top:(245+falling*falling*248)/stageHeight*100+'%',width:'13%',aspectRatio:1.44,background:'#fff4dd',
        transform:`translate(-50%, -50%) rotate(${7+falling*191}deg) scaleX(${fallScale})`,
        outline:'1px solid #8b8773',boxShadow:'4px 8px 20px #30433e44'}}/>}
      {action==='compare'&&<PlaneSprite src={src} {...steep}/>}
      <PlaneSprite src={src} {...plane}/>
    </div>
  </AbsoluteFill>;
}
