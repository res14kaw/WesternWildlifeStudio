import {withoutTimedBreakDirections} from './timed-breaks.mjs';

const clock = /(?:\bscene\s+\d+\s*[:.)–—-]?\s*)?[\[(]?\b(\d{1,2}(?::\d{2})?)\s*(?:[–—−-]|to)\s*(\d{1,2}:\d{2})[\s\])]*(?:[:.)–—-]\s*)?/giu;
const numberedScene = /(?:^|[.\n])\s*(?:\[\s*scene\s+(\d+)\s*\]|scene\s+(\d+)\s*[:.)–—-])\s*/giu;
const animation = /\b(?:2d|animated|animation|cartoon|original story|storybook)\b/iu;
const openingScore = /^(?:(?:intro(?:duction)?|opening(?: credits)?|titles?)\s+(?:with\s+)?)?(?:theme song|opening song|title music|opening music)\b/iu;
const spokenLabel = /(?:^|[.!?\n;]\s*)\b(?:narration|voice[ -]?over|dialogue)\s*:\s*/iu;
const quotations=/"(?:[^"\\]|\\.)*"|“[^”]*”/gsu;

const clean = value => value.trim().replace(/^[.\s]+|[.\s]+$/gu, '');

function timecode(value) {
  const [minutes, seconds] = value.split(':').map(Number);
  if(seconds>=60) throw new Error('Use minutes and seconds in each scene timecode. Seconds must be below 60.');
  return minutes * 60 + (seconds ?? 0);
}

export function authoredLayout(prompt) {
  if(typeof prompt!=='string') return null;
  // Scene-like timestamps spoken inside a quoted line are not edit points.
  const editPoints=prompt.replace(quotations,quoted=>quoted.replace(/[^\r\n]/g,' '));
  const ranges=[...editPoints.matchAll(clock)];
  const numbered=[...editPoints.matchAll(numberedScene)];
  const timed=ranges.length>=2||ranges.length===1&&/^0{1,2}(?::00)?$/u.test(ranges[0][1]);
  const markers=timed?ranges:numbered;
  if(!timed&&markers.length<2) return null;
  return {opening:prompt.slice(0,markers[0].index),markers:markers.map(marker=>{
    // Keep the original marker span when whitespace concealed a quote.
    const trailingSpace=marker[0].match(/\s*$/u)?.[0].length??0;
    const end=marker.index+marker[0].length-trailingSpace;
    const first=timed?marker[1]:(marker[1]??marker[2]);
    const last=timed?marker[2]:first;
    return {index:marker.index,bodyStart:end,first,last};
  }),timed,
    endTimecode:timed?markers.at(-1)[2]:null};
}

export function hasAuthoredStoryboard(prompt) {
  return Boolean(authoredLayout(prompt));
}

export function authoredRuntime(layout) {
  return layout?.endTimecode?timecode(layout.endTimecode):null;
}

function sceneDirections(raw) {
  const direction=clean(raw.replace(/(?:[.\n]\s*|^)(?:Original IP|End of (?:video|episode))\b[.!]?\s*$/iu,''));
  const label=spokenLabel.exec(direction);
  const visual=clean(withoutTimedBreakDirections(label?direction.slice(0,label.index):direction)
    .replace(/^visual(?:s)?\s*:\s*/iu,''));
  if(!label) return {direction:visual,openingMusic:openingScore.test(visual)};
  const voiced=direction.slice(label.index+label[0].length).trim();
  const quoted=voiced.match(/^(?:"([^"]*)"|“([^”]*)”)\s*[.]?$/su);
  const narration=quoted?(quoted[1]??quoted[2]):voiced;
  if(!narration.trim()) throw new Error('Enter the words for each labeled narration or dialogue line.');
  return {direction:visual||'Narrated scene',openingMusic:false,narration};
}

export function authoredStoryboard(project) {
  const prompt=project.prompt;
  const layout=authoredLayout(prompt);
  if(!layout) return null;
  const {opening,markers,timed}=layout;
  if(!timed&&markers.some((marker,index)=>Number(marker.first)!==index+1)) {
    throw new Error('Number the scene directions consecutively, starting with Scene 1.');
  }
  const segments = markers.map((marker, index) => {
    const startSeconds=timed?timecode(marker.first):Math.round(index*project.durationSeconds/markers.length);
    const endSeconds=timed?timecode(marker.last):Math.round((index+1)*project.durationSeconds/markers.length);
    const raw=prompt.slice(marker.bodyStart,markers[index+1]?.index??prompt.length);
    return {startSeconds,endSeconds,...sceneDirections(raw)};
  });
  if(segments[0].startSeconds !== 0 || segments.at(-1).endSeconds !== project.durationSeconds ||
    segments.some((segment,index) => !segment.direction || segment.endSeconds <= segment.startSeconds ||
      (index > 0 && segment.startSeconds !== segments[index-1].endSeconds))) {
    throw new Error('The scenes need enough time to cover 0:00 through the requested duration without gaps or overlaps.');
  }
  const castLine = opening.match(/\b(?:cast|characters)\s*:\s*(.+?)(?=(?:[.\n]\s+|$)(?!\s*Bernard\b))/isu)?.[1] ?? '';
  const cast = [...castLine.matchAll(/([\p{Lu}][\p{L}'’-]*(?:\s+[\p{Lu}][\p{L}'’-]*){0,3})\s*\(([^()]+)\)/gu)]
    .map(([,name,description])=>({name,description:clean(description)}));
  const title = opening.match(/["“]([^"”]+)["”]/u)?.[1] ?? project.subject;
  const artStyle = opening.match(/\b([\p{L}][\p{L} -]{1,34})\s+style\b/iu)?.[1]?.trim() ?? '';
  const vehicle = opening.match(/\b([^.!?\n]{2,70}\b(?:wagon|van|truck|bus|car))\b(?=\s*[.\n]|$)/iu)?.[1]?.trim() ?? '';
  const act = opening.match(/\b(\d+)[ -]*(?:minute|min)[ -]+acts?\b/iu);
  const chapterLength = act ? Number(act[1])*60 : null;
  const narration = !/\b(?:no (?:voiceover|narration|speech)|without (?:a )?(?:voiceover|narration)|music only|instrumental only)\b/iu.test(opening);
  return {title:clean(title),cast,artStyle,vehicle,fictional:animation.test(opening),chapterLength,narration,segments};
}
