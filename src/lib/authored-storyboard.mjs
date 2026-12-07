const clock = /\b(\d{1,2}(?::[0-5]\d)?)\s*[–—-]\s*(\d{1,2}:[0-5]\d)\s*(?:[:–—-]\s*)?(?=[\p{L}"“])/gu;
const numberedScene = /(?:^|[.\n])\s*scene\s+(\d+)\s*[:.)–—-]\s*/giu;
const animation = /\b(?:2d|animated|animation|cartoon|original story|storybook)\b/iu;
const song = /\b(?:theme song|opening song|title music|opening music)\b/iu;

const clean = value => value.trim().replace(/^[.\s]+|[.\s]+$/gu, '');

function timecode(value) {
  const [minutes, seconds] = value.split(':').map(Number);
  return minutes * 60 + (seconds ?? 0);
}

export function hasAuthoredStoryboard(prompt) {
  return typeof prompt==='string'&&([...(prompt.matchAll(clock))].length>=2||[...prompt.matchAll(numberedScene)].length>=2);
}

export function authoredStoryboard(project) {
  const prompt = project.prompt;
  if(typeof prompt !== 'string') return null;
  const ranges = [...prompt.matchAll(clock)];
  const timed = ranges.length>=2;
  const markers = timed?ranges:[...prompt.matchAll(numberedScene)];
  if(markers.length < 2) return null;
  if(!timed&&markers.some((match,index)=>Number(match[1])!==index+1)) {
    throw new Error('Number the scene directions consecutively, starting with Scene 1.');
  }
  const segments = markers.map((match, index) => {
    const direction = clean(prompt.slice(match.index + match[0].length, markers[index+1]?.index ?? prompt.length)
      .replace(/(?:[.\n]\s*|^)(?:Original IP|End of (?:video|episode))\b[.!]?\s*$/iu, ''));
    const startSeconds=timed?timecode(match[1]):Math.round(index*project.durationSeconds/markers.length);
    const endSeconds=timed?timecode(match[2]):Math.round((index+1)*project.durationSeconds/markers.length);
    return {startSeconds,endSeconds,direction,openingMusic:song.test(direction)};
  });
  if(segments[0].startSeconds !== 0 || segments.at(-1).endSeconds !== project.durationSeconds ||
    segments.some((segment,index) => !segment.direction || segment.endSeconds <= segment.startSeconds ||
      (index > 0 && segment.startSeconds !== segments[index-1].endSeconds))) {
    throw new Error('The timecoded scenes must cover 0:00 through the requested duration without gaps or overlaps.');
  }
  const opening = prompt.slice(0,markers[0].index);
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
