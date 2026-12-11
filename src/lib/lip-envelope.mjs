// Pure lip-sync / puppet-animation helpers shared by the Remotion sitcom
// composition (src/video/sitcom.jsx), the offline renderer
// (src/lib/sitcom-render.mjs) and the tests. No Node or DOM APIs here —
// everything is deterministic math over frames so the live preview and the
// rendered MP4 can be driven by exactly the same curves.

// Per-video-frame mouth amplitude (0..1) measured from int16 PCM: RMS of
// every 1/fps slice, normalized against the line's own loud passages (95th
// percentile) so a quiet line still opens the mouth fully on its vowels and
// a loud line never clips, with a short release tail so the mouth settles
// naturally between syllables instead of snapping shut.
export function lipEnvelopeFromPcm(buffer, {sampleRate = 8000, channels = 1, fps = 30} = {}) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  const frameRate = Math.max(1, Number(fps) || 30);
  const channelCount = Math.max(1, Math.round(Number(channels) || 1));
  const samplesPerFrame = Math.max(1, Math.round((Number(sampleRate) || 8000) / frameRate));
  const totalFrames = Math.max(1, Math.ceil((bytes.length / 2) / (samplesPerFrame * channelCount)));
  const rms = new Array(totalFrames).fill(0);
  for (let frame = 0; frame < totalFrames; frame++) {
    let sum = 0;
    let count = 0;
    const start = frame * samplesPerFrame * channelCount;
    const end = Math.min(bytes.length / 2, start + samplesPerFrame * channelCount);
    for (let i = start; i < end; i++) {
      const sample = bytes.readInt16LE(i * 2) / 32768;
      sum += sample * sample;
      count++;
    }
    rms[frame] = count ? Math.sqrt(sum / count) : 0;
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
  const reference = Math.max(0.02, peak * 1.35);
  const envelope = new Array(totalFrames);
  let previous = 0;
  for (let i = 0; i < totalFrames; i++) {
    const level = Math.min(1, rms[i] / reference);
    const gated = level < 0.03 ? 0 : level;
    // Fast attack (mouth opens on the vowel), slower release (jaw settles).
    previous = Math.max(gated, previous * 0.72);
    envelope[i] = Math.round(previous * 1000) / 1000;
  }
  return envelope;
}

// Mouth amplitude for one line at a frame offset from the line start.
// Clamps outside the envelope; returns 0 for a missing/empty envelope so
// callers can fall back to the sine "viseme" bounce.
export function lipAmplitudeAt(envelope, frameInLine) {
  if (!Array.isArray(envelope) || !envelope.length) return 0;
  const index = Math.min(envelope.length - 1, Math.max(0, Math.floor(Number(frameInLine) || 0)));
  const value = Number(envelope[index]);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

// Organic fallback mouth bounce when no measured envelope is available
// (older props, AI-clip segments, stills): two incommensurate sines read as
// syllable rhythm instead of a metronome flap.
export function fallbackLip(frame, phase = 0) {
  const f = Number(frame) || 0;
  const p = Number(phase) || 0;
  const syllable = Math.abs(Math.sin(f * 0.85 + p * 1.3));
  const rhythm = 0.72 + 0.28 * Math.sin(f * 0.23 + p * 2.1);
  return Math.min(1, Math.max(0, syllable * rhythm));
}

// Multi-shape mouth state for one frame of a spoken line, derived from the
// measured amplitude plus a deterministic syllable-shape cycle so the mouth
// reads as speech instead of a metronome flap:
//   closed   — silence/pauses between syllables (amplitude ~0)
//   small    — quiet consonants, a thin slit
//   pursed   — "oo/oh" rounding: narrow and tall
//   wide     — "ee" spread: wide and flat
//   open     — ordinary vowels: a mid oval (tongue shows when loud)
//   wideOpen — loud vowels/shouts: full oval with teeth and tongue
// Shapes cycle only in the mid-amplitude band; loud passages stay wide open
// and quiet ones stay small, exactly like a real jaw.
export function visemeForLip(lip, frame = 0, phase = 0) {
  const amp = Math.min(1, Math.max(0, Number(lip) || 0));
  if (amp < 0.07) return 'closed';
  if (amp < 0.28) return 'small';
  if (amp >= 0.8) return 'wideOpen';
  const cycle = Math.sin(Number(frame) * 0.42 + Number(phase) * 2.9);
  if (cycle > 0.5) return 'pursed';
  if (cycle < -0.45) return 'wide';
  return 'open';
}

// Blink amount 0 (eyes open) .. 1 (eyes fully closed) for a deterministic
// frame + per-character phase: a ~120ms blink every ~3.4s, offset per
// character so the whole cast never blinks in unison. The cosine bell makes
// lids sweep shut and reopen instead of popping.
export function blinkAmount(frame, phase = 0, fps = 30) {
  const frameRate = Math.max(1, Number(fps) || 30);
  const cycle = Math.max(8, Math.round(frameRate * 3.4));
  const offset = Math.abs(Math.round(Number(phase) * 37)) % cycle;
  const t = (((Math.floor(Number(frame) || 0) + offset) % cycle) + cycle) % cycle;
  const blinkFrames = Math.max(2, Math.round(frameRate * 0.12));
  if (t >= blinkFrames) return 0;
  return Math.sin((t / blinkFrames) * Math.PI);
}
