const finish=/[.!?…][\u201d\u2019"')\]]?$/u;
const pause=/[,;:—][\u201d\u2019"')\]]?$/u;

export function captionPhrases(words) {
  const usable=(words??[]).filter(word=>typeof word?.text==='string'&&word.text.trim()&&
    Number.isFinite(word.startMs)&&Number.isFinite(word.endMs)&&word.endMs>word.startMs);
  const pages=[];
  let phrase=[];
  let length=0;
  for(const word of usable) {
    const previous=phrase.at(-1);
    const text=word.text.trim();
    if(previous&&(finish.test(previous.text)||word.startMs-previous.endMs>=350||
      (phrase.length>=3&&pause.test(previous.text))||length+text.length>54)) {
      pages.push(phrase);
      phrase=[];
      length=0;
    }
    phrase.push({...word,text});
    length+=text.length+1;
  }
  if(phrase.length) pages.push(phrase);
  return pages.map((group,index)=>{
    const startMs=group[0].startMs;
    const next=pages[index+1]?.[0]?.startMs??Infinity;
    return {startMs,endMs:Math.min(next,Math.max(startMs+620,group.at(-1).endMs+210)),
      text:group.map(word=>word.text).join(' ').replace(/\s+([,.!?;:%])/gu,'$1')};
  });
}

export function spokenCaption(timing,pages,elapsedMs) {
  const relative=elapsedMs-timing.voiceStartMs+55;
  return pages.find(({startMs,endMs})=>relative>=startMs&&relative<endMs)?.text??'';
}
