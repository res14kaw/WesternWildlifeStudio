import { useEffect, useMemo, useRef, useState } from "react";
import "./obsidian-studio.css";
import {WORLD_PRESET_OPTIONS, composeWorld, canonicalWorldPreset} from "../lib/sitcom-world.mjs";
import {pauseAfterLine, sceneBanterLines} from "../lib/sitcom-dialogue.mjs";
import {conversationFacing, deriveStageAction, expressionForEmotion, eyeLineToward, hasSpriteArt, mouthSpriteForMember, parseBeatTag, parseSceneHeader, sanitizeStagePose, SITTING_SEATING, STAGE_POSES} from "../lib/sitcom-action.mjs";
import {planSeasonOne, seasonOneEpisode, seasonOneOutline} from "../lib/sitcom-season.mjs";
import {EDGE_VOICES, CAST_EDGE_VOICES, edgeProfileForCast, edgeVoiceForCast, isEdgeVoiceId} from "../lib/sitcom-voice-catalog.mjs";
import {keySpritePixels} from "../lib/sprite-key.mjs";
import {visemeForLip} from "../lib/lip-envelope.mjs";
import {GOOD_SIDE_ROSTER, PROPOSED_CAST_IDS, PROPOSED_CAST_STATUS, buildCreateEpisodePlan, parseCreateEpisodeCommand, rosterMemberById} from "../lib/good-side.mjs";

// Sitcom Studio 2.0.
//
// Everything the director touches — the unlimited cast, scenes with their
// backdrops/props/placements, and the script — lives in React state mirrored
// to localStorage (wws.sitcomStudio.v2), so reopening the studio restores
// the production exactly as left.
//
// Voices: every character owns a real Kokoro voice ID (the 54 from the
// pinned voices-v1.0.bin catalogue in src/lib/universal-audio.mjs, served
// by the backend at `kokoro/voices`). The FALLBACK list below mirrors that
// catalogue so the dropdown is complete even if the backend is unreachable;
// the live catalogue replaces it when it loads. There is deliberately NO
// window.speechSynthesis fallback: it ignores the requested voice, which is
// what made every character sound identical. Per-character speed is sent to
// Kokoro as its rate parameter (grouped by rate, -20..20). Kokoro has no
// pitch parameter, so pitch is applied as a playback pitch-shift
// (Audio.playbackRate) — stored per character and logged as such.

const STORAGE_KEY = "wws.sitcomStudio.v4";
const LEGACY_STORAGE_KEY = "wws.sitcomStudio.v3";
const LEGACY2_STORAGE_KEY = "wws.sitcomStudio.v2";
const UNIVERSE_VERSION = 4;
const MAX_SEASONS = 20;

// The three Good Side broadcast formats. Episode + Evening News are 16:9
// 1080p masters; Comedy Sketch / Short is the 9:16 vertical master. The live
// stage, the Remotion composition id and the final MP4 size all follow the
// selected format so what you preview is exactly what renders.
const SHOW_FORMATS = [
  { key: "episode", label: "Main Episode", ratio: "16:9", width: 1920, height: 1080, durationLabel: "6 min · 6–8 scenes", compositionId: "SitcomEpisode" },
  { key: "short", label: "Comedy Sketch / Short", ratio: "9:16", width: 1080, height: 1920, durationLabel: "30–90 sec", compositionId: "SitcomShort" },
  { key: "news", label: "New Hope Evening News", ratio: "16:9", width: 1920, height: 1080, durationLabel: "2–4 min", compositionId: "SitcomEpisode" },
];
const SHOW_FORMAT_BY_KEY = Object.fromEntries(SHOW_FORMATS.map((f) => [f.key, f]));
// Clean TV frame: no on-screen watermark badge is drawn on the live stage
// or burned into the render (copyright still rides in MP4 metadata only).

const VOICE_LANGUAGE_LABELS = {
  a: "American English", b: "British English", e: "Spanish", f: "French", h: "Hindi",
  i: "Italian", j: "Japanese", p: "Brazilian Portuguese", z: "Mandarin Chinese",
};
const FALLBACK_VOICE_IDS = [
  "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore", "af_nicole", "af_nova",
  "af_river", "af_sarah", "af_sky", "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam",
  "am_michael", "am_onyx", "am_puck", "am_santa", "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
  "bm_daniel", "bm_fable", "bm_george", "bm_lewis", "ef_dora", "em_alex", "em_santa", "ff_siwis",
  "hf_alpha", "hf_beta", "hm_omega", "hm_psi", "if_sara", "im_nicola", "jf_alpha", "jf_gongitsune",
  "jf_nezumi", "jf_tebukuro", "jm_kumo", "pf_dora", "pm_alex", "pm_santa", "zf_xiaobei", "zf_xiaoni",
  "zf_xiaoxiao", "zf_xiaoyi", "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang",
];
const FALLBACK_VOICES = FALLBACK_VOICE_IDS.map((id) => ({
  id,
  label: id.slice(3).replace(/^./, (c) => c.toUpperCase()),
  language: VOICE_LANGUAGE_LABELS[id[0]] ?? "English",
  gender: id[1] === "f" ? "Female" : "Male",
}));
const DEFAULT_VOICE_POOL = ["af_bella", "am_adam", "bf_emma", "bm_george", "af_sarah", "am_michael", "af_nicole", "am_echo"];

// Younger teen voices: the teen cast (Noah, Grace, Caleb, Ezekiel, Gabriel)
// always speaks at 1.15x tempo (Kokoro rate +15) with a +2-semitone pitch
// lift (×1.12, applied as the playback pitch-shift live and as the FFmpeg
// asetrate/atempo shift in the 1080p render). Pastor Mike stays warm and
// adult (rate 0, pitch ×1). The same profile is enforced server-side in
// src/lib/sitcom-render.mjs so previews and exports always match.
const TEEN_VOICE_IDS = new Set(["NOAH", "GRACE", "CALEB", "GABRIEL"]);
const TEEN_VOICE_SPEED = 15;
const TEEN_VOICE_PITCH = 1.12;

// Official 12-character ensemble (src/lib/good-side.mjs is the single
// source): Ames, Caleb, Duke, Gabriel, Grace, James, Josh, Karen, Kev,
// Miles, Noah, Pastor Mike. Ames/James/Josh/Karen/Kev/Miles carry
// canonStatus "PROPOSED / NOT CANON" until approved; Gabriel (left) and
// Duke (right) anchor only to Noah's shoulders.
const DEFAULT_CAST = GOOD_SIDE_ROSTER.map((m) => ({
  id: m.id, name: m.name, role: m.role, personality: m.personality, outfit: m.outfit,
  color: m.color, portrait: m.portrait, spriteUrl: "", useSpriteArt: false,
  voice: m.voice, speed: m.speed, pitch: m.pitch,
  canonStatus: m.canonStatus, status: m.status,
  shoulderSlot: m.shoulderSlot ?? "", anchorCastId: m.anchorCastId ?? "",
}));

// Infinite-world set seeds (src/lib/sitcom-world.mjs): the procedural
// composer builds layered sets for these AND for any other place typed into
// the backdrop prompt — the dropdown is a vocabulary, not a shortlist.
for (const member of DEFAULT_CAST) member.edgeVoice = CAST_EDGE_VOICES[member.id] ?? edgeVoiceForCast(member);
const BACKDROP_PRESETS = [
  ...WORLD_PRESET_OPTIONS.map((p) => ({...p})),
  { key: "mainStreet", label: "Small-Town Main Street", type: "outdoor" },
  { key: "roadsideDiner", label: "Highway & Roadside Diner", type: "indoor" },
  { key: "nationalPark", label: "National Park & Forest", type: "outdoor" },
  { key: "boardwalk", label: "Beach & Boardwalk", type: "outdoor" },
  { key: "bigCity", label: "Big City Skyline", type: "outdoor" },
  { key: "courthouse", label: "Courthouse / Capitol", type: "outdoor" },
  { key: "highSchool", label: "High School", type: "outdoor" },
  { key: "newsroom", label: "Newsroom", type: "indoor" },
];
const PRESET_BY_KEY = Object.fromEntries(BACKDROP_PRESETS.map((p) => [p.key, p]));

const CAMERAS = [
  { key: "wide", label: "Wide shot" },
  { key: "wide-establishing", label: "Wide Establishing" },
  { key: "medium", label: "Medium shot" },
  { key: "medium-two-shot", label: "Medium Two-Shot" },
  { key: "close-up", label: "Close-Up" },
  { key: "dramatic-zoom", label: "Dramatic Zoom" },
  { key: "gabriel-duke-split", label: "Gabriel-vs-Duke Split Screen" },
  { key: "over-shoulder", label: "Over-the-shoulder" },
  { key: "aerial", label: "Aerial / drone" },
];
// Uploaded-art rule (mirrors src/video/sitcom.jsx): whenever a cast member
// has uploaded PNG art (hasSpriteArt), that original sprite ALWAYS renders
// on the live stage, on cards, and in the render — there is no toggle that
// can swap it for the vector rig. The rig performs only for members with
// no uploaded art.
// Fast prime-time sitcom cutting (mirrors the render): hard-cut on speaker
// changes between Wide Establishing (scene-opening beat), Medium Two-Shot
// (speaker + partner) and tight chest-up reverse/reaction Close-Up on the
// new speaker, alternating; shoulder-spirit beats and solo lines held.
function primeTimeShotForBeat({ indexInBlock = 0, speaker = null, previousSpeaker = null, presentCount = 1 } = {}) {
  const beat = Math.max(0, Math.trunc(Number(indexInBlock) || 0));
  const present = Math.max(1, Math.trunc(Number(presentCount) || 1));
  if (beat <= 0) return "wide-establishing";
  if (!speaker) return present > 1 ? "medium-two-shot" : "wide-establishing";
  const shoulderBeat = (speaker === "GABRIEL" || speaker === "DUKE")
    && ["NOAH", "GABRIEL", "DUKE"].includes(previousSpeaker ?? "");
  if (shoulderBeat) return "medium-two-shot";
  if (present <= 1) return "close-up";
  const speakerChanged = previousSpeaker !== null && previousSpeaker !== undefined && speaker !== previousSpeaker;
  if (!speakerChanged) return "medium-two-shot";
  return beat % 2 === 1 ? "medium-two-shot" : "close-up";
}
const WEATHERS = [
  { key: "clear", label: "Clear" },
  { key: "sunny", label: "Sunny" },
  { key: "rain", label: "Rain" },
  { key: "snow", label: "Snow" },
  { key: "night", label: "Night" },
  { key: "sunset", label: "Sunset" },
  { key: "fog", label: "Fog" },
];

// --- US & World Atlas ------------------------------------------------------
// Time-of-day lighting filters and weather overlays are independent axes on
// every scene (legacy `weather` values night/sunset/sunny fold into the
// time-of-day axis during normalization).
const TIME_OF_DAY = [
  { key: "day", label: "Day", icon: "☀️" },
  { key: "sunset", label: "Sunset", icon: "🌇" },
  { key: "night", label: "Night", icon: "🌙" },
  { key: "neon", label: "Neon", icon: "🌃" },
];
const WEATHER_OVERLAYS = [
  { key: "clear", label: "Clear", icon: "☀️" },
  { key: "rain", label: "Rain", icon: "🌧️" },
  { key: "snow", label: "Snow", icon: "❄️" },
  { key: "fog", label: "Fog", icon: "🌫️" },
];
const TIME_OF_DAY_BY_KEY = Object.fromEntries(TIME_OF_DAY.map((t) => [t.key, t]));
const WEATHER_BY_KEY = Object.fromEntries(WEATHER_OVERLAYS.map((w) => [w.key, w]));

// All 50 US states with their major cities: "State|AB|City, City, City".
const US_STATES_RAW = [
  "Alabama|AL|Montgomery,Huntsville,Mobile,Birmingham",
  "Alaska|AK|Anchorage,Juneau,Fairbanks",
  "Arizona|AZ|Phoenix,Tucson,Mesa,Flagstaff",
  "Arkansas|AR|Little Rock,Fayetteville,Hot Springs",
  "California|CA|Los Angeles,San Francisco,San Diego,Sacramento",
  "Colorado|CO|Denver,Boulder,Colorado Springs,Aspen",
  "Connecticut|CT|Hartford,New Haven,New London",
  "Delaware|DE|Wilmington,Dover,Newark",
  "Florida|FL|Miami,Orlando,Tampa,Jacksonville",
  "Georgia|GA|Atlanta,Savannah,Augusta,Athens",
  "Hawaii|HI|Honolulu,Hilo,Lahaina",
  "Idaho|ID|Boise,Idaho Falls,Sun Valley",
  "Illinois|IL|Chicago,Springfield,Peoria",
  "Indiana|IN|Indianapolis,Fort Wayne,South Bend",
  "Iowa|IA|Des Moines,Cedar Rapids,Iowa City",
  "Kansas|KS|Wichita,Topeka,Lawrence",
  "Kentucky|KY|Louisville,Lexington,Covington",
  "Louisiana|LA|New Orleans,Baton Rouge,Shreveport",
  "Maine|ME|Portland,Bangor,Bar Harbor",
  "Maryland|MD|Baltimore,Annapolis,Frederick",
  "Massachusetts|MA|Boston,Cambridge,Salem",
  "Michigan|MI|Detroit,Grand Rapids,Ann Arbor",
  "Minnesota|MN|Minneapolis,St. Paul,Duluth",
  "Mississippi|MS|Jackson,Gulfport,Oxford",
  "Missouri|MO|St. Louis,Kansas City,Springfield",
  "Montana|MT|Billings,Missoula,Bozeman",
  "Nebraska|NE|Omaha,Lincoln,Kearney",
  "Nevada|NV|Las Vegas,Reno,Carson City",
  "New Hampshire|NH|Manchester,Portsmouth,Concord",
  "New Jersey|NJ|Newark,Jersey City,Princeton",
  "New Mexico|NM|Santa Fe,Albuquerque,Taos",
  "New York|NY|New York City,Buffalo,Rochester,Albany",
  "North Carolina|NC|Charlotte,Raleigh,Asheville",
  "North Dakota|ND|Fargo,Bismarck,Grand Forks",
  "Ohio|OH|Columbus,Cleveland,Cincinnati,Dayton",
  "Oklahoma|OK|Oklahoma City,Tulsa,Norman",
  "Oregon|OR|Portland,Eugene,Bend",
  "Pennsylvania|PA|Philadelphia,Pittsburgh,Lancaster,Erie",
  "Rhode Island|RI|Providence,Newport,Pawtucket",
  "South Carolina|SC|Charleston,Columbia,Greenville",
  "South Dakota|SD|Sioux Falls,Rapid City,Pierre",
  "Tennessee|TN|Nashville,Memphis,Knoxville,Chattanooga",
  "Texas|TX|Austin,Houston,Dallas,Amarillo",
  "Utah|UT|Salt Lake City,Provo,Moab,St. George",
  "Vermont|VT|Burlington,Montpelier,Stowe",
  "Virginia|VA|Richmond,Virginia Beach,Charlottesville",
  "Washington|WA|Seattle,Spokane,Tacoma",
  "West Virginia|WV|Charleston,Morgantown,Harpers Ferry",
  "Wisconsin|WI|Milwaukee,Madison,Green Bay",
  "Wyoming|WY|Cheyenne,Jackson,Cody",
];
const US_STATES = US_STATES_RAW.map((line) => {
  const [name, abbr, cities] = line.split("|");
  return { name, abbr, cities: cities.split(",") };
});
const US_STATE_BY_NAME = Object.fromEntries(US_STATES.map((s) => [s.name, s]));
// "City|Country" world cartoon locations beyond the 50 states.
const WORLD_LOCATIONS = [
  "Toronto|Canada", "Vancouver|Canada", "Banff|Canada", "Mexico City|Mexico",
  "London|United Kingdom", "Dublin|Ireland", "Paris|France", "Rome|Italy",
  "Berlin|Germany", "Madrid|Spain", "Reykjavik|Iceland", "Sydney|Australia",
  "Auckland|New Zealand", "Tokyo|Japan", "Seoul|South Korea", "Dubai|UAE",
  "Mumbai|India", "Nairobi|Kenya", "Johannesburg|South Africa", "Jerusalem|Israel",
].map((line) => { const [city, country] = line.split("|"); return { city, country }; });

// Iconic 2D cartoon settings offered by the atlas builder, each mapped to the
// backdrop preset whose Saturday-morning art sells the same gag.
const ATLAS_SETTINGS = [
  { key: "mainStreet", label: "Small-Town Main Street", icon: "🏘️", preset: "mainStreet" },
  { key: "roadsideDiner", label: "Highway & Roadside Diner", icon: "🍔", preset: "roadsideDiner" },
  { key: "nationalPark", label: "National Park & Forest", icon: "🏞️", preset: "nationalPark" },
  { key: "beachBoardwalk", label: "Beach & Boardwalk", icon: "🏖️", preset: "boardwalk" },
  { key: "bigCity", label: "Big City Skyline", icon: "🌆", preset: "bigCity" },
  { key: "courthouse", label: "Courthouse/Capitol", icon: "🏛️", preset: "courthouse" },
  { key: "highSchool", label: "High School", icon: "🏫", preset: "highSchool" },
  { key: "churchSanctuary", label: "Church Sanctuary", icon: "⛪", preset: "churchSanctuary" },
  { key: "newsroom", label: "Newsroom", icon: "🗞️", preset: "newsroom" },
];
const ATLAS_SETTING_BY_KEY = Object.fromEntries(ATLAS_SETTINGS.map((s) => [s.key, s]));
const SETTING_KEY_BY_PRESET = {
  suburban: "mainStreet", diner: "roadsideDiner", forest: "nationalPark", park: "nationalPark",
  beach: "beachBoardwalk", street: "bigCity", school: "highSchool", classroom: "highSchool",
  youthRoom: "churchSanctuary", newsStudio: "newsroom", newsDesk: "newsroom",
};
function settingKeyForPreset(preset) {
  if (ATLAS_SETTING_BY_KEY[preset]) return preset;
  return SETTING_KEY_BY_PRESET[preset] ?? "mainStreet";
}
function normalizeLocation(raw, preset = "custom") {
  const setting = ATLAS_SETTING_BY_KEY[String(raw?.settingKey ?? "")] ?? ATLAS_SETTING_BY_KEY[settingKeyForPreset(preset)];
  const stateName = String(raw?.state ?? raw?.stateName ?? "").slice(0, 40);
  const known = US_STATE_BY_NAME[stateName];
  return {
    region: raw?.region === "world" ? "world" : "us",
    state: stateName || "Georgia",
    stateAbbr: String(raw?.stateAbbr ?? known?.abbr ?? US_STATE_BY_NAME[stateName || "Georgia"]?.abbr ?? "").slice(0, 4),
    city: String(raw?.city ?? "").slice(0, 60) || (known ? known.cities[0] : "New Hope (fictional)"),
    country: String(raw?.country ?? (raw?.region === "world" ? "" : "United States")).slice(0, 40),
    settingKey: setting.key,
    settingLabel: setting.label,
    customPlace: String(raw?.customPlace ?? "").slice(0, 60),
  };
}
function locationDisplay(loc) {
  if (!loc) return "";
  if (loc.customPlace) return loc.customPlace;
  return loc.region === "world"
    ? [loc.city, loc.country].filter(Boolean).join(", ")
    : [loc.city, loc.state].filter(Boolean).join(", ");
}

// --- Character expressions ---------------------------------------------------
const EXPRESSIONS = [
  { key: "default", label: "Default", icon: "😐" },
  { key: "talking", label: "Talking", icon: "💬" },
  { key: "shocked", label: "Shocked", icon: "😲" },
  { key: "smug", label: "Smug/Laughing", icon: "😏" },
  { key: "skeptical", label: "Skeptical", icon: "🤨" },
  { key: "angry", label: "Angry", icon: "😠" },
  { key: "frustrated", label: "Frustrated", icon: "😤" },
];
const EXPRESSION_BY_KEY = Object.fromEntries(EXPRESSIONS.map((e) => [e.key, e]));
function sanitizeExpression(value, fallback = "default") {
  return EXPRESSION_BY_KEY[value] ? value : fallback;
}
// Caption heuristics while a line plays: excitement reads shocked, laughter
// reads smug, complaints read frustrated — otherwise the character talks.
function expressionForLine(text) {
  const t = String(text ?? "").toLowerCase();
  if (/!{2,}|oh no|what\?!|seriously\?!|no way|impossible|wait, what/.test(t)) return "shocked";
  if (/\b(angry|furious|hate|stupid|shut up|get out|stop it|leave me alone)\b/.test(t)) return "angry";
  if (/\b(really\?|you sure|yeah, right|sure about that|uh-huh|i doubt it)\b/.test(t)) return "skeptical";
  if (/\b(ha|haha|heh|lol|funny|hilarious|snort)\b/.test(t)) return "smug";
  if (/\b(ugh|annoying|ridiculous|come on|give me a break)\b/.test(t)) return "frustrated";
  return "talking";
}

// --- Comedy soundboard + auto-ducking mixer ----------------------------------
const SFX_LIBRARY = [
  { key: "record-scratch", label: "Record Scratch", icon: "🛑" },
  { key: "angel-choir", label: "Angel Choir", icon: "😇" },
  { key: "devil-sting", label: "Devil Sting", icon: "😈" },
  { key: "breaking-news", label: "Breaking News Alert", icon: "🚨" },
  { key: "rimshot", label: "Rimshot", icon: "🥁" },
  { key: "crickets", label: "Crickets", icon: "🦗" },
  { key: "dramatic-dun", label: "Dramatic Dun-Dun", icon: "🎬" },
  { key: "church-bell", label: "Church Bell", icon: "🔔" },
  { key: "dog-bark", label: "Dog Bark", icon: "🐶" },
];
const SFX_BY_KEY = Object.fromEntries(SFX_LIBRARY.map((s) => [s.key, s]));
const SFX_KEY_BY_LABEL = Object.fromEntries(SFX_LIBRARY.map((s) => [s.label.toLowerCase(), s.key]));
function sfxKeyForLabel(label) {
  const t = String(label ?? "").trim().toLowerCase();
  if (SFX_KEY_BY_LABEL[t]) return SFX_KEY_BY_LABEL[t];
  if (t.includes("scratch")) return "record-scratch";
  if (t.includes("angel") || t.includes("choir")) return "angel-choir";
  if (t.includes("devil") || t.includes("sting")) return "devil-sting";
  if (t.includes("news") || t.includes("breaking")) return "breaking-news";
  if (t.includes("rimshot") || t.includes("drum")) return "rimshot";
  if (t.includes("cricket")) return "crickets";
  if (t.includes("dun")) return "dramatic-dun";
  if (t.includes("bell") || t.includes("church")) return "church-bell";
  if (t.includes("bark") || t.includes("dog")) return "dog-bark";
  return null;
}
const DEFAULT_MIXER = { musicVolume: 0.35, sfxVolume: 0.9, dialogVolume: 1, autoDuck: true, duckAmount: 0.7 };
function normalizeMixer(raw) {
  const clamp01 = (v, d) => (Number.isFinite(Number(v)) ? clamp(Number(v), 0, 1) : d);
  return {
    musicVolume: clamp01(raw?.musicVolume, DEFAULT_MIXER.musicVolume),
    sfxVolume: clamp01(raw?.sfxVolume, DEFAULT_MIXER.sfxVolume),
    dialogVolume: clamp01(raw?.dialogVolume, DEFAULT_MIXER.dialogVolume),
    autoDuck: raw?.autoDuck !== false,
    duckAmount: clamp01(raw?.duckAmount, DEFAULT_MIXER.duckAmount),
  };
}

const PROP_LIBRARY = [
  { name: "Red pickup truck", icon: "🛻" },
  { name: "Car", icon: "🚗" },
  { name: "Tree", icon: "🌲" },
  { name: "Pine tree", icon: "🌲" },
  { name: "Building", icon: "🏢" },
  { name: "Traffic light", icon: "🚦" },
  { name: "Bicycle", icon: "🚲" },
  { name: "Dog", icon: "🐶" },
  { name: "Cat", icon: "🐱" },
  { name: "Horse", icon: "🐴" },
  { name: "Bench", icon: "🪑" },
  { name: "Sofa", icon: "🛋️" },
  { name: "TV", icon: "📺" },
  { name: "Lamp", icon: "💡" },
  { name: "Coffee cup", icon: "☕" },
  { name: "Pizza", icon: "🍕" },
  { name: "Cake", icon: "🎂" },
  { name: "Guitar", icon: "🎸" },
  { name: "Phone", icon: "📱" },
  { name: "Rocket", icon: "🚀" },
  { name: "Umbrella", icon: "⛱️" },
  { name: "Flowers", icon: "🌷" },
  { name: "Campfire", icon: "🔥" },
  { name: "Microphone", icon: "🎤" },
  { name: "Podium", icon: "🎙️" },
  { name: "Oak tree", icon: "🌳" },
  { name: "Church sign", icon: "⛪" },
  { name: "Backpack", icon: "🎒" },
  { name: "Bible", icon: "📖" },
  { name: "Whiteboard", icon: "🧾" },
  { name: "Money bag", icon: "💰" },
  { name: "Balloon", icon: "🎈" },
];

const AVATAR_COLORS = ["#F59E0B", "#06B6D4", "#34D399", "#F472B6", "#A78BFA", "#EF4444", "#FACC15", "#38BDF8", "#FB923C", "#4ADE80"];

const DEFAULT_SCRIPT = "TITLE: THE GOOD SIDE — New Hope Pilot\n\nSCENE 1: Grind Coffee Shop - Morning\n[GRACE] Welcome to New Hope, where the coffee is hot, the gossip is hotter, and Noah has been rehearsing this conversation since Tuesday.\n[NOAH] Okay. Deep breath. Normal-human greeting mode: engaged. Pretend I have done this before.\n[GRACE] You have been standing there for nine minutes, Noah. The staring contest is over. You lost.\n[CALEB] Hey! I brought coffee for everyone! ...and spilled most of it on my own shoes.\n[GABRIEL] Be brave, Noah. Kindness first, courage second.\n[DUKE] Or — radical idea — fake a phone call and run.\n[NOAH] I am going to choose the brave one. Probably. After one more deep breath.\n\nSCENE 2: Youth Group Room - Wednesday Night\n[PASTORMIKE] Alright, everybody — tonight we are talking about being brave enough to be honest. Noah, you look like you have thoughts.\n[NOAH] Only, like, forty of them at the same time.\n[CALEB] Statistically, forty thoughts is exactly how many a normal brain has before a big announcement. I checked. Probably.\n[GRACE] See? Even Caleb gets it. Just say the thing, Noah.\n[NOAH] Okay. Here goes nothing —";

// Same transport as the Wildlife studio (src/app/page.jsx): Electron IPC in
// the desktop app, /api/* in the web app.
async function api(path, body) {
  if (window.studio?.request) return window.studio.request(path, body);
  const response = await fetch("/api/" + path, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The studio request failed.");
  return data;
}

function wavBase64ToUrl(base64) {
  // Never mint a blob URL for an empty/missing clip: an empty Audio src
  // fails in Chromium as SOURCE_NOT_SUPPORTED with an empty file name.
  if (typeof base64 !== "string" || !base64.trim()) return "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const uid = (prefix) => prefix + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const initialsOf = (name) => String(name ?? "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

function slugId(name, existingIds = new Set()) {
  const base = String(name ?? "CHARACTER").toUpperCase().replace(/[^A-Z0-9]+/g, "") || "CHARACTER";
  let id = base;
  let n = 2;
  while (existingIds.has(id)) id = base + n++;
  return id;
}

function sanitizeSpeed(value) { return clamp(Math.round(Number(value) || 0), -20, 20); }
function sanitizePitch(value) { return clamp(Math.round((Number(value) || 1) * 100) / 100, 0.8, 1.3); }
function sanitizeColor(value, fallback = "#F59E0B") {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
function sanitizeEmoji(value, fallback = "") {
  const chars = [...String(value ?? "")].slice(0, 2).join("");
  return chars || fallback;
}

// Valid data:image/... sprite URIs are kept whole (never truncated — a
// sliced base64 payload is corrupt art) up to the renderer's materialization
// limit; the uploaded-file picker already caps sources, and the desktop IPC
// budget for sitcom/render is 64 MB. Oversized payloads drop to "" (the
// avatar fallback) instead of arriving half-written.
const MAX_DATA_IMAGE_CHARS = 12000000;
function sanitizeSpriteUrl(value) {
  return typeof value === "string" && value.length <= MAX_DATA_IMAGE_CHARS &&
    /^data:image\/(png|jpe?g|webp|gif|avif|bmp|svg\+xml);base64,[\s\S]+$/i.test(value) ? value : "";
}
// Scene backdrop/painted URLs: short https//cache/ references pass through;
// data URIs keep the same whole-or-nothing rule as sprites.
function sanitizeBackdropUrlValue(value) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || text.length > MAX_DATA_IMAGE_CHARS) return "";
  if (/^data:image\//i.test(text) || /^https:\/\//i.test(text) || /^\/cache\//.test(text)) return text;
  return "";
}

// Explicitly calibrated face anchor (percent of the sprite, 0–100; 0–1
// fractions accepted). Absent/invalid ⇒ null, and no guessed percentage
// is ever substituted — a null anchor means plain whole-sprite nodding.
function sanitizeFaceAnchor(value) {
  if (value === null || value === undefined || value === "") return null;
  const v = Number(value);
  if (!Number.isFinite(v)) return null;
  if (v > 0 && v <= 1) return Math.round(v * 1000) / 10;
  if (v > 1 && v <= 100) return Math.round(v * 10) / 10;
  return null;
}
function faceAnchorOf(member) {
  const x = sanitizeFaceAnchor(member?.faceAnchorX ?? member?.spriteFaceAnchorX ?? member?.faceX);
  const y = sanitizeFaceAnchor(member?.faceAnchorY ?? member?.spriteFaceAnchorY ?? member?.faceY);
  return x !== null && y !== null ? { x, y } : null;
}

// --- 1-click character sprite upload -----------------------------------
// A chosen PNG/JPG is drawn to a canvas, capped at 640px on its longest
// side and re-encoded (JPEG when the art has no transparency, PNG when it
// does) so the resulting data URL stays small enough to live in
// localStorage/project state alongside the whole production.
function loadImageElement(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That image could not be opened. Try a PNG or JPG."));
    img.src = source;
  });
}

async function compressImageFile(file, { maxSide = 640 } = {}) {
  if (!file || !String(file.type ?? "").startsWith("image/")) throw new Error("Please choose an image file (PNG, JPG or WebP).");
  if (file.size > 25 * 1024 * 1024) throw new Error("That image is over 25 MB. Pick a smaller photo or sprite.");
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(1, maxSide / Math.max(1, img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    let hasAlpha = false;
    try {
      const pixels = ctx.getImageData(0, 0, width, height).data;
      for (let i = 3; i < pixels.length; i += 4 * 17) { if (pixels[i] < 250) { hasAlpha = true; break; } }
    } catch { /* cross-origin canvas either way: fall back to PNG */ hasAlpha = true; }
    const dataUrl = hasAlpha ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.85);
    return { dataUrl, width, height, hasAlpha, bytes: Math.round(dataUrl.length * 0.75) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Background remover — the shared strict keyer from src/lib/sprite-key.mjs
// (the same one the 1080p render uses): only pure near-white
// (#F5F5F5–#FFFFFF) or pure chroma-green pixels connected to the image
// border clear, within a tight tolerance of the sampled backdrop. Skin,
// blue hair, shadows and dark outlines are never eaten (the old local
// 110-unit distance feather chewed patchy holes through them).
async function removeWhiteBackgroundFromDataUrl(dataUrl) {
  const img = await loadImageElement(dataUrl);
  const maxSide = 640;
  const scale = Math.min(1, maxSide / Math.max(1, img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const result = keySpritePixels(imageData.data, width, height);
  ctx.putImageData(imageData, 0, 0);
  return { dataUrl: canvas.toDataURL("image/png"), cleared: result.cleared, width, height, background: result.background, reason: result.reason };
}

function normalizeCastMember(raw, index = 0) {
  const name = String(raw?.name ?? "").trim().slice(0, 40) || `Character ${index + 1}`;
  const spriteUrl = sanitizeSpriteUrl(raw?.spriteUrl ?? raw?.portraitUrl ?? "");
  const talkingOpenSprite = sanitizeSpriteUrl(raw?.talkingOpenSprite ?? raw?.talkingOpenUrl ?? "");
  const talkingWideSprite = sanitizeSpriteUrl(raw?.talkingWideSprite ?? raw?.talkingWideUrl ?? "");
  const roster = rosterMemberById(String(raw?.id ?? slugId(name)));
  const member = {
    id: String(raw?.id ?? slugId(name)).toUpperCase().slice(0, 24),
    name,
    role: String(raw?.role ?? "").slice(0, 80),
    personality: String(raw?.personality ?? "").slice(0, 240),
    outfit: String(raw?.outfit ?? "").slice(0, 160),
    color: sanitizeColor(raw?.color, AVATAR_COLORS[index % AVATAR_COLORS.length]),
    portrait: sanitizeEmoji(raw?.portrait),
    spriteUrl,
    // Derived, never a gate: uploaded art always renders on stage/render
    // whenever present (any slot). Kept true-for-compat so saved projects
    // and legacy consumers see the sprite is live; the vector rig is only
    // the fallback when no sprite art exists.
    useSpriteArt: Boolean(spriteUrl || talkingOpenSprite || talkingWideSprite),
    preferSpriteArt: Boolean(spriteUrl || talkingOpenSprite || talkingWideSprite),
    // Optional multi-mouth talking slots (Cast settings): open-mouth frame
    // while speaking, wide-open frame on loud vowels — both ride the real
    // lip amplitude on stage and in the 1080p/Shorts renders.
    talkingOpenSprite,
    talkingWideSprite,
    talkingOpenWidth: clamp(Math.round(Number(raw?.talkingOpenWidth) || 0), 0, 10000),
    talkingOpenHeight: clamp(Math.round(Number(raw?.talkingOpenHeight) || 0), 0, 10000),
    talkingWideWidth: clamp(Math.round(Number(raw?.talkingWideWidth) || 0), 0, 10000),
    talkingWideHeight: clamp(Math.round(Number(raw?.talkingWideHeight) || 0), 0, 10000),
    // Uploaded sprite pixel size (set at upload time): lets the stage tell a
    // full-body sprite from a torso/head-only one (aspect < ~1.6), which gets
    // the articulated full-body rig behind it instead of floating legs-less.
    spriteWidth: clamp(Math.round(Number(raw?.spriteWidth) || 0), 0, 10000),
    spriteHeight: clamp(Math.round(Number(raw?.spriteHeight) || 0), 0, 10000),
    // Explicitly calibrated face anchor (percent), or null — never guessed.
    faceAnchorX: sanitizeFaceAnchor(raw?.faceAnchorX ?? raw?.spriteFaceAnchorX ?? raw?.faceX),
    faceAnchorY: sanitizeFaceAnchor(raw?.faceAnchorY ?? raw?.spriteFaceAnchorY ?? raw?.faceY),
    // Official-roster status is authoritative (Gabriel left / Duke right
    // anchor to Noah; Ames/James/Josh/Karen/Kev/Miles stay PROPOSED).
    canonStatus: roster?.canonStatus ?? (typeof raw?.canonStatus === "string" ? raw.canonStatus : ""),
    shoulderSlot: ["left", "right"].includes(roster?.shoulderSlot ?? raw?.shoulderSlot) ? (roster?.shoulderSlot ?? raw.shoulderSlot) : "",
    expression: sanitizeExpression(raw?.expression),
    voice: typeof raw?.voice === "string" && raw.voice ? raw.voice : DEFAULT_VOICE_POOL[index % DEFAULT_VOICE_POOL.length],
    edgeVoice: isEdgeVoiceId(raw?.edgeVoice) ? raw.edgeVoice : (CAST_EDGE_VOICES[String(raw?.id ?? slugId(name)).toUpperCase()] ?? edgeVoiceForCast({voice: raw?.voice})),
    speed: sanitizeSpeed(raw?.speed),
    pitch: sanitizePitch(raw?.pitch),
  };
  // Teen cast always loads with the younger-teen profile (1.15x tempo,
  // +2 semitones) so saved projects migrate on open; Pastor Mike is untouched.
  if (TEEN_VOICE_IDS.has(member.id)) {
    member.speed = TEEN_VOICE_SPEED;
    member.pitch = TEEN_VOICE_PITCH;
  }
  return member;
}

function normalizeProp(raw, index = 0) {
  return {
    id: String(raw?.id ?? uid("prop")),
    name: String(raw?.name ?? "Prop").slice(0, 40),
    icon: sanitizeEmoji(raw?.icon, "📦"),
    x: clamp(Number(raw?.x) || 15 + (index * 17) % 70, 2, 98),
    y: clamp(Number(raw?.y) || 74, 8, 96),
    scale: clamp(Number(raw?.scale) || 1, 0.4, 3),
  };
}

function normalizePlacement(raw) {
  return {
    castId: String(raw.castId),
    x: clamp(Number(raw.x) || 50, 2, 98),
    y: clamp(Number(raw.y) || 78, 8, 96),
    scale: clamp(Number(raw.scale) || 1, 0.4, 2.5),
    expression: EXPRESSION_BY_KEY[raw?.expression] ? raw.expression : "",
    pose: sanitizeStagePose(raw?.pose ?? raw?.action),
  };
}

function legacyWeatherFor(timeOfDay, weatherOverlay) {
  if (weatherOverlay && weatherOverlay !== "clear") return weatherOverlay;
  if (timeOfDay === "night") return "night";
  if (timeOfDay === "sunset") return "sunset";
  if (timeOfDay === "day") return "sunny";
  return "clear";
}

function makeScene(name, backdropPreset = "custom") {
  const preset = PRESET_BY_KEY[backdropPreset] ? backdropPreset : "custom";
  return {
    id: uid("scene"),
    name: String(name ?? "New Scene").slice(0, 60),
    backdropPreset: preset,
    backdropPrompt: "",
    backdropImageUrl: "",
    paintedBackgroundUrl: "",
    paintedBackdropSeed: null,
    paintedBackdropSource: "",
    camera: "wide",
    weather: "clear",
    location: normalizeLocation(null, preset),
    timeOfDay: "day",
    weatherOverlay: "clear",
    props: [],
    placements: [],
    shoulderLeftId: "",
    shoulderRightId: "",
  };
}

function normalizeScene(raw) {
  const scene = makeScene(raw?.name, raw?.backdropPreset);
  scene.id = String(raw?.id ?? scene.id);
  scene.backdropPrompt = String(raw?.backdropPrompt ?? "").slice(0, 300);
  scene.backdropImageUrl = sanitizeBackdropUrlValue(raw?.backdropImageUrl);
  scene.paintedBackgroundUrl = sanitizeBackdropUrlValue(raw?.paintedBackgroundUrl) || sanitizeBackdropUrlValue(raw?.paintedBackdropUrl);
  if (!scene.backdropImageUrl && scene.paintedBackgroundUrl) scene.backdropImageUrl = scene.paintedBackgroundUrl;
  scene.paintedBackdropSeed = Number.isFinite(Number(raw?.paintedBackdropSeed ?? raw?.paintedSeed))
    && (raw?.paintedBackdropSeed !== undefined || raw?.paintedSeed !== undefined)
    ? Math.abs(Math.trunc(Number(raw?.paintedBackdropSeed ?? raw?.paintedSeed))) : null;
  scene.paintedBackdropSource = String(raw?.paintedBackdropSource ?? raw?.paintedSource ?? "").slice(0, 40);
  if (CAMERAS.some((c) => c.key === raw?.camera)) scene.camera = raw.camera;
  // Time-of-day + weather overlay are independent axes; legacy `weather`
  // seeds both (night/sunset/sunny -> time of day, rain/snow/fog -> overlay).
  let timeOfDay = TIME_OF_DAY_BY_KEY[raw?.timeOfDay] ? raw.timeOfDay : null;
  let weatherOverlay = WEATHER_BY_KEY[raw?.weatherOverlay] ? raw.weatherOverlay : null;
  if (WEATHERS.some((w) => w.key === raw?.weather)) {
    if (!timeOfDay) timeOfDay = { night: "night", sunset: "sunset", sunny: "day", clear: "day" }[raw.weather] ?? null;
    if (!weatherOverlay) weatherOverlay = { rain: "rain", snow: "snow", fog: "fog" }[raw.weather] ?? null;
  }
  scene.timeOfDay = timeOfDay ?? "day";
  scene.weatherOverlay = weatherOverlay ?? "clear";
  scene.weather = legacyWeatherFor(scene.timeOfDay, scene.weatherOverlay);
  scene.location = normalizeLocation(raw?.location, scene.backdropPreset);
  scene.props = (Array.isArray(raw?.props) ? raw.props : []).slice(0, 80).map(normalizeProp);
  scene.placements = (Array.isArray(raw?.placements) ? raw.placements : []).slice(0, 80)
    .filter((p) => p?.castId).map(normalizePlacement);
  scene.shoulderLeftId = String(raw?.shoulderLeftId ?? "").slice(0, 24);
  scene.shoulderRightId = String(raw?.shoulderRightId ?? "").slice(0, 24);
  return scene;
}

function spreadX(index, total) {
  if (total <= 1) return 50;
  return clamp(14 + (index * 72) / Math.max(1, total - 1), 8, 92);
}

function placementsForCastIds(castIds, cast) {
  const byId = Object.fromEntries(cast.map((m) => [m.id, m]));
  const ids = [...new Set(castIds)].filter((id) => byId[id]);
  return ids.map((id, i) => ({ castId: id, x: spreadX(i, ids.length), y: 88, scale: 1 }));
}

// Scene-accurate show-bible casting: who is actually in each hero set.
// Gabriel/Duke are never placed in the lineup — they pop in beside Noah's
// shoulders via the scene's shoulder slots whenever Noah is on stage.
const SCENE_CAST_BY_PRESET = {
  bedroom: ["NOAH"],
  hallway: ["NOAH", "GRACE", "CALEB"],
  school: ["NOAH", "GRACE", "CALEB"],
  coffeeShop: ["NOAH", "GRACE", "CALEB"],
  youthRoom: ["PASTORMIKE", "NOAH", "GRACE", "CALEB"],
  townSquare: ["NOAH", "GRACE", "CALEB"],
  suburban: ["NOAH", "GRACE", "CALEB"],
  newsDesk: ["PASTORMIKE", "GRACE", "NOAH"],
  newsStudio: ["PASTORMIKE", "GRACE", "NOAH"],
  campground: ["PASTORMIKE", "NOAH", "GRACE", "CALEB"],
  carInterior: ["NOAH", "GRACE", "CALEB"],
  cafe: ["NOAH", "GRACE", "CALEB"],
  dinerBooth: ["NOAH", "GRACE", "CALEB"],
  diner: ["NOAH", "GRACE", "CALEB"],
  churchSanctuary: ["PASTORMIKE", "NOAH", "GRACE"],
  houseExterior: ["NOAH", "GRACE"],
  mall: ["GRACE", "NOAH", "CALEB"],
  arcade: ["CALEB", "NOAH", "GRACE"],
  library: ["NOAH", "GRACE", "CALEB"],
  gym: ["NOAH", "CALEB", "GRACE"],
  theater: ["NOAH", "CALEB", "GRACE"],
  farm: ["NOAH", "CALEB", "GRACE"],
};
function castIdsForPreset(preset, cast) {
  const wanted = SCENE_CAST_BY_PRESET[preset] ?? [];
  const present = new Set(cast.map((m) => m.id));
  const ids = wanted.filter((id) => present.has(id));
  return ids.length ? ids : cast.slice(0, 1).map((m) => m.id);
}
function placementsForScenePreset(preset, cast) {
  return placementsForCastIds(castIdsForPreset(preset, cast), cast);
}
function defaultScenes() {
  // THE GOOD SIDE show bible sets — each scene stages only its own cast
  // (never the whole cast in a lineup), with Gabriel (left shoulder) and
  // Duke (right shoulder) popped in beside Noah by default.
  const scenes = [
    makeScene("Noah's Bedroom", "bedroom"),
    makeScene("New Hope High School Hallway", "hallway"),
    makeScene("Grind Coffee Shop", "coffeeShop"),
    makeScene("Church Youth Room", "youthRoom"),
    makeScene("New Hope Town Square", "townSquare"),
    makeScene("New Hope Evening News Studio", "newsStudio"),
    makeScene("Car Interior", "carInterior"),
    makeScene("Church Lobby", "churchSanctuary"),
  ];
  scenes[0].props = [
    { id: uid("prop"), name: "Notebook", icon: "📓", x: 38, y: 74, scale: 1.1 },
    { id: uid("prop"), name: "Lamp", icon: "💡", x: 62, y: 72, scale: 1.2 },
  ];
  scenes[1].props = [
    { id: uid("prop"), name: "Backpack", icon: "🎒", x: 14, y: 84, scale: 1.2 },
    { id: uid("prop"), name: "Books", icon: "📚", x: 86, y: 82, scale: 1.2 },
  ];
  scenes[2].props = [
    { id: uid("prop"), name: "Coffee cup", icon: "☕", x: 24, y: 82, scale: 1.2 },
    { id: uid("prop"), name: "Pastries", icon: "🥐", x: 72, y: 80, scale: 1.2 },
  ];
  scenes[3].props = [
    { id: uid("prop"), name: "Sofa", icon: "🛋️", x: 16, y: 86, scale: 1.5 },
    { id: uid("prop"), name: "Guitar", icon: "🎸", x: 88, y: 80, scale: 1.3 },
    { id: uid("prop"), name: "Bible", icon: "📖", x: 66, y: 86, scale: 1 },
  ];
  scenes[3].timeOfDay = "night";
  scenes[3].weather = "night";
  scenes[4].props = [
    { id: uid("prop"), name: "Red pickup truck", icon: "🛻", x: 82, y: 78, scale: 1.4 },
    { id: uid("prop"), name: "Lamp post", icon: "💡", x: 10, y: 66, scale: 1.2 },
  ];
  scenes[4].timeOfDay = "sunset";
  scenes[4].weather = "sunset";
  scenes[5].props = [
    { id: uid("prop"), name: "Microphone", icon: "🎤", x: 38, y: 82, scale: 1.2 },
    { id: uid("prop"), name: "Studio light", icon: "💡", x: 12, y: 60, scale: 1.2 },
  ];
  for (const scene of scenes) {
    scene.placements = placementsForScenePreset(scene.backdropPreset, DEFAULT_CAST);
    scene.shoulderLeftId = "GABRIEL";
    scene.shoulderRightId = "DUKE";
  }
  return scenes;
}

// ---------------------------------------------------------------------------
// Multi-show universe: unlimited shows × S01–S20 seasons × unlimited episodes.
// Each episode is a complete production snapshot (cast, scenes, script,
// voices, mixer, extracted shorts) so a spin-off never touches another show's
// work. The flat component state below is the *active episode working copy*;
// switching shows/seasons/episodes snapshots the working copy into the
// universe first, then loads the target episode into the flat state.
// ---------------------------------------------------------------------------
// Render modes: "google-ai-motion" (Gemini Omni / Vertex Veo 3.1 scene clips
// chained through the Remotion edit; "ai" is its short alias) vs "fast-2d"
// (the clean local 2D stage, also the automatic fallback). ONLINE AI MOTION
// IS THE DEFAULT WHEN A GEMINI KEY IS SAVED: whenever the AI Brain Vault
// reports a configured Gemini key (or a configured Vertex project + token),
// fresh/reopened episodes default to Google AI Motion ("ai") so scenes
// generate real online AI motion clips. The render still falls back to the
// Local 2D Studio ("2d", canonical "fast-2d") automatically when Google AI
// is offline or quota-limited (server-side in src/lib/sitcom-render.mjs),
// and the director can toggle back to Local 2D Studio at any time — an
// explicit in-session toggle is never overridden by the default. Without a
// saved key the default stays Local 2D Studio. Server-side
// normalizeRenderMode (src/lib/veo-video.mjs) folds "ai"/"2d" onto the same
// canonical values.
const RENDER_MODE_LOCAL_2D = "2d";
const RENDER_MODE_GOOGLE_AI_MOTION = "google-ai-motion";
const RENDER_MODE_AI = "ai";
const DEFAULT_RENDER_MODE = RENDER_MODE_LOCAL_2D;
// Full episodes always (re)open as the 1920x1080 horizontal Main Episode.
const FULL_EPISODE_SHOW_FORMAT = "episode";
function normalizeRenderModeValue(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw.includes("2d") || raw.includes("local")) return "fast-2d";
  if (raw === RENDER_MODE_AI || raw === "google-ai" || raw.includes("google") || raw.includes("gemini") || raw.includes("omni") ||
      raw.includes("veo") || raw.includes("vertex") || raw.includes("ai-motion") || raw.includes("ai motion")) {
    return RENDER_MODE_GOOGLE_AI_MOTION;
  }
  return "fast-2d";
}

// True when the vault status says online Google AI generation can run: a
// saved Gemini API key, or Vertex AI credentials (project + access token).
function googleAiMotionConfigured(configured) {
  return Boolean(configured?.gemini || configured?.vertexConfigured
    || (configured?.vertexProject && configured?.vertexAccessToken));
}

// Full-episode render-mode default: with a saved Gemini key the episode
// opens in Google AI Motion ("ai") at 1920x1080; without one it opens in
// Local 2D Studio ("2d") unless a saved explicit choice says otherwise.
// (An explicit toggle made in the current session is honored by the caller
// via renderModeExplicitRef and never reaches this default.)
function normalizeFullEpisodeRenderMode(savedValue, geminiConfigured = false) {
  if (geminiConfigured) return RENDER_MODE_GOOGLE_AI_MOTION;
  const saved = typeof savedValue === "string" && savedValue.trim() ? savedValue : DEFAULT_RENDER_MODE;
  return normalizeRenderModeValue(saved);
}

// A saved 9:16 "short" format (autosaved after Load Short / Auto-Extract)
// must never trap a full episode in vertical mode: full episodes (re)open
// horizontal at 1920x1080 — "episode", or the equally horizontal 1920x1080
// "news" format when that was saved. Vertical Shorts stay one explicit
// toggle / Load Short / Export Best 30s Short away within the session.
function normalizeFullEpisodeShowFormat(savedValue) {
  const saved = SHOW_FORMAT_BY_KEY[savedValue];
  return saved && saved.ratio === "16:9" ? saved.key : FULL_EPISODE_SHOW_FORMAT;
}

function normalizeEpisodeRecord(raw, { seasonFallback = 1, numberFallback = 1 } = {}) {
  const cast = (Array.isArray(raw?.cast) ? raw.cast.map(normalizeCastMember) : [])
    .filter((m, i, arr) => m.id && arr.findIndex((x) => x.id === m.id) === i);
  const scenes = (Array.isArray(raw?.scenes) ? raw.scenes.map(normalizeScene) : []);
  const season = clamp(Math.round(Number(raw?.season) || seasonFallback), 1, MAX_SEASONS);
  const episodeNumber = clamp(Math.round(Number(raw?.episodeNumber) || numberFallback), 1, 999);
  // Full-length scripts with no character cap — 6,000+ word episodes paste
  // and autosave whole.
  const scriptText = typeof raw?.scriptText === "string" && raw.scriptText ? raw.scriptText : DEFAULT_SCRIPT;
  return {
    id: String(raw?.id ?? uid("ep")),
    season,
    episodeNumber,
    title: String(raw?.title ?? raw?.episodeTitle ?? "").slice(0, 80) || `Episode ${episodeNumber}`,
    cast: cast.length ? cast : DEFAULT_CAST.map((m) => ({ ...m })),
    scenes: scenes.length ? scenes : defaultScenes(),
    activeSceneId: scenes.some((s) => s.id === raw?.activeSceneId) ? raw.activeSceneId : (scenes[0]?.id ?? ""),
    scriptText,
    // No narrator voice exists in this show — the field is kept empty only so
    // older saved projects/loaders keep a stable shape.
    narratorVoice: "",
    ollamaUrl: typeof raw?.ollamaUrl === "string" && raw.ollamaUrl ? raw.ollamaUrl : "http://127.0.0.1:11434",
    ollamaModel: typeof raw?.ollamaModel === "string" ? raw.ollamaModel : "",
    directorProvider: ["auto", "ollama", "openrouter", "local"].includes(raw?.directorProvider) ? raw.directorProvider : "auto",
    // Saved render mode is preserved here (a bare "ai" now means Google AI
    // Motion); the vault-aware default — Google AI Motion ("ai") whenever a
    // Gemini key is saved, Local 2D Studio ("2d") otherwise — is applied
    // when the episode is loaded into live state (see loadEpisodeIntoState
    // and the vault-status effect), since the saved key is only known once
    // the vault status loads. A saved 9:16 short format still never traps a
    // full episode in vertical mode.
    renderMode: normalizeRenderModeValue(raw?.renderMode ?? raw?.videoMode ?? DEFAULT_RENDER_MODE),
    showFormat: normalizeFullEpisodeShowFormat(raw?.showFormat),
    episodeTitle: typeof raw?.episodeTitle === "string" ? raw.episodeTitle.slice(0, 120) : "",
    // Clean TV frame: the corner watermark badge is never drawn, whatever an
    // older saved project asked for.
    watermarkText: "",
    watermarkCorner: "top-right",
    copyrightHolder: typeof raw?.copyrightHolder === "string" && raw.copyrightHolder.trim() ? raw.copyrightHolder.slice(0, 80) : "Western Wildlife Studio",
    mixer: normalizeMixer(raw?.mixer),
    shorts: (Array.isArray(raw?.shorts) ? raw.shorts : []).slice(0, 40).map((s, i) => normalizeShort(s, i)),
  };
}

function normalizeShow(raw, fallbackName = "THE GOOD SIDE") {
  const episodesRaw = Array.isArray(raw?.episodes) ? raw.episodes : [];
  const episodes = episodesRaw.map((ep, i) => normalizeEpisodeRecord(ep, { seasonFallback: 1, numberFallback: i + 1 }));
  if (!episodes.length) episodes.push(normalizeEpisodeRecord({ title: "New Hope Pilot" }, { seasonFallback: 1, numberFallback: 1 }));
  // De-duplicate episode ids inside the show.
  const seen = new Set();
  for (const ep of episodes) { while (seen.has(ep.id)) ep.id = uid("ep"); seen.add(ep.id); }
  return {
    id: String(raw?.id ?? uid("show")),
    name: String(raw?.name ?? "").trim().slice(0, 80) || fallbackName,
    createdAt: String(raw?.createdAt ?? new Date().toISOString()),
    episodes,
  };
}

function normalizeShort(raw, index = 0) {
  return {
    id: String(raw?.id ?? uid("short")),
    title: String(raw?.title ?? `Viral Short ${index + 1}`).slice(0, 120),
    description: String(raw?.description ?? "").slice(0, 600),
    hashtags: String(raw?.hashtags ?? "#shorts").slice(0, 200),
    scriptText: String(raw?.scriptText ?? ""),
    score: clamp(Math.round(Number(raw?.score) || 0), 0, 100),
    speakers: (Array.isArray(raw?.speakers) ? raw.speakers : []).slice(0, 8).map((s) => String(s).slice(0, 24)),
    sourceHeading: String(raw?.sourceHeading ?? "").slice(0, 120),
  };
}

function defaultUniverse() {
  const show = normalizeShow({
    id: "show-the-good-side",
    name: "THE GOOD SIDE",
    episodes: [normalizeEpisodeRecord({
      id: "ep-tgs-s01e01", season: 1, episodeNumber: 1, title: "New Hope Pilot",
      cast: DEFAULT_CAST.map((m) => ({ ...m })), scenes: defaultScenes(),
      scriptText: DEFAULT_SCRIPT, episodeTitle: "THE GOOD SIDE — New Hope Pilot",
    })],
  });
  return { version: UNIVERSE_VERSION, shows: [show], activeShowId: show.id, activeEpisodeId: show.episodes[0].id };
}

function normalizeUniverse(data) {
  if (!data || typeof data !== "object") return null;
  let showsRaw = null;
  if (Array.isArray(data.shows)) showsRaw = data.shows;
  else if (data.show && typeof data.show === "object") showsRaw = [data.show];
  else if (Array.isArray(data.episodes) || Array.isArray(data.cast)) showsRaw = [data];
  if (!showsRaw || !showsRaw.length) return null;
  const shows = showsRaw.map((s, i) => normalizeShow(s, i === 0 ? "THE GOOD SIDE" : `Show ${i + 1}`))
    .filter((s, i, arr) => arr.findIndex((x) => x.id === s.id) === i);
  if (!shows.length) return null;
  const activeShow = shows.find((s) => s.id === data.activeShowId) ?? shows[0];
  const activeEpisode = activeShow.episodes.find((e) => e.id === data.activeEpisodeId) ?? activeShow.episodes[0];
  return { version: UNIVERSE_VERSION, shows, activeShowId: activeShow.id, activeEpisodeId: activeEpisode.id };
}

function loadUniverse() {
  try {
    // v4 multi-show universe first; v3/v2 single projects migrate forward as
    // THE GOOD SIDE S01E01 so nobody loses work.
    const rawV4 = localStorage.getItem(STORAGE_KEY);
    if (rawV4) {
      const universe = normalizeUniverse(JSON.parse(rawV4));
      if (universe) return universe;
    }
    const rawLegacy = localStorage.getItem(LEGACY_STORAGE_KEY) ?? localStorage.getItem(LEGACY2_STORAGE_KEY);
    if (rawLegacy) {
      const data = JSON.parse(rawLegacy);
      if (data && typeof data === "object" && (Array.isArray(data.cast) || Array.isArray(data.scenes))) {
        const universe = normalizeUniverse({ shows: [{ name: "THE GOOD SIDE", episodes: [{ ...data, season: 1, episodeNumber: 1, title: typeof data.episodeTitle === "string" && data.episodeTitle ? data.episodeTitle : "New Hope Pilot" }] }] });
        if (universe) return universe;
      }
    }
  } catch { /* fall through to the fresh show bible */ }
  return defaultUniverse();
}

function seasonLabel(season) {
  return "S" + String(clamp(Math.round(Number(season) || 1), 1, MAX_SEASONS)).padStart(2, "0");
}
function episodeCode(episode) {
  return `${seasonLabel(episode?.season)}E${String(clamp(Math.round(Number(episode?.episodeNumber) || 1), 1, 999)).padStart(2, "0")}`;
}

const ENV_RULES = [
  [/campground|campsite|\btent\b|bonfire|woodsy|in the woods/i, "campground"],
  [/car interior|inside (?:the )?car|back ?seat|passenger seat|shotgun/i, "carInterior"],
  [/\bmall\b|food court|shopping center/i, "mall"],
  [/arcade|pinball|air hockey|video game cabinets/i, "arcade"],
  [/church lobby|church foyer|\bfoyer\b|narthex/i, "churchSanctuary"],
  [/sanctuary|\bpews\b|church service|chapel|cathedral/i, "churchSanctuary"],
  [/diner booth|restaurant booth|\bbooth\b/i, "diner"],
  [/front porch|on the porch|house exterior|front steps|driveway/i, "houseExterior"],
  [/\blibrary\b|book stacks|reading room/i, "library"],
  [/gymnasium|bleachers|pep rally/i, "gym"],
  [/theater stage|theatre stage|school play|talent show|auditorium/i, "theater"],
  [/\bfarm\b|\bbarn\b|hay bales/i, "farm"],
  [/evening news|news desk|news segment|new hope news/i, "newsDesk"],
  [/noah'?s bedroom|bedroom/i, "bedroom"],
  [/grind coffee|gossip coffee|coffee shop/i, "coffeeShop"],
  [/school hallway|school corridor|high school hallway/i, "hallway"],
  [/town square/i, "townSquare"],
  [/new hope high|high school/i, "school"],
  [/youth group|youth room|church youth/i, "youthRoom"],
  [/suburban street|new hope street|outside.*oak trees|oak trees/i, "suburban"],
  [/city street|downtown|on the street|busy street/i, "street"],
  [/forest|woods|clearing|in the trees/i, "forest"],
  [/beach|seashore|shoreline/i, "beach"],
  [/news studio|tv studio|broadcast studio|newsroom/i, "newsStudio"],
  [/kitchen/i, "kitchen"],
  [/living room/i, "livingRoom"],
  [/backyard|patio|garden/i, "patio"],
  [/\bpark\b/i, "park"],
  [/diner|restaurant|caf[eé]/i, "diner"],
  [/office|workplace/i, "office"],
  [/classroom|school/i, "classroom"],
  [/garage|workshop/i, "garage"],
  [/mountain|highway|road trip/i, "mountainRoad"],
  [/1849|old west|saloon|western town/i, "cutaway1849"],
  [/street|road|crosswalk/i, "street"],
];

function matchPresetKey(text) {
  const found = ENV_RULES.find(([pattern]) => pattern.test(String(text ?? "")));
  return found ? found[1] : null;
}

function detectWeather(text) {
  const t = String(text ?? "").toLowerCase();
  if (/\brain(ing|y)?\b|storm|shower/.test(t)) return "rain";
  if (/\bsnow|snowing|blizzard/.test(t)) return "snow";
  if (/\bfog|misty/.test(t)) return "fog";
  if (/\bnight|midnight|evening stars/.test(t)) return "night";
  if (/\bsunset|dusk|golden hour/.test(t)) return "sunset";
  if (/\bsunny|sunshine|bright sun/.test(t)) return "sunny";
  return null;
}

function detectCamera(text) {
  const t = String(text ?? "").toLowerCase();
  if (/split[- ]screen/.test(t)) return "gabriel-duke-split";
  if (/dramatic zoom|zoom in/.test(t)) return "dramatic-zoom";
  if (/two[- ]shot/.test(t)) return "medium-two-shot";
  if (/establishing/.test(t)) return "wide-establishing";
  if (/close-?up/.test(t)) return "close-up";
  if (/over[- ]the[- ]shoulder|over[- ]shoulder/.test(t)) return "over-shoulder";
  if (/aerial|drone|bird'?s[- ]eye|from above/.test(t)) return "aerial";
  if (/medium shot/.test(t)) return "medium";
  if (/wide shot|wide angle/.test(t)) return "wide";
  return null;
}

const PROP_RULES = [
  [/pickup|pick-up truck/, (t) => (/\bred\b/i.test(t) ? "Red pickup truck" : "Pickup truck"), "🛻", 1.5],
  [/\bpickup\b/, () => "Pickup truck", "🛻", 1.5],
  [/\btruck\b/, () => "Truck", "🚚", 1.4],
  [/\btrees\b/, () => "Tree", "🌲", 1.2, 3],
  [/\btree\b/, () => "Tree", "🌲", 1.2, 1],
  [/\bcars?\b/, () => "Car", "🚗", 1.4],
  [/bicycle|\bbike\b/, () => "Bicycle", "🚲", 1.2],
  [/\bbuildings?\b|skyscraper/, () => "Building", "🏢", 1.3],
  [/traffic light/, () => "Traffic light", "🚦", 1.2],
  [/\bbench\b/, () => "Bench", "🪑", 1.2],
  [/\bsofa\b|\bcouch\b/, () => "Sofa", "🛋️", 1.5],
  [/\bdog\b|puppy/, () => "Dog", "🐶", 1.1],
  [/\bcat\b|kitten/, () => "Cat", "🐱", 1],
  [/\bhorse\b/, () => "Horse", "🐴", 1.3],
  [/\blamp\b/, () => "Lamp", "💡", 1.1],
  [/television|\btv\b/, () => "TV", "📺", 1.3],
  [/\bcoffee\b/, () => "Coffee cup", "☕", 1],
  [/\bpizza\b/, () => "Pizza", "🍕", 1.1],
  [/\bphone\b/, () => "Phone", "📱", 1],
  [/\bguitar\b/, () => "Guitar", "🎸", 1.2],
  [/\brocket\b/, () => "Rocket", "🚀", 1.3],
  [/\bumbrella\b|parasol/, () => "Umbrella", "⛱️", 1.3],
  [/flowers?/, () => "Flowers", "🌷", 1],
  [/campfire|\bfire\b/, () => "Campfire", "🔥", 1.2],
  [/\btent\b/, () => "Tent", "⛺", 1.6],
  [/shopping bags|mall haul/, () => "Shopping bags", "🛍️", 1.1],
  [/arcade cabinet|game cabinet/, () => "Arcade cabinet", "🕹️", 1.4],
  [/hymnal|\bpews?\b/, () => "Hymnal", "📖", 1],
  [/\bplate\b|pancakes?/, () => "Plate", "🍽️", 1.1],
  [/milkshake|fries/, () => "Milkshake", "🥤", 1],
  [/marshmallow/, () => "Marshmallow stick", "🍢", 1],
  [/microphone|\bmic\b/, () => "Microphone", "🎤", 1.2],
  [/\btable\b/, () => "Dinner table", "🍽️", 1.4],
];

function detectPropsFromText(text) {
  const t = String(text ?? "");
  const props = [];
  for (const [pattern, nameOf, icon, scale, count] of PROP_RULES) {
    if (!pattern.test(t)) continue;
    const n = count ?? 1;
    for (let i = 0; i < n; i++) {
      props.push({
        name: nameOf(t), icon,
        x: clamp(12 + props.length * 16, 8, 90),
        y: 70 + (props.length % 2) * 8,
        scale: scale ?? 1,
      });
    }
  }
  return props;
}

// --- Script headings, stage-scene resolution & pasted-episode fidelity ------
// The live stage must follow the script: every dialogue line carries the
// heading of the block it belongs to (sceneHeading) so playback can switch
// the backdrop/cast to that scene automatically. These helpers resolve a
// heading ("SCENE 2: Church Lobby - Morning") to a project scene, build an
// ephemeral scene when the script names a set the project has not built
// yet, and extract a pasted episode verbatim for the offline director.
function headingSceneName(heading) {
  const sceneHeader = parseSceneHeader(heading);
  if (sceneHeader) return sceneHeader.location;
  return String(heading ?? "")
    .replace(/^SCENE\s*\d*\s*:\s*/i, "")
    .replace(/^(INT\.|EXT\.)\s*/i, "")
    .split(" - ")[0]
    .trim();
}

function stripNarratorScriptLines(text) {
  if (typeof text !== "string") return text;
  return text.split(/\r?\n/).filter((line) => {
    const match = /^\s*\[([^\]]+)\]/.exec(line);
    if (!match) return true;
    const speaker = match[1].trim().split(/\s+/)[0].toUpperCase().replace(/[^A-Z0-9]/g, "");
    return speaker !== "NARRATOR";
  }).join("\n");
}

function titleFromEpisodePrompt(prompt) {
  const text = String(prompt ?? "");
  const titled = /\bTITLE\s*:\s*(.+)$/im.exec(text);
  if (titled?.[1]?.trim()) return titled[1].trim().slice(0, 120);
  const quoted = /["“]([^"”]{3,70})["”]/.exec(text);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const called = /\b(?:episode|story|script|sketch)\s+(?:called|named|titled)\s+([A-Z][A-Za-z0-9'& ]{2,60})/.exec(text)
    ?? /\bcalled\s+([A-Z][A-Za-z0-9'& ]{2,60})/.exec(text);
  if (called?.[1]?.trim()) return called[1].trim().replace(/\s+(about|where|when|with)\s+.*$/i, "");
  const afterEpisode = /\bepisode\b[^A-Z]{0,24}([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){1,5})/.exec(text);
  if (afterEpisode?.[1]?.trim()) return afterEpisode[1].trim();
  const bareTitle = /^["“]?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){1,5})["”]?\s*[:\-—]/.exec(text.trim());
  return bareTitle?.[1]?.trim() || "";
}

// Extract a pasted episode (TITLE/SCENE headings + [SPEAKER] lines) verbatim,
// the same deterministic guardrail the server director applies — used by the
// offline rules director so a paste is never replaced with generic banter.
function pastedScriptFromPrompt(prompt) {
  const text = String(prompt ?? "");
  const kept = [];
  const blocks = [];
  let current = null;
  let dialogueCount = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^TITLE\s*:/i.test(line)) { kept.push(line); continue; }
    const sceneHeader = parseSceneHeader(line);
    if (sceneHeader) {
      kept.push(line);
      current = { heading: line, sceneName: sceneHeader.location, time: sceneHeader.time, framing: sceneHeader.framing, speakers: [] };
      blocks.push(current);
      continue;
    }
    if (/^(SCENE\s*\d*\s*:|INT\.|EXT\.)/i.test(line)) {
      kept.push(line);
      current = { heading: line, sceneName: headingSceneName(line) || "Scene", speakers: [] };
      blocks.push(current);
      continue;
    }
    const match = /^\[([A-Za-z][A-Za-z0-9_ ]*)\](?:\s+[A-Za-z]+=[^\]]*)?\s*(.+)$/.exec(line);
    if (!match) continue;
    const speaker = match[1].trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
    if (!speaker || speaker === "SFX" || speaker === "NARRATOR") continue;
    dialogueCount++;
    kept.push(`[${speaker}] ${match[2].trim()}`);
    if (!current) { current = { heading: "", sceneName: "Opening", speakers: [] }; blocks.push(current); }
    if (!current.speakers.includes(speaker)) current.speakers.push(speaker);
  }
  if (!dialogueCount) return null;
  return { scriptText: kept.join("\n"), title: titleFromEpisodePrompt(text), blocks };
}

function sceneForHeading(heading, scenesList) {
  const clean = headingSceneName(heading).toLowerCase();
  if (!clean) return null;
  const byName = scenesList.find((s) => s.name.toLowerCase() === clean);
  if (byName) return byName;
  const byInclude = scenesList.find((s) => {
    const name = s.name.toLowerCase();
    return name && (clean.includes(name) || name.includes(clean));
  });
  if (byInclude) return byInclude;
  const preset = matchPresetKey(clean) ?? canonicalWorldPreset("", clean);
  if (preset && preset !== "custom") {
    return scenesList.find((s) => s.backdropPreset === preset || resolveBackdropKey(s) === preset) ?? null;
  }
  return null;
}

// Every character who belongs on the floor for this scene right now: the
// scene's saved placements UNION every speaker in the current script block
// (minus shoulder spirits, who pop in beside Noah). Positions stay as the
// user staged them unless speakers were added or figures overlap/stack —
// then everyone is re-spread cleanly across the floor line (y≈88) so the
// full cast stands in a row instead of only the first character at centre.
function stagePlacementsFor(scene, blockSpeakers, castList) {
  const castIds = new Set(castList.map((m) => m.id));
  const shoulderIds = new Set([scene?.shoulderLeftId, scene?.shoulderRightId].filter(Boolean));
  const placed = (scene?.placements ?? []).filter((p) => castIds.has(p.castId) && !shoulderIds.has(p.castId));
  const speakers = [...new Set(blockSpeakers ?? [])].filter((id) => castIds.has(id) && !shoulderIds.has(id));
  let ids = placed.map((p) => p.castId);
  for (const id of speakers) if (!ids.includes(id)) ids.push(id);
  if (!ids.length) ids = castIdsForPreset(scene?.backdropPreset ?? "custom", castList).filter((id) => !shoulderIds.has(id));
  if (!ids.length && castList.length) ids = [castList[0].id];
  const byId = Object.fromEntries(placed.map((p) => [p.castId, p]));
  const desired = ids.map((id, i) => byId[id]?.x ?? spreadX(i, ids.length));
  const order = ids.map((_, i) => i).sort((a, b) => desired[a] - desired[b]);
  const minGap = ids.length <= 1 ? 0 : Math.min(24, Math.max(10, 68 / (ids.length - 1)));
  let needsSpread = speakers.some((id) => !byId[id]);
  for (let k = 1; k < order.length; k++) {
    if (desired[order[k]] - desired[order[k - 1]] < minGap) needsSpread = true;
  }
  const spreadFor = (rank) => spreadX(rank, ids.length);
  return ids.map((castId, i) => {
    const existing = byId[castId];
    const rank = order.indexOf(i);
    return {
      castId,
      x: needsSpread ? spreadFor(rank) : clamp(existing?.x ?? desired[i], 6, 94),
      y: clamp(existing?.y && existing.y >= 80 ? existing.y : 88, 82, 92),
      scale: existing?.scale ?? 1,
      expression: existing?.expression ?? "",
      pose: existing?.pose ?? "",
    };
  });
}

// Uniform sprite framing (mirror of spriteLayoutFor in
// src/video/sitcom.jsx): a full-body sprite fills the standard figure
// height; a waist-up/bust sprite (aspect < 1.6 — or unknown legacy size,
// the safe default) is capped to the waist-up fraction of the figure
// over the rig's legs, so busts never render as giant heads.
const SPRITE_WAIST_UP_FRACTION = 0.53;
function spriteIsTorsoOnly(member) {
  const w = Number(member?.spriteWidth) || 0;
  const h = Number(member?.spriteHeight) || 0;
  if (!(w > 0 && h > 0)) return true;
  return h / w < 1.6;
}
function spriteHeightFraction(member) {
  return spriteIsTorsoOnly(member) ? SPRITE_WAIST_UP_FRACTION : 1;
}

function parseScript(text) {
  const dialogue = [];
  const blocks = [];
  const events = [];
  let current = { heading: "Opening", dialogue: [], sfx: [] };
  blocks.push(current);
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const sceneHeader = parseSceneHeader(line);
    if (sceneHeader) {
      current = { heading: line, sceneName: sceneHeader.location, sceneTime: sceneHeader.time, sceneFraming: sceneHeader.framing, dialogue: [], sfx: [] };
      blocks.push(current);
      continue;
    }
    const heading = /^(SCENE\s*\d*\s*:|TITLE:|INT\.|EXT\.)/i.test(line);
    if (heading && !/^\[/.test(line)) {
      current = { heading: line, dialogue: [], sfx: [] };
      blocks.push(current);
      continue;
    }
    // Soundboard cues: [SFX: Record Scratch] rides the timeline between
    // dialogue lines (dialogueIndex = how many lines precede it) so playback
    // fires the synthesized cue — with music ducked — right on beat.
    const sfxMatch = /^\[SFX:\s*([^\]]+)\]/i.exec(line);
    if (sfxMatch) {
      const label = sfxMatch[1].trim();
      const entry = { type: "sfx", label, sfxKey: sfxKeyForLabel(label), dialogueIndex: dialogue.length };
      events.push(entry);
      current.sfx.push(entry);
      continue;
    }
    const match = /^\[([^\]]+)\]\s*(.+)$/.exec(line);
    const tag = match ? parseBeatTag(match[1]) : null;
    if (match && tag) {
      // Per-beat blocking metadata rides the entry (pose/prop/emotion/eyeLineTarget);
      // it is stripped from the spoken text and drives pose/expression/eye-line.
      const entry = { speaker: tag.speaker, text: match[2].trim(), pose: tag.pose, prop: tag.prop, emotion: tag.emotion, eyeLineTarget: tag.eyeLineTarget, sceneHeading: current.heading, sceneName: current.sceneName || headingSceneName(current.heading), sceneTime: current.sceneTime || "", sceneFraming: current.sceneFraming || "" };
      dialogue.push(entry);
      current.dialogue.push(entry);
      events.push({ type: "dialogue", ...entry, dialogueIndex: dialogue.length - 1 });
    }
  }
  return { dialogue, blocks: blocks.filter((b) => b.heading !== "Opening" || b.dialogue.length || b.sfx.length), events };
}

// --- 1-click YouTube Shorts auto-slicer -------------------------------------
// Scores every 3–7 line window of the episode script for high-comedy beats:
// Gabriel-vs-Duke shoulder debates and New Hope Evening News headlines score
// highest, then rapid back-and-forth exchanges with a punchy final line.
function extractShortsFromScript(text, showName = "THE GOOD SIDE") {
  const { blocks } = parseScript(text);
  const candidates = [];
  const punchWord = /\b(wait|seriously|oh no|no way|forever|snacks?|breaking|headline|top story|weather|record|tonight)\b/i;
  blocks.forEach((block, blockIdx) => {
    const lines = block.dialogue;
    if (lines.length < 3) return;
    const headingClean = block.heading.replace(/^SCENE\s*\d*\s*:\s*/i, "").replace(/^TITLE:\s*/i, "").trim() || "New Hope";
    for (let start = 0; start + 3 <= lines.length; start++) {
      for (let size = 3; size <= 7 && start + size <= lines.length; size++) {
        const win = lines.slice(start, start + size);
        const speakers = [...new Set(win.map((l) => l.speaker))];
        let score = 0;
        const isShoulderDebate = speakers.includes("GABRIEL") && speakers.includes("DUKE");
        if (isShoulderDebate) score += 42;
        const isNews = /news|headline|evening news/i.test(headingClean)
          || (speakers.includes("PASTORMIKE") && /\b(breaking|top story|good evening|weather|headline|more at (eleven|six))\b/i.test(win.map((l) => l.text).join(" ")));
        if (isNews) score += 34;
        if (speakers.length >= 2) score += 10;
        let alternations = 0;
        for (let i = 1; i < win.length; i++) if (win[i].speaker !== win[i - 1].speaker) alternations++;
        if (alternations >= 2) score += 10;
        if (size >= 4) score += 4;
        let energy = 0;
        for (const line of win) {
          if (line.text.includes("?")) energy += 2;
          if (line.text.includes("!")) energy += 3;
          if (punchWord.test(line.text)) energy += 3;
          if (/\b(ha|haha|forever|run)\b/i.test(line.text)) energy += 2;
        }
        score += Math.min(14, energy);
        const avgLen = win.reduce((sum, l) => sum + l.text.length, 0) / win.length;
        if (avgLen <= 115) score += 8;
        if (win.reduce((sum, l) => sum + l.text.length, 0) <= 620) score += 8;
        if (score < 48) continue;
        const punch = [...win].reverse().find((l) => l.text.includes("!") || l.text.includes("?") || punchWord.test(l.text)) ?? win[win.length - 1];
        const punchText = punch.text.length > 92 ? punch.text.slice(0, 89).trimEnd() + "…" : punch.text;
        const title = isShoulderDebate
          ? `😇😈 Gabriel vs Duke: “${punchText}”`
          : isNews
            ? `🗞️ New Hope Evening News: “${punchText}”`
            : `🔥 ${headingClean.split(" - ")[0]}: “${punchText}”`;
        const scriptText = [
          `TITLE: ${title}`,
          "",
          `SCENE 1: ${headingClean}`,
          ...win.map((l) => `[${l.speaker}] ${l.text}`),
        ].join("\n");
        candidates.push({
          blockIdx, start, end: start + size, score: Math.round(score), title: title.slice(0, 120),
          description: `From ${showName} — ${headingClean}. ${speakers.join(" & ")} in ${size} lines: “${punchText}” Full episode on the channel!`.slice(0, 600),
          hashtags: ["#shorts", "#thegoodside", "#cartoon", ...speakers.map((s) => "#" + s.toLowerCase())].join(" ").slice(0, 200),
          scriptText, speakers, sourceHeading: headingClean,
        });
      }
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const cand of candidates) {
    const overlaps = picked.some((p) => p.blockIdx === cand.blockIdx && cand.start < p.end && p.start < cand.end);
    if (!overlaps) picked.push(cand);
    if (picked.length >= 6) break;
  }
  return picked.map((p, i) => normalizeShort({ ...p, id: uid("short") + "-" + i }, i));
}

function slugifyFileName(text) {
  return String(text ?? "short").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "short";
}

// 1-click 16:9 YouTube thumbnail: painted on a 1280×720 canvas from the
// Short's title/speakers, then downloaded as a PNG ready to upload.
function buildThumbnailDataUrl(short, showName = "THE GOOD SIDE") {
  const canvas = document.createElement("canvas");
  canvas.width = 1280; canvas.height = 720;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 1280, 720);
  grad.addColorStop(0, "#141A2E"); grad.addColorStop(0.55, "#5B3A14"); grad.addColorStop(1, "#0E2A3F");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = "rgba(245,158,11,0.20)";
  ctx.beginPath(); ctx.arc(150, 620, 260, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(6,182,212,0.18)";
  ctx.beginPath(); ctx.arc(1180, 90, 220, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#F59E0B";
  ctx.fillRect(48, 44, 8, 74);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 44px Arial, sans-serif";
  ctx.fillText(String(showName).toUpperCase().slice(0, 32), 76, 92);
  ctx.font = "700 25px Arial, sans-serif";
  ctx.fillStyle = "#FBBF24";
  const speakersLine = (short.speakers ?? []).join("  •  ");
  if (speakersLine) ctx.fillText(speakersLine.slice(0, 60), 76, 140);
  // Wrapped headline, up to 3 lines.
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 66px Arial, sans-serif";
  const words = String(short.title ?? "Viral Short").split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    const trial = current ? current + " " + word : word;
    if (ctx.measureText(trial).width > 1120 && current) { lines.push(current); current = word; }
    else current = trial;
    if (lines.length >= 3) break;
  }
  if (current && lines.length < 3) lines.push(current);
  lines.slice(0, 3).forEach((line, i) => ctx.fillText(line, 64, 260 + i * 80));
  ctx.fillStyle = "#E4572E";
  ctx.fillRect(0, 648, 1280, 72);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 34px Arial, sans-serif";
  ctx.fillText("▶ YOUTUBE SHORTS  •  9:16 VERTICAL EDIT INSIDE", 48, 696);
  return canvas.toDataURL("image/png");
}

function downloadFile(href, filename) {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const NEW_CHAR_POOL = [
  { name: "Uncle Hank", role: "Uncle (50s)", personality: "Warm-hearted teller of tall tales; turns every errand into a New Hope legend.", outfit: "Flannel shirt, lucky fishing cap", color: "#FB923C", portrait: "🧢", voice: "am_echo" },
  { name: "Uncle Ray", role: "Uncle (50s)", personality: "Cheerful chaos agent; arrives with snacks and a scheme.", outfit: "Hawaiian shirt and shorts", color: "#06B6D4", portrait: "🧢", voice: "am_echo" },
  { name: "Dr. Patel", role: "Doctor (40s)", personality: "Calm, funny, and impossible to panic.", outfit: "White coat over a sweater", color: "#38BDF8", portrait: "🩺", voice: "af_nicole" },
  { name: "Neighbor Zoe", role: "Neighbor (30s)", personality: "Nosy but kind; knows everyone's business.", outfit: "Denim jacket and tote bag", color: "#FACC15", portrait: "👩", voice: "af_kore" },
  { name: "Coach Dana", role: "Coach (40s)", personality: "Whistle-first motivational thunder.", outfit: "Tracksuit and whistle", color: "#4ADE80", portrait: "🏃", voice: "bf_isabella" },
  { name: "Grandma Rose", role: "Grandma (70s)", personality: "Tiny, sharp, and undefeated at cards.", outfit: "Floral cardigan", color: "#FB923C", portrait: "👵", voice: "af_jessica" },
  { name: "Cousin Milo", role: "Cousin (20s)", personality: "Perpetually late, permanently upbeat.", outfit: "Cap backwards, backpack", color: "#F472B6", portrait: "🧑", voice: "am_eric" },
];

const SCRIPT_LINE_POOL = [
  "Okay, everybody — new plan. No excuses this time.",
  "Wait, seriously? That is exactly what I was worried about.",
  "Did anyone else hear that? Please tell me that was just the house settling.",
  "I have a brilliant idea. It involves snacks and questionable decisions.",
  "This is going great. Nothing could possibly go wrong now.",
  "Remind me again why we agreed to this?",
  "Somebody write this down before our big moment gets away from us!",
  "See? Teamwork. Messy, loud, and completely unstoppable.",
  "New Hope rule number one: nobody faces a big day alone.",
  "I rehearsed this twelve times. In my head. Out loud once. It went… fine?",
  "Grace, please translate. Noah's overthinking again.",
  "That is either a sign, a coincidence, or Ezekiel with a whiteboard.",
];

const SHOULDER_SCRIPT = [
  ["NOAH", "Okay. Big moment. What do I do?"],
  ["GABRIEL", "Take a breath, be honest, and lead with kindness. You have got this, Noah."],
  ["DUKE", "Or — hear me out — hide behind the coffee shop menu board forever."],
  ["GABRIEL", "Duke! No hiding. Noah, remember who you want to be."],
  ["DUKE", "I am just saying, snacks are a valid emotional support strategy."],
  ["NOAH", "Kindness it is. Brave face on… mostly."],
  ["GABRIEL", "See? Easy."],
  ["DUKE", "Fine. But if it goes great, I get credit for the snack idea."],
];

const NEWS_SCRIPT = [
  ["PASTORMIKE", "Good evening, New Hope! Pastor Mike here with your Evening News — kindness first, gossip responsibly second."],
  ["GRACE", "Top story: local teen overthinks hallway greeting for a record nine minutes. More at eleven."],
  ["CALEB", "Weather update: sunny with a slight chance of me tripping over absolutely nothing. Carry an umbrella. And a helmet."],
  ["NOAH", "And in sports, the New Hope High Eagles are undefeated at believing in each other."],
  ["PASTORMIKE", "That is all for tonight, neighbors. Be brave, be kind, and we will see you tomorrow."],
];

// Deterministic offline director: same plan shape the AI providers return,
// so applyDirectorPlan handles both paths identically.
function buildLocalDirectorPlan(prompt, cast, activeScene) {
  const text = String(prompt ?? "");
  const lower = text.toLowerCase();
  const plan = { summary: "", castAdd: [], scenesAdd: [], placeAllCast: false };
  const actions = [];

  // --- CREATE EPISODE one-command production (deterministic 9-step plan) --
  // "CREATE EPISODE: The Good Side — Episode <N> — <Premise>" writes the
  // multi-scene screenplay, validates continuity vs the official 12
  // (Ames/James/Josh/Karen/Kev/Miles flagged PROPOSED / NOT CANON unless
  // approved inline), and builds the scene list/storyboard at 1920x1080.
  const createEpisodeParsed = parseCreateEpisodeCommand(text);
  if (createEpisodeParsed) {
    const built = buildCreateEpisodePlan(createEpisodeParsed);
    plan.castAdd = built.castAdd.map((m) => ({
      id: m.id, name: m.name, role: m.role, personality: m.personality, outfit: m.outfit,
      color: m.color, portrait: m.portrait, voice: m.voice, edgeVoice: m.edgeVoice,
      sapiVoice: m.sapiVoices?.[0] ?? "", speed: m.speed, pitch: m.pitch,
      canonStatus: m.canonStatus, shoulderSlot: m.shoulderSlot ?? "",
    }));
    plan.scenesAdd = built.scenesAdd.map(({ _index, ...scene }) => scene);
    plan.showFormat = "episode";
    plan.episodeTitle = built.title;
    plan.scriptText = built.scriptText;
    plan.activeSceneName = plan.scenesAdd[0]?.name;
    plan.createEpisode = { episodeNumber: built.episodeNumber, code: built.code, continuity: built.continuity, steps: built.steps, finalExportDir: built.folders.finalExport };
    const proposedFlags = built.continuity.warnings.filter((w) => w.code === "PROPOSED_NOT_CANON").map((w) => w.speaker);
    actions.push(`CREATE EPISODE ${built.code}: ${built.scenesAdd.length}-scene screenplay + storyboard (${built.storyboard.panelCount} panels, 1920x1080) with continuity checked against the official 12${proposedFlags.length ? ` — ${proposedFlags.join(", ")} PROPOSED / NOT CANON (not approved)` : ""}`);
    plan.summary = `Director: ${actions.join("; ")}.`;
    return plan;
  }

  // --- new character -----------------------------------------------------
  const wantsCharacter = /\b(add|create|introduce|bring in|new)\b[^.\n]{0,50}\b(character|person|cast member|friend|neighbour|neighbor|teacher|doctor|coach|cousin|uncle|aunt|grandma|boss)\b/i.test(text)
    || /\bnew character\b/i.test(lower);
  const namedMatch = /\b(?:named|called|name is|becomes?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/.exec(text);
  if (wantsCharacter || namedMatch) {
    let member;
    if (namedMatch) {
      const roleHint = /\b(neighbor|neighbour|teacher|doctor|coach|cousin|uncle|aunt|grandma|grandmother|boss|robot|dog|cat|alien|pirate|wizard)\b/i.exec(text);
      const outfitMatch = /(?:wearing|wears|dressed in)\s+([^.,\n]{3,60})/i.exec(text);
      member = {
        name: namedMatch[1].trim(),
        role: roleHint ? `${roleHint[1][0].toUpperCase()}${roleHint[1].slice(1).toLowerCase()} (new)` : "New character",
        personality: "",
        outfit: outfitMatch ? outfitMatch[1].trim().replace(/^./, (c) => c.toUpperCase()) : "",
        color: AVATAR_COLORS[(cast.length) % AVATAR_COLORS.length],
        portrait: "",
        voice: DEFAULT_VOICE_POOL[cast.length % DEFAULT_VOICE_POOL.length],
        speed: 0, pitch: 1,
      };
    } else {
      member = { ...(NEW_CHAR_POOL.find((p) => !cast.some((m) => m.name.toLowerCase() === p.name.toLowerCase())) ?? NEW_CHAR_POOL[cast.length % NEW_CHAR_POOL.length]) };
    }
    plan.castAdd.push(member);
    actions.push(`added ${member.name} to the cast`);
  }

  // --- environment / scene ----------------------------------------------
  const envKey = matchPresetKey(text);
  const weather = detectWeather(text);
  const camera = detectCamera(text);
  const detectedProps = detectPropsFromText(text);
  const isShortRequest = /youtube shorts|vertical|9\s*:\s*16|\bshorts?\b|tiktok|reel/i.test(lower);
  const isNewsRequest = /evening news|news segment|news desk|new hope news/i.test(lower);
  const isShoulderRequest = /shoulder|gabriel[^.\n]{0,40}duke|duke[^.\n]{0,40}gabriel|angel vs|devil vs/i.test(lower)
    || (lower.includes("gabriel") && lower.includes("duke"));
  if (isShortRequest) { plan.showFormat = "short"; actions.push("switched to the 9:16 Comedy Sketch / Short format"); }
  else if (isNewsRequest) { plan.showFormat = "news"; actions.push("switched to the New Hope Evening News format"); }
  else if (/main episode|full episode|16\s*:\s*9/.test(lower)) { plan.showFormat = "episode"; actions.push("switched to the 16:9 Main Episode format"); }
  const wantsScript = /\b(write|draft|create|generate|compose)\b[^.\n]*\b(episode|script|scenes?|dialogue|story|argument|sketch|segment|short)\b/i.test(text)
    || /\b\d+\s*-\s*scenes?\b/i.test(text) || /\bepisode script\b/i.test(lower) || isShoulderRequest || isNewsRequest;
  const sceneCountMatch = /(\d+)\s*-\s*scenes?/i.exec(text) || /(\d+)\s*scenes?\b/i.exec(text);
  // Duration scaling: a named runtime ("6-minute / 360s episode") divides
  // into ~52s location cuts — 360s → 7 scenes (band 6–8) of ~51s each,
  // matching the renderer's episodePacingFor in sitcom-render.mjs.
  const minutesMatch = /(\d+(?:\.\d+)?)\s*-?\s*(?:minutes?|mins?)\b/i.exec(text);
  const secondsMatch = minutesMatch ? null : /(\d+)\s*(?:seconds?|secs?)\b/i.exec(text);
  const runtimeSeconds = minutesMatch ? Number(minutesMatch[1]) * 60 : secondsMatch ? Number(secondsMatch[1]) : 0;
  const durationSceneCount = runtimeSeconds > 0 && !isShortRequest && !isNewsRequest
    ? clamp(Math.round(runtimeSeconds / 52), 6, 8)
    : null;
  const sceneCount = clamp(sceneCountMatch ? Number(sceneCountMatch[1]) : durationSceneCount ?? (isShoulderRequest || isNewsRequest || isShortRequest ? 1 : (wantsScript ? 7 : 1)), 1, 8);

  const mentioned = cast.filter((m) => lower.includes(m.name.toLowerCase())
    || lower.split(/\s+/).includes(m.name.split(/\s+/)[0].toLowerCase()));
  const placeAll = Boolean(envKey) || /\bput them\b|\bplace them\b|\bset them\b/.test(lower) || wantsScript;

  if (isShoulderRequest && plan.castAdd.length === 0) {
    // Make sure the shoulder duo exists even on a customised cast list.
    for (const duo of DEFAULT_CAST.filter((m) => ["GABRIEL", "DUKE"].includes(m.id))) {
      if (!cast.some((m) => m.id === duo.id) && !plan.castAdd.some((m) => m.id === duo.id)) plan.castAdd.push({ ...duo });
    }
  }

  // --- pasted episode: verbatim wins over every generic rule below -------
  const pastedScript = pastedScriptFromPrompt(text);
  if (pastedScript) {
    const plannedCast = [...cast, ...plan.castAdd];
    for (const block of pastedScript.blocks) {
      for (const speakerId of block.speakers) {
        if (plannedCast.some((m) => m.id === speakerId)) continue;
        const bible = DEFAULT_CAST.find((m) => m.id === speakerId);
        const member = bible ? { ...bible } : {
          name: speakerId.toLowerCase().replace(/^./, (c) => c.toUpperCase()),
          role: "New character",
          personality: "",
          outfit: "",
          color: AVATAR_COLORS[plannedCast.length % AVATAR_COLORS.length],
          portrait: "",
          voice: DEFAULT_VOICE_POOL[plannedCast.length % DEFAULT_VOICE_POOL.length],
          speed: 0, pitch: 1,
        };
        plan.castAdd.push(member);
        plannedCast.push({ ...member, id: speakerId });
      }
    }
    plan.scenesAdd = pastedScript.blocks.map((block) => {
      const preset = matchPresetKey(block.sceneName) ?? canonicalWorldPreset("", block.sceneName) ?? "custom";
      const key = PRESET_BY_KEY[preset] ? preset : "custom";
      const speakers = block.speakers.filter((id) => id !== "GABRIEL" && id !== "DUKE");
      const shoulderLeftId = block.speakers.includes("GABRIEL") || (plannedCast.some((m) => m.id === "GABRIEL") && speakers.includes("NOAH")) ? "GABRIEL" : "";
      const shoulderRightId = block.speakers.includes("DUKE") || (plannedCast.some((m) => m.id === "DUKE") && speakers.includes("NOAH")) ? "DUKE" : "";
      return {
        name: block.sceneName || PRESET_BY_KEY[key]?.label || "Scene",
        backdropPreset: key,
        backdropPrompt: block.heading || block.sceneName,
        camera: camera ?? "wide-establishing",
        weather: weather ?? "clear",
        props: detectPropsFromText(block.sceneName).map((p) => normalizeProp(p)),
        shoulderLeftId,
        shoulderRightId,
        placeCharacters: speakers.length
          ? speakers.map((castId, idx) => ({ castId, x: spreadX(idx, speakers.length), y: 88, scale: 1 }))
          : placementsForScenePreset(key, cast),
      };
    });
    if (pastedScript.title) plan.episodeTitle = pastedScript.title;
    plan.scriptText = pastedScript.scriptText;
    plan.activeSceneName = plan.scenesAdd[0]?.name;
    actions.length = 0;
    actions.push("used your pasted episode script verbatim (exact title, scenes, characters and dialogue)");
    plan.summary = `Director: ${actions.join("; ")}.`;
    return plan;
  }

  // --- episode premise (title + plot, no pasted dialogue): every scene ---
  // must serve the premise the user named — locations in the order the
  // prompt names them, never the generic rotation with car/AUX filler.
  const premiseTitle = titleFromEpisodePrompt(text);
  const isPremiseRequest = Boolean(premiseTitle)
    && (!isShoulderRequest && !isNewsRequest);
  const premisePlaceRules = [
    [/noah'?s bedroom|bedroom/i, "bedroom"],
    [/high school hallway|school hallway|\bhallway\b/i, "hallway"],
    [/coffee shop|coffee|caf[eé]/i, "coffeeShop"],
    [/car interior|inside (?:the )?car|back ?seat/i, "carInterior"],
    [/youth room|youth group/i, "youthRoom"],
    [/church lobby|foyer/i, "churchSanctuary"],
    [/church|sanctuary/i, "churchSanctuary"],
    [/town square/i, "townSquare"],
    [/kitchen/i, "kitchen"],
    [/living room/i, "livingRoom"],
    [/school/i, "school"],
    [/park\b/i, "park"],
    [/library/i, "library"],
    [/mall/i, "mall"],
    [/arcade/i, "arcade"],
  ];
  const premiseSceneKeys = () => {
    const hits = [];
    for (const [pattern, key] of premisePlaceRules) {
      const at = pattern.exec(text)?.index ?? -1;
      if (at >= 0 && !hits.some((h) => h.key === key)) hits.push({ key, at });
    }
    hits.sort((a, b) => a.at - b.at);
    const keys = hits.map((h) => h.key);
    if (keys.length < 2 && /\b(group chat|prayer|pray|phone|texting|chat)\b/i.test(text)) {
      for (const key of ["bedroom", "youthRoom", "churchSanctuary", "coffeeShop"]) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
    return keys;
  };

  if (wantsScript || isPremiseRequest) {
    const rotation = ["coffeeShop", "campground", "carInterior", "hallway", "diner", "churchSanctuary", "mall", "arcade", "townSquare"];
    const specs = [];
    const premiseKeys = isPremiseRequest ? premiseSceneKeys() : [];
    const premiseSpecCount = premiseKeys.length ? Math.max(premiseKeys.length, runtimeSeconds > 0 ? sceneCount : 1) : 0;
    for (let i = 0; i < (isPremiseRequest && premiseKeys.length ? premiseSpecCount : sceneCount); i++) {
      const key = isPremiseRequest && premiseKeys.length
        ? premiseKeys[i % premiseKeys.length]
        : i === 0 && envKey ? envKey : rotation[(i + (envKey ? 1 : 0)) % rotation.length];
      specs.push({ key, label: PRESET_BY_KEY[key]?.label ?? "Scene", time: ["Morning", "Afternoon", "Golden Hour", "Evening", "Later That Day", "Night"][i % 6] });
    }
    // One project scene per script scene (names made unique locally; the
    // apply step also de-duplicates against existing scenes just in case).
    const usedNames = new Set();
    plan.scenesAdd = specs.map((spec, i) => {
      let name = spec.label;
      let suffix = 2;
      while (usedNames.has(name.toLowerCase())) name = `${spec.label} ${suffix++}`;
      usedNames.add(name.toLowerCase());
      const props = i === 0 ? [...detectedProps] : (spec.key === "street" || spec.key === "suburban"
        ? [{ name: "Red pickup truck", icon: "🛻", x: 74, y: 78, scale: 1.5 }, { name: "Oak tree", icon: "🌳", x: 14, y: 72, scale: 1.3 }]
        : spec.key === "newsDesk" ? [{ name: "Podium", icon: "🎙️", x: 50, y: 84, scale: 1.5 }, { name: "Microphone", icon: "🎤", x: 38, y: 80, scale: 1.2 }]
        : []);
      const onlyMentioned = i === 0 && mentioned.length > 0 && mentioned.length < cast.length;
      return {
        name, backdropPreset: spec.key, camera: camera ?? "wide-establishing", weather: weather ?? "clear",
        props,
        shoulderLeftId: "GABRIEL", shoulderRightId: "DUKE",
        placeCharacters: onlyMentioned
          ? mentioned.map((m, idx) => ({ castId: m.id, x: spreadX(idx, mentioned.length), y: 88, scale: 1 }))
          : placementsForScenePreset(spec.key, cast),
      };
    });
    plan.activeSceneName = plan.scenesAdd[0].name;
    actions.push(runtimeSeconds > 0 && durationSceneCount ? `wrote a ${sceneCount}-scene episode scaled to ${Math.round(runtimeSeconds)}s (~${Math.round(runtimeSeconds / sceneCount)}s per location cut) and built ${sceneCount} scene${sceneCount === 1 ? "" : "s"}` : `wrote a ${sceneCount}-scene episode and built ${sceneCount} scene${sceneCount === 1 ? "" : "s"}`);

    const titleMatch = /(?:called|named|titled)\s+["“]([^"”]{3,70})["”]/i.exec(text);
    const title = titleMatch ? titleMatch[1]
      : isPremiseRequest && premiseTitle ? premiseTitle
      : isNewsRequest ? "New Hope Evening News"
      : isShoulderRequest ? "Gabriel vs. Duke: Shoulder Showdown"
      : "THE GOOD SIDE — New Hope Episode";
    plan.episodeTitle = title;
    const speakers = [...cast, ...plan.castAdd.map((m) => ({ name: m.name, id: m.id ?? slugId(m.name) }))];
    const lines = [`TITLE: ${title}`, ""];
    let lineIndex = 0;
    specs.forEach((spec, sceneIdx) => {
      lines.push(`SCENE ${sceneIdx + 1}: ${spec.label} - ${spec.time}`);
      if (sceneIdx === 0 && isShoulderRequest) {
        for (const [speaker, line] of SHOULDER_SCRIPT) lines.push(`[${speaker}] ${line}`);
      } else if (sceneIdx === 0 && isNewsRequest) {
        for (const [speaker, line] of NEWS_SCRIPT) lines.push(`[${speaker}] ${line}`);
      } else if (isPremiseRequest) {
        // Premise-faithful banter: the lines serve the episode the user
        // actually asked for (its title/characters/topic) in this location —
        // never stock car/AUX/detour filler from an unrelated archetype.
        const prayerChat = /\bpray/i.test(text) && /\b(chat|text|phone)\b/i.test(text);
        const topic = prayerChat ? "the prayer group chat" : /\bpray/i.test(text) ? "prayer" : /\b(chat|text|phone)\b/i.test(text) ? "the group chat" : title;
        const premiseCast = (mentioned.length ? mentioned : speakers.filter((s) => ["NOAH", "GRACE", "CALEB", "PASTORMIKE"].includes(s.id)));
        const pool = premiseCast.length ? premiseCast : speakers.slice(0, 3);
        const say = (offset, line) => {
          const speaker = pool.length ? pool[(sceneIdx + offset) % pool.length] : null;
          if (speaker) lines.push(`[${speaker.id}] ${line}`);
        };
        say(0, `Okay — “${title}” is actually happening. ${topic} rules: kindness first, gossip stays out.`);
        say(1, "Screenshot or it never happened. Especially mine. I rehearsed that reply three times.");
        say(2, prayerChat ? "Prayer requests only in the chat — funny is allowed, forwarding is not." : "Somebody say the brave, honest version first. I will back it up.");
        if (sceneIdx === specs.length - 1) say(3, "Same team, same chat, same kindness — see you at the next one.");
      } else {
        // Show-don't-tell banter tied to this scene's furniture/props (never
        // "I am walking to…" narration — the stage shows the action).
        const sceneCastIds = specs[sceneIdx] ? castIdsForPreset(spec.key, speakers) : [];
        const world = composeWorld({name: spec.label, backdropPreset: spec.key});
        const banter = sceneBanterLines({
          archetype: world.archetype,
          props: world.props,
          speakers: sceneCastIds.length ? sceneCastIds : speakers.slice(0, 3).map((s) => s.id),
        });
        for (const beat of banter.slice(0, 4)) lines.push(`[${beat.speaker}] ${beat.text}`);
        if (banter.length < 3) {
          for (let k = banter.length; k < 3; k++) {
            const speaker = speakers[(sceneIdx + k) % Math.max(1, speakers.length)];
            if (!speaker) break;
            lines.push(`[${speaker.id}] ${SCRIPT_LINE_POOL[lineIndex++ % SCRIPT_LINE_POOL.length]}`);
          }
        }
      }
      lines.push("");
    });
    plan.scriptText = lines.join("\n").trim();
    if (isShoulderRequest) actions.push("floated Gabriel on Noah's left shoulder and Duke on his right");
  } else if (envKey) {
    const preset = PRESET_BY_KEY[envKey];
    const props = detectedProps.length ? detectedProps : (envKey === "street" || envKey === "suburban"
      ? [{ name: "Oak tree", icon: "🌳", x: 14, y: 72, scale: 1.3 }, { name: "Red pickup truck", icon: "🛻", x: 78, y: 78, scale: 1.5 }]
      : envKey === "forest" ? [{ name: "Tree", icon: "🌲", x: 16, y: 74, scale: 1.4 }, { name: "Tree", icon: "🌲", x: 86, y: 72, scale: 1.2 }]
      : envKey === "newsDesk" ? [{ name: "Podium", icon: "🎙️", x: 50, y: 84, scale: 1.5 }]
      : envKey === "coffeeShop" ? [{ name: "Coffee cup", icon: "☕", x: 24, y: 78, scale: 1.2 }]
      : []);
    const onlyMentioned = mentioned.length > 0 && mentioned.length < cast.length;
    plan.scenesAdd = [{
      name: preset.label, backdropPreset: envKey, camera: camera ?? "wide-establishing", weather: weather ?? "clear",
      props,
      shoulderLeftId: "GABRIEL", shoulderRightId: "DUKE",
      placeCharacters: onlyMentioned
        ? mentioned.map((m, idx) => ({ castId: m.id, x: spreadX(idx, mentioned.length), y: 88, scale: 1 }))
        : placementsForScenePreset(envKey, cast),
    }];
    plan.activeSceneName = preset.label;
    if (props.length) actions.push(`moved ${onlyMentioned ? mentioned.map((m) => m.name).join(", ") : "the scene's cast"} to the ${preset.label} with ${props.map((p) => p.name.toLowerCase()).join(", ")}`);
    else actions.push(`moved the scene's cast to the ${preset.label}`);
  } else {
    const updates = {};
    if (weather) updates.weather = weather;
    if (camera) updates.camera = camera;
    if (detectedProps.length) updates.propsAdd = detectedProps;
    if (mentioned.length) {
      updates.placeCharacters = mentioned.map((m, i) => ({ castId: m.id, x: spreadX(i, mentioned.length), y: 88, scale: 1 }));
    }
    if (isShoulderRequest) {
      updates.shoulderLeftId = "GABRIEL";
      updates.shoulderRightId = "DUKE";
      actions.push("floated Gabriel on the left shoulder and Duke on the right");
    }
    if (Object.keys(updates).length) {
      plan.updateActiveScene = updates;
      actions.push(`updated the active scene (${activeScene?.name ?? "current scene"})`);
    } else if (text.trim()) {
      plan.updateActiveScene = { backdropPreset: "custom", backdropPrompt: text.trim().slice(0, 160) };
      actions.push("set a custom backdrop look from your description on the active scene");
    }
    if (placeAll && !plan.updateActiveScene && activeScene) {
      plan.updateActiveScene = { placeCharacters: placementsForScenePreset(activeScene.backdropPreset, cast) };
      actions.push(`staged the ${activeScene.name} cast on the active scene`);
    }
  }

  plan.summary = actions.length ? `Director: ${actions.join("; ")}.` : "Director: nothing to change yet — try naming a place, a prop, or a new character.";
  return plan;
}

// ---------------------------------------------------------------------------
// Cartoon avatar: bold-line SVG faces for the Good Side core cast (each with
// a signature accessory), falling back to the member's emoji/initials.
// An uploaded sprite always shows as the card thumbnail when present (any
// slot); the vector face is only the no-sprite fallback.
// ---------------------------------------------------------------------------
function AvatarArt({ member, size = 40, style, expression, lipAmplitude = 0 }) {
  const avatarSrc = mouthSpriteForMember(member, {}).src || member?.spriteUrl || member?.talkingOpenSprite || member?.talkingWideSprite || "";
  if (avatarSrc) {
    return <LiveKeyedSprite src={avatarSrc} alt={member.name}
      style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", border: "2px solid rgba(255,255,255,0.8)", boxShadow: "0 4px 10px rgba(0,0,0,0.5)", background: member.color, ...style }} />;
  }
  const id = String(member?.id ?? "").toUpperCase();
  const known = GOOD_SIDE_ROSTER.some((m) => m.id === id) || ["EZEKIEL", "DEACON"].includes(id);
  if (!known && member?.portrait) {
    return (
      <div style={{ width: size, height: size, borderRadius: "50%", background: member.color, border: "2px solid rgba(255,255,255,0.8)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.52, boxShadow: "0 4px 10px rgba(0,0,0,0.5)", ...style }}>
        {member.portrait}
      </div>
    );
  }
  const ink = "#1F2430";
  const face = id === "DEACON" ? "#E8B27D" : "#F6C79B";
  const accessory = () => {
    switch (id) {
      case "NOAH": return (<g stroke={ink} strokeWidth="4" fill="none"><circle cx="36" cy="46" r="11" /><circle cx="64" cy="46" r="11" /><line x1="47" y1="46" x2="53" y2="46" /></g>);
      case "GRACE": return (<g><path d="M22 30 Q50 2 78 30 Q84 62 76 78 L64 72 Q70 52 66 34 Q50 20 34 34 Q30 52 36 72 L24 78 Q16 62 22 30Z" fill="#4A2E1B" stroke={ink} strokeWidth="4" /><line x1="58" y1="38" x2="74" y2="34" stroke={ink} strokeWidth="5" strokeLinecap="round" /></g>);
      case "CALEB": return (<g><path d="M24 34 Q50 8 76 34 L76 40 L24 40Z" fill="#F2694C" stroke={ink} strokeWidth="4" /><rect x="12" y="38" width="30" height="9" rx="4" fill="#D94F30" stroke={ink} strokeWidth="4" /></g>);
      case "EZEKIEL": return (<path d="M18 78 Q14 16 50 12 Q86 16 82 78 L68 78 Q76 30 50 28 Q24 30 32 78Z" fill="#6D5BD0" stroke={ink} strokeWidth="4" />);
      case "PASTORMIKE": return (<path d="M28 56 Q50 96 72 56 Q70 78 50 82 Q30 78 28 56Z" fill="#8A6642" stroke={ink} strokeWidth="4" />);
      case "DEACON": return (<g><ellipse cx="22" cy="34" rx="11" ry="20" fill="#8A5A33" stroke={ink} strokeWidth="4" transform="rotate(-14 22 34)" /><ellipse cx="78" cy="34" rx="11" ry="20" fill="#8A5A33" stroke={ink} strokeWidth="4" transform="rotate(14 78 34)" /><ellipse cx="50" cy="62" rx="16" ry="11" fill="#F2D492" stroke={ink} strokeWidth="4" /><circle cx="50" cy="56" r="6" fill={ink} /></g>);
      case "GABRIEL": return (<g><ellipse cx="50" cy="10" rx="17" ry="6" fill="none" stroke="#E9B949" strokeWidth="5" /><path d="M14 44 Q2 60 14 74 Q24 64 24 52Z" fill="#FFFFFF" stroke={ink} strokeWidth="3.5" /><path d="M86 44 Q98 60 86 74 Q76 64 76 52Z" fill="#FFFFFF" stroke={ink} strokeWidth="3.5" /></g>);
      case "DUKE": return (<g><polygon points="28,22 20,2 42,14" fill="#D63A2F" stroke={ink} strokeWidth="4" /><polygon points="72,22 80,2 58,14" fill="#D63A2F" stroke={ink} strokeWidth="4" /></g>);
      default: return (<path d="M24 34 Q50 10 76 34 Q74 24 50 22 Q26 24 24 34Z" fill={member?.color ?? "#F59E0B"} stroke={ink} strokeWidth="4" />);
    }
  };
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={member?.name ?? "Character avatar"} style={{ filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.45))", ...style }}>
      {accessory()}
      <circle cx="50" cy="50" r="32" fill={face} stroke={ink} strokeWidth="4.5" />
      {id !== "DEACON" ? (<g><ellipse cx="38" cy="48" rx="6" ry="7.5" fill="#FFFFFF" stroke={ink} strokeWidth="2.5" /><ellipse cx="62" cy="48" rx="6" ry="7.5" fill="#FFFFFF" stroke={ink} strokeWidth="2.5" /><circle cx="38" cy="49" r="2.6" fill={ink} /><circle cx="62" cy="49" r="2.6" fill={ink} /><circle cx="39" cy="47" r="1" fill="#FFFFFF" /><circle cx="63" cy="47" r="1" fill="#FFFFFF" /></g>) : null}
      {(() => {
        const expr = EXPRESSION_BY_KEY[expression] ? expression : (EXPRESSION_BY_KEY[member?.expression] ? member.expression : "default");
        if (id === "DEACON") {
          return expr === "talking"
            ? <ellipse cx="50" cy="72" rx={5 + lipAmplitude * 7} ry={3 + lipAmplitude * 6} fill="#7C3F21" stroke={ink} strokeWidth="3" />
            : <path d="M40 74 Q50 80 60 74" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />;
        }
        const brows = expr === "angry"
          ? (<g stroke={ink} strokeWidth="5" strokeLinecap="round"><line x1="26" y1="34" x2="45" y2="43" /><line x1="74" y1="34" x2="55" y2="43" /></g>)
          : expr === "frustrated"
            ? (<g stroke={ink} strokeWidth="5" strokeLinecap="round"><line x1="28" y1="36" x2="44" y2="42" /><line x1="72" y1="36" x2="56" y2="42" /></g>)
            : expr === "skeptical"
              ? (<g stroke={ink} strokeWidth="5" strokeLinecap="round"><line x1="27" y1="32" x2="46" y2="36" /><line x1="55" y1="43" x2="73" y2="42" /></g>)
              : expr === "shocked"
                ? (<g stroke={ink} strokeWidth="5" strokeLinecap="round"><line x1="28" y1="36" x2="46" y2="32" /><line x1="72" y1="36" x2="54" y2="32" /></g>)
                : null;
        const mouth = (expr === "talking" && lipAmplitude > 0.28)
          ? <ellipse cx="50" cy="70" rx={6 + lipAmplitude * 8} ry={3 + lipAmplitude * 8} fill="#7C3F21" stroke={ink} strokeWidth="3.5" />
          : expr === "shocked"
            ? <ellipse cx="50" cy="70" rx="7" ry="9" fill="#7C3F21" stroke={ink} strokeWidth="3.5" />
            : expr === "angry" || expr === "frustrated"
              ? <path d="M38 75 Q50 65 62 75" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
              : expr === "skeptical"
                ? <path d="M38 71 L63 67" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
                : expr === "smug" || id === "DUKE"
                  ? <g><path d="M37 66 Q50 79 64 65 Q50 72 37 66Z" fill="#FFFFFF" stroke={ink} strokeWidth="3.5" strokeLinejoin="round" /></g>
                  : <path d={id === "GRACE" ? "M40 70 Q50 66 60 70" : "M40 68 Q50 76 60 68"} fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />;
        return (<>{brows}{mouth}</>);
      })()}
      {id === "NOAH" ? accessory() : null}
    </svg>
  );
}

// Full-body stage figure (live mirror of the Remotion FullBodyArt): known
// cast get their signature outfits/accessories, everyone else gets a clean
// outfit in their avatar colour. Walking bob, facing flips and speaking
// squash are CSS-driven on the stage wrappers; the mouth follows the real
// lip amplitude while a line plays.
// Live-preview blink: lids close for ~130ms every few seconds (per figure,
// so the cast never blinks in unison) — the browser mirror of the render's
// deterministic blinkAmount() in src/lib/lip-envelope.mjs.
function useBlinkClosed() {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let openTimer = null;
    let closeTimer = null;
    const schedule = () => {
      openTimer = setTimeout(() => {
        if (cancelled) return;
        setClosed(true);
        closeTimer = setTimeout(() => { if (!cancelled) { setClosed(false); schedule(); } }, 130);
      }, 2100 + Math.random() * 2600);
    };
    schedule();
    return () => { cancelled = true; clearTimeout(openTimer); clearTimeout(closeTimer); };
  }, []);
  return closed;
}

// Live-preview frame tick (browser mirror of the render's useCurrentFrame):
// while a figure is speaking — or hovering as Gabriel/Duke — a rAF loop
// advances a frame counter so phoneme mouths cycle, held props lift, and
// wings flap exactly like the 1080p rig. Idle standing figures cost nothing.
function useStageTick(active) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    let raf = 0;
    const loop = () => { setTick((f) => f + 1); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return tick;
}
function phaseForId(id) {
  let h = 0;
  for (const ch of String(id ?? "")) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return h / 97;
}

function StageBodyArt({ member, expression = "default", lipAmplitude = 0, speaking = false, pose = "standing", seated = false, heldProp = "", lookDx = 0, lookDy = 0 }) {
  const id = String(member?.id ?? "").toUpperCase();
  const blinking = useBlinkClosed();
  const tick = useStageTick(speaking || id === "GABRIEL" || id === "DUKE");
  const phase = phaseForId(id);
  const ink = "#23202B";
  const skin = { NOAH: "#F6C79B", GRACE: "#EFC39A", CALEB: "#F6C79B", EZEKIEL: "#D9A066", PASTORMIKE: "#E8B27D", GABRIEL: "#FBE3C2", DUKE: "#F6A679", AMES: "#E8B27D", JAMES: "#D9A066", JOSH: "#C68642", KAREN: "#F1C27D", KEV: "#E0AC69", MILES: "#8D5524" }[id] ?? "#F6C79B";
  const shirt = member?.color ?? "#F59E0B";
  const pants = id === "CALEB" ? "#475569" : id === "PASTORMIKE" ? "#B08968" : id === "GABRIEL" ? "#F8EDD0" : id === "DUKE" ? "#B91C1C" : "#334155";
  const expr = EXPRESSION_BY_KEY[expression] ? expression : "default";
  // Held-prop kind for the articulated prop arm (phone/notebook/cup/plate),
  // from the beat's prop name — mirrors the render rig's propKind.
  const propText = String(heldProp ?? "").toLowerCase();
  const propKind = pose === "holdingPhone" || /\bphone\b|cell ?phone/.test(propText) ? "phone"
    : pose === "holdingNotebook" || /notebook|journal/.test(propText) ? "notebook"
    : pose === "holdingCup" || /coffee|cup|mug/.test(propText) ? "cup"
    : pose === "eating" || /plate|pizza|pancake|burger|food/.test(propText) ? "plate" : "";
  const phoneLift = Math.pow(Math.max(0, Math.sin(tick * 0.035 + phase * 2.4)), 2);
  const sipLift = Math.pow(Math.max(0, Math.sin(tick * 0.045 + phase * 2.7)), 6);
  const eatLift = Math.pow(Math.max(0, Math.sin(tick * 0.11 + phase * 1.9)), 2);
  const wingFlap = Math.sin(tick * 0.55 + phase) * 13;
  const capeSway = Math.sin(tick * 0.3 + phase) * 8;
  const celClipId = `live-cel-torso-${id || "guest"}`;
  // Multi-phoneme lip-sync from the REAL voice amplitude (analyser RMS per
  // frame): closed / narrow / round-O / wide-A/E cycle with the syllables,
  // exactly like the render's visemeForLip — grin between syllables on
  // smug/skeptical beats and for Duke's default mischief.
  const lip = speaking ? clamp(Math.abs(Number(lipAmplitude) || 0), 0, 1) : 0;
  const viseme = speaking ? visemeForLip(lip, tick, phase) : "closed";
  const phoneme = speaking
    ? (viseme === "closed" && (expr === "smug" || expr === "skeptical") ? "grin"
      : { closed: "closed", small: "narrow", pursed: "round-O", wide: "wide-A/E", open: "wide-A/E", wideOpen: "wide-A/E" }[viseme] ?? "wide-A/E")
    : (expr === "smug" || expr === "skeptical" || id === "DUKE" ? "grin" : "closed");
  const grinMouth = (
    <g>
      <path d="M94 116 Q110 134 128 114 Q110 125 94 116Z" fill="#FFFFFF" stroke={ink} strokeWidth="4.5" strokeLinejoin="round" />
      <line x1="102" y1="121" x2="102" y2="127" stroke={ink} strokeWidth="2.5" />
      <line x1="110" y1="123" x2="110" y2="130" stroke={ink} strokeWidth="2.5" />
      <line x1="118" y1="121" x2="118" y2="126" stroke={ink} strokeWidth="2.5" />
    </g>
  );
  const mouth = speaking
    ? phoneme === "closed"
      ? <path d="M98 122 Q110 126 122 122" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      : phoneme === "grin"
        ? grinMouth
        : phoneme === "narrow"
          ? <ellipse cx="110" cy="122" rx={5 + lip * 6} ry={2 + lip * 3} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
          : phoneme === "round-O"
            ? <g><ellipse cx="110" cy="122" rx={4 + lip * 2} ry={5 + lip * 7} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />{lip > 0.5 && <ellipse cx="110" cy={127 + lip * 2} rx="2.5" ry={1.5 + lip * 2} fill="#E8798B" />}</g>
            : viseme === "wide"
              ? <g><ellipse cx="110" cy="122" rx={9 + lip * 7} ry={2.5 + lip * 4} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />{lip > 0.5 && <path d={`M${101 + lip * 2} ${124 + lip * 2} Q110 ${128 + lip * 2} ${119 - lip * 2} ${124 + lip * 2}`} stroke="#FFFFFF" strokeWidth="3.5" fill="none" strokeLinecap="round" />}</g>
              : viseme === "wideOpen"
                ? <g><ellipse cx="110" cy="123" rx={10 + lip * 5} ry={7 + lip * 8} fill="#7C3F21" stroke={ink} strokeWidth="4.5" /><path d="M101 118 Q110 121 119 118" stroke="#FFFFFF" strokeWidth="4.5" fill="none" strokeLinecap="round" /><ellipse cx="110" cy={130 + lip * 3} rx={4 + lip * 3} ry={2.5 + lip * 2.5} fill="#E8798B" /></g>
                : (<g>
                    <ellipse cx="110" cy="122" rx={5 + lip * 8} ry={2.5 + lip * 9} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
                    {lip > 0.45 && <ellipse cx="110" cy={126 + lip * 2} rx={3 + lip * 3} ry={2 + lip * 2.5} fill="#E8798B" />}
                  </g>)
    : expr === "shocked"
      ? <ellipse cx="110" cy="124" rx="7" ry="10" fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
      : expr === "angry" || expr === "frustrated"
        ? <path d="M96 132 Q110 121 124 132" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
        : expr === "skeptical"
          ? <path d="M97 124 L124 119" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          : phoneme === "grin"
            ? grinMouth
            : <path d="M96 120 Q110 130 124 120" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />;
  const browLift = speaking ? 2 + lip * 4 : 0;
  // Animated prime-time brows: neutral / skeptical / shocked / angry (+
  // frustrated and smug), lifting with the spoken line's energy.
  const brows = expr === "angry"
    ? <g stroke={ink} strokeWidth="6.5" strokeLinecap="round"><line x1="76" y1={86 - browLift * 0.3} x2="100" y2={103 - browLift * 0.3} /><line x1="144" y1={86 - browLift * 0.3} x2="120" y2={103 - browLift * 0.3} /></g>
    : expr === "frustrated"
      ? <g stroke={ink} strokeWidth="6" strokeLinecap="round"><line x1="80" y1={92 - browLift * 0.4} x2="98" y2={100 - browLift * 0.4} /><line x1="122" y1={100 - browLift * 0.4} x2="140" y2={92 - browLift * 0.4} /></g>
      : expr === "shocked"
        ? <g stroke={ink} strokeWidth="5.5" strokeLinecap="round"><line x1="80" y1={86 - browLift} x2="98" y2={83 - browLift} /><line x1="122" y1={83 - browLift} x2="140" y2={86 - browLift} /></g>
        : expr === "skeptical"
          ? <g stroke={ink} strokeWidth="6" strokeLinecap="round"><line x1="80" y1={82 - browLift - 3} x2="99" y2={86 - browLift - 3} /><line x1="121" y1="99" x2="140" y2="98" /></g>
          : expr === "smug"
            ? <g stroke={ink} strokeWidth="5.5" strokeLinecap="round"><line x1="82" y1={90 - browLift - 2} x2="98" y2={92 - browLift - 2} /><line x1="122" y1="97" x2="138" y2="96" /></g>
            : <g stroke={ink} strokeWidth="5.5" strokeLinecap="round" opacity={speaking ? 1 : 0.9}><line x1="80" y1={93 - browLift} x2="98" y2={90 - browLift} /><line x1="122" y1={90 - browLift} x2="140" y2={93 - browLift} /></g>;
  const accessory = () => {
    switch (id) {
      case "NOAH": return (<g><path d="M62 74 Q58 26 110 24 Q162 26 158 74 Q140 52 110 54 Q80 52 62 74Z" fill="#5B3A24" stroke={ink} strokeWidth="5.5" /><g stroke={ink} strokeWidth="5.5" fill="none"><circle cx="88" cy="104" r="17" /><circle cx="132" cy="104" r="17" /><line x1="105" y1="104" x2="115" y2="104" /></g></g>);
      case "GRACE": return (<path d="M64 84 Q60 22 110 22 Q160 22 156 84 Q150 140 158 172 L132 168 Q140 120 128 84 Q110 64 92 84 Q80 120 88 168 L62 172 Q70 140 64 84Z" fill="#4A2E1B" stroke={ink} strokeWidth="5.5" />);
      case "CALEB": return (<g><path d="M66 66 Q110 24 154 66 L154 78 L66 78Z" fill="#F2694C" stroke={ink} strokeWidth="5.5" /><rect x="30" y="70" width="44" height="12" rx="6" fill="#D94F30" stroke={ink} strokeWidth="5.5" /></g>);
      case "EZEKIEL": return (<path d="M58 132 Q48 30 110 26 Q172 30 162 132 L138 132 Q146 66 110 60 Q74 66 82 132Z" fill="#6D5BD0" stroke={ink} strokeWidth="5.5" />);
      case "PASTORMIKE": return (<g><path d="M64 72 Q110 30 156 72 L156 84 Q110 60 64 84Z" fill="#6B4A2F" stroke={ink} strokeWidth="5.5" /><path d="M72 108 Q66 152 92 162 Q110 168 128 162 Q154 152 148 108 Q136 138 110 140 Q84 138 72 108Z" fill="#8A6642" stroke={ink} strokeWidth="5.5" /></g>);
      case "GABRIEL": return (<g transform={`translate(0 ${Math.sin(tick * 0.5 + phase) * 2.5})`}><ellipse cx="110" cy="18" rx="30" ry="10" fill="none" stroke="#E9B949" strokeWidth="8" /></g>);
      case "DUKE": return (<g><polygon points="74,62 60,20 94,44" fill="#D63A2F" stroke={ink} strokeWidth="5.5" /><polygon points="146,62 160,20 126,44" fill="#D63A2F" stroke={ink} strokeWidth="5.5" /><path d="M72 76 Q110 46 148 76 L144 88 Q110 66 76 88Z" fill="#2B2118" stroke={ink} strokeWidth="5.5" /></g>);
      default: return (<path d="M66 70 Q110 28 154 70 Q148 52 110 50 Q72 52 66 70Z" fill="#334155" stroke={ink} strokeWidth="5.5" />);
    }
  };
  if (id === "DEACON") {
    return (
      <svg viewBox="0 0 220 440" role="img" aria-label={member?.name ?? "Deacon"} style={{ width: "100%", height: "100%", display: "block", filter: "drop-shadow(0 5px 5px rgba(0,0,0,0.4))" }}>
        <path d="M58 300 Q18 260 30 210" fill="none" stroke="#B07B47" strokeWidth="16" strokeLinecap="round" />
        <g stroke={ink} strokeWidth="5.5"><ellipse cx="118" cy="320" rx="72" ry="52" fill="#D9A066" /><circle cx="172" cy="262" r="46" fill="#E8B27D" /><ellipse cx="140" cy="224" rx="13" ry="30" fill="#8A5A33" transform="rotate(-14 140 224)" /><ellipse cx="204" cy="224" rx="13" ry="30" fill="#8A5A33" transform="rotate(14 204 224)" /><ellipse cx="172" cy="288" rx="24" ry="16" fill="#F2D492" /><circle cx="172" cy="276" r="10" fill={ink} /></g>
        {blinking
          ? <g stroke={ink} strokeWidth="4.5" strokeLinecap="round" fill="none"><path d="M150 256 Q158 260 166 256" /><path d="M180 256 Q188 260 196 256" /></g>
          : <g><ellipse cx="158" cy="256" rx="8" ry="9" fill="#FFFFFF" stroke={ink} strokeWidth="4" /><ellipse cx="188" cy="256" rx="8" ry="9" fill="#FFFFFF" stroke={ink} strokeWidth="4" /><circle cx="158" cy="258" r="4.5" fill={ink} /><circle cx="188" cy="258" r="4.5" fill={ink} /><circle cx="160" cy="255" r="1.6" fill="#FFFFFF" /><circle cx="190" cy="255" r="1.6" fill="#FFFFFF" /></g>}
        {speaking && viseme === "closed"
          ? <path d="M160 298 Q172 304 184 298" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
          : speaking && viseme === "pursed"
            ? <ellipse cx="172" cy="300" rx={3 + lip * 2} ry={4 + lip * 6} fill="#7C3F21" stroke={ink} strokeWidth="4" />
            : speaking && viseme === "wideOpen"
              ? <g><ellipse cx="172" cy="301" rx={6 + lip * 6} ry={3 + lip * 7} fill="#7C3F21" stroke={ink} strokeWidth="4" /><ellipse cx="172" cy={306 + lip * 2} rx={3 + lip * 2} ry={2 + lip * 2} fill="#E8798B" /></g>
              : speaking
                ? <ellipse cx="172" cy="300" rx={5 + lip * 6} ry={3 + lip * 6} fill="#7C3F21" stroke={ink} strokeWidth="4" />
                : <path d="M158 296 Q172 304 186 296" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />}
        <path d="M140 300 L204 300 L196 330 L148 330Z" fill="#EF4444" stroke={ink} strokeWidth="5" />
        <g stroke={ink} strokeWidth="5.5" fill="#C98A5B"><rect x="70" y="348" width="24" height="62" rx="10" /><rect x="146" y="348" width="24" height="62" rx="10" /></g>
      </svg>
    );
  }
  const rightArmRotate = speaking ? -24 - lipAmplitude * 16 : 0;
  return (
    <svg viewBox="0 0 220 440" role="img" aria-label={member?.name ?? "Character"} style={{ width: "100%", height: "100%", display: "block", overflow: "visible", filter: "drop-shadow(0 5px 5px rgba(0,0,0,0.4))" }}>
      {id === "GABRIEL" && <g fill="#FFFFFF" stroke={ink} strokeWidth="5.5"><path d="M62 170 Q6 190 16 252 Q48 226 66 236Z" transform={`rotate(${-wingFlap} 62 170)`} /><path d="M158 170 Q214 190 204 252 Q172 226 154 236Z" transform={`rotate(${wingFlap} 158 170)`} /><path d="M34 214 Q48 222 58 232 M186 214 Q172 222 162 232" fill="none" stroke={ink} strokeWidth="3.5" /></g>}
      {id === "DUKE" && <path d="M66 150 Q14 210 34 330 Q70 300 84 268Z" fill="#B91C1C" stroke={ink} strokeWidth="5.5" transform={`rotate(${capeSway} 66 150)`} />}
      {(pose === "sitting" || seated) ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M92 292 L62 340 L62 398" stroke={ink} strokeWidth="38" /><path d="M128 292 L158 340 L158 398" stroke={ink} strokeWidth="38" />
          <path d="M92 292 L62 340 L62 398" stroke={pants} strokeWidth="29" /><path d="M128 292 L158 340 L158 398" stroke={pants} strokeWidth="29" />
          <ellipse cx="66" cy="406" rx="24" ry="12" fill="#F8FAFC" stroke={ink} strokeWidth="4" /><ellipse cx="162" cy="406" rx="24" ry="12" fill="#F8FAFC" stroke={ink} strokeWidth="4" />
        </g>
      ) : pose === "kneeling" ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M92 330 L92 394 L58 406" stroke={ink} strokeWidth="38" /><path d="M128 330 L128 394 L162 406" stroke={ink} strokeWidth="38" />
          <path d="M92 330 L92 394 L58 406" stroke={pants} strokeWidth="29" /><path d="M128 330 L128 394 L162 406" stroke={pants} strokeWidth="29" />
        </g>
      ) : (<>
        <g><rect x="72" y="252" width="32" height="148" rx="14" fill={pants} stroke={ink} strokeWidth="5.5" /><ellipse cx="86" cy="406" rx="24" ry="12" fill={id === "DUKE" ? "#7F1D1D" : "#F8FAFC"} stroke={ink} strokeWidth="5.5" /></g>
        <g><rect x="116" y="252" width="32" height="148" rx="14" fill={pants} stroke={ink} strokeWidth="5.5" /><ellipse cx="134" cy="406" rx="24" ry="12" fill={id === "DUKE" ? "#7F1D1D" : "#F8FAFC"} stroke={ink} strokeWidth="5.5" /></g>
      </>)}
      <g transform={pose === "bending" ? "rotate(24 110 268)" : pose === "leaning" ? "rotate(7 110 330)" : pose === "kneeling" ? "translate(0 38)" : (pose === "sitting" || seated) ? "translate(0 14)" : ""}>
      {propKind === "notebook" ? (
        <g>
          <path d="M64 196 Q34 216 48 248" fill="none" stroke={ink} strokeWidth="33" strokeLinecap="round" />
          <path d="M64 196 Q34 216 48 248" fill="none" stroke={id === "NOAH" ? "#B45309" : shirt} strokeWidth="23" strokeLinecap="round" />
          <circle cx="50" cy="250" r="13" fill={skin} stroke={ink} strokeWidth="5" />
          <g transform={`rotate(${-7 + Math.sin(tick * 0.07 + phase) * 2.5} 68 224)`}>
            <rect x="36" y="188" width="64" height="76" rx="7" fill="#FFF7E6" stroke={ink} strokeWidth="5.5" />
            <path d="M44 188 L44 264 M52 188 L52 264" stroke="#C94F38" strokeWidth="3" />
            <path d="M60 208 L92 208 M60 224 L92 224 M60 240 L84 240" stroke="#2563EB" strokeWidth="3.5" strokeLinecap="round" />
          </g>
          <circle cx="96" cy="228" r="11" fill={skin} stroke={ink} strokeWidth="4.5" />
        </g>
      ) : (
        <g><rect x="50" y="168" width="28" height="108" rx="14" fill={id === "NOAH" ? "#B45309" : shirt} stroke={ink} strokeWidth="5.5" /><circle cx="64" cy="282" r="14" fill={skin} stroke={ink} strokeWidth="5.5" /></g>
      )}
      <rect x="58" y="146" width="104" height="124" rx="34" fill={id === "GABRIEL" ? "#FFF7E6" : shirt} stroke={ink} strokeWidth="6.5" />
      <clipPath id={celClipId}><rect x="58" y="146" width="104" height="124" rx="34" /></clipPath>
      <g clipPath={`url(#${celClipId})`} pointerEvents="none">
        <rect x="126" y="146" width="36" height="124" fill="#10131C" opacity="0.16" />
        <rect x="58" y="146" width="104" height="15" fill="#FFFFFF" opacity="0.12" />
      </g>
      {id === "NOAH" && <g><path d="M62 150 L96 150 L92 268 L58 268 Q54 200 62 150Z" fill="#B45309" stroke={ink} strokeWidth="5.5" /><path d="M158 150 L124 150 L128 268 L162 268 Q166 200 158 150Z" fill="#B45309" stroke={ink} strokeWidth="5.5" /></g>}
      {id === "GRACE" && <g><path d="M62 150 L94 150 L90 268 L58 268 Q54 200 62 150Z" fill="#2563EB" stroke={ink} strokeWidth="5.5" /><path d="M158 150 L126 150 L130 268 L162 268 Q166 200 158 150Z" fill="#2563EB" stroke={ink} strokeWidth="5.5" /></g>}
      {id === "CALEB" && <rect x="88" y="222" width="44" height="30" rx="8" fill="#D94F30" stroke={ink} strokeWidth="5.5" />}
      {id === "PASTORMIKE" && <g stroke={ink} strokeWidth="5.5"><line x1="110" y1="152" x2="110" y2="266" /><circle cx="110" cy="186" r="6" fill={ink} /><circle cx="110" cy="216" r="6" fill={ink} /><circle cx="110" cy="246" r="6" fill={ink} /></g>}
      {propKind === "phone" ? (
        <g>
          <path d="M156 196 Q202 182 178 126" fill="none" stroke={ink} strokeWidth="34" strokeLinecap="round" />
          <path d="M156 196 Q202 182 178 126" fill="none" stroke={shirt} strokeWidth="24" strokeLinecap="round" />
          <circle cx="176" cy="126" r="14" fill={skin} stroke={ink} strokeWidth="5" />
          <g transform={`translate(${10 * phoneLift} ${-12 * phoneLift}) rotate(${10 + Math.sin(tick * 0.09 + phase) * 3} 176 126)`}>
            <rect x="162" y="90" width="28" height="54" rx="7" fill="#23202B" stroke={ink} strokeWidth="5" />
            <rect x="167" y="99" width="18" height="34" rx="3" fill="#BFEBFF" stroke={ink} strokeWidth="3" />
            <path d="M171 111 L181 111 M171 119 L181 119 M171 127 L178 127" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
          </g>
        </g>
      ) : pose === "holdingCup" || propKind === "cup" ? (
        <g>
          <path d="M156 196 Q202 178 172 140" fill="none" stroke={ink} strokeWidth="31" strokeLinecap="round" />
          <path d="M156 196 Q202 178 172 140" fill="none" stroke={shirt} strokeWidth="22" strokeLinecap="round" />
          <circle cx="170" cy="142" r="13" fill={skin} stroke={ink} strokeWidth="4" />
          <g transform={`translate(${-16 * sipLift} ${-4 * sipLift + Math.sin(tick * 0.05 + phase) * 2.5}) rotate(${-10 * sipLift} 170 140)`}>
            <rect x="150" y="108" width="38" height="32" rx="7" fill="#FFFFFF" stroke={ink} strokeWidth="4" />
            <rect x="150" y="118" width="38" height="10" fill="#F59E0B" stroke={ink} strokeWidth="3" />
            <path d="M188 114 Q202 122 188 134" fill="none" stroke={ink} strokeWidth="4" />
          </g>
        </g>
      ) : pose === "eating" || propKind === "plate" ? (
        <g>
          <path d="M156 196 Q196 176 158 148" fill="none" stroke={ink} strokeWidth="31" strokeLinecap="round" />
          <path d="M156 196 Q196 176 158 148" fill="none" stroke={shirt} strokeWidth="22" strokeLinecap="round" />
          <ellipse cx="138" cy="258" rx="34" ry="13" fill="#FFFFFF" stroke={ink} strokeWidth="4" />
          <circle cx="126" cy="254" r="8" fill="#F59E0B" stroke={ink} strokeWidth="2.5" />
          <circle cx="148" cy="256" r="7" fill="#3E7C43" stroke={ink} strokeWidth="2.5" />
          <g transform={`translate(${-14 * eatLift} ${-16 * eatLift}) rotate(${Math.sin(tick * 0.18 + phase) * 7} 156 190)`}>
            <line x1="156" y1="190" x2="146" y2="152" stroke={ink} strokeWidth="5" strokeLinecap="round" />
            <path d="M140 150 L152 150 M143 150 L143 138 M146 150 L146 136 M149 150 L149 138" stroke={ink} strokeWidth="3" strokeLinecap="round" />
            <circle cx="157" cy="192" r="11" fill={skin} stroke={ink} strokeWidth="3.5" />
          </g>
        </g>
      ) : (
        <g transform={`rotate(${rightArmRotate} 156 172)`}><rect x="142" y="168" width="28" height="108" rx="14" fill={id === "NOAH" ? "#B45309" : shirt} stroke={ink} strokeWidth="5.5" /><circle cx="156" cy="282" r="14" fill={skin} stroke={ink} strokeWidth="5.5" /></g>
      )}
      <rect x="96" y="128" width="28" height="30" fill={skin} stroke={ink} strokeWidth="5" />
      <circle cx="110" cy="98" r="54" fill={skin} stroke={ink} strokeWidth="6.5" />
      {accessory()}
      {brows}
      {blinking
        ? <g stroke={ink} strokeWidth="4.5" strokeLinecap="round" fill="none"><path d={`M${78 + lookDx * 3.5} ${106 + lookDy * 3} Q${88 + lookDx * 3.5} ${110 + lookDy * 3} ${98 + lookDx * 3.5} ${106 + lookDy * 3}`} /><path d={`M${122 + lookDx * 3.5} ${106 + lookDy * 3} Q${132 + lookDx * 3.5} ${110 + lookDy * 3} ${142 + lookDx * 3.5} ${106 + lookDy * 3}`} /></g>
        : <g><ellipse cx={88 + lookDx * 3.5} cy={106 + lookDy * 3} rx="11" ry="13" fill="#FFFFFF" stroke={ink} strokeWidth="4.5" /><ellipse cx={132 + lookDx * 3.5} cy={106 + lookDy * 3} rx="11" ry="13" fill="#FFFFFF" stroke={ink} strokeWidth="4.5" /><circle cx={88 + lookDx * 3.5} cy={108 + lookDy * 3} r="5.5" fill={ink} /><circle cx={132 + lookDx * 3.5} cy={108 + lookDy * 3} r="5.5" fill={ink} /><circle cx={90 + lookDx * 3.5} cy={105 + lookDy * 3} r="1.9" fill="#FFFFFF" /><circle cx={134 + lookDx * 3.5} cy={105 + lookDy * 3} r="1.9" fill="#FFFFFF" /></g>}
      {mouth}
      </g>
    </svg>
  );
}

// Live edge-keyed sprite (browser mirror of the Remotion KeyedSprite in
// src/video/sitcom.jsx): the shared strict keyer (src/lib/sprite-key.mjs)
// strips pure near-white / chroma-green border-connected backdrops at load
// so no white rectangle or green screen ever reaches the live stage, and
// results are cached per source. Already-transparent PNGs pass through.
const liveKeyedSpritePromises = new Map();
const resolvedLiveKeyedSprites = new Map();
function keyLiveSprite(src) {
  if (liveKeyedSpritePromises.has(src)) return liveKeyedSpritePromises.get(src);
  const promise = (async () => {
    const img = await loadImageElement(src);
    const naturalW = img.width || 0;
    const naturalH = img.height || 0;
    if (!naturalW || !naturalH) return src;
    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return src;
    ctx.drawImage(img, 0, 0, width, height);
    let imageData;
    try {
      imageData = ctx.getImageData(0, 0, width, height);
    } catch {
      return src; // tainted canvas (cross-origin art): keep the original
    }
    const result = keySpritePixels(imageData.data, width, height);
    if (!result.keyed) return src;
    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL("image/png");
  })().catch(() => src).then((out) => {
    resolvedLiveKeyedSprites.set(src, out);
    if (resolvedLiveKeyedSprites.size > 24) {
      const oldest = resolvedLiveKeyedSprites.keys().next().value;
      resolvedLiveKeyedSprites.delete(oldest);
      liveKeyedSpritePromises.delete(oldest);
    }
    return out;
  });
  liveKeyedSpritePromises.set(src, promise);
  return promise;
}
function LiveKeyedSprite({ src, style, className, alt }) {
  const [readySrc, setReadySrc] = useState(() => resolvedLiveKeyedSprites.get(src) ?? src);
  useEffect(() => {
    if (!src) return undefined;
    if (resolvedLiveKeyedSprites.has(src)) {
      setReadySrc(resolvedLiveKeyedSprites.get(src));
      return undefined;
    }
    let cancelled = false;
    keyLiveSprite(src).then((out) => { if (!cancelled) setReadySrc(out); });
    return () => { cancelled = true; };
  }, [src]);
  if (!src) return null;
  return <img className={className} src={readySrc} alt={alt ?? ""} draggable={false} style={style} />;
}

// Animated custom-sprite figure (live mirror of the Remotion sprite rig in
// src/video/sitcom.jsx): a flat uploaded PNG is never left frozen, but NO
// mouth/eye graphic is drawn over it at a fixed percentage (that parked
// floating lips on chests/shirts). Instead the whole sprite animates
// cleanly from the real audio lip amplitude — squash-and-stretch, gentle
// bounce, head-nod/tilt — with an expressive warm glow while speaking.
// An explicitly calibrated face anchor (faceAnchorOf) may set the nod
// pivot only. A waist-up/bust sprite is normalized to the waist-up
// fraction of the standard figure height over only the rig's clipped
// lower legs (below its waist line), so busts never render as giant heads
// and the uploaded art always renders on top; full-body sprites fill the
// figure height, floor-anchored.
function AnimatedSpriteFigure({ member, speaking = false, lipAmplitude = 0, expression = "default", pose = "standing", seated = false, facing = 1 }) {
  const torsoOnly = spriteIsTorsoOnly(member);
  const heightFraction = spriteHeightFraction(member);
  const faceAnchor = faceAnchorOf(member);
  const lip = speaking ? clamp(Math.abs(Number(lipAmplitude) || 0), 0, 1) : 0;
  // Multi-mouth slots: the measured lip amplitude selects the base frame
  // (listening), talking-open (normal syllables) or talking-wide (loud
  // vowels/exclamations) exactly like the Remotion render.
  const spriteSrc = mouthSpriteForMember(member, { speaking, lip }).src || member.spriteUrl || member.talkingOpenSprite || member.talkingWideSprite || "";
  const nodDeg = speaking ? Math.sin(lip * 22) * 1.8 + lip * 2.4 * (facing < 0 ? -1 : 1) : 0;
  return (
    <span
      className={"stage-sprite-figure" + (speaking ? " speaking" : "")}
      style={{
        position: "relative", display: "block", height: "100%", width: "100%",
        transform: `scaleX(${facing < 0 ? -1 : 1}) translateY(${speaking ? -lip * 6 : 0}px) rotate(${nodDeg}deg) scale(${1 + lip * 0.02}, ${1 + lip * 0.04})`,
        transformOrigin: faceAnchor ? `${faceAnchor.x}% ${faceAnchor.y}%` : "50% 100%",
      }}
    >
      {torsoOnly && (
        // Waist-up art has no legs of its own: only the rig's lower legs
        // (clipped below the sprite's waist line) sit behind it — the
        // uploaded sprite below always renders on top, never replaced.
        <span style={{ position: "absolute", inset: 0, display: "block", clipPath: `inset(${heightFraction * 100}% 0 0 0)` }}>
          <StageBodyArt member={member} expression={expression} speaking={speaking} lipAmplitude={lip} pose={pose} seated={seated} />
        </span>
      )}
      {/* The uploaded art alone (edge-keyed live) — no overlay
          mouth/eyes/brows at any guessed fixed percentage. */}
      <LiveKeyedSprite
        className="stage-sprite-img"
        src={spriteSrc}
        alt={member.name}
        style={torsoOnly
          ? { position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", height: `${heightFraction * 100}%`, width: "auto", maxWidth: "100%", objectFit: "contain",
            filter: speaking ? `drop-shadow(0 0 ${Math.round(10 + lip * 14)}px rgba(245,158,11,${(0.65 + lip * 0.3).toFixed(2)})) drop-shadow(0 6px 6px rgba(0,0,0,0.55))` : undefined }
          : { height: "100%", objectFit: "contain",
            filter: speaking ? `drop-shadow(0 0 ${Math.round(10 + lip * 14)}px rgba(245,158,11,${(0.65 + lip * 0.3).toFixed(2)})) drop-shadow(0 6px 6px rgba(0,0,0,0.55))` : undefined }}
      />
      {pose === "holdingCup" && <span style={{ position: "absolute", right: "8%", top: "30%", fontSize: "22px", lineHeight: 1, filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.5))" }}>☕</span>}
      {pose === "holdingPhone" && <span style={{ position: "absolute", right: "6%", top: "24%", fontSize: "22px", lineHeight: 1, filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.5))" }}>📱</span>}
      {pose === "holdingNotebook" && <span style={{ position: "absolute", left: "10%", top: "46%", fontSize: "22px", lineHeight: 1, filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.5))" }}>📓</span>}
      {pose === "eating" && <span style={{ position: "absolute", left: "50%", top: "62%", transform: "translateX(-50%)", fontSize: "22px", lineHeight: 1, filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.5))" }}>🍽️</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Backdrop artwork: lightweight inline SVG scenes per preset, in the same
// spirit as the Remotion compositions (src/video/compositions.jsx) but
// rendered live in the browser stage.
// ---------------------------------------------------------------------------
// Infinite-world live backdrop: any location without hand-drawn hero art is
// composed procedurally from the shared world spec (same composer the 1080p
// render uses), so the preview shows the campground/car/mall/arcade/pews…
// a script actually asked for.
function ProceduralBackdropArt({ scene }) {
  const world = composeWorld(scene ?? {});
  const p = world.palette;
  const K = "#1F2430";
  const gid = `live-world-${world.seed}`;
  const motif = (name) => {
    switch (name) {
      case "pines": return <g fill="#2F6B33" stroke={K} strokeWidth="4">{[40, 180, 330, 500, 650].map((x) => <g key={x}><polygon points={`${x},330 ${x + 55},150 ${x + 110},330`} /><rect x={x + 46} y="330" width="18" height="42" fill="#6B4A2F" /></g>)}</g>;
      case "tent": return <g stroke={K} strokeWidth="5"><polygon points="270,345 400,205 530,345" fill={p.accent} /><polygon points="365,345 400,275 435,345" fill="#7C2D12" /></g>;
      case "campfire": return <g stroke={K} strokeWidth="4"><ellipse cx="400" cy="368" rx="74" ry="20" fill="#8A6642" /><path d="M372 362 Q400 296 428 362 Q414 372 400 360 Q386 372 372 362Z" fill="#F59E0B" /></g>;
      case "boothSeats": return <g stroke={K} strokeWidth="5"><rect x="150" y="268" width="170" height="96" rx="18" fill={p.accent} /><rect x="480" y="268" width="170" height="96" rx="18" fill={p.accent} /><rect x="330" y="312" width="140" height="16" fill="#EDEDED" /></g>;
      case "pews": return <g stroke={K} strokeWidth="5" fill="#8A5A33">{[0, 1].map((row) => [0, 1].map((side) => <g key={`${row}-${side}`}><rect x={side ? 460 : 90} y={290 + row * 52} width="250" height="18" /><rect x={side ? 460 : 90} y={322 + row * 52} width="250" height="16" /></g>))}</g>;
      case "stainedGlass": return <g stroke={K} strokeWidth="4">{[120, 400, 680].map((x, i) => <path key={i} d={`M${x - 42} 210 L${x - 42} 120 Q${x} 78 ${x + 42} 120 L${x + 42} 210Z`} fill={["#7FB2E5", "#F28B82", "#F5C542"][i]} opacity="0.85" />)}</g>;
      case "cross": return <g stroke={K} strokeWidth="6" strokeLinecap="round"><line x1="400" y1="205" x2="400" y2="275" /><line x1="372" y1="230" x2="428" y2="230" /></g>;
      case "dashboard": return <g stroke={K} strokeWidth="5"><path d="M0 450 L0 360 Q400 310 800 360 L800 450Z" fill="#26303E" /><circle cx="400" cy="398" r="44" fill="none" strokeWidth="10" /></g>;
      case "windshieldRoad": return <g><polygon points="0,360 800,360 800,450 0,450" fill="#3A3F4A" /><polygon points="340,360 460,360 540,450 260,450" fill="#4A505E" />{[0, 1, 2, 3].map((i) => <rect key={i} x={392} y={368 + i * 22} width="16" height={10 + i * 5} fill="#F5C542" />)}{[80, 260, 540, 720].map((x) => <polygon key={x} points={`${x},352 ${x + 26},296 ${x + 52},352`} fill="#2F6B33" />)}</g>;
      case "rearSeat": return <g stroke={K} strokeWidth="5"><rect x="90" y="300" width="620" height="90" rx="26" fill="#5B4632" /></g>;
      case "storefronts": return <g stroke={K} strokeWidth="5">{[60, 300, 540].map((x, i) => <g key={i}><rect x={x} y="200" width="200" height="150" fill={["#F2C57C", "#BFE3F2", "#F6C79B"][i]} /><polygon points={`${x - 10},205 ${x + 210},205 ${x + 185},165 ${x + 15},165`} fill={["#7C5CBF", "#C94F38", "#2F7D8C"][i]} /><rect x={x + 24} y="240" width="64" height="110" fill="#7FB2E5" /></g>)}</g>;
      case "arcadeCabinets": return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3, 4].map((i) => <g key={i}><rect x={70 + i * 140} y="205" width="96" height="150" rx="10" fill={["#7C3AED", "#DB2777", "#0891B2", "#EA580C", "#059669"][i]} /><rect x={86 + i * 140} y="222" width="64" height="58" fill="#0F172A" /></g>)}</g>;
      case "neonSign": return <g><rect x="230" y="70" width="340" height="64" rx="16" fill="#171233" stroke={p.accent} strokeWidth="5" /><text x="400" y="112" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="30" fontWeight="900" fill={p.accent}>{world.signText.slice(0, 16)}</text></g>;
      case "houseFront": return <g stroke={K} strokeWidth="5"><rect x="220" y="200" width="360" height="150" fill={p.wall} /><polygon points="200,205 400,120 600,205" fill={p.accent} /><rect x="375" y="280" width="50" height="70" fill="#5B8DEF" /></g>;
      case "porch": return <g stroke={K} strokeWidth="5"><rect x="200" y="190" width="400" height="16" fill="#8A5A33" /><line x1="230" y1="206" x2="230" y2="350" /><line x1="570" y1="206" x2="570" y2="350" /><polygon points="300,390 500,390 530,350 270,350" fill="#CFC4B0" /></g>;
      case "lockers": return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3].map((i) => <rect key={i} x={70 + i * 60} y="180" width="52" height="170" fill={i % 2 ? "#2F7D8C" : "#B5533C"} />)}{[0, 1, 2, 3].map((i) => <rect key={"b" + i} x={500 + i * 60} y="180" width="52" height="170" fill={i % 2 ? "#B5533C" : "#2F7D8C"} />)}</g>;
      case "chalkboard": return <g stroke={K} strokeWidth="6"><rect x="210" y="80" width="380" height="180" fill="#2F5D46" /><text x="400" y="170" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="40" fontWeight="800" fill="#FFFFFF">ABC 123</text></g>;
      case "desks": return <g stroke={K} strokeWidth="4" fill="#C98A4B">{[0, 1, 2].map((i) => <polygon key={i} points={`${140 + i * 210},390 ${250 + i * 210},390 ${228 + i * 210},332 ${162 + i * 210},332`} />)}</g>;
      case "sofa": return <g stroke={K} strokeWidth="5" fill="#7A9B76"><rect x="240" y="272" width="320" height="78" rx="24" /><rect x="220" y="288" width="64" height="62" rx="18" /><rect x="516" y="288" width="64" height="62" rx="18" /></g>;
      case "bed": return <g stroke={K} strokeWidth="5"><rect x="260" y="262" width="196" height="58" fill="#C94F38" /><rect x="272" y="230" width="176" height="42" rx="14" fill="#F5EFE0" /></g>;
      case "counter": return <g stroke={K} strokeWidth="5"><rect x="180" y="290" width="440" height="70" fill="#8A5A33" /><rect x="160" y="274" width="480" height="22" fill="#A9713F" /></g>;
      case "newsScreen": return <g stroke="#4EA8FF" strokeWidth="5"><rect x="196" y="56" width="408" height="196" rx="16" fill="#1D3A75" /><text x="400" y="150" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="30" fontWeight="800" fill="#FFFFFF">NEW HOPE</text></g>;
      case "newsDesk": return <g stroke={K} strokeWidth="6"><polygon points="224,340 576,340 646,432 154,432" fill="#274B8F" /></g>;
      case "buildingsRow": return <g stroke={K} strokeWidth="5">{[20, 180, 340, 500, 650].map((x, i) => <rect key={i} x={x} y={150 + (i % 2) * 30} width="110" height="190" fill={["#5B6B82", "#46536B", "#6B7A90", "#3F4E68", "#5B6B82"][i]} />)}</g>;
      case "mountains": return <g stroke={K} strokeWidth="5"><polygon points="0,340 180,150 360,340" fill="#7A86A3" /><polygon points="300,340 520,110 740,340" fill="#5E6B8C" /></g>;
      case "oceanBand": return <g><rect y="250" width="800" height="90" fill="#2E9DB4" stroke={K} strokeWidth="4" /></g>;
      case "boardwalk": return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={i * 136} y="342" width="120" height="26" fill="#A9713F" />)}</g>;
      case "barn": return <g stroke={K} strokeWidth="5"><rect x="300" y="220" width="200" height="130" fill="#C94F38" /><polygon points="285,225 400,150 515,225" fill="#8A5A33" /></g>;
      case "bleachers": return <g stroke={K} strokeWidth="4" fill="#9AA5B5">{[0, 1, 2].map((i) => <rect key={i} x={80 + i * 30} y={300 - i * 34} width="640" height="20" />)}</g>;
      case "stageCurtain": return <g fill="#8B1E3F" stroke={K} strokeWidth="4"><path d="M0 0 L170 0 Q120 220 170 450 L0 450Z" /><path d="M800 0 L630 0 Q680 220 630 450 L800 450Z" /></g>;
      case "spotlight": return <polygon points="400,0 250,450 550,450" fill="#FFF3B0" opacity="0.20" />;
      case "bookshelves": return <g stroke={K} strokeWidth="4">{[70, 620].map((x) => <g key={x}><rect x={x} y="190" width="130" height="150" fill="#8A5A33" />{[0, 1, 2, 3].map((i) => <rect key={i} x={x + 12 + i * 28} y="210" width="20" height="52" fill={["#C94F38", "#38BDF8", "#F5C542", "#34D399"][i]} />)}</g>)}</g>;
      case "gazebo": return <g stroke={K} strokeWidth="5"><ellipse cx="400" cy="252" rx="104" ry="24" fill="#C94F38" /><polygon points="320,252 400,196 480,252" fill="#5B8DEF" /></g>;
      case "signBoard": return <g stroke={K} strokeWidth="4"><rect x="270" y="105" width="260" height="58" rx="10" fill="#8A5A33" /><text x="400" y="144" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="22" fontWeight="800" fill="#FFF7E6">{world.signText.slice(0, 22)}</text></g>;
      default: return <g stroke={K} strokeWidth="4"><rect x="90" y="110" width="170" height="150" fill="#BFE3F2" /><rect x="540" y="110" width="170" height="150" fill="#BFE3F2" /></g>;
    }
  };
  const tod = world.timeOfDay || scene?.timeOfDay || "day";
  return (
    <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={p.skyTop} /><stop offset="1" stopColor={p.skyBot} /></linearGradient></defs>
      <rect width="800" height="450" fill={`url(#${gid})`} />
      {!world.indoor && <><circle cx="690" cy="68" r="32" fill="#FFD75E" stroke={K} strokeWidth="4" /><g fill="#FFFFFF" opacity="0.8"><ellipse cx="150" cy="70" rx="70" ry="20" /></g></>}
      <rect y="328" width="800" height="122" fill={p.floor} stroke={K} strokeWidth="5" />
      {world.motifs.map((m, i) => <g key={m + i}>{motif(m)}</g>)}
      {world.archetype === "carInterior" && <>{motif("rearSeat")}{motif("dashboard")}</>}
      {tod === "night" && <rect width="800" height="450" fill="#080C2A" opacity="0.32" />}
      {tod === "sunset" && <rect width="800" height="450" fill="#FB923C" opacity="0.15" />}
      {tod === "neon" && <rect width="800" height="450" fill="#2B1055" opacity="0.25" />}
    </svg>
  );
}

function BackdropArt({ preset, scene }) {
  const sky = (a, b) => (
    <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
      <rect width="800" height="450" fill="url(#bk-sky)" />
    </svg>
  );
  const K = "#1F2430";
  const HERO_LIVE = new Set(["bedroom", "hallway", "townSquare", "highSchool", "school", "youthRoom", "coffeeShop", "newsDesk", "mainStreet", "suburban", "bigCity", "street", "nationalPark", "forest", "boardwalk", "beach", "park", "mountainRoad", "kitchen", "livingRoom", "patio", "office", "newsroom", "newsStudio", "roadsideDiner", "diner", "classroom", "garage", "cutaway1849", "courthouse", "churchSanctuary"]);
  if (scene && !HERO_LIVE.has(preset)) return <ProceduralBackdropArt scene={scene} />;
  switch (preset) {
    case "bedroom":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-bed" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFE9C9" /><stop offset="1" stopColor="#F5C489" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-bed)" /><rect y="328" width="800" height="122" fill="#B08968" stroke={K} strokeWidth="5" />
          <g stroke={K} strokeWidth="5"><rect x="52" y="64" width="196" height="204" rx="8" fill="#7FB2E5" /><line x1="150" y1="64" x2="150" y2="268" strokeWidth="4" /><line x1="52" y1="166" x2="248" y2="166" strokeWidth="4" /></g>
          <circle cx="196" cy="112" r="26" fill="#FFD75E" stroke={K} strokeWidth="4" /><polygon points="52,268 110,190 150,268" fill="#5F8F5E" opacity="0.8" /><polygon points="150,268 205,205 248,268" fill="#3E7C43" opacity="0.8" />
          <path d="M52 64 Q76 150 64 268 L96 268 Q88 150 96 64Z" fill="#E4572E" stroke={K} strokeWidth="4" /><path d="M248 64 Q224 150 236 268 L204 268 Q212 150 204 64Z" fill="#E4572E" stroke={K} strokeWidth="4" />
          <g stroke={K} strokeWidth="4"><rect x="330" y="78" width="118" height="92" fill="#FFF7E6" /><rect x="472" y="92" width="92" height="72" fill="#BFE3F2" /></g>
          <circle cx="389" cy="116" r="20" fill="#F59E0B" stroke={K} strokeWidth="4" /><path d="M342 158 Q389 118 436 158" fill="none" stroke="#3E7C43" strokeWidth="8" />
          <path d="M0 44 Q400 104 800 40" fill="none" stroke={K} strokeWidth="4" />
          <g fill="#FFE28A" stroke={K} strokeWidth="3"><circle cx="120" cy="62" r="9" /><circle cx="300" cy="82" r="9" /><circle cx="500" cy="76" r="9" /><circle cx="680" cy="56" r="9" /></g>
          <g stroke={K} strokeWidth="5"><rect x="262" y="262" width="196" height="18" fill="#8A5A33" /><rect x="278" y="280" width="14" height="72" fill="#8A5A33" /><rect x="428" y="280" width="14" height="72" fill="#8A5A33" /></g>
          <rect x="330" y="240" width="64" height="24" rx="4" fill="#FFFFFF" stroke={K} strokeWidth="4" />
          <g stroke={K} strokeWidth="5"><rect x="548" y="196" width="210" height="104" rx="14" fill="#8A5A33" /><rect x="560" y="262" width="200" height="42" fill="#F5EFE0" /></g>
          <rect x="560" y="266" width="200" height="58" fill="#C94F38" stroke={K} strokeWidth="4" /><path d="M560 286 L760 286 M560 306 L760 306 M620 266 L620 324 M690 266 L690 324" stroke="#F2D492" strokeWidth="5" />
          <rect x="578" y="226" width="84" height="36" rx="12" fill="#FFFFFF" stroke={K} strokeWidth="4" />
          <ellipse cx="400" cy="406" rx="220" ry="34" fill="#C97B4A" stroke={K} strokeWidth="4" />
        </svg>
      );
    case "hallway":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#E8D9B8" />
          <polygon points="0,0 800,0 640,120 160,120" fill="#D9C08A" stroke={K} strokeWidth="5" />
          <polygon points="160,120 640,120 640,330 160,330" fill="#F2E3BC" stroke={K} strokeWidth="5" />
          <polygon points="0,450 160,330 640,330 800,450" fill="#C9A86A" stroke={K} strokeWidth="5" />
          <g stroke={K} strokeWidth="4"><rect x="20" y="90" width="130" height="240" fill="#B5533C" /><rect x="30" y="104" width="52" height="66" fill="#D97762" /><rect x="92" y="104" width="48" height="66" fill="#D97762" /><rect x="30" y="182" width="52" height="66" fill="#D97762" /><rect x="92" y="182" width="48" height="66" fill="#D97762" /></g>
          <g stroke={K} strokeWidth="4"><rect x="650" y="90" width="130" height="240" fill="#2F7D8C" /><rect x="660" y="104" width="48" height="66" fill="#4FA3B5" /><rect x="718" y="104" width="52" height="66" fill="#4FA3B5" /><rect x="660" y="182" width="48" height="66" fill="#4FA3B5" /><rect x="718" y="182" width="52" height="66" fill="#4FA3B5" /></g>
          <g stroke={K} strokeWidth="5"><rect x="300" y="150" width="76" height="180" fill="#8A5A33" /><rect x="424" y="150" width="76" height="180" fill="#8A5A33" /><rect x="322" y="172" width="32" height="44" fill="#BFE3F2" /><rect x="446" y="172" width="32" height="44" fill="#BFE3F2" /></g>
          <g stroke={K} strokeWidth="4"><rect x="540" y="140" width="86" height="110" fill="#FFF7E6" /><rect x="550" y="150" width="28" height="24" fill="#F59E0B" /><rect x="584" y="150" width="32" height="24" fill="#38BDF8" /><rect x="550" y="182" width="66" height="28" fill="#F472B6" /></g>
          <rect x="300" y="36" width="200" height="30" rx="6" fill="#C94F38" stroke={K} strokeWidth="4" /><text x="400" y="58" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="17" fontWeight="800" fill="#FFF7E6">NEW HOPE HIGH</text>
          <polygon points="160,120 260,120 230,330 160,330" fill="#BFE3F2" opacity="0.35" /><polygon points="540,120 640,120 640,330 570,330" fill="#BFE3F2" opacity="0.35" />
        </svg>
      );
    case "townSquare":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-ts" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F6A96B" /><stop offset="1" stopColor="#FFE9C4" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-ts)" />
          <circle cx="400" cy="118" r="42" fill="#FFD75E" stroke={K} strokeWidth="5" opacity="0.95" />
          <g fill="#FFFFFF" opacity="0.85"><ellipse cx="140" cy="78" rx="80" ry="24" /><ellipse cx="660" cy="64" rx="90" ry="26" /></g>
          <rect y="300" width="800" height="150" fill="#7FB069" stroke={K} strokeWidth="5" />
          <polygon points="330,450 470,450 425,316 375,316" fill="#E8D8B0" stroke={K} strokeWidth="4" />
          <g stroke={K} strokeWidth="5"><rect x="64" y="210" width="130" height="106" fill="#FFF7E6" /><polygon points="52,214 129,138 206,214" fill="#5B6B82" /><rect x="108" y="150" width="42" height="66" fill="#FFF7E6" /><polygon points="100,152 129,108 158,152" fill="#C94F38" /></g>
          <g stroke={K} strokeWidth="5"><rect x="590" y="196" width="150" height="120" fill="#F2C57C" /><polygon points="578,200 665,144 752,200" fill="#C94F38" /><rect x="610" y="250" width="44" height="66" fill="#5B8DEF" /><rect x="678" y="250" width="44" height="66" fill="#5B8DEF" /></g>
          <g stroke={K} strokeWidth="5"><ellipse cx="400" cy="252" rx="104" ry="24" fill="#C94F38" /><polygon points="320,252 400,196 480,252" fill="#5B8DEF" /><line x1="336" y1="252" x2="336" y2="314" /><line x1="376" y1="252" x2="376" y2="314" /><line x1="424" y1="252" x2="424" y2="314" /><line x1="464" y1="252" x2="464" y2="314" /></g>
          <rect x="316" y="312" width="168" height="14" fill="#8A5A33" stroke={K} strokeWidth="4" />
          <g stroke={K} strokeWidth="5"><rect x="238" y="238" width="16" height="84" fill="#6B4A2F" /><circle cx="246" cy="206" r="52" fill="#3E7C43" /><rect x="548" y="230" width="16" height="92" fill="#6B4A2F" /><circle cx="556" cy="196" r="58" fill="#35753A" /></g>
          <g><rect x="60" y="356" width="160" height="26" rx="10" fill="#B5533C" stroke={K} strokeWidth="4" /><rect x="580" y="356" width="160" height="26" rx="10" fill="#2F7D8C" stroke={K} strokeWidth="4" /></g>
        </svg>
      );
    case "highSchool":
    case "school":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#AEE2F5" stroke={K} strokeWidth="6" />
          <rect y="330" width="800" height="120" fill="#7FB069" stroke={K} strokeWidth="6" />
          <g stroke={K} strokeWidth="6"><rect x="170" y="120" width="460" height="220" fill="#F2C57C" /><polygon points="150,125 400,45 650,125" fill="#C94F38" /></g>
          <rect x="290" y="80" width="220" height="52" rx="8" fill="#FFF7E6" stroke={K} strokeWidth="5" />
          <text x="400" y="114" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="24" fontWeight="800" fill={K}>NEW HOPE HIGH</text>
          <g stroke={K} strokeWidth="5"><rect x="360" y="230" width="80" height="110" fill="#5B8DEF" /><rect x="210" y="190" width="80" height="70" fill="#BFE3F2" /><rect x="510" y="190" width="80" height="70" fill="#BFE3F2" /></g>
          <g stroke={K} strokeWidth="5"><line x1="640" y1="90" x2="640" y2="180" /><polygon points="640,92 690,104 640,118" fill="#EF4444" /></g>
          <polygon points="340,450 460,450 430,340 370,340" fill="#E8D8B0" stroke={K} strokeWidth="4" />
        </svg>
      );
    case "youthRoom":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#FFE8C7" stroke={K} strokeWidth="6" />
          <rect y="330" width="800" height="120" fill="#B08968" stroke={K} strokeWidth="6" />
          <path d="M0 60 Q400 130 800 55" fill="none" stroke={K} strokeWidth="5" />
          <g fill="#FFD75E" stroke={K} strokeWidth="4"><circle cx="140" cy="82" r="12" /><circle cx="330" cy="98" r="12" /><circle cx="520" cy="96" r="12" /><circle cx="690" cy="76" r="12" /></g>
          <g stroke={K} strokeWidth="6" fill="#FFFFFF"><rect x="310" y="80" width="180" height="110" rx="10" /></g>
          <text x="400" y="128" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="25" fontWeight="800" fill={K}>YOUTH GROUP</text>
          <g stroke={K} strokeWidth="6"><line x1="400" y1="212" x2="400" y2="252" /><line x1="382" y1="226" x2="418" y2="226" /></g>
          <g stroke={K} strokeWidth="5" fill="#7FB5A8"><rect x="120" y="280" width="280" height="70" rx="22" /><rect x="90" y="300" width="70" height="55" rx="18" /></g>
          <g stroke={K} strokeWidth="5" fill="#F2D492"><rect x="520" y="250" width="170" height="90" /><line x1="520" y1="295" x2="690" y2="295" /></g>
        </svg>
      );
    case "coffeeShop":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#FFF1D6" stroke={K} strokeWidth="6" />
          <rect y="330" width="800" height="120" fill="#A9713F" stroke={K} strokeWidth="6" />
          <rect x="220" y="55" width="360" height="64" rx="10" fill="#8A5A33" stroke={K} strokeWidth="6" />
          <text x="400" y="97" textAnchor="middle" fontFamily="Georgia, serif" fontSize="34" fontWeight="800" fill="#FFF7E6">Grind Coffee</text>
          <g stroke={K} strokeWidth="5" fill="#2F5D46"><rect x="80" y="150" width="150" height="100" /><rect x="570" y="150" width="150" height="100" /></g>
          <g fill="#FFFFFF" fontFamily="Arial, sans-serif" fontSize="19" fontWeight="700"><text x="155" y="192" textAnchor="middle">LATTE</text><text x="155" y="220" textAnchor="middle">$4</text><text x="645" y="192" textAnchor="middle">NEWS</text><text x="645" y="220" textAnchor="middle">TODAY</text></g>
          <g stroke={K} strokeWidth="5"><line x1="200" y1="0" x2="200" y2="60" /><polygon points="172,60 228,60 214,100 186,100" fill="#F5C542" /><line x1="600" y1="0" x2="600" y2="60" /><polygon points="572,60 628,60 614,100 586,100" fill="#F5C542" /></g>
          <rect x="150" y="300" width="500" height="22" fill="#7C4A21" stroke={K} strokeWidth="5" />
          <g fill="#FFFFFF" stroke={K} strokeWidth="4"><rect x="270" y="340" width="46" height="34" rx="6" /><rect x="490" y="340" width="46" height="34" rx="6" /></g>
        </svg>
      );
    case "newsDesk":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#13294F" stroke={K} strokeWidth="6" />
          <rect x="180" y="60" width="440" height="170" rx="14" fill="#1D3A75" stroke="#7FB2E5" strokeWidth="6" />
          <text x="400" y="138" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="52" fontWeight="800" fill="#FFFFFF">NEW HOPE</text>
          <text x="400" y="188" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="34" fontWeight="800" fill="#F5C542">EVENING NEWS</text>
          <polygon points="230,330 570,330 630,420 170,420" fill="#274B8F" stroke={K} strokeWidth="6" />
          <rect x="230" y="330" width="340" height="16" fill="#E4572E" stroke={K} strokeWidth="4" />
          <g stroke={K} strokeWidth="5"><rect x="90" y="330" width="110" height="70" fill="#1D3A75" /><rect x="600" y="330" width="110" height="70" fill="#1D3A75" /></g>
        </svg>
      );
    case "mainStreet":
    case "suburban":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8FC7EE" /><stop offset="1" stopColor="#FFE3B8" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky2)" stroke={K} strokeWidth="6" />
          <circle cx="690" cy="70" r="34" fill="#FFD75E" stroke={K} strokeWidth="5" />
          <rect y="320" width="800" height="130" fill="#79B667" stroke={K} strokeWidth="6" />
          <g stroke={K} strokeWidth="5"><rect x="60" y="200" width="150" height="120" fill="#F6C79B" /><polygon points="45,205 135,150 225,205" fill="#C94F38" /><rect x="560" y="210" width="150" height="110" fill="#BFE3F2" /><polygon points="545,215 635,160 725,215" fill="#5B8DEF" /></g>
          <g stroke={K} strokeWidth="5"><rect x="300" y="230" width="16" height="100" fill="#8A5A33" /><ellipse cx="308" cy="195" rx="70" ry="55" fill="#3E7C43" /><rect x="470" y="240" width="14" height="90" fill="#8A5A33" /><ellipse cx="477" cy="210" rx="56" ry="46" fill="#35753A" /></g>
          <polygon points="0,360 800,360 800,450 0,450" fill="#3A3F4A" stroke={K} strokeWidth="4" />
          <g fill="#F5C542">{Array.from({ length: 5 }, (_, i) => <rect key={i} x={60 + i * 160} y="400" width="70" height="9" />)}</g>
        </svg>
      );
    case "bigCity":
    case "street":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7FB2E5" /><stop offset="1" stopColor="#DCEEFF" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="700" cy="70" r="34" fill="#FFD75E" />
          <g fill="#FFFFFF" opacity="0.85"><ellipse cx="150" cy="70" rx="70" ry="22" /><ellipse cx="420" cy="52" rx="56" ry="18" /></g>
          <g>
            <rect x="20" y="150" width="110" height="190" fill="#5B6B82" /><rect x="150" y="110" width="90" height="230" fill="#46536B" />
            <rect x="260" y="170" width="120" height="170" fill="#5B6B82" /><rect x="560" y="130" width="100" height="210" fill="#3F4E68" />
            <rect x="680" y="180" width="100" height="160" fill="#5B6B82" />
            <g fill="#FCE8A6" opacity="0.9">
              {Array.from({ length: 40 }, (_, i) => <rect key={i} x={36 + (i % 6) * 18 + (i > 19 ? 520 : 0)} y={166 + Math.floor(i / 6) * 24} width="10" height="12" />)}
            </g>
          </g>
          <g><rect x="400" y="250" width="10" height="60" fill="#6B4A2F" /><circle cx="405" cy="225" r="48" fill="#3E7C43" /><circle cx="372" cy="248" r="28" fill="#4C9350" /></g>
          <rect y="320" width="800" height="36" fill="#9AA3B2" />
          <polygon points="0,356 800,356 800,450 0,450" fill="#343945" />
          <g fill="#F5C542">{Array.from({ length: 6 }, (_, i) => <rect key={i} x={40 + i * 140} y="398" width="64" height="8" />)}</g>
        </svg>
      );
    case "nationalPark":
    case "forest":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#A8D8EA" /><stop offset="1" stopColor="#E4F2DF" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="680" cy="66" r="32" fill="#FFE28A" />
          <g fill="#5F8F5E" opacity="0.75">
            <polygon points="0,340 90,150 180,340" /><polygon points="140,340 240,120 340,340" /><polygon points="420,340 510,140 600,340" /><polygon points="620,340 710,160 800,340" />
          </g>
          <rect y="330" width="800" height="120" fill="#6FA65F" />
          <g>
            <rect x="110" y="230" width="16" height="120" fill="#6B4A2F" /><polygon points="60,250 118,120 176,250" fill="#2F6B33" />
            <rect x="640" y="210" width="18" height="140" fill="#6B4A2F" /><polygon points="585,235 649,95 713,235" fill="#35753A" />
            <rect x="350" y="250" width="12" height="95" fill="#6B4A2F" /><polygon points="312,265 356,165 400,265" fill="#2F6B33" />
          </g>
          <ellipse cx="240" cy="380" rx="90" ry="26" fill="#4C7A40" opacity="0.8" /><ellipse cx="580" cy="395" rx="110" ry="28" fill="#4C7A40" opacity="0.8" />
        </svg>
      );
    case "boardwalk":
    case "beach":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6FB7E8" /><stop offset="1" stopColor="#CDEFFF" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="120" cy="72" r="36" fill="#FFD75E" />
          <rect y="250" width="800" height="90" fill="#2E9DB4" />
          <path d="M0 290 Q 100 272 200 290 T 400 290 T 600 290 T 800 290" stroke="#BDEFF7" strokeWidth="7" fill="none" />
          <rect y="338" width="800" height="112" fill="#F2D492" />
          <path d="M660 360 Q 640 250 680 190" stroke="#8A6642" strokeWidth="14" fill="none" />
          <g stroke="#3E7C43" strokeWidth="10" fill="none"><path d="M680 190 Q 610 150 560 180" /><path d="M680 190 Q 710 130 770 140" /><path d="M680 190 Q 690 120 640 105" /></g>
        </svg>
      );
    case "park":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8FC7EE" /><stop offset="1" stopColor="#E2F4E4" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="90" cy="66" r="32" fill="#FFE28A" />
          <rect y="300" width="800" height="150" fill="#79B667" />
          <polygon points="330,450 470,450 430,300 370,300" fill="#D9C08A" />
          <g><rect x="150" y="180" width="16" height="130" fill="#6B4A2F" /><circle cx="158" cy="150" r="64" fill="#3E7C43" /></g>
          <g><rect x="620" y="170" width="16" height="140" fill="#6B4A2F" /><circle cx="628" cy="140" r="70" fill="#35753A" /></g>
          <g><rect x="330" y="330" width="140" height="10" rx="4" fill="#8A6642" /><rect x="330" y="350" width="140" height="10" rx="4" fill="#8A6642" /><rect x="345" y="340" width="10" height="34" fill="#5D4630" /><rect x="445" y="340" width="10" height="34" fill="#5D4630" /></g>
        </svg>
      );
    case "mountainRoad":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F6B17A" /><stop offset="1" stopColor="#FDEBD2" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <polygon points="0,340 180,150 360,340" fill="#7A86A3" /><polygon points="300,340 520,110 740,340" fill="#5E6B8C" /><polygon points="600,340 800,190 800,340" fill="#7A86A3" />
          <polygon points="480,150 520,110 560,150 535,142 520,158 505,142" fill="#FFFFFF" />
          <polygon points="150,185 180,150 210,185 192,178 180,190 168,178" fill="#FFFFFF" />
          <rect y="332" width="800" height="118" fill="#8A7A5F" />
          <polygon points="350,450 450,450 415,332 385,332" fill="#3A3F4A" />
          <g fill="#F5C542"><rect x="394" y="352" width="12" height="16" /><rect x="392" y="392" width="16" height="22" /><rect x="388" y="438" width="24" height="12" /></g>
        </svg>
      );
    case "kitchen":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#EAD9B8" />
          <rect y="330" width="800" height="120" fill="#B08968" />
          <rect x="300" y="60" width="200" height="150" fill="#BFE3F2" stroke="#8A6642" strokeWidth="10" /><line x1="400" y1="60" x2="400" y2="210" stroke="#8A6642" strokeWidth="8" />
          <g fill="#8A5A33"><rect x="60" y="70" width="180" height="120" /><rect x="560" y="70" width="180" height="120" /></g>
          <g fill="#F2D492"><rect x="84" y="120" width="44" height="8" rx="4" /><rect x="584" y="120" width="44" height="8" rx="4" /></g>
          <rect x="40" y="250" width="720" height="16" fill="#8A5A33" /><rect x="160" y="266" width="480" height="70" fill="#A9713F" />
          <g fill="#EDEDED" stroke="#999" strokeWidth="2"><circle cx="180" cy="290" r="14" /><circle cx="640" cy="290" r="14" /></g>
          <ellipse cx="400" cy="392" rx="190" ry="30" fill="#7C4A21" /><rect x="250" y="392" width="16" height="46" fill="#7C4A21" /><rect x="534" y="392" width="16" height="46" fill="#7C4A21" />
        </svg>
      );
    case "livingRoom":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#D8E2D0" />
          <rect y="320" width="800" height="130" fill="#A9805A" />
          <ellipse cx="400" cy="398" rx="280" ry="42" fill="#B5533C" />
          <g><rect x="120" y="90" width="110" height="84" fill="#F5EFE0" stroke="#8A6642" strokeWidth="8" /><circle cx="175" cy="128" r="20" fill="#7FB2E5" /></g>
          <g><rect x="590" y="110" width="150" height="95" fill="#1F2430" /><rect x="602" y="122" width="126" height="71" fill="#7FB2E5" /><rect x="650" y="205" width="30" height="24" fill="#1F2430" /></g>
          <g fill="#7A9B76"><rect x="240" y="270" width="320" height="80" rx="26" /><rect x="220" y="286" width="70" height="64" rx="20" /><rect x="510" y="286" width="70" height="64" rx="20" /></g>
          <g fill="#E9C46A"><rect x="285" y="282" width="90" height="52" rx="12" /><rect x="425" y="282" width="90" height="52" rx="12" /></g>
          <line x1="85" y1="250" x2="85" y2="330" stroke="#5D4630" strokeWidth="8" /><polygon points="60,250 110,250 96,205 74,205" fill="#F2D492" />
        </svg>
      );
    case "patio":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F6A96B" /><stop offset="1" stopColor="#FDE3B8" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="400" cy="200" r="42" fill="#FFD75E" opacity="0.9" />
          <g fill="#B08968">{Array.from({ length: 12 }, (_, i) => <rect key={i} x={i * 68} y="240" width="56" height="90" />)}</g>
          <rect y="330" width="800" height="120" fill="#79B667" />
          <polygon points="180,450 620,450 560,340 240,340" fill="#CFC4B0" />
          <path d="M40 90 Q 400 160 760 90" stroke="#5D4630" strokeWidth="4" fill="none" />
          <g fill="#FFE28A"><circle cx="160" cy="112" r="9" /><circle cx="320" cy="130" r="9" /><circle cx="480" cy="130" r="9" /><circle cx="640" cy="112" r="9" /></g>
        </svg>
      );
    case "office":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#D9DEE8" />
          <rect y="320" width="800" height="130" fill="#9AA5B5" />
          <g><rect x="90" y="60" width="260" height="190" fill="#BFE3F2" stroke="#6B7688" strokeWidth="10" /><rect x="450" y="60" width="260" height="190" fill="#BFE3F2" stroke="#6B7688" strokeWidth="10" /></g>
          <g fill="#5B6B82"><rect x="120" y="150" width="50" height="100" /><rect x="190" y="120" width="60" height="130" /><rect x="490" y="140" width="55" height="110" /><rect x="570" y="110" width="65" height="140" /></g>
          <g><rect x="140" y="300" width="220" height="16" fill="#8A6642" /><rect x="200" y="262" width="80" height="38" fill="#23293D" /><rect x="440" y="300" width="220" height="16" fill="#8A6642" /><rect x="500" y="262" width="80" height="38" fill="#23293D" /></g>
        </svg>
      );
    case "newsroom":
    case "newsStudio":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#101E42" />
          <polygon points="80,0 260,0 200,300 40,300" fill="#FFFFFF" opacity="0.08" /><polygon points="720,0 540,0 600,300 760,300" fill="#FFFFFF" opacity="0.08" />
          <rect x="230" y="70" width="340" height="180" rx="12" fill="#1D3A75" stroke="#4EA8FF" strokeWidth="6" />
          <text x="400" y="175" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="64" fontWeight="800" fill="#FFFFFF">NEWS</text>
          <text x="400" y="215" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="22" fill="#F5C542">AT SIX</text>
          <polygon points="250,330 550,330 610,410 190,410" fill="#274B8F" />
          <rect x="250" y="330" width="300" height="14" fill="#F5C542" />
        </svg>
      );
    case "roadsideDiner":
    case "diner":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#CFE8E2" />
          <rect y="200" width="800" height="26" fill="#E4572E" />
          <rect y="330" width="800" height="120" fill="#8A5A33" />
          <g><rect x="90" y="90" width="180" height="110" fill="#BFE3F2" stroke="#5D4630" strokeWidth="8" /><rect x="530" y="90" width="180" height="110" fill="#BFE3F2" stroke="#5D4630" strokeWidth="8" /></g>
          <g><line x1="200" y1="0" x2="200" y2="70" stroke="#333" strokeWidth="5" /><polygon points="172,70 228,70 214,108 186,108" fill="#F5C542" /><line x1="400" y1="0" x2="400" y2="70" stroke="#333" strokeWidth="5" /><polygon points="372,70 428,70 414,108 386,108" fill="#F5C542" /><line x1="600" y1="0" x2="600" y2="70" stroke="#333" strokeWidth="5" /><polygon points="572,70 628,70 614,108 586,108" fill="#F5C542" /></g>
          <rect x="60" y="282" width="680" height="18" fill="#EDEDED" /><rect x="90" y="300" width="620" height="60" fill="#C94F38" />
          <g fill="#7A9B76"><rect x="120" y="360" width="140" height="44" rx="10" /><rect x="330" y="360" width="140" height="44" rx="10" /><rect x="540" y="360" width="140" height="44" rx="10" /></g>
        </svg>
      );
    case "classroom":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#E8E0C8" />
          <rect y="330" width="800" height="120" fill="#A9805A" />
          <rect x="200" y="70" width="400" height="180" fill="#2F5D46" stroke="#8A6642" strokeWidth="10" />
          <text x="400" y="150" textAnchor="middle" fontFamily="Comic Sans MS, Arial, sans-serif" fontSize="44" fill="#FFFFFF">ABC 123</text>
          <circle cx="690" cy="110" r="34" fill="#FFFFFF" stroke="#333" strokeWidth="5" /><line x1="690" y1="110" x2="690" y2="88" stroke="#333" strokeWidth="4" /><line x1="690" y1="110" x2="706" y2="118" stroke="#333" strokeWidth="4" />
          <g fill="#C98A4B"><polygon points="140,400 260,400 240,340 160,340" /><polygon points="340,400 460,400 440,340 360,340" /><polygon points="540,400 660,400 640,340 560,340" /></g>
        </svg>
      );
    case "garage":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#C9CFD6" />
          <rect y="330" width="800" height="120" fill="#8E97A3" />
          <rect x="90" y="80" width="300" height="250" fill="#AAB4C0" stroke="#6B7688" strokeWidth="8" />
          <g stroke="#6B7688" strokeWidth="5">{Array.from({ length: 4 }, (_, i) => <line key={i} x1="90" y1={140 + i * 48} x2="390" y2={140 + i * 48} />)}</g>
          <rect x="470" y="90" width="240" height="150" fill="#B08968" />
          <g fill="#5D4630"><rect x="500" y="120" width="14" height="60" /><rect x="545" y="120" width="14" height="45" /><circle cx="620" cy="140" r="18" /><rect x="665" y="120" width="14" height="65" /></g>
          <rect x="470" y="280" width="240" height="16" fill="#8A6642" /><rect x="485" y="296" width="210" height="50" fill="#7C4A21" />
        </svg>
      );
    case "cutaway1849":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F2C078" /><stop offset="1" stopColor="#FBE3B8" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <circle cx="120" cy="76" r="34" fill="#FFD75E" />
          <rect y="330" width="800" height="120" fill="#C99B5F" />
          <g><rect x="90" y="170" width="220" height="170" fill="#A9713F" /><polygon points="80,170 320,170 290,120 110,120" fill="#8A5A33" /><text x="200" y="158" textAnchor="middle" fontFamily="Georgia, serif" fontSize="30" fontWeight="700" fill="#FBE3B8">SALOON</text></g>
          <g><rect x="480" y="150" width="240" height="190" fill="#B98A58" /><polygon points="470,150 730,150 705,105 495,105" fill="#8A5A33" /><text x="600" y="140" textAnchor="middle" fontFamily="Georgia, serif" fontSize="28" fontWeight="700" fill="#FBE3B8">HOTEL</text></g>
          <g stroke="#6B4A2F" strokeWidth="10"><line x1="110" y1="250" x2="110" y2="340" /><line x1="290" y1="250" x2="290" y2="340" /><line x1="500" y1="240" x2="500" y2="340" /><line x1="700" y1="240" x2="700" y2="340" /></g>
          <g stroke="#6B4A2F" strokeWidth="6" fill="none"><circle cx="400" cy="360" r="38" /><line x1="400" y1="322" x2="400" y2="398" /><line x1="362" y1="360" x2="438" y2="360" /><line x1="373" y1="333" x2="427" y2="387" /><line x1="427" y1="333" x2="373" y2="387" /></g>
        </svg>
      );
    case "courthouse":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs><linearGradient id="bk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8FC7EE" /><stop offset="1" stopColor="#E8F3FB" /></linearGradient></defs>
          <rect width="800" height="450" fill="url(#bk-sky)" />
          <rect y="340" width="800" height="110" fill="#79B667" />
          <polygon points="200,140 400,60 600,140" fill="#5B6B82" stroke={K} strokeWidth="6" />
          <circle cx="400" cy="130" r="16" fill="#F5C542" stroke={K} strokeWidth="5" />
          <rect x="230" y="140" width="340" height="26" fill="#E8E3D5" stroke={K} strokeWidth="5" />
          <g stroke={K} strokeWidth="5" fill="#F5F0E1"><rect x="255" y="166" width="26" height="150" /><rect x="325" y="166" width="26" height="150" /><rect x="449" y="166" width="26" height="150" /><rect x="519" y="166" width="26" height="150" /></g>
          <rect x="380" y="240" width="40" height="92" fill="#8A5A33" stroke={K} strokeWidth="5" />
          <rect x="200" y="316" width="400" height="24" fill="#CFC8B8" stroke={K} strokeWidth="5" />
          <polygon points="330,450 470,450 436,340 364,340" fill="#D9C08A" stroke={K} strokeWidth="4" />
          <text x="400" y="162" textAnchor="middle" fontFamily="Georgia, serif" fontSize="17" fontWeight="800" fill={K}>JUSTICE</text>
        </svg>
      );
    case "churchSanctuary":
      return (
        <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect width="800" height="450" fill="#EFE3C8" stroke={K} strokeWidth="6" />
          <rect y="340" width="800" height="110" fill="#B08968" stroke={K} strokeWidth="6" />
          <g stroke={K} strokeWidth="5"><rect x="330" y="50" width="140" height="190" rx="70" fill="#F8E7B8" /><line x1="400" y1="70" x2="400" y2="220" strokeWidth="4" /><line x1="340" y1="145" x2="460" y2="145" strokeWidth="4" /></g>
          <g stroke={K} strokeWidth="4"><rect x="90" y="80" width="70" height="130" rx="34" fill="#7FB2E5" /><rect x="640" y="80" width="70" height="130" rx="34" fill="#F28B82" /></g>
          <g stroke={K} strokeWidth="6" fill="#8A5A33">
            <rect x="110" y="290" width="240" height="22" /><rect x="450" y="290" width="240" height="22" />
            <rect x="110" y="340" width="240" height="22" /><rect x="450" y="340" width="240" height="22" />
          </g>
          <g stroke={K} strokeWidth="5"><line x1="400" y1="250" x2="400" y2="300" /><line x1="378" y1="268" x2="422" y2="268" /></g>
        </svg>
      );
    default:
      return scene ? <ProceduralBackdropArt scene={scene} /> : sky("#35507A", "#7FB2E5");
  }
}

function resolveBackdropKey(scene) {
  if (scene.backdropImageUrl) return "image";
  if (scene.backdropPreset && scene.backdropPreset !== "custom" && PRESET_BY_KEY[scene.backdropPreset]) return scene.backdropPreset;
  // Infinite world: infer the archetype from the location text itself, so a
  // typed place ("tropical boardwalk arcade") composes its own layered set.
  const inferred = canonicalWorldPreset(scene.backdropPreset, `${scene.backdropPrompt} ${scene.name} ${scene.location?.customPlace ?? ""}`);
  if (inferred && inferred !== "custom") return inferred;
  return matchPresetKey(`${scene.backdropPrompt} ${scene.name}`) ?? "custom";
}

const inputStyle = { background: "#0D0F17", border: "1px solid #23293D", color: "#F3F4F6", borderRadius: "6px", padding: "6px 8px", fontSize: "12px", width: "100%", boxSizing: "border-box" };

export default function ObsidianStudioWorkspace() {
  const [savedUniverse] = useState(loadUniverse);
  const initialShow = savedUniverse.shows.find((s) => s.id === savedUniverse.activeShowId) ?? savedUniverse.shows[0];
  const initialEpisode = initialShow.episodes.find((e) => e.id === savedUniverse.activeEpisodeId) ?? initialShow.episodes[0];
  const [shows, setShows] = useState(() => savedUniverse.shows);
  const [activeShowId, setActiveShowId] = useState(() => initialShow.id);
  const [activeEpisodeId, setActiveEpisodeId] = useState(() => initialEpisode.id);
  const [viewSeason, setViewSeason] = useState(() => initialEpisode.season ?? 1);
  const [newShowName, setNewShowName] = useState("");
  const [cast, setCast] = useState(() => initialEpisode.cast.map((m) => ({ ...m })));
  const [scenes, setScenes] = useState(() => initialEpisode.scenes);
  const [activeSceneId, setActiveSceneId] = useState(() => initialEpisode.activeSceneId || null);
  const [scriptText, setScriptText] = useState(() => initialEpisode.scriptText ?? DEFAULT_SCRIPT);
  const [ollamaUrl, setOllamaUrl] = useState(() => initialEpisode.ollamaUrl ?? "http://127.0.0.1:11434");
  const [ollamaModel, setOllamaModel] = useState(() => initialEpisode.ollamaModel ?? "");
  const [directorProvider, setDirectorProvider] = useState(() => initialEpisode.directorProvider ?? "auto");
  const [renderMode, setRenderMode] = useState(() => normalizeFullEpisodeRenderMode(initialEpisode.renderMode ?? DEFAULT_RENDER_MODE));
  const [showFormat, setShowFormat] = useState(() => normalizeFullEpisodeShowFormat(initialEpisode.showFormat));
  const [episodeTitle, setEpisodeTitle] = useState(() => initialEpisode.episodeTitle ?? "");
  // No watermark state: the frame is always the clean TV frame.
  const [copyrightHolder, setCopyrightHolder] = useState(() => initialEpisode.copyrightHolder ?? "Western Wildlife Studio");
  const [mixer, setMixer] = useState(() => normalizeMixer(initialEpisode.mixer));
  const [extractedShorts, setExtractedShorts] = useState(() => (initialEpisode.shorts ?? []).map((s) => ({ ...s })));
  const [lipAmplitude, setLipAmplitude] = useState(0);
  // Clean broadcast cartoon by default: the bottom subtitle bar is hidden
  // on the live stage and in exports unless explicitly toggled on.
  const [showStageCaptions, setShowStageCaptions] = useState(false);
  const [ducking, setDucking] = useState(false);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [sfxBusyKey, setSfxBusyKey] = useState(null);
  const [isRendering, setIsRendering] = useState(false);
  const [renderResult, setRenderResult] = useState(null);
  // Exact on-disk path the user chose in the native Save dialog (the copy
  // made by "Download MP4"), shown in the UI with a 1-click Open Folder.
  const [savedVideoPath, setSavedVideoPath] = useState("");
  const [isSavingVideo, setIsSavingVideo] = useState(false);
  const [shortResult, setShortResult] = useState(null);
  const [savedShortPath, setSavedShortPath] = useState("");
  const [exportingShort, setExportingShort] = useState(false);
  const [thumbnailResult, setThumbnailResult] = useState(null);
  const [isGeneratingThumbnail, setIsGeneratingThumbnail] = useState(false);
  const [dragCastId, setDragCastId] = useState(null);
  const [spriteBusyId, setSpriteBusyId] = useState(null);

  const [vaultOpen, setVaultOpen] = useState(false);
  // AI Supervisor HUD (desktop bridge 'ai-supervisor:*'): the live watchdog
  // badge, the Auto-Fix / Instant Edit quick-command bar and Undo Last Fix.
  // In the web build the badge still renders in Watching state, while the
  // fixer/undo report that they run in the desktop app.
  const [supervisorCommand, setSupervisorCommand] = useState("");
  const [supervisorBusy, setSupervisorBusy] = useState(false);
  const [supervisorUndoBusy, setSupervisorUndoBusy] = useState(false);
  const [supervisorEventCount, setSupervisorEventCount] = useState(0);
  const [supervisorHasUndo, setSupervisorHasUndo] = useState(false);
  const [supervisorMessage, setSupervisorMessage] = useState("");
  // Minimalist studio: the Advanced Studio Drawer (cast, voices, seasons,
  // soundboard, script tabs, audit log) stays closed until asked for, and
  // the custom-idea prompt only appears when its primary button is pressed.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customIdeaOpen, setCustomIdeaOpen] = useState(false);
  const [vaultConfigured, setVaultConfigured] = useState({});
  const [vaultInputs, setVaultInputs] = useState({
    openRouter: "", gemini: "",
    vertexProject: "", vertexLocation: "us-central1", vertexAccessToken: "",
    veoModel: "veo-3.1-generate-001", videoProvider: "auto",
  });
  // Online Google AI Motion is available (and therefore the default render
  // mode) exactly when the vault reports a saved Gemini key / Vertex setup.
  const googleAiConfigured = googleAiMotionConfigured(vaultConfigured);
  // True once the director explicitly picks a Render Mode in this session;
  // the Gemini-key default never overrides that explicit choice. Cleared
  // only by the show-bible reset, so a saved "2d" reopens as the "ai"
  // default when a Gemini key is configured (the server still falls back
  // to the 2D stage if Google AI is offline or quota-limited).
  const renderModeExplicitRef = useRef(false);
  const [activeTab, setActiveTab] = useState("script");
  const [editingCastId, setEditingCastId] = useState(null);
  const [voiceCatalogue, setVoiceCatalogue] = useState(FALLBACK_VOICES);
  const [previewState, setPreviewState] = useState({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [generatedClipCount, setGeneratedClipCount] = useState(0);
  const [playback, setPlayback] = useState({ index: -1, speaker: null, text: "" });
  const [directorPrompt, setDirectorPrompt] = useState("");
  // AI Showrunner selector: the Season 1 episode (1–12) whose rich outline
  // is previewed, plus a free-form prompt for lifetime custom episodes.
  const [showrunnerEpisodeNumber, setShowrunnerEpisodeNumber] = useState(1);
  const [customEpisodePrompt, setCustomEpisodePrompt] = useState("");
  const [directorBusy, setDirectorBusy] = useState(false);
  const [directorSummary, setDirectorSummary] = useState("");
  const [newPropName, setNewPropName] = useState("Red pickup truck");
  const [newPropIcon, setNewPropIcon] = useState("🛻");
  const [auditLogs, setAuditLogs] = useState(["Watchdog active. Kokoro TTS + audio-reactive lip-sync ready.", "THE GOOD SIDE show bible loaded — New Hope cast, scenes and shoulder angels ready."]);
  const audioRef = useRef(null);
  const objectUrlsRef = useRef([]);
  const clipsCacheRef = useRef({ key: "", clips: [] });
  const playbackTokenRef = useRef(0);
  const stageRef = useRef(null);
  const stageSceneRef = useRef(null);
  const persistWarnedRef = useRef(false);
  const imageInputRef = useRef(null);
  const spriteInputRef = useRef(null);
  const spriteTargetRef = useRef(null);
  const isPlayingRef = useRef(false);
  const scriptTextareaRef = useRef(null);
  const showImportRef = useRef(null);
  const audioCtxRef = useRef(null);
  const musicGainRef = useRef(null);
  const sfxGainRef = useRef(null);
  const musicNodesRef = useRef(null);
  const mixerRef = useRef({ ...DEFAULT_MIXER });
  const lipRafRef = useRef(null);

  const addLog = (m) => setAuditLogs((p) => [`[${new Date().toLocaleTimeString()}] ${m}`, ...p].slice(0, 80));

  // AI Supervisor live wiring: seed the badge from the main-process rolling
  // buffer, then stream every watched event (IPC errors, render failures,
  // timeouts/warnings, QC failures) into the badge count in real time.
  useEffect(() => {
    let cancelled = false;
    const bridge = window.studio;
    if (bridge?.aiSupervisorStatus) {
      void bridge.aiSupervisorStatus().then((status) => {
        if (cancelled || !status) return;
        setSupervisorEventCount(Number(status.eventCount) || 0);
        setSupervisorHasUndo(Boolean(status.hasUndo));
        if (status.fixInProgress) setSupervisorBusy(true);
      }).catch(() => {});
    }
    const unsubscribe = bridge?.onAiSupervisorEvent?.((entry) => {
      setSupervisorEventCount((n) => n + 1);
      if (entry?.kind === "fix-started") setSupervisorBusy(true);
      if (entry?.kind === "fix-applied") { setSupervisorHasUndo(true); setSupervisorBusy(false); }
      if (entry?.kind === "fix-undone") { setSupervisorHasUndo(false); setSupervisorBusy(false); }
      if (entry?.kind === "fix-failed") setSupervisorBusy(false);
    });
    return () => { cancelled = true; unsubscribe?.(); };
  }, []);

  const runSupervisorFix = async () => {
    const command = supervisorCommand.trim();
    if (supervisorBusy) return;
    const bridge = window.studio;
    if (!bridge?.diagnoseAndFix) {
      setSupervisorMessage("AI Supervisor auto-fix runs in the desktop app — open the Western Wildlife Studio desktop app to apply fixes.");
      addLog("AI Supervisor: Auto-Fix is available in the desktop app (the window.studio bridge is not present in the web build).");
      return;
    }
    setSupervisorBusy(true);
    setSupervisorMessage("AI Supervisor: diagnosing with local Ollama (qwen2.5-coder:3b), applying the targeted fix via opencode, then eslint + desktop:build…");
    try {
      const result = await bridge.diagnoseAndFix({ command, prompt: command });
      setSupervisorHasUndo(Boolean(result?.snapshot));
      setSupervisorMessage(result?.ok
        ? "AI Supervisor: fix applied, eslint + desktop:build clean — window reloaded cleanly. Undo Last Fix restores the git snapshot."
        : `AI Supervisor: ${result?.fixError || "the fix finished with issues — see the audit log."}`);
      addLog(`AI Supervisor: diagnose-and-fix ${result?.ok ? "succeeded" : "finished with issues"} (${result?.provider ?? "opencode"}; snapshot ${result?.snapshot ?? "none"}; changed: ${(result?.changedFiles ?? []).join(", ") || "none"}; lint ${result?.lint?.ok ? "clean" : "FAILED"}; build ${result?.build?.ok ? "clean" : "FAILED"}).`);
      if (result?.diagnosis) addLog(`AI Supervisor diagnosis: ${String(result.diagnosis).slice(0, 400)}`);
    } catch (error) {
      setSupervisorMessage(`AI Supervisor: ${error?.message ?? "Auto-fix failed."}`);
      addLog(`AI Supervisor: auto-fix failed — ${error?.message ?? error}`);
    } finally {
      setSupervisorBusy(false);
    }
  };

  const undoSupervisorFix = async () => {
    if (supervisorUndoBusy || supervisorBusy) return;
    const bridge = window.studio;
    if (!bridge?.undoLastFix) {
      setSupervisorMessage("AI Supervisor undo runs in the desktop app — open the Western Wildlife Studio desktop app to restore the git snapshot.");
      return;
    }
    setSupervisorUndoBusy(true);
    setSupervisorMessage("AI Supervisor: restoring the prior git snapshot…");
    try {
      const result = await bridge.undoLastFix();
      setSupervisorHasUndo(false);
      setSupervisorMessage(`AI Supervisor: last fix undone — git snapshot ${(result?.restoredSnapshot ?? "").slice(0, 12)} restored (${(result?.restoredFiles ?? []).length} file(s)).`);
      addLog(`AI Supervisor: undo-last-fix restored snapshot ${result?.restoredSnapshot ?? ""} (${(result?.restoredFiles ?? []).join(", ") || "no files needed restoring"}).`);
    } catch (error) {
      setSupervisorMessage(`AI Supervisor: ${error?.message ?? "Undo failed."}`);
      addLog(`AI Supervisor: undo failed — ${error?.message ?? error}`);
    } finally {
      setSupervisorUndoBusy(false);
    }
  };

  const activeScene = scenes.find((s) => s.id === activeSceneId) ?? scenes[0] ?? null;
  const activeShow = shows.find((s) => s.id === activeShowId) ?? shows[0] ?? null;
  const activeEpisodeRecord = activeShow?.episodes.find((e) => e.id === activeEpisodeId) ?? activeShow?.episodes[0] ?? null;
  const castById = Object.fromEntries(cast.map((m) => [m.id, m]));
  const voiceIds = new Set(voiceCatalogue.map((v) => v.id));

  useEffect(() => {
    if (activeScene && activeScene.id !== activeSceneId) setActiveSceneId(activeScene.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenes]);

  // -- universe snapshot helpers --------------------------------------------
  // The flat state is the active episode's working copy; snapshot it back
  // into the universe before any switch and on every autosave.
  function snapshotCurrentEpisode() {
    const base = activeEpisodeRecord ?? initialEpisode;
    return {
      ...base,
      id: base?.id ?? activeEpisodeId,
      cast: cast.map((m) => ({ ...m })),
      scenes,
      activeSceneId: activeScene?.id ?? activeSceneId ?? scenes[0]?.id ?? "",
      scriptText,
      narratorVoice: "", ollamaUrl, ollamaModel, directorProvider, renderMode,
      showFormat, episodeTitle, watermarkText: "", watermarkCorner: "top-right", copyrightHolder,
      mixer,
      shorts: extractedShorts.map((s) => ({ ...s })),
    };
  }
  function universeWithCurrentShows(sourceShows = shows, showId = activeShowId, episodeId = activeEpisodeId) {
    const record = activeEpisodeRecord;
    const snapId = record?.id ?? episodeId;
    return sourceShows.map((show) => (show.id === (record ? activeShow?.id ?? showId : showId)
      ? { ...show, episodes: show.episodes.map((ep) => ((record ? ep.id === snapId : ep.id === episodeId) ? snapshotCurrentEpisode() : ep)) }
      : show));
  }
  function loadEpisodeIntoState(episode) {
    if (!episode) return;
    setCast(episode.cast.map((m) => ({ ...m })));
    setScenes(episode.scenes);
    setActiveSceneId(episode.activeSceneId || episode.scenes[0]?.id || null);
    setScriptText(episode.scriptText ?? DEFAULT_SCRIPT);
    setOllamaUrl(episode.ollamaUrl ?? "http://127.0.0.1:11434");
    setOllamaModel(episode.ollamaModel ?? "");
    setDirectorProvider(episode.directorProvider ?? "auto");
    // Opening a full episode lands on 1920x1080 with the vault-aware default
    // render mode: Google AI Motion ("ai") when a Gemini key is saved (real
    // online AI motion clips, with automatic Local 2D Studio fallback when
    // offline/quota-limited), Local 2D Studio ("2d") otherwise. An explicit
    // Render Mode toggle made earlier in this session is kept as-is.
    if (!renderModeExplicitRef.current) {
      setRenderMode(normalizeFullEpisodeRenderMode(episode.renderMode ?? DEFAULT_RENDER_MODE, googleAiConfigured));
    }
    setShowFormat(normalizeFullEpisodeShowFormat(episode.showFormat));
    setEpisodeTitle(episode.episodeTitle ?? "");
    setCopyrightHolder(episode.copyrightHolder ?? "Western Wildlife Studio");
    setMixer(normalizeMixer(episode.mixer));
    setExtractedShorts((episode.shorts ?? []).map((s) => ({ ...s })));
    setViewSeason(episode.season ?? 1);
    clipsCacheRef.current = { key: "", clips: [] };
    setGeneratedClipCount(0);
    stopPlayback();
    setPlayback({ index: -1, speaker: null, text: "" });
  }
  function switchToEpisode(showId, episodeId, { silent = false } = {}) {
    const targetShow = shows.find((s) => s.id === showId) ?? activeShow;
    const target = targetShow?.episodes.find((e) => e.id === episodeId) ?? targetShow?.episodes[0];
    if (!targetShow || !target) return;
    const currentSnapshot = snapshotCurrentEpisode();
    setShows(universeWithCurrentShows());
    setActiveShowId(targetShow.id);
    setActiveEpisodeId(target.id);
    // Reselecting the already-active episode must not revert live edits to
    // the (stale) universe copy — load the fresh snapshot instead.
    loadEpisodeIntoState(target.id === currentSnapshot.id ? currentSnapshot : target);
    if (!silent) addLog(`Switched to “${targetShow.name}” ${episodeCode(target)} — ${target.title} (previous episode autosaved to the vault).`);
  }

  // Persist the whole universe (every show/season/episode) to localStorage.
  useEffect(() => { mixerRef.current = mixer; }, [mixer]);

  useEffect(() => {
    try {
      const nextShows = universeWithCurrentShows();
      const activeEp = nextShows.find((s) => s.id === activeShowId)?.episodes.find((e) => e.id === activeEpisodeId)
        ?? nextShows[0]?.episodes[0];
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: UNIVERSE_VERSION, shows: nextShows, activeShowId, activeEpisodeId,
      }));
      // Mirror the active episode at the legacy v3 key so older builds and
      // tooling that read the single-project format keep working.
      if (activeEp) {
        localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({
          cast: activeEp.cast, scenes: activeEp.scenes, activeSceneId: activeEp.activeSceneId,
          scriptText: activeEp.scriptText, narratorVoice: activeEp.narratorVoice,
          ollamaUrl: activeEp.ollamaUrl, ollamaModel: activeEp.ollamaModel,
          directorProvider: activeEp.directorProvider, renderMode: activeEp.renderMode, showFormat: activeEp.showFormat,
          episodeTitle: activeEp.episodeTitle, watermarkText: activeEp.watermarkText,
          watermarkCorner: activeEp.watermarkCorner, copyrightHolder: activeEp.copyrightHolder,
          mixer: activeEp.mixer,
        }));
      }
    } catch {
      if (!persistWarnedRef.current) {
        persistWarnedRef.current = true;
        addLog("Project autosave failed (browser storage full — a large imported backdrop image is the usual cause). Keep the tab open; your work is still in memory.");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast, scenes, activeSceneId, scriptText, ollamaUrl, ollamaModel, directorProvider, renderMode, showFormat, episodeTitle, copyrightHolder, mixer, extractedShorts, shows, activeShowId, activeEpisodeId]);

  useEffect(() => {
    let ended = false;
    const objectUrls = objectUrlsRef.current;
    api("kokoro/voices")
      .then((data) => {
        if (!ended && Array.isArray(data?.voices) && data.voices.length) {
          setVoiceCatalogue(data.voices);
          addLog(`Kokoro voice catalogue loaded (${data.voices.length} voices${data.onnxRuntimeAvailable ? ", local ONNX runtime available" : ", pipeline runtime"}).`);
        }
      })
      .catch((error) => { if (!ended) addLog(`Voice catalogue unavailable (${error.message}); using the built-in 54-voice list.`); });
    return () => {
      ended = true;
      playbackTokenRef.current += 1;
      if (lipRafRef.current) cancelAnimationFrame(lipRafRef.current);
      if (musicNodesRef.current?.timer) clearInterval(musicNodesRef.current.timer);
      audioCtxRef.current?.close().catch(() => {});
      audioRef.current?.pause();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  // -- Web Audio engine: lip-sync analyser, SFX synth, ducked music bed -----
  function ensureAudioContext() {
    if (!audioCtxRef.current) {
      const AC = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
      if (!AC) return null;
      const ctx = new AC();
      audioCtxRef.current = ctx;
      const sfxGain = ctx.createGain();
      sfxGain.gain.value = mixerRef.current.sfxVolume;
      sfxGain.connect(ctx.destination);
      sfxGainRef.current = sfxGain;
      const musicGain = ctx.createGain();
      musicGain.gain.value = Math.max(0.0001, mixerRef.current.musicVolume);
      musicGain.connect(ctx.destination);
      musicGainRef.current = musicGain;
    }
    if (audioCtxRef.current.state === "suspended") audioCtxRef.current.resume().catch(() => {});
    return audioCtxRef.current;
  }

  function applyMusicDuck(ducked) {
    const ctx = audioCtxRef.current;
    const gain = musicGainRef.current;
    if (!ctx || !gain) return;
    const m = mixerRef.current;
    const effective = Boolean(ducked && m.autoDuck);
    const target = Math.max(0.0001, m.musicVolume * (effective ? 1 - m.duckAmount : 1));
    try { gain.gain.setTargetAtTime(target, ctx.currentTime, 0.07); } catch { gain.gain.value = target; }
    setDucking(effective && Boolean(musicNodesRef.current));
  }

  useEffect(() => { isPlayingRef.current = isPlaying; applyMusicDuck(isPlaying); }, [isPlaying]);
  useEffect(() => {
    if (sfxGainRef.current && audioCtxRef.current) {
      try { sfxGainRef.current.gain.setTargetAtTime(mixer.sfxVolume, audioCtxRef.current.currentTime, 0.05); } catch { /* noop */ }
    }
    applyMusicDuck(isPlayingRef.current);
  }, [mixer]);

  function stopMusicLoop() {
    if (musicNodesRef.current?.timer) clearInterval(musicNodesRef.current.timer);
    musicNodesRef.current = null;
    setMusicPlaying(false);
    setDucking(false);
  }

  function startMusicLoop() {
    const ctx = ensureAudioContext();
    if (!ctx || musicNodesRef.current) return;
    const notes = [261.63, 329.63, 392.0, 523.25, 659.25, 587.33, 493.88, 392.0];
    let step = 0;
    const timer = setInterval(() => {
      if (!musicNodesRef.current || !musicGainRef.current) return;
      const now = ctx.currentTime;
      const freq = notes[step % notes.length];
      step += 1;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.22, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
      osc.connect(g); g.connect(musicGainRef.current);
      osc.start(now); osc.stop(now + 0.9);
      if (step % 8 === 1) {
        const bass = ctx.createOscillator();
        const bg = ctx.createGain();
        bass.type = "sine"; bass.frequency.value = 130.81;
        bg.gain.setValueAtTime(0.0001, now);
        bg.gain.exponentialRampToValueAtTime(0.16, now + 0.08);
        bg.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
        bass.connect(bg); bg.connect(musicGainRef.current);
        bass.start(now); bass.stop(now + 1.7);
      }
    }, 430);
    musicNodesRef.current = { timer };
    setMusicPlaying(true);
    applyMusicDuck(isPlayingRef.current);
    addLog("Background music bed playing (generated sitcom pad). It auto-ducks under dialogue and sound effects while the mixer ducking toggle is on.");
  }

  // Synthesized sitcom sound effects — no audio files to bundle or license.
  async function playSfx(key) {
    const ctx = ensureAudioContext();
    const sfx = SFX_BY_KEY[key];
    if (!ctx || !sfx || !sfxGainRef.current) return 0;
    setSfxBusyKey(key);
    applyMusicDuck(true);
    const dest = sfxGainRef.current;
    const note = ({ freq = 440, endFreq = null, type = "sine", at = 0, dur = 0.3, vol = 0.2 }) => {
      const t0 = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(dest);
      osc.start(t0); osc.stop(t0 + dur + 0.05);
    };
    const noise = ({ at = 0, dur = 0.2, vol = 0.3, from = 2000, to = null, type = "bandpass", q = 1 }) => {
      const t0 = ctx.currentTime + at;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const filter = ctx.createBiquadFilter(); filter.type = type; filter.Q.value = q;
      filter.frequency.setValueAtTime(from, t0);
      if (to) filter.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter); filter.connect(g); g.connect(dest);
      src.start(t0); src.stop(t0 + dur + 0.05);
    };
    let total = 0.8;
    switch (key) {
      case "record-scratch":
        noise({ dur: 0.4, vol: 0.5, from: 3200, to: 350, q: 2 });
        note({ freq: 220, endFreq: 55, type: "sawtooth", dur: 0.35, vol: 0.18 });
        total = 0.45; break;
      case "angel-choir":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note({ freq: f, at: i * 0.07, dur: 1.5, vol: 0.11 }));
        total = 1.7; break;
      case "devil-sting":
        note({ freq: 98, endFreq: 62, type: "sawtooth", dur: 0.85, vol: 0.28 });
        note({ freq: 103.8, endFreq: 65, type: "sawtooth", dur: 0.85, vol: 0.22 });
        total = 0.95; break;
      case "breaking-news":
        [0, 0.18, 0.36].forEach((at) => note({ freq: 880, at, dur: 0.13, vol: 0.3 }));
        note({ freq: 440, endFreq: 880, type: "square", at: 0.56, dur: 0.55, vol: 0.16 });
        total = 1.2; break;
      case "rimshot":
        noise({ dur: 0.09, vol: 0.55, from: 4000, type: "highpass" });
        note({ freq: 190, endFreq: 85, type: "triangle", dur: 0.14, vol: 0.4 });
        noise({ at: 0.26, dur: 0.16, vol: 0.7, from: 3500, type: "highpass" });
        note({ freq: 170, endFreq: 70, type: "triangle", at: 0.26, dur: 0.2, vol: 0.45 });
        total = 0.55; break;
      case "crickets":
        for (let i = 0; i < 14; i++) note({ freq: 4200, at: i * 0.09, dur: 0.035, vol: 0.055 });
        total = 1.35; break;
      case "dramatic-dun":
        note({ freq: 73.42, type: "sawtooth", dur: 0.5, vol: 0.4 });
        note({ freq: 69.3, type: "sawtooth", at: 0.55, dur: 0.95, vol: 0.4 });
        total = 1.6; break;
      case "church-bell":
        [[392, 0.3], [587.33, 0.18], [783.99, 0.12], [1174.66, 0.06]].forEach(([f, v]) => note({ freq: f, dur: 1.9, vol: v }));
        note({ freq: 130.81, dur: 1.9, vol: 0.12 });
        total = 2.0; break;
      case "dog-bark":
        note({ freq: 320, endFreq: 120, type: "sawtooth", dur: 0.13, vol: 0.45 });
        noise({ dur: 0.06, vol: 0.25, from: 1800, type: "bandpass" });
        note({ freq: 300, endFreq: 110, type: "sawtooth", at: 0.24, dur: 0.13, vol: 0.45 });
        noise({ at: 0.24, dur: 0.06, vol: 0.25, from: 1800, type: "bandpass" });
        total = 0.45; break;
      default: break;
    }
    await new Promise((r) => setTimeout(r, total * 1000));
    setSfxBusyKey(null);
    applyMusicDuck(isPlayingRef.current);
    return total;
  }

  function insertSfxCue(sfx) {
    const cue = `[SFX: ${sfx.label}]`;
    const ta = scriptTextareaRef.current;
    let next;
    let caret = null;
    if (ta && typeof ta.selectionStart === "number" && document.activeElement === ta) {
      const start = ta.selectionStart;
      const before = scriptText.slice(0, start);
      const after = scriptText.slice(ta.selectionEnd ?? start);
      const prefix = before && !before.endsWith("\n") ? "\n" : "";
      const suffix = after && !after.startsWith("\n") ? "\n" : "";
      next = before + prefix + cue + suffix + after;
      caret = (before + prefix + cue).length;
    } else {
      next = (scriptText.trimEnd() ? scriptText.trimEnd() + "\n" : "") + cue + "\n";
      caret = next.length;
    }
    setScriptText(next);
    clipsCacheRef.current = { key: "", clips: [] };
    addLog(`Inserted ${cue} into the script at the cursor — playback fires it (with music ducked) right before the next line.`);
    if (caret !== null) {
      setTimeout(() => {
        const el = scriptTextareaRef.current;
        if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch { /* noop */ } }
      }, 30);
    }
  }

  // -- playback ------------------------------------------------------------
  const stopPlayback = () => {
    playbackTokenRef.current += 1;
    if (lipRafRef.current) cancelAnimationFrame(lipRafRef.current);
    lipRafRef.current = null;
    setLipAmplitude(0);
    audioRef.current?.pause();
    audioRef.current = null;
    setIsPlaying(false);
  };

  const playOneClip = (url, pitch = 1) => new Promise((resolve) => {
    const src = typeof url === "string" ? url.trim() : "";
    if (!src) { resolve(); return; }
    const audio = new Audio(src);
    audioRef.current = audio;
    audio.playbackRate = clamp(Number(pitch) || 1, 0.5, 2);
    try { audio.volume = clamp(mixerRef.current.dialogVolume, 0, 1); } catch { /* noop */ }
    // Audio-reactive lip-sync: tap the element through an AnalyserNode and
    // measure real-time RMS amplitude from the Kokoro waveform.
    let analyser = null;
    try {
      const ctx = ensureAudioContext();
      if (ctx) {
        const source = ctx.createMediaElementSource(audio);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        analyser.connect(ctx.destination);
      }
    } catch { analyser = null; }
    let raf = null;
    const startedAt = performance.now();
    const tick = () => {
      let amp = 0;
      if (analyser) {
        const data = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
        amp = clamp(Math.sqrt(sum / Math.max(1, data.length)) * 3.4, 0, 1);
      } else {
        // Fallback bounce if the graph could not be tapped this session.
        const t = (performance.now() - startedAt) / 1000;
        amp = 0.3 + 0.32 * Math.abs(Math.sin(t * 11)) + 0.12 * Math.sin(t * 23);
      }
      setLipAmplitude((prev) => (Math.abs(prev - amp) > 0.03 ? amp : prev));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    lipRafRef.current = raf;
    const finish = () => {
      if (raf) cancelAnimationFrame(raf);
      if (lipRafRef.current === raf) lipRafRef.current = null;
      setLipAmplitude(0);
      resolve();
    };
    audio.onended = finish;
    audio.onerror = finish;
    if (src) audio.play().catch(finish);
    else finish();
  });

  const synthesizeLines = async (lines) => {
    // Expressive neural preview: Edge neural voices per character (grouped
    // server-side by voice/rate/pitch), Kokoro fallback per line. The old
    // rate-grouped Kokoro queue is gone — no substitute voices anywhere.
    const result = await api("sitcom/synthesize", { lines });
    return result.lines.map((line) => {
      const url = wavBase64ToUrl(line.wavBase64);
      if (url) objectUrlsRef.current.push(url);
      return { ...line, url };
    });
  };

  const playableLines = () => {
    const { dialogue, events } = parseScript(scriptText);
    // SFX cues become pre-roll for the dialogue line that follows them.
    const sfxBefore = dialogue.map(() => []);
    for (const ev of events) {
      if (ev.type !== "sfx") continue;
      const at = Math.min(ev.dialogueIndex, dialogue.length - 1);
      if (at >= 0 && ev.sfxKey) sfxBefore[at].push(ev.sfxKey);
    }
    const playable = [];
    const unknown = new Set();
    let narratorSkipped = 0;
    dialogue.forEach((line, idx) => {
      const cues = sfxBefore[idx] ?? [];
      // There is no narrator voice in this show: narrator-tagged lines are
      // dropped from playback/captions instead of being spoken by anyone.
      if (line.speaker === "NARRATOR") { narratorSkipped++; return; }
      if (castById[line.speaker]) {
        const member = castById[line.speaker];
        const profile = edgeProfileForCast(member.id);
        playable.push({ ...line, voice: member.edgeVoice || edgeVoiceForCast(member), kokoroVoice: member.voice, rate: profile.rate, pitchHz: profile.pitchHz, pitch: member.pitch, kokoroRate: member.speed, sfxBefore: cues });
      } else unknown.add(line.speaker);
    });
    if (narratorSkipped) addLog(`Skipped ${narratorSkipped} narrator line(s) — there is no narrator voice in this show; give the line to a character instead.`);
    if (unknown.size) addLog(`Skipping lines for unknown speaker(s): ${[...unknown].join(", ")} (add them in the Cast Manager or fix the [TAG]).`);
    return playable;
  };

  const dialogueCacheKey = (lines) => lines.map((l) => `${l.speaker}|${l.voice}|${l.rate}|${l.pitch}|${(l.sfxBefore ?? []).join(",")}|${l.pose ?? ""}|${l.prop ?? ""}|${l.emotion ?? ""}|${l.eyeLineTarget ?? ""}|${l.sceneHeading ?? ""}|${l.text}`).join("\n");

  const generateDialogueClips = async (lines) => {
    // One neural request per ≤20-line chunk; the server groups by each
    // character's Edge voice/rate/pitch (Kokoro fallback per line).
    const clips = [];
    for (let i = 0; i < lines.length; i += 20) {
      const chunkIdx = lines.map((_, idx) => idx).slice(i, i + 20);
      const chunk = await synthesizeLines(chunkIdx.map((idx) => ({
        voice: lines[idx].voice, kokoroVoice: lines[idx].kokoroVoice, text: lines[idx].text, speaker: lines[idx].speaker,
        rate: lines[idx].rate, pitchHz: lines[idx].pitchHz, kokoroRate: lines[idx].kokoroRate,
      })));
      // Edge and Windows voices carry their pitch natively; only the Kokoro
      // WAV fallback needs the playback pitch-shift. Beat metadata rides along.
      chunk.forEach((clip, j) => { const src = lines[chunkIdx[j]]; clips.push({ ...clip, speaker: src.speaker, text: src.text, pitch: (clip.provider === "edge-tts" || clip.provider === "windows-sapi") ? 1 : src.pitch, sfxBefore: src.sfxBefore ?? [], pose: src.pose ?? "", prop: src.prop ?? "", emotion: src.emotion ?? "", eyeLineTarget: src.eyeLineTarget ?? "", sceneHeading: src.sceneHeading ?? "", sceneName: src.sceneName ?? "" }); });
      addLog(`Generated neural dialogue (${chunkIdx.length} line(s), Edge voices per character${chunk.some((c) => c.provider !== "edge-tts") ? ", natural Windows voices / Kokoro fallback where Edge was unavailable" : ""}).`);
    }
    return clips.filter(Boolean);
  };

  const handlePlayDialogue = async () => {
    if (isPlaying) { stopPlayback(); setPlayback({ index: -1, speaker: null, text: "" }); return; }
    ensureAudioContext(); // prime inside the click gesture so the lip-sync analyser runs
    const lines = playableLines();
    if (!lines.length) { addLog("No [SPEAKER] dialogue lines found to play. Add lines like [ARTHUR] Hello! in the Script Editor."); return; }
    stopPlayback();
    const token = ++playbackTokenRef.current;
    try {
      const key = dialogueCacheKey(lines);
      let clips = clipsCacheRef.current.key === key ? clipsCacheRef.current.clips : null;
      if (!clips) {
        setIsGenerating(true);
        addLog(`Generating ${lines.length} Kokoro line(s) with each character's own voice/speed…`);
        clips = await generateDialogueClips(lines);
        clipsCacheRef.current = { key, clips };
        setGeneratedClipCount(clips.length);
      }
      if (token !== playbackTokenRef.current) return;
      setIsPlaying(true);
      addLog(`Dialogue playback started (${clips.length} line(s), captions synced to the stage).`);
      for (let i = 0; i < clips.length; i++) {
        if (token !== playbackTokenRef.current) break;
        // Soundboard cues queued before this line fire first, music ducked.
        for (const sfxKey of clips[i].sfxBefore ?? []) {
          if (token !== playbackTokenRef.current) break;
          const sfx = SFX_BY_KEY[sfxKey];
          if (sfx) await playSfx(sfxKey);
        }
        if (token !== playbackTokenRef.current) break;
        setPlayback({ index: i, speaker: clips[i].speaker, text: clips[i].text, pose: clips[i].pose ?? "", prop: clips[i].prop ?? "", emotion: clips[i].emotion ?? "", eyeLineTarget: clips[i].eyeLineTarget ?? "", sceneHeading: clips[i].sceneHeading ?? "", sceneName: clips[i].sceneName ?? "" });
        await playOneClip(clips[i].url, clips[i].pitch);
        // Natural breath between lines (the renderer's pauseAfterLine gaps),
        // so the preview lands interruptions and question hangs like the MP4.
        if (token === playbackTokenRef.current && i < clips.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, Math.round(pauseAfterLine(clips[i], clips[i + 1] ?? null) * 1000)));
        }
      }
      if (token === playbackTokenRef.current) addLog("Dialogue playback finished. Full 1080p episode rendering is a later phase; the generated Kokoro audio above is saved for this session.");
    } catch (error) {
      addLog(`Kokoro dialogue playback failed: ${error.message}`);
    } finally {
      setIsGenerating(false);
      if (token === playbackTokenRef.current) setIsPlaying(false);
    }
  };

  const handleGenerateOnly = async () => {
    const lines = playableLines();
    if (!lines.length) { addLog("No [SPEAKER] dialogue lines found to generate."); return; }
    stopPlayback();
    setIsGenerating(true);
    try {
      const clips = await generateDialogueClips(lines);
      clipsCacheRef.current = { key: dialogueCacheKey(lines), clips };
      setGeneratedClipCount(clips.length);
      addLog(`Dialogue generation complete: ${clips.length} line(s) rendered with real Kokoro voices. Press Play Dialogue under the stage to hear it with captions.`);
    } catch (error) {
      addLog(`Kokoro dialogue generation failed: ${error.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAuditionVoice = async (member) => {
    ensureAudioContext();
    stopPlayback();
    setPreviewState((p) => ({ ...p, [member.id]: "loading" }));
    const profile = edgeProfileForCast(member.id);
    addLog(`Auditioning ${member.name} with neural voice ${member.edgeVoice || member.voice} (Edge rate ${profile.rate >= 0 ? "+" : ""}${profile.rate}%, pitch ${profile.pitchHz >= 0 ? "+" : ""}${profile.pitchHz}Hz; Kokoro fallback ${member.voice})…`);
    try {
      const [clip] = await synthesizeLines([{ voice: member.edgeVoice || member.voice, kokoroVoice: member.voice, rate: profile.rate, pitchHz: profile.pitchHz, kokoroRate: member.speed, text: `Hi, I'm ${member.name}. You're listening to my neural voice.` }]);
      addLog(`Preview ready: ${member.name} / ${clip.voice} (${clip.provider || clip.engine}, ${clip.bytes} bytes).`);
      setPreviewState((p) => ({ ...p, [member.id]: "idle" }));
      await playOneClip(clip.url, member.pitch);
    } catch (error) {
      // No substitute voice: report the real failure instead of playing a
      // browser voice that sounds the same for every character.
      setPreviewState((p) => ({ ...p, [member.id]: "error" }));
      addLog(`Kokoro preview failed for ${member.name} (${member.voice}): ${error.message}`);
    }
  };

  const handleMagicPolish = () => {
    if (scriptText.includes("kindness first, gossip responsibly second")) {
      addLog("Script already polished — that news-flash scene is in there.");
      return;
    }
    addLog("Polishing sitcom pacing…");
    setScriptText((p) => p + "\n\nSCENE: New Hope Evening News Desk - Evening\n[GRACE] Breaking news! Local teens forced to talk without emojis — kindness first, gossip responsibly second!\n[PASTORMIKE] You heard it here, New Hope. Be brave, be kind.");
    clipsCacheRef.current = { key: "", clips: [] };
    addLog("Script polished (New Hope Evening News Desk tag added).");
  };

  const handleAutoExtractShorts = () => {
    const found = extractShortsFromScript(scriptText, activeShow?.name ?? "THE GOOD SIDE");
    if (!found.length) {
      addLog("Auto-Extract Shorts scanned this episode and found no high-comedy exchange strong enough yet (Gabriel/Duke shoulder debates and Evening News headlines score highest). Add a rapid back-and-forth or a punchy closer, then run it again.");
      return;
    }
    setExtractedShorts(found);
    setShowFormat("short");
    setActiveTab("script");
    addLog(`🎬 Auto-Extract Shorts found ${found.length} viral-ready moment(s) (best score ${found[0].score}/100: “${found[0].title}”). Review them in Production & Export — Load flips the stage to the 9:16 master; the thumbnail button exports a 16:9 PNG per Short.`);
  };

  const loadShort = (short) => {
    setScriptText(short.scriptText);
    setEpisodeTitle(short.title);
    setShowFormat("short");
    setActiveTab("script");
    clipsCacheRef.current = { key: "", clips: [] };
    const match = scenes.find((s) => short.sourceHeading && (s.name.toLowerCase().includes(short.sourceHeading.split(" - ")[0].trim().toLowerCase()) || short.sourceHeading.toLowerCase().includes(s.name.toLowerCase())));
    if (match) setActiveSceneId(match.id);
    addLog(`Loaded 9:16 Short “${short.title}” (score ${short.score}/100). Stage and 1080p render now use the vertical 1080×1920 master — Play Dialogue or Render when ready.`);
  };

  const handleDownloadThumbnail = async (short) => {
    try {
      const result = await handleGenerateThumbnail({ title: short.title, castIds: short.speakers });
      const url = result?.imageUrl || buildThumbnailDataUrl(short, activeShow?.name ?? "THE GOOD SIDE");
      downloadFile(url, result?.fileName || `${slugifyFileName(short.title)}-thumbnail-1280x720.png`);
      addLog(`Exported 16:9 thumbnail (1280×720 PNG) for “${short.title}”.`);
    } catch (error) {
      addLog(`Thumbnail export failed: ${error.message}`);
    }
  };

  const handleCopyShortPack = async (short) => {
    const pack = `${short.title}\n\n${short.description}\n\n${short.hashtags}\n\n--- 9:16 SCRIPT ---\n${short.scriptText}`;
    try {
      await navigator.clipboard.writeText(pack);
      addLog(`Copied the full Shorts pack (title, description, hashtags, script) for “${short.title}”.`);
    } catch {
      addLog(`Clipboard blocked by the browser — use Load Short, then copy the script from the editor for “${short.title}”.`);
    }
  };

  const scriptTitle = (() => {
    const match = /^TITLE:\s*(.+)$/im.exec(scriptText);
    return match ? match[1].trim().slice(0, 120) : "";
  })();
  const effectiveEpisodeTitle = episodeTitle.trim() || scriptTitle || "THE GOOD SIDE — New Hope Episode";
  const currentFormat = SHOW_FORMAT_BY_KEY[showFormat] ?? SHOW_FORMATS[0];
  const isPortraitFormat = currentFormat.ratio === "9:16";

  const resetToShowBible = () => {
    setCast(DEFAULT_CAST.map((m) => ({ ...m })));
    setScenes(defaultScenes());
    setScriptText(DEFAULT_SCRIPT);
    setMixer({ ...DEFAULT_MIXER });
    setExtractedShorts([]);
    setShowFormat(FULL_EPISODE_SHOW_FORMAT);
    renderModeExplicitRef.current = false;
    setRenderMode(normalizeFullEpisodeRenderMode(undefined, googleAiConfigured));
    setEpisodeTitle("THE GOOD SIDE — New Hope Pilot");
    setActiveTab("script");
    clipsCacheRef.current = { key: "", clips: [] };
    stopPlayback();
    setPlayback({ index: -1, speaker: null, text: "" });
    addLog("Loaded THE GOOD SIDE show bible (New Hope): the official 12 — Ames*, Caleb, Duke, Gabriel, Grace, James*, Josh*, Karen*, Kev*, Miles*, Noah, Pastor Mike (*PROPOSED / NOT CANON until approved) — with their distinct Edge/SAPI/Kokoro voices. Type CREATE EPISODE: The Good Side — Episode <N> — <Premise> for one-command production.");
  };

  // -- multi-show universe management -----------------------------------------
  const episodesInSeason = (show, season) => (show?.episodes ?? [])
    .filter((e) => e.season === season)
    .sort((a, b) => a.episodeNumber - b.episodeNumber);

  const createShow = () => {
    const name = newShowName.trim().slice(0, 80) || `Spin-Off ${shows.length}`;
    const episode = normalizeEpisodeRecord({
      season: 1, episodeNumber: 1, title: `${name} Pilot`,
      cast: DEFAULT_CAST.map((m) => ({ ...m })), scenes: defaultScenes(),
      scriptText: DEFAULT_SCRIPT, episodeTitle: `${name} — Pilot`,
    });
    const show = { id: uid("show"), name, createdAt: new Date().toISOString(), episodes: [episode] };
    setShows([...universeWithCurrentShows(), show]);
    setActiveShowId(show.id);
    setActiveEpisodeId(episode.id);
    setNewShowName("");
    loadEpisodeIntoState(episode);
    addLog(`Created new show “${name}” with S01E01 (unlimited spin-offs supported — seasons run S01–S20, every episode autosaves separately).`);
  };

  // -- AI Showrunner: build a full 6-minute episode from a Season 1 spec --
  const buildSeasonScene = (specScene, castAll) => {
    const preset = canonicalWorldPreset("", `${specScene.location} ${specScene.name}`);
    const scene = makeScene(specScene.name, PRESET_BY_KEY[preset] ? preset : "custom");
    scene.backdropPrompt = specScene.location;
    const worldNow = composeWorld({ name: specScene.name, backdropPreset: preset, backdropPrompt: specScene.location });
    scene.props = worldNow.props.map((p, i) => normalizeProp({ name: p.name, icon: p.icon, x: 12 + i * 22, y: 76, scale: 1.2 }, i));
    const ids = (specScene.cast ?? []).filter((id) => castAll.some((m) => m.id === id));
    scene.placements = placementsForCastIds(ids.length ? ids : castAll.slice(0, 2).map((m) => m.id), castAll)
      .map((pl) => ({ ...pl, pose: specScene.poseHint || "" }));
    scene.shoulderLeftId = castAll.some((m) => m.id === "GABRIEL") ? "GABRIEL" : "";
    scene.shoulderRightId = castAll.some((m) => m.id === "DUKE") ? "DUKE" : "";
    return scene;
  };
  const buildSeasonScript = (specEp, castAll) => {
    const lines = [`TITLE: THE GOOD SIDE — ${specEp.title.replace(/^THE GOOD SIDE — /, "")}`, ""];
    const debateParts = String(specEp.shoulderDebate ?? "").split(/\s+Duke:\s*/);
    const gabrielLine = debateParts[0]?.replace(/^Gabriel:\s*/, "").trim();
    const dukeLine = debateParts[1]?.trim();
    specEp.scenes.forEach((specScene, idx) => {
      lines.push(`SCENE ${idx + 1}: ${specScene.name}`);
      const ids = (specScene.cast ?? []).filter((id) => castAll.some((m) => m.id === id));
      const worldNow = composeWorld({ name: specScene.name, backdropPreset: canonicalWorldPreset("", specScene.location), backdropPrompt: specScene.location });
      const banter = sceneBanterLines({ archetype: worldNow.archetype, props: worldNow.props, speakers: ids.length ? ids : castAll.slice(0, 3).map((m) => m.id) });
      for (const beat of banter.slice(0, 3)) lines.push(`[${beat.speaker}] ${beat.text}`);
      if (idx === Math.min(2, specEp.scenes.length - 1) && gabrielLine && dukeLine
        && castAll.some((m) => m.id === "GABRIEL") && castAll.some((m) => m.id === "DUKE")) {
        lines.push(`[GABRIEL] ${gabrielLine}`);
        lines.push(`[DUKE] ${dukeLine}`);
        lines.push(`[NOAH] Okay — noted, both of you. Brave face, then we decide.`);
      }
      lines.push("");
    });
    lines.push(`[PASTORMIKE] ${specEp.tag}`);
    return lines.join("\n").trim();
  };
  const buildSeasonEpisodeRecord = (specEp, number) => normalizeEpisodeRecord({
    season: 1, episodeNumber: number,
    title: specEp.title.replace(/^THE GOOD SIDE — /, ""),
    cast: cast.map((m) => ({ ...m })),
    scenes: specEp.scenes.map((s) => buildSeasonScene(s, cast)),
    scriptText: buildSeasonScript(specEp, cast),
    episodeTitle: `THE GOOD SIDE — ${specEp.title.replace(/^THE GOOD SIDE — /, "")}`,
  });

  // AI Showrunner: plan the full 12-episode Season 1 (missing episodes only;
  // existing work is never overwritten). Each episode is a 6-minute,
// 6–8-location production with its own composed scenes and script.
  const planSeasonOneShowrunner = () => {
    if (!activeShow) return;
    const plan = planSeasonOne({ showName: activeShow.name });
    const existing = new Set(episodesInSeason(activeShow, 1).map((e) => e.episodeNumber));
    const created = [];
    for (const ep of plan.episodes) {
      if (existing.has(ep.episodeNumber)) continue;
      created.push(buildSeasonEpisodeRecord(ep, ep.episodeNumber));
    }
    setViewSeason(1);
    if (!created.length) {
      addLog("✨ AI Showrunner: Season 1 is already fully planned for this show (12 × 6-minute episodes, 6–8 locations each) — pick any S01 episode above.");
      return;
    }
    setShows(universeWithCurrentShows().map((s) => (s.id === activeShow.id ? { ...s, episodes: [...s.episodes, ...created] } : s)));
    addLog(`✨ AI Showrunner planned Season 1: ${created.length} new 6-minute episode(s) (S01E${created[0].episodeNumber}–S01E${created.at(-1).episodeNumber}) — ${plan.episodes.reduce((n, e) => n + e.scenes.length, 0)} composed locations total, infinite-world sets from woods/campgrounds and car interiors to malls, arcades and church sanctuaries. Open any S01 episode in the vault below; future episodes stay unlimited.`);
    setDirectorSummary(`Season 1 planned: ${created.length} episode(s) added to ${activeShow.name}.`);
  };

  // AI Showrunner selector (1 click): load the picked Season 1 episode —
  // switching to it when it already exists in this show, otherwise building
  // it from its rich outline (logline, 6–8 sequential locations, shoulder
  // debate, mentor tag) and loading it straight onto the stage.
  const loadSeasonOneEpisode = (episodeNumber) => {
    if (!activeShow) return;
    const outline = seasonOneOutline(episodeNumber);
    if (!outline) { addLog(`AI Showrunner: there is no Season 1 episode ${episodeNumber} in the outline (S01E01–S01E12).`); return; }
    const existing = episodesInSeason(activeShow, 1).find((e) => e.episodeNumber === outline.episodeNumber);
    if (existing) {
      setViewSeason(1);
      switchToEpisode(activeShow.id, existing.id);
      addLog(`✨ AI Showrunner loaded ${outline.code} “${outline.title}” (${outline.sceneCount} locations, ~${outline.secondsPerScene}s each) — ${outline.logline}`);
      return;
    }
    const specEp = seasonOneEpisode(outline.episodeNumber);
    const episode = buildSeasonEpisodeRecord(specEp, outline.episodeNumber);
    setShows(universeWithCurrentShows().map((s) => (s.id === activeShow.id ? { ...s, episodes: [...s.episodes, episode] } : s)));
    setActiveEpisodeId(episode.id);
    setViewSeason(1);
    loadEpisodeIntoState(episode);
    addLog(`✨ AI Showrunner built ${outline.code} “${outline.title}”: a 6-minute episode across ${outline.sceneCount} locations (~${outline.secondsPerScene}s each) — ${outline.locationBeats.map((b) => b.name).join(" → ")}. ${outline.shoulderDebate}`);
    setDirectorSummary(`${outline.code} “${outline.title}” built from the Season 1 outline.`);
  };

  // Lifetime custom episodes: a free-form prompt becomes the next numbered
  // episode in the active season — a full 6-minute, 6–8-location production
  // written by the same offline director rules (works with no provider
  // reachable), with its scenes composed from whatever places the prompt
  // names. Season 1 later episodes and spin-off seasons flow the same way.
  const buildCustomEpisodeFromPrompt = () => {
    if (!activeShow) return;
    const prompt = customEpisodePrompt.trim();
    if (!prompt) { addLog("✨ Custom episode: type a story idea first (e.g. “Noah leaves youth group, drives the long way home past the woods, and rehearse-… what he actually says on the porch”)."); return; }
    const season = clamp(Math.round(Number(activeEpisodeRecord?.season) || viewSeason || 1), 1, MAX_SEASONS);
    const inSeason = episodesInSeason(activeShow, season);
    const number = inSeason.length ? Math.max(...inSeason.map((e) => e.episodeNumber)) + 1 : 1;
    const plan = buildLocalDirectorPlan(`write a 6-minute episode (360 seconds): ${prompt}`, cast, activeScene);
    const plannedScenes = (Array.isArray(plan.scenesAdd) ? plan.scenesAdd : []).map((spec) => normalizeScene({
      name: spec.name,
      backdropPreset: spec.backdropPreset,
      backdropPrompt: spec.backdropPrompt || spec.name,
      camera: spec.camera,
      weather: spec.weather,
      props: spec.props,
      placements: spec.placeCharacters ?? spec.placements,
      shoulderLeftId: spec.shoulderLeftId,
      shoulderRightId: spec.shoulderRightId,
    }));
    const scenesForEpisode = plannedScenes.length ? plannedScenes : defaultScenes();
    const titleFromPlan = String(plan.episodeTitle ?? "").replace(/^THE GOOD SIDE — /, "").trim();
    const title = titleFromPlan || `Custom Episode: ${prompt.slice(0, 48)}`;
    const episode = normalizeEpisodeRecord({
      season, episodeNumber: number,
      title,
      cast: cast.map((m) => ({ ...m })),
      scenes: scenesForEpisode,
      scriptText: plan.scriptText || `TITLE: THE GOOD SIDE — ${title}\n\nSCENE 1: ${scenesForEpisode[0]?.name ?? "New Hope"} - Morning\n[${cast[0]?.id ?? "NOAH"}] ${prompt.slice(0, 180)}`,
      episodeTitle: plan.episodeTitle || `THE GOOD SIDE — ${title}`,
      showFormat: SHOW_FORMAT_BY_KEY[plan.showFormat] ? plan.showFormat : showFormat,
    });
    setShows(universeWithCurrentShows().map((s) => (s.id === activeShow.id ? { ...s, episodes: [...s.episodes, episode] } : s)));
    setActiveEpisodeId(episode.id);
    setViewSeason(season);
    loadEpisodeIntoState(episode);
    setCustomEpisodePrompt("");
    addLog(`✨ Custom episode built from your prompt: ${episodeCode(episode)} “${title}” — a 6-minute episode across ${scenesForEpisode.length} locations (~${Math.round(360 / Math.max(1, scenesForEpisode.length))}s each): ${scenesForEpisode.map((s) => s.name).join(" → ")}. It autosaves to this episode only; Season 1 and future seasons stay unlimited.`);
    setDirectorSummary(`Custom ${episodeCode(episode)} built: “${title}”.`);
  };

  const createEpisodeInSeason = (season) => {
    if (!activeShow) return;
    const inSeason = episodesInSeason(activeShow, season);
    const number = inSeason.length ? Math.max(...inSeason.map((e) => e.episodeNumber)) + 1 : 1;
    const firstTag = cast[0]?.id ?? "NOAH";
    const specEp = season === 1 ? seasonOneEpisode(number) : null;
    const episode = specEp ? buildSeasonEpisodeRecord(specEp, number) : normalizeEpisodeRecord({
      season, episodeNumber: number,
      title: `${seasonLabel(season)} Episode ${number}`,
      cast: cast.map((m) => ({ ...m })),
      scenes: defaultScenes(),
      scriptText: `TITLE: ${activeShow.name} — ${seasonLabel(season)}E${String(number).padStart(2, "0")}\n\nSCENE 1: ${scenes[0]?.name ?? "New Hope"} - Morning\n[${firstTag}] Okay. Deep breath. New episode, same brave face.`,
      episodeTitle: "",
    });
    setShows(universeWithCurrentShows().map((s) => (s.id === activeShow.id ? { ...s, episodes: [...s.episodes, episode] } : s)));
    setActiveEpisodeId(episode.id);
    setViewSeason(season);
    loadEpisodeIntoState(episode);
    addLog(`Created ${episodeCode(episode)} in “${activeShow.name}” with the show's cast bible — write the script, it autosaves to this episode only.`);
  };

  const deleteEpisode = (episodeId) => {
    if (!activeShow || activeShow.episodes.length <= 1) { addLog("Keep at least one episode in this show — use Delete Show or create a replacement first."); return; }
    const doomed = activeShow.episodes.find((e) => e.id === episodeId);
    const remaining = activeShow.episodes.filter((e) => e.id !== episodeId);
    setShows(universeWithCurrentShows().map((s) => (s.id === activeShow.id ? { ...s, episodes: remaining } : s)));
    if (activeEpisodeRecord?.id === episodeId) {
      setActiveEpisodeId(remaining[0].id);
      loadEpisodeIntoState(remaining[0]);
      setViewSeason(remaining[0].season);
    }
    addLog(`Deleted ${doomed ? episodeCode(doomed) : "episode"} (“${doomed?.title ?? ""}”) from “${activeShow.name}”.`);
  };

  const deleteShow = (showId) => {
    if (shows.length <= 1) { addLog("Keep at least one show in the universe."); return; }
    const doomed = shows.find((s) => s.id === showId);
    const remaining = shows.filter((s) => s.id !== showId);
    setShows(universeWithCurrentShows().filter((s) => s.id !== showId));
    if (activeShowId === showId) {
      const next = remaining[0];
      setActiveShowId(next.id);
      setActiveEpisodeId(next.episodes[0].id);
      loadEpisodeIntoState(next.episodes[0]);
    }
    addLog(`Deleted show “${doomed?.name ?? showId}” and its seasons from the universe.`);
  };

  const renameActiveShow = (name) => {
    if (!activeShow) return;
    setShows((prev) => prev.map((s) => (s.id === activeShow.id ? { ...s, name: name.slice(0, 80) } : s)));
  };

  const handleExportShowBible = () => {
    if (!activeShow) return;
    const current = universeWithCurrentShows();
    const show = current.find((s) => s.id === activeShow.id) ?? activeShow;
    const bible = {
      app: "Sitcom Studio 2.0 — Full Show Bible",
      version: UNIVERSE_VERSION,
      exportedAt: new Date().toISOString(),
      show,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(bible, null, 2)], { type: "application/json" }));
    downloadFile(url, `${slugifyFileName(show.name)}-show-bible.json`);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    const seasons = new Set(show.episodes.map((e) => e.season)).size;
    addLog(`Exported the full Show Bible for “${show.name}” (${show.episodes.length} episode(s) across ${seasons} season(s)) as JSON — import it on any machine to restore cast, scenes, scripts, voices and mixer settings.`);
  };

  const handleImportShowBible = async (file) => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const universe = normalizeUniverse(data);
      if (!universe) throw new Error("That JSON is not a Sitcom Studio Show Bible (no shows/episodes found).");
      const existingIds = new Set(shows.map((s) => s.id));
      const imported = universe.shows.map((s) => (existingIds.has(s.id) ? { ...s, id: uid("show") } : s));
      const targetShow = imported[0];
      const targetEpisode = targetShow.episodes[0];
      setShows([...universeWithCurrentShows(), ...imported]);
      setActiveShowId(targetShow.id);
      setActiveEpisodeId(targetEpisode.id);
      loadEpisodeIntoState(targetEpisode);
      addLog(`Imported Show Bible “${targetShow.name}” (${imported.reduce((n, s) => n + s.episodes.length, 0)} episode(s) added to the universe). Now showing ${episodeCode(targetEpisode)}.`);
    } catch (error) {
      addLog(`Show Bible import failed: ${error.message}`);
    }
  };

  // -- character sprite upload (1-click picker + drag-and-drop) --------------
  // Slots: "base" (neutral sprite), "open" (talkingOpenSprite) and "wide"
  // (talkingWideSprite) — the mouth frames selected by lip amplitude while
  // the character speaks, in both the live preview and the render.
  const applySpriteFile = async (file, castId, slot = "base") => {
    const member = cast.find((m) => m.id === castId);
    if (!file || !member) return;
    setSpriteBusyId(castId);
    try {
      const { dataUrl, width, height, hasAlpha, bytes } = await compressImageFile(file);
      if (slot === "open") {
        const patch = { talkingOpenSprite: dataUrl, talkingOpenWidth: width, talkingOpenHeight: height, useSpriteArt: true, preferSpriteArt: true };
        if (!member.spriteUrl) { patch.spriteWidth = width; patch.spriteHeight = height; }
        updateCastMember(castId, patch);
        addLog(`Talking-open mouth sprite saved for ${member.name} (${width}×${height}, ${hasAlpha ? "transparent PNG" : "JPEG"}, ~${Math.round(bytes / 1024)} KB). Uploaded art renders on stage and in the render — it shows while ${member.name} speaks at normal volume.`);
      } else if (slot === "wide") {
        updateCastMember(castId, { talkingWideSprite: dataUrl, talkingWideWidth: width, talkingWideHeight: height, useSpriteArt: true, preferSpriteArt: true });
        addLog(`Talking-wide mouth sprite saved for ${member.name} (${width}×${height}, ${hasAlpha ? "transparent PNG" : "JPEG"}, ~${Math.round(bytes / 1024)} KB). Uploaded art renders on stage and in the render — it shows on loud vowels and exclamations.`);
      } else {
        // A new sprite invalidates any face anchor calibrated for the old art.
        updateCastMember(castId, { spriteUrl: dataUrl, spriteWidth: width, spriteHeight: height, faceAnchorX: null, faceAnchorY: null, useSpriteArt: true, preferSpriteArt: true });
        addLog(`Sprite saved for ${member.name} (${width}×${height}, ${hasAlpha ? "transparent PNG" : "JPEG"}, ~${Math.round(bytes / 1024)} KB compressed into project state). Uploaded art renders on their card, on stage and in the render immediately — no folders to create, no toggle needed.`);
      }
    } catch (error) {
      addLog(`Sprite upload failed for ${member.name}: ${error.message}`);
    } finally {
      setSpriteBusyId(null);
    }
  };

  const openSpritePicker = (castId, slot = "base") => {
    spriteTargetRef.current = { castId, slot };
    spriteInputRef.current?.click();
  };

  const handleRemoveWhiteBackground = async (member) => {
    if (!member.spriteUrl) { addLog(`Upload a photo/sprite for ${member.name} first, then remove its white background.`); return; }
    setSpriteBusyId(member.id);
    try {
      const { dataUrl, cleared, width, height } = await removeWhiteBackgroundFromDataUrl(member.spriteUrl);
      updateCastMember(member.id, { spriteUrl: dataUrl, spriteWidth: width, spriteHeight: height, useSpriteArt: true, preferSpriteArt: true });
      addLog(`White background removed from ${member.name}'s sprite (${cleared.toLocaleString()} border-connected pixels cleared). ${member.name} now floats cleanly on any backdrop — on stage and in the render.`);
    } catch (error) {
      addLog(`White-background removal failed for ${member.name}: ${error.message}`);
    } finally {
      setSpriteBusyId(null);
    }
  };

  const setShoulderSlot = (memberId, slot) => {
    updateCastMember(memberId, { shoulderSlot: slot });
    setScenes((prev) => prev.map((scene) => {
      const next = { ...scene };
      if (slot === "left") { next.shoulderLeftId = memberId; if (next.shoulderRightId === memberId) next.shoulderRightId = ""; }
      else if (slot === "right") { next.shoulderRightId = memberId; if (next.shoulderLeftId === memberId) next.shoulderLeftId = ""; }
      else {
        if (next.shoulderLeftId === memberId) next.shoulderLeftId = "";
        if (next.shoulderRightId === memberId) next.shoulderRightId = "";
      }
      return next;
    }));
    const member = castById[memberId];
    addLog(slot
      ? `${member?.name ?? memberId} now floats as the ${slot === "left" ? "left 😇" : "right 😈"} shoulder character in every scene.`
      : `${member?.name ?? memberId} is back to regular stage placement.`);
  };

  // -- 1080p MP4 render (Remotion + FFmpeg anti-theft shield) -----------------
  // Overrides carry a fresh AI Director snapshot (Build Complete Video From
  // Prompt) so the render uses the just-directed cast/scenes/script instead
  // of the not-yet-committed React state.
  const handleRenderEpisode = async (overrides = {}) => {
    if (isRendering) return null;
    const renderCastSource = Array.isArray(overrides.cast) ? overrides.cast : cast;
    const renderScriptText = stripNarratorScriptLines(typeof overrides.scriptText === "string" ? overrides.scriptText : scriptText);
    const renderScript = parseScript(renderScriptText);
    const scriptedBlocks = renderScript.blocks.filter((block) => block.dialogue.length > 0);
    const renderScenesSource = Array.isArray(overrides.scenes)
      ? overrides.scenes
      : scriptedBlocks.length
        ? scriptedBlocks.map((block, index) => {
          const name = block.sceneName || headingSceneName(block.heading) || `Scene ${index + 1}`;
          const exactMatch = scenes.find((scene) => scene.name.toLowerCase() === name.toLowerCase());
          const presetRaw = matchPresetKey(name) ?? canonicalWorldPreset("", name) ?? "custom";
          const scene = exactMatch ? { ...exactMatch } : makeScene(name, PRESET_BY_KEY[presetRaw] ? presetRaw : "custom");
          const speakerIds = [...new Set(block.dialogue.map((line) => line.speaker).filter((id) => renderCastSource.some((member) => member.id === id)))];
          scene.name = name;
          scene.backdropPrompt = `${name} — ${block.sceneTime || block.heading}`.slice(0, 300);
          scene.timeOfDay = /night|midnight|after dark/i.test(block.sceneTime || block.heading)
            ? "night"
            : /sunset|golden hour|dusk|evening/i.test(block.sceneTime || block.heading) ? "sunset" : "day";
          scene.placements = stagePlacementsFor(scene, speakerIds, renderCastSource);
          scene.shoulderLeftId = speakerIds.includes("NOAH") && renderCastSource.some((member) => member.id === "GABRIEL") ? "GABRIEL" : "";
          scene.shoulderRightId = speakerIds.includes("NOAH") && renderCastSource.some((member) => member.id === "DUKE") ? "DUKE" : "";
          scene.props = detectPropsFromText(`${name} ${block.heading}`).map((prop, propIndex) => normalizeProp(prop, propIndex));
          return scene;
        })
        : scenes;
    const renderFormatKey = SHOW_FORMAT_BY_KEY[overrides.showFormat] ? overrides.showFormat : showFormat;
    const renderFormat = SHOW_FORMAT_BY_KEY[renderFormatKey] ?? currentFormat;
    // With a saved Gemini key and no explicit in-session toggle, renders go
    // out as Google AI Motion ("ai") even if the vault status has only just
    // loaded; the server falls back to Local 2D Studio ("2d") automatically
    // when Google AI is offline or quota-limited.
    const requestedRenderMode = overrides.renderMode !== undefined
      ? normalizeRenderModeValue(overrides.renderMode)
      : normalizeRenderModeValue(renderMode);
    const renderModeToUse = !renderModeExplicitRef.current && googleAiConfigured
      ? RENDER_MODE_GOOGLE_AI_MOTION
      : requestedRenderMode;
    const renderTitle = typeof overrides.episodeTitle === "string" && overrides.episodeTitle.trim()
      ? overrides.episodeTitle.trim() : effectiveEpisodeTitle;
    const lines = typeof overrides.scriptText === "string"
      ? renderScript.dialogue.filter((l) => l.speaker !== "NARRATOR" && renderCastSource.some((m) => m.id === l.speaker))
      : playableLines();
    if (!lines.length) { addLog("Nothing to render yet — add [SPEAKER] dialogue lines to the script first."); return null; }
    const isShortClipRender = overrides.shortClip?.enabled === true;
    setIsRendering(true);
    if (isShortClipRender) { setShortResult(null); setSavedShortPath(""); }
    else { setRenderResult(null); setSavedVideoPath(""); }
    const formatLabel = renderFormat.ratio === "9:16" ? "1080×1920 vertical" : "1920×1080 widescreen";
    const modeLabel = renderModeToUse === "google-ai-motion" ? "Google AI Motion (Gemini Omni / Vertex Veo 3.1)" : "Local 2D Studio (Fast 2D Stage)";
    addLog(`Rendering ${formatLabel} MP4 (${renderFormat.label}) in ${modeLabel} mode with synchronized Kokoro dialogue${renderModeToUse === "google-ai-motion" ? " — generating and chaining one AI clip per scene (falls back to the clean 2D stage if Google AI is offline or out of quota)" : ""}…this can take a few minutes.`);
    try {
      const payload = {
        format: renderFormatKey,
        renderMode: renderModeToUse,
        // Clean TV frame by default: no burned-in bottom subtitle bar
        // unless the director explicitly toggled subtitles on above.
        showSubtitles: showStageCaptions === true,
        googleAiMotion: renderModeToUse === "google-ai-motion",
        title: renderTitle,
        // Clean TV frame: empty watermark (never badge the picture) and no
        // narrator voice is ever sent with a render.
        watermarkText: "",
        watermarkCorner: "top-right",
        copyrightHolder: copyrightHolder.trim() || "Western Wildlife Studio",
        narratorVoice: "",
        cast: renderCastSource.map((m) => ({
          id: m.id, name: m.name, role: m.role, personality: m.personality, outfit: m.outfit,
          color: m.color, portrait: m.portrait,
          spriteUrl: m.spriteUrl || "", useSpriteArt: hasSpriteArt(m), preferSpriteArt: hasSpriteArt(m), spriteWidth: m.spriteWidth || 0, spriteHeight: m.spriteHeight || 0,
          talkingOpenSprite: m.talkingOpenSprite || "", talkingOpenWidth: m.talkingOpenWidth || 0, talkingOpenHeight: m.talkingOpenHeight || 0,
          talkingWideSprite: m.talkingWideSprite || "", talkingWideWidth: m.talkingWideWidth || 0, talkingWideHeight: m.talkingWideHeight || 0,
          faceAnchorX: sanitizeFaceAnchor(m.faceAnchorX ?? m.spriteFaceAnchorX ?? m.faceX), faceAnchorY: sanitizeFaceAnchor(m.faceAnchorY ?? m.spriteFaceAnchorY ?? m.faceY),
          voice: m.voice, edgeVoice: m.edgeVoice || edgeVoiceForCast(m), speed: m.speed, pitch: m.pitch,
          expression: m.expression ?? "default",
        })),
        scenes: renderScenesSource.map((s) => ({
          name: s.name, backdropPreset: s.backdropPreset, backdropPrompt: s.backdropPrompt,
          backdropImageUrl: s.backdropImageUrl,
          paintedBackgroundUrl: s.paintedBackgroundUrl || s.backdropImageUrl || "",
          paintedBackdropSeed: s.paintedBackdropSeed ?? null,
          paintedBackdropSource: s.paintedBackdropSource ?? "",
          camera: s.camera,
          cameraShot: s.camera,
          weather: s.weather, timeOfDay: s.timeOfDay ?? "day", weatherOverlay: s.weatherOverlay ?? "clear",
          location: s.location ?? null,
          props: s.props, placements: s.placements,
          shoulderLeftId: s.shoulderLeftId || "", shoulderRightId: s.shoulderRightId || "",
        })),
        mixer,
        shortClip: isShortClipRender ? { enabled: true, minSeconds: 20, maxSeconds: 45, targetSeconds: 30 } : { enabled: false },
        show: activeShow ? { id: activeShow.id, name: activeShow.name } : null,
        episode: activeEpisodeRecord ? { id: activeEpisodeRecord.id, code: episodeCode(activeEpisodeRecord), season: activeEpisodeRecord.season, episodeNumber: activeEpisodeRecord.episodeNumber } : null,
        scriptText: renderScriptText,
      };
      const result = await api("sitcom/render", payload);
      if (isShortClipRender) setShortResult(result); else setRenderResult(result);
      if (result.audioBed) addLog(`🔊 Sitcom audio: gentle music bed${result.audioBed.music?.duckEnabled ? " auto-ducking under dialogue" : ""} + ${result.audioBed.stingers?.length ?? 0} scene-transition stinger(s) mixed${result.audioBed.mixed ? "" : " (dialogue-only fallback)"}.`);
      if (result.shortClip) addLog(`📱 Best Short locked: ${result.shortClip.durationSeconds}s from ${result.shortClip.startSeconds}s (score ${result.shortClip.score}/100 — “${result.shortClip.punchline}”), vertical ${result.width}×${result.height} with bold centered captions.`);
      addLog(`✅ Render complete: ${result.width}×${result.height} MP4 (${result.durationSeconds}s, episode ${result.episodeId}) with a clean TV frame + copyright metadata. Saved to ${result.videoPath ?? result.files?.video ?? result.videoPublicUrl ?? "exports folder"}.`);
      if (result.voiceEngine) addLog(`Voices: ${result.voiceEngine} (distinct neural voice per character${result.voiceFallbackLines ? `, ${result.voiceFallbackLines} line(s) on Kokoro fallback` : ""})${result.dialogueRepairs ? ` — ${result.dialogueRepairs} show-don't-tell repair(s) applied` : ""}.`);
      if (result.renderModeUsed === "google-ai-motion") {
        addLog(`Google AI Motion: ${result.aiClips?.length ?? 0} generated scene clip(s) (${[...new Set((result.aiClips ?? []).map((c) => `${c.provider} · ${c.model}`))].join(", ") || "Gemini Omni / Veo 3.1"}) chained with the teen-tuned Kokoro voices and clean subtitles.`);
      } else if (renderModeToUse === "google-ai-motion") {
        addLog(`Google AI Motion unavailable (${result.aiFallbackReason || "offline/quota"}) — exported with the clean Fast 2D Stage instead.`);
      }
      if (result.youtube?.title) addLog(`YouTube title ready: “${result.youtube.title}” (full pack saved next to the video).`);
      return result;
    } catch (error) {
      addLog(`1080p render failed: ${error.message}`);
      return null;
    } finally {
      setIsRendering(false);
    }
  };

  // The one canonical on-disk MP4 path returned by the renderer — every
  // Download / Open Video Folder action and every on-screen label uses it.
  const renderedVideoPathOf = (result) => result?.videoPath || result?.files?.video || "";

  const handleDownloadRenderMp4 = async (result = renderResult, options = {}) => {
    if (isSavingVideo) return null;
    const videoPath = renderedVideoPathOf(result);
    if (!videoPath && !result?.videoPublicUrl) {
      addLog("Nothing to download yet — render the 1080p MP4 first, then Download MP4 saves it through the Windows Save dialog.");
      return null;
    }
    // Desktop app: the sandboxed renderer cannot save files (the old
    // studio:// anchor link was denied), so bridge to the native
    // 'save-video-file' IPC — real Windows Save dialog (defaulting to
    // the episode-title .mp4) + copy + Explorer reveal of the finished
    // MP4. The exact saved path comes back and is shown in the UI.
    const bridge = typeof window !== "undefined" ? window.studio : null;
    const saveVideoFile = bridge?.saveVideoFile ?? bridge?.saveRenderedVideo;
    if (typeof saveVideoFile === "function" && videoPath) {
      setIsSavingVideo(true);
      try {
        const episodeTitleForFile = effectiveEpisodeTitle || result?.title || result?.youtube?.title || "";
        const defaultName = options.short
          ? `${slugifyFileName(episodeTitleForFile || "the-good-side-short")}-best-30s-short-9x16.mp4`
          : `${slugifyFileName(episodeTitleForFile || "the-good-side-episode")}.mp4`;
        const saved = await saveVideoFile({
          sourcePath: videoPath, videoPath, defaultName,
          title: episodeTitleForFile,
        });
        if (saved?.canceled) {
          addLog(`Save cancelled — the finished MP4 is still at ${videoPath}`);
          return saved;
        }
        const destination = saved?.path || saved?.filePath || "";
        if (destination) {
          if (options.short) setSavedShortPath(destination); else setSavedVideoPath(destination);
          addLog(`✅ MP4 saved to ${destination} and revealed in Explorer.`);
        } else {
          addLog(`✅ MP4 saved (finished MP4 at ${videoPath}).`);
        }
        return saved;
      } catch (error) {
        addLog(`Could not save the MP4 through the desktop Save dialog: ${error.message}`);
        // Fall through to the anchor download below when a public URL exists.
      } finally {
        setIsSavingVideo(false);
      }
    }
    // Web app fallback: a plain anchor download of the public cache copy.
    if (result?.videoPublicUrl) {
      const link = document.createElement("a");
      link.href = result.videoPublicUrl;
      link.download = videoPath.split(/[\\/]/).pop() || "the-good-side-episode.mp4";
      document.body.appendChild(link);
      link.click();
      link.remove();
      addLog(`Downloading MP4 (${videoPath || result.videoPublicUrl}).`);
    }
    return null;
  };

  // "Export 1080p Video" always ends at the finished file on disk: with a
  // render already complete it opens the Save dialog for that MP4;
  // otherwise it renders first, then opens the same Save dialog.
  const handleExportVideoButton = async () => {
    if (isRendering) return;
    if (renderedVideoPathOf(renderResult)) { await handleDownloadRenderMp4(); return; }
    const result = await handleRenderEpisode();
    if (result && (renderedVideoPathOf(result) || result?.videoPublicUrl)) await handleDownloadRenderMp4(result);
  };

  // 1-click 9:16 YouTube Shorts clipper: the render locks the
  // highest-punchline 20–45s window (target 30s), renders it as a vertical
  // 1080×1920 MP4 with bold centered captions, then opens the Windows Save
  // dialog (same native bridge as Download MP4) to save the Short.
  const handleExportBestShort = async () => {
    if (isRendering || exportingShort) return;
    setExportingShort(true);
    try {
      addLog("📱 Export Best 30s Short (9:16): scanning the episode for the highest-punchline segment…");
      const result = await handleRenderEpisode({ showFormat: "short", shortClip: { enabled: true, minSeconds: 20, maxSeconds: 45, targetSeconds: 30 } });
      if (result && (renderedVideoPathOf(result) || result?.videoPublicUrl)) await handleDownloadRenderMp4(result, { short: true });
      else if (!result) addLog("Best Short export needs playable dialogue lines — add [SPEAKER] lines, then try again.");
    } finally {
      setExportingShort(false);
    }
  };

  // Auto-thumbnail generator (1280×720): asks the server renderer for the
  // backdrop + expressive-sprite + bold-title PNG, previews it in the panel,
  // and Save Thumbnail downloads that exact PNG. The canvas painter remains
  // as an offline fallback.
  const thumbnailCastFor = (castIds) => {
    const wanted = Array.isArray(castIds) && castIds.length
      ? cast.filter((m) => castIds.some((id) => String(id).toUpperCase() === m.id))
      : (stageScene?.placements ?? []).map((p) => castById[p.castId]).filter(Boolean);
    const pool = wanted.length ? wanted : cast;
    return pool.slice(0, 3);
  };
  const handleGenerateThumbnail = async ({ title, castIds } = {}) => {
    if (isGeneratingThumbnail) return thumbnailResult;
    setIsGeneratingThumbnail(true);
    const thumbTitle = (typeof title === "string" && title.trim()) ? title.trim() : effectiveEpisodeTitle;
    const thumbCast = thumbnailCastFor(castIds);
    try {
      const result = await api("sitcom/thumbnail", {
        title: thumbTitle,
        showName: activeShow?.name ?? "THE GOOD SIDE",
        scene: stageScene ? { name: stageScene.name, backdropPreset: stageScene.backdropPreset, timeOfDay: stageScene.timeOfDay ?? "day", backdropImageUrl: stageScene.backdropImageUrl || "", paintedBackgroundUrl: stageScene.paintedBackgroundUrl || "" } : null,
        cast: thumbCast.map((m) => ({ id: m.id, name: m.name, spriteUrl: m.spriteUrl || "", talkingOpenSprite: m.talkingOpenSprite || "", talkingWideSprite: m.talkingWideSprite || "" })),
      });
      setThumbnailResult(result);
      addLog(`🖼️ Thumbnail ready: ${result.width}×${result.height} PNG with ${result.spriteCount ?? 0} expressive cast sprite(s) over “${stageScene?.name ?? "the episode set"}” — preview it below and hit Save Thumbnail.`);
      return result;
    } catch (error) {
      try {
        const dataUrl = buildThumbnailDataUrl({ title: thumbTitle, speakers: thumbCast.map((m) => m.name) }, activeShow?.name ?? "THE GOOD SIDE");
        const fallback = { imageUrl: dataUrl, thumbnailUrl: dataUrl, width: 1280, height: 720, format: "canvas-png", fileName: `${slugifyFileName(thumbTitle)}-thumbnail-1280x720.png`, spriteCount: 0 };
        setThumbnailResult(fallback);
        addLog(`🖼️ Server thumbnail unavailable (${error.message}) — painted a canvas fallback instead.`);
        return fallback;
      } catch {
        addLog(`Thumbnail generation failed: ${error.message}`);
        return null;
      }
    } finally {
      setIsGeneratingThumbnail(false);
    }
  };

  const handleSaveThumbnail = async () => {
    const result = thumbnailResult || (await handleGenerateThumbnail());
    if (!result?.imageUrl) { addLog("Generate the thumbnail first, then Save Thumbnail."); return; }
    downloadFile(result.imageUrl, result.fileName || `${slugifyFileName(result.title || effectiveEpisodeTitle)}-thumbnail-1280x720.png`);
    addLog(`💾 Thumbnail saved via download: ${result.fileName || "thumbnail-1280x720.png"} (1280×720 PNG, ready for YouTube).`);
  };

  const handleOpenRenderFolder = async () => {
    // Prefer the exact copy the user saved via Download MP4; fall back to
    // the renderer's own output file.
    const sourcePath = renderedVideoPathOf(renderResult);
    const targetPath = savedVideoPath || sourcePath;
    if (!targetPath) {
      addLog("Nothing to reveal yet — render the 1080p MP4 first.");
      return;
    }
    const bridge = typeof window !== "undefined" ? window.studio : null;
    const revealVideoFile = bridge?.revealVideoFile ?? bridge?.openVideoFolder ?? bridge?.revealRenderedVideo;
    const reveal = async (filePath) => {
      if (typeof revealVideoFile === "function") await revealVideoFile(filePath);
      else await api("sitcom/open-output", { video: filePath });
    };
    try {
      await reveal(targetPath);
      addLog(`Opened the folder containing: ${targetPath}`);
    } catch (error) {
      if (sourcePath && targetPath !== sourcePath) {
        try {
          await reveal(sourcePath);
          addLog(`Opened the folder containing: ${sourcePath}`);
          return;
        } catch { /* report the original failure below */ }
      }
      addLog(`Could not open the folder: ${error.message}`);
    }
  };

  // -- cast manager ----------------------------------------------------------
  const updateCastMember = (id, patch) => {
    setCast((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    clipsCacheRef.current = { key: "", clips: [] };
  };

  const addCharacter = (partial = {}) => {
    const index = cast.length;
    const name = String(partial.name ?? "").trim() || `New Character ${index + 1}`;
    const member = normalizeCastMember({
      role: "New character",
      personality: "",
      outfit: "",
      color: AVATAR_COLORS[index % AVATAR_COLORS.length],
      portrait: "",
      voice: DEFAULT_VOICE_POOL[index % DEFAULT_VOICE_POOL.length],
      speed: 0, pitch: 1,
      ...partial,
      name,
    }, index);
    member.id = slugId(name, new Set(cast.map((m) => m.id)));
    setCast((prev) => [...prev, member]);
    setEditingCastId(member.id);
    addLog(`Added ${member.name} to the cast ([${member.id}], Kokoro voice ${member.voice}). Use [${member.id}] in the script, and place them from the Scene & Prop Builder.`);
    return member;
  };

  const deleteCharacter = (id) => {
    const member = castById[id];
    setCast((prev) => prev.filter((m) => m.id !== id));
    setScenes((prev) => prev.map((s) => ({ ...s, placements: s.placements.filter((p) => p.castId !== id) })));
    if (editingCastId === id) setEditingCastId(null);
    clipsCacheRef.current = { key: "", clips: [] };
    addLog(`Removed ${member?.name ?? id} from the cast${scriptText.includes(`[${id}]`) ? " — note: script lines tagged [" + id + "] will be skipped until you re-add or retag them" : ""}.`);
  };

  // -- scenes, props, placements --------------------------------------------
  const updateScene = (sceneId, patch) => {
    setScenes((prev) => prev.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)));
  };

  const addScene = (partial = {}) => {
    const scene = { ...makeScene(partial.name ?? `Scene ${scenes.length + 1}`, partial.backdropPreset ?? "custom"), ...partial, id: uid("scene") };
    scene.props = (partial.props ?? []).map(normalizeProp);
    // placeAllCast from older/AI plans is honoured scene-accurately: only
    // the preset's own cast is staged, never the whole lineup.
    scene.placements = partial.placeAllCast
      ? placementsForScenePreset(scene.backdropPreset, cast)
      : (partial.placements ?? []).map(normalizePlacement);
    setScenes((prev) => [...prev, scene]);
    setActiveSceneId(scene.id);
    addLog(`Scene created: ${scene.name}.`);
    return scene;
  };

  const duplicateScene = (scene) => {
    const copy = JSON.parse(JSON.stringify(scene));
    copy.id = uid("scene");
    copy.name = `${scene.name} Copy`;
    copy.props = copy.props.map((p) => ({ ...p, id: uid("prop") }));
    setScenes((prev) => [...prev, copy]);
    setActiveSceneId(copy.id);
    addLog(`Duplicated scene “${scene.name}”.`);
  };

  const deleteScene = (scene) => {
    if (scenes.length <= 1) { addLog("Keep at least one scene in the production."); return; }
    setScenes((prev) => prev.filter((s) => s.id !== scene.id));
    if (activeSceneId === scene.id) setActiveSceneId(scenes.find((s) => s.id !== scene.id)?.id ?? null);
    addLog(`Deleted scene “${scene.name}”.`);
  };

  const setPlacement = (sceneId, castId, placement) => {
    setScenes((prev) => prev.map((s) => {
      if (s.id !== sceneId) return s;
      const placements = placement === null
        ? s.placements.filter((p) => p.castId !== castId)
        : [...s.placements.filter((p) => p.castId !== castId), normalizePlacement({ castId, ...placement })];
      return { ...s, placements };
    }));
  };

  const updateProp = (sceneId, propId, patch) => {
    setScenes((prev) => prev.map((s) => (s.id === sceneId
      ? { ...s, props: s.props.map((p) => (p.id === propId ? { ...p, ...patch } : p)) }
      : s)));
  };

  const addPropToScene = (sceneId, prop) => {
    const scene = scenes.find((s) => s.id === sceneId);
    const count = scene?.props.length ?? 0;
    const next = normalizeProp({ x: 14 + (count * 17) % 70, y: 74, scale: 1.2, ...prop });
    setScenes((prev) => prev.map((s) => (s.id === sceneId ? { ...s, props: [...s.props, next] } : s)));
    addLog(`Added ${next.icon} ${next.name} to “${scene?.name ?? "scene"}” — drag it on the stage or fine-tune below.`);
    return next;
  };

  const handleBackdropFile = (file) => {
    if (!file || !activeScene) return;
    if (!file.type.startsWith("image/")) { addLog("Please choose an image file for the backdrop."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      updateScene(activeScene.id, { backdropImageUrl: String(reader.result ?? "") });
      addLog(`Imported “${file.name}” as the backdrop for “${activeScene.name}” (stored locally in this browser).`);
    };
    reader.onerror = () => addLog(`Could not read “${file.name}”.`);
    reader.readAsDataURL(file);
  };

  const generateBackdropFromPrompt = () => {
    if (!activeScene) return;
    const text = activeScene.backdropPrompt.trim();
    if (!text) { addLog("Type a backdrop description first (for example: “city street with trees and a red pickup”), then press Generate look."); return; }
    const key = matchPresetKey(text);
    const weather = detectWeather(text);
    const camera = detectCamera(text);
    const props = detectPropsFromText(text);
    updateScene(activeScene.id, {
      backdropPreset: key ?? "custom",
      backdropImageUrl: "",
      paintedBackgroundUrl: "", paintedBackdropSeed: null, paintedBackdropSource: "",
      ...(weather ? { weather } : {}),
      ...(camera ? { camera } : {}),
      ...(props.length ? { props: [...activeScene.props, ...props.map((p) => normalizeProp(p))] } : {}),
    });
    addLog(key
      ? `Generated the “${PRESET_BY_KEY[key].label}” backdrop look from your prompt${props.length ? ` and added ${props.map((p) => p.name.toLowerCase()).join(", ")}` : ""}.`
      : "Generated a custom gradient backdrop look from your prompt (no preset matched — try words like street, forest, kitchen, beach…).");
  };

  const [geminiBackdropBusy, setGeminiBackdropBusy] = useState(false);
  const generateGeminiBackdrop = async () => {
    if (!activeScene || geminiBackdropBusy) return;
    setGeminiBackdropBusy(true);
    try {
      addLog(`Generating a Gemini-illustrated backdrop for “${activeScene.name}”…`);
      const result = await api("sitcom/backdrop", {
        scene: {
          name: activeScene.name, backdropPreset: activeScene.backdropPreset,
          backdropPrompt: activeScene.backdropPrompt, timeOfDay: activeScene.timeOfDay ?? "day",
        },
        format: showFormat,
      });
      if (result?.imageUrl) {
        updateScene(activeScene.id, { backdropImageUrl: result.imageUrl });
        addLog(`Gemini backdrop cached locally for “${activeScene.name}” (${result.source ?? "generated"}) — the 1080p render reuses the same cache.`);
      } else {
        addLog(`Gemini backdrop unavailable (${result?.reason ?? "no saved Gemini key or offline"}) — the rich layered set for this location stays in place.`);
      }
    } catch (error) {
      addLog(`Gemini backdrop generation failed: ${error.message} — keeping the layered illustrated set.`);
    } finally {
      setGeminiBackdropBusy(false);
    }
  };

  // Stage 1 — Hand-Painted 2D Theatrical Scene Backgrounds: every scene gets
  // its own 1920x1080 painted plate (Pollinations, empty set, zero people)
  // generated/previewed here BEFORE the 1080p render. "Regenerate Art"
  // paints a fresh seeded variant; the render then reuses this exact file.
  const [paintedArtBusyId, setPaintedArtBusyId] = useState(null);
  const [paintedArtBusyAll, setPaintedArtBusyAll] = useState(false);
  const generatePaintedBackdrop = async (sceneTarget, { regenerate = false } = {}) => {
    const target = sceneTarget ?? activeScene;
    if (!target || paintedArtBusyId) return null;
    setPaintedArtBusyId(target.id);
    try {
      const sceneIndex = Math.max(0, scenes.findIndex((s) => s.id === target.id));
      const locationText = [
        target.backdropPrompt,
        target.name,
        locationDisplay(target.location),
        PRESET_BY_KEY[target.backdropPreset]?.label ?? target.backdropPreset,
      ].filter(Boolean).join(" — ");
      addLog(`${regenerate ? "Regenerating" : "Painting"} a hand-painted 2D theatrical background for “${target.name}” (${locationText})…`);
      const result = await api("sitcom/painted-background", {
        scene: {
          name: target.name, backdropPreset: target.backdropPreset,
          backdropPrompt: target.backdropPrompt, timeOfDay: target.timeOfDay ?? "day",
          weather: target.weather, weatherOverlay: target.weatherOverlay ?? "clear",
          location: target.location ?? null,
        },
        location: locationText,
        timeOfDay: target.timeOfDay ?? "day",
        mood: `${TIME_OF_DAY_BY_KEY[target.timeOfDay]?.label ?? "Day"}${target.weatherOverlay && target.weatherOverlay !== "clear" ? `, ${WEATHER_BY_KEY[target.weatherOverlay]?.label ?? target.weatherOverlay} weather` : ""} cheerful animated sitcom`,
        sceneIndex,
        seed: regenerate ? Math.floor(Math.random() * 1000000000) : undefined,
        regenerate,
        format: showFormat,
      });
      const imageUrl = result?.imageUrl || result?.backdropImageUrl || result?.paintedBackgroundUrl || result?.url || result?.dataUrl || "";
      if (imageUrl) {
        updateScene(target.id, {
          backdropImageUrl: imageUrl,
          paintedBackgroundUrl: imageUrl,
          paintedBackdropSeed: Number.isFinite(Number(result.seed)) ? Math.trunc(Number(result.seed)) : null,
          paintedBackdropSource: String(result.source ?? ""),
        });
        addLog(`🎨 Painted background ready for “${target.name}” (${result.source ?? "painted"}, seed ${result.seed ?? "—"}, ${result.width ?? 1920}×${result.height ?? 1080}) — previewing on stage and reused by the 1080p render.`);
        return result;
      }
      addLog(`Painted backdrop unavailable for “${target.name}” (${result?.reason ?? "offline or rate-limited"}) — keeping the current set.`);
      return result;
    } catch (error) {
      addLog(`Painted background generation failed for “${target.name}”: ${error.message} — keeping the current set.`);
      return null;
    } finally {
      setPaintedArtBusyId(null);
    }
  };
  const generateAllPaintedBackdrops = async () => {
    if (paintedArtBusyAll || paintedArtBusyId) return;
    setPaintedArtBusyAll(true);
    try {
      addLog(`🎨 Painting a hand-painted 2D theatrical background for every scene (${scenes.length})…`);
      for (const scene of scenes) {
        await generatePaintedBackdrop(scene, { regenerate: Boolean(scene.backdropImageUrl) });
      }
    } finally {
      setPaintedArtBusyAll(false);
    }
  };

  // -- AI Director -----------------------------------------------------------
  const applyDirectorPlan = (plan, sourceLabel) => {
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new Error("The director returned an unusable plan.");
    const logs = [];
    const validVoice = (value, fallbackIndex = 0) => {
      if (typeof value === "string" && (voiceIds.has(value) || FALLBACK_VOICES.some((v) => v.id === value))) return value;
      return DEFAULT_VOICE_POOL[fallbackIndex % DEFAULT_VOICE_POOL.length];
    };

    let nextCast = cast.map((m) => ({ ...m }));
    const findMember = (ref) => {
      if (!ref || typeof ref !== "object") return null;
      const id = String(ref.id ?? ref.castId ?? ref.speaker ?? "").toUpperCase();
      const name = String(ref.name ?? ref.character ?? "").toLowerCase();
      return nextCast.find((m) => (id && m.id === id) || (name && m.name.toLowerCase() === name)) ?? null;
    };
    const applyMemberFields = (member, raw) => {
      if (typeof raw.name === "string" && raw.name.trim()) member.name = raw.name.trim().slice(0, 40);
      if (typeof raw.role === "string") member.role = raw.role.slice(0, 80);
      if (typeof raw.personality === "string") member.personality = raw.personality.slice(0, 240);
      if (typeof raw.outfit === "string") member.outfit = raw.outfit.slice(0, 160);
      if (typeof raw.color === "string") member.color = sanitizeColor(raw.color, member.color);
      if (typeof raw.portrait === "string") member.portrait = sanitizeEmoji(raw.portrait, member.portrait);
      if (typeof raw.spriteUrl === "string") {
        const nextSprite = sanitizeSpriteUrl(raw.spriteUrl);
        if (nextSprite && nextSprite !== member.spriteUrl) {
          member.spriteUrl = nextSprite;
          member.useSpriteArt = true;
          member.preferSpriteArt = true;
          member.spriteWidth = clamp(Math.round(Number(raw.spriteWidth) || 0), 0, 10000);
          member.spriteHeight = clamp(Math.round(Number(raw.spriteHeight) || 0), 0, 10000);
          // Fresh art drops any stale calibration unless re-supplied here.
          member.faceAnchorX = sanitizeFaceAnchor(raw.faceAnchorX ?? raw.spriteFaceAnchorX ?? raw.faceX);
          member.faceAnchorY = sanitizeFaceAnchor(raw.faceAnchorY ?? raw.spriteFaceAnchorY ?? raw.faceY);
        }
      } else {
        if (raw.faceAnchorX !== undefined || raw.spriteFaceAnchorX !== undefined || raw.faceX !== undefined) {
          member.faceAnchorX = sanitizeFaceAnchor(raw.faceAnchorX ?? raw.spriteFaceAnchorX ?? raw.faceX);
        }
        if (raw.faceAnchorY !== undefined || raw.spriteFaceAnchorY !== undefined || raw.faceY !== undefined) {
          member.faceAnchorY = sanitizeFaceAnchor(raw.faceAnchorY ?? raw.spriteFaceAnchorY ?? raw.faceY);
        }
        if (raw.spriteWidth !== undefined) member.spriteWidth = clamp(Math.round(Number(raw.spriteWidth) || 0), 0, 10000);
        if (raw.spriteHeight !== undefined) member.spriteHeight = clamp(Math.round(Number(raw.spriteHeight) || 0), 0, 10000);
      }
      if (["left", "right", ""].includes(raw.shoulderSlot)) member.shoulderSlot = raw.shoulderSlot;
      if (EXPRESSION_BY_KEY[raw.expression]) member.expression = raw.expression;
      if (typeof raw.voice === "string" && raw.voice) member.voice = validVoice(raw.voice);
      if (isEdgeVoiceId(raw.edgeVoice)) member.edgeVoice = raw.edgeVoice;
      if (raw.speed !== undefined) member.speed = sanitizeSpeed(raw.speed);
      if (raw.pitch !== undefined) member.pitch = sanitizePitch(raw.pitch);
    };

    for (const raw of Array.isArray(plan.castAdd) ? plan.castAdd : []) {
      if (!raw || typeof raw !== "object" || !String(raw.name ?? "").trim()) continue;
      const existing = findMember(raw);
      if (existing) {
        applyMemberFields(existing, raw);
        logs.push(`updated existing cast member ${existing.name}`);
        continue;
      }
      const member = normalizeCastMember({ ...raw, voice: validVoice(raw.voice, nextCast.length) }, nextCast.length);
      member.id = slugId(member.name, new Set(nextCast.map((m) => m.id)));
      nextCast.push(member);
      logs.push(`added ${member.name} ([${member.id}], voice ${member.voice})`);
    }
    for (const raw of Array.isArray(plan.castUpdate) ? plan.castUpdate : []) {
      const member = findMember(raw);
      if (!member) continue;
      applyMemberFields(member, raw);
      logs.push(`updated ${member.name}`);
    }

    const nextScenes = scenes.map((s) => ({ ...s, props: [...s.props], placements: [...s.placements] }));
    const validPreset = (value, fallbackText = "") => {
      if (PRESET_BY_KEY[value]) return value;
      return matchPresetKey(String(value ?? "") + " " + fallbackText) ?? "custom";
    };
    const applySceneFields = (scene, raw, { isUpdate = false } = {}) => {
      if (typeof raw.name === "string" && raw.name.trim() && (!isUpdate || raw.rename === true)) scene.name = raw.name.trim().slice(0, 60);
      if (raw.backdropPreset !== undefined) scene.backdropPreset = validPreset(raw.backdropPreset, raw.backdropPrompt ?? scene.name);
      if (typeof raw.backdropPrompt === "string") scene.backdropPrompt = raw.backdropPrompt.slice(0, 300);
      if (typeof raw.backdropImageUrl === "string" && /^(https?:|data:image\/)/i.test(raw.backdropImageUrl)) scene.backdropImageUrl = raw.backdropImageUrl.slice(0, 400000);
      if (CAMERAS.some((c) => c.key === raw.camera)) scene.camera = raw.camera;
      if (TIME_OF_DAY_BY_KEY[raw.timeOfDay]) scene.timeOfDay = raw.timeOfDay;
      if (WEATHER_BY_KEY[raw.weatherOverlay]) scene.weatherOverlay = raw.weatherOverlay;
      if (WEATHERS.some((w) => w.key === raw.weather)) {
        if (!TIME_OF_DAY_BY_KEY[raw.timeOfDay]) scene.timeOfDay = { night: "night", sunset: "sunset", sunny: "day", clear: "day" }[raw.weather] ?? scene.timeOfDay;
        if (!WEATHER_BY_KEY[raw.weatherOverlay]) scene.weatherOverlay = { rain: "rain", snow: "snow", fog: "fog" }[raw.weather] ?? scene.weatherOverlay;
      }
      if (raw.location && typeof raw.location === "object") scene.location = normalizeLocation(raw.location, raw.backdropPreset ?? scene.backdropPreset);
      scene.weather = legacyWeatherFor(scene.timeOfDay, scene.weatherOverlay);
      if (raw.shoulderLeftId !== undefined) {
        const found = findMember({ id: raw.shoulderLeftId, name: raw.shoulderLeftName });
        scene.shoulderLeftId = found ? found.id : (raw.shoulderLeftId ? scene.shoulderLeftId : "");
      }
      if (raw.shoulderRightId !== undefined) {
        const found = findMember({ id: raw.shoulderRightId, name: raw.shoulderRightName });
        scene.shoulderRightId = found ? found.id : (raw.shoulderRightId ? scene.shoulderRightId : "");
      }
      const incomingProps = [...(Array.isArray(raw.props) ? raw.props : []), ...(Array.isArray(raw.propsAdd) ? raw.propsAdd : [])];
      for (const rawProp of incomingProps) {
        if (!rawProp || typeof rawProp !== "object") continue;
        const prop = normalizeProp(rawProp, scene.props.length);
        if (!prop.name.trim()) continue;
        const duplicate = scene.props.some((p) => p.name.toLowerCase() === prop.name.toLowerCase()
          && p.icon === prop.icon && Math.abs(p.x - prop.x) < 3 && Math.abs(p.y - prop.y) < 3);
        if (!duplicate) scene.props.push(prop);
      }
      if (raw.placeAllCast === true) {
        // Legacy/AI "place all" meaning, scene-accurate edition: stage only
        // this preset's own cast, never the full lineup.
        scene.placements = placementsForScenePreset(scene.backdropPreset, nextCast);
      }
      const placements = [...(Array.isArray(raw.placeCharacters) ? raw.placeCharacters : []), ...(Array.isArray(raw.placements) ? raw.placements : [])];
      for (const rawPlace of placements) {
        const member = findMember(rawPlace);
        if (!member) continue;
        const placement = normalizePlacement({ castId: member.id, ...(rawPlace ?? {}) });
        scene.placements = [...scene.placements.filter((p) => p.castId !== member.id), placement];
      }
    };

    let createdScene = null;
    for (const raw of Array.isArray(plan.scenesAdd) ? plan.scenesAdd : []) {
      if (!raw || typeof raw !== "object") continue;
      const name = String(raw.name ?? "").trim().slice(0, 60) || "New Scene";
      let scene = nextScenes.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (!scene) {
        scene = makeScene(name, validPreset(raw.backdropPreset, raw.backdropPrompt ?? name));
        nextScenes.push(scene);
        logs.push(`created scene “${name}”`);
      } else {
        logs.push(`updated scene “${name}”`);
      }
      applySceneFields(scene, raw);
      createdScene = scene;
    }

    let activeTarget = null;
    const update = plan.updateActiveScene && typeof plan.updateActiveScene === "object" ? plan.updateActiveScene : null;
    if (update) {
      activeTarget = nextScenes.find((s) => s.id === (activeScene?.id ?? nextScenes[0]?.id)) ?? nextScenes[0];
      if (activeTarget) {
        if (typeof update.name === "string" && update.name.trim()
          && !nextScenes.some((s) => s.id !== activeTarget.id && s.name.toLowerCase() === update.name.trim().toLowerCase())) {
          activeTarget.name = update.name.trim().slice(0, 60);
        }
        applySceneFields(activeTarget, { ...update, name: undefined }, { isUpdate: true });
        logs.push(`updated the active scene “${activeTarget.name}”`);
      }
    }
    if (plan.placeAllCast === true) {
      const scene = activeTarget ?? createdScene ?? nextScenes.find((s) => s.id === activeScene?.id) ?? nextScenes[0];
      if (scene) { scene.placements = placementsForScenePreset(scene.backdropPreset, nextCast); }
    }

    let nextActiveId = activeScene?.id ?? null;
    if (typeof plan.activeSceneName === "string" && plan.activeSceneName.trim()) {
      const found = nextScenes.find((s) => s.name.toLowerCase() === plan.activeSceneName.trim().toLowerCase());
      if (found) nextActiveId = found.id;
    }
    if (createdScene && !activeTarget && typeof plan.activeSceneName !== "string") nextActiveId = createdScene.id;
    if (activeTarget && !createdScene && typeof plan.activeSceneName !== "string") nextActiveId = activeTarget.id;

    let nextScript = scriptText;
    // No narrator voice exists: any narrator lines a plan tried to add are
    // stripped before the script lands in the editor/playback/render.
    const cleanPlanScript = typeof plan.scriptText === "string" ? stripNarratorScriptLines(plan.scriptText) : plan.scriptText;
    const cleanPlanAppend = typeof plan.scriptAppend === "string" ? stripNarratorScriptLines(plan.scriptAppend) : plan.scriptAppend;
    if (typeof cleanPlanScript === "string" && cleanPlanScript.trim()) {
      nextScript = cleanPlanScript;
      logs.push("replaced the script");
    }
    if (typeof cleanPlanAppend === "string" && cleanPlanAppend.trim()) {
      nextScript = (nextScript.trim() ? nextScript.trimEnd() + "\n\n" : "") + cleanPlanAppend;
      logs.push("appended to the script");
    }

    if (SHOW_FORMAT_BY_KEY[plan.showFormat]) { setShowFormat(plan.showFormat); logs.push(`switched to ${SHOW_FORMAT_BY_KEY[plan.showFormat].label}`); }
    if (typeof plan.episodeTitle === "string" && plan.episodeTitle.trim()) { setEpisodeTitle(plan.episodeTitle.trim().slice(0, 120)); logs.push(`titled the episode “${plan.episodeTitle.trim().slice(0, 60)}”`); }

    setCast(nextCast);
    setScenes(nextScenes);
    if (nextActiveId) setActiveSceneId(nextActiveId);
    if (nextScript !== scriptText) { setScriptText(nextScript); setActiveTab("script"); }
    clipsCacheRef.current = { key: "", clips: [] };
    setGeneratedClipCount(0);
    stopPlayback();
    setPlayback({ index: -1, speaker: null, text: "" });

    const summary = typeof plan.summary === "string" && plan.summary.trim() ? plan.summary.trim() : "";
    const detail = logs.length ? logs.join("; ") : "no changes";
    setDirectorSummary(summary ? `${summary} (${detail})` : `Director: ${detail}.`);
    addLog(`AI Director (${sourceLabel}): ${summary || detail}.`);
    // Return the fresh snapshot so Build Complete Video From Prompt can
    // render exactly what was just directed without waiting on React state.
    return {
      detail,
      cast: nextCast,
      scenes: nextScenes,
      scriptText: nextScript,
      showFormat: SHOW_FORMAT_BY_KEY[plan.showFormat] ? plan.showFormat : undefined,
      episodeTitle: typeof plan.episodeTitle === "string" && plan.episodeTitle.trim() ? plan.episodeTitle.trim() : undefined,
    };
  };

  const submitDirector = async (overrideText, { suppressCreateEpisodeRender = false } = {}) => {
    const command = String(overrideText ?? directorPrompt).trim();
    if (!command || directorBusy) return;
    setDirectorBusy(true);
    setDirectorSummary("");
    try {
      let snapshot = null;
      if (directorProvider === "local") {
        snapshot = applyDirectorPlan(buildLocalDirectorPlan(command, cast, activeScene), "offline rules");
      } else {
        try {
          // The AI Director is text-only: send a slim staging context with
          // every heavy base64 sprite/backdrop data URI stripped, so this
          // IPC payload stays tiny however much art the cast/scenes carry
          // (the server strips again in studio-requests/studio.mjs).
          const result = await api("sitcom/direct", {
            prompt: command,
            provider: directorProvider,
            ollamaUrl,
            ollamaModel: ollamaModel.trim() || undefined,
            context: {
              cast: cast.map((m) => ({
                id: m.id, name: m.name, role: m.role, personality: m.personality, outfit: m.outfit,
                color: m.color, portrait: m.portrait, voice: m.voice, edgeVoice: m.edgeVoice,
                speed: m.speed, pitch: m.pitch, expression: m.expression ?? "default",
                shoulderSlot: m.shoulderSlot || "",
              })),
              scenes: scenes.map((s) => ({
                id: s.id, name: s.name, backdropPreset: s.backdropPreset, backdropPrompt: s.backdropPrompt,
                camera: s.camera, weather: s.weather, timeOfDay: s.timeOfDay ?? "day",
                weatherOverlay: s.weatherOverlay ?? "clear", location: s.location ?? null,
                props: s.props, placements: s.placements,
                shoulderLeftId: s.shoulderLeftId || "", shoulderRightId: s.shoulderRightId || "",
              })),
              activeSceneId: activeScene?.id ?? null, scriptText,
            },
          });
          snapshot = applyDirectorPlan(result.plan, `${result.provider}${result.model ? " · " + result.model : ""}`);
        } catch (error) {
          addLog(`AI providers unavailable (${error.message}) — applying the offline rules director instead.`);
          snapshot = applyDirectorPlan(buildLocalDirectorPlan(command, cast, activeScene), "offline rules fallback");
        }
      }
      setDirectorPrompt("");
      // CREATE EPISODE is the one-command production: after staging the
      // screenplay/storyboard, run the full render (distinct voices, measured
      // lip-sync, 1920x1080 animation, ducked music + stingers, QC) now —
      // unless the Build Complete Video button called us (it renders itself).
      const createEpisodeCommand = parseCreateEpisodeCommand(command);
      if (snapshot && createEpisodeCommand && !suppressCreateEpisodeRender) {
        addLog(`🎬 CREATE EPISODE ${createEpisodeCommand.code}: screenplay, continuity (official 12) and storyboard staged — rendering the complete 1920x1080 episode into THE_GOOD_SIDE/SEASON_01/${createEpisodeCommand.code.replace("S01", "EPISODE_")}/FINAL_EXPORT/ via the CLI pipeline (\`npm run create-episode\`) or the render below…`);
        await handleRenderEpisode(snapshot);
      }
      return snapshot;
    } catch (error) {
      addLog(`AI Director failed: ${error.message}`);
      setDirectorSummary(`Director failed: ${error.message}`);
    } finally {
      setDirectorBusy(false);
    }
  };

  // Primary button 2: direct the prompt into cast/scenes/script, then
  // immediately render the complete video from that fresh snapshot in the
  // selected Render Mode (Google AI Motion falls back to the 2D stage
  // server-side when quota/offline makes a clip unavailable).
  const handleBuildCompleteVideoFromPrompt = async () => {
    if (directorBusy || isRendering) return;
    const snapshot = await submitDirector(undefined, { suppressCreateEpisodeRender: true });
    if (!snapshot?.scriptText) {
      addLog("Build Complete Video From Prompt needs a directed script first — type an idea, then press Build Complete Video again.");
      return;
    }
    addLog(`Building the complete video from your prompt in ${renderMode === "google-ai-motion" ? "Google AI Motion (Gemini Omni / Veo 3.1)" : "Fast 2D Stage"} mode…`);
    await handleRenderEpisode(snapshot);
  };

  // -- vault -------------------------------------------------------------------
  const refreshVaultStatus = async ({ silent = false } = {}) => {
    try {
      const vault = await api("vault");
      // Merge the flat status fields (Vertex project/token, model choice…)
      // with the nested per-provider `configured` map.
      setVaultConfigured({ ...(vault?.settings ?? {}), ...(vault?.settings?.configured ?? {}) });
      return vault;
    } catch (error) {
      // Silent callers (the background load on mount) must never interrupt
      // the director with a vault-status failure.
      if (!silent) addLog(`Could not load AI Brain Vault status: ${error.message}`);
      return null;
    }
  };

  // Load the vault status once on mount (silently) so the Render Mode
  // default can key off the saved Gemini configuration from the first paint.
  useEffect(() => {
    void refreshVaultStatus({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ENABLE ONLINE AI MOTION BY DEFAULT WHEN A GEMINI KEY IS SAVED: as soon
  // as the vault reports a configured Gemini key (on load, on vault check,
  // or right after saving the key), fresh/reopened renders default to
  // Google AI Motion ("ai") — unless the director already picked a Render
  // Mode explicitly in this session. The server automatically falls back
  // to Local 2D Studio ("2d") if Google AI is offline or quota-limited.
  useEffect(() => {
    if (!googleAiConfigured || renderModeExplicitRef.current) return;
    if (renderMode !== RENDER_MODE_GOOGLE_AI_MOTION) {
      setRenderMode(RENDER_MODE_GOOGLE_AI_MOTION);
      addLog("Gemini API key configured — Render Mode defaults to Google AI Motion ('ai') for real online AI motion clips; it falls back to Local 2D Studio ('2d') automatically if Google AI is offline or quota-limited. Toggle Local 2D Studio any time to stay local.");
    }
  }, [googleAiConfigured, renderMode]);

  const saveVaultKeys = async () => {
    const payload = {};
    if (vaultInputs.openRouter.trim()) payload.openRouter = vaultInputs.openRouter.trim();
    if (vaultInputs.gemini.trim()) payload.gemini = vaultInputs.gemini.trim();
    if (vaultInputs.vertexProject.trim()) payload.vertexProject = vaultInputs.vertexProject.trim();
    if (vaultInputs.vertexLocation.trim()) payload.vertexLocation = vaultInputs.vertexLocation.trim();
    if (vaultInputs.vertexAccessToken.trim()) payload.vertexAccessToken = vaultInputs.vertexAccessToken.trim();
    if (vaultInputs.veoModel) payload.veoModel = vaultInputs.veoModel;
    if (vaultInputs.videoProvider) payload.videoProvider = vaultInputs.videoProvider;
    if (!Object.keys(payload).length) { addLog("Type a new key first — blank fields keep the key already saved in the vault."); return; }
    try {
      await api("settings", payload);
      setVaultInputs({
        openRouter: "", gemini: "", vertexProject: "", vertexLocation: vaultInputs.vertexLocation || "us-central1",
        vertexAccessToken: "", veoModel: vaultInputs.veoModel || "veo-3.1-generate-001",
        videoProvider: vaultInputs.videoProvider || "auto",
      });
      const labels = {
        openRouter: "OpenRouter", gemini: "Gemini", vertexProject: "Vertex project",
        vertexLocation: "Vertex location", vertexAccessToken: "Vertex token",
        veoModel: "Veo model", videoProvider: "video provider",
      };
      addLog(`Saved ${Object.keys(payload).map((k) => labels[k] || k).join(", ")} to the AI Brain Vault.${payload.gemini && !renderModeExplicitRef.current ? " Render Mode now defaults to Google AI Motion ('ai') for online AI motion (automatic Local 2D Studio fallback when offline/quota-limited)." : ""}`);
      await refreshVaultStatus();
    } catch (error) {
      addLog(`Saving the vault keys failed: ${error.message}`);
    }
  };

  const checkVault = async () => {
    try {
      addLog("Checking AI Brain Vault providers…");
      const vault = await api("vault/check");
      setVaultConfigured({ ...(vault?.settings ?? {}), ...(vault?.settings?.configured ?? {}) });
      addLog("Vault provider check complete (see Settings badges for per-provider status).");
    } catch (error) {
      addLog(`Vault check failed: ${error.message}`);
    }
  };

  // -- voice dropdown ------------------------------------------------------------
  const voicesByLanguage = voiceCatalogue.reduce((groups, voice) => {
    const key = voice.language || "Kokoro voices";
    (groups[key] ||= []).push(voice);
    return groups;
  }, {});

  const voiceSelect = (value, onChange, ariaLabel) => (
    <select
      aria-label={ariaLabel}
      className="sitcom-select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {!voiceIds.has(value) && FALLBACK_VOICES.some((v) => v.id === value) && <option value={value}>{value}</option>}
      {!voiceIds.has(value) && !FALLBACK_VOICES.some((v) => v.id === value) && <option value={value}>{value} (saved)</option>}
      {Object.entries(voicesByLanguage).map(([language, voices]) => (
        <optgroup key={language} label={language}>
          {voices.map((v) => <option key={v.id} value={v.id}>{v.label || v.id} — {v.id}</option>)}
        </optgroup>
      ))}
    </select>
  );

  // -- stage drag ------------------------------------------------------------------
  const startStageDrag = (kind, id) => (event) => {
    const dragScene = stageSceneRef.current ?? activeScene;
    if (!dragScene || !stageRef.current) return;
    // Ephemeral playback-only scenes (script heading with no built scene)
    // are display-only; dragging them must not corrupt the saved scenes.
    if (!scenes.some((s) => s.id === dragScene.id)) return;
    event.preventDefault();
    const el = event.currentTarget;
    const world = el.closest?.(".stage-camera-world");
    const rect = (world ?? stageRef.current).getBoundingClientRect();
    try { el.setPointerCapture(event.pointerId); } catch { /* no-op */ }
    const move = (ev) => {
      const x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 2, 98);
      const y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 8, 96);
      if (kind === "prop") updateProp(dragScene.id, id, { x: Math.round(x), y: Math.round(y) });
      else setPlacement(dragScene.id, id, { x: Math.round(x), y: Math.round(y), scale: dragScene.placements.find((p) => p.castId === id)?.scale ?? 1 });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const sliderField = (label, value, min, max, step, onChange, format) => (
    <label className="sitcom-field-label">
      <span>{label}: <strong style={{ color: "#F3F4F6" }}>{format ? format(value) : value}</strong></span>
      <input type="range" className="sitcom-range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );

  const parsedScript = parseScript(scriptText);
  // "Apply Script": push the edited script onto the stage — open the first
  // scripted scene's built set and show the scene-by-scene storyboard mapping.
  const applyScriptToStage = () => {
    const firstBlock = parsedScript.blocks[0];
    const match = firstBlock ? sceneForHeading(firstBlock.heading, scenes) : null;
    if (match) setActiveSceneId(match.id);
    setActiveTab("storyboard");
    addLog(match
      ? `📜 Applied script: ${parsedScript.blocks.length} scene(s), ${parsedScript.dialogue.length} dialogue line(s) — opened “${match.name}” (the first scripted scene) on stage.`
      : `📜 Applied script: ${parsedScript.blocks.length} scene(s), ${parsedScript.dialogue.length} dialogue line(s) — no built scene matches the first heading yet; see the storyboard mapping below.`);
  };
  // AI Showrunner selector state: the 12-episode Season 1 outline list, the
  // picked episode's rich outline, and which S01 episodes this show already
  // has planned (✓) versus not yet built.
  const seasonOneEpisodesForSelector = planSeasonOne({ showName: activeShow?.name ?? "THE GOOD SIDE" }).episodes;
  const showrunnerOutline = seasonOneOutline(showrunnerEpisodeNumber);
  const plannedSeasonOneNumbers = new Set(episodesInSeason(activeShow, 1).map((e) => e.episodeNumber));
  const scriptWordCount = scriptText.trim() ? scriptText.trim().split(/\s+/).length : 0;
  const speakingId = playback.speaker && playback.speaker !== "NARRATOR" ? playback.speaker : null;
  // Live stage scene switching: while dialogue plays, the stage follows the
  // SCRIPT — the current line's scene heading selects the backdrop/cast
  // (Noah's Bedroom -> High School Hallway -> Coffee Shop -> Car Interior ->
  // Church Youth Room -> Church Lobby ...) instead of staying parked on
  // whichever scene was last clicked. Idle (not playing) the manually
  // selected scene stays on stage for staging/dragging.
  const playbackBlock = playback.index >= 0
    ? (parsedScript.blocks.find((b) => playback.sceneHeading && b.heading === playback.sceneHeading)
      ?? (playback.sceneName ? parsedScript.blocks.find((b) => headingSceneName(b.heading) === playback.sceneName) : null)
      ?? parsedScript.blocks.find((b) => b.dialogue.some((d) => d.speaker === playback.speaker && d.text === playback.text))
      ?? null)
    : null;
  const blockSpeakers = playback.index >= 0 && playbackBlock
    ? playbackBlock.dialogue.map((d) => d.speaker)
    : speakingId ? [speakingId] : [];
  const stageScene = useMemo(() => {
    if (playback.index < 0 || !activeScene) return activeScene;
    const heading = playback.sceneHeading || (playback.sceneName ? `SCENE: ${playback.sceneName}` : "");
    if (!heading) return activeScene;
    const existing = sceneForHeading(heading, scenes);
    if (existing) return existing;
    // The script names a set the project has not built yet: compose it
    // ephemerally from the heading so playback still cuts to it.
    const cleanName = headingSceneName(heading) || playback.sceneName || "Scene";
    const presetRaw = matchPresetKey(cleanName) ?? canonicalWorldPreset("", cleanName) ?? "custom";
    const scene = makeScene(cleanName, PRESET_BY_KEY[presetRaw] ? presetRaw : "custom");
    scene.backdropPrompt = heading;
    const headingWeather = detectWeather(heading);
    if (headingWeather) {
      scene.weather = headingWeather;
      scene.timeOfDay = { night: "night", sunset: "sunset", sunny: "day", clear: "day" }[headingWeather] ?? scene.timeOfDay;
    }
    scene.props = detectPropsFromText(cleanName).map((p, i) => normalizeProp(p, i));
    scene.shoulderLeftId = cast.some((m) => m.id === "GABRIEL") ? "GABRIEL" : "";
    scene.shoulderRightId = cast.some((m) => m.id === "DUKE") ? "DUKE" : "";
    scene.placements = [];
    return scene;
  }, [playback.index, playback.sceneHeading, playback.sceneName, scenes, cast, activeScene]);
  stageSceneRef.current = stageScene;
  // Full cast on stage: saved placements UNION every speaker in the current
  // script block, spread cleanly along the floor when anyone was added.
  const stagePlacements = stageScene ? stagePlacementsFor(stageScene, blockSpeakers, cast) : [];
  const backdropKey = stageScene ? resolveBackdropKey(stageScene) : "custom";

  // Index of the playing line inside its script block: 0 marks a scene
  // opening, where the live stage shows the same clean establishing
  // location card the 1080p render burns in at every scene transition.
  const stageLineIndexInBlock = (() => {
    if (playback.index < 0) return -1;
    if (playbackBlock) {
      const bySpeakerText = playbackBlock.dialogue.findIndex((d) => d.speaker === playback.speaker && d.text === playback.text);
      if (bySpeakerText >= 0) return bySpeakerText;
      const byText = playbackBlock.dialogue.findIndex((d) => d.text === playback.text);
      if (byText >= 0) return byText;
    }
    const flat = [];
    for (const block of parsedScript.blocks) {
      block.dialogue.forEach((d, i) => flat.push({ ...d, indexInBlock: i }));
    }
    return flat[playback.index]?.indexInBlock ?? -1;
  })();
  // Prime-time sitcom camera cuts on the live stage (mirrors the render's
  // primeTimeShotForBeat): HARD CUT on speaker changes between Wide
  // Establishing (scene-opening beat), Medium Two-Shot (speaker + partner)
  // and tight chest-up reverse/reaction Close-Up on the new speaker.
  const stageShot = (() => {
    const sceneShot = stageScene?.camera ?? "wide";
    if (playback.index < 0) return sceneShot;
    const blockSpeakersHere = playbackBlock ? [...new Set(playbackBlock.dialogue.map((d) => d.speaker))] : blockSpeakers;
    const indexInBlock = Math.max(0, stageLineIndexInBlock);
    const prev = indexInBlock > 0 ? (playbackBlock?.dialogue[indexInBlock - 1]?.speaker ?? null) : null;
    const presentCount = Math.max(1, stagePlacements.length || blockSpeakersHere.filter((s) => s !== "NARRATOR").length);
    return primeTimeShotForBeat({ indexInBlock, speaker: speakingId, previousSpeaker: prev, presentCount });
  })();
  const stageFocus = (() => {
    if (!stageScene) return { x: 50, y: 46 };
    const placeOf = (id) => stagePlacements.find((p) => p.castId === id);
    const spkPlace = speakingId ? placeOf(speakingId) : null;
    // Tight chest-up reverse/reaction framing on the active speaker.
    if (stageShot === "close-up" && spkPlace) return { x: clamp(spkPlace.x, 12, 88), y: clamp(spkPlace.y - 44, 14, 80) };
    if (stageShot === "medium-two-shot" || stageShot === "over-shoulder") {
      const anchorPlace = placeOf("NOAH") ?? stagePlacements[0];
      const a = spkPlace ?? anchorPlace;
      const b = anchorPlace && a !== anchorPlace ? anchorPlace : stagePlacements.find((p) => p !== a);
      if (a && b) return { x: clamp((a.x + b.x) / 2, 12, 88), y: clamp((a.y + (b?.y ?? a.y)) / 2 - 34, 14, 80) };
      if (a) return { x: clamp(a.x, 12, 88), y: clamp(a.y - 34, 14, 80) };
    }
    return { x: 50, y: 46 };
  })();
  // Auto-facing (shared conversationFacing helper — the same rule the
  // Remotion stage uses): listeners turn toward whoever is currently
  // speaking on stage, speakers face their nearest scene partner, and
  // shoulder spirits count as speaking from Noah's position.
  const facingFor = (memberId, placement) => {
    const placeOf = (id) => stagePlacements.find((p) => p.castId === id);
    if (speakingId === memberId) {
      const partners = stagePlacements.filter((p) => p.castId !== memberId && castById[p.castId]);
      const nearest = partners.reduce((best, p) =>
        (!best || Math.abs(p.x - placement.x) < Math.abs(best.x - placement.x) ? p : best), null);
      return conversationFacing({ selfX: placement.x, speaking: true, partnerX: nearest?.x ?? null });
    }
    const spkIsShoulder = speakingId === stageScene?.shoulderLeftId || speakingId === stageScene?.shoulderRightId;
    const spkPlace = speakingId ? placeOf(speakingId) : null;
    const spkX = spkIsShoulder ? (placeOf("NOAH")?.x ?? spkPlace?.x ?? null) : (spkPlace?.x ?? null);
    return conversationFacing({ selfX: placement.x, speakerX: spkX });
  };

  const renderCastCard = (member) => {
    const editing = editingCastId === member.id;
    const isDragOver = dragCastId === member.id;
    return (
      <div key={member.id} className={"cast-card" + (editing ? " editing" : "") + (isDragOver ? " drag-over" : "")}
        onDragOver={(e) => { e.preventDefault(); setDragCastId(member.id); }}
        onDragLeave={() => setDragCastId((cur) => (cur === member.id ? null : cur))}
        onDrop={(e) => {
          e.preventDefault();
          setDragCastId(null);
          const file = e.dataTransfer?.files?.[0];
          if (file) void applySpriteFile(file, member.id);
        }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", minWidth: 0 }}>
            <AvatarArt member={member} size={40} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: "700", fontSize: "13px" }}>{member.name}{PROPOSED_CAST_IDS.includes(member.id) ? <span style={{ marginLeft: "6px", fontSize: "9px", fontWeight: 800, color: "#F59E0B", border: "1px solid #F59E0B", borderRadius: "4px", padding: "1px 4px" }}>{PROPOSED_CAST_STATUS}</span> : null}</div>
              <div style={{ fontSize: "11px", color: "#9CA3AF" }}>{member.role || "No role set"}</div>
              <div style={{ fontSize: "10px", color: "#6B7280" }}>tag [{member.id}] · {member.voice}{member.spriteUrl ? " · sprite ✓" : ""}{(member.talkingOpenSprite || member.talkingWideSprite) ? ` · mouth ✓${member.talkingOpenSprite ? " open" : ""}${member.talkingWideSprite ? " wide" : ""}` : ""}{member.shoulderSlot ? ` · shoulder-${member.shoulderSlot}` : ""}{TEEN_VOICE_IDS.has(member.id) ? " · teen voice 1.15× · +2 st" : ""} · {EXPRESSION_BY_KEY[member.expression]?.icon ?? "😐"} {EXPRESSION_BY_KEY[member.expression]?.label ?? "Default"}</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: "4px", flex: "none" }}>
            <button className="sitcom-icon-button" onClick={() => setEditingCastId(editing ? null : member.id)}>{editing ? "Done" : "Edit"}</button>
            <button className="sitcom-icon-button" disabled={previewState[member.id] === "loading" || isGenerating}
              onClick={() => void handleAuditionVoice(member)}>
              {previewState[member.id] === "loading" ? "…" : "Preview"}
            </button>
          </div>
        </div>
        <div style={{ display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="sitcom-icon-button" disabled={spriteBusyId === member.id}
            onClick={() => openSpritePicker(member.id)}
            title="Opens the Windows file picker. The image is compressed and saved straight into this project — no folders needed.">
            {spriteBusyId === member.id ? "Working…" : "📷 Upload Photo / Sprite"}
          </button>
          <button type="button" className="sitcom-icon-button" disabled={spriteBusyId === member.id || !member.spriteUrl}
            onClick={() => void handleRemoveWhiteBackground(member)}
            title="Canvas helper: clears the white background connected to the sprite edges so the cutout floats on stage.">
            ✂️ Auto-Remove White BG
          </button>
          {hasSpriteArt(member) && (
            <button type="button" className="sitcom-icon-button danger" onClick={() => { updateCastMember(member.id, { spriteUrl: "", talkingOpenSprite: "", talkingWideSprite: "", talkingOpenWidth: 0, talkingOpenHeight: 0, talkingWideWidth: 0, talkingWideHeight: 0, useSpriteArt: false, preferSpriteArt: false, spriteWidth: 0, spriteHeight: 0, faceAnchorX: null, faceAnchorY: null }); addLog(`Removed ${member.name}'s uploaded sprite — the vector puppet is now used only because no uploaded art remains.`); }}>
              Remove sprite
            </button>
          )}
          {hasSpriteArt(member) && (
            <span style={{ display: "inline-flex", gap: "4px", alignItems: "center", fontSize: "10px", color: "#34D399" }}
              title="Uploaded character PNGs always render on stage and in the render whenever present — the vector rig is only the fallback when no sprite is uploaded.">
              ✓ Uploaded sprite on stage &amp; render (always when present)
            </span>
          )}
          <span style={{ fontSize: "10px", color: isDragOver ? "#06B6D4" : "#6B7280" }}>{isDragOver ? "Drop to set sprite!" : "…or drag an image onto this card"}</span>
        </div>
        {editing && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <label className="sitcom-field-label">Name
              <input className="sitcom-input" value={member.name} maxLength={40}
                onChange={(e) => updateCastMember(member.id, { name: e.target.value })} />
            </label>
            <div style={{ fontSize: "10px", color: "#6B7280" }}>Script speaker tag stays [{member.id}] even if you rename — retag script lines if you change the first name.</div>
            <label className="sitcom-field-label">Role
              <input className="sitcom-input" value={member.role} maxLength={80} placeholder="Dad (40s), Neighbor, Robot…"
                onChange={(e) => updateCastMember(member.id, { role: e.target.value })} />
            </label>
            <label className="sitcom-field-label">Personality
              <textarea className="sitcom-input" value={member.personality} maxLength={240} rows={2}
                placeholder="How do they talk and act? The AI Director uses this."
                onChange={(e) => updateCastMember(member.id, { personality: e.target.value })} />
            </label>
            <label className="sitcom-field-label">Outfit / appearance
              <input className="sitcom-input" value={member.outfit} maxLength={160} placeholder="Red jacket, headphones around neck…"
                onChange={(e) => updateCastMember(member.id, { outfit: e.target.value })} />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 90px", gap: "8px" }}>
              <label className="sitcom-field-label">Portrait emoji (optional)
                <input className="sitcom-input" value={member.portrait} maxLength={4} placeholder=" initials"
                  onChange={(e) => updateCastMember(member.id, { portrait: sanitizeEmoji(e.target.value) })} />
              </label>
              <label className="sitcom-field-label">Avatar color
                <input type="color" value={sanitizeColor(member.color)} style={{ width: "100%", height: "32px", padding: 0, border: "1px solid #23293D", borderRadius: "6px", background: "#0D0F17" }}
                  onChange={(e) => updateCastMember(member.id, { color: e.target.value })} />
              </label>
            </div>
            <div style={{ display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center" }}>
              {AVATAR_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Avatar color ${c}`} className={"cast-swatch" + (member.color === c ? " selected" : "")}
                  style={{ background: c }} onClick={() => updateCastMember(member.id, { color: c })} />
              ))}
            </div>
            <label className="sitcom-field-label">🎙️ Neural voice — Edge TTS (primary, expressive)
              <select aria-label={`Neural voice for ${member.name}`} className="sitcom-select" value={member.edgeVoice || edgeVoiceForCast(member)}
                onChange={(e) => { updateCastMember(member.id, { edgeVoice: e.target.value }); addLog(`${member.name} neural voice set to ${e.target.value}.`); }}>
                {EDGE_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label} — {v.id}</option>)}
              </select>
            </label>
            <label className="sitcom-field-label">Kokoro voice (54 — offline fallback)
              {voiceSelect(member.voice, (voice) => { updateCastMember(member.id, { voice }); addLog(`${member.name} voice set to ${voice}.`); }, `Kokoro voice for ${member.name}`)}
            </label>
            {sliderField("Speed (Kokoro rate)", member.speed, -20, 20, 1,
              (v) => updateCastMember(member.id, { speed: v }), (v) => `${v >= 0 ? "+" : ""}${v}%`)}
            {sliderField("Pitch (playback shift)", member.pitch, 0.8, 1.3, 0.01,
              (v) => updateCastMember(member.id, { pitch: v }), (v) => `×${Number(v).toFixed(2)}`)}
            <label className="sitcom-field-label">Stage role
              <select className="sitcom-select" value={member.shoulderSlot ?? ""}
                onChange={(e) => setShoulderSlot(member.id, e.target.value)}>
                <option value="">Regular cast (stands on stage)</option>
                <option value="left">😇 Left shoulder angel (Gabriel slot)</option>
                <option value="right">😈 Right shoulder devil (Duke slot)</option>
              </select>
            </label>
            <div className="sitcom-field-label">Expression / pose (default)
              <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                {EXPRESSIONS.map((expr) => (
                  <button key={expr.key} type="button"
                    className={"sitcom-chip" + ((member.expression ?? "default") === expr.key ? " expression-selected" : "")}
                    onClick={() => { updateCastMember(member.id, { expression: expr.key }); addLog(`${member.name}'s default pose set to ${expr.label} ${expr.icon}.`); }}>
                    {expr.icon} {expr.label}
                  </button>
                ))}
              </div>
              <span style={{ fontSize: "10px", color: "#6B7280" }}>While a line plays, the pose auto-switches from the caption (shocked / smug / skeptical / angry / frustrated) and the phoneme mouth (closed / narrow / round-O / wide-A/E / grin) rides the real Kokoro audio amplitude. Per-scene placement overrides live in the Scene Builder.</span>
            </div>
            <div className="sitcom-field-label">Talking mouth sprites (optional multi-mouth slots)
              <div style={{ display: "flex", gap: "5px", flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" className="sitcom-icon-button" disabled={spriteBusyId === member.id}
                  onClick={() => openSpritePicker(member.id, "open")}
                  title="Open-mouth frame shown while this character speaks at normal volume.">
                  👄 Upload talking-open
                </button>
                {member.talkingOpenSprite && (<>
                  <img src={member.talkingOpenSprite} alt="" style={{ width: "28px", height: "28px", objectFit: "cover", borderRadius: "50%", border: "1px solid #23293D" }} />
                  <button type="button" className="sitcom-icon-button danger" onClick={() => { updateCastMember(member.id, { talkingOpenSprite: "", talkingOpenWidth: 0, talkingOpenHeight: 0 }); addLog(`Removed ${member.name}'s talking-open mouth sprite.`); }}>✕</button>
                </>)}
                <button type="button" className="sitcom-icon-button" disabled={spriteBusyId === member.id}
                  onClick={() => openSpritePicker(member.id, "wide")}
                  title="Wide-open frame shown on loud vowels and exclamations while this character speaks.">
                  😮 Upload talking-wide
                </button>
                {member.talkingWideSprite && (<>
                  <img src={member.talkingWideSprite} alt="" style={{ width: "28px", height: "28px", objectFit: "cover", borderRadius: "50%", border: "1px solid #23293D" }} />
                  <button type="button" className="sitcom-icon-button danger" onClick={() => { updateCastMember(member.id, { talkingWideSprite: "", talkingWideWidth: 0, talkingWideHeight: 0 }); addLog(`Removed ${member.name}'s talking-wide mouth sprite.`); }}>✕</button>
                </>)}
              </div>
              <span style={{ fontSize: "10px", color: "#6B7280" }}>Optional: upload the same character with an open mouth (normal lines) and a wide-open mouth (loud/excited lines). The measured lip amplitude swaps frames on stage and in the renders whenever the art is present. Without any uploaded art, the vector puppet's own phoneme mouths (closed / narrow / round-O / wide-A/E / grin) perform instead.</span>
            </div>
            <div style={{ fontSize: "10px", color: "#6B7280" }}>
              {hasSpriteArt(member)
                ? "Uploaded sprite ON stage and in the render — original PNG art always renders whenever present (flipped to face the speaker, nodding/bouncing with speech). It shows on the card, on stage and in the 1080p render."
                : "No uploaded sprite yet — the cel-shaded vector puppet is used as the fallback. Upload Photo / Sprite above (or drag an image onto this card) and that original art will render on stage and in the render."}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
              <button className="sitcom-icon-button danger" onClick={() => deleteCharacter(member.id)}>Delete character</button>
              <span style={{ fontSize: "10px", color: "#6B7280", alignSelf: "center" }}>Saved automatically</span>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderSceneBuilder = () => {
    if (!activeScene) return <div style={{ color: "#9CA3AF", fontSize: "13px" }}>No scenes yet — create one below.</div>;
    const scene = activeScene;
    const placedIds = new Set(scene.placements.map((p) => p.castId));
    const setLocation = (patch) => {
      const settingKey = patch.settingKey ?? scene.location?.settingKey;
      const preset = ATLAS_SETTING_BY_KEY[settingKey]?.preset ?? scene.backdropPreset;
      const location = normalizeLocation({ ...(scene.location ?? {}), ...patch }, preset);
      updateScene(scene.id, {
        location,
        ...(patch.settingKey ? { backdropPreset: preset, backdropImageUrl: "", paintedBackgroundUrl: "", paintedBackdropSeed: null, paintedBackdropSource: "" } : {}),
      });
    };
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "14px", fontSize: "12px" }}>
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
            <strong style={{ fontSize: "13px" }}>Scenes ({scenes.length})</strong>
            <span style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button type="button" className="studio-button studio-button-cyan big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} disabled={paintedArtBusyAll || Boolean(paintedArtBusyId)}
                onClick={() => void generateAllPaintedBackdrops()}
                title="Paint a 1920x1080 hand-painted 2D theatrical background for EVERY scene (empty set, zero people) and preview each one before rendering.">
                {paintedArtBusyAll ? "🎨 Painting All Scenes…" : "🎨 Paint All Scenes"}
              </button>
              <button className="studio-button" style={{ padding: "5px 10px", fontSize: "11px" }}
                onClick={() => { addScene(); setActiveTab("builder"); }}>+ New scene</button>
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
            {scenes.map((s) => (
              <div key={s.id} style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", background: s.id === scene.id ? "#261E14" : "#181C28", border: s.id === scene.id ? "1px solid #F59E0B" : "1px solid #23293D", borderRadius: "7px", padding: "6px 8px" }}>
                <button onClick={() => setActiveSceneId(s.id)} style={{ flex: 1, minWidth: "120px", textAlign: "left", background: "none", border: "none", color: "#F3F4F6", cursor: "pointer", fontSize: "12px", fontWeight: s.id === scene.id ? 700 : 400 }}>
                  {s.name}
                  <span style={{ color: "#9CA3AF", fontWeight: 400 }}> · {PRESET_BY_KEY[s.backdropPreset]?.label ?? s.backdropPreset} · {s.props.length} props · {s.placements.length} cast</span>
                </button>
                {s.backdropImageUrl
                  ? <img src={s.backdropImageUrl} alt={`Painted background for ${s.name}`} title={`Hand-painted background for “${s.name}”${s.paintedBackdropSource ? ` (${s.paintedBackdropSource})` : ""}`}
                      style={{ width: "64px", height: "36px", objectFit: "cover", borderRadius: "5px", border: "1px solid #23293D", background: "#0D0F17" }} />
                  : <span style={{ color: "#6B7280", fontSize: "10px" }}>no painting yet</span>}
                <button className="sitcom-icon-button" disabled={paintedArtBusyId === s.id || paintedArtBusyAll}
                  onClick={() => void generatePaintedBackdrop(s, { regenerate: true })}
                  title="Paint a fresh 1920x1080 hand-painted 2D theatrical background for this scene (empty set, zero people) and preview it before rendering.">
                  {paintedArtBusyId === s.id ? "🎨 Painting…" : "🎨 Regenerate Art"}
                </button>
                <button className="sitcom-icon-button" onClick={() => duplicateScene(s)}>Duplicate</button>
                <button className="sitcom-icon-button danger" onClick={() => deleteScene(s)}>Delete</button>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <label className="sitcom-field-label">Scene name
            <input className="sitcom-input" value={scene.name} maxLength={60}
              onChange={(e) => updateScene(scene.id, { name: e.target.value })} />
          </label>
          <label className="sitcom-field-label">Camera angle
            <select className="sitcom-select" value={scene.camera} onChange={(e) => updateScene(scene.id, { camera: e.target.value })}>
              {CAMERAS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <label className="sitcom-field-label">Backdrop preset
            <select className="sitcom-select" value={scene.backdropPreset}
              onChange={(e) => updateScene(scene.id, { backdropPreset: e.target.value, backdropImageUrl: "", paintedBackgroundUrl: "", paintedBackdropSeed: null, paintedBackdropSource: "" })}>
              {BACKDROP_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}{p.type === "custom" ? "" : ` (${p.type})`}</option>)}
            </select>
          </label>
          <label className="sitcom-field-label">Weather / time of day (quick set)
            <select className="sitcom-select" value={scene.weather} onChange={(e) => {
              const w = e.target.value;
              updateScene(scene.id, {
                weather: w,
                timeOfDay: { night: "night", sunset: "sunset", sunny: "day", clear: "day" }[w] ?? scene.timeOfDay,
                weatherOverlay: { rain: "rain", snow: "snow", fog: "fog" }[w] ?? scene.weatherOverlay,
              });
            }}>
              {WEATHERS.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}
            </select>
          </label>
          <label className="sitcom-field-label">😇 Left shoulder slot
            <select className="sitcom-select" value={scene.shoulderLeftId ?? ""} onChange={(e) => updateScene(scene.id, { shoulderLeftId: e.target.value })}>
              <option value="">None floating</option>
              {cast.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label className="sitcom-field-label">😈 Right shoulder slot
            <select className="sitcom-select" value={scene.shoulderRightId ?? ""} onChange={(e) => updateScene(scene.id, { shoulderRightId: e.target.value })}>
              <option value="">None floating</option>
              {cast.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>
        <div className="atlas-panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
            <strong style={{ fontSize: "13px" }}>🗺️ US &amp; World Location Builder</strong>
            <span style={{ fontSize: "11px", color: "#9CA3AF" }}>📍 {locationDisplay(scene.location)} · {(ATLAS_SETTING_BY_KEY[scene.location?.settingKey] ?? ATLAS_SETTINGS[0]).label}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <label className="sitcom-field-label">Region
              <select className="sitcom-select" value={scene.location?.region ?? "us"}
                onChange={(e) => setLocation(e.target.value === "world" ? { region: "world", country: "Canada", city: "Toronto" } : { region: "us", country: "United States", state: "Georgia", city: "Atlanta" })}>
                <option value="us">🇺🇸 United States — all 50 states</option>
                <option value="world">🌍 World locations</option>
              </select>
            </label>
            {(scene.location?.region ?? "us") === "world" ? (
              <label className="sitcom-field-label">World city
                <select className="sitcom-select" value={`${scene.location?.city ?? ""}|${scene.location?.country ?? ""}`}
                  onChange={(e) => { const [city, country] = e.target.value.split("|"); setLocation({ city, country }); }}>
                    {WORLD_LOCATIONS.map((w) => <option key={w.city + w.country} value={`${w.city}|${w.country}`}>{w.city} — {w.country}</option>)}
                    {scene.location?.city && !WORLD_LOCATIONS.some((w) => w.city === scene.location.city) && <option value={`${scene.location.city}|${scene.location.country ?? ""}`}>{scene.location.city}</option>}
                </select>
              </label>
            ) : (
              <label className="sitcom-field-label">State (all 50)
                <select className="sitcom-select" value={scene.location?.state ?? "Georgia"}
                  onChange={(e) => { const st = US_STATE_BY_NAME[e.target.value]; if (st) setLocation({ state: st.name, stateAbbr: st.abbr, city: st.cities[0] }); }}>
                  {US_STATES.map((st) => <option key={st.abbr} value={st.name}>{st.name} ({st.abbr})</option>)}
                </select>
              </label>
            )}
            {(scene.location?.region ?? "us") !== "world" && (
              <label className="sitcom-field-label">Major city
                <select className="sitcom-select" value={scene.location?.city ?? ""}
                  onChange={(e) => setLocation({ city: e.target.value })}>
                  {(US_STATE_BY_NAME[scene.location?.state ?? "Georgia"]?.cities ?? []).map((city) => <option key={city} value={city}>{city}</option>)}
                  {scene.location?.city && !(US_STATE_BY_NAME[scene.location?.state ?? "Georgia"]?.cities ?? []).includes(scene.location.city) && <option value={scene.location.city}>{scene.location.city}</option>}
                </select>
              </label>
            )}
            <label className="sitcom-field-label">…or type any place (fictional towns welcome)
              <input className="sitcom-input" value={scene.location?.customPlace ?? ""} maxLength={60}
                placeholder="e.g. Route 66 roadside diner, New Hope (fictional)"
                onChange={(e) => setLocation({ customPlace: e.target.value })} />
            </label>
          </div>
          <label className="sitcom-field-label">Iconic 2D cartoon setting
            <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
              {ATLAS_SETTINGS.map((setting) => (
                <button key={setting.key} type="button"
                  className={"sitcom-chip" + ((scene.location?.settingKey ?? settingKeyForPreset(scene.backdropPreset)) === setting.key ? " expression-selected" : "")}
                  title={`${setting.label} — applies the ${PRESET_BY_KEY[setting.preset]?.label ?? setting.preset} backdrop`}
                  onClick={() => { setLocation({ settingKey: setting.key }); addLog(`Atlas: “${scene.name}” is now a ${setting.label} (${locationDisplay(scene.location)}) — backdrop preset applied.`); }}>
                  {setting.icon} {setting.label}
                </button>
              ))}
            </div>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <label className="sitcom-field-label">🌤️ Time-of-day lighting
              <select className="sitcom-select" value={scene.timeOfDay ?? "day"}
                onChange={(e) => { const t = e.target.value; updateScene(scene.id, { timeOfDay: t, weather: legacyWeatherFor(t, scene.weatherOverlay ?? "clear") }); }}>
                {TIME_OF_DAY.map((t) => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
              </select>
            </label>
            <label className="sitcom-field-label">☁️ Weather overlay
              <select className="sitcom-select" value={scene.weatherOverlay ?? "clear"}
                onChange={(e) => { const w = e.target.value; updateScene(scene.id, { weatherOverlay: w, weather: legacyWeatherFor(scene.timeOfDay ?? "day", w) }); }}>
                {WEATHER_OVERLAYS.map((w) => <option key={w.key} value={w.key}>{w.icon} {w.label}</option>)}
              </select>
            </label>
          </div>
          <button type="button" className="sitcom-icon-button" style={{ alignSelf: "flex-start" }}
            onClick={() => { const label = `${locationDisplay(scene.location)} — ${ATLAS_SETTING_BY_KEY[scene.location?.settingKey]?.label ?? ""}`; updateScene(scene.id, { backdropPrompt: label }); addLog(`Atlas prompt saved for “${scene.name}”: ${label} (${TIME_OF_DAY_BY_KEY[scene.timeOfDay]?.label ?? "Day"}, ${WEATHER_BY_KEY[scene.weatherOverlay]?.label ?? "Clear"}).`); }}>
            💾 Save atlas place into backdrop prompt
          </button>
        </div>

        <div style={{ fontSize: "11px", color: "#9CA3AF" }}>
          Shoulder angels float beside {castById.NOAH ? "Noah" : "the first placed character"} on stage and in the render — Gabriel/Duke by default. Drag an image file onto the stage to use it as this scene's backdrop.
        </div>

        <div style={{ background: "#181C28", border: "1px solid #23293D", borderRadius: "8px", padding: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <strong>Custom backdrop</strong>
          <label className="sitcom-field-label">Describe it (street, forest, trees, red pickup truck…)
            <input className="sitcom-input" value={scene.backdropPrompt} maxLength={300}
              placeholder="city street with trees and a red pickup truck at sunset"
              onChange={(e) => updateScene(scene.id, { backdropPrompt: e.target.value })} />
          </label>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <button className="studio-button studio-button-cyan" style={{ padding: "6px 12px", fontSize: "12px" }} onClick={generateBackdropFromPrompt}>Generate look from prompt</button>
            <button className="sitcom-icon-button" disabled={paintedArtBusyId === scene.id} onClick={() => void generatePaintedBackdrop(scene)}
              title="Paints a 1920x1080 hand-painted 2D theatrical animated-film background for this scene (empty set, zero people; procedural painterly fallback when offline) — preview it here and on stage, then the 1080p render reuses it.">
              {paintedArtBusyId === scene.id ? "🎨 Painting…" : "🎨 Generate Painted Background"}
            </button>
            <button className="sitcom-icon-button" disabled={paintedArtBusyId === scene.id} onClick={() => void generatePaintedBackdrop(scene, { regenerate: true })}
              title="Paint a fresh seeded variant of this scene's hand-painted background.">
              🎨 Regenerate Art
            </button>
            <button className="sitcom-icon-button" disabled={geminiBackdropBusy} onClick={() => void generateGeminiBackdrop()}
              title="Uses the Gemini key saved in the AI Brain Vault to generate a warm illustrated 16:9 backdrop for this set; cached locally and reused by the 1080p render. Falls back to the layered set when offline.">
              {geminiBackdropBusy ? "Generating Gemini art…" : "✨ Generate Gemini backdrop"}
            </button>
            <button className="sitcom-icon-button" onClick={() => imageInputRef.current?.click()}>📷 Upload Custom Backdrop Image…</button>
            <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={(e) => { handleBackdropFile(e.target.files?.[0]); e.target.value = ""; }} />
            {scene.backdropImageUrl && (
              <button className="sitcom-icon-button danger" onClick={() => updateScene(scene.id, { backdropImageUrl: "", paintedBackgroundUrl: "", paintedBackdropSeed: null, paintedBackdropSource: "" })}>Remove imported image</button>
            )}
          </div>
          {scene.backdropImageUrl && (
            <figure style={{ margin: 0 }}>
              <img src={scene.backdropImageUrl} alt={`Hand-painted background for ${scene.name}`} draggable={false}
                style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: "8px", border: "1px solid #23293D", background: "#0D0F17", display: "block" }} />
              <figcaption style={{ color: "#9CA3AF", fontSize: "11px", marginTop: "4px" }}>
                🎨 Hand-painted background for “{scene.name}”{scene.paintedBackdropSource ? ` · ${scene.paintedBackdropSource}` : ""}{scene.paintedBackdropSeed != null ? ` · seed ${scene.paintedBackdropSeed}` : ""} — previewing on stage; the 1080p render reuses this painting. <button type="button" className="sitcom-icon-button" disabled={paintedArtBusyId === scene.id} onClick={() => void generatePaintedBackdrop(scene, { regenerate: true })}>🎨 Regenerate Art</button>
              </figcaption>
            </figure>
          )}
          <label className="sitcom-field-label">…or paste an image URL
            <input className="sitcom-input" value={scene.backdropImageUrl.startsWith("data:") ? "" : scene.backdropImageUrl}
              placeholder={scene.backdropImageUrl.startsWith("data:") ? "Imported image loaded from file" : "https://…"}
              onChange={(e) => updateScene(scene.id, { backdropImageUrl: e.target.value })} />
          </label>
          <div style={{ color: "#9CA3AF", fontSize: "11px" }}>Preset option “Custom” renders your prompt as a generated backdrop: keywords pick the scenery (street, forest, kitchen…) and the color mood. Imported images cover the stage directly.</div>
        </div>

        <div>
          <strong style={{ fontSize: "13px" }}>Cast placement in “{scene.name}”</strong>
          <div style={{ color: "#9CA3AF", fontSize: "11px", margin: "4px 0 8px" }}>Tick who is in this scene, then drag them on the stage or fine-tune with the sliders.</div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {cast.map((member, i) => {
              const placement = scene.placements.find((p) => p.castId === member.id);
              return (
                <div key={member.id} style={{ background: "#181C28", border: "1px solid #23293D", borderRadius: "7px", padding: "8px 10px" }}>
                  <label style={{ display: "flex", gap: "8px", alignItems: "center", cursor: "pointer" }}>
                    <input type="checkbox" checked={Boolean(placement)}
                      onChange={(e) => setPlacement(scene.id, member.id, e.target.checked ? { x: spreadX(i, cast.length), y: 78, scale: 1 } : null)} />
                    <span className="cast-avatar" style={{ background: member.color, width: 24, height: 24, fontSize: 11 }}>{member.portrait || initialsOf(member.name)}</span>
                    <strong>{member.name}</strong>
                    <span style={{ color: "#9CA3AF" }}>{member.role}</span>
                  </label>
                  {placement && (
                    <>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px", marginTop: "6px" }}>
                        {sliderField("X", Math.round(placement.x), 2, 98, 1, (v) => setPlacement(scene.id, member.id, { ...placement, x: v }), (v) => `${v}%`)}
                        {sliderField("Y", Math.round(placement.y), 8, 96, 1, (v) => setPlacement(scene.id, member.id, { ...placement, y: v }), (v) => `${v}%`)}
                        {sliderField("Scale", placement.scale, 0.4, 2.5, 0.05, (v) => setPlacement(scene.id, member.id, { ...placement, scale: v }), (v) => `×${Number(v).toFixed(2)}`)}
                      </div>
                      <label className="sitcom-field-label" style={{ marginTop: "6px" }}>Expression in this scene
                        <select className="sitcom-select" value={placement.expression ?? ""}
                          onChange={(e) => setPlacement(scene.id, member.id, { ...placement, expression: e.target.value })}>
                          <option value="">Cast default ({EXPRESSION_BY_KEY[member.expression]?.label ?? "Default"})</option>
                          {EXPRESSIONS.map((expr) => <option key={expr.key} value={expr.key}>{expr.icon} {expr.label}</option>)}
                        </select>
                      </label>
                      <label className="sitcom-field-label" style={{ marginTop: "6px" }}>Body pose in this scene
                        <select className="sitcom-select" value={placement.pose ?? ""}
                          onChange={(e) => setPlacement(scene.id, member.id, { ...placement, pose: e.target.value })}>
                          <option value="">Auto from line & furniture (booth/pews/car = sitting, coffee = holding cup…)</option>
                          {STAGE_POSES.map((pose) => <option key={pose} value={pose}>{pose}</option>)}
                        </select>
                      </label>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <strong style={{ fontSize: "13px" }}>Props in “{scene.name}” ({scene.props.length})</strong>
          <div style={{ display: "flex", gap: "8px", margin: "8px 0", flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="sitcom-field-label" style={{ flex: "1 1 180px" }}>Prop library
              <select className="sitcom-select" onChange={(e) => { const p = PROP_LIBRARY[Number(e.target.value)]; if (p) { setNewPropName(p.name); setNewPropIcon(p.icon); } }}>
                {PROP_LIBRARY.map((p, i) => <option key={p.name + i} value={i}>{p.icon} {p.name}</option>)}
              </select>
            </label>
            <label className="sitcom-field-label" style={{ flex: "1 1 150px" }}>Name
              <input className="sitcom-input" value={newPropName} maxLength={40} onChange={(e) => setNewPropName(e.target.value)} />
            </label>
            <label className="sitcom-field-label" style={{ width: "70px" }}>Icon
              <input className="sitcom-input" value={newPropIcon} maxLength={4} onChange={(e) => setNewPropIcon(sanitizeEmoji(e.target.value, "📦"))} />
            </label>
            <button className="studio-button" style={{ padding: "7px 12px", fontSize: "12px" }}
              onClick={() => addPropToScene(scene.id, { name: newPropName.trim() || "Prop", icon: newPropIcon || "📦" })}>Add prop</button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {scene.props.map((prop) => (
              <div key={prop.id} style={{ background: "#181C28", border: "1px solid #23293D", borderRadius: "7px", padding: "8px 10px" }}>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <span style={{ fontSize: "18px" }}>{prop.icon}</span>
                  <input className="sitcom-input" style={{ flex: 1 }} value={prop.name} maxLength={40}
                    onChange={(e) => updateProp(scene.id, prop.id, { name: e.target.value })} />
                  <button className="sitcom-icon-button danger" onClick={() => updateScene(scene.id, { props: scene.props.filter((p) => p.id !== prop.id) })}>Delete</button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px", marginTop: "6px" }}>
                  {sliderField("X", Math.round(prop.x), 2, 98, 1, (v) => updateProp(scene.id, prop.id, { x: v }), (v) => `${v}%`)}
                  {sliderField("Y", Math.round(prop.y), 8, 96, 1, (v) => updateProp(scene.id, prop.id, { y: v }), (v) => `${v}%`)}
                  {sliderField("Scale", prop.scale, 0.4, 3, 0.05, (v) => updateProp(scene.id, prop.id, { scale: v }), (v) => `×${Number(v).toFixed(2)}`)}
                </div>
              </div>
            ))}
            {!scene.props.length && <div style={{ color: "#9CA3AF" }}>No props yet — add a pickup truck, trees, a sofa, anything. Drag props right on the stage.</div>}
            {placedIds.size === 0 && <div style={{ color: "#9CA3AF" }}>No cast placed in this scene yet.</div>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="studio-obsidian-container minimalist-studio">
      <header className="studio-header minimalist-header">
        <div className="minimalist-title">
          <span className="minimalist-logo">SITCOM STUDIO 2.0</span>
          <span className="minimalist-show">{activeShow?.name ?? "THE GOOD SIDE"}{activeEpisodeRecord ? ` · ${episodeCode(activeEpisodeRecord)}` : ""} · {currentFormat.label} {currentFormat.ratio} · {effectiveEpisodeTitle}</span>
        </div>
        <div className="minimalist-header-actions">
          <div className="ai-supervisor-hud" role="group" aria-label="AI Supervisor">
            <span className="ai-supervisor-badge" title="Live AI Watchdog: watching studio:request IPC errors, render failures, timeout warnings and QC failures against THE GOOD SIDE rules (12 official characters, 1920x1080 widescreen, clean edge-keyed sprites, zero narrator).">
              <span className="ai-supervisor-dot" aria-hidden="true" />
              AI Supervisor: Watching
              {supervisorEventCount > 0 && <span className="ai-supervisor-count"> · {supervisorEventCount} watched</span>}
            </span>
            <span className="ai-supervisor-command">
              <input type="text" className="sitcom-input ai-supervisor-input" aria-label="Auto-Fix / Instant Edit" placeholder="Auto-Fix / Instant Edit — describe the fix (blank = fix latest watched error)"
                value={supervisorCommand} maxLength={2000} disabled={supervisorBusy}
                onChange={(e) => setSupervisorCommand(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runSupervisorFix(); } }} />
              <button type="button" className="studio-button ai-supervisor-fix" disabled={supervisorBusy} onClick={() => void runSupervisorFix()}>
                {supervisorBusy ? "Fixing…" : "Auto-Fix"}
              </button>
            </span>
            <button type="button" className="sitcom-icon-button ai-supervisor-undo" disabled={supervisorBusy || supervisorUndoBusy || !supervisorHasUndo}
              title={supervisorHasUndo ? "Restore the git snapshot taken before the last auto-fix" : "No auto-fix snapshot to restore yet — run Auto-Fix first"}
              onClick={() => void undoSupervisorFix()}>
              {supervisorUndoBusy ? "Undoing…" : "Undo Last Fix"}
            </button>
            {supervisorMessage && <span className="ai-supervisor-message" role="status">{supervisorMessage}</span>}
          </div>
          <button type="button" className="sitcom-icon-button advanced-drawer-toggle" aria-expanded={advancedOpen} aria-controls="advanced-studio-drawer" onClick={() => setAdvancedOpen((v) => !v)}>
            {advancedOpen ? "\u25b4 Hide Advanced Studio Drawer" : "\u25be Advanced Studio Drawer"}
          </button>
          <button className="studio-button" onClick={() => { setVaultOpen(true); void refreshVaultStatus(); }}>AI Brain Vault &amp; Settings</button>
        </div>
      </header>

      {/* ---- Minimalist studio: large 16:9 stage + ONLY 4 primary actions ---- */}
      <main className="minimal-stage-area">
          {/* Live stage */}
          <div className={"sitcom-stage" + (isPortraitFormat ? " portrait" : "")} ref={stageRef}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer?.files?.[0];
              if (file && activeScene) handleBackdropFile(file);
            }}
            title="Drop an image here to use it as this scene's backdrop">
            {stageScene ? (
              <>
                <div className={`stage-camera-world stage-shot-${stageShot}`}
                  style={{ transformOrigin: `${stageFocus.x}% ${stageFocus.y}%`, transitionDuration: "0.12s" }}>
                <div className="stage-backdrop">
                  {backdropKey === "image"
                    ? <img src={stageScene.backdropImageUrl} alt={stageScene.name} draggable={false} />
                    : <BackdropArt preset={backdropKey} scene={stageScene} />}
                </div>
                <div className={`stage-weather time-${stageScene.timeOfDay ?? "day"}`} />
                {stageScene.weatherOverlay && stageScene.weatherOverlay !== "clear" && (
                  <div className={`stage-weather weather-${stageScene.weatherOverlay}`} />
                )}
                {/* Legacy quick-set weathers not covered by the two axes */}
                {["rain", "snow", "fog"].includes(stageScene.weather) && (!stageScene.weatherOverlay || stageScene.weatherOverlay === "clear") && (
                  <div className={`stage-weather weather-${stageScene.weather}`} />
                )}
                {stageScene.props.map((prop) => (
                  <div key={prop.id} className="stage-prop" title={`${prop.name} — drag to move`}
                    style={{ left: `${prop.x}%`, top: `${prop.y}%` }}
                    onPointerDown={startStageDrag("prop", prop.id)}>
                    <span className="stage-prop-icon" style={{ fontSize: `${34 * prop.scale}px` }}>{prop.icon}</span>
                  </div>
                ))}
                {stagePlacements.map((placement) => {
                  const member = castById[placement.castId];
                  if (!member) return null;
                  // Shoulder-assigned characters pop in beside their anchor instead of standing in the lineup.
                  if (member.id === stageScene.shoulderLeftId || member.id === stageScene.shoulderRightId) return null;
                  const speaking = speakingId === member.id;
                  const expr = speaking
                    ? (expressionForEmotion(playback.emotion) || expressionForLine(playback.text))
                    : (EXPRESSION_BY_KEY[placement.expression] ? placement.expression : (member.expression ?? "default"));
                  const facing = facingFor(member.id, placement);
                  const seatingNow = composeWorld(stageScene).seating;
                  // Authored per-beat pose (script tag) wins over placement pose.
                  const actNow = deriveStageAction({ text: speaking ? playback.text : "", placementPose: (speaking && playback.pose ? playback.pose : placement.pose ?? ""), seating: seatingNow, propNames: stageScene.props.map((p) => p.name) });
                  const seatedNow = actNow.pose === "sitting" || (SITTING_SEATING.includes(seatingNow) && ["holdingCup", "eating", "gesturing"].includes(actNow.pose) && placement.pose !== "standing");
                  // Articulated hand props the dialogue is about (phone lifted
                  // in the right hand, notebook cradled in the left), unless
                  // a full-body pose owns the beat — mirrors the render rig.
                  const beatPropText = speaking ? `${playback.prop ?? ""} ${playback.text ?? ""}` : "";
                  const phoneBeat = speaking && /\bphone\b|cell ?phone|text me/i.test(beatPropText) && !["kneeling", "bending", "walking", "sitting"].includes(actNow.pose);
                  const notebookBeat = speaking && !phoneBeat && /notebook|journal/i.test(beatPropText) && !["kneeling", "bending", "walking", "sitting"].includes(actNow.pose);
                  const stagePose = phoneBeat ? "holdingPhone" : notebookBeat ? "holdingNotebook" : actNow.pose;
                  const stageHeldProp = phoneBeat ? "Phone" : notebookBeat ? "Notebook"
                    : ((speaking && (actNow.pose === "holdingCup" || actNow.pose === "eating") && playback.prop) ? playback.prop : (actNow.heldProp?.name ?? ""));
                  const beatEyeX = speaking && playback.eyeLineTarget && playback.eyeLineTarget !== "partner" && playback.eyeLineTarget !== "camera" && playback.eyeLineTarget !== "prop"
                    ? stagePlacements.find((p) => p.castId === playback.eyeLineTarget)?.x
                    : undefined;
                  const lookNow = speaking && playback.eyeLineTarget === "camera"
                    ? { dx: 0, dy: 0 }
                    : speaking && playback.eyeLineTarget === "prop"
                      ? { dx: 0, dy: 1 }
                      : speaking
                    ? eyeLineToward({ fromX: placement.x, toX: beatEyeX ?? stagePlacements.filter((p) => p.castId !== member.id).reduce((a, p) => a + p.x, placement.x) / Math.max(1, stagePlacements.length), speakerSpeaking: true })
                    : speakingId
                      ? eyeLineToward({ fromX: placement.x, toX: stagePlacements.find((p) => p.castId === speakingId)?.x ?? placement.x, speakerIsShoulder: speakingId === stageScene.shoulderLeftId || speakingId === stageScene.shoulderRightId, speakerSpeaking: true })
                      : { dx: 0, dy: 0 };
                  return (
                    <div key={`${stageScene.id}-${placement.castId}`} className={"stage-character" + (speaking ? " speaking" : "") + (facing < 0 ? " facing-left" : "")}
                      title={`${member.name}${member.outfit ? " — " + member.outfit : ""} (drag to move)`}
                      style={{ left: `${placement.x}%`, top: `${placement.y}%`, height: "58%", "--enter-dir": placement.x < 50 ? -1 : 1, "--lip": speaking ? lipAmplitude : 0 }}
                      onPointerDown={startStageDrag("character", member.id)}>
                      <span className="stage-avatar-wrap">
                        {hasSpriteArt(member)
                          ? <AnimatedSpriteFigure member={member} speaking={speaking} lipAmplitude={speaking ? lipAmplitude : 0} expression={expr} pose={stagePose} seated={seatedNow} facing={facing} />
                          : <StageBodyArt member={member} expression={expr} speaking={speaking} lipAmplitude={speaking ? lipAmplitude : 0} pose={stagePose} seated={seatedNow} heldProp={stageHeldProp} lookDx={lookNow.dx} lookDy={lookNow.dy} />}
                        {(speaking || expr !== "default") && <span className="stage-expression-badge" title={EXPRESSION_BY_KEY[expr]?.label}>{EXPRESSION_BY_KEY[expr]?.icon ?? "😐"}</span>}
                      </span>
                    </div>
                  );
                })}
                {(() => {
                  const shoulderIds = [stageScene.shoulderLeftId, stageScene.shoulderRightId].filter(Boolean);
                  // Gabriel/Duke anchor ONLY to Noah's live placement —
                  // never to the first/other character on stage. Noah not
                  // placed ⇒ both spirits are hidden automatically.
                  const noahPlacement = stagePlacements.find((p) => castById[p.castId] && !shoulderIds.includes(p.castId) && p.castId === "NOAH");
                  if (!noahPlacement) return null;
                  const anchorHeightPct = 58; // .stage-character inline height (% of stage)
                  const stageHOverW = isPortraitFormat ? 16 / 9 : 9 / 16;
                  // Noah's live shoulder point: his current feet line raised
                  // to the shoulder line (0.68 of his figure height).
                  const noahShoulderY = clamp(noahPlacement.y - anchorHeightPct * 0.68, 8, 94);
                  // Sprite figures are wider than the rig (0.62 vs 0.5 of
                  // height) — mirror the render so Gabriel/Duke sit cleanly
                  // on Noah's actual shoulders either way.
                  const noahWidthPct = anchorHeightPct * stageHOverW * (hasSpriteArt(castById.NOAH) ? 0.62 : 0.5);
                  return [["left", stageScene.shoulderLeftId, -1], ["right", stageScene.shoulderRightId, 1]].map(([side, castId, dir]) => {
                    const member = castById[castId];
                    if (!member) return null;
                    const speaking = speakingId === member.id;
                    const expr = speaking ? (expressionForEmotion(playback.emotion) || expressionForLine(playback.text)) : (member.expression ?? "default");
                    const isSplit = stageShot === "gabriel-duke-split" || stageScene.camera === "gabriel-duke-split";
                    // Split framing only enlarges the spirits — they stay
                    // anchored to Noah's live shoulders, never detached.
                    const spiritHeightPct = isSplit ? 34 : 23;
                    const spiritWidthPct = spiritHeightPct * stageHOverW * (hasSpriteArt(member) ? 0.62 : 0.5);
                    const shoulderX = clamp(noahPlacement.x + dir * ((noahWidthPct + spiritWidthPct) / 2) * 0.84, 5, 95);
                    const shoulderFeetY = clamp(noahShoulderY + spiritHeightPct * 0.08, 10, 96);
                    // Spirits face the active speaker (Noah while they speak),
                    // falling back to facing Noah inward from their shoulder.
                    const speakerPlaceForSpirit = speakingId ? stagePlacements.find((p) => p.castId === speakingId) : null;
                    const spiritFacing = conversationFacing({
                      selfX: shoulderX,
                      speakerX: speaking ? noahPlacement.x : (speakerPlaceForSpirit?.x ?? noahPlacement.x),
                    });
                    return (
                      <div key={side} className={"stage-shoulder" + (speaking ? " speaking" : "") + (isSplit ? " split-large" : "") + (spiritFacing < 0 ? " facing-left" : "")}
                        title={`${member.name} — ${side} shoulder (drag ${castById.NOAH?.name ?? "Noah"} to move them together)`}
                        style={{ left: `${shoulderX}%`, top: `${shoulderFeetY}%`, height: `${spiritHeightPct}%`, "--lip": speaking ? lipAmplitude : 0 }}>
                        <span className="stage-avatar-wrap">
                          {hasSpriteArt(member)
                            ? <AnimatedSpriteFigure member={member} speaking={speaking} lipAmplitude={speaking ? lipAmplitude : 0} expression={expr} pose={speaking ? "gesturing" : "standing"} facing={spiritFacing} />
                            : <StageBodyArt member={member} expression={expr} speaking={speaking} lipAmplitude={speaking ? lipAmplitude : 0} pose={speaking ? "gesturing" : "standing"} lookDx={speaking ? -dir * 0.7 : dir * 0.3} lookDy={speaking ? 0.5 : 0.2} />}
                          {(speaking || expr !== "default") && <span className="stage-expression-badge" title={EXPRESSION_BY_KEY[expr]?.label}>{EXPRESSION_BY_KEY[expr]?.icon ?? "😐"}</span>}
                        </span>
                      </div>
                    );
                  });
                })()}
                {(stageShot === "gabriel-duke-split" || stageScene.camera === "gabriel-duke-split") && (
                  <>
                    <div className="stage-split-divider" />
                    <div className="stage-split-vs">😇 VS 😈</div>
                  </>
                )}
                </div>
                {/* Clean TV frame: no watermark badge ever rides on the picture. */}
                {playback.index >= 0 && stageLineIndexInBlock === 0 && (
                  <div key={`${playback.sceneHeading ?? ""}-${playback.index}`} className="stage-location-card">
                    <span className="stage-location-card-eyebrow">THE GOOD SIDE · NEW HOPE</span>
                    <span className="stage-location-card-name">{stageScene.name}</span>
                  </div>
                )}
                {showStageCaptions && (
                <div className="stage-caption">
                  {playback.text
                    ? <><span className="stage-caption-speaker">{castById[playback.speaker]?.name ?? playback.speaker}: </span>{playback.text}</>
                    : (stagePlacements.length || stageScene.props.length
                      ? `“${stageScene.name}” — the stage follows the script scene by scene; drag characters & props to stage them, then press Play Preview below.`
                      : "This scene is empty — add cast and props from the Scene & Prop Builder below.")}
                </div>
                )}
              </>
            ) : (
              <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF" }}>No scene — create one in the Advanced Studio Drawer.</div>
            )}
          </div>
        <div className="render-mode-toggle" role="group" aria-label="Render Mode">
          <span className="render-mode-label">Render Mode:</span>
          <button type="button" aria-pressed={renderMode === "google-ai-motion"}
            className={"render-mode-button" + (renderMode === "google-ai-motion" ? " selected" : "")}
            onClick={() => { renderModeExplicitRef.current = true; setRenderMode("google-ai-motion"); addLog("Render Mode: Google AI Motion (Gemini Omni / Vertex Veo 3.1) — one generated clip per scene, chained with the teen Kokoro voices and subtitles; falls back to the clean 2D stage if Google AI is offline or out of quota."); }}>
            🎥 Google AI Motion (Gemini Omni / Veo 3.1)
          </button>
          <button type="button" aria-pressed={renderMode === "fast-2d"}
            className={"render-mode-button" + (renderMode === "fast-2d" ? " selected" : "")}
            onClick={() => { renderModeExplicitRef.current = true; setRenderMode("fast-2d"); addLog("Render Mode: Local 2D Studio (Fast 2D Stage) — the clean local Remotion 2D stage (equal 58%-height cast, corner flood-fill sprite cutouts, no debug overlays)."); }}>
            ⚡ Local 2D Studio
          </button>
          <button type="button" aria-pressed={showStageCaptions}
            className={"render-mode-button" + (showStageCaptions ? " selected" : "")}
            title="Clean broadcast cartoon: the bottom subtitle bar is hidden by default on the live stage and in exports. Toggle on only for burned-in subtitles."
            onClick={() => { setShowStageCaptions((v) => !v); addLog(showStageCaptions ? "Subtitles OFF — clean TV frame (no bottom bar) on stage and in exports." : "Subtitles ON — bottom subtitle bar shown on the live stage and sent with renders."); }}>
            {showStageCaptions ? "💬 Subtitles: On" : "💬 Subtitles: Off (clean TV frame)"}
          </button>
        </div>
        <div className="render-mode-note">
          {renderMode === "google-ai-motion"
            ? "Google AI Motion generates a stylized animated clip per scene with your cast portraits as character references, then stitches them with the younger teen voices (1.15× tempo, +2 semitones) and clean lower-third subtitles — no badge on the picture. Any quota/offline failure falls back to the Fast 2D Stage."
            : "Local 2D Studio (Fast 2D Stage) renders at 1920×1080 widescreen by default: uploaded character PNGs always render whenever present (edge-keyed, flipped to face the speaker, nodding/bouncing with speech, Gabriel/Duke anchored to Noah's shoulders), with cel-shaded vector puppets only for members with no uploaded art — fast sitcom hard cuts wide → two-shot → tight chest-up and NO bottom subtitle bar by default (toggle Subtitles on to burn them in)."}
        </div>
        <div className="primary-actions" aria-label="Primary studio actions">
          <button type="button" className="primary-action-button primary-action-1"
            onClick={() => createEpisodeInSeason(activeEpisodeRecord?.season ?? viewSeason ?? 1)}>
            🎬 1. Create Next Episode
          </button>
          <button type="button" className="primary-action-button primary-action-2" aria-expanded={customIdeaOpen}
            onClick={() => setCustomIdeaOpen((v) => !v)}>
            🎨 2. Build Complete Video From Prompt
          </button>
          <button type="button" className="primary-action-button primary-action-3" disabled={isGenerating}
            onClick={() => void handlePlayDialogue()}>
            {isPlaying ? "\u25a0 " : "\u25b6 "}3. Play Preview{isGenerating ? " \u2026" : ""}
          </button>
          <button type="button" className="primary-action-button primary-action-4" disabled={isRendering || isGenerating}
            title={renderedVideoPathOf(renderResult) ? `Save the finished MP4 (${renderedVideoPathOf(renderResult)}) through the Windows Save dialog` : "Render the 1080p MP4, then open the Windows Save dialog for the finished file"}
            onClick={() => void handleExportVideoButton()}>
            📤 4. Export 1080p Video &amp; Shorts{isRendering ? " …" : ""}{!isRendering && renderedVideoPathOf(renderResult) ? " — Save MP4 ⬇" : ""}
          </button>
        </div>
        {customIdeaOpen && (
          <div className="custom-idea-row">
            <input
              className="sitcom-director-input"
              value={directorPrompt}
              autoFocus
              placeholder="Describe your idea — e.g. “Gabriel vs Duke shoulder argument at the coffee shop”, “new character named Uncle Hank”…"
              onChange={(e) => setDirectorPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleBuildCompleteVideoFromPrompt(); }}
            />
            <button type="button" className="studio-button" style={{ flex: "none" }} disabled={directorBusy || isRendering || !directorPrompt.trim()}
              onClick={() => void handleBuildCompleteVideoFromPrompt()}>{directorBusy || isRendering ? "Building\u2026" : "Build Complete Video \u25b6"}</button>
          </div>
        )}
        {directorSummary && <div className="minimal-status minimal-status-ok">{directorSummary}</div>}
        {isRendering && <div className="minimal-status">Rendering 1080p MP4 — this can take a few minutes…</div>}
        {renderResult && (
          <div className="minimal-status minimal-status-ok">
            ✅ {renderResult.width}×{renderResult.height} MP4 ready · {renderResult.episodeId} · {renderResult.renderModeUsed === "google-ai-motion" ? `Google AI Motion (${renderResult.aiClips?.length ?? 0} scene clip(s))` : "Fast 2D Stage"}
            {renderedVideoPathOf(renderResult) && <span style={{ wordBreak: "break-all" }}> · Saved to: {renderedVideoPathOf(renderResult)}</span>}
            {savedVideoPath && <span style={{ wordBreak: "break-all" }}> · <strong>Downloaded MP4 saved to:</strong> {savedVideoPath}</span>}
            <span style={{ display: "inline-flex", gap: "6px", marginLeft: "8px", verticalAlign: "middle" }}>
              <button type="button" className="studio-button big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} disabled={isSavingVideo} onClick={() => void handleDownloadRenderMp4()}>{isSavingVideo ? "⬇ Saving MP4…" : "⬇ Download MP4"}</button>
              {savedVideoPath && <button type="button" className="sitcom-icon-button" onClick={() => void handleOpenRenderFolder()}>📂 Open Folder</button>}
              {renderedVideoPathOf(renderResult) && <button type="button" className="sitcom-icon-button" onClick={() => void handleOpenRenderFolder()}>📂 Open Video Folder</button>}
            </span>
          </div>
        )}
      </main>

      {/* ---- Advanced Studio Drawer (closed by default): everything else ---- */}
      {advancedOpen && (
        <section className="advanced-studio-drawer" id="advanced-studio-drawer" aria-label="Advanced Studio Drawer">
          <div className="advanced-drawer-head">
            <strong>Advanced Studio Drawer</strong>
            <span>Cast cards, voice pickers, seasons, soundboard, script tabs and the audit log live here — the stage stays clean until you need them.</span>
            <button type="button" className="sitcom-icon-button" onClick={() => setAdvancedOpen(false)}>Close drawer</button>
          </div>
      {/* ---- Show Switcher & 20-Season Vault ---- */}
      <div className="show-switcher-bar">
        <span className="show-switcher-label">📺 SHOW SWITCHER</span>
        <select className="sitcom-select show-switcher-select" aria-label="Active show" value={activeShow?.id ?? ""}
          onChange={(e) => { const show = shows.find((s) => s.id === e.target.value); if (show) switchToEpisode(show.id, show.episodes[0].id); }}>
          {shows.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.episodes.length} ep)</option>)}
        </select>
        <input className="sitcom-input show-switcher-name" aria-label="Rename active show" value={activeShow?.name ?? ""} maxLength={80}
          placeholder="Show name" onChange={(e) => renameActiveShow(e.target.value)} />
        <input className="sitcom-input show-switcher-new" aria-label="New show name" value={newShowName} maxLength={80}
          placeholder="+ Create New Show — name your spin-off…" onChange={(e) => setNewShowName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") createShow(); }} />
        <button type="button" className="studio-button" style={{ padding: "6px 12px", fontSize: "12px" }} onClick={createShow}>+ Create New Show</button>
        <select className="sitcom-select show-switcher-season" aria-label="Season (S01 to S20)" value={viewSeason}
          onChange={(e) => {
            const season = Number(e.target.value);
            setViewSeason(season);
            const eps = episodesInSeason(activeShow, season);
            if (eps.length) switchToEpisode(activeShow.id, eps[0].id);
            else addLog(`No episodes in ${seasonLabel(season)} yet — press + New Episode to start this season.`);
          }}>
          {Array.from({ length: MAX_SEASONS }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{seasonLabel(n)}{episodesInSeason(activeShow, n).length ? ` (${episodesInSeason(activeShow, n).length})` : ""}</option>
          ))}
        </select>
        <select className="sitcom-select show-switcher-episode" aria-label="Episode in selected season" value={activeEpisodeRecord?.id ?? ""}
          onChange={(e) => { if (activeShow) switchToEpisode(activeShow.id, e.target.value); }}>
          {(episodesInSeason(activeShow, viewSeason).length ? episodesInSeason(activeShow, viewSeason) : (activeShow?.episodes ?? []).slice(0, 1)).map((ep) => (
            <option key={ep.id} value={ep.id}>{episodeCode(ep)} — {ep.title}</option>
          ))}
        </select>
        <button type="button" className="sitcom-icon-button" onClick={() => createEpisodeInSeason(viewSeason)}>+ New Episode</button>
        <button type="button" className="sitcom-icon-button danger" title="Delete active episode" onClick={() => activeEpisodeRecord && deleteEpisode(activeEpisodeRecord.id)}>Delete episode</button>
        <button type="button" className="sitcom-icon-button" onClick={handleExportShowBible} title="Download this show's full bible (all seasons) as JSON">⬇ Export Show Bible (.json)</button>
        <button type="button" className="sitcom-icon-button" onClick={() => showImportRef.current?.click()} title="Import a Show Bible JSON into the universe">⬆ Import Bible</button>
        <input ref={showImportRef} type="file" accept="application/json,.json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handleImportShowBible(f); }} />
        <button type="button" className="sitcom-icon-button danger" title="Delete active show" onClick={() => activeShow && deleteShow(activeShow.id)}>Delete show</button>
        <span className="show-switcher-meta">{activeShow ? `${activeShow.episodes.length} episode(s) · ${new Set(activeShow.episodes.map((e) => e.season)).size}/20 seasons started · autosaved to local vault` : ""}</span>
      </div>
          <div className="advanced-drawer-grid">
        <aside className="studio-left-dock" style={{ background: "#12151E", borderRight: "1px solid #23293D", padding: "16px", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", margin: 0 }}>Cast Manager ({cast.length})</h3>
            <button className="studio-button" style={{ padding: "5px 10px", fontSize: "11px" }} onClick={() => addCharacter()}>+ Add character</button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px" }}>
            {cast.map(renderCastCard)}
          </div>
          <button className="studio-button studio-button-cyan" style={{ width: "100%", marginBottom: "8px" }} onClick={() => addCharacter()}>+ Add another character</button>
          <button className="sitcom-icon-button" style={{ width: "100%", marginBottom: "16px" }} onClick={resetToShowBible}
            title="Restore the official 12-character THE GOOD SIDE cast (Ames/James/Josh/Karen/Kev/Miles PROPOSED / NOT CANON), New Hope scenes, script and distinct Edge/SAPI/Kokoro voices exactly as the show bible defines them.">
            📖 Load THE GOOD SIDE Show Bible
          </button>
          <input ref={spriteInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
            onChange={(e) => { const f = e.target.files?.[0]; const target = spriteTargetRef.current; e.target.value = ""; if (f && target) { const castId = typeof target === "string" ? target : target.castId; const slot = typeof target === "string" ? "base" : (target.slot ?? "base"); void applySpriteFile(f, castId, slot); } }} />
          <div style={{ background: "#181C28", border: "1px solid #23293D", borderRadius: "8px", padding: "10px", display: "flex", flexDirection: "column", gap: "6px", marginBottom: "16px" }}>
            <div style={{ fontWeight: "700", fontSize: "12px" }}>Voices</div>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>There is no narrator voice — every character speaks for themselves, each with their own voice, speed and pitch. Previews and dialogue call the local Kokoro backend per character.</div>
          </div>
          <div style={{ fontSize: "11px", color: "#9CA3AF" }}>
            The whole universe (every show, season S01–S20 and episode) autosaves in this browser (localStorage). Edit opens name, role, personality, outfit, expression, avatar, voice, speed and pitch.
          </div>
        </aside>
            <main className="studio-center-stage advanced-center" style={{ display: "flex", flexDirection: "column", padding: "16px", gap: "12px", overflowY: "auto", minWidth: 0 }}>
          <div className="sitcom-director-bar">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
              <span style={{ fontWeight: 800, fontSize: "13px", letterSpacing: "0.04em" }}>🎬 AI DIRECTOR</span>
              <span style={{ fontSize: "11px", color: "#9CA3AF" }}>Ollama (127.0.0.1:11434) first, then OpenRouter with your Vault key — or the offline rules director.</span>
            </div>
            <div className="sitcom-director-row">
              <input
                className="sitcom-director-input"
                value={directorPrompt}
                placeholder="CREATE EPISODE: The Good Side — Episode 2 — <Premise> for one-command production, or build anything you describe: “Write a 20-second Gabriel vs Duke shoulder-angel argument for YouTube Shorts”, “Put Noah, Grace, and Caleb outside New Hope Coffee Shop next to a red pickup truck and oak trees”, “Create a New Hope Evening News segment”, “Create a new character named Uncle Hank”…" 
                onChange={(e) => setDirectorPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void submitDirector(); }}
              />
              <select className="sitcom-select" style={{ width: "190px", flex: "none" }} value={directorProvider}
                aria-label="AI Director provider"
                onChange={(e) => setDirectorProvider(e.target.value)}>
                <option value="auto">Auto: Ollama → OpenRouter</option>
                <option value="ollama">Ollama only (local)</option>
                <option value="openrouter">OpenRouter only (Vault key)</option>
                <option value="local">Offline rules director</option>
              </select>
              <button className="studio-button" style={{ flex: "none" }} disabled={directorBusy || !directorPrompt.trim()}
                onClick={() => void submitDirector()}>{directorBusy ? "Directing…" : "Direct ▶"}</button>
            </div>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {[
                "CREATE EPISODE: The Good Side — Episode 2 — Noah starts a prayer group chat and Grace keeps everyone honest",
                "Write a 20-second Gabriel vs Duke shoulder-angel argument for YouTube Shorts",
                "Put Noah, Grace, and Caleb outside New Hope Coffee Shop next to a red pickup truck and oak trees",
                "Create a New Hope Evening News segment",
                "Create a new character named Uncle Hank",
                "Open the Youth Group Room at night — Pastor Mike, close-up",
                "Noah at New Hope High School hallway, wide shot",
              ].map((example) => (
                <button key={example} type="button" className="sitcom-chip"
                  onClick={() => { setDirectorPrompt(example); void submitDirector(example); }}>{example}</button>
              ))}
            </div>
            {directorSummary && <div style={{ fontSize: "12px", color: "#34D399" }}>{directorSummary}</div>}
          </div>

          {/* Show format pills: stage ratio + render master follow this */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: "11px", fontWeight: 800, letterSpacing: "0.06em", color: "#9CA3AF" }}>SHOW FORMAT</span>
            {SHOW_FORMATS.map((f) => (
              <button key={f.key} type="button" className={"format-pill" + (showFormat === f.key ? " selected" : "")}
                onClick={() => { setShowFormat(f.key); addLog(`Format set to ${f.label} (${f.ratio}, ${f.width}×${f.height}, ${f.durationLabel}) — live stage and 1080p render updated.`); }}>
                {f.label} · {f.ratio} · {f.durationLabel}
              </button>
            ))}
            <span style={{ fontSize: "11px", color: "#9CA3AF" }}>Now rendering: <strong style={{ color: "#F3F4F6" }}>{currentFormat.width}×{currentFormat.height}</strong> · “{effectiveEpisodeTitle}”</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
              <button className="studio-button" style={{ padding: "8px 14px" }} disabled={isGenerating} onClick={() => void handlePlayDialogue()}>
                {isGenerating ? "Generating Kokoro dialogue…" : isPlaying ? "■ Stop" : "▶ Play Dialogue"}
              </button>
              <button className="studio-button studio-button-cyan" style={{ padding: "8px 14px" }} onClick={() => setActiveTab("builder")}>Scene &amp; Prop Builder</button>
              {generatedClipCount > 0 && <span style={{ fontSize: "12px", color: "#34D399" }}>{generatedClipCount} Kokoro clip(s) generated</span>}
            </div>
            <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
              <select className="sitcom-select" style={{ width: "170px" }} aria-label="Active scene" value={activeScene?.id ?? ""}
                onChange={(e) => setActiveSceneId(e.target.value)}>
                {scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select className="sitcom-select" style={{ width: "150px" }} aria-label="Camera angle" value={activeScene?.camera ?? "wide"}
                onChange={(e) => activeScene && updateScene(activeScene.id, { camera: e.target.value })}>
                {CAMERAS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
              <select className="sitcom-select" style={{ width: "130px" }} aria-label="Weather" value={activeScene?.weather ?? "clear"}
                onChange={(e) => { if (!activeScene) return; const w = e.target.value; updateScene(activeScene.id, { weather: w, timeOfDay: { night: "night", sunset: "sunset", sunny: "day", clear: "day" }[w] ?? activeScene.timeOfDay, weatherOverlay: { rain: "rain", snow: "snow", fog: "fog" }[w] ?? activeScene.weatherOverlay }); }}>
                {WEATHERS.map((w) => <option key={w.key} value={w.key}>{w.label}</option>)}
              </select>
              <select className="sitcom-select" style={{ width: "130px" }} aria-label="Time of day lighting" value={activeScene?.timeOfDay ?? "day"}
                onChange={(e) => { if (!activeScene) return; const t = e.target.value; updateScene(activeScene.id, { timeOfDay: t, weather: legacyWeatherFor(t, activeScene.weatherOverlay ?? "clear") }); }}>
                {TIME_OF_DAY.map((t) => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
              </select>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button className="studio-button" onClick={() => setActiveTab("script")}>Script Editor ({scriptText.length} chars · {scriptWordCount.toLocaleString()} words)</button>
              <button className="studio-button" onClick={() => setActiveTab("storyboard")}>Storyboard Scenes</button>
              <button className="studio-button" onClick={() => setActiveTab("builder")}>Scene &amp; Prop Builder</button>
              <button type="button" className="studio-button studio-button-cyan big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} onClick={applyScriptToStage}>📜 Apply Script</button>
            </div>
            <button className="studio-button studio-button-cyan" onClick={handleMagicPolish}>AI Magic Polish</button>
          </div>

          {activeTab === "script" && (
            <>
              <div style={{ fontSize: "11px", color: "#9CA3AF" }}>Place the cursor, then insert a cue from the <strong style={{ color: "#F3F4F6" }}>Comedy Soundboard</strong> (right rail) — <span style={{ fontFamily: "monospace" }}>[SFX: Rimshot]</span> fires on playback with the music ducked. Dialogue lines keep the [SPEAKER] format.</div>
              <textarea ref={scriptTextareaRef} value={scriptText} onChange={(e) => { setScriptText(e.target.value); clipsCacheRef.current = { key: "", clips: [] }; }}
                style={{ flex: 1, minHeight: "220px", background: "#12151E", border: "1px solid #23293D", borderRadius: "8px", padding: "14px", color: "#F3F4F6", fontFamily: "monospace", fontSize: "13px" }} />
            </>
          )}
          {activeTab === "storyboard" && (
            <div style={{ flex: 1, background: "#12151E", border: "1px solid #23293D", borderRadius: "8px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px", overflowY: "auto" }}>
              <div style={{ fontSize: "13px", color: "#9CA3AF" }}>Parsed {parsedScript.blocks.length} script scene(s), {parsedScript.dialogue.length} dialogue line(s) ready for Rhubarb lip-sync. “Open on stage” jumps to the matching built scene.</div>
              {parsedScript.blocks.map((block, i) => {
                const match = scenes.find((s) => block.heading.toLowerCase().includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(block.heading.replace(/^SCENE\s*\d*\s*:\s*/i, "").split(" - ")[0].trim().toLowerCase()));
                return (
                  <div key={i} style={{ border: "1px solid #23293D", borderRadius: "8px", padding: "10px 12px", background: "#181C28" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" }}>
                      <strong style={{ fontSize: "13px" }}>{block.heading}</strong>
                      <span style={{ fontSize: "11px", color: "#9CA3AF" }}>{block.dialogue.length} line(s)</span>
                    </div>
                    {block.dialogue[0] && <div style={{ fontSize: "12px", color: "#9CA3AF", marginTop: "4px", fontFamily: "monospace" }}>[{block.dialogue[0].speaker}] {block.dialogue[0].text}</div>}
                    {match && <button className="sitcom-icon-button" style={{ marginTop: "6px" }} onClick={() => setActiveSceneId(match.id)}>Open “{match.name}” on stage</button>}
                  </div>
                );
              })}
            </div>
          )}
          {activeTab === "builder" && (
            <div style={{ flex: 1, minHeight: 0, background: "#12151E", border: "1px solid #23293D", borderRadius: "8px", padding: "14px", overflowY: "auto" }}>
              {renderSceneBuilder()}
            </div>
          )}
            </main>
        <aside className="studio-right-rail" style={{ background: "#12151E", borderLeft: "1px solid #23293D", padding: "16px", overflowY: "auto" }}>
          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", marginBottom: "12px" }}>Production &amp; Export</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "20px" }}>
            <button className="studio-button" onClick={() => void handlePlayDialogue()} disabled={isGenerating}>{isGenerating ? "Generating Kokoro dialogue…" : isPlaying ? "Stop Playback" : "▶ Play Dialogue with Captions"}</button>
            <button className="studio-button" onClick={() => void handleGenerateOnly()} disabled={isGenerating}>{isGenerating ? "Generating…" : "Generate Dialogue Voices"}</button>
            <button className="studio-button studio-button-cyan" onClick={handleAutoExtractShorts}>🎬 Auto-Extract Shorts (9:16)</button>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>Each line is synthesized with its speaker&apos;s Kokoro voice and speed; pitch is applied as a playback pitch-shift. Captions highlight the speaker on the live stage.</div>
          </div>

          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", marginBottom: "10px" }}>🎬 Render 1080p MP4 + Anti-Theft Shield</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "18px", background: "#181C28", border: "1px solid #23293D", borderRadius: "8px", padding: "10px" }}>
            <label className="sitcom-field-label">Render Mode
              <select className="sitcom-select" value={renderMode} aria-label="Render Mode"
                onChange={(e) => { renderModeExplicitRef.current = true; setRenderMode(normalizeRenderModeValue(e.target.value)); addLog(e.target.value === "google-ai-motion" ? "Render Mode: Google AI Motion (Gemini Omni / Veo 3.1) — generated scene clips chained with teen Kokoro voices and subtitles (2D fallback on quota/offline)." : "Render Mode: Local 2D Studio (Fast 2D Stage) — clean local Remotion stage."); }}>
                <option value="fast-2d">Local 2D Studio (Fast 2D Stage)</option>
                <option value="google-ai-motion">Google AI Motion (Gemini Omni / Veo 3.1)</option>
              </select>
            </label>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>
              {renderMode === "google-ai-motion"
                ? "One AI clip per scene (cast portraits/sprites as character references), stitched with the younger teen voices at 1.15× tempo / +2 semitones and clean lower-third subtitles — no badge on the picture. Quota, offline or unconfigured credentials fall back to the clean 2D stage automatically."
                : "The clean local stage: equally proportioned 58%-height cast that never overlaps, corner flood-fill sprite cutouts, no debug pill overlay."}
            </div>
            <label className="sitcom-field-label">Episode title (YouTube + MP4 metadata)
              <input className="sitcom-input" value={episodeTitle} maxLength={120} placeholder={scriptTitle || "THE GOOD SIDE — New Hope Episode"}
                onChange={(e) => setEpisodeTitle(e.target.value)} />
            </label>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>Clean TV frame: no watermark badge is drawn on the picture (copyright lives in MP4 metadata only).</div>
            <label className="sitcom-field-label">Copyright holder / artist
              <input className="sitcom-input" value={copyrightHolder} maxLength={80}
                onChange={(e) => setCopyrightHolder(e.target.value)} />
            </label>
            <button type="button" className="studio-button big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} disabled={isRendering || isGenerating} onClick={() => void handleRenderEpisode()}>
              {isRendering && !exportingShort ? "Rendering 1080p MP4…" : `🎬 Render 1080p MP4 (${currentFormat.width}×${currentFormat.height})`}
            </button>
            <button type="button" className="studio-button studio-button-cyan big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} disabled={isRendering || isGenerating || exportingShort}
              title="Automatically extracts the highest-punchline 25–40s segment, renders a vertical 1080×1920 MP4 with bold centered captions, then opens the Windows Save dialog"
              onClick={() => void handleExportBestShort()}>
              {exportingShort ? "📱 Rendering Best 30s Short…" : "📱 Export Best 30s Short (9:16)"}
            </button>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>
              One click finds the punchiest 20–45s beat (target 30s — shoulder debates, news zingers and rapid back-and-forths win), renders it vertical 1080×1920 with bold centered sitcom captions and the ducked music bed + stingers, then opens the Windows Save dialog for the finished MP4.
            </div>
            {shortResult && (
              <div style={{ background: "#0D1F16", border: "1px solid #166534", borderRadius: "8px", padding: "10px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "11px" }}>
                <strong>📱 Best 30s Short ready — {shortResult.width}×{shortResult.height} (9:16)</strong>
                <span>{shortResult.durationSeconds}s · {shortResult.lines} line(s) · episode {shortResult.episodeId}{shortResult.shortClip ? ` · punchline score ${shortResult.shortClip.score}/100` : ""}</span>
                {shortResult.shortClip?.punchline && <span>“{shortResult.shortClip.punchline}”</span>}
                {renderedVideoPathOf(shortResult) && <span style={{ wordBreak: "break-all" }}><strong>Saved to:</strong> {renderedVideoPathOf(shortResult)}</span>}
                {savedShortPath && <span style={{ wordBreak: "break-all" }}><strong>Short saved to:</strong> {savedShortPath}</span>}
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <button type="button" className="sitcom-icon-button" disabled={isSavingVideo} onClick={() => void handleDownloadRenderMp4(shortResult, { short: true })}>{isSavingVideo ? "⬇ Saving…" : "⬇ Save Short (Windows Save As)"}</button>
                </div>
              </div>
            )}
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>
              Remotion animates the stage (backdrops, props, sprites, captions) while FFmpeg syncs the Kokoro dialogue, stamps copyright/artist/title/episode-ID metadata, and auto-generates the YouTube title, description, chapters and copyright notice next to the MP4. Rendering can take a few minutes — watch the audit log below.
            </div>
            {renderResult && (
              <div style={{ background: "#0D1F16", border: "1px solid #166534", borderRadius: "8px", padding: "10px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "11px" }}>
                <strong>✅ {renderResult.width}×{renderResult.height} MP4 ready</strong>
                <span>Episode {renderResult.episodeId} · {renderResult.durationSeconds}s · {renderResult.lines} Kokoro line(s) · {renderResult.renderModeUsed === "google-ai-motion" ? `Google AI Motion — ${renderResult.aiClips?.length ?? 0} scene clip(s) chained` : renderResult.renderMode === "google-ai-motion" ? `Fast 2D Stage (Google AI fallback: ${renderResult.aiFallbackReason || "unavailable"})` : "Fast 2D Stage"}</span>
                {renderResult.youtube?.title && <span><strong>YouTube:</strong> {renderResult.youtube.title}</span>}
                {renderedVideoPathOf(renderResult) && <span style={{ wordBreak: "break-all" }}><strong>Saved to:</strong> {renderedVideoPathOf(renderResult)}</span>}
                {savedVideoPath && <span style={{ wordBreak: "break-all" }}><strong>Downloaded MP4 saved to:</strong> {savedVideoPath}</span>}
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <button type="button" className="studio-button big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} disabled={isSavingVideo} onClick={() => void handleDownloadRenderMp4()}>{isSavingVideo ? "⬇ Saving MP4…" : "⬇ Download MP4"}</button>
                  {savedVideoPath && <button type="button" className="sitcom-icon-button" onClick={() => void handleOpenRenderFolder()}>📂 Open Folder</button>}
                  {renderedVideoPathOf(renderResult) && <button type="button" className="sitcom-icon-button" onClick={() => void handleOpenRenderFolder()}>📂 Open Video Folder</button>}
                </div>
                <span style={{ color: "#9CA3AF" }}>Title, description, chapters, tags, subtitles, thumbnail and render receipt are saved in the same folder as the video.</span>
              </div>
            )}
          </div>
          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", marginBottom: "10px" }}>🖼️ Auto-Thumbnail (1280×720)</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "18px", background: "#181C28", border: "1px solid #23293D", borderRadius: "8px", padding: "10px" }}>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>High-contrast YouTube thumbnail from the current scene backdrop, 2–3 expressive cast sprites (talking-wide art first when uploaded) and bold episode-title type — generated as a true 1280×720 PNG.</div>
            <button type="button" className="studio-button studio-button-cyan" disabled={isGeneratingThumbnail} onClick={() => void handleGenerateThumbnail()}>
              {isGeneratingThumbnail ? "🎨 Painting thumbnail…" : "🎨 Generate Thumbnail (1280×720)"}
            </button>
            {thumbnailResult && (
              <>
                <img src={thumbnailResult.imageUrl} alt={thumbnailResult.title || "Episode thumbnail preview"} style={{ width: "100%", borderRadius: "6px", border: "1px solid #23293D", display: "block" }} />
                <div style={{ fontSize: "11px", color: "#9CA3AF" }}>{thumbnailResult.width}×{thumbnailResult.height} · {thumbnailResult.fileName || "thumbnail.png"}{thumbnailResult.spriteCount ? ` · ${thumbnailResult.spriteCount} cast sprite(s)` : ""}</div>
                <button type="button" className="studio-button big-action-button" style={{ fontSize: "16px", fontWeight: 800 }} onClick={() => void handleSaveThumbnail()}>💾 Save Thumbnail</button>
              </>
            )}
          </div>
          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", marginBottom: "10px" }}>🔊 Comedy Soundboard &amp; Auto-Ducking Mixer</h3>
          <div className="sfx-panel">
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="studio-button studio-button-cyan" style={{ padding: "6px 12px", fontSize: "12px" }}
                onClick={musicPlaying ? stopMusicLoop : startMusicLoop}>
                {musicPlaying ? "⏹ Stop music bed" : "🎵 Play music bed"}
              </button>
              <span className={"health-badge " + (ducking ? "health-badge-amber" : "health-badge-green")}>{ducking ? "🎚️ Music ducked" : "Music full"}</span>
              <button type="button" className={"sitcom-chip" + (mixer.autoDuck ? " expression-selected" : "")}
                onClick={() => setMixer({ ...mixer, autoDuck: !mixer.autoDuck })}>
                Auto-duck {mixer.autoDuck ? "ON" : "OFF"}
              </button>
            </div>
            {sliderField("Music volume", Math.round(mixer.musicVolume * 100), 0, 100, 1, (v) => setMixer({ ...mixer, musicVolume: v / 100 }), (v) => `${v}%`)}
            {sliderField("SFX volume", Math.round(mixer.sfxVolume * 100), 0, 100, 1, (v) => setMixer({ ...mixer, sfxVolume: v / 100 }), (v) => `${v}%`)}
            {sliderField("Dialogue volume", Math.round(mixer.dialogVolume * 100), 0, 100, 1, (v) => setMixer({ ...mixer, dialogVolume: v / 100 }), (v) => `${v}%`)}
            {sliderField("Duck amount (music drop under dialogue/SFX)", Math.round(mixer.duckAmount * 100), 0, 95, 1, (v) => setMixer({ ...mixer, duckAmount: v / 100 }), (v) => `${v}%`)}
            <div className="sfx-grid">
              {SFX_LIBRARY.map((sfx) => (
                <div key={sfx.key} className="sfx-item">
                  <span className="sfx-item-label">{sfx.icon} {sfx.label}</span>
                  <span style={{ display: "flex", gap: "4px" }}>
                    <button type="button" className="sitcom-icon-button" disabled={sfxBusyKey === sfx.key} onClick={() => void playSfx(sfx.key)}>{sfxBusyKey === sfx.key ? "…" : "▶ Preview"}</button>
                    <button type="button" className="sitcom-icon-button" onClick={() => insertSfxCue(sfx)}>Insert cue</button>
                  </span>
                </div>
              ))}
            </div>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>All nine cues are synthesized live with the Web Audio API (no files to license). “Insert cue” drops <span style={{ fontFamily: "monospace" }}>[SFX: …]</span> at the script cursor; playback fires it before the next line while the music bed ducks automatically.</div>
          </div>

          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", margin: "18px 0 10px" }}>🎬 YouTube Shorts Auto-Slicer</h3>
          <div className="shorts-panel">
            <button type="button" className="studio-button" style={{ width: "100%" }} onClick={handleAutoExtractShorts}>🎬 Auto-Extract Shorts from this episode</button>
            <button type="button" className="studio-button studio-button-cyan big-action-button" style={{ width: "100%", fontSize: "16px", fontWeight: 800 }} disabled={isRendering || exportingShort} onClick={() => void handleExportBestShort()}>{exportingShort ? "📱 Rendering Best 30s Short…" : "📱 Export Best 30s Short (9:16) — direct MP4"}</button>
            <div style={{ fontSize: "11px", color: "#9CA3AF" }}>Scans the full script for high-comedy exchanges — Gabriel-vs-Duke shoulder debates, New Hope Evening News headlines and rapid back-and-forths — and builds standalone 9:16 Shorts with titles, descriptions and hashtags. “Export Best 30s Short” skips the cards and renders the single punchiest ~30s vertical MP4 straight to the Windows Save dialog.</div>
            {extractedShorts.map((short) => (
              <div key={short.id} className="short-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "flex-start" }}>
                  <strong style={{ fontSize: "12px" }}>{short.title}</strong>
                  <span className="health-badge health-badge-amber" title="Comedy score">{short.score}/100</span>
                </div>
                <div style={{ fontSize: "11px", color: "#9CA3AF" }}>{short.description}</div>
                <div style={{ fontSize: "11px", color: "#38BDF8" }}>{short.hashtags}</div>
                <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                  <button type="button" className="sitcom-icon-button" onClick={() => loadShort(short)}>📱 Load 9:16 Short</button>
                  <button type="button" className="sitcom-icon-button" onClick={() => void handleDownloadThumbnail(short)}>🖼️ Export 16:9 Thumbnail</button>
                  <button type="button" className="sitcom-icon-button" onClick={() => void handleCopyShortPack(short)}>⧉ Copy Shorts pack</button>
                </div>
                <details>
                  <summary style={{ fontSize: "11px", color: "#9CA3AF", cursor: "pointer" }}>9:16 script preview</summary>
                  <pre className="short-script-preview">{short.scriptText}</pre>
                </details>
              </div>
            ))}
            {!extractedShorts.length && <div style={{ fontSize: "11px", color: "#9CA3AF" }}>No Shorts extracted yet for this episode — run the slicer after a shoulder debate or news segment lands well.</div>}
          </div>

          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", margin: "18px 0 10px" }}>📺 {activeShow?.name ?? "Show"} — Seasons S01–S20</h3>
          <div className="showrunner-panel">
            <label className="sitcom-field-label">✨ AI Showrunner — Season 1 selector (S01E01–S01E12)
              <select aria-label="Season 1 episode" className="sitcom-select" value={showrunnerEpisodeNumber}
                onChange={(e) => setShowrunnerEpisodeNumber(clamp(Math.round(Number(e.target.value) || 1), 1, 12))}>
                {seasonOneEpisodesForSelector.map((ep) => (
                  <option key={ep.episodeNumber} value={ep.episodeNumber}>
                    {ep.code} — {ep.title.replace(/^THE GOOD SIDE — /, "")}{plannedSeasonOneNumbers.has(ep.episodeNumber) ? " ✓ planned" : ""}
                  </option>
                ))}
              </select>
            </label>
            {showrunnerOutline && (
              <div style={{ fontSize: "11px", color: "#9CA3AF", margin: "6px 0", lineHeight: 1.5 }}>
                <strong style={{ color: "#F3F4F6" }}>{showrunnerOutline.code} “{showrunnerOutline.title}”</strong> — 6 min · {showrunnerOutline.sceneCount} locations (~{showrunnerOutline.secondsPerScene}s each)
                <div>{showrunnerOutline.logline}</div>
                <div style={{ color: "#38BDF8" }}>{showrunnerOutline.locationBeats.map((b) => b.name).join(" → ")}</div>
                <div>😇 {showrunnerOutline.shoulderDebate}</div>
                <div>🎙️ Tag: {showrunnerOutline.tag}</div>
              </div>
            )}
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button type="button" className="studio-button" onClick={() => loadSeasonOneEpisode(showrunnerEpisodeNumber)}>
                ▶ Load {showrunnerOutline?.code ?? "S01 episode"}
              </button>
              <button type="button" className="studio-button studio-button-cyan" onClick={planSeasonOneShowrunner}>
                ✨ Plan all 12
              </button>
            </div>
            <div style={{ fontSize: "11px", color: "#9CA3AF", margin: "6px 0 10px" }}>
              One click loads the picked episode (building it from its outline when missing) — 6-minute episodes across 6–8 sequential locations (woods &amp; campground, car interior, mall, arcade, church sanctuary, diner booth, porch…), each opening on a wide-establishing shot with a clean location card, cutting to two-shot and close-up per line. “Plan all 12” adds every missing S01 episode at once; your edits are never overwritten.
            </div>
            <label className="sitcom-field-label">Lifetime custom episode — your story prompt
              <textarea className="sitcom-input" rows={3} maxLength={4000} value={customEpisodePrompt}
                placeholder="Noah leaves Youth Group Sanctuary, circles the Church Parking Lot, replays the conversation in the moving car, detours to the coffee shop, then lands the honest version on the front porch…"
                onChange={(e) => setCustomEpisodePrompt(e.target.value)} />
            </label>
            <button type="button" className="studio-button" style={{ marginTop: "6px" }} onClick={buildCustomEpisodeFromPrompt}>
              ✨ Build custom 6-min episode from prompt
            </button>
            <div style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "6px" }}>
              Creates the next numbered episode in the active season as a full 6-minute, 6–8-location production following your beats — no folder setup, autosaved to that episode only. Works offline with the built-in director.
            </div>
          </div>
          <div className="season-vault-list">
            {Array.from({ length: MAX_SEASONS }, (_, i) => i + 1).map((season) => {
              const eps = episodesInSeason(activeShow, season);
              return (
                <div key={season} className="season-vault-season">
                  <button type="button" className="season-vault-header"
                    onClick={() => { setViewSeason(season); if (eps[0]) switchToEpisode(activeShow.id, eps[0].id); }}>
                    <span>{seasonLabel(season)}</span>
                    <span style={{ color: "#9CA3AF", fontWeight: 400 }}>{eps.length ? `${eps.length} episode(s)` : "empty — start this season ↓"}</span>
                  </button>
                  {eps.map((ep) => (
                    <div key={ep.id} className={"season-vault-episode" + (activeEpisodeRecord?.id === ep.id ? " active" : "")}
                      onClick={() => switchToEpisode(activeShow.id, ep.id)}>
                      <span>{episodeCode(ep)} · {ep.title}</span>
                      {activeEpisodeRecord?.id === ep.id && <span className="health-badge health-badge-green">Active</span>}
                    </div>
                  ))}
                  <button type="button" className="sitcom-icon-button" style={{ margin: "4px 8px 8px" }} onClick={() => createEpisodeInSeason(season)}>+ New episode in {seasonLabel(season)}</button>
                </div>
              );
            })}
          </div>
          <h3 style={{ fontSize: "12px", textTransform: "uppercase", color: "#9CA3AF", margin: "18px 0 8px" }}>AISupervisor Audit Log</h3>
          <div style={{ background: "#080A0F", border: "1px solid #23293D", borderRadius: "8px", padding: "10px", fontSize: "11px", color: "#34D399", fontFamily: "monospace", minHeight: "90px", maxHeight: "220px", overflowY: "auto" }}>
            {auditLogs.map((log, i) => <div key={i} style={{ marginBottom: "4px" }}>{log}</div>)}
          </div>
        </aside>
          </div>
        </section>
      )}

      {vaultOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", display: "flex", justifyContent: "flex-end", zIndex: 50 }}>
          <div style={{ width: "400px", background: "#12151E", borderLeft: "1px solid #23293D", padding: "24px", display: "flex", flexDirection: "column", gap: "16px", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ fontSize: "16px", margin: 0 }}>AI Brain Vault &amp; Settings</h2>
              <button className="studio-button" onClick={() => setVaultOpen(false)}>Close</button>
            </div>
            <div style={{ fontSize: "12px", color: "#9CA3AF" }}>
              Keys are saved in the studio&apos;s server-side vault and used by the AI Director (OpenRouter), Google AI Motion (Gemini key / Vertex project + token) without ever being shown in the browser. Blank fields keep the saved key.
            </div>
            <div>
              <label className="sitcom-field-label">OpenRouter key {vaultConfigured.openRouter && <span style={{ color: "#34D399" }}>· configured</span>}
                <input type="password" autoComplete="off" placeholder={vaultConfigured.openRouter ? "Saved in vault — type to replace" : "sk-or-…"}
                  style={inputStyle} value={vaultInputs.openRouter}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, openRouter: e.target.value }))} />
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Google AI Studio key {vaultConfigured.gemini && <span style={{ color: "#34D399" }}>· configured</span>}
                <input type="password" autoComplete="off" placeholder={vaultConfigured.gemini ? "Saved in vault — type to replace" : "AIzaSy..."}
                  style={inputStyle} value={vaultInputs.gemini}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, gemini: e.target.value }))} />
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Vertex AI project ID {vaultConfigured.vertexProject && <span style={{ color: "#34D399" }}>· configured</span>}
                <input type="text" autoComplete="off" placeholder={vaultConfigured.vertexProject ? "Saved in vault — type to replace" : "e.g. my-project-123456"}
                  style={inputStyle} value={vaultInputs.vertexProject}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, vertexProject: e.target.value }))} />
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Vertex AI location {vaultConfigured.vertexLocation && <span style={{ color: "#34D399" }}>· {String(vaultConfigured.vertexLocation)}</span>}
                <input type="text" autoComplete="off" placeholder="us-central1"
                  style={inputStyle} value={vaultInputs.vertexLocation}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, vertexLocation: e.target.value }))} />
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Vertex AI access token (OAuth) {vaultConfigured.vertexAccessToken && <span style={{ color: "#34D399" }}>· configured</span>}
                <input type="password" autoComplete="off" placeholder={vaultConfigured.vertexAccessToken ? "Saved in vault — type to replace" : "ya29.… access token with aiplatform.user"}
                  style={inputStyle} value={vaultInputs.vertexAccessToken}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, vertexAccessToken: e.target.value }))} />
              </label>
              <div style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "4px" }}>With a project + token saved here, Google AI Motion renders scenes with Vertex Veo 3.1 (reference-to-video character consistency). Without them it uses Gemini Omni with the saved Gemini key above.</div>
            </div>
            <div>
              <label className="sitcom-field-label">Veo 3.1 model
                <select className="sitcom-select" value={vaultInputs.veoModel}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, veoModel: e.target.value }))}>
                  <option value="veo-3.1-generate-001">veo-3.1-generate-001 (best quality)</option>
                  <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001 (faster)</option>
                </select>
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Google AI video provider
                <select className="sitcom-select" value={vaultInputs.videoProvider}
                  onChange={(e) => setVaultInputs((p) => ({ ...p, videoProvider: e.target.value }))}>
                  <option value="auto">Auto — Vertex Veo 3.1 when configured, else Gemini Omni</option>
                  <option value="vertex">Vertex AI Veo 3.1 only</option>
                  <option value="gemini-omni">Gemini Omni (gemini-omni-1.2-flash) only</option>
                </select>
              </label>
            </div>
            <div>
              <label className="sitcom-field-label">Local Ollama URL
                <input type="text" style={inputStyle} value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)} />
              </label>
              <div style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "4px" }}>Localhost only. Leave the model blank to auto-pick an installed Ollama model.</div>
            </div>
            <div>
              <label className="sitcom-field-label">Ollama model (optional override)
                <input type="text" style={inputStyle} value={ollamaModel} placeholder="auto-detect (e.g. llama3.2:3b)"
                  onChange={(e) => setOllamaModel(e.target.value)} />
              </label>
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <button className="studio-button" onClick={() => void saveVaultKeys()}>Save keys to Vault</button>
              <button className="studio-button studio-button-cyan" onClick={() => void checkVault()}>Check providers</button>
            </div>
            <div style={{ fontSize: "12px", color: "#34D399" }}>Kokoro TTS: Ready | Rhubarb Lip-Sync: Ready | Ollama: {ollamaUrl}</div>
          </div>
        </div>
      )}
    </div>
  );
}
