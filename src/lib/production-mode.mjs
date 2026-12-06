const authentic = /\b(?:authentic|actual|genuine|real|unedited)\b.{0,28}\b(?:sounds?|calls?|audio|recordings?|footage|photos?|photographs?)\b|\bfield recordings?\b|\bno (?:synthesi[sz]ed|synthetic|generated|ai[ -]generated)\b/i;
const creative = /\b(?:animat(?:e|ed|ion)|cartoon|motion graphics?|animated explainer|fiction(?:al)?|imagin(?:e|ary)|storybook|illustrat(?:e|ed|ion)|fantasy|how to|tutorial|explainer|step[ -]by[ -]step)\b/i;

export function productionChoice(prompt, choice = 'auto') {
  if (!['auto', 'recorded', 'illustrated'].includes(choice)) {
    throw new Error('Choose Auto, Real sources only, or Illustrated.');
  }
  if (authentic.test(prompt)) return 'recorded';
  if (choice !== 'auto') return choice;
  return creative.test(prompt) ? 'illustrated' : 'auto';
}

export function sourceMatchError(message) {
  return Object.assign(new Error(message), {code: 'SOURCE_MATCH_UNAVAILABLE'});
}

export function isMissingSource(error) {
  return error?.code === 'SOURCE_MATCH_UNAVAILABLE';
}

export function wantsRecordedSound(prompt) {
  return /\b(?:sounds?|calls?|chirps?|singing|audio|recordings?|cooing|crying|roaring|howling|barking)\b/i.test(prompt);
}
