// Deterministic “hybrid director” pass for THE GOOD SIDE.
//
// A language model may suggest story text, but this layer owns the things a
// broadcast director must never leave implicit: shot grammar, performance
// intensity, eye-line, gesture and a reviewable quality contract.  Keeping the
// pass deterministic makes renders reproducible and lets QC reject incomplete
// beats before Remotion spends time rendering them.

const SHOTS = Object.freeze(['wide-establishing', 'two-shot', 'speaker-close', 'reaction-close', 'insert-prop']);
const GESTURES = Object.freeze(['idle-breath', 'open-hand', 'point', 'beat-gesture', 'prop-business']);

function words(text) { return String(text ?? '').trim().split(/\s+/u).filter(Boolean); }

export function directDialogueBeat({line = {}, index = 0, previousSpeaker = '', presentCount = 2} = {}) {
  const text = String(line.text ?? '').trim();
  const emphatic = /[!?]|\b(?:never|always|must|really|wait|look|why)\b/iu.test(text);
  const prop = String(line.prop ?? '').trim();
  const shot = index === 0 ? 'wide-establishing'
    : presentCount > 1 && line.speaker !== previousSpeaker ? 'two-shot'
      : emphatic ? 'speaker-close' : SHOTS[index % SHOTS.length];
  const gesture = prop ? 'prop-business' : emphatic ? 'beat-gesture' : GESTURES[index % 3];
  const intensity = Math.max(0.18, Math.min(1, (words(text).length / 18) + (emphatic ? 0.3 : 0.08)));
  const deliveryStyle = /\?|why\b|how\b/iu.test(text) ? 'curious'
    : /!|wait\b|look\b|stop\b/iu.test(text) ? 'urgent'
      : /\b(?:maybe|perhaps|hmm|well)\b/iu.test(text) ? 'hesitant' : 'conversational';
  const pauseAfterMs = emphatic ? 520 : /[.!?]$/u.test(text) ? 300 : 160;
  return {
    shot,
    gesture,
    performanceIntensity: Number(intensity.toFixed(2)),
    deliveryStyle,
    pauseAfterMs,
    reactionHoldMs: emphatic ? 720 : 260,
    lightingCue: emphatic ? 'key-light-punch' : index % 3 === 0 ? 'soft-settle' : 'neutral-set',
    continuityKey: `${line.speaker || 'unknown'}:${prop || 'hands-free'}:${line.pose || 'standing'}`,
    eyeLineTarget: line.eyeLineTarget || (line.speaker !== previousSpeaker && previousSpeaker ? 'partner' : 'camera'),
    reviewContract: {requiresSpeakerMouth: true, requiresEyeLine: true, requiresMotion: true},
  };
}

export function validateDirectedPanels(panels = []) {
  const issues = [];
  panels.forEach((panel, index) => {
    for (const field of ['shot', 'gesture', 'cameraPlan', 'eyeLineTarget']) {
      if (!String(panel[field] ?? '').trim()) issues.push(`panel ${index + 1} is missing ${field}`);
    }
    if (!Number.isFinite(panel.performanceIntensity)) issues.push(`panel ${index + 1} is missing performance intensity`);
    if (!Number.isFinite(panel.pauseAfterMs)||!Number.isFinite(panel.reactionHoldMs)) issues.push(`panel ${index + 1} is missing comedy timing`);
    if (!String(panel.deliveryStyle||'').trim()||!String(panel.continuityKey||'').trim()) issues.push(`panel ${index + 1} is missing performance continuity`);
  });
  return {passed: issues.length === 0, issues};
}

