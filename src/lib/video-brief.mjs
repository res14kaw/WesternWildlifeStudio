export const maximumVideoBriefLength=6_000;

export function normalizeVideoBrief(input) {
  const brief=typeof input==='string'?input.trim():'';
  if(!brief) throw new Error('Enter a video brief.');
  if(brief.length>maximumVideoBriefLength) {
    throw new Error('Enter a video brief of up to '+maximumVideoBriefLength.toLocaleString('en-US')+' characters.');
  }
  return brief;
}
