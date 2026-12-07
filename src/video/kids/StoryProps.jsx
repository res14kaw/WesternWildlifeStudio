import {memo,useId} from 'react';
import {interpolate} from 'remotion';
import {Lantern,Woodland} from './Woodland.jsx';

const sceneStyle={position:'absolute',inset:0,width:1600,height:900,pointerEvents:'none'};
const clamp={extrapolateLeft:'clamp',extrapolateRight:'clamp'};
const blockColors=['#ce805f','#8ab2a1','#e2b465','#9395bc'];

const Room=memo(function Room() {
  const id=useId();
  return <svg aria-hidden viewBox="0 0 1600 900" style={sceneStyle}>
    <defs><linearGradient id={id+'-wall'} x2=".7" y2="1">
      <stop stopColor="#6e5665"/><stop offset="1" stopColor="#a47672"/>
    </linearGradient></defs>
    <path d="M0 0H1600V638H0Z" fill={`url(#${id}-wall)`}/>
    <path d="M0 638H1600V900H0Z" fill="#8d695d"/>
    <path d="M0 646H1600M0 720H1600M0 813H1600M248 649L209 900M582 649L559 900M929 649L956 900M1340 649L1402 900" fill="none" stroke="#6f514d" strokeWidth="6" opacity=".5"/>
    <path d="M-70 616H1670V656H-70Z" fill="#c08e76"/>
    <path d="M1143 396V169a131 131 0 0 1 262 0v227Z" fill="#684956" stroke="#d79978" strokeWidth="12"/>
    <path d="M1159 381V169a115 115 0 0 1 230 0v212Z" fill="#334d66"/>
    <path d="M1295 129a43 43 0 1 0 42 62a48 48 0 0 1-42-62Z" fill="#eecf9c"/>
    <path d="M1274 57V381M1164 232H1383" stroke="#bd917a" strokeWidth="9"/>
    <path d="M1174 278Q1208 290 1245 270M1304 320Q1348 304 1374 315" fill="none" stroke="#7b8295" strokeWidth="4" opacity=".7"/>
    <path d="M1076 104Q1193 88 1161 362Q1154 410 1115 439L1057 425Q1097 324 1076 104ZM1470 104Q1353 88 1385 363Q1393 407 1432 438L1488 425Q1448 323 1470 104Z" fill="#db9e88"/>
    <path d="M1081 114Q1100 276 1072 422M1466 114Q1446 276 1476 422" fill="none" stroke="#ecc0a2" strokeWidth="6"/>
    <path d="M114 242H323V463H114Z" fill="#be8e75" stroke="#6f535d" strokeWidth="12"/>
    <path d="M133 259H304V446H133Z" fill="#f1d8ab"/>
    <path d="M153 404L195 339L224 383L260 306L284 405Z" fill="#659184"/>
    <circle cx="187" cy="303" r="22" fill="#dea871"/>
    <ellipse cx="787" cy="763" rx="479" ry="109" fill="#536b73" opacity=".9"/>
    <ellipse cx="787" cy="763" rx="442" ry="86" fill="none" stroke="#9cb1a3" strokeWidth="4" opacity=".65"/>
  </svg>;
});

const Meadow=memo(function Meadow({garden}) {
  const id=useId();
  return <svg aria-hidden viewBox="0 0 1600 900" style={sceneStyle}>
    <defs>
      <linearGradient id={id+'-sky'} x2="0" y2="1"><stop stopColor="#637f9f"/><stop offset="1" stopColor="#cda889"/></linearGradient>
      <linearGradient id={id+'-grass'} x2="0" y2="1"><stop stopColor="#779d8d"/><stop offset="1" stopColor="#365e56"/></linearGradient>
    </defs>
    <rect width="1600" height="900" fill={`url(#${id}-sky)`}/>
    <circle cx={garden?1298:278} cy="192" r="124" fill="#edd6a0" opacity=".67"/>
    <path d="M0 414Q244 258 455 453Q661 260 882 446Q1089 289 1600 400V900H0Z" fill="#6a8e89"/>
    <path d="M0 457Q180 427 353 494Q523 422 716 538Q989 438 1133 533Q1381 429 1600 479V900H0Z" fill={`url(#${id}-grass)`}/>
    <path d="M0 668Q466 613 880 640Q1260 627 1600 701V900H0Z" fill="#547b67"/>
    <path d="M0 829Q232 783 431 828Q649 859 880 810Q1228 764 1600 806V900H0Z" fill="#426b62"/>
    <path d="M-20 504Q185 428 368 495M-20 550Q185 481 368 543M1220 493Q1359 429 1620 477M1220 542Q1410 486 1620 525"
      fill="none" stroke="#d5ae8b" strokeWidth="12" opacity={garden?'.85':'.4'}/>
    {[28,128,248,353,1241,1351,1472,1578].map((x,index)=><path key={x} d={`M${x} ${512+(index%3)*16}v104`} stroke="#d0a383" strokeWidth="14" strokeLinecap="round" opacity={garden?'.82':'.4'}/>)}
    <path d="M154 95Q198 62 241 97Q287 67 320 113Q237 127 154 95ZM875 139Q937 100 991 142Q1032 114 1072 152Q956 168 875 139Z" fill="#f7dbb3" opacity=".31"/>
    {[73,199,319,444,1169,1294,1432,1548].map((x,index)=><g key={x} transform={`translate(${x} ${733+(index%3)*49})`}>
      <path d="M0 12Q-12-15-22-21M0 11Q4-26 19-38M0 12Q22-13 32-11" fill="none" stroke="#99af82" strokeWidth="4" strokeLinecap="round"/>
      <circle cx="19" cy="-38" r="6" fill={index%2?'#e7bc85':'#d89b8f'}/><circle cx="-22" cy="-21" r="4.5" fill="#e4ba8a"/>
    </g>)}
  </svg>;
});

export function StorySetting({setting}) {
  if(setting==='cozy-room') return <Room/>;
  if(setting==='garden'||setting==='picnic') return <Meadow garden={setting==='garden'}/>;
  return <Woodland/>;
}

function Berry({glow=false}) {
  return <>
    <path d="M-36-30Q-13-56 1-39Q25-54 38-32Q51-9 21 21L0 42Q-17 34-35 10Q-55-13-36-30Z" fill={glow?'#ea776f':'#b45d65'} stroke="#5d404f" strokeWidth="4"/>
    <path d="M0-39Q-18-57-35-49Q-30-35-10-28L0-16L12-30Q33-32 39-50Q19-61 0-39Z" fill="#88a876" stroke="#506c5c" strokeWidth="3"/>
    <path d="M-24-10L-20-4M-9 13L-6 19M17-13L15-7M24 5L21 9M-9-16L-6-10" stroke="#ffd4a1" strokeWidth="3.6" strokeLinecap="round"/>
  </>;
}

function Stone({glow=false}) {
  return <>
    <path d="M-47 10Q-40-19-19-32Q-2-42 27-28Q44-20 49 4L56 19Q30 37-9 32Q-33 35-50 22Z" fill={glow?'#9fbcb7':'#758991'} stroke="#43585e" strokeWidth="4"/>
    <path d="M-30-9Q-16-32 14-26M-13 17Q10 12 23 15" fill="none" stroke="#d0ddc2" strokeWidth="4" strokeLinecap="round" opacity=".73"/>
  </>;
}

function Star({glow=false}) {
  return <>
    <path d="M0-48L16-16L51-10L25 15L31 50L0 33L-32 50L-26 15L-51-10L-16-16Z"
      fill={glow?'#ffe5a0':'#adcad0'} stroke={glow?'#d29661':'#7299b0'} strokeWidth="4" strokeLinejoin="round"/>
    <path d="M0-31L8-13L27-10" fill="none" stroke="#fff4cf" strokeWidth="4" strokeLinecap="round" opacity={glow?'1':'.56'}/>
  </>;
}

function Block({number}) {
  const ink=blockColors[number%blockColors.length];
  return <>
    <path d="M-29-21L19-33L42-13L-5 1Z" fill="#d9bf9d" stroke="#493e47" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M-29-21L-5 1V43L-29 19Z" fill="#896d72" stroke="#493e47" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M-5 1L42-13V29L-5 43Z" fill={ink} stroke="#493e47" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M13 18L22 8L29 18L23 27Z" stroke="#fff1c8" strokeWidth="2.8" fill="none" strokeLinejoin="round"/>
  </>;
}

function Footbridge() {
  return <svg aria-hidden viewBox="0 0 178 83" width="178" height="83" style={{
    position:'absolute',left:918,top:505,overflow:'visible',
  }}>
    <path d="M4 71Q83 61 174 64L167 73Q88 81 12 75Z" fill="#233c49" opacity=".36"/>
    <path d="M8 68Q86 19 169 65L174 73Q89 39 6 76Z" fill="#554d49"/>
    <path d="M8 65Q88 16 171 62L171 67Q89 28 8 71Z" fill="#c59968"/>
    <path d="M17 59V43M48 46V26M83 35V18M117 41V23M154 55V37" fill="none" stroke="#80634f" strokeWidth="5" strokeLinecap="round"/>
    <path d="M15 44Q85 1 156 38" fill="none" stroke="#d0a57a" strokeWidth="5" strokeLinecap="round"/>
  </svg>;
}

export function CountProps({object,count,total,focus,beatFrame,frame}) {
  const horizontal=total<5?211:156;
  const xFor=index=>800+(index-(total-1)/2)*horizontal;
  return <>
    {object==='lantern'&&<Footbridge/>}
    {object==='lantern'&&!focus&&count===0&&<div style={{...sceneStyle,background:'radial-gradient(ellipse at 50% 76%,#10213155,transparent 59%)'}}/>}
    {Array.from({length:total},(_,index)=>{
      const isCurrent=focus===index+1;
      const pop=isCurrent?interpolate(frame-beatFrame,[0,7,21],[1,1.2,1],clamp):1;
      const active=index<count;
      const x=xFor(index);
      const y=(object==='star'?400:719)+Math.sin(index*2.1)*14;
      if(object==='lantern') return <Lantern key={index} x={x} y={y} number={index+1}
        scale={.89*pop} lit={active} lightFrame={isCurrent?beatFrame:undefined}/>;
      return <svg key={index} aria-hidden viewBox="-72 -69 144 138" width="144" height="138" style={{
        position:'absolute',left:x-72,top:y-69,scale:pop,overflow:'visible',
      }}>
        {object!=='star'&&<ellipse cy="44" rx="46" ry="12" fill="#24434d" opacity=".5"/>}
        {active&&<circle r="58" fill="#f6cd8f" opacity=".2"/>}
        {object==='berry'?<Berry glow={active}/>:object==='star'?<Star glow={active}/>:<Stone glow={active}/>}
      </svg>;
    })}
  </>;
}

export function GrowingProp({stage,watering,age,frame,fps}) {
  const growth=stage===0?0:interpolate(age,[0,.5*fps],[.7,1],clamp);
  const lean=Math.sin(frame/fps*2.2)*3;
  return <svg aria-hidden viewBox="0 0 1600 900" style={sceneStyle}>
    <ellipse cx="805" cy="793" rx="235" ry="35" fill="#304d4d" opacity=".54"/>
    <path d="M656 693h293l-29 74q-16 22-119 23q-98 0-115-22Z" fill="#bf8063" stroke="#645253" strokeWidth="6"/>
    <path d="M670 727Q752 753 939 723L922 755Q783 778 678 746Z" fill="#a66c60"/>
    <ellipse cx="802" cy="688" rx="148" ry="45" fill="#eed3a8" stroke="#645253" strokeWidth="6"/>
    <ellipse cx="802" cy="687" rx="121" ry="30" fill="#684f4f"/>
    <path d="M723 689q49-16 96-8m31 10q25-8 41-2" fill="none" stroke="#a77d65" strokeWidth="4" strokeLinecap="round"/>
    {stage===0&&<path d="M789 690Q797 678 813 680Q813 694 799 699Z" fill="#dcab76" stroke="#9b704e" strokeWidth="2"/>}
    {stage>0&&<g transform={`translate(802 684) rotate(${lean}) scale(${growth})`}>
      <path d={stage===1?'M0 0Q-14-24 6-62':stage===2?'M0 0Q-19-63 10-122':'M0 0Q-14-76 5-164'} fill="none" stroke="#73ac83" strokeWidth="9" strokeLinecap="round"/>
      <path d="M4-56Q26-93 54-71Q42-39 4-56Z" fill="#9fbc82" stroke="#557f6c" strokeWidth="3.5"/>
      {stage>=2&&<path d="M-3-65Q-57-106-77-71Q-51-42-3-65ZM4-96Q39-134 58-106Q43-84 4-96Z" fill="#85ad78" stroke="#557f6c" strokeWidth="4"/>}
      {stage>=3&&<g transform="translate(5 -163)">
        {[0,72,144,216,288].map(a=><ellipse key={a} cy="-32" rx="21" ry="31" transform={`rotate(${a})`} fill="#e69b9c" stroke="#935c71" strokeWidth="3.5"/>)}
        <circle r="20" fill="#f7cf84" stroke="#aa765f" strokeWidth="4"/><circle cx="-5" cy="-6" r="5" fill="#ffe9b6"/>
      </g>}
    </g>}
    {watering&&<g transform="translate(998 596) rotate(18)">
      <path d="M-43-14q-24-9-41-34L-99-66L-121-56L-108-39L-82 7L-43 17Z" fill="#87b0a4" stroke="#52766e" strokeWidth="5" strokeLinejoin="round"/>
      <path d="M36-42q51-15 54 21Q88 19 40 14" fill="none" stroke="#52766e" strokeWidth="10"/>
      <path d="M-48-43h90L49 17Q41 38 1 40Q-41 40-52 21Z" fill="#a9c0a7" stroke="#52766e" strokeWidth="6"/>
      <path d="M-37-17Q-11-23 11-19M-33 3Q-13 0 0 5" fill="none" stroke="#d2d6a0" strokeWidth="5" strokeLinecap="round"/>
      {[0,1,2,3].map((n)=>{
        const life=((frame+n*4)%20)/20;
        return <path key={n} d="M0-10Q10 0 0 9Q-8 4 0-10Z" transform={`translate(${-116-38*life} ${-47+86*life})`} fill="#bae1d9" opacity={1-life*.52}/>;
      })}
    </g>}
  </svg>;
}

export function ItemProps({activity,count,previous,age,fps}) {
  const sharing=activity==='sharing';
  const total=sharing?2:3;
  const curve=interpolate(age,[0,.72*fps],[0,1],clamp);
  const moved=count>previous;
  return <svg aria-hidden viewBox="0 0 1600 900" style={sceneStyle}>
    {sharing
      ?<g><path d="M511 715L1110 697L1229 810L382 838Z" fill="#ab746e" stroke="#765764" strokeWidth="4" opacity=".95"/>
        <path d="M529 727L1078 710L1159 795L436 819Z" fill="none" stroke="#e3c29a" strokeWidth="4" strokeDasharray="13 10"/>
        <path d="M709 704q91-30 180 0l-25 66q-53 33-123 4Z" fill="#bd8d65" stroke="#694f52" strokeWidth="4"/>
        <ellipse cx="798" cy="706" rx="90" ry="29" fill="#e0b585" stroke="#694f52" strokeWidth="4"/>
        <ellipse cx="798" cy="703" rx="71" ry="18" fill="#91685e"/>
        <path d="M723 733q72 21 154-1m-144 22q62 17 133-1m-114-27l17 56m34-47l3 50m31-53l-15 49" fill="none" stroke="#e1b17f" strokeWidth="4"/>
        {[530,1058].map(x=><g key={x}><ellipse cx={x} cy="748" rx="87" ry="36" fill="#d1a777" stroke="#694f52" strokeWidth="4"/>
          <ellipse cx={x} cy="744" rx="70" ry="25" fill="#f0d4a2" stroke="#a77b66" strokeWidth="3"/>
          <path d={`M${x-53} 746q47 26 105-1`} fill="none" stroke="#c59677" strokeWidth="3"/></g>)}</g>
      :<g><path d="M919 688Q1025 641 1197 682L1176 784Q1099 812 956 780Z" fill="#c39472" stroke="#6a5053" strokeWidth="6"/>
        <ellipse cx="1059" cy="689" rx="138" ry="35" fill="#e0b483" stroke="#6a5053" strokeWidth="6"/><ellipse cx="1059" cy="689" rx="120" ry="24" fill="#8b625d"/>
        <path d="M933 728Q1059 767 1183 724M944 756Q1055 791 1178 754" fill="none" stroke="#84655e" strokeWidth="4" opacity=".67"/></g>}
    {Array.from({length:total},(_,index)=>{
      const fromX=(sharing?774:647)+index*(sharing?50:73);
      const fromY=sharing?690:758;
      const toX=sharing?(index===0?530:1058):989+index*64;
      const toY=sharing?727:682;
      const p=index<count?moved&&index===count-1?curve:1:0;
      const x=interpolate(p,[0,1],[fromX,toX]);
      const y=interpolate(p,[0,1],[fromY,toY])-Math.sin(p*Math.PI)*107;
      return <g key={index} transform={`translate(${x} ${y}) rotate(${Math.sin(p*Math.PI)*13}) scale(${sharing?.63:.69})`}>
        {sharing?<Berry glow={p===1}/>:<Block number={index}/>}</g>;
    })}
  </svg>;
}
