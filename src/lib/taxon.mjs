export function normalizedName(value) {
  return (value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function nameDistance(a,b) {
  const left = Array.from(a), right = Array.from(b);
  let prior = Array.from({length:right.length + 1},(_,i)=>i);
  let older = prior;
  for (let i=1; i<=left.length; i++) {
    const row = [i];
    for (let j=1; j<=right.length; j++) {
      row[j] = Math.min(row[j-1]+1,prior[j]+1,prior[j-1]+Number(left[i-1]!==right[j-1]));
      if (i>1 && j>1 && left[i-1]===right[j-2] && left[i-2]===right[j-1]) row[j]=Math.min(row[j],older[j-2]+1);
    }
    older=prior;
    prior=row;
  }
  return prior[right.length];
}

export function matchScore(query, name) {
  const candidate=normalizedName(name);
  if (candidate === query) return 0;
  if (candidate.length < 4 || query.length < 4 || Math.abs(candidate.length-query.length)>3) return Infinity;
  const distance=nameDistance(query,candidate);
  return distance<=Math.min(3,Math.max(1,Math.floor(query.length/7)))?distance:Infinity;
}

const cache=new Map();
const userAgent='WesternWildlifeStudio/2.0 (wildlife species identification)';
const animalGroups=new Set(['Animalia','Mammalia','Aves','Reptilia','Amphibia','Insecta','Arachnida','Actinopterygii','Mollusca']);

function pickTaxon(results,query) {
  const matches = results.filter(taxon=>taxon.is_active!==false && taxon.rank==='species' && animalGroups.has(taxon.iconic_taxon_name))
    .map(taxon=>({taxon,score:Math.min(matchScore(query,taxon.name),matchScore(query,taxon.preferred_common_name),matchScore(query,taxon.matched_term))}))
    .filter(item=>Number.isFinite(item.score)).sort((a,b)=>a.score-b.score);
  const winner = matches[0];
  if (!winner || matches.some(item=>item.score===winner.score && item.taxon.id!==winner.taxon.id)) return null;
  const taxon=winner.taxon;
  const common=taxon.preferred_common_name || taxon.name;
  return {common:common.replace(/^\p{Ll}/u,m=>m.toUpperCase()),scientific:taxon.name,slug:normalizedName(taxon.name).replaceAll(' ','-'),terms:[query],habitat:'Habitats vary across its range',note:'Listen for the rhythm, pitch and spacing in the recording.',rangeLabel:'Species range',taxonId:taxon.id,taxonSource:'https://www.inaturalist.org/taxa/'+taxon.id};
}

export async function resolveTaxon(query) {
  if (cache.has(query)) return cache.get(query);
  const endpoint = new URL('https://api.inaturalist.org/v1/taxa/autocomplete');
  endpoint.search = new URLSearchParams({q:query,rank:'species',per_page:'18',locale:'en'});
  try {
    const response = await fetch(endpoint,{headers:{'User-Agent':userAgent},signal:AbortSignal.timeout(8000)});
    if (!response.ok) return null;
    const chosen = pickTaxon((await response.json()).results || [],query);
    if (chosen) {
      if (cache.size>=250) cache.delete(cache.keys().next().value);
      cache.set(query,chosen);
    }
    return chosen;
  } catch {return null;}
}
