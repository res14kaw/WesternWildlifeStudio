const locations = [
  ['Ohio|Indiana|Illinois|Michigan|Wisconsin|Minnesota|Iowa|Missouri','Midwest','Eastern deciduous forest, gardens and woodland edges'],
  ['New York|Pennsylvania|New Jersey|Connecticut|Massachusetts|Rhode Island|Maine|New Hampshire|Vermont|Delaware|Maryland','Northeastern U.S.','Eastern forests, wetlands and coast'],
  ['Virginia|West Virginia|Kentucky|Tennessee|North Carolina|South Carolina|Georgia|Alabama|Mississippi|Arkansas|Louisiana|Florida','Southeastern U.S.','Woodlands, wetlands and coastal plains'],
  ['Montana|Wyoming|Idaho|Colorado|Utah|Nevada|Arizona|New Mexico','Mountain West','Mountain forests, open country and high-desert habitats'],
  ['Washington|Oregon','Pacific Northwest','Temperate forests, mountains and coastal habitat'],
  ['California','Pacific West','Coasts, chaparral and mountain woodlands'],
  ['North Dakota|South Dakota|Nebraska|Kansas|Oklahoma|Texas','Great Plains','Grasslands, river corridors and open country'],
  ['Alaska','Alaska','Boreal forest, tundra and coastal habitat'],
  ['Hawaii','Hawaii','Pacific islands and native forests'],
];
const stateNames=locations.flatMap(([names,region,habitat])=>names.split('|').map(state=>({state,region,habitat})))
  .sort((a,b)=>b.state.length-a.state.length);
const famousPlaces = [
  ['Yellowstone|Yellowstone National Park','Mountain West','Mountain forests and geothermal basins'],
  ['Pacific Northwest','Pacific Northwest','Temperate forests and coastal habitats'],
  ['Grand Canyon|Mojave|Sonoran Desert|Southwest','Southwest','Desert basins and rocky slopes'],
  ['Great Lakes|Midwest','Midwest','Great Lakes, wetlands and deciduous forests'],
  ['Everglades','Southeastern U.S.','Subtropical wetlands'],
  ['Rocky Mountains|Rockies','Mountain West','Mountain forests and alpine meadows'],
  ['Appalachians|Appalachian Mountains','Eastern U.S.','Eastern mountain forests'],
  ['Amazon|Amazon rainforest','South America','Tropical rainforest'],
  ['Serengeti','East Africa','Open savannas and woodland'],
  ['Borneo','Southeast Asia','Tropical forests'],
].flatMap(([names,region,habitat])=>names.split('|').map(label=>({label,region,habitat}))).sort((a,b)=>b.label.length-a.label.length);

export function termPattern(text) {
  const literal=text.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
  return new RegExp('(?<![\\p{L}])' + literal + '(?![\\p{L}])','iu');
}

function locationDetails(label) {
  const state=stateNames.find(item=>item.state.toLowerCase()===label.toLowerCase());
  if (state) return {...state,label:state.state,country:'United States',requested:true};
  const famous=famousPlaces.find(item=>item.label.toLowerCase()===label.toLowerCase());
  if (famous) return {...famous,country:['South America','East Africa','Southeast Asia'].includes(famous.region)?'':'United States',requested:true};
  return {label:label.replace(/\b\p{L}/gu,char=>char.toUpperCase()),region:'Requested region',habitat:'Habitat varies across the region',country:'',requested:true};
}

// Keep the exact span: "Virginia rail in Virginia" contains the same word in
// both the species name and its location. Removing the first match corrupts it.
export function requestedLocationMatch(raw) {
  const introductions=[...raw.matchAll(/\b(?:based\s+in|recorded\s+in|filmed\s+in|set\s+in|in|near|from)\s+/giu)];
  for (let index=introductions.length-1;index>=0;index--) {
    const intro=introductions[index];
    const start=intro.index+intro[0].length;
    const end=introductions[index+1]?.index ?? raw.length;
    const label=raw.slice(start,end).match(/^[\p{L}][\p{L} .,'’()-]{1,78}/u)?.[0]
      .replace(/\s+(?:as|for|with|videos?|clips?|shorts?|documentary|sounds?|calls?|vertical|horizontal|landscape|cinematic|dramatic|relaxing|ambient|asmr)\b.*$/i,'')
      .replace(/[\s.,;!?]+$/g,'').trim();
    if (!label || /^(?:the style(?: of)?|a \w+|4k|hd|a forest|winter|spring|summer|fall|autumn|snow|snowy)$/i.test(label)) continue;
    return {location:locationDetails(label),start,end:start+label.length};
  }

  // A bare trailing place remains convenient, but geographic words inside
  // names such as California sea lion or New Mexico whiptail are species text.
  for (const candidate of [...stateNames.map(item=>item.state),...famousPlaces.map(item=>item.label)].sort((a,b)=>b.length-a.length)) {
    const pattern=termPattern(candidate);
    const match=[...raw.matchAll(new RegExp(pattern.source,pattern.flags+'g'))].reverse().find(item=>
      /^\s*(?:(?:videos?|clips?|shorts?|sounds?|calls?|documentary|vertical|horizontal|landscape)\b[\s.!?,]*)*$/i.test(raw.slice(item.index+item[0].length)));
    if (!match) continue;
    if (!raw.slice(0,match.index).trim()) continue;
    return {location:locationDetails(match[0]),start:match.index,end:match.index+match[0].length};
  }
  return null;
}

export function requestedLocation(raw) {return requestedLocationMatch(raw)?.location ?? null;}

export function habitatFocus(species) {
  return {label:species.region || 'Species range',region:species.region || 'Worldwide species search',habitat:species.habitat || 'Habitat varies across the range',country:'',requested:false};
}
