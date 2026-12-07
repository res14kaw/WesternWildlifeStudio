import {useId} from 'react';
import {useCurrentFrame,useVideoConfig} from 'remotion';

const ink='#20323b';
const lip='#402633';
const rose='#e78d83';

const mouthShapes={
  A:{line:'M-17 1 Q-2 4 15 0'},
  B:{open:'M-18-1 Q-4-5 15-3 Q17 7 7 10 Q-10 12-18-1Z', teeth:'M-14 0 Q0-3 13-2 L12 1 Q0 4-12 3Z'},
  C:{open:'M-17-3 Q0-7 16-2 Q17 13 4 16 Q-13 17-17-3Z', tongue:'M-7 12 Q0 6 10 11 Q5 16-4 15Z'},
  D:{open:'M-15-4 Q-4-11 13-6 Q20 7 9 20 Q1 29-10 19 Q-20 9-15-4Z', tongue:'M-9 17 Q0 10 10 17 Q4 24-3 22Z'},
  E:{open:'M-12-5 Q0-13 12-3 Q18 8 9 17 Q1 22-9 15 Q-17 7-12-5Z', tongue:'M-7 14 Q2 10 8 15 Q1 21-7 14Z'},
  F:{open:'M-8-3 Q1-9 8-1 Q10 7 3 12 Q-6 14-9 5Z'},
  G:{open:'M-16-1 Q-1-6 14-3 Q13 6 2 8 Q-12 9-16-1Z', teeth:'M-13 1 Q-1-1 11-1 Q8 6 0 6 Q-8 6-13 1Z'},
  H:{open:'M-16-3 Q-1-7 16-3 Q17 13 6 15 Q-11 17-16-3Z', tongue:'M-7 12 Q-9 6-3 3 Q6 0 10 11 Q4 16-7 12Z'},
  X:{line:'M-18-2 Q-2 12 16-2'},
};

function Mouth({shape,mood,transform}) {
  const key=shape==='X'&&mood==='surprised'?'F':shape;
  const {line,open,teeth,tongue}=mouthShapes[key]??mouthShapes.X;
  return <g transform={transform}>
    {line&&<path d={line} fill="none" stroke={lip} strokeWidth="3.4" strokeLinecap="round"/>}
    {open&&<path d={open} fill={lip} stroke={lip} strokeWidth="1.5" strokeLinejoin="round"/>}
    {teeth&&<path d={teeth} fill="#fff1dc"/>}
    {tongue&&<path d={tongue} fill={rose}/>}
  </g>;
}

function useExpression(mood,offsetFrames) {
  const frame=useCurrentFrame()+offsetFrames;
  const {fps}=useVideoConfig();
  const time=frame/fps;
  const blinkClock=((time+.31)%3.65+3.65)%3.65;
  const blink=1-.92*Math.max(0,1-Math.abs(blinkClock-3.26)/.11);
  const openness=mood==='sleepy'?.58:mood==='wonder'||mood==='surprised'?1.13:1;
  return {time,eyeHeight:blink*openness};
}

function RaccoonEye({x,y,eyeHeight,look}) {
  return <g transform={`translate(${x} ${y}) scale(1 ${eyeHeight})`}>
    <ellipse rx="18.5" ry="26.5" fill="#fff0d2"/>
    <ellipse cx={look} cy="2" rx="10.8" ry="16.4" fill="#263139"/>
    <circle cx={look+3.4} cy="-2.3" r="4.2" fill="#fff9e7"/>
    <circle cx={look-3.3} cy="8.7" r="1.7" fill="#c8b7a7"/>
  </g>;
}

function RaccoonArm({x,y,angle,front,pointing=false}) {
  return <g transform={`translate(${x} ${y}) rotate(${angle})`}>
    <path d="M-7-8C-19-3-24 19-21 34C-19 54-13 76 3 83C11 87 24 79 25 68C26 53 13 29 15 11C18-5 4-15-7-8Z"
      fill={front?'#858580':'#696e72'} stroke={ink} strokeWidth="4"/>
    {pointing
      ?<path d="M-12 62Q-19 77-9 83Q-4 87 4 85L5 102Q6 112 14 110Q20 109 19 99L19 82Q28 78 27 70Q25 59 16 58Z" fill="#585c62" stroke={ink} strokeWidth="3.3" strokeLinejoin="round"/>
      :<path d="M-16 61Q-12 80 0 85Q10 88 22 80Q29 75 24 63Q15 58-2 65Z" fill="#565b60" stroke={ink} strokeWidth="3.3"/>}
    <path d="M-7 75Q-4 79 0 80M3 75Q7 78 10 79" fill="none" stroke="#323b43" strokeWidth="2.3" strokeLinecap="round"/>
  </g>;
}

function RaccoonLeg({x,angle,front}) {
  return <g transform={`translate(${x} -73) rotate(${angle})`}>
    <path d="M-18-9Q-31 1-26 19L-18 49L-13 60Q-8 70 11 69L28 65Q40 60 36 50Q33 44 22 44H13L14 20Q22 0 8-8Z"
      fill={front?'#777973':'#60676c'} stroke={ink} strokeWidth="4" strokeLinejoin="round"/>
    <path d="M-16 49Q-1 57 12 48L23 45Q37 46 37 55Q35 65 22 66L7 68Q-12 67-16 59Z" fill="#515860"/>
    <path d="M15 55Q21 55 24 59M24 52Q28 52 31 56" fill="none" stroke="#343e47" strokeWidth="2.4" strokeLinecap="round"/>
  </g>;
}

const tail='M14 37C-13 77-97 85-151 55C-189 33-209-19-189-52C-183-62-174-59-168-50C-155-30-130-12-105-9C-77-6-47-21-16-12C13-4 27 15 14 37Z';

export function Pip({x,y,scale=1,facing=1,action='idle',mood='happy',mouth='X',intensity=1,offsetFrames=0,detective=false}) {
  const {time,eyeHeight}=useExpression(mood,offsetFrames);
  const id=useId();
  const step=Math.sin(time*Math.PI*4.4);
  const idle=Math.sin(time*Math.PI*1.18);
  const walking=action==='walk';
  const hopping=action==='hop';
  const celebrating=action==='celebrate';
  const pointing=action==='point';
  const talk=action==='talk';
  const startled=action==='surprised';
  const jump=hopping?Math.max(0,Math.sin(time*Math.PI*2.1))*42:celebrating?Math.max(0,step)*17:0;
  const float=-(jump+(walking?Math.abs(step)*9:idle*2))*intensity;
  const stride=(walking?step*23:hopping?8:0)*intensity;
  const rearArm=celebrating?48+step*14:walking?-step*26:pointing?17:-8+idle*6;
  const frontArm=pointing?-106+idle*3:celebrating?-130+step*17:walking?step*26:startled?-35:talk?-19+step*6:-13+idle*6;
  const tilt=(pointing?-5:walking?4+step*2:mood==='thinking'?-3:idle*2.4)*intensity;
  const look=mood==='thinking'?-3:mood==='wonder'?5:2.6;
  const browLift=mood==='surprised'?12:mood==='wonder'?7:0;
  const shadowScale=1-Math.min(.27,jump/150);
  return <svg viewBox="-280 -405 560 440" width="560" height="440" aria-hidden="true"
    style={{position:'absolute',left:x-280,top:y-405,transformOrigin:'280px 405px',scale,overflow:'visible',pointerEvents:'none'}}>
    <defs>
      <linearGradient id={id+'-fur'} x1="0" x2=".9" y1=".1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#a6a498"/><stop offset="1" stopColor="#777c7b"/>
      </linearGradient>
      <linearGradient id={id+'-body'} x1="0" x2=".7" y2="1">
        <stop stopColor="#94968c"/><stop offset="1" stopColor="#686f73"/>
      </linearGradient>
      <linearGradient id={id+'-scarf'} x1="0" x2="1" y2=".8">
        <stop stopColor="#e58755"/><stop offset="1" stopColor="#b85343"/>
      </linearGradient>
      <clipPath id={id+'-tail'}><path d={tail}/></clipPath>
    </defs>
    <ellipse cx="-3" cy="-3" rx={110*shadowScale} ry="17" fill="#091c22" opacity={.33-jump/300}/>
    <g transform={`translate(0 ${float}) scale(${facing<0?-1:1} 1)`}>
      <g transform={`translate(-67 -101) rotate(${seededTailAngle(idle,step,walking,intensity)})`}>
        <path d={tail} fill="#828684" stroke={ink} strokeWidth="5.5" strokeLinejoin="round"/>
        <g clipPath={`url(#${id}-tail)`} fill="#484f57">
          <path d="M-233-74H-181Q-186-20-148 9Q-159 29-163 64L-212 67Z"/>
          <path d="M-153-44Q-155 4-107 24Q-126 43-128 83L-155 77Q-159 44-139 17Q-158-12-172-32Z"/>
          <path d="M-101-22Q-107 6-73 28Q-86 48-86 77L-110 80Q-115 53-96 27Q-118 6-123-21Z"/>
          <path d="M-52-27Q-57-1-27 16Q-40 41-39 69L-61 75Q-67 40-46 17Q-64-1-71-22Z"/>
        </g>
        <path d="M-186-35Q-178 13-122 30Q-79 43-41 27" fill="none" stroke="#c8bbab" strokeWidth="3" opacity=".36" strokeLinecap="round"/>
      </g>
      <RaccoonLeg x={-39} angle={-stride} front={false}/>
      <RaccoonArm x={-59} y={-177} angle={rearArm} front={false}/>
      <path d="M-43-205C-68-192-82-169-85-135C-89-98-83-67-58-56Q-11-33 41-56C68-65 80-95 75-138Q70-184 45-203Z"
        fill={`url(#${id}-body)`} stroke={ink} strokeWidth="5.5"/>
      <path d="M-34-151C-55-134-55-91-40-74Q-12-54 25-70C49-83 47-130 25-151Q1-171-34-151Z" fill="#d3c4aa"/>
      <path d="M-39-102Q-32-108-27-105M-28-92Q-24-97-17-96M-41-88Q-36-90-32-87" fill="none" stroke="#e5d6b9" strokeWidth="3.2" opacity=".68" strokeLinecap="round"/>
      <RaccoonLeg x={39} angle={stride} front/>
      <path d="M-54-196Q-85-180-98-161Q-112-143-138-147L-135-130L-151-129Q-103-122-91-143Q-76-167-43-166Z"
        fill={`url(#${id}-scarf)`} stroke="#503b39" strokeWidth="3.4" strokeLinejoin="round"
        transform={`rotate(${idle*7-(walking?step*5:0)} -52 -187)`}/>
      <path d="M-69-199Q-39-184 4-181Q39-178 64-193L70-181Q72-170 59-164Q11-151-40-165Q-62-172-74-182Z"
        fill={`url(#${id}-scarf)`} stroke="#503b39" strokeWidth="3.9"/>
      <path d="M-66-186Q-35-169 0-170M20-165Q44-164 60-173" fill="none" stroke="#f4aa71" strokeWidth="3" opacity=".8" strokeLinecap="round"/>
      {detective&&<g>
        <path d="M-61-164L32-59" fill="none" stroke="#423740" strokeWidth="13" strokeLinecap="round"/>
        <path d="M-61-164L32-59" fill="none" stroke="#d6ad72" strokeWidth="8" strokeLinecap="round"/>
        <path d="M24-103h42q9 0 9 8v35q0 8-9 8H28q-9 0-9-8v-34q0-8 5-9Z" fill="#946745" stroke="#433742" strokeWidth="4.5"/>
        <path d="M20-96h54l-7 19H27Z" fill="#cb965d" stroke="#684a49" strokeWidth="3"/>
        <circle cx="47" cy="-76" r="4" fill="#f6cb7a"/>
      </g>}
      <RaccoonArm x={60} y={-153} angle={frontArm} front pointing={pointing}/>
      <g transform={`rotate(${tilt} 0 -214)`}>
        <path d="M-82-280C-112-292-124-330-105-350Q-93-364-73-351Q-45-336-47-305Z" fill="#8e9084" stroke={ink} strokeWidth="5.5"/>
        <path d="M-90-295Q-110-316-101-336Q-95-347-81-338Q-61-327-63-310Z" fill="#c69186"/>
        <path d="M57-311Q61-342 88-353Q107-360 118-343Q132-320 105-289L83-285Z" fill="#a29c8c" stroke={ink} strokeWidth="5.5"/>
        <path d="M76-311Q80-334 99-339Q108-342 111-333Q116-320 99-302Z" fill="#cf9486"/>
        <path d="M-111-260Q-112-291-86-309Q-54-334 2-331Q51-331 83-309Q111-293 116-261L127-248L115-245L120-234L111-231Q100-202 63-190Q11-175-48-190Q-84-201-104-228L-118-233L-107-242L-120-253Z"
          fill={`url(#${id}-fur)`} stroke={ink} strokeWidth="5.5" strokeLinejoin="round"/>
        <path d="M-60-306Q-29-320 2-316Q34-318 60-307M-73-297L-63-302M73-299L82-292" fill="none" stroke="#c9c1aa" strokeWidth="3.7" opacity=".78" strokeLinecap="round"/>
        <path d="M-103-253Q-89-281-61-286Q-23-294-9-265Q-5-245-27-225Q-59-219-84-227Q-101-232-103-253Z"
          fill="#51575e" stroke="#3a4650" strokeWidth="2"/>
        <path d="M14-268Q27-293 61-290Q90-288 110-262Q111-241 89-227Q60-218 30-226Q16-240 14-268Z"
          fill="#4b535b" stroke="#3a4650" strokeWidth="2"/>
        <path d="M-89-233Q-58-238-31-233Q-11-231 8-243Q30-241 48-230Q70-228 94-230Q79-198 52-191Q9-179-38-194Q-72-200-89-233Z"
          fill="#d8c7ac"/>
        <path d="M-28-228Q-9-243 7-241Q24-242 39-227Q45-212 25-200Q2-193-17-202Q-34-211-28-228Z" fill="#f0ddba"/>
        <path d="M-73-223Q-62-217-49-220M61-218Q76-219 83-226" fill="none" stroke="#cc9a8e" strokeWidth="4" opacity=".71" strokeLinecap="round"/>
        <RaccoonEye x={-51} y={-258} eyeHeight={eyeHeight} look={look}/>
        <RaccoonEye x={57} y={-260} eyeHeight={eyeHeight} look={look}/>
        <path d={`M-72 ${-290-browLift} Q-52 ${-305-browLift} -32 ${-293-browLift} M35 ${-294-browLift-(mood==='thinking'?5:0)} Q55 ${-306-browLift} 74 ${-296-browLift}`}
          fill="none" stroke="#3a4148" strokeWidth="5" strokeLinecap="round"/>
        <path d="M-11-233Q12-242 23-230Q23-221 12-217Q1-216-8-223Q-13-227-11-233Z" fill="#3b3d43"/>
        <path d="M-3-233Q6-236 15-233" fill="none" stroke="#9e9790" strokeWidth="2.8" strokeLinecap="round"/>
        <Mouth shape={mouth} mood={mood} transform="translate(7 -212) scale(.82 .82)"/>
        <g fill="#b59183" opacity=".72">
          <circle cx="-36" cy="-219" r="2.1"/><circle cx="-28" cy="-216" r="1.5"/><circle cx="38" cy="-219" r="2.1"/><circle cx="46" cy="-222" r="1.6"/>
        </g>
        {detective&&<g transform="rotate(-9 4 -327)">
          <path d="M-56-324Q-58-348-28-360-6-374 27-358 54-347 53-323Z" fill="#987350" stroke="#413746" strokeWidth="5"/>
          <path d="M-58-327q61 3 111-1v12q-44 8-111 3Z" fill="#cc995d" stroke="#684d50" strokeWidth="3.1"/>
          <path d="M-11-315q63-15 95-3 18 9-8 14-32 4-74-2Z" fill="#a37a55" stroke="#53414a" strokeWidth="4"/>
          <path d="M-34-340q26-17 57-10m-7 26 6-27" fill="none" stroke="#d8ae75" strokeWidth="3" strokeLinecap="round" opacity=".72"/>
        </g>}
      </g>
    </g>
  </svg>;
}

function seededTailAngle(idle,step,walking,intensity) {
  return (7+idle*6+(walking?step*10:0))*intensity;
}

function FireflyWing({side,angle}) {
  return <g transform={`translate(${side*25} -122) scale(${side} 1) rotate(${angle})`}>
    <path d="M-6 12C3-8 45-39 81-40Q106-42 113-26Q123 0 89 17Q54 36-6 12Z"
      fill="#9ac6b8" fillOpacity=".72" stroke="#405e64" strokeWidth="3.3"/>
    <path d="M1 12Q47-7 91-28M22 8Q53 13 88 4M44-9Q52-22 66-29" fill="none" stroke="#d4e5cb" strokeWidth="2.7" strokeLinecap="round" opacity=".76"/>
    <path d="M9 15Q33 44 68 44Q90 43 87 29Q84 18 69 15Z" fill="#7da9ab" fillOpacity=".81" stroke="#405e64" strokeWidth="2.9"/>
  </g>;
}

function FireflyEye({x,y,eyeHeight,look}) {
  return <g transform={`translate(${x} ${y}) scale(1 ${eyeHeight})`}>
    <ellipse rx="11.8" ry="16.3" fill="#fff1d1"/>
    <ellipse cx={look} cy="1.3" rx="6.3" ry="10" fill="#4a352c"/>
    <circle cx={look+1.8} cy="-1.7" r="2.7" fill="#fffce8"/>
  </g>;
}

export function Luma({x,y,scale=1,facing=1,action='idle',mood='happy',mouth='X',intensity=1,offsetFrames=17,detective=false}) {
  const {time,eyeHeight}=useExpression(mood,offsetFrames);
  const id=useId();
  const wave=Math.sin(time*Math.PI*2.5);
  const fast=Math.sin(time*Math.PI*14);
  const excited=action==='celebrate'||action==='hop';
  const flying=action==='walk'||excited;
  const pointing=action==='point';
  const talk=action==='talk';
  const hover=wave*(excited?15:flying?11:8)*intensity;
  const wingAngle=fast*(flying?32:19)*intensity;
  const tilt=wave*(flying?6:3)+(pointing?-6:0);
  const rightHand=pointing?'M46-91Q63-92 75-106L89-124':excited?'M47-94Q69-96 76-123':'M45-91Q65-76 70-88';
  const leftHand=excited?'M-42-94Q-66-95-75-119':talk?'M-42-93Q-65-87-67-101':'M-43-92Q-57-75-67-82';
  const browLift=mood==='surprised'?8:mood==='wonder'?5:0;
  return <svg viewBox="-176 -261 352 324" width="352" height="324" aria-hidden="true"
    style={{position:'absolute',left:x-176,top:y-261,transformOrigin:'176px 261px',scale,overflow:'visible',pointerEvents:'none'}}>
    <defs>
      <radialGradient id={id+'-halo'}>
        <stop stopColor="#ffdd8f" stopOpacity=".48"/><stop offset=".46" stopColor="#ffb645" stopOpacity=".19"/>
        <stop offset="1" stopColor="#ffae40" stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={id+'-abdomen'} cx=".44" cy=".35" r=".8">
        <stop stopColor="#fff1a7"/><stop offset=".56" stopColor="#ffd376"/><stop offset="1" stopColor="#f6a851"/>
      </radialGradient>
      <linearGradient id={id+'-head'} x1="0" x2=".8" y1="0" y2="1">
        <stop stopColor="#ffe19a"/><stop offset="1" stopColor="#eeb15e"/>
      </linearGradient>
    </defs>
    <g transform={`translate(0 ${hover}) scale(${facing<0?-1:1} 1)`}>
      <circle cx="0" cy="-41" r={excited?103:93} fill={`url(#${id}-halo)`} opacity={.85+wave*.12}/>
      <g transform={`rotate(${tilt} 0 -103)`}>
        <FireflyWing side={-1} angle={wingAngle}/>
        <FireflyWing side={1} angle={-wingAngle-6}/>
        <g fill="none" stroke="#533e35" strokeWidth="3.4" strokeLinecap="round">
          <path d={`M-24-43Q-41-38 ${-43+wave*2} -24L-51-20M21-46Q38-36 ${43-wave*2} -24L51-21`}/>
          <path d="M-17-24Q-31-17-28-7L-34-4M16-19Q25-13 30-4L26 1"/>
        </g>
        <path d="M-49-85C-60-70-56-45-42-26Q-21 2 11-1Q37-7 53-36Q65-58 52-84Q39-105 10-107Q-26-110-49-85Z"
          fill={`url(#${id}-abdomen)`} stroke="#644b36" strokeWidth="4.2"/>
        <path d="M-50-56Q-15-31 50-48L53-54Q6-42-51-64ZM-43-33Q-12-15 38-27L42-33Q-8-23-46-40Z"
          fill="#d27c45" opacity=".7"/>
        <path d="M-53-94Q-61-78-45-69Q-17-52 17-61Q45-65 58-84Q63-98 46-110Q23-127-10-118Q-38-120-53-94Z" fill="#a86e47" stroke="#644b3b" strokeWidth="3.6"/>
        <path d="M-19-72Q-5-66 11-70M-33-77L-28-75" fill="none" stroke="#e3ae69" strokeWidth="3.1" strokeLinecap="round"/>
        {detective&&<g transform="translate(24 -76) rotate(13)">
          <path d="M-13 0v18l10-4 5 9 6-22Z" fill="#bd7b66" stroke="#694e4b" strokeWidth="2.7"/>
          <circle r="14" fill="#bad0b4" stroke="#546464" strokeWidth="3"/>
          <path d="M-6 0l4 4 8-8" fill="none" stroke="#42656a" strokeWidth="3" strokeLinecap="round"/>
        </g>}
        <path d={leftHand} fill="none" stroke="#674837" strokeWidth="5.5" strokeLinecap="round"/>
        <path d={rightHand} fill="none" stroke="#674837" strokeWidth="5.5" strokeLinecap="round"/>
        {pointing&&<path d="M89-124L97-133M89-124L97-124M89-124L89-133" fill="none" stroke="#674837" strokeWidth="3.3" strokeLinecap="round"/>}
        <g transform={`rotate(${wave*4} 0 -116)`}>
          <path d="M-27-161Q-38-186-41-207Q-43-219-54-220Q-60-221-65-216M22-161Q33-179 37-203Q39-217 53-220Q60-221 64-216" fill="none" stroke="#5f483b" strokeWidth="4" strokeLinecap="round"/>
          <circle cx="-65" cy="-216" r="5.7" fill="#ffd77c" stroke="#6b5140" strokeWidth="2.1"/>
          <circle cx="64" cy="-216" r="5.6" fill="#ffe18d" stroke="#6b5140" strokeWidth="2.1"/>
          <path d="M-64-136Q-61-163-32-174Q-10-184 21-176Q46-173 57-154Q68-137 58-116Q43-95 12-91Q-16-88-40-102Q-62-112-64-136Z"
            fill={`url(#${id}-head)`} stroke="#684b37" strokeWidth="4.7"/>
          <path d="M-45-151Q-24-170 2-166M14-165Q29-163 40-155" fill="none" stroke="#fff1b8" strokeWidth="3.1" opacity=".82" strokeLinecap="round"/>
          <ellipse cx="-38" cy="-122" rx="8" ry="4" fill="#db8263" opacity=".78"/>
          <ellipse cx="41" cy="-121" rx="8" ry="4" fill="#db8263" opacity=".78"/>
          <FireflyEye x={-25} y={-139} eyeHeight={eyeHeight} look={mood==='thinking'?-2.4:1.6}/>
          <FireflyEye x={24} y={-140} eyeHeight={eyeHeight} look={mood==='thinking'?-2.4:1.6}/>
          <path d={`M-36 ${-157-browLift} Q-26 ${-164-browLift} -16 ${-157-browLift} M15 ${-158-browLift} Q25 ${-164-browLift} 36 ${-157-browLift}`}
            fill="none" stroke="#744a34" strokeWidth="3" strokeLinecap="round"/>
          <Mouth shape={mouth} mood={mood} transform="translate(1 -120) scale(.67 .67)"/>
        </g>
      </g>
    </g>
  </svg>;
}
