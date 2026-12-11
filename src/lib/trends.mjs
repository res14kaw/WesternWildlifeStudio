import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';

const p=path.resolve('data/trends.json');
const interval=8*3600000, recheck=30*60000;
const modeLimits=[
  'Public snapshots do not reveal click-through rate, retention, or exact edits.',
  'Short-duration videos cannot be confirmed as vertical Shorts from duration alone.',
  'Shot length is an editorial choice. Thumbnail dimensions are reported only when provided.',
];
const baseline={
  status:'baseline',source:'Studio editorial baseline',checkedAt:null,
  observations:['Open on the animal and its sound before the field note.'],
  profile:{hook:'Direct animal sound',titleStyle:'species-first',cadenceSeconds:5},limits:modeLimits,sources:[],
};
const channels=[
  ['Wild Calls of North America','UC0ylLr49b5EY8PB3Zy5uybg'],
  ['Cornell Lab of Ornithology','UC5Lz88Rt3GT75YT2ORAmaMQ'],
  ['National Park Service','UCj_0DU9KRP_bQp_cOL4Ljbg'],
];
const status=globalThis.westernWildlifeTrendState??={loaded:false,snapshot:baseline,running:null,timer:null};

function clean(text) {
  return String(text??'').replace(/&#(\d+);/g,(_,n)=>Number(n)<1114112?String.fromCodePoint(Number(n)):'')
    .replace(/&(amp|lt|gt|quot|apos);/g,(_,token)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[token]))
    .replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,150);
}

function parseFeed(xml,title) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([,part])=>{
    const id=part.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/)?.[1];
    const views=Number(part.match(/<media:statistics[^>]*\bviews="(\d+)"/)?.[1]);
    return {id,title:clean(part.match(/<title>([\s\S]*?)<\/title>/)?.[1]),channel:title,
      published:part.match(/<published>([^<]+)<\/published>/)?.[1],views};
  }).filter(item=>item.id&&item.title&&Number.isFinite(Date.parse(item.published))).slice(0,12);
}

async function publicFeeds() {
  const all=await Promise.allSettled(channels.map(async ([title,id])=>{
    const url='https://www.youtube.com/feeds/videos.xml?channel_id='+id;
    const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw new Error('RSS not available.');
    return {source:{title,url},items:parseFeed(await response.text(),title)};
  }));
  const feeds=all.filter(result=>result.status==='fulfilled').map(result=>result.value).filter(feed=>feed.items.length);
  if(!feeds.length) throw new Error('YouTube channel feeds were unavailable.');
  return {source:'YouTube public channel feeds',sources:feeds.map(feed=>feed.source),items:feeds.flatMap(feed=>feed.items)};
}

function duration(value) {
  const match=value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return match?Number(match[1]??0)*3600+Number(match[2]??0)*60+Number(match[3]??0):null;
}

async function youtubeApi(key) {
  const read=async(resource,query)=>{
    const url=new URL('https://www.googleapis.com/youtube/v3/'+resource);
    url.search=new URLSearchParams({...query,key});
    const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw new Error('YouTube Data API returned '+response.status+'.');
    return (await response.json()).items??[];
  };
  const since=new Date(Date.now()-60*86400000).toISOString();
  const topics=['bird call identification wildlife','animal sound field recording nature ambience'];
  const matches=await Promise.all(topics.map(q=>read('search',{part:'id',type:'video',q,publishedAfter:since,order:'viewCount',maxResults:'20',regionCode:'US',relevanceLanguage:'en'})));
  const ids=[...new Set(matches.flat().map(item=>item.id?.videoId).filter(id=>typeof id==='string' && /^[A-Za-z0-9_-]{11}$/.test(id)))];
  if(!ids.length) throw new Error('The YouTube search returned no videos for this sample.');
  const details=await read('videos',{part:'snippet,contentDetails,statistics',id:ids.join(',')});
  const items=details.map(({id,snippet,contentDetails,statistics})=>({
    id,title:clean(snippet?.title),channel:clean(snippet?.channelTitle),published:snippet?.publishedAt,
    views:Number(statistics?.viewCount),seconds:duration(contentDetails?.duration),
    tags:(snippet?.tags??[]).slice(0,15).map(clean),thumb:snippet?.thumbnails?.high??snippet?.thumbnails?.default,
  })).filter(item=>item.title && Number.isFinite(Date.parse(item.published)));
  if(!items.length) throw new Error('No usable results from the YouTube Data API.');
  return {source:'YouTube Data API · U.S. wildlife search',sources:[{title:'YouTube Data API',url:'https://developers.google.com/youtube/v3'}],items};
}

function summarize(dataset,date) {
  const cutoff=date-60*86400000;
  const recent=dataset.items.filter(item=>Date.parse(item.published)>=cutoff);
  const samples=recent.length?recent:dataset.items;
  const best=samples.filter(item=>Number.isFinite(item.views)).map(item=>({
    ...item,pace:item.views/Math.max(1,(date-Date.parse(item.published))/86400000),
  })).sort((a,b)=>b.pace-a.pace).slice(0,10);
  const basis=best.length>=3?best:samples;
  const listening=basis.filter(item=>/\b(listen|hear|calls?|sounds?|by ear)\b/i.test(item.title)).length;
  const questions=basis.filter(item=>/[?]|^\s*(can you|what|which|how)\b/i.test(item.title)).length;
  const tags=new Map();
  for(const item of basis) for(const tag of new Set(item.tags??[])) tags.set(tag,(tags.get(tag)??0)+1);
  const clusters=[...tags.entries()].filter(([,count])=>count>=2).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([tag])=>tag);
  const nearShort=basis.filter(item=>item.seconds>0 && item.seconds<=58).length;
  const wideThumbs=basis.filter(item=>item.thumb?.width>item.thumb?.height).length;
  const data=[samples.length+' public videos sampled'+(recent.length?' in the last 60 days.':'. The sample is older than 60 days.'),
    listening+' of '+basis.length+' sampled titles lead with a sound or listening cue.',
    questions+' of '+basis.length+' sampled titles have a question or identification prompt.',
    best.length>=3?'Public views per day ordered the title sample.':'The title sample uses recent releases.',
  ];
  if(nearShort) data.push(nearShort+' sampled videos run 58 seconds or less.');
  if(clusters.length) data.push('Repeated public tags: '+clusters.join(', ')+'.');
  if(wideThumbs) data.push(wideThumbs+' sampled videos have a wide thumbnail.');
  return {status:recent.length?'recent':'stale',source:dataset.source,checkedAt:new Date(date).toISOString(),observations:data,
    profile:{hook:listening>=2?'Listen for the first call':'Direct animal sound',titleStyle:listening>=2 && listening>=Math.ceil(basis.length/3)?'listen-first':'species-first',cadenceSeconds:questions>2?4.5:5},
    limits:modeLimits,sources:dataset.sources,
  };
}

export function trendSnapshot() {
  if(!status.loaded) {
    status.loaded=true;
    if(existsSync(p)) {
      try {
        const saved=JSON.parse(readFileSync(p,'utf8'));
        if(Date.now()-Date.parse(saved.checkedAt)<14*86400000) status.snapshot=saved;
      } catch {}
    }
  }
  const saved=status.snapshot;
  return saved.status==='recent' && Date.now()-Date.parse(saved.checkedAt)>2*interval?{...saved,status:'stale'}:saved;
}

export async function refreshTrends(settings={},force=false) {
  const previous=trendSnapshot();
  if(status.running) return status.running;
  if(Date.now()-Date.parse(previous.checkedAt)<(force?recheck:interval)) return previous;
  status.running=(async()=>{
    const now=Date.now();
    try {
      const data=await (settings.youtube?youtubeApi(settings.youtube).catch(()=>publicFeeds()):publicFeeds());
      const next=summarize(data,now);
      mkdirSync(path.dirname(p),{recursive:true});
      writeFileSync(p+'.tmp',JSON.stringify(next,null,2)+'\n','utf8');
      renameSync(p+'.tmp',p);
      return status.snapshot=next;
    } catch {
      if(previous.checkedAt) return {...previous,status:'stale'};
      return {...baseline,status:'unavailable',observations:['Live public sources are unavailable. Studio is using its local production defaults.']};
    }
  })().finally(()=>{status.running=null;});
  return status.running;
}

export function startTrendWatch(readSettings) {
  if(status.timer) return;
  void refreshTrends(readSettings());
  status.timer=setInterval(()=>void refreshTrends(readSettings()),interval);
  status.timer.unref?.();
}
