export function broadcastVisualRejection(width,height,archival=false) {
  if(![width,height].every(value=>Number.isInteger(value)&&value>0)) return 'invalid-dimensions';
  const shortEdge=Math.min(width,height);
  const longEdge=Math.max(width,height);
  // Preserve native detail in either orientation. A square may qualify by area.
  if(archival?(shortEdge<720||width*height<1280*720):(shortEdge<1080||longEdge<1920)) return 'low-resolution';
  if(longEdge/shortEdge>2.4) return 'aspect-ratio';
  return null;
}
