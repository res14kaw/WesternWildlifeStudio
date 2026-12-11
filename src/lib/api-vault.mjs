import {closeSync,fstatSync,lstatSync,openSync,readSync} from 'node:fs';
import path from 'node:path';
import * as util from 'node:util';
import {geminiModel,geminiModelEndpoint} from './gemini-provider.mjs';

// Compliant Wikimedia identity for the Commons/Wikipedia health probes;
// other providers receive the same identifying pipeline agent.
const studioAgent='WildCallsOfNorthAmericaStudio/1.5.22 (Desktop Wildlife Pipeline; contact@wildcalls.local)';
const bearer=key=>({Authorization:'Bearer '+key});
const token=key=>({Authorization:'Token '+key});
const url=(base,params={})=>base+'?'+new URLSearchParams(params);
const probe=(endpoint,valid,headers,timeoutMs)=>({endpoint,valid,headers,...(timeoutMs?{timeoutMs}:{})});
const arrayAt=name=>value=>Array.isArray(value?.[name]);
const recordAt=name=>value=>Boolean(value?.[name] && typeof value[name]==='object');
const decodeJson=value=>Boolean(value && typeof value==='object' && !Array.isArray(value));
const providerRecord=(id,label,category,tier,docsUrl,description,options={})=>({
  id,label,category,tier,docsUrl,description,...options,
});

const catalog=[
  providerRecord('local','Local intent engine','assistant','zero-key',null,'Runs on this computer.',{local:true}),
  providerRecord('iNaturalist','iNaturalist','discovery','zero-key','https://api.inaturalist.org/v1/docs/',
    'Research-grade wildlife observations and recording discovery.',{
      check:()=>probe(url('https://api.inaturalist.org/v1/observations',{taxon_name:'Archilochus colubris',quality_grade:'research',per_page:'1'}),arrayAt('results')),
    }),
  providerRecord('commons','Wikimedia Commons','discovery','zero-key','https://commons.wikimedia.org/w/api.php',
    'Image, footage and sound catalog with item-level licensing.',{
      check:()=>probe(url('https://commons.wikimedia.org/w/api.php',{action:'query',list:'search',srnamespace:'6',srsearch:'hummingbird',srlimit:'1',format:'json'}),recordAt('query')),
    }),
  providerRecord('wikipedia','Wikipedia','reference','zero-key','https://www.mediawiki.org/wiki/API:Main_page',
    'Read-only reference for checking background facts.',{
      check:()=>probe(url('https://en.wikipedia.org/w/api.php',{action:'query',titles:'Ruby-throated hummingbird',format:'json'}),recordAt('query')),
    }),
  providerRecord('archive','Internet Archive','discovery','zero-key','https://archive.org/developers/',
    'Archive search. Selected assets need source-specific rights and provenance.',{
      // archive.org's advancedsearch endpoint is routinely slower than the
      // 6s used for every other background probe, so it gets a longer budget;
      // a timeout there is reported quietly (see checkProvider) and must
      // never surface as an interruption.
      check:()=>probe(url('https://archive.org/advancedsearch.php',{q:'mediatype:audio AND title:"field recording"','fl[]':'identifier',rows:'1',output:'json'}),recordAt('response'),undefined,20000),
    }),
  providerRecord('openverse','Openverse','discovery','zero-key','https://api.openverse.org/v1/',
    'Public image and audio discovery. Subject to anonymous rate limits.',{
      check:()=>probe(url('https://api.openverse.org/v1/images/',{q:'hummingbird',page_size:'1'}),arrayAt('results')),
    }),
  providerRecord('nasa','NASA Image & Video Library','discovery','zero-key','https://images.nasa.gov/',
    'Earth, sky and science imagery. Reuse restrictions are checked by item.',{
      check:()=>probe(url('https://images-api.nasa.gov/search',{q:'Earth',media_type:'image',page_size:'1'}),value=>Array.isArray(value?.collection?.items)),
    }),
  providerRecord('gbif','GBIF','discovery','zero-key','https://techdocs.gbif.org/en/openapi/',
    'Occurrence and species records. Media rights are evaluated independently.',{
      check:()=>probe(url('https://api.gbif.org/v1/species/match',{name:'Archilochus colubris'}),value=>typeof value?.matchType==='string'),
    }),
  providerRecord('youtubeFeed','YouTube public feeds','publishing','zero-key','https://developers.google.com/youtube/v3/guides/push_notifications',
    'Public channel-feed metadata for trend research.',{
      check:()=>({...probe(url('https://www.youtube.com/feeds/videos.xml',{channel_id:'UC0ylLr49b5EY8PB3Zy5uybg'}),value=>/<feed(?:\s|>)/iu.test(value)),format:'xml'}),
    }),
  providerRecord('xenoCanto','Xeno-canto','discovery','optional-key','https://xeno-canto.org/explore/api',
    'Use a version 3 key for Grade A recordings. The retired version 2 is unavailable.',{
      env:['XENO_CANTO_API_KEY','XENOCANTO_API_KEY'],
      signupUrl:'https://xeno-canto.org/account',
      check:key=>probe(url('https://xeno-canto.org/api/3/recordings',{query:'gen:Archilochus sp:colubris q:A',key}),arrayAt('recordings')),
    }),
  providerRecord('pexels','Pexels','discovery','optional-key','https://www.pexels.com/api/documentation/',
    'Photo and footage search when the provider has issued a key.',{
      env:['PEXELS_API_KEY'],
      signupUrl:'https://www.pexels.com/api/',
      check:key=>probe(url('https://api.pexels.com/v1/curated',{per_page:'1'}),arrayAt('photos'),{Authorization:key}),
    }),
  providerRecord('pixabay','Pixabay','discovery','optional-key','https://pixabay.com/api/docs/',
    'Searches photos and video within the provider’s terms and request allowance.',{
      env:['PIXABAY_API_KEY'],
      signupUrl:'https://pixabay.com/api/docs/',
      check:key=>probe(url('https://pixabay.com/api/',{key,q:'nature',per_page:'3'}),arrayAt('hits')),
    }),
  providerRecord('freesound','Freesound','discovery','optional-key','https://freesound.org/docs/api/overview.html',
    'Field and sound-effect search. Commercial API use requires Freesound’s permission.',{
      env:['FREESOUND_API_KEY','FREESOUND_API_TOKEN'],permission:'freesoundCommercial',
      signupUrl:'https://freesound.org/apiv2/apply/',
      check:key=>probe(url('https://freesound.org/apiv2/search/text/',{query:'forest wind',page_size:'1',fields:'id'}),arrayAt('results'),token(key)),
    }),
  providerRecord('jamendo','Jamendo','discovery','optional-key','https://developer.jamendo.com/v3.0/tracks',
    'Audio catalog for separately licensed tracks. Commercial API use needs provider permission.',{
      env:['JAMENDO_CLIENT_ID'],permission:'jamendoCommercial',
      signupUrl:'https://devportal.jamendo.com/',
      check:key=>probe(url('https://api.jamendo.com/v3.0/tracks/',{client_id:key,limit:'1',format:'json',ccnc:'false',ccnd:'false'}),
        value=>value?.headers?.status==='success'&&Array.isArray(value?.results)),
    }),
  providerRecord('groq','Groq','assistant','optional-key','https://console.groq.com/docs/rate-limits',
    'Optional Studio text inference on a confirmed free-tier account. Set WWS_GROQ_FREE_TIER=1 only for an unbilled organization.',{
      env:['GROQ_API_KEY'],
      signupUrl:'https://console.groq.com/keys',
      check:key=>probe('https://api.groq.com/openai/v1/models',arrayAt('data'),bearer(key)),
    }),
  providerRecord('gemini','Google Gemini','assistant','optional-key','https://ai.google.dev/gemini-api/docs/models',
    'Optional storyboard planning on '+geminiModel+' for a confirmed free-tier project. Set WWS_GEMINI_FREE_TIER=1 only for an unbilled project.',{
      env:['GEMINI_API_KEY','GOOGLE_GEMINI_API_KEY','GOOGLE_API_KEY'],
      signupUrl:'https://aistudio.google.com/app/apikey',
      check:key=>probe(geminiModelEndpoint,value=>value?.name==='models/'+geminiModel&&
        value.supportedGenerationMethods?.includes('generateContent'),{'x-goog-api-key':key}),
    }),
  providerRecord('openRouter','OpenRouter','assistant','optional-key','https://openrouter.ai/openrouter/free',
    'Refinement and story planning use OpenRouter’s Free Models Router with a zero-price cap.',{
      env:['OPENROUTER_API_KEY'],
      signupUrl:'https://openrouter.ai/keys',
      check:key=>probe('https://openrouter.ai/api/v1/key',recordAt('data'),bearer(key)),
    }),
  providerRecord('pollinations','Pollinations','assistant','optional-key','https://github.com/pollinations/pollinations/blob/main/gen.pollinations.ai/src/docs/authentication.md',
    'The model catalog is public. Generation requires a scoped secret key and may consume credits.',{
      env:['POLLINATIONS_API_KEY','POLLINATIONS_KEY'],
      signupUrl:'https://enter.pollinations.ai/keys',
      withoutKey:()=>probe('https://gen.pollinations.ai/v1/models',arrayAt('data')),
      check:key=>probe('https://gen.pollinations.ai/account/key',decodeJson,bearer(key)),
    }),
  providerRecord('youtube','YouTube Data API','publishing','optional-key','https://developers.google.com/youtube/v3/docs/videos/list',
    'Public video metadata within your API quota. Channel uploads use separate Google consent.',{
      env:['YOUTUBE_DATA_API_KEY','YOUTUBE_API_KEY'],
      signupUrl:'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
      check:key=>probe(url('https://www.googleapis.com/youtube/v3/videos',{part:'id',id:'167X1Y9e8l8',key}),arrayAt('items')),
    }),
  providerRecord('openAI','OpenAI API','assistant','metered','https://platform.openai.com/docs/api-reference/models/list',
    'Optional metered inference. Connecting ChatGPT in a browser uses a separate account session.',{
      env:['OPENAI_API_KEY'],
      signupUrl:'https://platform.openai.com/api-keys',
      check:key=>probe('https://api.openai.com/v1/models',arrayAt('data'),bearer(key)),
    }),
];

const keyed=catalog.filter(item=>item.env);
export const credentialKeys=Object.freeze(keyed.map(item=>item.id));
export const providerPermissionFlags=Object.freeze(['freesoundCommercial','jamendoCommercial']);
const maxEnvBytes=64*1024;

export function providerRegistry() {
  return catalog.map(({id,label,category,tier,docsUrl,signupUrl,description,env,permission})=>({
    id,label,category,tier,docsUrl,signupUrl,description,requiresKey:Boolean(env),
    envNames:env?[...env.map(name=>'WWS_'+name),...env]:[],permission,
  }));
}

function safeValue(value) {
  if(typeof value!=='string') return '';
  const key=value.trim();
  return key.length<=1000&&!/[\u0000-\u001f\u007f]/u.test(key)
    &&!/^(?:your[-_ ]|example(?:[-_ ]|$)|replace[-_ ]|<)/iu.test(key)?key:'';
}

function parseSimpleEnv(source) {
  const result=Object.create(null);
  for(const line of source.split(/\r?\n/u)) {
    const found=line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#]*))\s*(?:#.*)?$/u);
    if(found) result[found[1]]=found[2]??found[3]??found[4];
  }
  return result;
}

function projectEnvironment(root) {
  const file=path.join(root,'.env');
  let descriptor;
  try {
    const hint=lstatSync(file);
    if(!hint.isFile() || hint.size>maxEnvBytes) return {};
    descriptor=openSync(file,'r');
    const verified=fstatSync(descriptor);
    if(!verified.isFile() || verified.size>maxEnvBytes || verified.dev!==hint.dev || verified.ino!==hint.ino) return {};
    const data=Buffer.alloc(maxEnvBytes+1);
    const length=readSync(descriptor,data,0,data.length,0);
    if(length>maxEnvBytes) return {};
    const source=data.subarray(0,length).toString('utf8').replace(/^\uFEFF/u,'');
    return typeof util.parseEnv==='function'?util.parseEnv(source):parseSimpleEnv(source);
  } catch {
    return {};
  } finally {
    if(descriptor!==undefined) closeSync(descriptor);
  }
}

function candidateValue(env,names) {
  if(!env) return '';
  for(const name of names) {
    const key=Object.hasOwn(env,name)?safeValue(env[name]):'';
    if(key) return key;
  }
  return '';
}

function resolvedSettings(saved,{root=process.cwd(),env=process.env}={}) {
  const dotEnv=projectEnvironment(root);
  const settings={};
  const sources={};
  for(const item of keyed) {
    const id=item.id;
    const names=[...item.env.map(name=>'WWS_'+name),...item.env];
    const local=saved && Object.hasOwn(saved,id)?safeValue(saved[id]):'';
    const inherited=candidateValue(env,names);
    const project=candidateValue(dotEnv,names);
    if(local) {
      settings[id]=local;
      sources[id]='saved';
    } else if(inherited) {
      settings[id]=inherited;
      sources[id]='environment';
    } else if(project) {
      settings[id]=project;
      sources[id]='project-env';
    } else {
      sources[id]='none';
    }
  }
  for(const flag of providerPermissionFlags) settings[flag]=saved?.[flag]===true;
  for(const [provider,flag] of [['gemini','WWS_GEMINI_FREE_TIER'],['groq','WWS_GROQ_FREE_TIER']]) {
    settings[provider+'FreeTier']=(env[flag]?.trim()??dotEnv[flag]?.trim())==='1';
  }
  return {settings,sources};
}

export function mergeProviderSettings(saved={},options) {
  return resolvedSettings(saved,options).settings;
}

export function providerSettingsStatus(saved={},options) {
  const {settings,sources}=resolvedSettings(saved,options);
  const configured=Object.fromEntries(credentialKeys.map(id=>[id,Boolean(settings[id])]));
  return {configured,sources,freesoundCommercial:settings.freesoundCommercial,jamendoCommercial:settings.jamendoCommercial,
    geminiFreeTier:settings.geminiFreeTier,groqFreeTier:settings.groqFreeTier};
}

async function checkProvider(item,settings,fetchImpl) {
  const report=(status,detail,httpStatus)=>({id:item.id,status,detail,...(httpStatus?{httpStatus}:{})});
  if(item.local) return report('ready','Available on this computer.');
  const key=item.env?safeValue(settings[item.id]):'';
  if(item.permission && key && settings[item.permission]!==true) {
    return report('permission-needed','Confirm the provider has authorized commercial API use before testing this key.');
  }
  if(item.env && !key && !item.withoutKey) return report('key-needed','Optional key has not been configured.');
  if(item.id==='pollinations' && key && !key.startsWith('sk_')) {
    return report('invalid','Generation needs a scoped Pollinations secret key.');
  }
  const test=(!key && item.withoutKey?item.withoutKey:item.check)(key);
  try {
    const response=await fetchImpl(test.endpoint,{
      method:'GET',
      headers:{Accept:test.format==='xml'?'application/atom+xml, text/xml, */*':'application/json','User-Agent':studioAgent,...test.headers},
      redirect:key?'error':'follow',
      signal:AbortSignal.timeout(test.timeoutMs??6000),
    });
    if(response.status===429) return report('limited','Provider rate limit reached.',429);
    if(response.status===402) return report('permission-needed','Provider requires a billing or access change. No purchase was made.',402);
    if(key && [401,403].includes(response.status)) {
      return report('invalid','Provider refused the configured credential or scope.',response.status);
    }
    if(!response.ok) return report('unavailable','Provider endpoint did not return a successful response.',response.status);
    const payload=await (test.format==='xml'?response.text():response.json());
    if(!test.valid(payload)) return report('unavailable','Provider returned an unexpected response shape.',response.status);
    if(item.withoutKey && !key) {
      return report('key-needed','Public model catalog responded. Generation needs a scoped key.',response.status);
    }
    return report(key?'connected':'ready',key?'Read-only check passed. Usage plans and content rights are checked separately.':'Read-only catalog check passed.',response.status);
  } catch {
    // Background probe: network/timeout failures (archive.org included) are
    // swallowed into a quiet 'unavailable' report — never thrown at the user.
    return report('unavailable','The endpoint is temporarily unreachable or returned non-catalog content.');
  }
}

export async function testProviderHealth(settings={}, {fetchImpl=globalThis.fetch}={}) {
  const providers=await Promise.all(catalog.map(item=>checkProvider(item,settings,fetchImpl)));
  return {checkedAt:new Date().toISOString(),providers};
}
