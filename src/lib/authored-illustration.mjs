import {createHash} from 'node:crypto';

const garmentColors={yellow:'#f1c34c',orange:'#db7f4e',teal:'#398c83',green:'#5e8863',purple:'#9b71b7',
  blue:'#4e85bd',red:'#bd5e52',pink:'#d887a6',white:'#f2ecda',black:'#303c44',brown:'#9f704f',gray:'#8e9494'};
const outline='#262d36';
const label=value=>String(value??'').replace(/[&<>"']/g,character=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;',
}[character]));
const contains=(description,word)=>new RegExp('\\b'+word+'\\b','iu').test(description);
const colorsFor=description=>(description.toLowerCase().match(/\b[a-z]+\b/g)??[])
  .filter(word=>Object.hasOwn(garmentColors,word)).map(word=>garmentColors[word]);

function person({description},x,y,color,pose,index) {
  const skin=['#edb694','#c38665','#a76c4f','#e5aa8a'][index%4];
  const hood=contains(description,'hoodie');
  const beanie=contains(description,'beanie');
  const glasses=contains(description,'glasses');
  return `<g transform="translate(${x} ${y})">
    <ellipse cy="4" rx="48" ry="12" fill="#1c2731" opacity=".25"/>
    <path d="M-25-69l-4 62 M24-69l9 62" stroke="#354a5b" stroke-width="20" stroke-linecap="round"/>
    <path d="M-34-28H-48m86 0h16" transform="translate(0 20)" stroke="${outline}" stroke-width="13" stroke-linecap="round"/>
    <path d="M-34-124q34-22 68 0l8 63q-42 19-84 0Z" fill="${color}" stroke="${outline}" stroke-width="5"/>
    <path d="M-30-119q-19 13-25 42M31-120q24 16 ${pose?'53 -1':'26 42'}" fill="none" stroke="${color}"
      stroke-width="15" stroke-linecap="round"/>
    ${hood?`<path d="M-31-138q0-35 31-35t31 35l-15 10h-32Z" fill="${color}" stroke="${outline}" stroke-width="4"/>
      <path d="M-15-132l4 31m21-31-4 31" stroke="#ebdfbe" stroke-width="3"/>`:''}
    <circle cy="-156" r="34" fill="${skin}" stroke="${outline}" stroke-width="4"/>
    <path d="M-32-161q-2-33 32-33 30 0 33 27l-30-10-10 11z" fill="#483039"/>
    ${beanie?`<path d="M-39-170q1-37 39-37t39 37Z" fill="${color}" stroke="${outline}" stroke-width="4"/>
      <path d="M-39-171h78" stroke="#f4d9a9" stroke-width="4"/>`:''}
    <circle cx="-10" cy="-155" r="3" fill="${outline}"/><circle cx="12" cy="-155" r="3" fill="${outline}"/>
    ${glasses?`<path d="M-22-161H0v15h-22Zm24 0h22v15H2ZM0-157h5" fill="none" stroke="${outline}" stroke-width="3"/>`:''}
    <path d="M-7-143q8 8 17 0" fill="none" stroke="#773e3d" stroke-width="2.5" stroke-linecap="round"/>
  </g>`;
}

function dog(x,y,color,pose) {
  return `<g transform="translate(${x} ${y})" stroke="${outline}" stroke-width="4">
    <ellipse cy="5" rx="66" ry="13" fill="#1c2731" opacity=".24" stroke="none"/>
    <path d="M-42-54q-20-15-26-37" fill="none" stroke="#976147" stroke-width="13" stroke-linecap="round"/>
    <path d="M-43-32v29h19l5-27m44 0v28h20l7-34" stroke-linejoin="round" fill="#f1e4cb"/>
    <ellipse cy="-44" rx="57" ry="29" fill="#f1e4cb"/>
    <path d="M-44-58q15-17 36-8l-5 37q-20-3-31-14z" fill="#976147" stroke="none"/>
    <g transform="translate(45 -75) rotate(${pose?-12:0})">
      <path d="M-30-6q-9-31 4-36l16 26M30-6q9-31-4-36l-16 26" fill="#976147"/>
      <ellipse rx="33" ry="29" fill="#f1e4cb"/>
      <path d="M-29-12q12-15 24-5v24q-12 4-24-2zM30-12q-13-15-24-5v24q13 4 24-2z" fill="#976147" stroke="none"/>
      <circle cx="-12" cy="-4" r="3" stroke="none" fill="${outline}"/>
      <circle cx="12" cy="-4" r="3" stroke="none" fill="${outline}"/>
      <ellipse cy="6" rx="8" ry="5" stroke="none" fill="${outline}"/>
      <path d="M-27 23q26 11 52-4L11 50Z" fill="${color}"/>
    </g>
  </g>`;
}

function wagon(color) {
  return `<g transform="translate(110 600)" stroke="${outline}" stroke-width="7" stroke-linejoin="round">
    <path d="M0 62V6q0-52 53-52h223q48 0 48 63v45Z" fill="${color[0]??garmentColors.orange}"/>
    <path d="M0 35h324v32H0Z" fill="${color[1]??garmentColors.teal}"/>
    <path d="M44-29h70v45H30v-15q0-22 14-30Zm87 0h77v45h-77Zm93 0h54q25 0 25 45h-79Z" fill="#c2ded4"/>
    <circle cx="63" cy="65" r="30" fill="${outline}"/><circle cx="267" cy="65" r="30" fill="${outline}"/>
    <circle cx="63" cy="65" r="11" fill="#cbb99b" stroke="none"/><circle cx="267" cy="65" r="11" fill="#cbb99b" stroke="none"/>
  </g>`;
}

function treehouse(glow) {
  return `<g transform="translate(880 245)" stroke="${outline}" stroke-width="6" stroke-linejoin="round">
    <path d="M220-120q38 204 20 337l-37 151h101q-30-67-15-160l35-337Z" fill="#695445"/>
    <path d="M20 111h337v20H20zM73 131l-10 227m48-227-10 227m-34-25h37m-36-30h38m-38-31h41m-39-31h41m-39-31h41m-39-31h41" fill="none" stroke="#6f614b" stroke-width="9"/>
    <path d="M75-29h219v140H75Z" fill="#a87850"/><path d="m50-23 128-118L316-23Z" fill="#566453"/>
    <path d="M95 3h70v50H95ZM207-1h57v111h-57Z" fill="${glow?'#96dd75':'#ecc47a'}"/>
    ${glow?'<circle cx="130" cy="30" r="94" fill="url(#scene-glow)" stroke="none"/>':''}
    <path d="M75 66h131M75 87h131M120 2v50m10-50v50" stroke="#876247" stroke-width="4"/>
  </g>`;
}

function propsFor(direction,progress) {
  const props=[];
  if(/\b(?:glow[- ]?sticks?|wire|prints?)\b/iu.test(direction)) {
    if(/\bglow[- ]?sticks?\b/iu.test(direction)) props.push('<path d="M70 134l57-78m-18 94 48-72" stroke="#99df82" stroke-width="14" stroke-linecap="round"/>');
    if(/\bwire\b/iu.test(direction)&&progress>.23) props.push('<path d="M185 130c-39-64 55-71 52-22s-59 47-54-13 61-68 82-4" fill="none" stroke="#b97b55" stroke-width="9"/>');
    if(/\bprints?\b/iu.test(direction)&&progress>.48) props.push('<g fill="#a68b63"><ellipse cx="295" cy="119" rx="18" ry="26" transform="rotate(18 295 119)"/><ellipse cx="331" cy="71" rx="18" ry="26" transform="rotate(-18 331 71)"/></g>');
  }
  if(/\b(?:ghost|unmask|trap)\b/iu.test(direction)) {
    const revealed=/\bunmask\b/iu.test(direction);
    props.push(`<path d="M100 150v-47q0-57 54-57t54 57v48l-18-10-18 11-18-11-18 11-18-11Z" fill="#e6e7cd" stroke="${outline}" stroke-width="5"/>
      <circle cx="140" cy="98" r="6" fill="${outline}"/><circle cx="172" cy="98" r="6" fill="${outline}"/>
      ${revealed?`<circle cx="245" cy="99" r="36" fill="#d79d76" stroke="${outline}" stroke-width="4"/><path d="M210 91q15-42 47-27l20 20-47-2z" fill="#64493a"/>`:''}`);
    if(/\bnet\b/iu.test(direction)&&progress>.36) props.push('<path d="M90 45h136l-28 112h-73Zm27 2 24 110m21-110 7 110m38-110-22 110M101 73h115m-105 30h96m-87 26h80" fill="none" stroke="#d1b07e" stroke-width="3"/>');
  }
  if(/\bbiscuits?\b/iu.test(direction)&&progress>.42) props.push('<g fill="#bc8954" stroke="#5f4538" stroke-width="4"><ellipse cx="285" cy="139" rx="53" ry="13" fill="#d6c8a7"/><rect x="254" y="106" width="36" height="25" rx="8"/><rect x="286" y="101" width="36" height="25" rx="8"/></g>');
  return props.length?`<g transform="translate(840 470)">${props.join('')}</g>`:'';
}

function authoredFraming({portrait,opening,shot,forest,hasProps}) {
  const wide=portrait?'405 0 506.25 900':'0 0 1600 900';
  if(opening||!shot) return wide;
  const action=hasProps||forest;
  if(portrait) {
    return action&&shot%2===0?'740 170 343.125 610':'245 270 326.25 580';
  }
  const castClose='100 350 960 540';
  const stageClose=hasProps?'605 268 960 540':forest?'610 84 960 540':castClose;
  return [wide,castClose,stageClose,'125 125 1360 765'][shot%4];
}

export function authoredIllustration(project,scene,story,width,height) {
  if(!story?.fictional||typeof scene.authoredDirection!=='string') return null;
  const seed=createHash('sha256').update(scene.sceneId).digest().readUInt32LE();
  const direction=scene.authoredDirection;
  const progress=scene.storyProgress??0;
  const chase=/\bchas(?:e|es|ing)\b/iu.test(direction);
  const forest=/\b(?:treehouse|forest|woodland|woods|grove)\b/iu.test([story.title,direction].join(' '));
  const cast=story.cast.map((member,index)=>{
    const x=510+(index-(story.cast.length-1)/2)*Math.min(186,610/Math.max(1,story.cast.length-1));
    const position=x+(seed>>>index*3)%40-20+(chase?Math.round(200*Math.sin(progress*Math.PI)):0);
    const colors=colorsFor(member.description);
    const pose=Boolean((seed>>>index)&1);
    const baseline=704-(chase&&pose?18:0);
    const animal=/\b(?:dog|puppy|saint bernard)\b/iu.test(member.description);
    return animal?dog(position,baseline+2,colors[0]??garmentColors.blue,pose):
      person(member,position,baseline,colors[0]??garmentColors.teal,pose,index);
  }).join('');
  const sky=forest?'#3e5660':'#597484';
  const treeLine=forest?Array.from({length:12},(_,index)=>{
    const x=index*154-60;
    const y=192+(seed>>>index)%49;
    return `<path d="M${x} ${y+357}h145l-39-96h31l-36-78h25l-54-138-61 138h26l-37 78h36Z" fill="${index%2?'#2d4c48':'#345b50'}" opacity=".75"/>`;
  }).join(''):'';
  const themeLabel=scene.openingMusic?story.title:'';
  const props=propsFor(direction,progress);
  const frame=authoredFraming({portrait:width<height,opening:scene.openingMusic,shot:scene.storyShot??0,forest,hasProps:Boolean(props)});
  return {width,height,title:scene.heading,source:'',svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${frame}">
    <defs><radialGradient id="scene-glow"><stop stop-color="#b6ef88" stop-opacity=".88"/><stop offset="1" stop-color="#9cec75" stop-opacity="0"/></radialGradient></defs>
    <rect width="1600" height="900" fill="${sky}"/>
    <circle cx="${1100+seed%73}" cy="184" r="74" fill="#e3c59d" opacity=".8"/>
    ${treeLine}<path d="M0 610q315-115 670 14 348 132 930-76v352H0Z" fill="#66795a"/>
    <path d="M0 753q365-89 706 2t894-23v168H0Z" fill="#a69b72"/>
    ${forest?treehouse(/\bglows?\b/iu.test(direction)):''}
    ${story.vehicle&&(scene.openingMusic||/\b(?:wagon|van|truck|bus|car)\b/iu.test(direction))?wagon(colorsFor(story.vehicle)):''}
    ${cast}${props}
    ${themeLabel?`<text x="800" y="110" text-anchor="middle" fill="#fce7c4" font-family="Georgia, serif" font-size="46" font-weight="700">${label(themeLabel)}</text>`:''}
  </svg>`};
}
