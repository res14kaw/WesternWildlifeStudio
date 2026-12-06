const apolloMissionNames = [
  ['i','one'],['ii','two'],['iii','three'],['iv','four'],['v','five'],['vi','six'],
  ['vii','seven'],['viii','eight'],['ix','nine'],['x','ten'],['xi','eleven'],
  ['xii','twelve'],['xiii','thirteen'],['xiv','fourteen'],['xv','fifteen'],
  ['xvi','sixteen'],['xvii','seventeen'],
];
const missionNumbers = new Map(apolloMissionNames.flatMap(([roman,written],index)=>[
  [roman,index+1],[written,index+1],[String(index+1),index+1],
]));
const apolloMissionPattern=/\bapollo\s*(?:mission\s+)?([a-z0-9]+)\b/g;

export function normalizeApolloMissionLabels(value) {
  return value.replace(apolloMissionPattern,(phrase,identifier)=>{
    const mission=missionNumbers.get(identifier);
    return mission?'apollo '+mission:phrase;
  });
}

export function apolloMissionIds(terms) {
  const text=(Array.isArray(terms)?terms:[terms]).filter(value=>typeof value==='string').join(' ')
    .toLowerCase().replace(/%20|[\s_.–—-]+/g,' ');
  const ids=new Set();
  for(const [,identifier] of text.matchAll(apolloMissionPattern)) {
    const mission=missionNumbers.get(identifier);
    if(mission)ids.add(mission);
  }
  // NASA film and photograph serials retain their mission number in names like AS11-40-5903.
  for(const [,identifier] of text.matchAll(/\bas(0?[4-9]|1[0-7])\s*\d{2,4}\s+\d{3,5}\b/g))ids.add(Number(identifier));
  return ids;
}

export function apolloMissionConflict(sceneTerms,assetTerms) {
  const intended=apolloMissionIds(sceneTerms);
  return intended.size>0&&[...apolloMissionIds(assetTerms)].some(number=>!intended.has(number));
}
