// Channel Growth & Upload Strategist for Wild Calls of North America.
//
// Pure recommendation logic shared by the browser panel (src/app/page.jsx)
// and tests. The channel runs a 3-Shorts-to-1-Long-Form discovery-to-revenue
// rhythm: three 9:16 Discovery Shorts build reach, then one 8–10 minute
// mid-roll-eligible Educational Deep-Dive converts that discovery audience
// into watch time. Deep-dives are paired with the Shorts that led into
// them (same species cluster), so each Short funnels viewers into the
// matching long-form video instead of ending in a dead end.
//
// History entries are plain objects: {projectId, topic, format, prompt,
// title, createdAt}. The UI persists them in localStorage and mirrors
// studio projects into the same shape.

import {WILDLIFE_SERIES_BIBLE, listeningHookFor, wildlifeChapters, wildlifeHookTitle, formatClock} from './wildlife.mjs';
import {fieldGuideFor, fieldGuideScript} from './field-guide.mjs';

export const GROWTH_STORAGE_KEY = 'wildcalls.channel-strategy.v1';
export const GROWTH_RHYTHM_SHORTS = 3;
export const DEEP_DIVE_DURATION_SECONDS = 540; // 9 minutes: inside the 8–10 min band.
export const DISCOVERY_SHORT_DURATION_SECONDS = 42;

const folded = (value) => String(value ?? '').normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Related-topic clusters used to pair Shorts into their deep-dive.
const CLUSTERS = Object.freeze([
  ['pasture & farm mornings', ['cow', 'cattle', 'horse', 'sheep', 'rooster', 'chicken']],
  ['night predators', ['wolf', 'coyote', 'fox', 'mountain lion', 'cougar']],
  ['birds of prey & night hunters', ['eagle', 'hawk', 'falcon', 'owl', 'osprey']],
  ['wetlands & pond edges', ['bullfrog', 'frog', 'mallard', 'duck', 'goose', 'moose', 'loon']],
  ['mountain & prairie herds', ['elk', 'bison', 'buffalo', 'grizzly', 'bear', 'bighorn', 'mule deer', 'pronghorn', 'deer']],
  ['backyard songbirds & night chorus', ['robin', 'hummingbird', 'squirrel', 'cricket', 'turkey', 'raccoon']],
]);

export function clusterForTopic(topic) {
  const name = folded(topic);
  return CLUSTERS.find(([, terms]) => terms.some((term) => name.includes(folded(term))))?.[0] ?? 'North American field recordings';
}

export function topicFromProject(project) {
  return project?.species?.common || project?.subject || project?.primarySubject || project?.title || 'Wildlife';
}

export function sanitizeGrowthHistory(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const entries = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const format = entry.format === 'long' ? 'long' : 'short';
    const topic = String(entry.topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!topic) continue;
    const projectId = typeof entry.projectId === 'string' && entry.projectId ? entry.projectId : null;
    const key = projectId ?? `${topic}|${format}|${entry.createdAt ?? ''}|${entry.prompt ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(Object.freeze({
      projectId,
      topic,
      format,
      prompt: typeof entry.prompt === 'string' ? entry.prompt.slice(0, 400) : '',
      title: typeof entry.title === 'string' ? entry.title.slice(0, 140) : '',
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date(0).toISOString(),
    }));
  }
  return entries.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

export function summarizeChannel(history = []) {
  const entries = sanitizeGrowthHistory(history);
  let shortsSinceLong = 0;
  let shorts = 0;
  let longs = 0;
  let lastShort = null;
  let lastLong = null;
  for (const entry of entries) {
    if (entry.format === 'long') { longs += 1; shortsSinceLong = 0; lastLong = entry; }
    else { shorts += 1; shortsSinceLong += 1; lastShort = entry; }
  }
  const rhythm = Array.from({length: GROWTH_RHYTHM_SHORTS + 1}, (_, index) => {
    const isDeepDive = index === GROWTH_RHYTHM_SHORTS;
    const done = isDeepDive ? shortsSinceLong >= GROWTH_RHYTHM_SHORTS : index < shortsSinceLong;
    const isNext = isDeepDive ? shortsSinceLong >= GROWTH_RHYTHM_SHORTS : index === shortsSinceLong;
    return Object.freeze({
      label: isDeepDive ? 'Deep-Dive' : `Short ${index + 1}`,
      format: isDeepDive ? 'long' : 'short',
      state: done && !isNext ? 'done' : isNext ? 'next' : 'upcoming',
    });
  });
  return Object.freeze({total: entries.length, shorts, longs, shortsSinceLong, lastShort, lastLong, rhythm: Object.freeze(rhythm)});
}

function episodeForTopic(topic) {
  const name = folded(topic);
  return WILDLIFE_SERIES_BIBLE.episodes.find((episode) => folded(episode.common) === name || folded(episode.title) === name) ?? null;
}

function speciesForTopic(topic) {
  const episode = episodeForTopic(topic);
  if (episode) return {common: episode.common, scientific: episode.scientific ?? undefined, habitat: episode.habitat, note: episode.description};
  return {common: topic};
}

function packagingFor({format, durationSeconds, speciesTopic}) {
  const species = speciesForTopic(speciesTopic);
  const project = {species: species.scientific ? species : null, subject: speciesTopic, format, durationSeconds};
  const cue = listeningHookFor(project, {});
  return {
    title: wildlifeHookTitle(project, {}, 59),
    hook: cue.hook,
    chapters: wildlifeChapters(project, cue).map(({seconds, label}) => `${formatClock(seconds)} ${label}`),
  };
}

export function recommendNextVideo(history = []) {
  const entries = sanitizeGrowthHistory(history);
  const summary = summarizeChannel(entries);
  const needLong = summary.shortsSinceLong >= GROWTH_RHYTHM_SHORTS;
  const doneTopics = new Set(entries.map((entry) => folded(entry.topic)));

  if (needLong) {
    const pairedTopic = summary.lastShort?.topic || entries.at(-1)?.topic || 'Gray Wolf';
    const episode = episodeForTopic(pairedTopic);
    const common = episode?.common || pairedTopic;
    const durationSeconds = DEEP_DIVE_DURATION_SECONDS;
    const prompt = `${common} sounds ${Math.round(durationSeconds / 60)} minute long video`;
    const species = speciesForTopic(common);
    const guide = fieldGuideFor({species, subject: common, format: 'long', durationSeconds});
    const packaging = packagingFor({format: 'long', durationSeconds, speciesTopic: common});
    return Object.freeze({
      format: 'long',
      formatLabel: '8–10 Min Educational Deep-Dive',
      durationSeconds,
      topic: common,
      prompt,
      reason: `Three Discovery Shorts since your last deep-dive: now convert that built-up audience with a mid-roll-eligible deep-dive paired to "${summary.lastShort?.topic ?? common}", so the Shorts funnel straight into this 9-minute Field Guide.`,
      pairedTopic: summary.lastShort?.topic ?? common,
      pairedWith: summary.lastShort ? Object.freeze({topic: summary.lastShort.topic, format: 'short', title: summary.lastShort.title || summary.lastShort.topic}) : null,
      funnel: `This long-form video is the destination those three Shorts were priming: related topic "${common}" (${clusterForTopic(common)}), pinned from each Short's description.`,
      fieldGuide: guide,
      script: fieldGuideScript({species, format: 'long', durationSeconds}),
      seoTitle: packaging.title,
      hook: packaging.hook,
      chapters: Object.freeze(packaging.chapters),
      tags: Object.freeze([...new Set([...(episode?.tags ?? []), `${common} field guide`, 'animal sounds'].filter(Boolean))]),
      rhythm: summary.rhythm,
      shortsSinceLong: summary.shortsSinceLong,
    });
  }

  const nextEpisode = WILDLIFE_SERIES_BIBLE.episodes.find((episode) =>
    episode.format === 'short' && !doneTopics.has(folded(episode.common))) ?? WILDLIFE_SERIES_BIBLE.episodes[0];
  const common = nextEpisode.common;
  const durationSeconds = DISCOVERY_SHORT_DURATION_SECONDS;
  const prompt = nextEpisode.prompt && nextEpisode.format === 'short' ? nextEpisode.prompt : `${common} sounds Short`;
  const species = speciesForTopic(common);
  const guide = fieldGuideFor({species, subject: common, format: 'short', durationSeconds});
  const packaging = packagingFor({format: 'short', durationSeconds, speciesTopic: common});
  const slot = summary.shortsSinceLong; // 0, 1 or 2
  const reason = slot === 0
    ? 'Fresh rhythm: post a 9:16 Discovery Short to open a new three-Short run that builds reach before your next mid-roll deep-dive.'
    : slot === 1
      ? 'Short 2 of 3 in this run: keep the discovery momentum going, then close the loop with the paired deep-dive next.'
      : 'Short 3 of 3: this one primes the audience, then the very next upload becomes the paired 8–10 minute deep-dive.';
  return Object.freeze({
    format: 'short',
    formatLabel: '9:16 Discovery Short',
    durationSeconds,
    topic: common,
    prompt,
    reason,
    pairedTopic: common,
    pairedWith: null,
    funnel: `Shot in 9:16 for the Shorts feed. It funnels viewers into the planned ${common} deep-dive (${clusterForTopic(common)}): end-screen and pinned comment point to the matching 8+ minute Field Guide once it publishes.`,
    fieldGuide: guide,
    script: fieldGuideScript({species, format: 'short', durationSeconds}),
    seoTitle: packaging.title,
    hook: packaging.hook,
    chapters: Object.freeze(packaging.chapters),
    tags: Object.freeze([...new Set([...(nextEpisode.tags ?? []), `${common} field guide`, 'animal sounds'].filter(Boolean))]),
    rhythm: summary.rhythm,
    shortsSinceLong: summary.shortsSinceLong,
  });
}

// Build the paired long-form prompt for the dual-format toggle: keep the
// creator's own brief, adding the 9-minute deep-dive duration only when the
// brief does not already carry one.
export function pairedLongPromptFor(prompt) {
  const text = String(prompt ?? '').trim();
  if (!text) return '';
  if (/\b\d{1,2}\s*(?::[0-5]\d|[-\s]*(?:minutes?|mins?|seconds?|secs?))\b/i.test(text)) return text;
  return `${text} 9 minute long video`;
}
