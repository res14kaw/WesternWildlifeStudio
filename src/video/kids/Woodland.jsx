import {memo, useId} from 'react';
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion';

const stage = {position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none'};

const distantTrees = [
  [160, 460, .48], [218, 463, .37], [278, 452, .57], [344, 444, .38], [409, 425, .46],
  [465, 447, .34], [524, 462, .45], [611, 480, .35], [677, 489, .33], [746, 492, .43],
  [829, 473, .34], [900, 470, .38], [982, 442, .35], [1058, 441, .47], [1123, 426, .33],
  [1208, 428, .46], [1264, 440, .37], [1361, 458, .47], [1451, 480, .42],
];

const closeTrees = [
  [-5, 734, 1.64, -3], [76, 630, 1.08, 2], [157, 600, .96, -5], [222, 544, .67, 5],
  [1265, 548, .61, -5], [1343, 582, .89, 1], [1436, 655, 1.21, -4], [1547, 754, 1.89, 6],
  [1612, 722, 1.6, -5],
];

const stars = [
  [92, 95, 2.3], [183, 152, 2], [268, 92, 2.2], [318, 198, 1.7], [446, 79, 2],
  [490, 149, 1.9], [581, 100, 3.1], [616, 206, 2.2], [707, 58, 2], [750, 149, 2.5],
  [825, 236, 1.7], [885, 95, 2.5], [939, 170, 2.2], [1013, 83, 3.1], [1181, 70, 1.9],
  [1257, 153, 2.4], [1334, 57, 2.6], [1376, 187, 1.9], [1460, 107, 2.4], [1543, 160, 1.7],
];

function Pine({x, y, scale, tilt = 0, foliage, light, trunk}) {
  return <g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
    <path d="M-7 7 Q-4-67 -3-137 L7-137 Q4-48 13 8Z" fill={trunk}/>
    <path d="M2-238 C-8-197 -25-167 -44-156 Q-31-150 -20-157 C-32-131 -48-114 -62-111 Q-52-101 -31-109 C-49-78 -62-70 -78-64 Q-60-52 -37-65 Q-48-40 -89-26 Q-57-13 -25-35 Q-29-22 -35-17 Q-10-16 2-32 Q16-16 36-21 Q28-25 25-34 Q58-11 87-29 Q57-44 41-65 Q64-53 77-64 C52-74 39-87 31-108 Q51-102 65-111 C42-118 27-134 21-156 Q32-150 45-158 C23-174 12-204 2-238Z" fill={foliage}/>
    <path d="M2-237 Q-3-190 -19-164 Q-6-168 0-177 Q-11-132 -31-114 Q-13-121 0-139 Q-10-97 -37-71 Q-16-76 0-93 Q-8-58 -41-38 Q-14-42 0-58 L2-32 C16-16 27-18 34-21 Q27-28 25-34 Q53-18 68-23 C36-40 18-62 8-93 Q29-74 49-70 Q18-94 7-137 Q24-118 41-113 Q15-133 5-176 Q14-163 26-159 Q11-189 2-237Z" fill={light} opacity=".58"/>
    <path d="M3-61 Q1-33 6 4" fill="none" stroke="#8b8f68" strokeWidth="1.4" opacity=".38"/>
  </g>;
}

function Grass({x,y,scale = 1,fill}) {
  return <path d="M-25 1 Q-20-6 -36-18 Q-20-18 -8-7 Q-13-18 -18-29 Q-2-23 3-9 Q9-36 21-36 Q17-18 14-7 Q30-23 38-18 Q27-10 27 0Z"
    transform={`translate(${x} ${y}) scale(${scale})`} fill={fill}/>;
}

function Pebble({x,y,scale}) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <ellipse cx="1" cy="4" rx="18" ry="5" fill="#25283a" opacity=".36"/>
    <path d="M-17 0 Q-17-13 -5-16 Q11-18 16-6 L20 0 Q13 5 -3 5 Q-11 4 -17 0Z" fill="#596574"/>
    <path d="M-13-3 Q-12-14 -2-14 Q6-13 8-9 Q1-12 -8-5Z" fill="#8a9198" opacity=".62"/>
  </g>;
}

function Blossom({x, y, scale = 1, color}) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <path d="M1 0 Q-5-16 1-37 M1-12 Q-3-25 -17-25 M1-7 Q10-22 21-20" fill="none" stroke="#567f65" strokeWidth="3" strokeLinecap="round"/>
    <circle cx="-17" cy="-25" r="4.4" fill="#a6b47d"/>
    <circle cx="20" cy="-20" r="4.1" fill="#9caf77"/>
    <path d="M0-36 C-21-36 -15-51 -6-47 C-3-65 12-58 10-48 C27-51 26-34 13-36 C15-22 0-23 0-36Z" fill={color}/>
    <circle cx="5" cy="-41" r="5" fill="#f3d88e"/>
  </g>;
}

const WoodlandBackdrop = memo(function WoodlandBackdrop() {
  const id=useId().replace(/[^a-z\d]/gi, '');
  const ref = (name) => `url(#${id}-${name})`;
  return <svg width="1600" height="900" viewBox="0 0 1600 900" style={stage} aria-hidden="true">
    <defs>
      <linearGradient id={`${id}-sky`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#202e58"/><stop offset=".50" stopColor="#49577e"/><stop offset=".84" stopColor="#b18091"/><stop offset="1" stopColor="#dea58b"/>
      </linearGradient>
      <linearGradient id={`${id}-land`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#536c71"/><stop offset=".47" stopColor="#365a5e"/><stop offset="1" stopColor="#233c4b"/>
      </linearGradient>
      <linearGradient id={`${id}-trail`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#738382"/><stop offset=".42" stopColor="#8b807b"/><stop offset="1" stopColor="#5b5f6d"/>
      </linearGradient>
      <linearGradient id={`${id}-stream`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#9c929b"/><stop offset=".63" stopColor="#647c88"/><stop offset="1" stopColor="#3a6174"/>
      </linearGradient>
      <radialGradient id={`${id}-moonHalo`}>
        <stop stopColor="#ffd8a5" stopOpacity=".35"/><stop offset=".47" stopColor="#f2b289" stopOpacity=".12"/><stop offset="1" stopColor="#f2b289" stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={`${id}-wash`}>
        <stop stopColor="#f4cfa1" stopOpacity=".18"/><stop offset="1" stopColor="#ffce9a" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={`${id}-foreground`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#274951"/><stop offset="1" stopColor="#1f2f45"/>
      </linearGradient>
    </defs>
    <rect width="1600" height="900" fill={ref('sky')}/>
    <ellipse cx="864" cy="422" rx="754" ry="240" fill={ref('wash')}/>
    <circle cx="1118" cy="201" r="183" fill={ref('moonHalo')}/>
    <circle cx="1118" cy="201" r="63" fill="#f9d9ae"/>
    <path d="M1082 158 Q1070 223 1125 249 Q1097 258 1073 241 Q1036 199 1082 158Z" fill="#f3bd9c" opacity=".45"/>
    <circle cx="1139" cy="169" r="8" fill="#e7b99c" opacity=".25"/>
    <circle cx="1152" cy="213" r="6" fill="#e8bda1" opacity=".26"/>
    {stars.map(([x,y,r],index)=><circle key={x} cx={x} cy={y} r={r} fill={index%3===0?'#ffeabd':'#dbe7f2'} opacity={.45+(index%5)*.085}/>)}
    <g fill="none" stroke="#ffe8bb" strokeLinecap="round" strokeWidth="1.6" opacity=".7">
      <path d="M576 100h10m-5-5v10M1008 83h10m-5-5v10M1330 57h9m-4.5-4.5v9"/>
    </g>
    <g fill="none" strokeLinecap="round">
      <path d="M105 242 Q225 249 346 235 M183 254 Q270 258 315 249 M1198 294 Q1290 285 1384 297 M1249 307 Q1297 302 1352 307" stroke="#ebbdba" strokeWidth="3" opacity=".31"/>
      <path d="M452 296 Q549 282 670 306 M148 314 Q260 291 316 306" stroke="#bec0da" strokeWidth="2" opacity=".28"/>
    </g>
    <path d="M0 436 72 369 118 375 190 326 242 343 369 239 426 247 555 349 608 339 724 420 788 426 865 399 930 337 999 360 1097 319 1178 335 1306 241 1364 270 1472 349 1518 331 1600 398 V645 H0Z" fill="#626981"/>
    <path d="M243 343 369 239 426 247 473 284 435 270 414 278 385 260 334 289 375 280 318 320Z M1178 335 1306 241 1364 270 1396 294 1345 279 1317 286 1302 260 1280 294 1249 299Z" fill="#b7a1ad" opacity=".51"/>
    <path d="M0 448 Q120 382 232 398 Q319 419 406 377 Q492 332 577 375 Q719 441 827 419 Q908 390 958 384 Q1090 379 1203 422 Q1338 448 1600 389 V677 H0Z" fill="#515f78"/>
    <path d="M0 473 Q216 431 339 458 Q437 461 537 431 Q667 418 804 472 Q924 429 1096 425 Q1208 432 1313 466 Q1434 474 1600 447 V682 H0Z" fill="#697b88" opacity=".72"/>
    <path d="M0 497 Q216 431 402 430 Q468 431 534 463 Q667 452 786 498 Q914 453 1045 440 Q1221 411 1387 476 Q1500 486 1600 461 V900 H0Z" fill={ref('land')}/>
    {distantTrees.map(([x,y,scale],index)=><Pine key={x} x={x} y={y+16} scale={scale}
      foliage={index%3===0?'#4e6a6e':'#496369'} light="#72908b" trunk="#596269" tilt={index%5-2}/>)}
    <path d="M1006 528 C1081 473 1132 498 1215 460 C1329 443 1444 461 1600 470 L1600 658 C1475 635 1393 613 1275 598 C1139 581 1084 594 1012 558 Q980 543 1006 528Z" fill="#3b5867"/>
    <path d="M1023 535 C1107 482 1160 505 1228 471 C1359 452 1451 476 1600 481 L1600 639 C1454 618 1387 602 1270 588 C1155 570 1094 581 1033 556 Q1002 546 1023 535Z" fill={ref('stream')}/>
    <g fill="none" stroke="#dbc0b4" strokeLinecap="round" opacity=".36">
      <path d="M1130 520 Q1182 513 1251 517 M1162 533 Q1239 522 1326 532 M1276 492 Q1340 488 1392 492 M1319 553 Q1404 553 1476 568 M1422 503 Q1492 498 1547 506" strokeWidth="3"/>
      <path d="M1218 548 Q1246 544 1277 547 M1475 533 Q1520 536 1552 546 M1249 565 Q1288 560 1321 566 M1093 547 Q1120 544 1138 545" strokeWidth="2"/>
    </g>
    <path d="M0 646 Q187 590 398 598 Q595 615 761 544 Q988 478 1074 525 Q1103 545 1118 566 Q1089 554 1044 550 Q959 540 885 579 Q838 604 799 660 Q928 624 1214 650 Q1421 670 1600 752 V876 H0Z" fill="#678078"/>
    <path d="M0 657 Q197 607 408 615 Q596 626 772 557 Q958 501 1057 533 Q1100 548 1126 565 Q1020 541 944 563 Q845 586 806 654 C946 637 1118 628 1273 668 Q1450 711 1600 776 V900 H0Z" fill={ref('trail')}/>
    <path d="M-4 710 Q151 677 307 674 Q475 675 593 641 M784 640 Q894 584 971 578 M1028 672 Q1188 671 1386 737" fill="none" stroke="#c1a191" strokeWidth="3.5" strokeLinecap="round" opacity=".41"/>
    <path d="M27 692 Q204 649 391 646 M428 641l36-5m15-3 42-10 M845 582q52-28 117-32 M1131 693q64 2 123 15 M1430 759l48 18" fill="none" stroke="#deb1a0" strokeWidth="2.1" strokeLinecap="round" opacity=".3"/>
    <path d="M0 605 Q66 555 153 546 Q171 553 193 566 Q111 589 90 646 Q51 681 0 691Z" fill="#31535b"/>
    <path d="M1387 599 Q1474 555 1600 563 V826 Q1512 765 1456 717 Q1428 684 1387 599Z" fill="#365b5f"/>
    {closeTrees.map(([x,y,scale,tilt],index)=><Pine key={x} x={x} y={y} scale={scale} tilt={tilt}
      foliage={index%2?'#2e535d':'#254555'} light={index%2?'#4e7066':'#416763'} trunk="#334857"/>)}
    <path d="M0 785 Q145 778 190 825 Q338 832 421 828 Q505 820 619 852 Q751 866 892 835 Q1023 820 1142 844 Q1272 860 1366 827 Q1492 777 1600 782 V900 H0Z" fill={ref('foreground')}/>
    <path d="M0 839 Q113 800 237 851 Q401 874 558 900 H0Z M1600 828 Q1495 844 1411 869 Q1305 882 1208 900 H1600Z" fill="#1c293e" opacity=".71"/>
    {[[35,761,.6],[125,789,1.3],[194,820,.95],[288,839,.75],[414,829,.85],[530,836,.68],[653,862,1],[771,869,.7],[913,842,1.2],[1109,841,.8],[1253,862,.95],[1391,819,1.2],[1502,799,1.3],[1572,801,.91]]
      .map(([x,y,scale],index)=><Grass key={x} x={x} y={y} scale={scale} fill={index%2?'#3e6a65':'#30545b'}/>)}
    {[[71,770,.72],[178,783,.66],[239,814,.52],[544,824,.5],[980,823,.61],[1254,837,.53],[1349,802,.62],[1489,776,.65]]
      .map(([x,y,scale])=><Pebble key={x} x={x} y={y} scale={scale}/>)}
    {[[61,812,.66,'#b79bc0'],[292,863,.58,'#d3a1a6'],[385,857,.47,'#a9c5b1'],[1150,878,.57,'#d3a1a6'],[1309,872,.67,'#a2adc6'],[1530,829,.7,'#d3a990']]
      .map(([x,y,scale,color])=><Blossom key={x} x={x} y={y} scale={scale} color={color}/>)}
    <g fill="#c7a093" opacity=".28">
      <ellipse cx="125" cy="710" rx="13" ry="2"/><ellipse cx="244" cy="700" rx="16" ry="2"/><ellipse cx="274" cy="712" rx="5" ry="1.2"/>
      <ellipse cx="427" cy="668" rx="8" ry="1.6"/><ellipse cx="695" cy="686" rx="15" ry="2.4"/><ellipse cx="730" cy="694" rx="6" ry="1.4"/>
      <ellipse cx="907" cy="613" rx="13" ry="1.5"/><ellipse cx="1144" cy="728" rx="19" ry="2"/><ellipse cx="1181" cy="736" rx="7" ry="1.7"/>
      <ellipse cx="1321" cy="760" rx="12" ry="1.5"/><ellipse cx="1351" cy="762" rx="8" ry="2"/>
    </g>
  </svg>;
});

const motes = [[113,481,12,2.9],[252,559,32,2.1],[364,489,48,2.3],[511,582,71,2.5],
  [726,538,69,2.6],[846,472,21,2.2],[944,562,50,2.1],[1176,492,4,2.4],[1302,550,81,2.6],[1498,475,91,3]];

export function Woodland() {
  const frame = useCurrentFrame();
  const {fps}=useVideoConfig();
  const seconds=frame/fps;
  return <>
    <WoodlandBackdrop/>
    <svg width="1600" height="900" viewBox="0 0 1600 900" style={stage} aria-hidden="true">
      {motes.map(([x,y,phase,radius])=>{
        const a=seconds*.72+phase;
        const light=.22+.5*(.5+.5*Math.sin(a*1.8));
        const cx=x+18*Math.sin(a);
        const cy=y+13*Math.sin(a*.67);
        return <g key={x} opacity={light}><circle cx={cx} cy={cy} r={radius*2.4} fill="#ffcd74" opacity=".12"/>
          <circle cx={cx} cy={cy} r={radius} fill="#ffe4a0"/></g>;
      })}
    </svg>
  </>;
}

export function Lantern({x,y,number,lit=false,scale=1,lightFrame}) {
  const frame=useCurrentFrame();
  const {fps}=useVideoConfig();
  const id=useId().replace(/[^a-z\d]/gi, '');
  const age=lightFrame===undefined?fps:frame-lightFrame;
  const bloom=lit?interpolate(age,[0,fps*.28],[0,1],{extrapolateLeft:'clamp',extrapolateRight:'clamp'}):0;
  const pulse=interpolate(age,[0,fps*.17,fps*.50],[.62,1,.79],{extrapolateLeft:'clamp',extrapolateRight:'clamp'});
  const shown=bloom>.47;
  return <svg width="278" height="253" viewBox="-139 -155 278 253" aria-hidden="true"
    style={{position:'absolute',left:x-139*scale,top:y-155*scale,width:278*scale,height:253*scale,overflow:'visible',pointerEvents:'none'}}>
    <defs>
      <radialGradient id={`${id}-halo`}><stop stopColor="#ffcb73" stopOpacity=".76"/>
        <stop offset=".34" stopColor="#ffbf6c" stopOpacity=".37"/><stop offset="1" stopColor="#f5a65f" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={`${id}-anglex`} x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="#fff4bc"/><stop offset=".5" stopColor="#ffd586"/><stop offset="1" stopColor="#ef9c55"/>
      </linearGradient>
    </defs>
    <ellipse cx="2" cy="1" rx="42" ry="9" fill="#232c3e" opacity=".42"/>
    {bloom>0&&<>
      <ellipse cx="0" cy="1" rx="116" ry="44" fill={`url(#${id}-halo)`} opacity={bloom*.55}/>
      <circle cx="0" cy="-57" r={109*pulse} fill={`url(#${id}-halo)`} opacity={bloom*.88}/>
    </>}
    <path d="M-13-82 Q-18-105 0-105 Q18-105 13-82" fill="none" stroke="#302740" strokeWidth="8" strokeLinecap="round"/>
    <path d="M-12-84 Q-15-102 0-102 Q15-102 12-84" fill="none" stroke="#96776c" strokeWidth="3.2"/>
    <rect x="-31" y="-15" width="62" height="16" rx="5" fill="#37394b"/>
    <path d="M-30-11 L-28-71 Q-25-78 0-81 Q25-78 28-71 L30-11Z" fill="#4b4d61" stroke="#303547" strokeWidth="6"/>
    <path d="M-24-15 L-22-67 Q-20-73 0-76 Q20-73 22-67 L24-15Z" fill="#686579"/>
    <path d="M-24-15 L-22-67 Q-20-73 0-76 Q20-73 22-67 L24-15Z" fill={`url(#${id}-anglex)`} opacity={bloom}/>
    <path d="M-36-74 Q-29-85 0-91 Q29-85 36-74 L33-69 H-33Z" fill="#3f394d" stroke="#303247" strokeWidth="3"/>
    <path d="M-27-78 Q-16-85 1-86 Q13-85 25-80 M-27-7 H25" fill="none" stroke={shown?'#ddaa72':'#8c7877'} strokeWidth="2.4" strokeLinecap="round" opacity=".75"/>
    <path d="M-25-63 L-28-15 M25-63 L28-15" stroke="#373449" strokeWidth="3" strokeLinecap="round"/>
    {shown&&<text x="0" y="-36" textAnchor="middle" dominantBaseline="central" fill="#54344b"
      fontFamily="'Segoe UI Rounded','Arial Rounded MT Bold','Segoe UI',sans-serif" fontWeight="850" fontSize="37" opacity={bloom}>{number}</text>}
    {lit&&age>=0&&age<fps*.74&&[[-41,-61],[-15,-105],[29,-113],[45,-69]].map(([cx,cy],n)=>{
      const rise=age/fps*27;
      const opacity=bloom*(1-age/(fps*.74));
      return <path key={n} d={`M${cx-4} ${cy-rise}h8m-4-4v8`} fill="none" stroke="#fff0ba"
        strokeWidth="2.5" strokeLinecap="round" opacity={opacity}/>;
    })}
  </svg>;
}
