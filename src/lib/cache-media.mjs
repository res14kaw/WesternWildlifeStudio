export function normalizeCacheUrl(value) {
  if(typeof value!=='string') return value;
  return value.replace(/^http:\/\/(?:localhost|127\.0\.0\.1):3456(?=\/cache\/)/,'');
}
