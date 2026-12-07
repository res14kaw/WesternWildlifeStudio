import {useId} from 'react';
import {interpolate} from 'remotion';

const starPath='M0-42 11-13 42-13 17 6 26 38 0 19-26 38-17 6-42-13-11-13Z';
const moon={x:1278,y:189};
const flag={x:957,y:253};
const spinner={x:963,y:592};
const stops={extrapolateLeft:'clamp',extrapolateRight:'clamp'};

const wallCourses=[
  'M544 380h430m-439 52h448m-462 52h475m-486 52h499m-513 52h529m-540 53h554',
  'M635 381v51m205-51v51m-103 1v51m182-51v51m-318 0v52m239-52v52m-135 0v52m239-52v52m-402 0v53m262-53v53',
];
const windows=[
  'M564 466Q564 430 595 430q32 0 32 36v43h-63Z',
  'M806 331h42v55h-42Z',
];
const reeds=[
  [86,822,1.1],[133,774,.82],[207,850,1.48],[465,853,1.06],
  [1229,823,.92],[1408,790,.82],[1480,841,1.35],[1524,782,.9],
];
const clueLabels=['', 'Moving light', 'Waving flag', 'Turning mirror'];

function ClueMarker({point,age,fps}) {
  if(!point||age<0||age>2.5*fps) return null;
  const alpha=interpolate(age,[0,.25*fps,1.8*fps,2.5*fps],[0,.93,.93,0],stops);
  return <g transform={`translate(${point.x} ${point.y})`} opacity={alpha}>
    <circle r="58" fill="none" stroke="#1a2b48" strokeWidth="10"/>
    <circle r="58" fill="none" stroke="#ffe292" strokeWidth="4" strokeDasharray="7 9"/>
  </g>;
}

export function MysteryNotebook({clues,revealed}) {
  if(!clues) return null;
  return <div data-testid="mystery-notebook" style={{position:'absolute',left:126,top:89,display:'grid',gap:7,
    padding:'14px 20px 17px',borderRadius:18,background:'#172748ef',border:'2px solid #b8c6bd77',
    boxShadow:'0 8px 20px #1120375e',color:'#fff0c9',fontFamily:'"Trebuchet MS","Segoe UI",sans-serif'}}>
    <div style={{display:'flex',gap:12,alignItems:'center',fontSize:22,fontWeight:700,color:'#facc7d'}}>
      {revealed?'MYSTERY SOLVED':`CLUE ${clues} OF 3`}
      {[1,2,3].map(n=><span key={n} style={{width:13,height:13,borderRadius:'50%',border:'2px solid #efcb82',
        background:n<=clues?'#efcb82':'transparent'}}/>)}
    </div>
    <strong style={{fontSize:34,lineHeight:1.05}}>{revealed?'Moonlight and a mirror':clueLabels[clues]}</strong>
  </div>;
}

export function LighthouseMystery({frame,fps,clue=0,clueAge=-1,revealed=false,revealAge=0}) {
  const id=useId();
  const paint=name=>`url(#${id}-${name})`;
  const time=frame/fps;
  const spin=time*1.62;
  const gust=(Math.sin(spin)+1)/2;
  const reflection={x:739+Math.sin(spin)*73,y:486+Math.sin(spin-.7)*30};
  const turn=Math.cos(spin);
  const ribbonTip=255+gust*22;
  const rayAlpha=revealed?interpolate(revealAge,[0,.6*fps],[0,.66],stops):0;
  const spotlight=[null,reflection,{x:flag.x+53,y:flag.y+7},spinner][clue];
  return <svg data-testid="lighthouse-mystery" data-clue={clue} data-revealed={revealed}
    viewBox="0 0 1600 900" width="1600" height="900" aria-hidden="true"
    style={{position:'absolute',inset:0,pointerEvents:'none'}}>
    <defs>
      <linearGradient id={id+'-sky'} x1=".08" y1="0" x2=".41" y2="1">
        <stop stopColor="#202e52"/><stop offset=".51" stopColor="#525778"/><stop offset="1" stopColor="#c18c83"/>
      </linearGradient>
      <linearGradient id={id+'-sea'} x2=".24" y2="1">
        <stop stopColor="#636e86"/><stop offset="1" stopColor="#243c57"/>
      </linearGradient>
      <linearGradient id={id+'-stone'} x1="0" y1=".37" x2="1" y2=".56">
        <stop stopColor="#9f8586"/><stop offset=".42" stopColor="#d7aea0"/><stop offset=".71" stopColor="#b58f91"/>
        <stop offset="1" stopColor="#74677a"/>
      </linearGradient>
      <linearGradient id={id+'-grass'} x1=".2" y1="0" x2=".7" y2="1">
        <stop stopColor="#728188"/><stop offset=".42" stopColor="#475a6a"/><stop offset="1" stopColor="#29334a"/>
      </linearGradient>
      <radialGradient id={id+'-halo'}>
        <stop stopColor="#ffdf9e" stopOpacity=".68"/><stop offset=".44" stopColor="#ffe6b1" stopOpacity=".23"/>
        <stop offset="1" stopColor="#fdd993" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id+'-mirror'} x2=".9" y2=".8">
        <stop stopColor="#fae7c1"/><stop offset=".51" stopColor="#a5d6d6"/><stop offset="1" stopColor="#607892"/>
      </linearGradient>
      <clipPath id={id+'-tower'}><path d="M566 317h403l68 371H479Z"/></clipPath>
    </defs>
    <path d="M0 0h1600v900H0Z" fill={paint('sky')}/>
    <g fill="#f8dcc4" opacity=".74">
      <circle cx="163" cy="115" r="3"/><circle cx="365" cy="195" r="4"/><circle cx="541" cy="128" r="3"/>
      <circle cx="879" cy="93" r="4"/><circle cx="1087" cy="138" r="3"/><circle cx="1484" cy="100" r="3.4"/>
      <path d="M291 82v14m-7-7h14m1072 73v14m-7-7h14" stroke="#ffe5be" strokeWidth="2.6" strokeLinecap="round"/>
    </g>
    <path d="M23 246Q113 199 205 244q73-11 111 16H23Zm1106 41q86-48 151-19 85-43 162 13l94 11h-407Z"
      fill="#ddafad" opacity=".21"/>
    <circle cx={moon.x} cy={moon.y} r="111" fill={paint('halo')}/>
    <circle cx={moon.x} cy={moon.y} r="46" fill="#ffe5b6"/>
    <path d="M1244 182q23-29 49-26m-20 70q29-6 40-29" fill="none" stroke="#edc59d" strokeWidth="4" opacity=".55" strokeLinecap="round"/>
    <path d="M0 484q253-25 514 10 213-63 445-22 371-79 641 9v244H0Z" fill="#616b84"/>
    <path d="M0 529q273-9 505 3 423-10 1095 17v351H0Z" fill={paint('sea')}/>
    <g fill="none" stroke="#e3bfae" strokeWidth="2.7" strokeLinecap="round" opacity=".43">
      {Array.from({length:12},(_,i)=>{
        const y=551+i*15;
        const x=1085+i*18+Math.sin(time*.65+i*.7)*30;
        return <path key={i} d={`M${x} ${y}q51-10 94-2m-1065 ${12-i%3}q69-8 112 0`}/>;
      })}
    </g>

    <path d="M0 686q124-47 278-17l88 5q173-44 306-15 163 9 313 34 145 44 249 26 113-11 232 57l134 12v112H0Z"
      fill={paint('grass')} stroke="#475a6a" strokeWidth="4"/>
    <path d="M0 824q80-58 218-60 212-81 456-60 159-18 367 29 198 73 559 77v90H0Z" fill="#917e7f" opacity=".8"/>
    <path d="M0 872q184-58 412-58 251-60 492-38 274 43 512 45l184 57v22H0Z" fill="#766a74"/>
    <path d="M0 877q62-15 107-5 176-25 309 28H0Zm1183 23q161-53 277-47l140 10v37Z" fill="#344457"/>
    <path d="M479 686h558l-18 27H499Z" fill="#5e596c" stroke="#444253" strokeWidth="4"/>
    <path d="M566 317h403l68 371H479Z" fill={paint('stone')} stroke="#584d68" strokeWidth="5"/>
    <g clipPath={`url(#${id}-tower)`} fill="none" stroke="#685466" strokeWidth="2.6" opacity=".37">
      {wallCourses.map(d=><path key={d} d={d}/>)}
      <path d="M545 566q61 20 97 12l-15 91-141 17 28-129Z" fill="#7f777f"/>
      <path d="M528 554q15-13 53 5m-56 68q55-12 109-4m281-214q52-2 109-34" stroke="#f0c6a5" opacity=".55"/>
    </g>
    {windows.map(d=><path key={d} d={d} fill="#4f5068" stroke="#705f74" strokeWidth="5"/>)}
    <path d="M573 501h45v-35q0-24-23-24t-22 24Zm241-167h25v44h-25Z" fill="#f2bd83" opacity=".85"/>
    <path d="M595 443v58m-22-26h45m208-140v42" stroke="#7e6875" strokeWidth="4"/>
    <path d="M851 682v-117q0-53 39-53t38 53v117Z" fill="#53596e" stroke="#6f5e71" strokeWidth="6"/>
    <path d="M855 582h69m-69 47h69m-45-108v160m23-160v160" stroke="#aaa0a0" strokeWidth="2" opacity=".62"/>
    <circle cx="909" cy="606" r="6" fill="#e6c08a"/>
    <path d="M531 299h468v28H531Z" fill="#5a536b" stroke="#49415b" strokeWidth="4"/>
    <path d="M588 223h354v76H588Z" fill="#bd956f" stroke="#544b64" strokeWidth="5"/>
    <path d="M604 232h322v66H604Z" fill="#e2ba82"/>
    <path d="M660 232v70m56-70v70m48-70v70m51-70v70m54-70v70" stroke="#82667a" strokeWidth="7"/>
    <path d="M565 232l199-112 205 112-42 9H605Z" fill="#915e76" stroke="#514a69" strokeWidth="6" strokeLinejoin="round"/>
    <path d="M623 211l141-81 155 81M674 211l90-80 115 80" fill="none" stroke="#bf8491" strokeWidth="2.7" opacity=".67"/>
    <path d="M761 120v-25" stroke="#564b69" strokeWidth="8" strokeLinecap="round"/>
    <path d="M766 96h12" stroke="#deb098" strokeWidth="4" strokeLinecap="round"/>

    <path d={`M${flag.x} 303v-89`} stroke="#695868" strokeWidth="9" strokeLinecap="round"/>
    <path d={`M${flag.x+2} 232Q995 ${218+gust*13} 1035 ${ribbonTip-19}L1026 ${ribbonTip-4} 1051 ${ribbonTip+8}Q1002 ${253+gust*14} ${flag.x+2} 265Z`}
      fill="#cf886d" stroke="#715468" strokeWidth="4" strokeLinejoin="round"/>
    <path d={`M${flag.x+10} 240q42 ${gust*9-13} 72 ${ribbonTip-253}`} fill="none" stroke="#f7c392" strokeWidth="4" strokeLinecap="round"/>

    <g transform={`translate(${spinner.x} ${spinner.y})`}>
      <ellipse cx="0" cy="124" rx="52" ry="13" fill="#303849" opacity=".5"/>
      <path d="M-44 104h88l-8 25h-72Z" fill="#ad877b" stroke="#655568" strokeWidth="4"/>
      <path d="M-3 108V0" stroke="#725d69" strokeWidth="11" strokeLinecap="round"/>
      <path d="M-1 106V5" stroke="#c0a18c" strokeWidth="3" strokeLinecap="round"/>
      <g transform={`rotate(${spin*180/Math.PI})`}>
        {[0,120,240].map(angle=><path key={angle} transform={`rotate(${angle})`}
          d="M0-2Q-27-17-35-58-5-69 15-42L4-3Z" fill="#8bb8ac" stroke="#4d6873" strokeWidth="3.8"/>)}
        <path d="M-30-52q26-8 42 12" fill="none" stroke="#d9d6ab" strokeWidth="3" strokeLinecap="round"/>
      </g>
      <g transform={`scale(${.46+Math.abs(turn)*.46} .9)`}>
        <path d={starPath} fill={paint('mirror')} stroke="#584e65" strokeWidth="4.5" strokeLinejoin="round"/>
        <path d="M-25-9h22L0-25m5 27L13-4" stroke="#fff3d0" strokeWidth="4" fill="none" strokeLinecap="round"/>
      </g>
    </g>
    {revealed&&<path data-testid="mystery-ray" d={`M${moon.x-31} ${moon.y+34} ${spinner.x} ${spinner.y} ${reflection.x} ${reflection.y}`}
      fill="none" stroke="#ffe9af" strokeWidth="6" strokeDasharray="11 15" strokeLinecap="round" strokeLinejoin="round" opacity={rayAlpha}/>}
    <g transform={`translate(${reflection.x} ${reflection.y}) rotate(${Math.sin(spin)*9})`} data-testid="moving-star">
      <circle r="77" fill={paint('halo')} opacity=".81"/>
      <path d={starPath} fill="#ffe6a7" opacity={.86+gust*.13} stroke="#ffe8ae" strokeWidth="7" strokeLinejoin="round"/>
      <path d="m0-24 6 17 17 1-13 11 5 18-15-10-15 10 5-18-13-11 17-1Z" fill="#fff5ce" opacity=".81"/>
    </g>
    {reeds.map(([x,y,scale],i)=><g key={x} transform={`translate(${x} ${y}) scale(${scale}) rotate(${Math.sin(spin+i*.4)*9})`}>
      <path d="M0 0Q-2-30-38-40-28-19-7 0m7 0Q12-38 32-53 35-21 3 0m-3 0q2-52-12-71-6 41 10 71" fill="#485e67"
        stroke="#42525f" strokeWidth="3" strokeLinejoin="round"/>
    </g>)}
    <ClueMarker point={spotlight} age={clueAge} fps={fps}/>
  </svg>;
}
