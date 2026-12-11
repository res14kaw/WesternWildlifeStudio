import assert from 'node:assert/strict';
import test from 'node:test';
import {requestedLocation} from '../src/lib/geography.mjs';
import {parsePrompt,resolvePrompt,seoFor,verifiedSubject} from '../src/lib/wildlife.mjs';
import {refineBrief} from '../src/lib/prompt-providers.mjs';
import {explicitlyRequestsAnimalRecording,inferProductionMode,isMissingSource,productionChoice,requestedProductionMode,requiresSynchronizedWildlife,requiresWildlifeSubjectAudio,sourceMatchError} from '../src/lib/production-mode.mjs';
import {needsWildlifeReprepare,parseOpenIntent} from '../src/lib/universal-intent.mjs';
import {maximumVideoBriefLength,normalizeVideoBrief} from '../src/lib/video-brief.mjs';

test('novel subjects can use animation without mislabeling an explicitly authentic request',()=>{
  assert.equal(productionChoice('A train crossing a glass bridge in the clouds'), 'auto');
  assert.equal(productionChoice('Show how to fold a paper airplane'), 'illustrated');
  assert.equal(productionChoice('I want genuine gorilla calls', 'illustrated'), 'recorded');
  assert.equal(productionChoice('An original animated video of lantern trains'), 'illustrated');
  assert.equal(isMissingSource(sourceMatchError('No matching photo')), true);
  assert.equal(isMissingSource(new Error('Folder access denied')), false);
  const project=parsePrompt('Show how to fold a paper airplane in a 30-second Short');
  assert.equal(project.subject,'How to Fold a Paper Airplane');
  assert.equal(project.durationSeconds,30);
});

test('wildlife ambient and arbitrary narrated briefs route to their own modes',()=>{
  for(const prompt of [
    'Bald eagle field recording Short','bioluminescent deep sea creatures ambient short',
    'gentle ocean waves at dusk','rain and thunder for deep sleep',
    'Bald eagle sounds without narration','A red fox field recording documentary',
  ]) assert.equal(parseOpenIntent(prompt).productionMode,'wildlife_youtube',prompt);
  for(const prompt of [
    'funny babies laughing','tell a story about an owl in a forest','Why wolves howl',
    'explain why moon phases change','comedy sketch in a coffee shop on a rainy day',
    'A video short with Philadelphia Eagles football','paper airplane','retirement party recap',
    'Top ten eagles','A documentary on grizzly bears','Tell a story with narration about a wolf',
    'Peregrine falcon versus a race car','a full-length narrated scene in a campground',
    'Five facts about bald eagles','How red foxes hunt','a documentary on the sounds eagles use to communicate',
  ]) assert.equal(parseOpenIntent(prompt).productionMode,'universal_studio',prompt);
  const uncommon=parseOpenIntent('Pinyon jay sounds');
  assert.equal(inferProductionMode({...uncommon,species:{scientific:'Gymnorhinus cyanocephalus'}}),'wildlife_youtube');
  assert.equal(requestedProductionMode(),'auto');
  assert.throws(()=>requestedProductionMode('publish'),/Choose Auto/);
  assert.throws(()=>parseOpenIntent('Funny babies laughing','publish'),/Short or Full video/);
});

test('animal field videos resolve their species and require verified animal audio',async()=>{
  for(const prompt of [
    'Create a 42-second Coyote Short in California.',
    'A coyote yipping in California',
    'A coyote howls in California',
    'A coyote with synchronized sounds',
  ]) {
    const intent=parseOpenIntent(prompt);
    assert.equal(intent.productionMode,'wildlife_youtube',prompt);
    assert.equal(intent.primarySubject.toLowerCase(),'coyote',prompt);
    const wildlife=await resolvePrompt(prompt);
    assert.equal(wildlife.species.scientific,'Canis latrans',prompt);
    assert.equal(wildlife.durationSeconds,42,prompt);
    assert.equal(requiresWildlifeSubjectAudio(wildlife,'auto'),true,prompt);
  }
  const owl=await resolvePrompt('Great Horned Owl calling');
  assert.equal(owl.species.scientific,'Bubo virginianus');
  assert.equal(requiresWildlifeSubjectAudio(owl,'auto'),true);
  const gorilla=parseOpenIntent('Gorilla vocalizations');
  assert.equal(gorilla.productionMode,'wildlife_youtube');
  assert.equal(gorilla.primarySubject,'Gorilla');
  assert.equal(requiresWildlifeSubjectAudio(gorilla,'auto'),true);
  const ambience=parseOpenIntent('Gentle ocean waves at dusk');
  assert.equal(requiresWildlifeSubjectAudio(ambience,'auto'),false);
  for(const prompt of ['Why wolves howl','A cartoon coyote howling','Coyote with no calls']) {
    assert.equal(parseOpenIntent(prompt).productionMode,'universal_studio',prompt);
  }
  const narrated='A narrated coyote documentary with authentic coyote howls';
  assert.equal(parseOpenIntent(narrated).productionMode,'universal_studio');
  assert.equal(explicitlyRequestsAnimalRecording(narrated,'coyote'),true);
  assert.equal(parseOpenIntent('A 12-minute coyote documentary with real howls').productionMode,'wildlife_youtube');
  assert.equal(parseOpenIntent('Coyote yips','auto','universal_studio').productionMode,'universal_studio');
});

test('same-take wildlife instructions retain the animal, scope and requested runtime',()=>{
  for(const prompt of [
    'A coyote video with synchronized animal sounds in California',
    'Create a 42-second Coyote Short in California with synchronized animal calls.',
    'A 42-second Coyote Short in California with the matching actual call',
    'A coyote video in California with the audio captured with the footage',
  ]) {
    const open=parseOpenIntent(prompt);
    assert.equal(open.primarySubject.toLowerCase(),'coyote',prompt);
    assert.equal(open.productionMode,'wildlife_youtube',prompt);
    assert.equal(open.location.label,'California',prompt);
    const wildlife=parsePrompt(prompt);
    assert.equal(wildlife.species.scientific,'Canis latrans',prompt);
    assert.equal(wildlife.durationSeconds,42,prompt);
    assert.equal(productionChoice(prompt),'recorded',prompt);
    assert.equal(requiresSynchronizedWildlife(prompt,open.primarySubject),true,prompt);
  }
  for(const prompt of ['Show a coyote','Coyote with field calls','Coyote clip without animal sounds',
    'Paper airplane with synchronized audio','A cartoon coyote with synchronized animal sounds']) {
    assert.equal(requiresSynchronizedWildlife(prompt),false,prompt);
  }
  assert.equal(productionChoice('A cartoon coyote with synchronized animal sounds'),'illustrated');
  assert.equal(parseOpenIntent('A raccoon video with synchronized animal sounds').primarySubject,'raccoon');
});

test('only unexported wildlife drafts with obsolete preparation require rebuilding',()=>{
  const original={prompt:'Create a 42-second Coyote Short in California.',formatChoice:'auto',modeChoice:'auto',
    sourceMode:'auto',productionMode:'universal_studio',assets:{generatedPlan:{scenes:[{}]}}};
  assert.equal(needsWildlifeReprepare(original),true);
  assert.equal(needsWildlifeReprepare({...original,assets:null}),false);
  assert.equal(needsWildlifeReprepare({...original,sourceMode:'illustrated'}),false);
  assert.equal(needsWildlifeReprepare({...original,modeChoice:'universal_studio'}),false);
  assert.equal(needsWildlifeReprepare({...original,export:{sha256:'saved'}}),false);
  assert.equal(needsWildlifeReprepare({...original,youtubeUpload:{receipt:{videoId:'published'}}}),false);
  const wildlife={...original,prompt:'A coyote video with synchronized animal sounds',productionMode:'wildlife_youtube'};
  assert.equal(needsWildlifeReprepare(wildlife),true);
  assert.equal(needsWildlifeReprepare({...wildlife,requiresSynchronizedWildlife:true}),false);
});

test('resolution and frame rate are output descriptors rather than parts of the subject',()=>{
  const project=parseOpenIntent('Make a 30-second Short about an opening chess trap at 1080 x 1920 and 60fps');
  assert.equal(project.durationSeconds,30);
  assert.equal(project.productionMode,'universal_studio');
  assert.doesNotMatch(project.subject,/1080|1920|60fps/i);
  assert.match(project.subject,/opening chess trap/i);
});

test('Male Deer and the original life-of prompt search for the animal and route to narration',()=>{
  const bare=parseOpenIntent('Male Deer');
  assert.equal(bare.productionMode,'universal_studio');
  assert.equal(bare.primarySubject,'Male Deer');
  const failedPrompt=parseOpenIntent('make a video on the life a male deer','long');
  assert.equal(failedPrompt.productionMode,'universal_studio');
  assert.equal(failedPrompt.primarySubject,'male deer');
  assert.equal(failedPrompt.durationSeconds,900);
  assert.ok(failedPrompt.visualQueries.includes('male deer'));
  assert.equal(parseOpenIntent('Male deer field recording Short').productionMode,'wildlife_youtube');
});

test('universal topics use adaptive runtimes and preserve deliberate field-recording routes',()=>{
  const cloud=parseOpenIntent('How clouds come together');
  assert.deepEqual([cloud.productionMode,cloud.format,cloud.durationSeconds,cloud.style],['universal_studio','long',120,'explanatory']);
  assert.equal(cloud.frameRate,30);
  const brief=parseOpenIntent('A 2-minute historical brief on President John F. Kennedy');
  assert.equal(brief.primarySubject,'President John F. Kennedy');
  assert.deepEqual([brief.format,brief.durationSeconds,brief.style],['long',120,'archival']);
  const documentary=parseOpenIntent('Fifteen-minute brief on President John F. Kennedy');
  assert.equal(documentary.durationSeconds,900);
  assert.equal(parseOpenIntent('15-minute documentary on JFK at 1080p60').frameRate,60);
  const vertical=parseOpenIntent('Make a sixty-second TikTok about dogs, cats, and mice');
  assert.deepEqual([vertical.productionMode,vertical.format,vertical.durationSeconds],['universal_studio','short',60]);
  assert.equal(vertical.frameRate,60);
  const field=parseOpenIntent('A coyote field recording','short');
  assert.deepEqual([field.productionMode,field.format,field.durationSeconds],['wildlife_youtube','short',42]);
  assert.throws(()=>parseOpenIntent('A 4-minute vertical history of railroads'),/3 minutes/);
  assert.throws(()=>parseOpenIntent('One hour about the history of train stations'),/40 minutes/);
});

test('dynamic species keep geographic and biological words intact',async(t)=>{
  const realFetch=globalThis.fetch;
  const lookups=[];
  const taxa=new Map([
    ['virginia rail',['Virginia Rail','Rallus limicola','Aves']],
    ['california sea lion',['California Sea Lion','Zalophus californianus','Mammalia']],
    ['new mexico whiptail',['New Mexico Whiptail','Aspidoscelis neomexicanus','Reptilia']],
    ['long eared owl',['Long-eared Owl','Asio otus','Aves']],
    ['short eared owl',['Short-eared Owl','Asio flammeus','Aves']],
    ['singing cisticola',['Singing Cisticola','Cisticola cantans','Aves']],
    ['eastern hercules beetle',['Eastern Hercules Beetle','Dynastes tityus','Insecta']],
  ]);
  globalThis.fetch=async(input)=>{
    const url=new URL(input);
    assert.equal(url.origin+url.pathname,'https://api.inaturalist.org/v1/taxa/autocomplete');
    const query=url.searchParams.get('q');
    lookups.push(query);
    const taxon=taxa.get(query);
    return Response.json({results:taxon?[{id:[...taxa.keys()].indexOf(query)+1,rank:'species',is_active:true,
      preferred_common_name:taxon[0],name:taxon[1],matched_term:taxon[0],iconic_taxon_name:taxon[2]}]:[]});
  };
  t.after(()=>{globalThis.fetch=realFetch;});

  for (const [prompt,scientific] of [
    ['make a Virginia rail short','Rallus limicola'],
    ['California sea lion video short','Zalophus californianus'],
    ['make a New Mexico whiptail short','Aspidoscelis neomexicanus'],
    ['long-eared owl','Asio otus'],
    ['short-eared owl','Asio flammeus'],
    ['singing cisticola short','Cisticola cantans'],
    ['Eastern Hercules beetle short in Costa Rica','Dynastes tityus'],
  ]) {
    await t.test(prompt,async()=>{
      const project=await resolvePrompt(prompt);
      assert.equal(project.species.scientific,scientific);
      assert.equal(project.format,'short');
      assert.equal(project.durationSeconds,42);
      if (prompt.endsWith('Costa Rica')) assert.equal(project.location.label,'Costa Rica');
      else assert.equal(project.location.requested,false,'species names are not requested locations');
    });
  }
  assert.ok(lookups.includes('singing cisticola'));
  assert.ok(!lookups.includes('cisticola'),'prefer the intact common name before a stripped query');

  await t.test('same geographic word in species and location',async()=>{
    for (const prompt of ['Virginia rail short in Virginia','Virginia rail Virginia short']) {
      const project=await resolvePrompt(prompt);
      assert.equal(project.species.scientific,'Rallus limicola');
      assert.equal(project.location.label,'Virginia');
      assert.equal(project.location.requested,true);
    }
    const project=await resolvePrompt('Virginia rail short in Ohio');
    assert.equal(project.species.scientific,'Rallus limicola');
    assert.equal(project.location.label,'Ohio');
  });
});

test('local supported prompts and enhancement preserve the brief',async()=>{
  const hummingbird=parsePrompt('make a humming bird video short based in ohio');
  assert.equal(hummingbird.species.scientific,'Archilochus colubris');
  assert.equal(hummingbird.location.label,'Ohio');
  assert.equal(parsePrompt('15 min relaxing grizzly bear sounds in montana').durationSeconds,900);
  assert.equal(parsePrompt('red fox snow video').season,'winter');
  const genericHummingbird=parsePrompt('hummingbird short');
  assert.notEqual(genericHummingbird.species?.scientific,'Archilochus colubris',
    'a worldwide generic hummingbird request must not silently select one species');
  assert.equal(genericHummingbird.subject,'Hummingbird');
  const refined=await refineBrief('red fox short in Ohio',{});
  const project=parsePrompt(refined.prompt);
  assert.equal(project.species.scientific,'Vulpes vulpes');
  assert.equal(project.location.label,'Ohio');
  assert.equal(project.durationSeconds,42);
  assert.equal(project.vibe,'fast-fact');
});

test('detailed briefs keep whitespace, quotations and late directives in intake and refinement',async()=>{
  const brief='Make a 20-minute cartoon about a lighthouse.\n\nCast: Élodie wears a green coat.\n'+
    'Use warm light for the lantern. '.repeat(30)+'\nAt 15:00, fade before “The end”.';
  assert.equal(normalizeVideoBrief('  '+brief+'  '),brief);
  assert.equal(parseOpenIntent(brief).prompt,brief);
  assert.deepEqual(await refineBrief(brief,{},'gemini'),{prompt:brief,provider:'local',preserved:true});
  assert.throws(()=>normalizeVideoBrief('a'.repeat(maximumVideoBriefLength+1)),/6,000 characters/);
});

test('Gemini recognizes command verbs and reports validated fallback reasons',async t=>{
  const original=globalThis.fetch;
  const prompt='Make a 42-second Coyote Short in California';
  const calls=[];
  t.after(()=>{globalThis.fetch=original;});
  const reply=text=>Response.json({candidates:[{content:{parts:[{text}]}}]});
  globalThis.fetch=async input=>{calls.push(new URL(input).hostname);return reply('Create a 42-second Coyote Short in California');};
  assert.equal((await refineBrief(prompt,{gemini:'fixture-key',geminiFreeTier:false},'gemini')).fallback[0].code,'free-tier-unconfirmed');
  assert.equal((await refineBrief(prompt,{gemini:'fixture-key',geminiFreeTier:true},'gemini')).provider,'gemini');
  globalThis.fetch=async input=>{calls.push(new URL(input).hostname);return reply('Create a 42-second Gray Wolf Short in California');};
  const rejected=await refineBrief(prompt,{gemini:'fixture-key',geminiFreeTier:true,openAI:'must-not-call'},'gemini');
  assert.equal(rejected.provider,'local');
  assert.equal(rejected.fallback[0].code,'intent-changed');
  globalThis.fetch=async input=>{calls.push(new URL(input).hostname);return Response.json({error:{message:'private-provider-detail'}},{status:429});};
  const limited=await refineBrief(prompt,{gemini:'fixture-key',geminiFreeTier:true,openAI:'must-not-call'},'gemini');
  assert.equal(limited.fallback[0].httpStatus,429);
  assert.ok(!JSON.stringify(limited).includes('private-provider-detail'));
  assert.ok(calls.every(host=>host==='generativelanguage.googleapis.com'));
});

test('approved picture evidence controls light-emission wording',()=>{
  const project=parsePrompt('bioluminescent deep sea creatures ambient short');
  assert.equal(verifiedSubject(project,{photos:[{visualMatch:'related-scene'}]}),'Deep Sea Creatures');
  assert.equal(verifiedSubject(project,{clips:[{visualMatch:'documented-light-emission'}]}),
    'Bioluminescent Deep Sea Creatures');
  assert.equal(project.subject,'Bioluminescent Deep Sea Creatures','keep the original search intent');
});

test('explicit zero duration is rejected instead of replaced with a default',()=>{
  for (const prompt of ['red fox 0 minutes','red fox 0 min','red fox 0 seconds','red fox 0:00']) {
    assert.throws(()=>parsePrompt(prompt),/duration/);
  }
});

test('the program runtime excludes act lengths, timed fades and hold directions',()=>{
  const brief=[
    '20-min wholesome 2D kids cartoon: "Clue Crew & Barnaby: Whispering Treehouse." Retro style.',
    'Cast: Leo (yellow slicker), Maya (glasses, purple beanie), Toby (green hoodie), Barnaby (Saint Bernard puppy, blue bandana).',
    'Orange/teal Wonder Wagon. Four 5-min acts w/ 3s black ad fades at 5:00, 10:00, 15:00.',
    '0-1:30 theme song. 1:30-5:00 treehouse glows green. 5-10:00 find glow-sticks, wire, prints.',
    '10-15:00 sheet ghost chase, net trap. 15-20:00 unmask Mr. Higgins, eat Barnaby Biscuits. Original IP',
  ].join(' ');
  const project=parseOpenIntent(brief);
  assert.equal(project.prompt,brief);
  assert.equal(project.subject,'Clue Crew & Barnaby: Whispering Treehouse');
  assert.equal(project.productionMode,'universal_studio');
  assert.equal(project.durationSeconds,1200);
  assert.equal(parseOpenIntent('Create a cartoon for 1 minute and 30 seconds. Hold for 5 seconds before the final cut.').durationSeconds,90);
});

test('the guided format choice controls defaults, chapters and duration validation',async()=>{
  const full=await resolvePrompt('Coyote', 'long');
  assert.equal(full.format,'long');
  assert.equal(full.durationSeconds,900);
  assert.ok(full.chapters.length>=3);
  assert.match(full.title,/Listen for the/);
  const short=await resolvePrompt('Cinematic Coyote', 'short');
  assert.equal(short.format,'short');
  assert.equal(short.durationSeconds,42);
  assert.ok(short.chapters.length>=3);
  assert.equal(short.chapters[0].seconds,0);
  assert.throws(()=>parsePrompt('Coyote for 15 minutes','short'),/30 to 58 seconds/);
  assert.throws(()=>parsePrompt('Coyote for 42 seconds','long'),/8 to 20 minutes/);
  assert.throws(()=>parsePrompt('Coyote','vertical'),/Choose From prompt/);
});

test('a custom title and opener preserve the generated description and its credits',()=>{
  const project=parsePrompt('Coyote');
  const assets={photos:[{credit:'Photo author',license:'CC BY 4.0',source:'https://example.com/coyote-photo'}]};
  const base=seoFor(project,assets);
  const custom=seoFor({...project,metadataEdits:{title:'Coyote field notes',intro:'Listen for the pause.'}},assets);
  assert.equal(custom.title,'Coyote field notes');
  assert.equal(custom.description,'Listen for the pause.\n\n'+base.description);
  assert.match(custom.description,/Source credits\n.*\nPhoto author/);
  assert.deepEqual(custom.tags,base.tags);
});

test('plain eagle and open bird briefs get accurate species labels instead of generic soundscapes',async()=>{
  const eagle=await resolvePrompt('A video short with eagles.');
  assert.equal(eagle.species.scientific,'Haliaeetus leucocephalus');
  assert.equal(eagle.subject,'Bald Eagle');
  const choice=await resolvePrompt('make a short of the bird of your choice');
  assert.equal(choice.species.scientific,'Buteo jamaicensis');
  const baby=parsePrompt('make a short of cooing human babies');
  assert.equal(baby.kind,'topic');
  const recorded={label:'Infant gabbling',audioRole:'featured',credit:'Recordist',license:'Public domain',source:'https://example.com/recording'};
  const seo=seoFor(baby,{photos:[],ambience:recorded});
  assert.match(seo.title,/Listen for the Coo/);
  assert.match(seo.description,/Featured sound\nRecordist/);
  assert.doesNotMatch(seo.description,/Ambience\nRecordist/);
});

test('location extraction distinguishes seasons and animal names',()=>{
  assert.equal(requestedLocation('Virginia rail short'),null);
  assert.equal(requestedLocation('California sea lion'),null);
  assert.equal(requestedLocation('New Mexico whiptail short'),null);
  assert.equal(requestedLocation('red fox in winter in Canada').label,'Canada');
  assert.equal(requestedLocation('red fox in Ohio in winter').label,'Ohio');
  assert.equal(requestedLocation('red fox Ohio short').label,'Ohio');
});
