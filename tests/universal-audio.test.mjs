import assert from 'node:assert/strict';
import test from 'node:test';
import {discoverUniversalAudio} from '../src/lib/universal-audio.mjs';
import {isNoncommercialBaldEagleTrack} from '../src/lib/asset-engine.mjs';

test('universal production bypasses recorded sound searches and ambient fallbacks', async()=>{
  const result=await discoverUniversalAudio({productionMode:'universal_studio',prompt:'funny babies laughing'}, {}, {
    getJson:()=>assert.fail('Universal scenes use generated narration'),
  });
  assert.equal(result,null);
});

function discovery({responses = {}, validate = candidates => candidates.slice(0, 1)} = {}) {
  const queries = [];
  return {
    queries,
    helpers: {
      plain: value => String(value ?? ''),
      openLicense: url => url === 'https://creativecommons.org/licenses/by/4.0/'
        ? {license: 'CC BY 4.0', licenseUrl: url} : null,
      getJson: async (url, query) => {
        queries.push([url, query]);
        return responses[new URL(url).hostname] ?? {};
      },
      validate: async (candidates, kind) => validate(candidates, kind),
    },
  };
}

test('baby cooing and gorillas can resolve verified recordings outside the local roster', async () => {
  for (const [prompt, subject, provider, description] of [
    ['Make a short of cooing human babies', 'Cooing Human Babies', 'Wikimedia Commons / PDSounds', /infant gabbling/i],
    ['Make a short of gorillas', 'Gorillas', 'PLOS One', /western lowland gorilla singing/i],
  ]) {
    const {helpers, queries} = discovery();
    const outcome = await discoverUniversalAudio({prompt, subject, primarySubject: subject}, {}, helpers);
    assert.equal(outcome.ambience.provider, provider);
    assert.equal(outcome.ambience.audioRole, 'featured');
    assert.match(outcome.ambience.label, description);
    assert.match(outcome.ambience.expectedHash, /^[\da-f]{64}$/);
    assert.equal(outcome.call, null);
    assert.ok(queries.some(([,query]) => /field recording/.test(query.gsrsearch ?? '')));
  }
});

test('a broad eagle prompt needs an independently cleared sound instead of the noncommercial Peale Island recording', async()=>{
  const {helpers}=discovery();
  const generic=await discoverUniversalAudio({prompt:'A video short with eagles.',subject:'Eagles',primarySubject:'Eagles'}, {}, helpers);
  assert.equal(generic.call,null);
  assert.notEqual(generic.ambience.audioRole,'featured');
  assert.equal(isNoncommercialBaldEagleTrack(generic.ambience),false);
  await assert.rejects(discoverUniversalAudio({prompt:'A video with real bald eagle calls',subject:'Bald Eagle'}, {}, helpers), /matched the sound/);
  assert.equal(isNoncommercialBaldEagleTrack({license:'Public domain',sha256:'048bac8d4534bed4dc7111e2a9a266bce5f6e7cce7cfaf1afba9ae83c32aad2e'}),true);
  assert.equal(isNoncommercialBaldEagleTrack({mediaUrl:'https://upload.wikimedia.org/Yellowstone_sound_library_-_Bald_Eagle_-_002.mp3'}),true);
  assert.equal(isNoncommercialBaldEagleTrack({license:'CC0 1.0',sha256:'74fac803646982dffbe6e4543c96f25972d06a02beb88e7d508ce96aa996495d'}),false);
});

test('golden eagle and gorilla chest-beating requests never substitute the references for other calls', async () => {
  const {helpers} = discovery();
  await assert.rejects(discoverUniversalAudio({prompt:'A golden eagle calling', subject:'Golden Eagle'}, {}, helpers), /matched the sound/);
  await assert.rejects(discoverUniversalAudio({prompt:'Gorilla chest-beating', subject:'Gorilla'}, {}, helpers), /matched the sound/);
});

test('specific non-roster recordings reject synthetic sound and can sit over credited ambient audio', async () => {
  const makePage = (title, description) => ({title: `File:${title}.ogg`, imageinfo:[{
    mime:'audio/ogg', size:50000,
    url:'https://upload.wikimedia.org/' + encodeURIComponent(title) + '.ogg',
    extmetadata:{Artist:{value:'Recordist'}, LicenseUrl:{value:'https://creativecommons.org/licenses/by/4.0/'},
      ImageDescription:{value:description}},
  }]});
  const {helpers} = discovery({responses:{'commons.wikimedia.org': {query:{pages:[
    makePage('Loon hoots', 'Sound design, imitation of a loon.'),
    makePage('Loon hoots at a lake', 'Field recording of a loon hooting at a forest lake.'),
  ]}}}, validate:(candidates, kind)=>candidates.filter(asset=>kind==='call' || asset.audioRole!=='featured').slice(0, 1)});
  const result = await discoverUniversalAudio({prompt:'A loon hooting in a forest', subject:'Loon', setting:'Forest'}, {}, helpers);
  assert.equal(result.call?.label, 'Loon hoots at a lake');
  assert.equal(result.call?.audioRole, 'featured');
  assert.equal(result.ambience.label, 'Forest wind through trees');
});

test('generic visual subject may use explicitly separate room tone, while an exact sound must be sourced', async () => {
  const {helpers} = discovery();
  const result = await discoverUniversalAudio({prompt:'A short about mechanical keyboards', subject:'Mechanical Keyboards'}, {}, helpers);
  assert.equal(result.call, null);
  assert.equal(result.ambience.audioRole, 'ambience');
  assert.match(result.ambience.label, /room tone, sourced separately/);
  await assert.rejects(discoverUniversalAudio({prompt:'Mechanical keyboard audio', subject:'Mechanical Keyboards'}, {}, helpers), /matched the sound/);
});
