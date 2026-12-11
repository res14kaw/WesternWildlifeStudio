import {
  Atom, AudioLines, Baby, Bird, BookOpen, Building2, Camera, CarFront, ChartNoAxesCombined,
  CircleCheck, CircleDollarSign, CloudMoon, CloudRain, Coffee, Cpu, Earth, Fish, FlaskConical,
  Flower2, Focus, Gamepad2, Hourglass, Landmark, Laptop, Layers3, Map, Mountain, Music2,
  Network, Orbit, Palette, PawPrint, Plane, Rocket, Ship, Sparkles, Sun, TrainFront, TreePine, Utensils, Waves, Wind,
} from 'lucide-react';
import {AbsoluteFill, Easing, Img, interpolate, Sequence, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {useMemo} from 'react';
import {BrandMark, BroadcastGrade, BroadcastMedia, Eyebrow, photosFor, publicUrl, sans, serif} from './visuals.jsx';
import {broadcastVisualShots,kenBurnsMove,MAX_VISUAL_CUT_SECONDS,shotLabel} from './subject-media.mjs';
import {broadcastSceneSpans,sceneChapter} from './broadcast-scenes.mjs';
import {captionPhrases,spokenCaption} from './caption-phrases.mjs';
import {PaperGlideShot,usesPaperGlide} from './paper-glide.jsx';
import {framesPerSecond} from '../lib/scene-timing.mjs';
import {composeWorld} from '../lib/sitcom-world.mjs';

const palettes = {
  editorial: {bg:'#101925', stage:'#18283a', line:'#31475a', accent:'#e9bc80', text:'#fff7e7', soft:'#bdcbd6'},
  explanatory: {bg:'#12211e', stage:'#1c342e', line:'#3e6657', accent:'#b8e489', text:'#f5f9e8', soft:'#c0d6cd'},
  cinematic: {bg:'#161727', stage:'#252637', line:'#444863', accent:'#d1b8ff', text:'#fff4f7', soft:'#cccadc'},
  archival: {bg:'#201c19', stage:'#382d26', line:'#6c5441', accent:'#f3c688', text:'#fbf0d8', soft:'#e1c9ae'},
};

const broadcastLooks={
  archival:{...palettes.archival,heading:'Cambria, Georgia, serif',body:'Arial, sans-serif',grain:true},
  explanatory:{...palettes.explanatory,heading:'"Segoe UI", Arial, sans-serif',body:sans},
  cinematic:{...palettes.cinematic,heading:serif,body:'"Segoe UI", Arial, sans-serif'},
  nature:{bg:'#0e1917',stage:'#1d3029',line:'#395044',accent:'#ffd283',text:'#fff8e7',soft:'#c6d4ca',heading:serif,body:sans},
  playful:{bg:'#1e1b28',stage:'#35243c',line:'#5e4160',accent:'#ffd17a',text:'#fff8e6',soft:'#f0d9f3',heading:'"Trebuchet MS", sans-serif',body:'"Segoe UI", Arial, sans-serif'},
  editorial:{...palettes.editorial,heading:serif,body:sans},
};

function broadcastLook(plan) {
  const style=[plan.theme?.label??plan.theme,plan.genre,plan.style].join(' ');
  const selected=[[/archiv|histor/i,'archival'],[/playful|kid|child/i,'playful'],[/nature|wildlife/i,'nature'],[/science|explain/i,'explanatory']]
    .find(([pattern])=>pattern.test(style))?.[1]??plan.style;
  const fallback=broadcastLooks[selected]??broadcastLooks.editorial;
  const custom=plan.theme?.palette;
  const fonts=plan.theme?.fonts;
  if(!custom) return fallback;
  return {...fallback,bg:custom.bg??fallback.bg,stage:custom.stage??fallback.stage,soft:custom.muted??fallback.soft,
    line:custom.accent2??fallback.line,text:custom.text??fallback.text,accent:custom.accent??fallback.accent,
    heading:fonts?.heading??fallback.heading,body:fonts?.body??fallback.body};
}

const motifs = [
  [/\b(?:comet|moon|orbit|planet|mars|saturn|jupiter|gravity|eclipse|asteroid|galaxy|solar system)\w*\b/i, Orbit],
  [/\b(?:rocket|spacecraft|astronaut|spaceship|satellite)\w*\b/i, Rocket],
  [/\b(?:world|earth|continent|geography)\b/i, Earth],
  [/\b(?:coffee|espresso|cacao|chocolate|tea leaves)\b/i, Coffee],
  [/\b(?:recipe|meal|cooking|baking|pizza|kitchen|bread|sourdough|chefs?)\b/i, Utensils],
  [/\b(?:water|tide|waves?|river|ocean|surf|whales?|dolphin|sea)\b/i, Waves],
  [/\b(?:fish|salmon|trout|shark|octopus|reef)\w*\b/i, Fish],
  [/\b(?:rain|rainfall|rainwater|thunder|storm|snow)\w*\b/i, CloudRain],
  [/\b(?:wind|breeze|airflow)\b/i, Wind],
  [/\b(?:forest|woods|trees?|pine|redwood)\w*\b/i, TreePine],
  [/\b(?:flower|seed|garden|bloom|pollinat|plant|photosynth)\w*\b/i, Flower2],
  [/\b(?:mountain|hiking|trail|alpine|volcano|lava)\w*\b/i, Mountain],
  [/\b(?:bird|eagle|chickadee|blackbird|robin|owl|hawk|swan|loon)\w*\b/i, Bird],
  [/\b(?:baby|babies|infants?|newborn|toddler)\w*\b/i, Baby],
  [/\b(?:gorilla|bear|wildlife|dog|cat|wolf|coyote|elk|bison|raccoon|fox)\w*\b/i, PawPrint],
  [/\b(?:sunlight|sunrise|sunset|solar panel|heat)\b/i, Sun],
  [/\b(?:sleep|night|dream|darkness|starry)\w*\b/i, CloudMoon],
  [/\b(?:ship|boat|sail|harbor|dock|submarin)\w*\b/i, Ship],
  [/\b(?:train|locomotive|railway|railroad|carriage)\w*\b/i, TrainFront],
  [/\b(?:plane|flight|airplane|aircraft|airport|aviation)\w*\b/i, Plane],
  [/\b(?:car|engine|automobile|traffic|brake|truck|drive)\w*\b/i, CarFront],
  [/\b(?:forest map|geographic|route|navigation|travel|map)\w*\b/i, Map],
  [/\b(?:house|building|architecture|city|skyline|apartment)\w*\b/i, Building2],
  [/\b(?:history|civilization|palace|museum|archaeol|dynasty|empire)\w*\b/i, Landmark],
  [/\b(?:hourglass|time|clock|ancient)\w*\b/i, Hourglass],
  [/\b(?:atom|molecule|particle|physics|electron|quantum)\w*\b/i, Atom],
  [/\b(?:chemical|experiment|science lab|solution|compound|laborator)\w*\b/i, FlaskConical],
  [/\b(?:chip|computer|robot|processor|circuit|artificial intelligence)\w*\b/i, Cpu],
  [/\b(?:data|internet|network|website|server|workflow|system)\w*\b/i, Network],
  [/\b(?:laptop|software|spreadsheet|app|keyboard|coding|programming)\w*\b/i, Laptop],
  [/\b(?:income|price|money|cash|finance|budget|savings|bank)\w*\b/i, CircleDollarSign],
  [/\b(?:statistics|chart|graph|trend|business|growth|decline)\w*\b/i, ChartNoAxesCombined],
  [/\b(?:gaming|video game|console|arcade|controller)\w*\b/i, Gamepad2],
  [/\b(?:song|music|piano|guitar|rhythm|synthesizer|jazz|pop)\w*\b/i, Music2],
  [/\b(?:sound|audio|listen|noise|recording|speaker)\w*\b/i, AudioLines],
  [/\b(?:camera|photograph|film lens|filming|zoom)\w*\b/i, Camera],
  [/\b(?:art|paint|draw|illustrat|color|palette)\w*\b/i, Palette],
  [/\b(?:book|read|story|writing|script|literature|study)\w*\b/i, BookOpen],
];

const fallbacks = {diagram:Network, timeline:Hourglass, comparison:Layers3, checklist:CircleCheck, summary:Sparkles};
const easing = {extrapolateLeft:'clamp', extrapolateRight:'clamp', easing:Easing.bezier(.2,.66,.32,1)};

export function hasGeneratedScenes(assets) {
  return Array.isArray(assets?.generatedPlan?.scenes) && assets.generatedPlan.scenes.length > 0;
}

function motifFor(scene, title) {
  for (const phrase of [scene.visual, scene.heading, title]) {
    const match = motifs.find(([pattern]) => pattern.test(phrase || ''));
    if (match) return match[1];
  }
  return fallbacks[scene.kind] || Focus;
}

function labelList(scene) {
  return Array.isArray(scene.labels) ? scene.labels.filter(label => typeof label === 'string' && label.trim()).slice(0, 4) : [];
}

function Emblem({Icon, phase, reveal, palette, kind}) {
  const orbitAngle = phase * Math.PI * 2;
  const track = kind === 'summary' ? [-1.25, .3, 2.35] : [-.88, 1.24, 2.9];
  return (
    <svg viewBox="0 0 600 470" aria-hidden width="100%" height="100%" style={{display:'block'}}>
      <g fill="none" stroke={palette.line} strokeWidth="1.6">
        <path d="M67 231h466M300 40v384" opacity=".68" />
        <path d="M79 97V68h29m384 0h29v29M79 367v30h29m384 0h29v-30" />
        <ellipse cx="300" cy="231" rx="203" ry="168" strokeDasharray="2 8" />
        <ellipse cx="300" cy="231" rx="154" ry="128" />
      </g>
      <g fill="none" stroke={palette.accent} strokeWidth="2.5" transform={`rotate(${orbitAngle * 22} 300 231)`}>
        <path d="M456 166a178 151 0 0 1 18 75M127 262a178 151 0 0 1 -2 -68" opacity=".52" />
      </g>
      {track.map((offset, index) => <circle key={offset} cx={300 + 201 * Math.cos(offset + orbitAngle * .18)}
        cy={231 + 166 * Math.sin(offset + orbitAngle * .18)} r={index === 0 ? 6 : 4} fill={palette.accent} opacity={index === 0 ? 1 : .55} />)}
      <circle cx="300" cy="231" r="106" fill={palette.stage} stroke={palette.line} strokeWidth="1.4" />
      <g transform={`translate(300 231) scale(${.88 + .12 * reveal}) translate(-300 -231)`}>
        <Icon x="232" y="163" size={136} strokeWidth={1.28} color={palette.accent} />
      </g>
    </svg>
  );
}

function DiagramLabels({labels, Icon, reveal, palette}) {
  const nodes = [
    {x:23,y:30}, {x:77,y:30}, {x:26,y:72}, {x:74,y:72},
  ];
  return (
    <AbsoluteFill style={{opacity:reveal}}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" aria-hidden>
        {labels.map((label, index) => <path key={index} d={`M50 50 L${nodes[index].x} ${nodes[index].y}`} stroke={palette.accent} strokeWidth=".4" strokeDasharray="1 1.3" />)}
      </svg>
      <div style={{position:'absolute',left:'50%',top:'50%',translate:'-50% -50%',borderRadius:'50%',padding:28,background:palette.stage,border:`2px solid ${palette.accent}`}}>
        <Icon size={83} strokeWidth={1.45} color={palette.accent} />
      </div>
      {labels.map((label,index) => <div key={index} style={{
        position:'absolute',left:`${nodes[index].x}%`,top:`${nodes[index].y}%`,translate:'-50% -50%',maxWidth:'37%',
        padding:'13px 19px',border:`1.5px solid ${palette.line}`,borderRadius:20,background:palette.bg,
        fontFamily:sans,fontSize:34,fontWeight:700,color:palette.text,lineHeight:1.08,textAlign:'center',
      }}>{label}</div>)}
    </AbsoluteFill>
  );
}

function LabeledCards({labels, kind, reveal, palette}) {
  const row = kind === 'timeline' || kind === 'comparison';
  const stack = !row || (kind === 'comparison' && labels.length > 2);
  return (
    <AbsoluteFill style={{display:'grid',alignContent:'center',padding:'10% 8%',boxSizing:'border-box'}}>
      <div style={{
        display:'grid',gridTemplateColumns:stack ? (labels.length > 2 ? '1fr 1fr' : '1fr') : `repeat(${labels.length}, minmax(0, 1fr))`,
        gap:16,width:'100%',opacity:reveal,
      }}>
        {labels.map((label, index) => {
          const active = index <= Math.floor(reveal * labels.length);
          return (
            <div key={index} style={{
              display:'flex', flexDirection:row?'column':'row', alignItems:'center',justifyContent:'center',gap:14,
              minHeight:row?134:82,padding:'14px 13px',boxSizing:'border-box',border:`1px solid ${active?palette.accent:palette.line}`,
              borderRadius:18,backgroundColor:palette.bg,textAlign:'center',color:palette.text,fontFamily:sans,
              fontSize:labels.length > 3 && row ? 26 : 34,fontWeight:700,lineHeight:1.06,overflowWrap:'anywhere',
            }}>
              {kind === 'checklist' ? <CircleCheck size={34} color={palette.accent} strokeWidth={1.7} /> :
                <div aria-hidden style={{display:'grid',placeItems:'center',minWidth:35,minHeight:35,borderRadius:24,
                  border:`1px solid ${palette.line}`,color:palette.accent,fontSize:20,fontVariantNumeric:'tabular-nums'}}>{index+1}</div>}
              {label}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function PaperFold({scene, phase, palette}) {
  const text = [scene.heading, scene.visual, scene.caption].join(' ');
  const finished = /\b(?:glide|launch|test|result|throw|ready)\b/i.test(text);
  const wings = finished || /\b(?:wings?|wingtips?)\b/i.test(text);
  const corners = wings || /\b(?:corners?|nose|point|tip)\b/i.test(text);
  const paper = '#fff4d9';
  const shift = finished ? Math.sin(phase * Math.PI) * 28 : 0;
  return (
    <svg viewBox="0 0 600 470" aria-hidden width="100%" height="100%" style={{display:'block'}}>
      <path d="M79 99V70h29m384 0h29v29M79 371v29h29m384 0h29v-29" fill="none" stroke={palette.line} strokeWidth="2" />
      {finished && <path d="M89 260Q225 319 385 218" stroke={palette.accent} fill="none" strokeWidth="3" strokeDasharray="6 11" opacity=".55" />}
      <g transform={`translate(${shift}, ${-shift * .7})`}>
        {wings
          ? <>
            <path d="M95 293L486 96l-66 275-118-67-63 53 8-79z" fill={paper} stroke={palette.accent} strokeWidth="3" />
            <path d="M486 96L247 278l55 26zm0 0L239 357l8-79z" fill="#d9c9a9" stroke={palette.bg} strokeWidth="2.5" />
          </>
          : <>
            <path d={corners?'M300 67l103 112v222H197V179z':'M197 67h206v334H197z'} fill={paper} stroke={palette.accent} strokeWidth="3" />
            <path d="M300 67v334" stroke={palette.line} strokeWidth="3" strokeDasharray="7 9" />
            {corners && <path d="M197 179l103 1V67zm206 0l-103 1V67z" fill="#d9c9a9" stroke={palette.line} strokeWidth="2" />}
            {!corners && <path d="M226 234h54m-12-11 12 11-12 11m106-11h-54m12-11-12 11 12 11" fill="none" stroke={palette.line} strokeWidth="3" strokeLinecap="round" />}
          </>}
      </g>
    </svg>
  );
}

function PaperFlight({scene,phase,palette}) {
  const cue=[scene.heading,scene.visual].join(' ');
  const forces=/\blift\b|\bgravity\b|\bweight\b/i.test(cue);
  const compare=/\bsteep\b|\btrajector/i.test(cue);
  const movingAir=/\bairflow\b|\bmoving air\b/i.test(cue);
  const drop=/\bflat sheet\b|\bside by side\b/i.test(cue);
  const x=(forces?310:165+phase*255);
  const y=(forces?225:154+phase*140);
  const arrow=(sx,sy,ex,ey,color)=>{
    const angle=Math.atan2(ey-sy,ex-sx)*180/Math.PI;
    return <g fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
      <path d={`M${sx} ${sy}L${ex} ${ey}`}/><path d="M-14 -8L0 0L-14 8" transform={`translate(${ex} ${ey}) rotate(${angle})`}/>
    </g>;
  };
  return <svg viewBox="0 0 600 470" aria-hidden width="100%" height="100%">
    <path d="M54 323H551" stroke={palette.line} strokeWidth="2" strokeDasharray="6 8" />
    {!forces&&<path d="M98 145C278 123 452 190 505 323" fill="none" stroke={palette.accent} strokeWidth="4" strokeDasharray="6 10" />}
    {compare&&<path d="M98 145Q312 -80 392 323" fill="none" stroke={palette.soft} strokeWidth="4" strokeDasharray="6 10" />}
    {drop&&<rect x="77" y={138+phase*157} width="52" height="62" rx="3" fill={palette.soft}
      transform={`rotate(${phase*95} 103 ${169+phase*157})`}/>}
    {movingAir&&<>{arrow(112,114,287,114,palette.soft)}{arrow(302,280,493,280,palette.soft)}</>}
    {forces&&<>{arrow(306,185,306,69,palette.accent)}{arrow(306,259,306,382,palette.soft)}</>}
    <g transform={`translate(${x} ${y}) rotate(${forces?0:phase*16})`} stroke={palette.accent} strokeWidth="3">
      <path d="M-85 15L83 -38L46 42L8 22L-28 37L-26 11Z" fill="#fff4d9" strokeLinejoin="round"/>
      <path d="M-26 11L83 -38L8 22L-28 37" fill="none" stroke={palette.line}/>
    </g>
  </svg>;
}

function CloudRail({phase, palette}) {
  const travel = 205 + phase * 330;
  return (
    <svg viewBox="0 0 600 470" aria-hidden width="100%" height="100%" style={{display:'block'}}>
      <circle cx="454" cy="109" r="55" fill={palette.accent} opacity=".64" />
      <circle cx="454" cy="109" r="76" fill="none" stroke={palette.accent} opacity=".20" />
      <g fill={palette.soft} opacity=".24" transform={`translate(${phase * 26}, 0)`}>
        <path d="M-58 213q24-54 72-38 7-48 60-58 51-11 74 40 51-4 68 31 16-7 41 25zM307 214q37-45 77-30 20-49 71-34 31-51 84-26 39 13 49 43 42-8 65 47z" />
        <path d="M-100 391q54-66 116-54 20-58 97-38 68 6 98 47 40-9 75 45zM264 424q45-51 102-45 11-34 55-37 42-7 65 20 55-42 107-26 51 12 73 88z" opacity=".67" />
      </g>
      <g fill="none" stroke={palette.accent} strokeWidth="3">
        <path d="M-5 251H605M-5 268H605" />
        <path d="M15 269l78 91 77-91 78 91 78-91 78 91 78-91 78 91 78-91M-5 361H605" opacity=".45" />
      </g>
      <g transform={`translate(${travel}, 194)`} fill={palette.bg} stroke={palette.accent} strokeWidth="2">
        <path d="M-159 7h148q6 0 6 7v35h-154a9 9 0 0 1-9-9V16a9 9 0 0 1 9-9zM9 0h75q35 0 61 34v15H3V6a6 6 0 0 1 6-6z" />
        {[4, 35, 65, -151, -117, -83, -49].map(offset => <rect key={offset} x={offset + 7} y="15" width="21" height="17" rx="4" fill="#ffd987" />)}
        {[-135, -41, 23, 111].map(offset => <circle key={offset} cx={offset} cy="48" r="9" />)}
        <path d="M144 36l73-16v32z" fill="#ffd987" stroke="none" opacity=".26" />
      </g>
    </svg>
  );
}

// Infinite-world panel: when a scene carries a composed world (sitcom sets,
// or any scene with a location the old preset shortlist never knew), draw
// its layered procedural backdrop — sky/wall, floor, architecture motifs,
// furniture, sign and lighting — instead of a generic emblem. The road
// scrolls with the scene phase inside a car interior.
function ProceduralWorldPanel({scene, title, phase, palette}) {
  const world = composeWorld({
    name: scene.heading || title,
    backdropPreset: scene.backdropPreset,
    backdropPrompt: [scene.visual, scene.caption, scene.locationText].filter(Boolean).join(' '),
    timeOfDay: scene.timeOfDay,
    ...(scene.world && typeof scene.world === 'object' ? {world: scene.world} : {}),
  });
  const p = {...palette, ...world.palette};
  const motifs = world.motifs || [];
  const roadOff = (phase * 480) % 120;
  return (
    <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden width="100%" height="100%" style={{display:'block'}}>
      <defs>
        <linearGradient id={`gen-world-${world.seed}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.skyTop || palette.stage} /><stop offset="1" stopColor={p.skyBot || palette.bg} />
        </linearGradient>
      </defs>
      <rect width="800" height="450" fill={`url(#gen-world-${world.seed})`} />
      {!world.indoor && <circle cx="690" cy="68" r="34" fill={palette.accent} opacity="0.9" />}
      <rect y="328" width="800" height="122" fill={p.floor || palette.stage} opacity="0.95" />
      {(motifs.includes('pines') || motifs.includes('treesRow') || motifs.includes('oakTree')) && (
        <g fill="#2F6B33">{[60, 230, 420, 610].map((x, i) => <polygon key={i} points={`${x},335 ${x + 55},150 ${x + 110},335`} />)}</g>)}
      {motifs.includes('tent') && <polygon points="300,348 400,220 500,348" fill={p.accent} stroke={palette.bg} strokeWidth="4" />}
      {(motifs.includes('buildingsRow') || motifs.includes('housesRow') || motifs.includes('storefronts')) && (
        <g fill={palette.stage} stroke={palette.line} strokeWidth="3">{[30, 230, 430, 610].map((x, i) => <g key={i}><rect x={x} y={170 + (i % 2) * 26} width="150" height="165" /><rect x={x + 24} y={205 + (i % 2) * 26} width="34" height="44" fill={palette.accent} /></g>)}</g>)}
      {motifs.includes('windshieldRoad') && (
        <g><polygon points="0,450 800,450 800,352 0,352" fill="#343945" />
        {[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={i * 150 - roadOff} y="398" width="72" height="10" fill={palette.accent} />)}
        <rect y="330" width="800" height="30" fill="#26303E" /></g>)}
      {(motifs.includes('pews') || motifs.includes('boothSeats') || motifs.includes('sofa')) && (
        <g fill={p.accent} stroke={palette.bg} strokeWidth="4"><rect x="130" y="300" width="220" height="60" rx="16" /><rect x="450" y="300" width="220" height="60" rx="16" /></g>)}
      {motifs.includes('lockers') && (
        <g fill={palette.accent} opacity="0.85">{[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={40 + i * 124} y="180" width="96" height="160" />)}</g>)}
      <rect x="270" y="92" width="260" height="52" rx="10" fill={palette.bg} opacity="0.82" stroke={palette.accent} strokeWidth="3" />
      <text x="400" y="126" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="21" fontWeight="800" fill={palette.text}>{world.signText.slice(0, 24)}</text>
      {world.timeOfDay === 'night' && <rect width="800" height="450" fill="#080C2A" opacity="0.32" />}
      {world.timeOfDay === 'sunset' && <rect width="800" height="450" fill="#FB923C" opacity="0.14" />}
    </svg>
  );
}

function PanelArtwork({scene, title, photo, phase, sequenceProgress, palette}) {
  const labels = labelList(scene);
  const Icon = motifFor(scene, title);
  const reveal = Math.min(1, .52 + phase * 3.8);
  const usesPhoto = photo && (scene.kind === 'opening' || scene.kind === 'scene');
  const useCards = labels.length > 1 && ['comparison','timeline','checklist'].includes(scene.kind);
  const diagram = labels.length > 1 && scene.kind === 'diagram';
  const copy = title + ' ' + scene.visual;
  const paperPlane = /\bpaper (?:air(?:plane|craft)|plane)s?\b/i.test(copy);
  const flight = paperPlane && /\b(?:glid\w*|lift|gravity|airflow|toss|descen\w*|trajector\w*)\b/i.test(title+' '+scene.visual);
  const cloudTrain = /\b(?:train|locomotive)\b/i.test(copy) && /\b(?:clouds?|sky|glass bridge)\b/i.test(copy);
  return (
    <AbsoluteFill style={{
      overflow:'hidden',borderRadius:34,border:`2px solid ${palette.line}`,boxSizing:'border-box',
      backgroundColor:palette.stage, backgroundImage:`radial-gradient(ellipse at 45% 38%, ${palette.line} 0%, transparent 68%)`,
    }}>
      <AbsoluteFill aria-hidden style={{
        opacity:.28,backgroundImage:`linear-gradient(${palette.line} 1px, transparent 1px), linear-gradient(90deg, ${palette.line} 1px, transparent 1px)`,
        backgroundSize:'42px 42px',backgroundPosition:`${phase * 20}px ${phase * -13}px`,
      }} />
      {(scene.world || scene.worldSpec || scene.locationText) && !photo ? <ProceduralWorldPanel scene={scene} title={title} phase={phase} palette={palette} /> :
      usesPhoto ? <>
        <Img src={publicUrl(photo.url)} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover',
          objectPosition:`${Number.isFinite(photo.focusX) ? photo.focusX * 100 : 50}% ${Number.isFinite(photo.focusY) ? photo.focusY * 100 : 48}%`,
          transform:`translate(${(phase-.5)*3}%, ${(0.5-phase)*2}%) scale(${1.055+phase*.105})`}} />
        <AbsoluteFill style={{background:'linear-gradient(180deg, transparent 70%, #0009)'}} />
        <div style={{position:'absolute',right:23,bottom:22,background:'#101820dd',borderRadius:14,padding:'10px 13px'}}>
          <Eyebrow fontSize={18} color={palette.text}>Source photo</Eyebrow>
        </div>
      </> : flight ? <PaperFlight scene={scene} phase={phase} palette={palette} /> :
        paperPlane ? <PaperFold scene={scene} phase={phase} palette={palette} /> :
        cloudTrain ? <CloudRail phase={sequenceProgress} palette={palette} /> :
        useCards ? <LabeledCards labels={labels} kind={scene.kind} reveal={reveal} palette={palette} /> :
        diagram ? <DiagramLabels labels={labels} Icon={Icon} reveal={reveal} palette={palette} /> :
          <Emblem Icon={Icon} phase={phase} reveal={reveal} palette={palette} kind={scene.kind} />}
    </AbsoluteFill>
  );
}

function headingStyle(text, landscape, thumbnail) {
  const length = text.length;
  const size = thumbnail ? (length > 52 ? 61 : length > 32 ? 72 : 86)
    : length > 54 ? 73 : length > 35 ? 88 : landscape ? 110 : 113;
  return {fontFamily:serif,fontWeight:700,fontSize:size,letterSpacing:'-.047em',lineHeight:.98,textWrap:'balance',overflowWrap:'anywhere'};
}

function NarratedCaption({fallback, timing, elapsedMs, palette}) {
  if (!timing?.words?.length) return fallback;
  const speechMs = elapsedMs - timing.voiceStartMs;
  return timing.words.map(({text,startMs,endMs},index) => {
    const active = speechMs >= startMs && speechMs < endMs;
    const revealed = speechMs >= startMs;
    return <span key={index} style={{
      color:active?palette.accent:palette.soft,
      opacity:revealed?1:.63,
    }}>{index?' ':''}{text}</span>;
  });
}

function SceneLayout({scene, title, photo, plan, phase, sequenceProgress, timing, elapsedMs, palette, landscape, thumbnail}) {
  const heading = thumbnail ? title : scene.heading || title;
  const inset = thumbnail ? 60 : 92;
  const badge = plan.fictional ? 'Animated fiction' : 'Illustrated video';
  const wide = landscape || thumbnail;
  const panel = wide ? {left:'52%',right:inset,top:thumbnail?129:215,bottom:thumbnail?75:136}
    : {left:inset,right:149,top:354,height:650};
  const copy = wide ? {left:inset,right:thumbnail?'53%':'51%',top:thumbnail?222:305,bottom:94}
    : {left:inset,right:155,top:1103,bottom:247};
  return (
    <AbsoluteFill style={{backgroundColor:palette.bg,color:palette.text}}>
      <AbsoluteFill style={{background:`radial-gradient(ellipse at 83% 20%, ${palette.stage}, transparent 62%)`}} />
      <div style={{position:'absolute',top:thumbnail?58:landscape?85:143,left:inset}}><BrandMark size={thumbnail?40:51} /></div>
      <div style={{position:'absolute',top:thumbnail?114:landscape?169:234,left:inset}}>
        <Eyebrow fontSize={thumbnail?21:26} color={palette.accent}>{badge}</Eyebrow>
      </div>
      <div style={{position:'absolute',...panel}}><PanelArtwork scene={scene} title={title} photo={photo}
        phase={phase} sequenceProgress={sequenceProgress} palette={palette} /></div>
      <div style={{position:'absolute',...copy,display:'flex',flexDirection:'column',justifyContent:thumbnail?'start':'center'}}>
        <div style={headingStyle(heading, landscape, thumbnail)}>{heading}</div>
        {!thumbnail && scene.caption && <div style={{
          marginTop:31,fontSize:scene.caption.length > 95 ? 42 : 48,fontFamily:sans,color:palette.soft,lineHeight:1.16,
          maxWidth:760,overflowWrap:'anywhere',textWrap:'pretty',
        }}><NarratedCaption fallback={scene.caption} timing={timing} elapsedMs={elapsedMs} palette={palette} /></div>}
      </div>
    </AbsoluteFill>
  );
}

function CalloutBadge({badge,elapsed,span,portrait,safe,palette}) {
  const {fps}=useVideoConfig();
  const value=String(typeof badge==='string'?badge:badge?.value??'').trim().slice(0,42);
  const label=String(typeof badge==='object'?badge?.label??'':'').trim().slice(0,64);
  if(!value) return null;
  const entrance=spring({frame:elapsed-Math.round(fps*.45),fps,durationInFrames:Math.round(fps*.5),
    config:{damping:23,stiffness:175,overshootClamping:true}});
  const exit=Math.min(1,Math.max(0,(span-elapsed)/(fps*.2)));
  return <div style={{position:'absolute',left:safe,right:portrait?188:'34%',bottom:portrait?454:223,width:'fit-content',
    maxWidth:'68%',padding:portrait?'14px 22px':'14px 24px',borderRadius:16,border:`2px solid ${palette.accent}`,
    background:'#09111cf5',boxShadow:'0 12px 42px #01050b80',opacity:entrance*exit,
    transform:`translate3d(${(1-entrance)*-36}px,0,0) scale(${.93+entrance*.07})`,transformOrigin:'left center',
    color:palette.text,fontFamily:palette.body,display:'grid',gap:4}}>
    <span style={{fontSize:portrait?61:67,fontWeight:800,letterSpacing:'-.035em',lineHeight:1.05,color:palette.accent}}>{value}</span>
    {label&&<span style={{fontSize:portrait?24:25,fontWeight:650,lineHeight:1.13}}>{label}</span>}
  </div>;
}

function reviewedStoryShot(plan,shot) {
  return plan.fictional===true&&shot?.kind==='illustration'&&['gemini-scene','imported-illustration'].includes(shot.asset?.generatedProvider)&&
    shot.asset.visualReview?.passed===true;
}

function storyCamera(camera,progress) {
  if(camera==='hold'||camera==='wide') return 'scale(1.012)';
  if(camera==='pan-left'||camera==='pan-right') {
    const direction=camera==='pan-left'?-1:1;
    return `translate3d(${direction*(progress-.5)*1.2}%, 0, 0) scale(1.024)`;
  }
  const scale=camera==='pull-back'?1.036-progress*.031:1.005+progress*.031;
  return `scale(${scale})`;
}

function BroadcastShot({project,scene,shot,elapsed,span,thumbnail,hold,palette,title,chapterStart,reviewedStory=false,cameraMove=null,segmentElapsed=null,segmentSpan=null}) {
  const {fps,width,height}=useVideoConfig();
  const portrait=height>width;
  const phase=thumbnail ? .32 : Math.max(0,Math.min(1,elapsed/span));
  // Reframed sub-cuts: when a segment override is supplied the camera move
  // restarts at each ≤4s segment (wide, close-up-crop, slow pan-left,
  // slow pan-right), so one asset never sits still for a whole long scene.
  const segmentProgress=segmentSpan>0&&segmentElapsed!==null
    ? Math.max(0,Math.min(1,segmentElapsed/segmentSpan)) : null;
  const smooth=segmentProgress!==null?Easing.inOut(Easing.sin)(segmentProgress)
    :Easing.inOut(Easing.sin)(Math.min(1,elapsed/Math.max(span,fps*4.5)));
  const {asset,clip}=shot;
  const contextual=shot.contextual;
  const camera=cameraMove??scene.cameraMove??scene.cameraMotion;
  const x=(camera==='pan-left'?-1:camera==='pan-right'?1:0)*(smooth-.5)*2;
  const zoom=camera==='pull-back'?1.045-smooth*.032:(camera==='hold'||camera==='wide')?1.015:(camera==='close-up-crop'||camera==='slow-zoom-in')?1.09+smooth*.07:1.02+smooth*.037;
  const y=(camera==='hold'||camera==='wide')?0:(smooth-.5)*.85;
  const motion=reviewedStory?storyCamera(camera,smooth):`translate3d(${x}%, ${y}%, 0) scale(${zoom})`;
  const backgroundMotion=`translate3d(${-x*.63}%, ${-y*.4}%, 0) scale(${1.15+smooth*.03})`;
  const chapterTitle=chapterStart?scene.chapterTitle:null;
  const chapterCard=!reviewedStory&&chapterTitle&&elapsed<fps*1.65;
  const paperGlide=usesPaperGlide(scene,asset);
  const motionPhase=Array.isArray(scene.actionProgress)&&scene.actionProgress.length===2
    ?interpolate(phase,[0,1],scene.actionProgress):phase;
  const heading=thumbnail?project.coverTitle||title:chapterCard&&!paperGlide?chapterTitle:null;
  const coverInset=project.coverSide==='right'?'27% 5% 10% 57%':'29% 42% 10% 5%';
  const photoNote=paperGlide||reviewedStory?null:
    contextual||asset?.generatedProvider||chapterCard?shotLabel(shot):null;
  const safe=portrait?76:thumbnail?64:105;
  const fact=contextual||scene.calloutBadge?'':String(scene.factCallout??scene.fact??'').trim().slice(0,110);
  const ink=paperGlide?'#182d34':palette.text;
  return <AbsoluteFill style={{overflow:'hidden',background:palette.bg,color:palette.text}}>
    {paperGlide?<PaperGlideShot action={scene.visualAction} asset={asset} phase={motionPhase} portrait={portrait} thumbnail={thumbnail}/>:
      asset?<BroadcastMedia asset={asset} clip={clip} sourceStartSeconds={shot.sourceStartSeconds} playbackRate={shot.playbackRate}
        sceneSeconds={span/fps} motion={clip?undefined:motion} backgroundMotion={clip?undefined:backgroundMotion} still={thumbnail} hold={hold} />:
      <>
        <AbsoluteFill style={{background:`radial-gradient(ellipse at ${45+smooth*13}% 37%,${palette.stage},${palette.bg} 69%)`}} />
        <AbsoluteFill style={{
          width:portrait?'90%':'57%',height:portrait?'56%':'90%',left:portrait?'4%':'43%',top:portrait?'16%':'5%',
          transform:motion,opacity:.97,
        }}><PanelArtwork scene={scene} title={title} phase={phase} sequenceProgress={phase} palette={palette} /></AbsoluteFill>
      </>
    }
    {!paperGlide&&<BroadcastGrade phase={phase} archival={palette.grain} reviewedStory={reviewedStory} />}
    {!reviewedStory&&<div style={{position:'absolute',left:safe,top:portrait?126:thumbnail?46:58,
      ...(paperGlide?{background:'#233936',padding:'9px 13px',borderRadius:12}:{})}}>
      <BrandMark size={portrait?37:39} name={project.watermark} initial={project.watermark?.[0]} />
    </div>}
    {thumbnail?<div style={{position:'absolute',inset:coverInset,display:'flex',alignItems:'end',
      background:asset&&!paperGlide?'radial-gradient(ellipse at 0 90%, #08131fba, transparent 90%)':undefined}}>
      <div style={{...headingStyle(heading,true,true),fontFamily:palette.heading,color:ink,textShadow:paperGlide?'0 2px 14px #eaf0dd':'0 4px 34px #04080b',lineHeight:1.02}}>{heading}</div>
    </div>:<>
      <div style={{position:'absolute',left:safe,top:portrait?231:190,right:portrait?170:asset?'34%':'53%',
        ...(chapterCard&&!paperGlide?{width:'fit-content',maxWidth:portrait?'75%':asset?'57%':'43%',padding:'16px 24px',
          borderLeft:`4px solid ${palette.accent}`,backgroundColor:'#09111dd9',
          opacity:interpolate(elapsed,[0,fps*.22,fps*1.42,fps*1.65],[.75,1,1,.7],easing)}:{}),
      }}>
        {heading&&<div style={{
          color:ink,fontFamily:palette.heading,fontWeight:700,fontSize:portrait?(heading.length>36?64:76):(heading.length>40?64:72),
          lineHeight:1.02,letterSpacing:'-.045em',textWrap:'balance',textShadow:paperGlide?'0 2px 15px #eaf0dd':'0 4px 34px #02070b',
        }}>{heading}</div>}
      </div>
      {photoNote&&<div style={{position:'absolute',left:safe,right:safe,top:portrait?181:121}}>
        <Eyebrow fontSize={20} color={paperGlide?'#234645':palette.accent}>{photoNote}</Eyebrow>
      </div>}
      {!reviewedStory&&scene.calloutBadge&&<CalloutBadge badge={scene.calloutBadge} elapsed={elapsed} span={span} portrait={portrait} safe={safe} palette={palette} />}
      {!reviewedStory&&fact&&<div style={{position:'absolute',left:safe,right:portrait?188:'34%',bottom:portrait?440:224,
        opacity:interpolate(phase,[0,.19],[0,1],easing),maxWidth:1040,width:'fit-content',
        padding:'12px 18px',borderLeft:`4px solid ${palette.accent}`,backgroundColor:'#0b1018e8',
        color:palette.text,fontFamily:palette.body,fontSize:portrait?33:34,fontWeight:650,lineHeight:1.15,
      }}>{fact}</div>}
    </>}
  </AbsoluteFill>;
}

function BroadcastVideo({project,assets,thumbnail}) {
  const frame=useCurrentFrame();
  const {durationInFrames,fps,height,width}=useVideoConfig();
  const plan=assets.generatedPlan;
  const {scenes}=plan;
  const title=plan.title||project.subject||'';
  const palette=broadcastLook(plan);
  const timings=assets.generatedAudio?.sceneTimings;
  const captions=useMemo(()=>timings?.map(timing=>captionPhrases(timing.words))??[],[timings]);
  // A Remotion Still has its own frame rate. The prepared soundtrack is
  // timed in frames of the video composition, even when selecting its cover.
  const programFrames=thumbnail?Math.max(scenes.length,Math.round(project.durationSeconds*framesPerSecond(project))||scenes.length):durationInFrames;
  const spans=useMemo(()=>broadcastSceneSpans(scenes,timings,programFrames),[scenes,timings,programFrames]);
  const shots=useMemo(()=>{
    const assigned=scenes.map(scene=>scene.subjectVisual);
    if(assets.requireSceneFiles&&assigned.some(shot=>!shot?.asset?.url)) {
      throw new Error('A Universal Studio scene is missing its verified local visual.');
    }
    return assigned.every(Boolean)?assigned:broadcastVisualShots(project,assets);
  },[project,assets,scenes]);
  const index=thumbnail?0:spans.findIndex(({end})=>frame<end);
  const {scene,start,end}=spans[index];
  const span=thumbnail?fps*4:end-start;
  const elapsed=thumbnail?0:frame-start;
  const transition=scene.transition??scene.transitionType;
  const chapterStart=sceneChapter(scene)!==sceneChapter(spans[index-1]?.scene??{});
  const enter=index>0&&transition!=='cut'
    ? Math.min(1,Math.max(0,spring({frame:elapsed,fps,durationInFrames:Math.round(fps*.27),
        config:{damping:22,stiffness:170,mass:.7,overshootClamping:true}}))) : 1;
  const speech=timings?.[index];
  const elapsedMs=frame*1000/fps;
  const customCaption=typeof scene.editorCaption==='string';
  const phrase=captions[index];
  const showSpeech=customCaption?scene.editorCaption:phrase?.length&&speech.voiceDurationMs>0?spokenCaption(speech,phrase,elapsedMs):
    (!speech||plan.narration===false||speech.voiceDurationMs>0&&elapsedMs>=speech.voiceStartMs-70)
      ? scene.narrationText||speech?.text||scene.caption : '';
  const outgoing=spans[index-1];
  const reviewedStory=!thumbnail&&reviewedStoryShot(plan,shots[index]);
  // Split long scenes into ≤4s reframed sub-cuts (wide / close-up-crop /
  // slow pan-left / slow pan-right) so 1–3 asset videos always cut visually
  // within the 3–4s pacing band. Short scenes keep their authored
  // cameraMove untouched.
  const kenBurnsFrameLimit=Math.max(1,Math.round(MAX_VISUAL_CUT_SECONDS*fps));
  const kenBurnsSegment=thumbnail?0:Math.floor(elapsed/kenBurnsFrameLimit);
  const kenBurnsElapsed=thumbnail?0:elapsed%kenBurnsFrameLimit;
  const kenBurnsSpan=Math.max(1,Math.min(kenBurnsFrameLimit,span-kenBurnsSegment*kenBurnsFrameLimit));
  const splitScene=!thumbnail&&span>kenBurnsFrameLimit;
  return <AbsoluteFill style={{background:palette.bg,overflow:'hidden'}}>
    {enter<1&&<BroadcastShot key={'departing-'+index} project={project} scene={outgoing.scene} shot={shots[index-1]}
      elapsed={outgoing.end-outgoing.start} span={outgoing.end-outgoing.start} thumbnail={false} hold palette={palette} title={title}
      reviewedStory={reviewedStoryShot(plan,shots[index-1])} />}
    <Sequence key={scene.sceneId??index} from={start} durationInFrames={thumbnail?1:span} style={{opacity:enter}}>
      <BroadcastShot project={project} scene={scene} shot={shots[index]} elapsed={elapsed} span={span} thumbnail={thumbnail}
        palette={palette} title={title} chapterStart={chapterStart} reviewedStory={reviewedStory}
        {...(splitScene?{cameraMove:kenBurnsMove(kenBurnsSegment),segmentElapsed:kenBurnsElapsed,segmentSpan:kenBurnsSpan}:{})} />
    </Sequence>
    {!thumbnail&&showSpeech&&<div style={{
      position:'absolute',left:height>width?76:105,right:height>width?182:180,bottom:height>width?253:109,
      maxWidth:height>width?810:1100,width:'fit-content',marginInline:'auto',textAlign:'center',boxSizing:'border-box',padding:'14px 23px',borderRadius:12,
      background:'#0b1018e8',color:palette.text,fontFamily:palette.body,fontWeight:680,
      fontSize:customCaption&&scene.editorCaption.length>90?(height>width?39:42):height>width?44:43,
      lineHeight:1.15,textWrap:'pretty',overflowWrap:'anywhere',
      ...(reviewedStory?{bottom:height>width?225:72,padding:'0 12px',background:'transparent',color:'#fffdf7',
        textShadow:'0 2px 3px #07101a, 0 4px 10px #07101a, 0 0 18px #07101ac0'}:{}),
    }}>{showSpeech}</div>}
  </AbsoluteFill>;
}

function IllustratedVideo({project, assets, landscape = false, thumbnail = false}) {
  const {durationInFrames,fps} = useVideoConfig();
  const currentFrame = useCurrentFrame();
  const plan = assets.generatedPlan;
  const {scenes, style} = plan;
  const palette = palettes[style] || palettes.editorial;
  const title = plan.title || project?.subject || '';
  const looped = landscape && project?.productionMode !== 'universal_studio';
  const frame = looped && currentFrame === durationInFrames - 1 ? 0 : currentFrame;
  const timings = assets.generatedAudio?.sceneTimings;
  const hasTimings = !thumbnail && Array.isArray(timings) && timings.length===scenes.length &&
    timings.at(-1)?.endFrame===durationInFrames;
  const timedIndex = hasTimings ? timings.findIndex(({endFrame}) => frame < endFrame) : -1;
  const sceneIndex = timedIndex>=0 ? timedIndex : Math.min(scenes.length - 1, Math.floor(frame * scenes.length / durationInFrames));
  const nextBoundary = hasTimings ? timings[sceneIndex].endFrame : Math.ceil((sceneIndex + 1) * durationInFrames / scenes.length);
  const boundary = hasTimings ? timings[sceneIndex].startFrame : Math.ceil(sceneIndex * durationInFrames / scenes.length);
  const elapsed = frame - boundary;
  const phase = thumbnail ? .22 : elapsed / Math.max(1, nextBoundary-boundary);
  const entering = sceneIndex > 0 ? interpolate(elapsed, [0, fps*.32], [0, 1], easing) : 1;
  const seam = looped && sceneIndex === scenes.length - 1 && frame > 0
    ? interpolate(frame, [durationInFrames - fps*.6, durationInFrames - 2], [0, 1], easing) : 0;
  const photos = plan.fictional ? [] : photosFor(assets);
  const current = (index, progress) => <SceneLayout scene={scenes[index]} title={title} photo={photos.length ? photos[index % photos.length] : undefined}
    plan={plan} phase={progress} sequenceProgress={thumbnail ? .22 : (index + progress) / scenes.length}
    timing={hasTimings ? timings[index] : null} elapsedMs={frame * 1000 / fps}
    palette={palette} landscape={landscape} thumbnail={thumbnail} />;
  return (
    <AbsoluteFill style={{overflow:'hidden',backgroundColor:palette.bg}}>
      {entering < 1 && current(sceneIndex - 1, 1)}
      <AbsoluteFill style={{opacity:entering}}>{current(sceneIndex, phase)}</AbsoluteFill>
      {seam > 0 && <AbsoluteFill style={{opacity:seam}}>{current(0, 0)}</AbsoluteFill>}
    </AbsoluteFill>
  );
}

export function GeneratedVideo(props) {
  return props.project?.productionMode==='universal_studio'
    ? <BroadcastVideo {...props} /> : <IllustratedVideo {...props} />;
}
