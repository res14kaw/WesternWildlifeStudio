import {createHash} from 'node:crypto';
import {authoredIllustration} from './authored-illustration.mjs';

const palettes=[
  {space:'#071b32',deep:'#071022',bright:'#37c2d5',soft:'#7adde1',accent:'#f2cc88'},
  {space:'#16243c',deep:'#091026',bright:'#6bbbd1',soft:'#d0e7ee',accent:'#efb369'},
  {space:'#262647',deep:'#0a1028',bright:'#b2a9ed',soft:'#e3d2f4',accent:'#ffd29b'},
];
const noaaOceanReference='https://www.noaa.gov/jetstream/ocean/layers-of-ocean';
const noaaJellyReference='https://oceanexplorer.noaa.gov/multimedia/video-playlist-best-jellyfish/';
const stingingReference='https://ocean.si.edu/ocean-life/invertebrates/jellyfish-tentacles-close';

const quote=value=>String(value??'').replace(/[&<>"']/g,character=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;',
}[character]));
const text=(x,y,words,{size=34,fill='#ebf3f7',weight=650}={})=>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}">${quote(words)}</text>`;

function depthChart(palette) {
  const layers=[['Sunlit zone',0,200,'#4a9fb8',124],['Twilight zone',200,1000,'#245b7d',123],
    ['Midnight zone',1000,4000,'#23355f',250],['Below 4,000 m',4000,null,'#11182e',100]];
  let y=115;
  const bands=layers.map(([label,start,end,color,height],index)=>{
    const line=y;
    y+=height;
    const depth=end?`${start.toLocaleString('en-US')}–${end.toLocaleString('en-US')} m`:'Deeper zones';
    return `<rect x="540" y="${line}" width="820" height="${height-4}" rx="14" fill="${color}"/>
      ${text(587,line+49,label,{size:index===2?48:33,fill:index===2?palette.accent:'#f0f5fc'})}
      ${text(587,line+(index===2?100:88),depth,{size:index===2?28:23,fill:'#d6e8ff'})}
      ${index===2?`<path d="M1180 ${line+38}v${height-79}" stroke="${palette.accent}" stroke-width="3" stroke-dasharray="7 10"/>
      <circle cx="1180" cy="${line+height-49}" r="11" fill="${palette.accent}"/>`:''}`;
  }).join('');
  return `${text(540,89,'Ocean layers · schematic',{size:27,fill:palette.soft})}
    <path d="M486 116v590" stroke="${palette.bright}" stroke-width="3" stroke-dasharray="3 12" opacity=".7"/>${bands}`;
}

function jellyBell(cx,cy,palette,spread) {
  const tentacles=Array.from({length:24},(_,index)=>{
    const angle=index*Math.PI/12;
    const x=Math.cos(angle),y=Math.sin(angle);
    const outer=index%3?spread:spread*.66;
    return `<path d="M ${cx+x*69} ${cy+y*35} Q ${cx+x*outer*.7} ${cy+y*outer*.42+23} ${cx+x*outer} ${cy+y*outer*.62+50}" stroke="${index%3?palette.soft:palette.accent}" stroke-width="3" fill="none" opacity="${index%3?.66:.46}"/>`;
  }).join('');
  return `<g>${tentacles}<ellipse cx="${cx}" cy="${cy}" rx="92" ry="60" fill="${palette.bright}" opacity=".21"/>
    <path d="M${cx-87} ${cy+13}C${cx-96} ${cy-72} ${cx+94} ${cy-83} ${cx+90} ${cy+15}Q${cx} ${cy+65} ${cx-87} ${cy+13}Z" stroke="${palette.soft}" stroke-width="5" fill="url(#bubble)"/>
    ${[[-47,-18],[0,-30],[43,-14]].map(([x,y])=>`<ellipse cx="${cx+x}" cy="${cy+y}" rx="14" ry="22" fill="${palette.accent}" opacity=".8"/>`).join('')}
    </g>`;
}

function ambushChart(palette,seed) {
  return `<circle cx="923" cy="425" r="256" stroke="${palette.bright}" fill="none" stroke-dasharray="3 17" stroke-width="2" opacity=".46"/>
    ${jellyBell(922,407,palette,307+seed%22)}<path d="M1130 251h236" stroke="${palette.accent}" stroke-width="3"/>
    ${text(1141,234,'Extended tentacles',{size:32,fill:palette.accent})}`;
}

function stingingChart(palette) {
  return `<path d="M405 570Q750 436 1430 502" stroke="${palette.bright}" opacity=".35" stroke-width="90" fill="none"/>
    <path d="M405 532Q780 376 1430 460" stroke="${palette.soft}" stroke-width="5" fill="none"/>
    <ellipse cx="980" cy="490" rx="83" ry="61" transform="rotate(-18 980 490)" fill="${palette.accent}" opacity=".75"/>
    <path d="M921 493C938 532 986 536 1021 501C1047 475 1007 466 995 492C984 513 951 505 941 488" stroke="${palette.deep}" stroke-width="6" fill="none" stroke-linecap="round"/>
    <path d="M1009 446C1035 416 1080 426 1103 387S1153 357 1173 316" stroke="${palette.accent}" stroke-width="7" fill="none" stroke-linecap="round"/>
    <path d="M1174 314l-24 12m24 -12l0 28" stroke="${palette.accent}" stroke-width="4"/>
    <ellipse cx="1197" cy="271" rx="58" ry="31" fill="${palette.soft}" opacity=".8" transform="rotate(-38 1197 271)"/>
    <circle cx="1220" cy="254" r="5" fill="${palette.deep}"/>
    ${text(676,656,'Stinging capsule',{size:33,fill:palette.accent})}${text(1168,207,'Contact with prey',{size:29,fill:palette.soft})}`;
}

function crownJellyDiagram(palette,cue) {
  const prey=/\b(?:crustacean|prey)\b/i.test(cue);
  const emphasis=prey||/\btrailing\b/i.test(cue);
  return `<path d="M751 408Q790 284 920 281Q1025 286 1072 408Q912 461 751 408Z"
    stroke="${palette.soft}" stroke-width="5" fill="url(#bubble)"/>
    <ellipse cx="914" cy="408" rx="161" ry="34" fill="${palette.accent}" opacity=".4"/>
    ${[784,813,841,872,947,978,1006,1037].map((x,index)=>
      `<path d="M${x} 429q-32 32 ${index<4?-30:30} 92" fill="none" stroke="${palette.soft}" stroke-width="3" opacity=".75"/>`).join('')}
    <path d="M921 433C975 484 1112 497 1183 552S1258 636 1350 623" fill="none" stroke="${palette.accent}" stroke-width="${emphasis?7:3}"/>
    ${prey?`<ellipse cx="1370" cy="622" rx="32" ry="18" fill="${palette.soft}" transform="rotate(-12 1370 622)"/>
      <path d="M1354 626l-21 25m36-16l-3 25m18-28l15 18" stroke="${palette.soft}" fill="none" stroke-width="3"/>`:''}
    ${emphasis?text(1008,685,prey?'Prey contact · schematic':'Trailing tentacle',{size:31,fill:palette.accent}):''}`;
}

function editorialShapes(scene,project,palette,seed) {
  const phrase=String(scene.heading??scene.exactVisualQuery??project.subject??'').slice(0,70);
  const cue=String([project.subject,scene.exactVisualQuery,scene.narrationText].join(' '));
  if(/\batolla\b/i.test(cue))return crownJellyDiagram(palette,cue);
  if(/\b(?:ocean|jellyfish|hydromedusa|underwater)\b/i.test(cue))return jellyBell(920,390,palette,250+seed%65);
  if(/\b(?:moon|planet|star|space|orbit)\b/i.test(cue))return `<circle cx="985" cy="380" r="203" fill="url(#bubble)"/>
    <ellipse cx="985" cy="408" rx="329" ry="100" transform="rotate(-20 985 408)" fill="none" stroke="${palette.accent}" stroke-width="9"/>`;
  const art=Array.from({length:5},(_,index)=>{
    const x=600+index*142,y=235+(seed+index*131)%340;
    return `<circle cx="${x}" cy="${y}" r="${53+(seed+index*29)%70}" fill="${index%2?palette.bright:palette.soft}" opacity=".31"/>
      <path d="M${x-97} ${y+116}Q${x} ${y-68} ${x+94} ${y+88}" stroke="${palette.accent}" stroke-width="4" fill="none" opacity=".66"/>`;
  }).join('');
  return `${art}${text(555,710,phrase,{size:30,fill:palette.soft})}`;
}

const paperGlideActions=new Set(['launch','airflow','lift','descent','compare','landing','payoff']);

function paperGlider(project,scene) {
  if(!paperGlideActions.has(scene.visualAction)) return null;
  const width=1920,height=1080;
  const tone={launch:'#fff6df',airflow:'#ebf6ed',lift:'#f7efe0',descent:'#f7f3dd',compare:'#edf3e1',landing:'#fff3da',
    payoff:'#faf2d9'}[scene.visualAction];
  const crease=createHash('sha256').update(String(scene.sceneId)).digest().readUInt16LE()/65535;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 800 460" preserveAspectRatio="none">
    <path d="M58 206L747 48L480 406L368 287L276 353L283 263Z" fill="${tone}" stroke="#8b8773" stroke-width="5" stroke-linejoin="round"/>
    <path d="M747 48L283 263L368 287Z" fill="#d8d4bd"/>
    <path d="M747 48L368 287L276 353L283 263Z" fill="#adac93"/>
    <path d="M747 48L368 287L480 406Z" fill="${tone}"/>
    <path d="M59 206L283 263L747 48L368 287L480 406" stroke="#8d8873" stroke-width="4" stroke-linejoin="round" fill="none"/>
    <path d="M747 48L276 353L283 263" fill="none" stroke="#625f52" stroke-width="3" opacity=".67"/>
    <path d="M134 215L332 ${(165+10*crease).toFixed(3)}M462 369L570 232" stroke="#fffdf1" stroke-width="4" opacity=".75" stroke-linecap="round"/>
    </svg>`;
  return {svg,width,height,title:scene.heading||project.subject||'Folded paper glider',source:'',motionPreset:'paper-glide'};
}

export function illustrationArtwork(project,scene) {
  const portrait=project.format==='short';
  const width=portrait?1080:1920,height=portrait?1920:1080;
  const authored=authoredIllustration(project,scene,project.generatedPlan?.storyBrief,width,height);
  if(authored)return authored;
  const glider=paperGlider(project,scene);
  if(glider) return glider;
  const seed=createHash('sha256').update(String(project.prompt)+'|'+scene.sceneId).digest().readUInt32LE();
  const base=createHash('sha256').update(String(project.prompt)).digest().readUInt32LE();
  const palette=palettes[base%palettes.length];
  const query=String([scene.exactVisualQuery,...(scene.exactVisualEntities??[])].filter(Boolean).join(' '));
  const midnight=/\b(?:midnight zone|bathypelagic)\b/i.test(query)&&/\b(?:chart|layers|diagram)\b/i.test(query);
  const ambush=/\b(?:crossota|hydromedusa)\b/i.test(query)&&/\b(?:tentacles?|ambush)\b/i.test(query);
  const stinging=/\b(?:stinging cells|tentacle prey contact)\b/i.test(query);
  const graphic=midnight?depthChart(palette):ambush?ambushChart(palette,seed):stinging?stingingChart(palette):editorialShapes(scene,project,palette,seed);
  const title=midnight?'Ocean layers and the midnight zone':ambush?'Concept diagram of extended Crossota tentacles':
    stinging?'Concept diagram of a stinging cell responding to contact':scene.heading||'Local original illustration';
  const artTransform=portrait?'translate(-310 240) scale(.88)':'';
  const framing=`translate(${seed%31-15} ${(seed>>>8)%27-13}) rotate(${((seed>>>16)%17-8)/10} 920 420)`;
  const area=portrait?'0 0 900 1600':'0 0 1600 900';
  const source=midnight?noaaOceanReference:ambush?noaaJellyReference:stinging?stingingReference:'';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${area}">
    <defs><linearGradient id="water" x2=".25" y2="1"><stop stop-color="${palette.space}"/><stop offset="1" stop-color="${palette.deep}"/></linearGradient>
    <radialGradient id="bubble"><stop stop-color="${palette.bright}" stop-opacity=".9"/><stop offset="1" stop-color="${palette.space}" stop-opacity=".85"/></radialGradient></defs>
    <rect width="1600" height="1600" fill="url(#water)"/>
    <g transform="${artTransform}"><g transform="${framing}">${graphic}</g></g></svg>`;
  return {svg,width,height,title,source};
}
