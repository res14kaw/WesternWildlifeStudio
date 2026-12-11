// Expressive neural dialogue synthesis for THE GOOD SIDE renders/previews.
//
// Voice chain, per line, refined to sound human rather than blocky:
//   1. Microsoft Edge neural voices via the bundled edge-tts helper
//      (scripts/edge_narration.py) — one distinct, natural Neural voice,
//      rate and pitch lift per character (see sitcom-voice-catalog.mjs),
//      synthesized in per-voice groups so a whole episode keeps one
//      consistent cast sound. Tried whenever the studio is online.
//   2. Natural Windows SAPI / OneCore voices (System.Speech) — the installed
//      Windows neural voices (Aria/Jenny/Guy/Christopher…) preferred per
//      character, with SSML prosody pitch and rate tuned per cast member.
//      Reached when Edge is offline/unreachable or missing its Python deps.
//   3. Local Kokoro — the clean-WAV offline fallback per line with that
//      character's Kokoro voice/speed/pitch; never a substituted voice.
// Every line is decoded to a 24kHz mono WAV here so callers (the 1080p
// renderer, the live-preview route) consume one uniform shape, and
// `provider` on each returned line says which engine actually spoke it.
// Inter-line breath pauses are the caller's timeline (pauseAfterLine in
// sitcom-dialogue.mjs), which the renderer renders as real silence between
// the WAVs — the same gaps the live preview now waits out between clips.
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {binaries, run} from './media.mjs';
import {programFile} from './studio-runtime.mjs';
import {isKokoroVoiceId, speechPython, synthesizeKokoroLines} from './universal-audio.mjs';
import {isEdgeVoiceId, sapiProfileForLine} from './sitcom-voice-catalog.mjs';

const execute = promisify(execFile);

export {EDGE_VOICES, CAST_EDGE_VOICES, CAST_SAPI_VOICES, LEGACY_CAST_EDGE_VOICES, LEGACY_CAST_SAPI_VOICES, NARRATOR_EDGE_VOICE, edgeProfileForCast, edgeVoiceForCast, isEdgeVoiceId, sapiProfileForCast, sapiProfileForLine, sapiVoiceForCast} from './sitcom-voice-catalog.mjs';

const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const clampNum = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const signedPct = (n) => (n > 0 ? '+' : '') + Math.round(n) + '%';
const sapiRatePct = (rate) => clampInt(Number(rate) * 10, -50, 50, 0);
// One semitone is a ~5.946% frequency change; SSML pitch is a relative %.
const sapiPitchPct = (semitones) => signedPct(clampNum(Number(semitones) * 5.946, -36, 36, 0));

// Windows SAPI/OneCore group synth: pick the first installed English voice
// matching the character's preference list, then speak SSML with tuned
// prosody rate/pitch per line into WAV files (Same pattern as the
// universal-audio native-speech tier, scoped to the sitcom cast).
const sapiCommand = Buffer.from([
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()',
  'try {',
  "  $voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' }",
  "  if (-not $voices) { throw 'No enabled English Windows voice.' }",
  '  $voice = $null',
  "  foreach ($pref in ($env:WWS_SAPI_PREFS -split ';')) {",
  '    if (-not $pref.Trim()) { continue }',
  '    $voice = $voices | Where-Object { $_.VoiceInfo.Name -like "*$($pref.Trim())*" } | Select-Object -First 1',
  '    if ($voice) { break }',
  '  }',
  '  if (-not $voice) { $voice = $voices | Select-Object -First 1 }',
  '  $synth.SelectVoice($voice.VoiceInfo.Name)',
  '  $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:WWS_SAPI_MANIFEST | ConvertFrom-Json',
  '  foreach ($cue in $manifest) {',
  '    $synth.SetOutputToWaveFile($cue.destination)',
  '    $text = [System.Security.SecurityElement]::Escape([string]$cue.text)',
  '    $ssml = "<speak version=`"1.0`" xmlns=`"http://www.w3.org/2001/10/synthesis`" xml:lang=`"en-US`"><prosody rate=`"$env:WWS_SAPI_RATE_PCT`" pitch=`"$env:WWS_SAPI_PITCH_PCT`">$text</prosody></speak>"',
  '    $synth.SpeakSsml($ssml)',
  '    $synth.SetOutputToNull()',
  '  }',
  '  @{ voice = $voice.VoiceInfo.Name } | ConvertTo-Json -Compress',
  '} finally { $synth.Dispose() }',
].join('\n'), 'utf16le').toString('base64');

async function wav24k(work, sourcePath, index) {
  const {ffmpeg} = binaries();
  const wav = path.join(work, `line-${index}-24k.wav`);
  await run(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', sourcePath,
    '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  const buffer = await readFile(wav);
  if (buffer.length < 1000) throw new Error('Voice engine returned empty audio for a line.');
  return buffer;
}

// lines: [{voice, kokoroVoice, speaker, sapiVoice, sapiRate, sapiPitchSemitones,
//          text, rate, pitchHz, pitch}]
//   voice       Edge Neural id (primary) — a Kokoro id is accepted too and
//               routes that line straight to the Kokoro WAV fallback.
//   sapiVoice   Windows voice preference list/name for the SAPI tier.
//   rate        Edge rate % (-20..20 in the bundled script) / Kokoro rate.
//   pitchHz     Edge pitch lift in Hz (-12..12, bundled script window).
// Returns {provider: 'edge-tts'|'windows-sapi'|'kokoro'|'mixed', lines:
//   [{voice, provider, text, wavBase64, mime, sampleRate, bytes}]} in input order.
export async function synthesizeSitcomLines(lines, {offline = false, emit = () => {}} = {}) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 40) {
    throw new Error('Neural voice generation needs between 1 and 40 lines.');
  }
  for (const line of lines) {
    if (!line || typeof line.text !== 'string' || !line.text.trim() || line.text.length > 500) {
      throw new Error('Each dialogue line needs text of up to 500 characters.');
    }
  }
  const results = new Array(lines.length);
  const edgeIndexes = [];
  const sapiIndexes = [];
  const kokoroIndexes = [];
  lines.forEach((line, index) => {
    if (!offline && isEdgeVoiceId(line.voice)) edgeIndexes.push(index);
    else if (isKokoroVoiceId(line.voice)) kokoroIndexes.push(index); // explicit Kokoro line
    else sapiIndexes.push(index); // Edge-intended but offline/unvoiced: Windows tier next
  });

  // Tier 1 — Edge neural voices, grouped by voice + tuned rate/pitch.
  if (edgeIndexes.length) {
    const groups = new Map();
    for (const index of edgeIndexes) {
      const line = lines[index];
      const key = `${line.voice}|${clampInt(line.rate, -20, 20, 0)}|${clampInt(line.pitchHz, -12, 12, 0)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(index);
    }
    for (const [key, indexes] of groups) {
      const [voice, rateRaw, pitchRaw] = key.split('|');
      try {
        const wavs = await synthesizeEdgeGroup(
          indexes.map((i) => lines[i].text.trim()),
          {voice, rate: Number(rateRaw), pitchHz: Number(pitchRaw)},
        );
        indexes.forEach((lineIndex, j) => {
          results[lineIndex] = {
            voice,
            provider: 'edge-tts',
            text: lines[lineIndex].text.trim(),
            mime: 'audio/wav',
            sampleRate: 24000,
            bytes: wavs[j].length,
            wavBase64: wavs[j].toString('base64'),
          };
        });
        emit(`Neural Edge voice ${voice}: ${indexes.length} line(s).`);
      } catch (error) {
        emit(`Edge voice ${voice} unavailable (${error?.message || 'error'}) — those lines fall back to the natural Windows voices.`);
        for (const i of indexes) sapiIndexes.push(i);
      }
    }
  }

  // Tier 2 — natural Windows SAPI / OneCore voices, grouped by character
  // preference + tuned SSML rate/pitch, decoded to clean 24kHz WAV.
  if (sapiIndexes.length) {
    if (process.platform !== 'win32' || !process.env.SystemRoot) {
      emit('No Windows voice tier on this platform — those lines fall back to local Kokoro.');
      for (const i of sapiIndexes) kokoroIndexes.push(i);
    } else {
      const groups = new Map();
      for (const index of sapiIndexes) {
        const line = lines[index];
        const profile = sapiProfileForLine(line);
        const rate = clampInt(line.sapiRate ?? profile.rate, -10, 10, profile.rate);
        const pitchSemitones = clampNum(line.sapiPitchSemitones ?? profile.pitchSemitones, -6, 6, profile.pitchSemitones);
        const key = `${profile.voicePreferences.join(';')}|${rate}|${pitchSemitones}`;
        if (!groups.has(key)) groups.set(key, {profile, rate, pitchSemitones, indexes: []});
        groups.get(key).indexes.push(index);
      }
      for (const {profile, rate, pitchSemitones, indexes} of groups.values()) {
        try {
          const {voiceName, wavs} = await synthesizeSapiGroup(
            indexes.map((i) => lines[i].text.trim()),
            {voicePreferences: profile.voicePreferences, rate, pitchSemitones},
          );
          indexes.forEach((lineIndex, j) => {
            results[lineIndex] = {
              voice: voiceName,
              provider: 'windows-sapi',
              text: lines[lineIndex].text.trim(),
              mime: 'audio/wav',
              sampleRate: 24000,
              bytes: wavs[j].length,
              wavBase64: wavs[j].toString('base64'),
            };
          });
          emit(`Windows voice ${voiceName} (${profile.voicePreferences[0] ?? 'default'}): ${indexes.length} line(s).`);
        } catch (error) {
          emit(`Windows voice unavailable (${error?.message || 'error'}) — those lines fall back to local Kokoro WAV.`);
          for (const i of indexes) kokoroIndexes.push(i);
        }
      }
    }
  }

  // Tier 3 — local Kokoro clean-WAV fallback, grouped by rate as before.
  if (kokoroIndexes.length) {
    kokoroIndexes.sort((a, b) => a - b);
    const byRate = new Map();
    for (const index of kokoroIndexes) {
      const rate = clampInt(lines[index].kokoroRate ?? lines[index].rate, -20, 20, 0);
      if (!byRate.has(rate)) byRate.set(rate, []);
      byRate.get(rate).push(index);
    }
    for (const [rate, indexes] of byRate) {
      for (let i = 0; i < indexes.length; i += 20) {
        const chunk = indexes.slice(i, i + 20);
        const synthInput = chunk.map((lineIndex) => ({
          voice: lines[lineIndex].kokoroVoice || (isEdgeVoiceId(lines[lineIndex].voice) ? 'af_heart' : lines[lineIndex].voice),
          text: lines[lineIndex].text.trim(),
        }));
        const result = await synthesizeKokoroLines(synthInput, {rate});
        chunk.forEach((lineIndex, j) => {
          results[lineIndex] = {
            voice: result.lines[j].voice,
            provider: 'kokoro',
            text: lines[lineIndex].text.trim(),
            mime: 'audio/wav',
            sampleRate: 24000,
            bytes: result.lines[j].bytes,
            wavBase64: result.lines[j].wavBase64,
          };
        });
      }
    }
  }

  const providers = new Set(results.map((r) => r?.provider).filter(Boolean));
  return Object.freeze({
    provider: providers.size === 1 ? [...providers][0] : 'mixed',
    lines: Object.freeze(results),
  });
}

async function synthesizeEdgeGroup(texts, {voice, rate, pitchHz}) {
  const work = await mkdtemp(path.join(tmpdir(), 'wws-edge-sitcom-'));
  try {
    const manifest = path.join(work, 'edge-manifest.json');
    await writeFile(manifest, JSON.stringify({voice, rate, pitch: pitchHz, scenes: texts}), 'utf8');
    await execute(speechPython(), [programFile('scripts', 'edge_narration.py'), manifest], {
      windowsHide: true,
      timeout: Math.min(600000, 60000 + texts.length * 15000),
      maxBuffer: 1024 * 1024,
    });
    const wavs = [];
    for (let i = 0; i < texts.length; i++) {
      wavs.push(await wav24k(work, path.join(work, `edge-${i}.mp3`), i));
    }
    return wavs;
  } finally {
    await rm(work, {recursive: true, force: true}).catch(() => {});
  }
}

async function synthesizeSapiGroup(texts, {voicePreferences = [], rate = 0, pitchSemitones = 0} = {}) {
  if (!process.env.SystemRoot) throw new Error('Windows speech location is unavailable.');
  const work = await mkdtemp(path.join(tmpdir(), 'wws-sapi-sitcom-'));
  try {
    const cues = texts.map((text, index) => ({text, destination: path.join(work, `sapi-${index}.wav`)}));
    const manifest = path.join(work, 'sapi-manifest.json');
    await writeFile(manifest, JSON.stringify(cues), 'utf8');
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const {stdout} = await execute(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', sapiCommand], {
      env: {
        ...process.env,
        WWS_SAPI_MANIFEST: manifest,
        WWS_SAPI_PREFS: voicePreferences.join(';'),
        WWS_SAPI_RATE_PCT: signedPct(sapiRatePct(rate)),
        WWS_SAPI_PITCH_PCT: sapiPitchPct(pitchSemitones),
      },
      windowsHide: true,
      timeout: Math.min(480000, 60000 + texts.length * 15000),
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    const voiceName = typeof parsed?.voice === 'string' && parsed.voice.trim() ? parsed.voice.trim() : (voicePreferences[0] ?? 'Windows voice');
    const wavs = [];
    for (let i = 0; i < texts.length; i++) {
      wavs.push(await wav24k(work, cues[i].destination, i));
    }
    return {voiceName, wavs};
  } finally {
    await rm(work, {recursive: true, force: true}).catch(() => {});
  }
}
