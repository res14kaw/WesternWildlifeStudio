export const KIDS_STORY='kids_story';

export function isKidsStoryRequest(prompt,mode) {
  if(mode&&mode!=='auto') return mode===KIDS_STORY;
  return typeof prompt==='string'&&/\b(?:pip\s*(?:and|&)\s*luma|luma\s*(?:and|&)\s*pip)\b/i.test(prompt);
}
