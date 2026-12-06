const wikiLicense='https://creativecommons.org/licenses/by-sa/4.0/';
const endpoint='https://en.wikipedia.org/w/api.php';
const requestHeaders={'User-Agent':'WesternWildlifeStudio/2.0 (local educational video research)','Accept':'application/json'};
const referenceCache=new Map();
const skipSections=/^(?:see also|notes|sources|references|citations|bibliography|further reading|external links|gallery|list of|selected filmography)\b/i;
const ignored=new Set(['about','after','brief','come','comes','documentary','explain','explaining','form','forms','forming','historical','history','how','really','together','video','what','why','works','work','president','please','the','and','with','for','from','are']);

const cloudReference={title:'How Clouds Form, NOAA JetStream',url:'https://www.noaa.gov/jetstream/clouds/how-clouds-form'};
const cloudTypes={title:'The Basic Ten, NOAA JetStream',url:'https://www.noaa.gov/jetstream/clouds/the-basic-ten'};
const biography={title:'Life of John F. Kennedy, JFK Presidential Library',url:'https://www.jfklibrary.org/learn/about-jfk/life-of-john-f-kennedy'};
const crisis={title:'Cuban Missile Crisis, JFK Presidential Library',url:'https://www.jfklibrary.org/learn/about-jfk/jfk-in-history/cuban-missile-crisis'};
const jfkSpeech={title:'Address at Rice University, JFK Presidential Library',url:'https://www.jfklibrary.org/archives/other-resources/john-f-kennedy-speeches/rice-university-19620912'};

const clouds={title:'How Clouds Form',genre:'science',wikiTitle:'Cloud',references:[cloudReference,cloudTypes],context:'cloud formation',chapters:[
  {title:'Water you cannot see',sections:/formation|moisture/i,beats:[
    ['A cloud can begin in clear air. The water is there before we can see it.','Cloud formation timelapse clear blue sky','video'],
    ['Sunlight warms a lake. Some liquid water escapes into the air as invisible water vapor.','Water cycle evaporation diagram cloud lake','diagram'],
    ['Wind can carry that vapor away from the place where it entered the air.','Ocean cloud field from above','archival_photo'],
    ['A bend in a cloud can show a change in airflow, even when the wind itself is invisible.','Lenticular cloud airflow mountain','archival_photo'],
    ['A cloud becomes visible when enough water collects into droplets or grows into ice crystals.','Cloud droplets micrograph NOAA','diagram'],
    ['Notice that a clear patch of sky can still hold moisture. Invisible does not mean dry.','Clear sky beside cumulus clouds','archival_photo'],
  ]},
  {title:'Rising air cools',sections:/cooling|formation/i,beats:[
    ['Air heated near the ground can rise, carrying some of that invisible vapor with it.','Convective cumulus cloud rising air diagram','diagram'],
    ['As the air rises, the pressure around it falls. The rising air expands and cools.','Adiabatic expansion rising air cloud formation diagram','diagram'],
    ['A mountain can force moist wind upward. Cooling then takes place along the windward slope.','Orographic lift cloud formation windward mountain','diagram'],
    ['Along a weather front, one air mass can lift another over a much broader area.','Warm front cloud formation diagram NOAA','diagram'],
    ['At the dew point, the air reaches saturation. Small drops can start forming from the vapor.','Dew point saturated air condensation illustration','diagram'],
    ['On a cool morning, similar cooling close to the surface can make a cloud called fog.','Ground fog field sunrise','video'],
  ]},
  {title:'The first droplets',sections:/nucleation|formation|moisture/i,beats:[
    ['Tiny particles give the water a surface to collect on. These are called condensation nuclei.','Cloud condensation nuclei NOAA size diagram','diagram'],
    ['Sea spray leaves salt in the air. Dust and smoke can also provide particles for droplets.','Sea spray salt aerosol over waves','video'],
    ['One tiny droplet is hard to see. A huge collection of them scatters light across the sky.','Sunlight scattering white cumulus cloud','archival_photo'],
    ['At colder heights, a cloud can contain ice crystals as well as, or instead of, liquid droplets.','Cirrus ice crystal clouds blue sky','archival_photo'],
    ['Condensation keeps adding droplets where fresh moist air cools. Elsewhere, drops can evaporate again.','Cumulus cloud growth and evaporation timelapse','video'],
    ['This is why a cloud can change shape so quickly as new parts form and older parts vanish.','Cumulus clouds development timelapse','video'],
  ]},
  {title:'Read the shape',sections:/classification|cumulus|cirrus|cumulonimbus/i,beats:[
    ['A row of puffy clouds can mark pockets of air rising from the warmed ground.','Fair weather cumulus clouds NOAA','archival_photo'],
    ['High cirrus clouds often look wispy. Their delicate streaks are largely made of ice crystals.','Cirrus clouds wispy ice clouds','archival_photo'],
    ['Broad layers form when a wide stretch of moist air cools. Think of a gray stratus sky.','Low stratus cloud layer gray overcast','archival_photo'],
    ['A towering cumulonimbus can spread outward at the top and form a distinctive anvil.','Cumulonimbus anvil thunderstorm cloud NOAA','archival_photo'],
    ['The next time a cloud grows over a ridge, follow the lift, cooling, and condensation in order.','Cloud forming over mountain ridge timelapse','video'],
    ['From a thin wisp to a tower, cloud shape is a visible clue to what the air is doing.','Cloud genera cumulus cirrus stratus NOAA identification chart','diagram'],
  ]},
]};

const kennedy={title:'John F. Kennedy: A Presidency in Brief',genre:'history',wikiTitle:'John F. Kennedy',references:[biography,crisis,jfkSpeech],context:'John F Kennedy archive',chapters:[
  {title:'Before the White House',sections:/early life|family|education|naval service|world war/i,beats:[
    ['Before the presidency, John Fitzgerald Kennedy was born in Brookline, Massachusetts, in nineteen seventeen.','John F Kennedy Brookline birthplace family 1917','archival_photo'],
    ['He graduated from Harvard in nineteen forty, as the war was already underway in Europe.','John F Kennedy Harvard University 1940 portrait','archival_photo'],
    ['During World War Two, Kennedy commanded the patrol torpedo boat P T one oh nine in the Pacific.','John F Kennedy PT-109 crew Solomon Islands 1943','archival_photo'],
    ['After a collision sank the boat, Kennedy helped surviving crew members reach land and get rescued.','John F Kennedy Navy PT-109 Solomon Islands','archival_photo'],
    ['He returned to Massachusetts and won a seat in the United States House in nineteen forty-six.','John F Kennedy congressional campaign 1946 Massachusetts','archival_photo'],
    ['In nineteen fifty-two, Massachusetts voters elected him to the United States Senate.','John F Kennedy United States Senate campaign 1952','archival_photo'],
  ]},
  {title:'The campaign and inauguration',sections:/election|nomination|campaign|presidency|inauguration/i,beats:[
    ['Kennedy ran for president in nineteen sixty against the sitting vice president, Richard Nixon.','John F Kennedy Richard Nixon 1960 presidential debate','archival_photo'],
    ['Their first televised debate made both candidates visible to viewers in the same room, in real time.','Kennedy Nixon first televised debate September 1960','video'],
    ['Kennedy narrowly won the popular vote. The race was much closer than the map alone suggests.','United States presidential election 1960 results map Kennedy Nixon','diagram'],
    ['On January twentieth, nineteen sixty-one, Kennedy took the oath as the thirty-fifth president.','John F Kennedy inauguration January 20 1961 oath','archival_photo'],
    ['In his inaugural address, he tied the work of government to the responsibilities of citizens.','John F Kennedy inaugural address 1961 podium','video'],
    ['Early in his term, Kennedy established the Peace Corps, sending American volunteers abroad to work with local communities.','John F Kennedy Peace Corps volunteers 1961 White House','archival_photo'],
  ]},
  {title:'Cold War decisions',sections:/foreign policy|cuba|missile|berlin|soviet|test ban/i,beats:[
    ['In April nineteen sixty-one, the failed Bay of Pigs invasion sharpened tensions with Cuba.','John F Kennedy Bay of Pigs 1961 Kennedy Library','archival_photo'],
    ['In October nineteen sixty-two, American reconnaissance revealed Soviet missile sites under construction in Cuba.','Cuban Missile Crisis Soviet missile sites reconnaissance 1962','archival_photo'],
    ['Kennedy rejected an immediate air strike and announced a naval quarantine to block additional offensive weapons.','John F Kennedy Cuban Missile Crisis televised address 1962','video'],
    ['The United States and the Soviet Union continued communicating while naval forces and missiles were on alert.','Kennedy ExComm meeting Cuban Missile Crisis October 1962','archival_photo'],
    ['Soviet leaders agreed to remove the missiles. The United States publicly pledged not to invade Cuba.','Cuban Missile Crisis map October 1962','diagram'],
    ['A separate private understanding concerned the removal of American Jupiter missiles from Turkey.','Jupiter missile Turkey Cuban Missile Crisis archival photograph','archival_photo'],
  ]},
  {title:'A goal beyond Earth',sections:/space|apollo|nasa|moon/i,beats:[
    ['In May nineteen sixty-one, Kennedy asked Congress to support a crewed Moon landing before the decade ended.','John F Kennedy Congress moon landing goal May 25 1961','archival_photo'],
    ['At Rice University in nineteen sixty-two, he explained why his administration had chosen that difficult goal.','John F Kennedy Rice University moon speech September 1962','video'],
    ['The program required new rockets, spacecraft, and coordinated work from thousands of people.','NASA Saturn rocket Apollo program assembly archival','archival_photo'],
    ['Kennedy did not live to see it. Apollo Eleven reached the Moon in July nineteen sixty-nine.','Apollo 11 Moon lunar surface NASA 1969','archival_photo'],
  ]},
  {title:'Civil rights and legacy',sections:/domestic policy|civil rights|legacy/i,beats:[
    ['The civil rights movement pushed the administration to act against segregation and unequal treatment.','March on Washington 1963 civil rights movement','archival_photo'],
    ['In June nineteen sixty-three, Kennedy addressed the nation and called for a federal civil rights bill.','John F Kennedy civil rights address June 11 1963','archival_photo'],
    ['Kennedy was assassinated in Dallas in November nineteen sixty-three. Lyndon Johnson became president.','John F Kennedy Dallas Love Field 1963 historical photo','archival_photo'],
    ['Congress passed the Civil Rights Act the following year, and President Johnson signed it into law.','Civil Rights Act of 1964 signing Lyndon Johnson','archival_photo'],
    ['The short presidency left decisions whose consequences stretched far beyond Kennedy’s time in office.','John F Kennedy official White House portrait 1961','archival_photo'],
  ]},
]};

export function referenceGuide(prompt) {
  if(/\b(?:john (?:f\.?\s+|fitzgerald )?kennedy|jfk)\b/iu.test(prompt)) return kennedy;
  if(/\b(?:clouds? (?:com(?:e|ing) together|form(?:s|ing|ation)?|are formed|develop(?:s|ing)?)|(?:formation|birth) of (?:a )?clouds?)\b/iu.test(prompt)) return clouds;
  return null;
}

function terms(value) {
  return (value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(word=>!ignored.has(word));
}

function compact(value) {
  return value.replace(/\[(?:\d+|citation needed|note \d+)\]/gi,'').replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\s+/g,' ').trim();
}

function topicQuery(subject) {
  return subject.replace(/^(?:how|why|what|explain(?:ing)?|introduc(?:e|tion to)|history of|the history of)\s+/iu,'')
    .replace(/\b(?:comes? together|forms?|works?|milestones|overview|documentary)\b/giu,'').replace(/[?!]/g,'').trim();
}

async function requestJson(url,fetchImpl) {
  try {
    const response=await fetchImpl(url.href,{headers:requestHeaders,redirect:'error',signal:AbortSignal.timeout(8500)});
    if(!response.ok) return null;
    const body=await response.text();
    return body.length<=900000?JSON.parse(body):null;
  } catch(error) {
    if(error instanceof SyntaxError||error instanceof TypeError||['AbortError','TimeoutError'].includes(error?.name)) return null;
    throw error;
  }
}

function api(params) {
  const url=new URL(endpoint);
  url.search=new URLSearchParams({...params,format:'json',formatversion:'2'});
  return url;
}

function articleReference(title,pageId,revision) {
  const titlePath=title.replaceAll(' ','_');
  return {title:title+', Wikipedia contributors',url:`https://en.wikipedia.org/wiki/${encodeURIComponent(titlePath)}`,
    ...(pageId&&revision?{revisionUrl:`https://en.wikipedia.org/w/index.php?curid=${pageId}&oldid=${revision}`}:{ }),
    license:'CC BY-SA 4.0',licenseUrl:wikiLicense,material:'Reference text adapted for narration'};
}

function parseSections(extract) {
  const headings=[...extract.matchAll(/^={2,6}\s*(.+?)\s*={2,6}\s*$/gmu)];
  return [{title:'Overview',body:extract.slice(0,headings[0]?.index??extract.length)},...headings.map((heading,index)=>({
    title:compact(heading[1]),body:extract.slice(heading.index+heading[0].length,headings[index+1]?.index??extract.length),
  }))].filter(({title,body})=>!skipSections.test(title)&&compact(body).length>=52);
}

async function readArticle(title,fetchImpl) {
  const key=title.toLowerCase();
  if(fetchImpl===globalThis.fetch&&referenceCache.has(key)) return referenceCache.get(key);
  const query=api({action:'query',titles:title,redirects:'1',prop:'extracts|info|pageprops',explaintext:'1',exlimit:'1',exsectionformat:'wiki',inprop:'url'});
  const result=await requestJson(query,fetchImpl);
  const page=result?.query?.pages?.[0];
  if(page?.pageprops?.disambiguation!==undefined||page?.missing||page?.ns>0) return null;
  let article;
  if(typeof page?.extract==='string'&&page.extract.length>=180&&typeof page.title==='string') {
    article={title:page.title,reference:articleReference(page.title,page.pageid,page.lastrevid),sections:parseSections(page.extract)};
  } else {
    const summaryUrl=new URL(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(' ','_'))}`);
    const summary=await requestJson(summaryUrl,fetchImpl);
    if(summary?.type==='standard'&&typeof summary.title==='string'&&typeof summary.extract==='string'&&summary.extract.length>=180) {
      article={title:summary.title,reference:articleReference(summary.title,summary.pageid,summary.revision),sections:parseSections(summary.extract)};
    }
  }
  if(article?.sections.length&&fetchImpl===globalThis.fetch) {
    if(referenceCache.size>=16) referenceCache.delete(referenceCache.keys().next().value);
    referenceCache.set(key,article);
  }
  return article??null;
}

export async function researchStory(project,guide,fetchImpl=globalThis.fetch) {
  if(guide) {
    const article=await readArticle(guide.wikiTitle,fetchImpl);
    if(guide!==clouds||project.durationSeconds<480) return article;
    const support=await Promise.all(['Cloud condensation nuclei','Orographic lift','Cumulus cloud','Cumulonimbus cloud',
      'Atmospheric convection','Cirrus cloud'].map(title=>readArticle(title,fetchImpl)));
    const supplementary=support.filter(Boolean);
    if(!supplementary.length) return article;
    return {title:article?.title??guide.wikiTitle,references:[article?.reference,...supplementary.map(item=>item.reference)].filter(Boolean),
      sections:[...(article?.sections??[]),...supplementary.flatMap(item=>item.sections.map(section=>({...section,title:item.title+' — '+section.title})))]};
  }
  const query=topicQuery(project.primarySubject||project.subject||'').slice(0,112);
  const wanted=terms(query);
  if(!wanted.length) return null;
  const results=await requestJson(api({action:'query',list:'search',srsearch:query,srlimit:'4',srnamespace:'0',srprop:''}),fetchImpl);
  const match=(results?.query?.search??[]).find(({title})=>typeof title==='string'&&
    terms(title).some(word=>wanted.includes(word))&&!/\bdisambiguation\b/iu.test(title));
  if(!match) return null;
  return readArticle(match.title,fetchImpl);
}

const sentenceSegmenter=new Intl.Segmenter('en',{granularity:'sentence'});
const noise=new Set(['before','been','they','their','them','this','that','than','while','there','were','which','where','could','would','through','when','into','during','because','under','associated','instead','subsequently','eventually','began','became','having','being','upon','between','also','said','including','more','time','made']);

function takeFacts(body) {
  return [...sentenceSegmenter.segment(body)].map(({segment})=>compact(segment))
    .filter(value=>value.length>=52&&value.length<=180&&value.split(/\s+/u).length<=21&&/^[\p{Lu}\d]/u.test(value)&&
      !/https?:|^\W|(?:said|wrote|says)\s*[:,]?\s*["“]|\(listen\)|in this article|\[.+\]|\bupload\b/iu.test(value));
}

function referenceBeat(sentence,subject,heading,style) {
  const focus=heading==='Overview'?subject:heading;
  const subjectTerms=new Set([...terms(subject),...terms(focus)]);
  const names=[...sentence.matchAll(/\b(?:[A-Z][\p{Ll}'’-]+\s+){1,3}[A-Z][\p{Ll}'’-]+\b|\b(?:18|19|20)\d{2}\b/gu)]
    .map(match=>match[0]).filter(name=>terms(name).some(word=>!subjectTerms.has(word)&&!noise.has(word)));
  const keywords=terms(sentence).filter(word=>word.length>=5&&!subjectTerms.has(word)&&!noise.has(word));
  const clues=[...new Set(names.length?names.slice(0,2):keywords.slice(0,3))];
  const query=[subject,clues.length?clues.join(' '):focus===subject?'':focus].filter(Boolean).join(' ');
  return [sentence,query,style==='history'?'archival_photo':'diagram',true];
}

function uniqueBeats(beats) {
  return [...new Map(beats.map(beat=>[beat[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu,''),beat])).values()];
}

export function storyChapters({guide,article,seconds,genre}) {
  if(guide) {
    let chapters=guide.chapters.map(chapter=>({...chapter}));
    if(seconds>=480) {
      const extra=genre==='history'?[
        {title:'A young senator',sections:/congress|senate|senator/i,index:1},
        {title:'The new administration',sections:/administration|cabinet|peace corps/i,index:3},
        {title:'The limits of diplomacy',sections:/berlin|test ban|latin america|western europe|vietnam/i,index:4},
        {title:'A changed presidency',sections:/domestic policy|economy|immigration|civil liberties/i,index:6},
      ]:[
        {title:'Cooling without a mountain',sections:/convection|cooling|adiabatic/i,index:2},
        {title:'Clouds at different heights',sections:/levels|genera|high.level|low.level/i,index:3},
        {title:'Clues in the atmosphere',sections:/orographic|distribution|effects|observation|classification/i,index:4},
        {title:'Tall storms and thin ice clouds',sections:/cirrus|nimbus|stratus/i,index:6},
      ];
      for(const chapter of extra) chapters.splice(chapter.index,0,{...chapter,beats:[]});
    }
    const used=new Set();
    const articleBeats=(article?.sections??[]).flatMap(({title,body})=>takeFacts(body).map(sentence=>({title,sentence})));
    return chapters.map(chapter=>{
      const sourceBeats=articleBeats.filter(({title,sentence})=>chapter.sections.test(title)&&!used.has(sentence)).slice(0,35);
      sourceBeats.forEach(({sentence})=>used.add(sentence));
      return {title:chapter.title,beats:uniqueBeats([...chapter.beats,...sourceBeats.map(({title,sentence})=>referenceBeat(sentence,guide.wikiTitle,title,genre))])};
    }).filter(chapter=>chapter.beats.length);
  }
  if(!article) return [];
  const sections=article.sections.map(({title,body})=>({title,beats:uniqueBeats(takeFacts(body)
    .map(sentence=>referenceBeat(sentence,article.title,title,genre))).slice(0,42)})).filter(chapter=>chapter.beats.length);
  const count=Math.min(sections.length,seconds>=480?10:seconds>=90?5:3);
  return count?sections.slice(0,count):[];
}
