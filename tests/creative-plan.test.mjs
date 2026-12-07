import assert from 'node:assert/strict';
import test from 'node:test';
import {directedNarrationCuts,planNarrationTimeline} from '../src/lib/broadcast-timing.mjs';
import {createCreativePlan} from '../src/lib/creative-plan.mjs';
import {illustrationArtwork} from '../src/lib/local-illustration.mjs';
import {parsePrompt} from '../src/lib/wildlife.mjs';
import {parseOpenIntent} from '../src/lib/universal-intent.mjs';

const airplane = parsePrompt('Make a short about how to fold a paper airplane');
const lantern = parsePrompt('Make an imaginary short of a lantern train crossing a glass bridge in the clouds');

const treehouseBrief='20-min wholesome 2D kids cartoon: "Clue Crew & Barnaby: Whispering Treehouse." Retro style. '+
  'Cast: Leo (yellow slicker), Maya (glasses, purple beanie), Toby (green hoodie), Barnaby (Saint Bernard puppy, blue bandana). '+
  'Orange/teal Wonder Wagon. Four 5-min acts w/ 3s black ad fades at 5:00, 10:00, 15:00. 0-1:30 theme song. '+
  '1:30-5:00 treehouse glows green. 5-10:00 find glow-sticks, wire, prints. 10-15:00 sheet ghost chase, net trap. '+
  '15-20:00 unmask Mr. Higgins, eat Barnaby Biscuits. Original IP';

test('the reported 20-minute cartoon retains all authored acts, cast and story events',async()=>{
  const project={prompt:treehouseBrief,format:'long',durationSeconds:1200,productionMode:'universal_studio'};
  const plan=await createCreativePlan(project,{fetchImpl:()=>{
    throw new Error('A supplied timed story should not require a provider to replan its structure.');
  }});
  assert.equal(treehouseBrief.length,495);
  assert.equal(plan.title,'Clue Crew & Barnaby: Whispering Treehouse');
  assert.equal(plan.fictional,true);
  assert.deepEqual(plan.chapters.map(({startSeconds,durationSeconds})=>[startSeconds,durationSeconds]),
    [[0,300],[300,300],[600,300],[900,300]]);
  assert.deepEqual(plan.storyBrief.cast.map(({name,description})=>[name,description]),[
    ['Leo','yellow slicker'],['Maya','glasses, purple beanie'],['Toby','green hoodie'],['Barnaby','Saint Bernard puppy, blue bandana'],
  ]);
  assert.equal(plan.storyBrief.vehicle,'Orange/teal Wonder Wagon');
  assert.equal(plan.storyBrief.artStyle,'Retro');
  const slots=planNarrationTimeline(project,plan.scenes,60,null,plan.pacing).slots;
  assert.equal(slots.at(-1).endFrame,1200*60);
  assert.ok(plan.scenes.every(scene=>scene.durationSeconds<=8));
  for(const [index,scene] of plan.scenes.entries()) {
    const time=slots[index].startFrame/60;
    const segment=plan.storyBrief.segments.find(({startSeconds,endSeconds})=>time>=startSeconds&&time<endSeconds);
    assert.equal(scene.visual,segment.direction);
    assert.equal(scene.openingMusic,time<90);
    if(scene.openingMusic) assert.equal(scene.narrationText,'');
  }
  const finalDirection=plan.storyBrief.segments.at(-1).direction;
  assert.equal(finalDirection,'unmask Mr. Higgins, eat Barnaby Biscuits');
  const art=illustrationArtwork({...project,generatedPlan:plan},plan.scenes[0]);
  for(const color of ['#f1c34c','#9b71b7','#5e8863','#4e85bd','#db7f4e','#398c83']) assert.ok(art.svg.includes(color));
  assert.match(art.svg,/Clue Crew &amp; Barnaby/);
});

test('structured model input receives quoted, multiline briefs in full and reports rejected storyboards',async()=>{
  const prompt='Make a fictional animated story about a cat.\n'+
    'Detailed direction. '.repeat(34)+'\nFirst show a silver lantern. Then roll the stone. Finally reveal a compass.';
  const project={prompt,subject:'A Cat Adventure',format:'long',durationSeconds:60,productionMode:'universal_studio'};
  let sent;
  const plan=await createCreativePlan(project,{useResearch:false,fetchImpl:async(_url,request)=>{
    const body=JSON.parse(request.body);
    sent=JSON.parse(body.messages[1].content).brief;
    const scenes=[
      {heading:'Cat',caption:'The cat sleeps all morning.',visual:'Cat on a blue blanket',kind:'opening'},
      {heading:'Glass',caption:'A glass tips over.',visual:'Glass on a table',kind:'scene'},
      {heading:'Done',caption:'The cat leaves the room.',visual:'Cat in an empty hallway',kind:'summary'},
    ];
    return Response.json({message:{content:JSON.stringify({title:'Cat Adventure',style:'cinematic',scenes})}});
  }});
  assert.equal(sent,prompt);
  assert.ok(prompt.length>600);
  assert.ok(plan.scenes.some(scene=>/reveal a compass/i.test(scene.narrationText)));
  assert.equal(plan.planningFallback[0].code,'storyboard-rejected');
});

function originalBeats(plan) {
  const groups=Map.groupBy(plan.scenes,scene=>scene.sourceSceneIndex);
  return [...groups.values()].map(scenes=>({
    ...scenes[0], caption:scenes.map(scene=>scene.narrationText).filter(Boolean).join(' '),
  }));
}

test('the real deer project has sourced narration and deer search queries',async()=>{
  const project={...parseOpenIntent('Male Deer'),requiresSubjectVisuals:true};
  const plan=await createCreativePlan(project,{fetchImpl:()=>{
    throw new Error('The deer guide should use its grounded local storyboard.');
  }});
  assert.equal(plan.title,'Life of a Male Deer');
  assert.equal(plan.fictional,false);
  assert.equal(plan.scenes.reduce((sum,scene)=>sum+scene.durationSeconds,0),42);
  assert.ok(plan.scenes.filter(scene=>scene.narrationText).length>=9);
  assert.ok(plan.scenes.every(scene=>scene.imageFallbackQueries.some(query=>/deer/i.test(query))));
  assert.ok(plan.references.some(reference=>reference.url.startsWith('https://www.nps.gov/')));
});

test('the standard paper plane tutorial keeps its paired caption and fold diagrams even if a model is enabled', async () => {
  let contactedProvider = false;
  const plan = await createCreativePlan(airplane, {
    geminiKey:'saved-key',
    useGemini:true,
    fetchImpl:async () => {
      contactedProvider = true;
      throw new Error('Should use the fixed tutorial');
    },
  });
  assert.equal(contactedProvider, false);
  assert.equal(plan.provider, 'local');
  assert.equal(plan.fictional, false);
  const beats=originalBeats(plan);
  assert.deepEqual(beats.map(scene => scene.heading), [
    'One sheet. Two matching wings.', 'Make a center crease', 'Fold the top corners in', 'Narrow the nose', 'Fold the body and wings', 'Test the glide',
  ]);
  assert.match(beats[1].caption, /short edge facing away/);
  assert.match(beats[1].visual, /unfolded sheet.+short edge facing away/);
  assert.match(beats[4].caption, /folds outside.+wing down on each side/);
});

test('16- and 24-second flight explainers leave real time to show each spoken point',async()=>{
  for(const seconds of [16,24]) {
    const project=parseOpenIntent(`Make a ${seconds}-second 1080p 30fps landscape explainer on how a paper airplane glides`);
    const plan=await createCreativePlan({...project,sourceMode:'illustrated'},{useOllama:false,useResearch:false});
    assert.equal(plan.sequenceStyle,'paper-glide');
    assert.equal(plan.pacing.mode,'action');
    assert.deepEqual(plan.scenes.map(scene=>scene.visualAction),seconds===16?['launch','lift','descent','landing']:
      ['launch','lift','descent','landing','payoff']);
    const fallback=planNarrationTimeline(project,plan.scenes,30,null,plan.pacing);
    assert.deepEqual(fallback.slots.map(({startFrame,endFrame})=>endFrame-startFrame),
      seconds===16?[96,129,99,156]:[105,165,123,162,165]);
    assert.ok(plan.scenes.every(scene=>scene.narrationText.split(/\s+/u).length<=scene.durationSeconds*3&&
      scene.sfxCue==='none'&&scene.transitionType==='cut'));
    assert.match(plan.scenes[0].visual,/simultaneous release.+split view/i);
    assert.match(plan.scenes[1].narrationText,/push air down/i);
    assert.match(plan.scenes.find(scene=>scene.visualAction==='landing').narrationText,/gentle.+toss.+watch|gentle.+toss.+see/i);
    if(seconds===24) assert.match(plan.scenes.at(-1).visual,/overhead.+release and landing marks/i);
  }
});

test('action cuts follow measured speech without dropping or extending frames',async()=>{
  const project=parseOpenIntent('Make a 24-second 1080p 30fps landscape explainer on how a paper airplane glides');
  const plan=await createCreativePlan(project,{useOllama:false,useResearch:false});
  const timings=[{voiceStartMs:150,voiceDurationMs:2500},{voiceStartMs:3000,voiceDurationMs:3800},
    {voiceStartMs:7100,voiceDurationMs:4140},{voiceStartMs:11400,voiceDurationMs:4000},{voiceStartMs:16000,voiceDurationMs:4300}];
  assert.deepEqual(directedNarrationCuts(project,plan,timings),[
    {startFrame:0,endFrame:86},{startFrame:86,endFrame:209},{startFrame:209,endFrame:338},{startFrame:338,endFrame:476},
    {startFrame:476,endFrame:720},
  ]);
  assert.throws(()=>directedNarrationCuts(project,plan,[{...timings[0],voiceDurationMs:3200},...timings.slice(1)]),/measured narration/i);
  assert.throws(()=>directedNarrationCuts(project,plan,[...timings.slice(0,-1),{...timings.at(-1),voiceDurationMs:13000}]),/measured narration/i);
});

test('the fallback preserves the actual premise and sequences supplied steps', async () => {
  const story = await createCreativePlan(lantern, {useOllama:false});
  assert.equal(story.fictional, true);
  assert.match(story.scenes[0].caption, /lantern train begins crossing a glass bridge in the clouds/i);
  assert.ok(originalBeats(story).slice(1).every(scene => /lantern train/i.test(scene.caption)));
  const alternate = parsePrompt('A 36 second original animated story about a lantern train crossing a glass bridge in the clouds');
  assert.equal((await createCreativePlan(alternate, {useOllama:false})).title, story.title);

  const instruction = parsePrompt('How to set up a study timer. First open the clock app. Next set twenty five minutes. Then start the timer.');
  const plan = await createCreativePlan(instruction, {useOllama:false});
  assert.deepEqual(originalBeats(plan).slice(1,-1).map(scene => scene.caption), [
    'Open the clock app', 'Set twenty five minutes', 'Start the timer',
  ]);
});

test('the installed Ollama provider returns a valid story without transmitting the Google key', async () => {
  const storyboard = {
    title:'Lantern Train', style:'cinematic',
    scenes:[
      {heading:'Departure', caption:'A lantern train leaves its station.', visual:'Train rolls away from the platform', kind:'opening'},
      {heading:'Bridge crossing', caption:'Clouds bend around the glass bridge.', visual:'Train crossing a glass bridge', kind:'scene'},
      {heading:'The last light', caption:'One lantern stays lit above the clouds.', visual:'An amber lantern lights the cloud bank', kind:'summary'},
    ],
  };
  const plan = await createCreativePlan(lantern, {geminiKey:'saved-key', fetchImpl:async (input, request) => {
    assert.equal(input, 'http://127.0.0.1:11434/api/chat');
    assert.equal('x-goog-api-key' in request.headers, false);
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'llama3.2:3b');
    assert.equal(body.stream, false);
    return Response.json({message:{content:JSON.stringify(storyboard)}});
  }});
  assert.equal(plan.provider, 'ollama');
  assert.deepEqual(originalBeats(plan).map(({heading,caption,visual,kind})=>({heading,caption,visual,kind})),storyboard.scenes);
});

test('a model direction beneath the bridge cannot replace the requested crossing', async () => {
  const storyboard = {
    title:'Lantern Train Crossing a Glass Bridge', style:'cinematic',
    scenes:[
      {heading:'Departure', caption:'A lantern train leaves its station.', visual:'Train rolls away from the platform', kind:'opening'},
      {heading:'Bridge crossing', caption:'The train passes beneath the glass bridge.', visual:'Train glides across the glass bridge', kind:'scene'},
      {heading:'The last light', caption:'One lantern stays lit above the clouds.', visual:'An amber lantern lights the cloud bank', kind:'summary'},
    ],
  };
  const plan = await createCreativePlan(lantern, {fetchImpl:async () =>
    Response.json({message:{content:JSON.stringify(storyboard)}})});
  assert.equal(plan.provider, 'local');
  const beats=originalBeats(plan);
  assert.equal(beats[2].heading, 'Across the span');
  assert.match(beats[2].caption, /crosses the middle of the bridge/);
  assert.match(beats[2].visual, /cross along the top/);
  storyboard.scenes[1] = {
    heading:'The Train Passes Below', caption:'The train glides across the glass bridge.',
    visual:'The train passes above the glass bridge.', kind:'scene',
  };
  const conflicting=await createCreativePlan(lantern, {fetchImpl:async () =>
    Response.json({message:{content:JSON.stringify(storyboard)}})});
  assert.equal(originalBeats(conflicting)[2].heading, 'Across the span');
});

test('microbeat plans cover the entire short and landscape timeline with a distinct opening and payoff',async()=>{
  for(const [prompt,duration] of [
    ['Make a 30-second Short explaining how a paper airplane glides at 1080p 60fps',30],
    ['Make a 58-second Short about funny babies laughing',58],
    ['Make a 10-minute documentary on how neighborhood libraries welcome new readers',600],
    ['Make a 20-minute original story about an owl that finds a bell in a forest',1200],
  ]){
    const project=parsePrompt(prompt);
    const plan=await createCreativePlan(project,{useOllama:false,useResearch:false});
    assert.equal(plan.scenes.reduce((sum,scene)=>sum+scene.durationSeconds,0),duration);
    assert.equal(plan.scenes[0].beatType,'hook');
    assert.equal(plan.scenes.at(-1).beatType,'outro');
    assert.match(plan.scenes[0].narrationText,/\p{L}/u);
    assert.equal(new Set(plan.scenes.map(scene=>scene.sceneId)).size,plan.scenes.length);
    assert.ok(plan.scenes.some(scene=>scene.beatType==='climax'));
    assert.ok(new Set(plan.scenes.map(scene=>scene.cameraMotion)).size>1);
    for(const scene of plan.scenes){
      assert.ok(scene.durationSeconds>=4&&scene.durationSeconds<=6);
      assert.ok(scene.videoSearchQueries.length>=2&&scene.imageFallbackQueries.length>=2);
      assert.equal(scene.narrationText,scene.caption);
      for(const field of ['cameraMotion','transitionType','sfxCue','musicMood']){
        assert.equal(typeof scene[field],'string');
      }
    }
    if(duration>=600){
      assert.ok(plan.scenes.some(scene=>scene.narrationText===''),'the editor preserves deliberate visual beats');
    }
    if(prompt.includes('airplane')){
      assert.match(plan.scenes[0].visual,/release.+loose flat sheet.+folded paper plane/i);
      assert.match(plan.scenes.find(scene=>scene.heading==='Lift and weight').visual,/opposing lift and weight arrows/i);
      assert.doesNotMatch(plan.scenes.at(-1).visual,/folding|center crease/i);
    }
  }
});

test('the researched cloud and JFK briefs preserve distinct factual spokes and frame-ready chapter metadata',async()=>{
  for(const [prompt,genre,chapterCount,voiceFact,reference] of [
    ['How clouds come together','science',4,/pressure around it falls|reaches saturation/,/noaa.gov/],
    ['A 2-minute historical brief on President John F. Kennedy','history',5,/missile sites|naval quarantine/,/jfklibrary.org/],
  ]) {
    const project=parseOpenIntent(prompt);
    const plan=await createCreativePlan(project,{useOllama:false,useResearch:false});
    assert.equal(plan.genre,genre);
    assert.equal(plan.chapters.length,chapterCount);
    assert.equal(plan.chapters.reduce((sum,chapter)=>sum+chapter.durationSeconds,0),120);
    assert.equal(plan.scenes.reduce((sum,scene)=>sum+scene.durationSeconds,0),120);
    assert.equal(new Set(plan.scenes.map(scene=>scene.exactVisualEntities[0])).size,plan.scenes.length);
    assert.ok(plan.scenes.every(scene=>scene.narrationText&&scene.chapterId&&scene.chapterTitle&&scene.cameraMove&&scene.transition&&
      scene.musicMood&&scene.mediaPreference&&scene.fallbackSearchTerms.length&&scene.durationSeconds>=4&&scene.durationSeconds<=6));
    const script=plan.scenes.map(scene=>scene.narrationText).join(' ');
    assert.match(script,voiceFact);
    assert.ok(plan.references.some(item=>reference.test(item.url)));
    const rotated=await createCreativePlan(project,{useOllama:false,useResearch:false,avoidThemes:[plan.theme.id]});
    assert.notEqual(rotated.theme.id,plan.theme.id);
  }
});

test('Wikipedia section facts extend a 15-minute historical storyboard without empty or repeated narrated beats',async()=>{
  const sections=['Early life','Senate','Election','Cabinet','Test Ban','Cuban missile crisis','Domestic policy','Apollo','Civil rights'];
  const extract=sections.map((title,chapterIndex)=>`== ${title} ==\n`+Array.from({length:23},(_,index)=>
    `The historical record contains entry ${chapterIndex+1}${String(index).padStart(2,'0')} for a chapter about American history and the Kennedy presidency.`).join(' ')).join('\n');
  const project=parseOpenIntent('A 15-minute brief on President John F. Kennedy');
  const plan=await createCreativePlan(project,{useOllama:false,researchFetch:async url=>{
    const request=new URL(url);
    assert.equal(request.hostname,'en.wikipedia.org');
    assert.equal(request.searchParams.get('exsectionformat'),'wiki');
    assert.equal(request.searchParams.get('titles'),'John F. Kennedy');
    return Response.json({query:{pages:[{title:'John F. Kennedy',pageid:123,lastrevid:567,extract}]}});
  }});
  assert.equal(plan.provider,'local-research');
  assert.equal(plan.scenes.length,155);
  assert.equal(plan.chapters.length,9);
  assert.equal(plan.scenes.reduce((sum,scene)=>sum+scene.durationSeconds,0),900);
  assert.equal(new Set(plan.scenes.map(scene=>scene.narrationText)).size,155);
  assert.ok(plan.scenes.every(scene=>scene.narrationText.trim()&&scene.durationSeconds>=4&&scene.durationSeconds<=6));
  assert.ok(plan.scenes.map(scene=>scene.narrationText).join(' ').split(/\s+/u).length>=2100);
  assert.ok(plan.references.some(item=>item.revisionUrl?.endsWith('oldid=567')&&item.license==='CC BY-SA 4.0'));
});

test('wildlife retains its existing scene plan and a supplied ranking preserves every entry',async()=>{
  const fox=parsePrompt('Red fox field recording Short');
  assert.equal(fox.productionMode,'wildlife_youtube');
  const field=await createCreativePlan(fox,{useOllama:false});
  assert.equal(field.scenes[0].sceneId,undefined);
  const list=parsePrompt('30-second Short of top ten birds, include: robin, loon, eagle, fox sparrow, rail, owl, hawk, falcon, crow, raven');
  const ranked=await createCreativePlan(list,{useOllama:false});
  const script=ranked.scenes.map(scene=>scene.narrationText).join(' ');
  for(const entry of ['robin','loon','eagle','fox sparrow','rail','owl','hawk','falcon','crow','raven']){
    assert.match(script,new RegExp(entry,'iu'));
  }
});

test('a learned transition applies to unassigned body cuts and keeps the hook hard-cut',async()=>{
  const plan=await createCreativePlan(airplane,{useOllama:false,transition:'cross-dissolve'});
  assert.equal(plan.scenes[0].transitionType,'cut');
  assert.ok(plan.scenes.filter(scene=>scene.beatType==='body').every(scene=>scene.transitionType==='cross-dissolve'));
  assert.equal(plan.scenes.find(scene=>scene.beatType==='climax').transitionType,'zoom-punch');
});

test('the grounded Moon guide explains appearance with illumination and orbit',async()=>{
  const project=parsePrompt('Make a 32-second short explaining why the Moon appears to change shape');
  const plan=await createCreativePlan(project,{fetchImpl:async()=>{
    throw new Error('A fixed guide has no need for a model request.');
  }});
  assert.equal(plan.provider,'local');
  assert.equal(plan.references[0].url,'https://science.nasa.gov/moon/moon-phases/');
  const script=plan.scenes.map(scene=>scene.narrationText).join(' ');
  assert.match(script,/Sunlight lights up the half facing the Sun/);
  assert.match(script,/orbits Earth, changing how much of its sunlit side we see/);
  assert.doesNotMatch(script,/Earth(?:'s|’s) shadow|eclipse/);
});

test('a declined provider output with false provenance falls back to local', async () => {
  const calls = [];
  const plan = await createCreativePlan(lantern, {geminiKey:'configured', useGemini:true, fetchImpl:async (input, request) => {
    calls.push(input);
    if (input.startsWith('https://')) {
      assert.equal(request.headers['x-goog-api-key'], 'configured');
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({
        title:'Lantern train', style:'cinematic', scenes:[
          {heading:'Start', caption:'Authentic footage of the lantern train', visual:'Train at the platform', kind:'opening'},
          {heading:'Bridge', caption:'A bridge across the clouds', visual:'Train on bridge', kind:'scene'},
          {heading:'End', caption:'The train vanishes', visual:'Train fades out', kind:'summary'},
        ],
      })}]}}]});
    }
    assert.equal('x-goog-api-key' in request.headers, false);
    return new Response(null, {status:503});
  }});
  assert.equal(calls.length, 2);
  assert.match(calls[0],/127\.0\.0\.1:11434/);
  assert.match(calls[1],/generativelanguage/);
  assert.equal(plan.provider, 'local');
  assert.equal(plan.fictional, true);
});

test('the 45-second jellyfish brief separates the midnight-zone range and a credited Crossota observation',async()=>{
  const project=parseOpenIntent('How deep-sea jellyfish hunt in the midnight zone for 45 seconds');
  assert.equal(project.location,null);
  assert.equal(project.productionMode,'universal_studio');
  assert.equal(project.format,'long');
  const plan=await createCreativePlan(project,{useResearch:false,useOllama:false});
  assert.equal(plan.scenes.length,10);
  assert.deepEqual(plan.scenes.map(scene=>scene.durationSeconds),[5,4,5,4,5,4,5,4,5,4]);
  assert.ok(plan.scenes.every(scene=>scene.exactVisualQuery&&scene.fallbackQuery&&scene.narrationText&&
    ['real_media','diagram'].includes(scene.visualMode)&&Object.hasOwn(scene,'calloutBadge')));
  const zone=plan.scenes.find(scene=>scene.narrationText.includes('one to four kilometers'));
  assert.equal(zone.visualMode,'diagram');
  assert.equal(zone.calloutBadge,null);
  const observation=plan.scenes.find(scene=>scene.calloutBadge);
  assert.match(observation.exactVisualQuery,/Crossota.*Enigma.*3700/i);
  assert.match(observation.calloutBadge.value,/3,700\s*m/);
  assert.equal(observation.calloutBadge.label,'NOAA · Enigma Seamount');
  assert.ok(plan.references.some(item=>item.url===observation.calloutBadge.sourceUrl));
  assert.doesNotMatch(plan.scenes.map(scene=>scene.narrationText).join(' '),/Atolla/i);
});

test('the default jellyfish explainer keeps all two minutes about deep-sea hunting',async()=>{
  const project=parseOpenIntent('How deep-sea jellyfish hunt in the midnight zone');
  const plan=await createCreativePlan(project,{useResearch:false,useOllama:false});
  assert.equal(plan.scenes.reduce((seconds,scene)=>seconds+scene.durationSeconds,0),120);
  assert.ok(plan.scenes.every(scene=>scene.narrationText));
  assert.match(plan.scenes.map(scene=>scene.narrationText).join(' '),/Atolla hunts as it moves/i);
  assert.ok(plan.references.some(reference=>reference.url==='https://www.mbari.org/animal/deep-sea-crown-jelly/'));
});

test('hosted model planning is local-first, zero-price, and skips unconfirmed Groq and Gemini projects',async()=>{
  const calls=[];
  const plan=await createCreativePlan(lantern,{providerSettings:{openRouter:'router-test',groq:'groq-test',gemini:'gemini-test',openAI:'must-not-call',groqFreeTier:false,geminiFreeTier:false},
    fetchImpl:async (input,request)=>{
      calls.push({input,headers:request.headers,body:JSON.parse(request.body),redirect:request.redirect});
      return new Response(null,{status:429});
    },
  });
  assert.equal(plan.provider,'local');
  assert.deepEqual(calls.map(({input})=>new URL(input).hostname),['127.0.0.1','openrouter.ai']);
  assert.equal(Object.hasOwn(calls[0].headers,'Authorization'),false);
  assert.equal(calls[1].headers.Authorization,'Bearer router-test');
  assert.equal(calls[1].body.model,'openrouter/free');
  assert.deepEqual(calls[1].body.provider.max_price,{prompt:0,completion:0,request:0});
  assert.equal(calls[1].redirect,'error');
});

test('opted-in free Groq and Gemini fallbacks each receive only their own credential',async()=>{
  const calls=[];
  const planned=await createCreativePlan(lantern,{useOllama:false,providerSettings:{groq:'fixture-groq',gemini:'fixture-gemini',
    groqFreeTier:true,geminiFreeTier:true},fetchImpl:async (input,request)=>{
    calls.push({input,headers:request.headers,body:JSON.parse(request.body)});
    return new Response(null,{status:429});
  }});
  assert.equal(planned.provider,'local');
  assert.deepEqual(calls.map(({input})=>new URL(input).hostname),['api.groq.com','generativelanguage.googleapis.com']);
  assert.equal(calls[0].headers.Authorization,'Bearer fixture-groq');
  assert.equal(calls[0].headers['x-goog-api-key'],undefined);
  assert.equal(calls[0].body.model,'openai/gpt-oss-20b');
  assert.equal(calls[1].headers.Authorization,undefined);
  assert.equal(calls[1].headers['x-goog-api-key'],'fixture-gemini');
  assert.doesNotMatch(JSON.stringify(calls.map(call=>call.body)),/fixture-(?:groq|gemini)/);
});
