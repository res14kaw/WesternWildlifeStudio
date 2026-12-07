export function normalizeMediaId(value) {
  if(value===undefined||value===null||value==='') return null;
  if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value)) throw new Error('Choose a file from your studio library.');
  return value;
}

function gain(value) {
  if(value===undefined||value===null) return 0;
  if(typeof value!=='number'||!Number.isFinite(value)||value < -24||value > 12) throw new Error('Audio gain must be between −24 and +12 dB.');
  return Math.round(value*10)/10;
}

export function normalizeMixSettings(input={}) {
  if(input===null||typeof input!=='object'||Array.isArray(input)) throw new Error('Invalid audio mix settings.');
  return {
    voiceDb:gain(input.voiceDb),musicDb:gain(input.musicDb),ambienceDb:gain(input.ambienceDb),
    musicAssetId:normalizeMediaId(input.musicAssetId),ambienceAssetId:normalizeMediaId(input.ambienceAssetId),
  };
}

export function audioMixInputs({mixSettings={},ownedMusic,ownedAmbience}={}) {
  const mix=normalizeMixSettings(mixSettings);
  const music=ownedMusic??mixSettings.music;
  const ambience=ownedAmbience??mixSettings.ambience;
  if((mix.musicAssetId&&!music?.path)||(mix.ambienceAssetId&&!ambience?.path)) {
    throw new Error('An imported mix track could not be resolved from the library.');
  }
  return {...mix,music,ambience};
}
