import {useEffect, useState} from 'react';
import {AbsoluteFill, Img, OffthreadVideo, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {blinkAmount, fallbackLip, lipAmplitudeAt, visemeForLip} from '../lib/lip-envelope.mjs';
import {keySpritePixels} from '../lib/sprite-key.mjs';
import {composeWorld, seedRand} from '../lib/sitcom-world.mjs';
import {conversationFacing, deriveStageAction, eyeLineToward, facingToward, flipScaleAt, hasSpriteArt, mouthSpriteForMember, SITTING_SEATING} from '../lib/sitcom-action.mjs';

// Sitcom Studio 2.0 render composition (THE GOOD SIDE) — animated-TV overhaul.
//
// Google AI Motion segments (segment.videoUrl, generated per scene by
// src/lib/veo-video.mjs and normalized to the segment span by FFmpeg) play
// full-bleed via OffthreadVideo, chained segment-by-segment through this
// same composition — the title below still burns in on top, and the
// teen-tuned Kokoro track is muxed underneath. The frame is a clean TV
// frame: no watermark badge is ever drawn on the picture, and the bottom
// subtitle strip is HIDDEN by default (props.showSubtitles === true only).
//
// Full-body characters (every figure exactly 58% of frame height, evenly
// de-overlapped so neighbours never intersect, identified only by their
// look and the live subtitles — no labels or debug pills ride on the
// stage) walk in across the stage with stride bobbing, flip to face the
// active speaker, and squash-and-stretch while speaking. UPLOADED SPRITES
// ALWAYS WIN: whenever a cast member has uploaded character art in project
// state (spriteUrl or either talking-mouth slot), that original PNG is what
// renders on stage — edge-keyed clean at load (pure near-white / chroma-green
// backdrops flood-filled away in src/lib/sprite-key.mjs, frame held with
// delayRender until the cut-out is ready) so no white rectangle or green
// screen ever reaches the stage. The thick-ink cel-shaded vector rig
// (FullBodyArt) is only the fallback for members with NO uploaded art; it
// never replaces an uploaded sprite. Sprites are normalized to the same
// figure height (waist-up busts capped to the waist-up fraction above only
// the rig's clipped lower legs, never drawn with a fixed-percentage overlay
// mouth/eye), and every figure stands on a soft ground
// contact shadow that stays planted while the body bobs above it. Cast
// members walk on, play their dialogue-beat body language (sitting in
// booths/pews/car seats, leaning, bending/kneeling to pick objects up,
// sipping coffee, eating, gesturing), track the active speaker with
// eye-lines/blinks/brows/multi-shape lip-sync, and walk off-stage when the
// next scene does not include them. Gabriel and Duke hover expressively
// on Noah's live shoulder point — and are hidden whenever Noah is not
// on stage. Only the cast present in the
// active scene segment is ever on stage, and the camera HARD-CUTS per
// dialogue beat on speaker changes (primeTimeShotForBeat below: Wide
// Establishing on the scene-opening beat → Medium Two-Shot speaker+partner
// → tight chest-up reverse/reaction Close-Up on the speaker, alternating —
// authored special shots like dramatic-zoom / gabriel-duke-split survive).
// Each new location opens on a clean establishing title/location
// card (segment.locationCard, ~2s) as a 6-minute episode moves through its
// 6–8 sequential ~45–60s scenes. Hero sets are rich layered illustrated backdrops (Gemini image
// when the render generated one, otherwise the layered SVG sets below). The
// bottom subtitle bar stays HIDDEN by default so the picture reads as a
// clean broadcast cartoon; it renders only when props.showSubtitles===true.
// Dialogue audio is muxed in afterwards by FFmpeg
// (see src/lib/sitcom-render.mjs), so this composition renders muted picture
// only. Props: {title, format, cast, scenes, segments, lines, episodeId,
// durationInFrames} (a legacy props.watermark, if sent, is ignored).

const INK = '#1F2430';
const clamped = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'};
// Widescreen default: the SitcomEpisode composition is 1920×1080 (16:9), so
// every episode preview/render lays the full cast across a wide set. The
// hand-drawn SVG sets below use a 800×450 viewBox — the same 16:9 ratio —
// and scale crisply (vector) to the 1920×1080 frame; painted scene plates
// (scene.backdropImageUrl) are true 1920×1080 rasters composited full-bleed.
const WIDESCREEN_WIDTH = 1920;
const WIDESCREEN_HEIGHT = 1080;
void WIDESCREEN_HEIGHT;

// --- Infinite procedural world --------------------------------------------
// Every non-hero location (campground, car interior, mall, arcade, church
// sanctuary, diner booth, porch, library, gym… and any place a script names
// that has never been drawn before) is composed here from the world spec in
// src/lib/sitcom-world.mjs: sky/wall gradient, floor, architecture motifs,
// furniture, sign and time-of-day lighting. The car interior gets a real
// scrolling road through the windshield, driven by the render frame.
function MotifArt({motif, world, frame = 0}) {
  const K = INK;
  const p = world.palette;
  const seed = world.seed || 1;
  const flicker = 0.85 + 0.15 * Math.sin(frame * 0.6 + seed);
  switch (motif) {
    case 'pines': return <g fill="#2F6B33" stroke={K} strokeWidth="4">{[40, 180, 330, 500, 650].map((x, i) => <g key={i}><polygon points={`${x},330 ${x + 55},150 ${x + 110},330`} /><rect x={x + 46} y="330" width="18" height="42" fill="#6B4A2F" /></g>)}</g>;
    case 'treesRow':
    case 'oakTree': return <g stroke={K} strokeWidth="4">{[90, 400, 700].map((x, i) => <g key={i}><rect x={x - 9} y="240" width="18" height="110" fill="#6B4A2F" /><circle cx={x} cy="200" r={58 - i * 6} fill="#3E7C43" /><circle cx={x - 34} cy="226" r="36" fill="#35753A" /></g>)}</g>;
    case 'tent': return <g stroke={K} strokeWidth="5"><polygon points="270,345 400,205 530,345" fill={p.accent} /><polygon points="365,345 400,275 435,345" fill="#7C2D12" /><line x1="270" y1="345" x2="530" y2="345" strokeWidth="6" /></g>;
    case 'campfire': return <g stroke={K} strokeWidth="4"><ellipse cx="400" cy="368" rx="74" ry="20" fill="#8A6642" /><path d="M372 362 Q400 296 428 362 Q414 372 400 360 Q386 372 372 362Z" fill="#F59E0B" opacity={flicker} /><path d="M386 360 Q400 322 414 360 Q406 368 400 358 Q394 368 386 360Z" fill="#EF4444" opacity={flicker} /></g>;
    case 'logSeats':
    case 'picnicTable': return <g stroke={K} strokeWidth="4" fill="#8A5A33">{motif === 'logSeats' ? <><rect x="150" y="348" width="170" height="26" rx="12" /><rect x="480" y="348" width="170" height="26" rx="12" /></> : <><rect x="250" y="322" width="300" height="18" /><rect x="280" y="346" width="18" height="52" /><rect x="502" y="346" width="18" height="52" /><rect x="240" y="364" width="320" height="14" /></>}</g>;
    case 'rocks': return <g fill="#9AA3B2" stroke={K} strokeWidth="4">{[120, 300, 560, 690].map((x, i) => <ellipse key={i} cx={x} cy={378 - (i % 2) * 14} rx={34 + i * 4} ry="20" />)}</g>;
    case 'toadstools': return <g stroke={K} strokeWidth="3"><path d="M150 372 Q162 338 174 372Z" fill="#EF4444" /><circle cx="162" cy="352" r="4" fill="#FFF7E6" /><path d="M640 380 Q650 352 660 380Z" fill="#F59E0B" /></g>;
    case 'cactus': return <g stroke="#2F6B33" strokeWidth="14" strokeLinecap="round" fill="none"><path d="M700 380 L700 240 M700 300 Q660 300 660 260 M700 320 Q740 320 740 280" /></g>;
    case 'counter': return <g stroke={K} strokeWidth="5"><rect x="180" y="290" width="440" height="70" fill="#8A5A33" /><rect x="160" y="274" width="480" height="22" fill="#A9713F" /><rect x="280" y="250" width="90" height="26" fill="#BFE3F2" /><circle cx="305" cy="266" r="9" fill="#F2C57C" /><circle cx="335" cy="266" r="9" fill="#E4572E" /></g>;
    case 'pastryCase': return <g stroke={K} strokeWidth="4"><rect x="500" y="246" width="130" height="34" fill="#BFE3F2" /><circle cx="532" cy="266" r="10" fill="#F2C57C" /><circle cx="565" cy="266" r="10" fill="#E4572E" /><circle cx="598" cy="266" r="10" fill="#F5C542" /></g>;
    case 'chalkMenu': return <g stroke={K} strokeWidth="5"><rect x="90" y="120" width="190" height="120" rx="8" fill="#2F5D46" /><g stroke="#FFF7E6" strokeWidth="4" strokeLinecap="round"><line x1="115" y1="150" x2="255" y2="150" /><line x1="115" y1="178" x2="230" y2="178" /><line x1="115" y1="206" x2="245" y2="206" /></g></g>;
    case 'pendantLamps': return <g stroke={K} strokeWidth="4">{[200, 400, 600].map((x) => <g key={x}><line x1={x} y1="0" x2={x} y2="52" /><polygon points={`${x - 32},52 ${x + 32},52 ${x + 16},96 ${x - 16},96`} fill="#F5C542" /><ellipse cx={x} cy="90" rx="52" ry="26" fill="#FFE9A8" opacity="0.5" /></g>)}</g>;
    case 'stringLights': return <g><path d="M0 44 Q400 104 800 40" fill="none" stroke={K} strokeWidth="4" />{[120, 260, 400, 540, 680].map((x, i) => <circle key={i} cx={x} cy={62 + (i % 2) * 14} r="11" fill="#FFE28A" stroke={K} strokeWidth="3" opacity={0.75 + 0.25 * Math.sin(frame * 0.08 + i)} />)}</g>;
    case 'boothSeats': return <g stroke={K} strokeWidth="5"><rect x="150" y="268" width="170" height="96" rx="18" fill={p.accent} /><rect x="480" y="268" width="170" height="96" rx="18" fill={p.accent} /><rect x="330" y="312" width="140" height="16" fill="#EDEDED" /><rect x="368" y="328" width="64" height="44" fill="#9AA3B2" /><ellipse cx="372" cy="308" rx="18" ry="7" fill="#FFF7E6" /><ellipse cx="428" cy="308" rx="18" ry="7" fill="#FFF7E6" /></g>;
    case 'jukebox': return <g stroke={K} strokeWidth="4"><path d="M690 360 L690 220 Q725 180 760 220 L760 360Z" fill="#C94F38" /><circle cx="725" cy="258" r="20" fill="#F5C542" opacity={0.6 + 0.3 * Math.sin(frame * 0.1)} /></g>;
    case 'windowBlinds': return <g stroke={K} strokeWidth="4"><rect x="60" y="110" width="150" height="130" fill="#BFE3F2" /><g stroke="#5D4630" strokeWidth="3">{[0, 1, 2, 3, 4].map((i) => <line key={i} x1="60" y1={132 + i * 22} x2="210" y2={132 + i * 22} />)}</g></g>;
    case 'lockers': return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3].map((i) => <g key={i}><rect x={70 + i * 60} y="180" width="52" height="170" fill={i % 2 ? '#2F7D8C' : '#B5533C'} /><rect x={82 + i * 60} y="196" width="28" height="36" fill="#D8E6EE" /></g>)}{[0, 1, 2, 3].map((i) => <g key={'b' + i}><rect x={500 + i * 60} y="180" width="52" height="170" fill={i % 2 ? '#B5533C' : '#2F7D8C'} /><rect x={512 + i * 60} y="196" width="28" height="36" fill="#D8E6EE" /></g>)}</g>;
    case 'classroomDoors': return <g stroke={K} strokeWidth="5"><rect x="340" y="170" width="60" height="150" fill="#8A5A33" /><rect x="415" y="170" width="60" height="150" fill="#8A5A33" /></g>;
    case 'bulletinBoard': return <g stroke={K} strokeWidth="4"><rect x="560" y="130" width="150" height="110" fill="#B98A58" /><rect x="576" y="146" width="34" height="28" fill="#F59E0B" /><rect x="622" y="146" width="34" height="28" fill="#38BDF8" /><rect x="576" y="186" width="34" height="28" fill="#F472B6" /><rect x="622" y="186" width="34" height="28" fill="#34D399" /></g>;
    case 'schoolBanner': return <g stroke={K} strokeWidth="4"><rect x="290" y="96" width="220" height="42" rx="8" fill="#C94F38" /><text x="400" y="124" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="20" fontWeight="800" fill="#FFF7E6">{world.signText.slice(0, 18)}</text></g>;
    case 'chalkboard': return <g stroke={K} strokeWidth="6"><rect x="210" y="80" width="380" height="180" fill="#2F5D46" /><text x="400" y="170" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="40" fontWeight="800" fill="#FFFFFF">ABC 123</text><g stroke="#FFF7E6" strokeWidth="4"><line x1="250" y1="205" x2="550" y2="205" /><line x1="250" y1="230" x2="470" y2="230" /></g></g>;
    case 'desks': return <g stroke={K} strokeWidth="4" fill="#C98A4B">{[0, 1, 2].map((i) => <polygon key={i} points={`${140 + i * 210},390 ${250 + i * 210},390 ${228 + i * 210},332 ${162 + i * 210},332`} />)}</g>;
    case 'wallClock': return <g stroke={K} strokeWidth="4"><circle cx="700" cy="110" r="30" fill="#FFFFFF" /><line x1="700" y1="110" x2="700" y2="90" /><line x1="700" y1="110" x2="714" y2="118" /></g>;
    case 'bookshelves':
    case 'bookshelf': return <g stroke={K} strokeWidth="4">{[70, 620].map((x) => <g key={x}><rect x={x} y="190" width="130" height="150" fill="#8A5A33" />{[0, 1, 2, 3].map((i) => <rect key={i} x={x + 12 + i * 28} y="210" width="20" height="52" fill={['#C94F38', '#38BDF8', '#F5C542', '#34D399'][i]} />)}</g>)}</g>;
    case 'pews': return <g stroke={K} strokeWidth="5" fill="#8A5A33">{[0, 1].map((row) => [0, 1].map((side) => <g key={`${row}-${side}`}><rect x={side ? 460 : 90} y={290 + row * 52} width="250" height="18" /><rect x={side ? 460 : 90} y={322 + row * 52} width="250" height="16" /></g>))}</g>;
    case 'stainedGlass': return <g stroke={K} strokeWidth="4">{[120, 400, 680].map((x, i) => <g key={i}><path d={`M${x - 42} 210 L${x - 42} 120 Q${x} 78 ${x + 42} 120 L${x + 42} 210Z`} fill={['#7FB2E5', '#F28B82', '#F5C542'][i]} opacity="0.85" /><line x1={x} y1="92" x2={x} y2="210" strokeWidth="3" /><line x1={x - 42} y1="155" x2={x + 42} y2="155" strokeWidth="3" /></g>)}</g>;
    case 'cross': return <g stroke={K} strokeWidth="6" strokeLinecap="round"><line x1="400" y1="205" x2="400" y2="275" /><line x1="372" y1="230" x2="428" y2="230" /></g>;
    case 'organPipes': return <g fill="#C9CFD6" stroke={K} strokeWidth="4">{[0, 1, 2, 3, 4].map((i) => <rect key={i} x={330 + i * 30} y={250 - Math.abs(i - 2) * -18} width="22" height={120 - Math.abs(i - 2) * 16} />)}</g>;
    case 'dashboard': return <g stroke={K} strokeWidth="5"><path d="M0 450 L0 360 Q400 310 800 360 L800 450Z" fill="#26303E" /><circle cx="400" cy="398" r="44" fill="none" strokeWidth="10" /><rect x="352" y="330" width="96" height="26" rx="8" fill="#F5C542" opacity="0.9" /><circle cx="250" cy="385" r="10" fill="#7FB2E5" /><circle cx="550" cy="385" r="10" fill="#EF4444" /></g>;
    case 'windshieldRoad': {
      const treeOff = (frame * 5) % 160;
      return <g><polygon points="0,360 800,360 800,450 0,450" fill="#3A3F4A" /><polygon points="360,360 440,360 520,450 280,450" fill="#4A505E" />{[0, 1, 2, 3].map((i) => <rect key={i} x={392} y={366 + i * 24 + ((frame * 2) % 24) * (i + 1) * 0.4} width="16" height={10 + i * 5} fill="#F5C542" />)}{[0, 1, 2, 3, 4].map((i) => <g key={'t' + i}><polygon points={`${((i * 190 - treeOff + 960) % 920) - 40},355 ${((i * 190 - treeOff + 960) % 920) - 8},290 ${((i * 190 - treeOff + 960) % 920) + 24},355`} fill="#2F6B33" /></g>)}<polygon points="0,360 800,360 800,330 0,330" fill="#79B667" opacity="0.85" /><rect x="0" y="330" width="800" height="0" fill={p.skyBot} opacity="0" /><g stroke={K} strokeWidth="3" opacity="0.6"><line x1="0" y1="330" x2="800" y2="330" /></g></g>;
    }
    case 'rearSeat': return <g stroke={K} strokeWidth="5"><rect x="90" y="300" width="620" height="90" rx="26" fill="#5B4632" /><rect x="130" y="322" width="150" height="52" rx="14" fill="#7A5A3E" /><rect x="330" y="322" width="150" height="52" rx="14" fill="#7A5A3E" /><rect x="530" y="322" width="150" height="52" rx="14" fill="#7A5A3E" /></g>;
    case 'hangingDice': return <g stroke={K} strokeWidth="3" transform={`rotate(${Math.sin(frame * 0.09) * 9} 400 0)`}><line x1="400" y1="0" x2="400" y2="44" /><rect x="376" y="44" width="48" height="48" rx="10" fill="#FFFFFF" transform="rotate(8 400 68)" /><circle cx="392" cy="60" r="5" fill="#EF4444" /><circle cx="410" cy="76" r="5" fill="#EF4444" /></g>;
    case 'houseFront': return <g stroke={K} strokeWidth="5"><rect x="220" y="200" width="360" height="150" fill={p.wall} /><polygon points="200,205 400,120 600,205" fill={p.accent} /><rect x="375" y="280" width="50" height="70" fill="#5B8DEF" /><rect x="260" y="240" width="60" height="55" fill="#BFE3F2" /><rect x="480" y="240" width="60" height="55" fill="#BFE3F2" /></g>;
    case 'porch': return <g stroke={K} strokeWidth="5"><rect x="200" y="190" width="400" height="16" fill="#8A5A33" /><line x1="230" y1="206" x2="230" y2="350" /><line x1="570" y1="206" x2="570" y2="350" /><polygon points="300,390 500,390 530,350 270,350" fill="#CFC4B0" /><rect x="250" y="318" width="60" height="34" rx="8" fill="#7A9B76" /><rect x="490" y="318" width="60" height="34" rx="8" fill="#7A9B76" /></g>;
    case 'mailbox': return <g stroke={K} strokeWidth="4"><rect x="120" y="300" width="64" height="44" rx="12" fill="#5B8DEF" /><rect x="146" y="344" width="12" height="44" fill="#8A5A33" /></g>;
    case 'pickupTruck': return <g stroke={K} strokeWidth="4"><rect x="560" y="316" width="170" height="38" rx="10" fill="#B91C1C" /><rect x="600" y="288" width="80" height="34" rx="10" fill="#D63A2F" /><circle cx="600" cy="356" r="17" fill="#23202B" /><circle cx="700" cy="356" r="17" fill="#23202B" /></g>;
    case 'storefronts': return <g stroke={K} strokeWidth="5">{[60, 300, 540].map((x, i) => <g key={i}><rect x={x} y="200" width="200" height="150" fill={['#F2C57C', '#BFE3F2', '#F6C79B'][i]} /><polygon points={`${x - 10},205 ${x + 210},205 ${x + 185},165 ${x + 15},165`} fill={['#7C5CBF', '#C94F38', '#2F7D8C'][i]} /><rect x={x + 24} y="240" width="64" height="110" fill="#7FB2E5" /><rect x={x + 110} y="240" width="64" height="64" fill="#FFF7E6" /></g>)}</g>;
    case 'skylight': return <g><polygon points="200,0 600,0 680,90 120,90" fill="#FFF3D6" opacity="0.75" stroke={K} strokeWidth="4" /><line x1="400" y1="0" x2="400" y2="90" stroke={K} strokeWidth="4" /></g>;
    case 'fountain': return <g stroke={K} strokeWidth="4"><ellipse cx="400" cy="372" rx="130" ry="28" fill="#7FB2E5" /><path d="M400 372 Q370 300 400 270 Q430 300 400 372" fill="none" stroke="#BFE3F2" strokeWidth="7" /><path d="M400 300 Q340 300 330 340 M400 300 Q460 300 470 340" fill="none" stroke="#BFE3F2" strokeWidth="6" /></g>;
    case 'mallBenches': return <g stroke={K} strokeWidth="4" fill="#7C5CBF"><rect x="180" y="336" width="150" height="16" rx="8" /><rect x="470" y="336" width="150" height="16" rx="8" /></g>;
    case 'kiosk': return <g stroke={K} strokeWidth="4"><rect x="350" y="300" width="100" height="60" fill="#F5C542" /><polygon points="340,302 460,302 440,268 360,268" fill="#C94F38" /></g>;
    case 'arcadeCabinets': return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3, 4].map((i) => <g key={i}><rect x={70 + i * 140} y={205 + (i % 2) * 14} width="96" height="150" rx="10" fill={['#7C3AED', '#DB2777', '#0891B2', '#EA580C', '#059669'][i]} /><rect x={86 + i * 140} y={222 + (i % 2) * 14} width="64" height="58" fill="#0F172A" /><rect x={86 + i * 140} y={232 + (i % 2) * 14} width="22" height="16" fill="#F472B6" /><circle cx={128 + i * 140} cy={312 + (i % 2) * 14} r="9" fill="#FDE68A" /></g>)}</g>;
    case 'neonSign': return <g><rect x="230" y="70" width="340" height="64" rx="16" fill="#171233" stroke={p.accent} strokeWidth="5" /><text x="400" y="112" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="30" fontWeight="900" fill={p.accent} letterSpacing="3">{world.signText.slice(0, 16)}</text></g>;
    case 'ticketCounter': return <g stroke={K} strokeWidth="4"><rect x="280" y="310" width="240" height="50" fill="#F5C542" /><circle cx="330" cy="335" r="12" fill="#EF4444" /><circle cx="400" cy="335" r="12" fill="#38BDF8" /><circle cx="470" cy="335" r="12" fill="#34D399" /></g>;
    case 'sofa': return <g stroke={K} strokeWidth="5" fill="#7A9B76"><rect x="240" y="272" width="320" height="78" rx="24" /><rect x="220" y="288" width="64" height="62" rx="18" /><rect x="516" y="288" width="64" height="62" rx="18" /></g>;
    case 'tvWall': return <g stroke={K} strokeWidth="5"><rect x="600" y="130" width="150" height="95" fill="#1F2430" /><rect x="612" y="142" width="126" height="71" fill="#7FB2E5" /></g>;
    case 'rug': return <ellipse cx="400" cy="402" rx="250" ry="36" fill={p.accent} stroke={K} strokeWidth="4" opacity="0.9" />;
    case 'floorLamp': return <g stroke={K} strokeWidth="4"><line x1="120" y1="240" x2="120" y2="350" /><polygon points="92,242 148,242 134,198 106,198" fill="#F2D492" /></g>;
    case 'bed': return <g stroke={K} strokeWidth="5"><rect x="260" y="268" width="200" height="16" fill="#8A5A33" /><rect x="278" y="284" width="14" height="68" fill="#8A5A33" /><rect x="428" y="284" width="14" height="68" fill="#8A5A33" /><rect x="272" y="230" width="176" height="42" rx="14" fill="#F5EFE0" /><rect x="262" y="262" width="196" height="58" fill="#C94F38" /></g>;
    case 'windowCurtains': return <g stroke={K} strokeWidth="5"><rect x="60" y="70" width="180" height="190" fill="#7FB2E5" /><path d="M60 70 Q82 160 70 260 L98 260 Q90 160 98 70Z" fill="#E4572E" /><path d="M240 70 Q218 160 230 260 L202 260 Q210 160 202 70Z" fill="#E4572E" /></g>;
    case 'deskLamp': return <g stroke={K} strokeWidth="4"><path d="M520 330 L520 270" /><path d="M520 270 L492 286" /><circle cx="484" cy="290" r="12" fill="#FFD75E" /></g>;
    case 'posters': return <g stroke={K} strokeWidth="4"><rect x="330" y="80" width="110" height="86" fill="#FFF7E6" /><circle cx="385" cy="116" r="20" fill="#F59E0B" /><rect x="470" y="92" width="90" height="70" fill="#BFE3F2" /></g>;
    case 'cabinets': return <g stroke={K} strokeWidth="5" fill="#8A5A33"><rect x="60" y="80" width="180" height="120" /><rect x="560" y="80" width="180" height="120" /><rect x="40" y="262" width="720" height="88" fill="#A9713F" /></g>;
    case 'kitchenWindow': return <g stroke={K} strokeWidth="5"><rect x="310" y="70" width="180" height="140" fill="#BFE3F2" /><line x1="400" y1="70" x2="400" y2="210" /></g>;
    case 'islandCounter': return <g stroke={K} strokeWidth="5"><ellipse cx="400" cy="396" rx="180" ry="30" fill="#7C4A21" /></g>;
    case 'newsScreen': return <g stroke="#4EA8FF" strokeWidth="5"><rect x="196" y="56" width="408" height="196" rx="16" fill="#1D3A75" /><text x="400" y="150" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="30" fontWeight="800" fill="#FFFFFF">NEW HOPE</text><text x="400" y="200" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="20" fontWeight="800" fill="#F5C542" letterSpacing="4">EVENING NEWS</text></g>;
    case 'newsDesk': return <g stroke={K} strokeWidth="6"><polygon points="224,340 576,340 646,432 154,432" fill="#274B8F" /><rect x="224" y="340" width="352" height="16" fill="#F5C542" /></g>;
    case 'studioLights': return <g stroke={K} strokeWidth="4"><line x1="96" y1="330" x2="118" y2="268" /><polygon points="96,268 140,268 128,238 108,238" fill="#F5C542" /><line x1="704" y1="330" x2="682" y2="268" /><polygon points="660,268 704,268 692,238 672,238" fill="#F5C542" /></g>;
    case 'buildingsRow': return <g stroke={K} strokeWidth="5">{[20, 180, 340, 500, 650].map((x, i) => <g key={i}><rect x={x} y={150 + (i % 2) * 30} width="110" height="190" fill={['#5B6B82', '#46536B', '#6B7A90', '#3F4E68', '#5B6B82'][i]} />{[0, 1, 2].map((j) => <rect key={j} x={x + 16 + j * 30} y={180 + (i % 2) * 30} width="16" height="22" fill="#FCE8A6" />)}</g>)}</g>;
    case 'trafficLight': return <g stroke={K} strokeWidth="4"><rect x="726" y="180" width="34" height="92" rx="12" fill="#23202B" /><circle cx="743" cy="204" r="11" fill="#EF4444" /><circle cx="743" cy="232" r="11" fill="#F5C542" /><circle cx="743" cy="260" r="11" fill="#22C55E" opacity={0.55 + 0.45 * Math.abs(Math.sin(frame * 0.05))} /></g>;
    case 'road': return <g><polygon points="0,450 800,450 800,356 0,356" fill="#343945" />{[0, 1, 2, 3, 4].map((i) => <rect key={i} x={40 + ((i * 160 + frame * 3) % 800)} y="396" width="64" height="9" fill="#F5C542" />)}</g>;
    case 'housesRow': return <g stroke={K} strokeWidth="5">{[50, 300, 550].map((x, i) => <g key={i}><rect x={x} y="220" width="170" height="120" fill={['#F6C79B', '#BFE3F2', '#F2C57C'][i]} /><polygon points={`${x - 12},225 ${x + 85},165 ${x + 182},225`} fill="#C94F38" /></g>)}</g>;
    case 'mountains': return <g stroke={K} strokeWidth="5"><polygon points="0,340 180,150 360,340" fill="#7A86A3" /><polygon points="300,340 520,110 740,340" fill="#5E6B8C" /><polygon points="480,150 520,110 560,150 535,142 520,158 505,142" fill="#FFFFFF" /></g>;
    case 'windingRoad': return <g><path d="M400 450 Q340 380 430 340 Q520 300 400 330" fill="none" stroke="#3A3F4A" strokeWidth="34" /><path d="M400 445 Q345 382 428 342" fill="none" stroke="#F5C542" strokeWidth="5" strokeDasharray="14 18" strokeDashoffset={-(frame * 2) % 32} /></g>;
    case 'oceanBand': return <g><rect y="250" width="800" height="90" fill="#2E9DB4" stroke={K} strokeWidth="4" /><path d="M0 290 Q100 272 200 290 T400 290 T600 290 T800 290" stroke="#BDEFF7" strokeWidth="7" fill="none" /></g>;
    case 'waterBand': return <g><rect y="260" width="800" height="80" fill="#2E9DB4" stroke={K} strokeWidth="4" /><path d="M0 300 Q120 282 240 300 T480 300 T720 300" stroke="#BDEFF7" strokeWidth="6" fill="none" /></g>;
    case 'boardwalk': return <g stroke={K} strokeWidth="4">{[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={i * 136} y="342" width="120" height="26" fill="#A9713F" />)}</g>;
    case 'beachUmbrella': return <g stroke={K} strokeWidth="4"><line x1="180" y1="360" x2="220" y2="280" /><polygon points="110,292 330,292 220,232" fill="#EF4444" /></g>;
    case 'palm': return <g stroke="#3E7C43" strokeWidth="10" fill="none"><path d="M660 360 Q640 250 680 190" /><path d="M680 190 Q610 150 560 180" /><path d="M680 190 Q690 120 640 105" /></g>;
    case 'gazebo': return <g stroke={K} strokeWidth="5"><ellipse cx="400" cy="252" rx="104" ry="24" fill="#C94F38" /><polygon points="320,252 400,196 480,252" fill="#5B8DEF" /><line x1="336" y1="252" x2="336" y2="314" /><line x1="400" y1="252" x2="400" y2="314" /><line x1="464" y1="252" x2="464" y2="314" /></g>;
    case 'churchSteeple': return <g stroke={K} strokeWidth="5"><rect x="58" y="210" width="120" height="106" fill="#FFF7E6" /><rect x="100" y="150" width="36" height="66" fill="#FFF7E6" /><polygon points="92,152 118,104 144,152" fill="#C94F38" /></g>;
    case 'benches': return <g fill="#8A5A33" stroke={K} strokeWidth="4"><rect x="248" y="322" width="96" height="12" /><rect x="456" y="322" width="96" height="12" /></g>;
    case 'barn': return <g stroke={K} strokeWidth="5"><rect x="300" y="220" width="200" height="130" fill="#C94F38" /><polygon points="285,225 400,150 515,225" fill="#8A5A33" /><rect x="370" y="280" width="60" height="70" fill="#7C2D12" /></g>;
    case 'fenceLines': return <g stroke={K} strokeWidth="5"><line x1="0" y1="320" x2="800" y2="320" />{[60, 220, 380, 540, 700].map((x) => <line key={x} x1={x} y1="300" x2={x} y2="350" />)}</g>;
    case 'hayBales': return <g fill="#E9C46A" stroke={K} strokeWidth="4">{[150, 420, 650].map((x, i) => <circle key={i} cx={x} cy={366 - (i % 2) * 12} r="34" />)}</g>;
    case 'windmill': return <g stroke={K} strokeWidth="4"><line x1="700" y1="350" x2="700" y2="200" /><g transform={`rotate(${frame * 0.4} 700 185)`}>{[0, 90, 180, 270].map((a) => <polygon key={a} points="700,185 716,150 700,138" transform={`rotate(${a} 700 185)`} fill="#C9CFD6" />)}</g></g>;
    case 'bleachers': return <g stroke={K} strokeWidth="4" fill="#9AA5B5">{[0, 1, 2].map((i) => <rect key={i} x={80 + i * 30} y={300 - i * 34} width="640" height="20" />)}</g>;
    case 'scoreboard': return <g stroke={K} strokeWidth="5"><rect x="300" y="70" width="200" height="80" rx="10" fill="#23202B" /><text x="400" y="112" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="24" fontWeight="800" fill="#F5C542">HOME 12</text><text x="400" y="138" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="16" fill="#FFFFFF">NEW HOPE</text></g>;
    case 'hoops': return <g stroke={K} strokeWidth="4"><rect x="368" y="150" width="64" height="44" fill="#FFF7E6" /><ellipse cx="400" cy="205" rx="22" ry="8" fill="none" stroke="#E4572E" strokeWidth="5" /></g>;
    case 'courtLines': return <g><ellipse cx="400" cy="390" rx="180" ry="34" fill="none" stroke="#FFFFFF" strokeWidth="5" opacity="0.8" /></g>;
    case 'stageCurtain': return <g fill="#8B1E3F" stroke={K} strokeWidth="4"><path d="M0 0 L170 0 Q120 220 170 450 L0 450Z" /><path d="M800 0 L630 0 Q680 220 630 450 L800 450Z" /><path d="M0 0 Q400 90 800 0 L800 46 Q400 130 0 46Z" fill="#A4133C" /></g>;
    case 'spotlight': return <g><polygon points="400,0 250,450 550,450" fill="#FFF3B0" opacity="0.20" /><ellipse cx="400" cy="430" rx="150" ry="24" fill="#FFF3B0" opacity="0.25" /></g>;
    case 'footlights': return <g>{[0, 1, 2, 3, 4, 5, 6].map((i) => <circle key={i} cx={90 + i * 105} cy="428" r="10" fill="#FFE28A" stroke={K} strokeWidth="3" opacity={0.7 + 0.3 * Math.sin(frame * 0.15 + i * 1.7)} />)}</g>;
    case 'stageEdge': return <g stroke={K} strokeWidth="5"><rect x="60" y="380" width="680" height="26" fill="#6B4A2F" /></g>;
    case 'garageDoor': return <g stroke={K} strokeWidth="6"><rect x="90" y="90" width="300" height="250" fill="#AAB4C0" />{[0, 1, 2, 3].map((i) => <line key={i} x1="90" y1={150 + i * 48} x2="390" y2={150 + i * 48} />)}</g>;
    case 'toolWall': return <g stroke={K} strokeWidth="4"><rect x="470" y="90" width="240" height="150" fill="#B08968" /><rect x="500" y="120" width="14" height="60" fill="#5D4630" /><circle cx="620" cy="140" r="18" fill="#5D4630" /><rect x="665" y="120" width="14" height="65" fill="#5D4630" /></g>;
    case 'workbench': return <g stroke={K} strokeWidth="5"><rect x="470" y="280" width="240" height="16" fill="#8A6642" /><rect x="485" y="296" width="210" height="52" fill="#7C4A21" /></g>;
    case 'officeWindows': return <g stroke={K} strokeWidth="5"><rect x="90" y="60" width="260" height="190" fill="#BFE3F2" /><rect x="450" y="60" width="260" height="190" fill="#BFE3F2" /></g>;
    case 'cubicles': return <g fill="#5B6B82" stroke={K} strokeWidth="4"><rect x="120" y="150" width="50" height="100" /><rect x="190" y="120" width="60" height="130" /><rect x="490" y="140" width="55" height="110" /><rect x="570" y="110" width="65" height="140" /></g>;
    case 'deskLamps': return <g stroke={K} strokeWidth="4"><line x1="180" y1="300" x2="180" y2="262" /><polygon points="164,264 196,264 188,242 172,242" fill="#F5C542" /><line x1="600" y1="300" x2="600" y2="262" /><polygon points="584,264 616,264 608,242 592,242" fill="#F5C542" /></g>;
    case 'saloonFront': return <g stroke={K} strokeWidth="5"><rect x="90" y="170" width="220" height="170" fill="#A9713F" /><text x="200" y="158" textAnchor="middle" fontFamily="Georgia, serif" fontSize="28" fontWeight="700" fill="#FBE3B8">SALOON</text></g>;
    case 'hotelFront': return <g stroke={K} strokeWidth="5"><rect x="480" y="150" width="240" height="190" fill="#B98A58" /><text x="600" y="140" textAnchor="middle" fontFamily="Georgia, serif" fontSize="28" fontWeight="700" fill="#FBE3B8">HOTEL</text></g>;
    case 'wagonWheel': return <g stroke="#6B4A2F" strokeWidth="6" fill="none"><circle cx="400" cy="365" r="38" /><line x1="400" y1="327" x2="400" y2="403" /><line x1="362" y1="365" x2="438" y2="365" /></g>;
    case 'windows': return <g stroke={K} strokeWidth="5"><rect x="90" y="110" width="170" height="150" fill="#BFE3F2" /><rect x="540" y="110" width="170" height="150" fill="#BFE3F2" /><line x1="175" y1="110" x2="175" y2="260" strokeWidth="4" /><line x1="625" y1="110" x2="625" y2="260" strokeWidth="4" /></g>;
    case 'doorway': return <g stroke={K} strokeWidth="5"><rect x="355" y="180" width="90" height="170" fill="#8A5A33" /><circle cx="428" cy="268" r="7" fill="#F5C542" /></g>;
    case 'signBoard': return <g stroke={K} strokeWidth="4"><rect x="270" y="105" width="260" height="58" rx="10" fill="#8A5A33" /><text x="400" y="144" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="22" fontWeight="800" fill="#FFF7E6">{world.signText.slice(0, 22)}</text></g>;
    case 'stairs': return <g stroke={K} strokeWidth="4" fill="#B08968">{[0, 1, 2, 3].map((i) => <rect key={i} x={560 - i * 26} y={372 - i * 24} width={190 + i * 26} height="20" />)}</g>;
    default: return <g>{[0, 1, 2].map((i) => <circle key={i} cx={180 + i * 220 + seedRand(seed, i) * 40} cy="120" r="10" fill={p.accent} opacity="0.7" />)}</g>;
  }
}

function ProceduralBackdrop({scene, preset, name, frame = 0}) {
  const world = scene?.world && scene.world.archetype ? {...composeWorld(scene), ...scene.world} : composeWorld(scene ?? {name, backdropPreset: preset});
  const p = world.palette;
  const gid = `proc-${world.archetype}-${world.seed}`;
  const tod = world.timeOfDay || scene?.timeOfDay || 'day';
  return (
    <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={p.skyTop} /><stop offset="1" stopColor={p.skyBot} /></linearGradient></defs>
      <rect width="800" height="450" fill={`url(#${gid})`} />
      {!world.indoor && <><circle cx="690" cy="68" r="32" fill="#FFD75E" stroke={INK} strokeWidth="4" /><g fill="#FFFFFF" opacity="0.8"><ellipse cx="150" cy="70" rx="70" ry="20" /><ellipse cx="430" cy="52" rx="54" ry="16" /></g></>}
      <rect y="328" width="800" height="122" fill={p.floor} stroke={INK} strokeWidth="5" />
      {world.motifs.map((motif, i) => <MotifArt key={motif + i} motif={motif} world={world} frame={frame} />)}
      {world.indoor && world.motifs.includes('signBoard') && <MotifArt motif="signBoard" world={world} frame={frame} />}
      {(world.archetype === 'carInterior') && <><MotifArt motif="rearSeat" world={world} frame={frame} /><MotifArt motif="dashboard" world={world} frame={frame} /></>}
      {tod === 'sunset' && <rect width="800" height="450" fill="#FB923C" opacity="0.16" pointerEvents="none" />}
      {tod === 'night' && <><rect width="800" height="450" fill="#080C2A" opacity="0.34" pointerEvents="none" /><circle cx="200" cy="100" r="70" fill="#FFE9A8" opacity="0.22" /><circle cx="600" cy="100" r="70" fill="#FFE9A8" opacity="0.18" /></>}
      {tod === 'neon' && <><rect width="800" height="450" fill="#2B1055" opacity="0.28" pointerEvents="none" /><rect x="0" y="0" width="26" height="450" fill="#EC4899" opacity="0.35" /><rect x="774" y="0" width="26" height="450" fill="#22D3EE" opacity="0.3" /></>}
    </svg>
  );
}

const HERO_BACKDROPS = new Set(['bedroom', 'hallway', 'townSquare', 'school', 'youthRoom', 'coffeeShop', 'cafe', 'newsDesk', 'newsStudio', 'suburban', 'street', 'forest', 'park', 'beach', 'patio', 'office', 'kitchen', 'livingRoom', 'classroom', 'garage', 'mountainRoad', 'cutaway1849']);

function BackdropArt({preset, name, scene, frame = 0}) {
  const K = INK;
  const sky = (a, b, id) => (
    <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
      <rect width="800" height="450" fill={`url(#${id})`} />
    </svg>
  );
  // Infinite world: hero sets keep hand-drawn art; every other location —
  // and any novel place a script names — is composed procedurally.
  if (!HERO_BACKDROPS.has(preset)) return <ProceduralBackdrop scene={scene} preset={preset} name={name} frame={frame} />;
  switch (preset) {
    case 'bedroom': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <defs><linearGradient id="bed-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFE9C9" /><stop offset="1" stopColor="#F5C489" /></linearGradient>
      <radialGradient id="bed-glow"><stop offset="0" stopColor="#FFD98A" stopOpacity="0.85" /><stop offset="1" stopColor="#FFD98A" stopOpacity="0" /></radialGradient></defs>
      <rect width="800" height="450" fill="url(#bed-wall)" /><rect y="328" width="800" height="122" fill="#B08968" stroke={K} strokeWidth="5" />
      <g stroke="#8A6642" strokeWidth="3" opacity="0.55">{[0, 1, 2, 3, 4, 5].map((i) => <line key={i} x1={i * 150} y1="450" x2={i * 150 + 60} y2="328" />)}</g>
      <g stroke={K} strokeWidth="5"><rect x="52" y="64" width="196" height="204" rx="8" fill="#7FB2E5" /><line x1="150" y1="64" x2="150" y2="268" strokeWidth="4" /><line x1="52" y1="166" x2="248" y2="166" strokeWidth="4" /></g>
      <circle cx="196" cy="112" r="26" fill="#FFD75E" stroke={K} strokeWidth="4" /><polygon points="52,268 110,190 150,268" fill="#5F8F5E" opacity="0.8" /><polygon points="150,268 205,205 248,268" fill="#3E7C43" opacity="0.8" />
      <path d="M52 64 Q76 150 64 268 L96 268 Q88 150 96 64Z" fill="#E4572E" stroke={K} strokeWidth="4" /><path d="M248 64 Q224 150 236 268 L204 268 Q212 150 204 64Z" fill="#E4572E" stroke={K} strokeWidth="4" />
      <circle cx="150" cy="170" r="150" fill="url(#bed-glow)" />
      <g stroke={K} strokeWidth="4"><rect x="330" y="78" width="118" height="92" fill="#FFF7E6" /><rect x="472" y="92" width="92" height="72" fill="#BFE3F2" /></g>
      <circle cx="389" cy="116" r="20" fill="#F59E0B" stroke={K} strokeWidth="4" /><path d="M342 158 Q389 118 436 158" fill="none" stroke="#3E7C43" strokeWidth="8" />
      <g fill="#C94F38"><rect x="494" y="108" width="22" height="34" rx="4" /><rect x="522" y="100" width="22" height="42" rx="4" /></g>
      <path d="M0 44 Q400 104 800 40" fill="none" stroke={K} strokeWidth="4" />
      <g fill="#FFE28A" stroke={K} strokeWidth="3"><circle cx="120" cy="62" r="9" /><circle cx="300" cy="82" r="9" /><circle cx="500" cy="76" r="9" /><circle cx="680" cy="56" r="9" /></g>
      <g stroke={K} strokeWidth="5"><rect x="262" y="262" width="196" height="18" fill="#8A5A33" /><rect x="278" y="280" width="14" height="72" fill="#8A5A33" /><rect x="428" y="280" width="14" height="72" fill="#8A5A33" /></g>
      <rect x="330" y="240" width="64" height="24" rx="4" fill="#FFFFFF" stroke={K} strokeWidth="4" /><line x1="362" y1="242" x2="362" y2="262" stroke={K} strokeWidth="3" />
      <g stroke={K} strokeWidth="4"><path d="M470 262 L470 352" /><path d="M470 352 L440 352" /><circle cx="484" cy="240" r="10" fill="#FFD75E" /></g>
      <g stroke={K} strokeWidth="5"><rect x="548" y="196" width="210" height="104" rx="14" fill="#8A5A33" /><rect x="560" y="262" width="200" height="42" fill="#F5EFE0" /></g>
      <rect x="560" y="266" width="200" height="58" fill="#C94F38" stroke={K} strokeWidth="4" /><path d="M560 286 L760 286 M560 306 L760 306 M620 266 L620 324 M690 266 L690 324" stroke="#F2D492" strokeWidth="5" />
      <rect x="578" y="226" width="84" height="36" rx="12" fill="#FFFFFF" stroke={K} strokeWidth="4" />
      <ellipse cx="400" cy="406" rx="220" ry="34" fill="#C97B4A" stroke={K} strokeWidth="4" /><ellipse cx="400" cy="406" rx="140" ry="20" fill="none" stroke="#F2D492" strokeWidth="4" />
    </svg>);
    case 'hallway': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#E8D9B8" />
      <polygon points="0,0 800,0 640,120 160,120" fill="#D9C08A" stroke={K} strokeWidth="5" />
      <polygon points="160,120 640,120 640,330 160,330" fill="#F2E3BC" stroke={K} strokeWidth="5" />
      <polygon points="0,450 160,330 640,330 800,450" fill="#C9A86A" stroke={K} strokeWidth="5" />
      <polygon points="330,450 470,450 430,330 370,330" fill="#E4C98C" opacity="0.9" />
      <g stroke={K} strokeWidth="4"><rect x="20" y="90" width="130" height="240" fill="#B5533C" /><rect x="30" y="104" width="52" height="66" fill="#D97762" /><rect x="92" y="104" width="48" height="66" fill="#D97762" /><rect x="30" y="182" width="52" height="66" fill="#D97762" /><rect x="92" y="182" width="48" height="66" fill="#D97762" /></g>
      <g stroke={K} strokeWidth="4"><rect x="650" y="90" width="130" height="240" fill="#2F7D8C" /><rect x="660" y="104" width="48" height="66" fill="#4FA3B5" /><rect x="718" y="104" width="52" height="66" fill="#4FA3B5" /><rect x="660" y="182" width="48" height="66" fill="#4FA3B5" /><rect x="718" y="182" width="52" height="66" fill="#4FA3B5" /></g>
      <g stroke={K} strokeWidth="5"><rect x="300" y="150" width="76" height="180" fill="#8A5A33" /><rect x="424" y="150" width="76" height="180" fill="#8A5A33" /><rect x="322" y="172" width="32" height="44" fill="#BFE3F2" /><rect x="446" y="172" width="32" height="44" fill="#BFE3F2" /></g>
      <rect x="330" y="104" width="340" height="8" fill="#F5C542" opacity="0.85" /><rect x="360" y="112" width="80" height="10" fill="#FFF3D6" opacity="0.9" />
      <g stroke={K} strokeWidth="4"><rect x="540" y="140" width="86" height="110" fill="#FFF7E6" /><rect x="550" y="150" width="28" height="24" fill="#F59E0B" /><rect x="584" y="150" width="32" height="24" fill="#38BDF8" /><rect x="550" y="182" width="66" height="28" fill="#F472B6" /><circle cx="583" cy="232" r="12" fill="#34D399" /></g>
      <polygon points="160,120 260,120 230,330 160,330" fill="#BFE3F2" opacity="0.35" /><polygon points="540,120 640,120 640,330 570,330" fill="#BFE3F2" opacity="0.35" />
      <rect x="300" y="36" width="200" height="30" rx="6" fill="#C94F38" stroke={K} strokeWidth="4" /><text x="400" y="58" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="17" fontWeight="800" fill="#FFF7E6">NEW HOPE HIGH</text>
      <g fill="#FFD75E" stroke={K} strokeWidth="3"><ellipse cx="400" cy="84" rx="46" ry="12" /><ellipse cx="300" cy="140" rx="30" ry="8" /><ellipse cx="500" cy="140" rx="30" ry="8" /></g>
    </svg>);
    case 'townSquare': return (<div style={{position: 'absolute', inset: 0}}>{sky('#F6A96B', '#FFE9C4', 'sit-sky-ts')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <circle cx="400" cy="118" r="42" fill="#FFD75E" stroke={K} strokeWidth="5" opacity="0.95" />
      <g fill="#FFFFFF" opacity="0.85"><ellipse cx="140" cy="78" rx="80" ry="24" /><ellipse cx="660" cy="64" rx="90" ry="26" /></g>
      <rect y="300" width="800" height="150" fill="#7FB069" stroke={K} strokeWidth="5" />
      <polygon points="330,450 470,450 425,316 375,316" fill="#E8D8B0" stroke={K} strokeWidth="4" />
      <g stroke={K} strokeWidth="5"><rect x="64" y="210" width="130" height="106" fill="#FFF7E6" /><polygon points="52,214 129,138 206,214" fill="#5B6B82" /><rect x="108" y="150" width="42" height="66" fill="#FFF7E6" /><polygon points="100,152 129,108 158,152" fill="#C94F38" /><line x1="129" y1="92" x2="129" y2="112" strokeWidth="4" /><line x1="118" y1="100" x2="140" y2="100" strokeWidth="4" /></g>
      <g stroke={K} strokeWidth="5"><rect x="590" y="196" width="150" height="120" fill="#F2C57C" /><polygon points="578,200 665,144 752,200" fill="#C94F38" /><rect x="610" y="250" width="44" height="66" fill="#5B8DEF" /><rect x="678" y="250" width="44" height="66" fill="#5B8DEF" /></g>
      <g stroke={K} strokeWidth="5"><ellipse cx="400" cy="252" rx="104" ry="24" fill="#C94F38" /><polygon points="320,252 400,196 480,252" fill="#5B8DEF" /><line x1="336" y1="252" x2="336" y2="314" /><line x1="376" y1="252" x2="376" y2="314" /><line x1="424" y1="252" x2="424" y2="314" /><line x1="464" y1="252" x2="464" y2="314" /></g>
      <rect x="316" y="312" width="168" height="14" fill="#8A5A33" stroke={K} strokeWidth="4" />
      <g stroke={K} strokeWidth="5"><rect x="238" y="238" width="16" height="84" fill="#6B4A2F" /><circle cx="246" cy="206" r="52" fill="#3E7C43" /><rect x="548" y="230" width="16" height="92" fill="#6B4A2F" /><circle cx="556" cy="196" r="58" fill="#35753A" /></g>
      <g stroke={K} strokeWidth="4" fill="#8A5A33"><rect x="248" y="322" width="96" height="12" /><rect x="456" y="322" width="96" height="12" /></g>
      <g><rect x="60" y="356" width="160" height="26" rx="10" fill="#B5533C" stroke={K} strokeWidth="4" /><rect x="580" y="356" width="160" height="26" rx="10" fill="#2F7D8C" stroke={K} strokeWidth="4" />
      <circle cx="100" cy="350" r="9" fill="#F472B6" /><circle cx="140" cy="350" r="9" fill="#F5C542" /><circle cx="180" cy="350" r="9" fill="#EF4444" /><circle cx="620" cy="350" r="9" fill="#F472B6" /><circle cx="660" cy="350" r="9" fill="#F5C542" /><circle cx="700" cy="350" r="9" fill="#EF4444" /></g>
      </svg></div>);
    case 'school': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#AEE2F5" stroke={K} strokeWidth="6" /><rect y="330" width="800" height="120" fill="#7FB069" stroke={K} strokeWidth="6" />
      <g stroke={K} strokeWidth="6"><rect x="170" y="120" width="460" height="220" fill="#F2C57C" /><polygon points="150,125 400,45 650,125" fill="#C94F38" /></g>
      <rect x="280" y="80" width="240" height="52" rx="8" fill="#FFF7E6" stroke={K} strokeWidth="5" />
      <text x="400" y="114" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="24" fontWeight="800" fill={K}>NEW HOPE HIGH</text>
      <g stroke={K} strokeWidth="5"><rect x="360" y="230" width="80" height="110" fill="#5B8DEF" /><rect x="210" y="190" width="80" height="70" fill="#BFE3F2" /><rect x="510" y="190" width="80" height="70" fill="#BFE3F2" /></g>
      <polygon points="340,450 460,450 430,340 370,340" fill="#E8D8B0" stroke={K} strokeWidth="4" /></svg>);
    case 'youthRoom': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#FFE8C7" stroke={K} strokeWidth="6" /><rect y="330" width="800" height="120" fill="#B08968" stroke={K} strokeWidth="6" />
      <path d="M0 60 Q400 130 800 55" fill="none" stroke={K} strokeWidth="5" />
      <g fill="#FFD75E" stroke={K} strokeWidth="4"><circle cx="140" cy="82" r="12" /><circle cx="330" cy="98" r="12" /><circle cx="520" cy="96" r="12" /><circle cx="690" cy="76" r="12" /></g>
      <rect x="310" y="80" width="180" height="110" rx="10" fill="#FFFFFF" stroke={K} strokeWidth="6" />
      <text x="400" y="128" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="25" fontWeight="800" fill={K}>YOUTH GROUP</text>
      <g stroke={K} strokeWidth="5" fill="#7FB5A8"><rect x="120" y="280" width="280" height="70" rx="22" /><rect x="90" y="300" width="70" height="55" rx="18" /></g>
      <g stroke={K} strokeWidth="5" fill="#F2D492"><rect x="520" y="250" width="170" height="90" /><line x1="520" y1="295" x2="690" y2="295" /></g></svg>);
    case 'coffeeShop':
    case 'cafe': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <defs><linearGradient id="cof-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFF3DC" /><stop offset="1" stopColor="#F3D9AE" /></linearGradient></defs>
      <rect width="800" height="450" fill="url(#cof-wall)" /><rect y="332" width="800" height="118" fill="#A9713F" stroke={K} strokeWidth="5" />
      <g stroke="#8A5A33" strokeWidth="3" opacity="0.5">{[0, 1, 2, 3, 4, 5, 6].map((i) => <line key={i} x1={i * 130} y1="450" x2={i * 130 + 40} y2="332" />)}</g>
      <rect x="226" y="42" width="348" height="62" rx="12" fill="#8A5A33" stroke={K} strokeWidth="6" />
      <text x="400" y="84" textAnchor="middle" fontFamily="Georgia, serif" fontSize="36" fontWeight="800" fill="#FFF7E6">Grind Coffee</text>
      <g stroke={K} strokeWidth="5" fill="#2F5D46"><rect x="104" y="138" width="168" height="104" rx="8" /><rect x="528" y="138" width="168" height="104" rx="8" /></g>
      <g stroke="#FFF7E6" strokeWidth="5" strokeLinecap="round"><line x1="132" y1="166" x2="244" y2="166" /><line x1="132" y1="190" x2="220" y2="190" /><line x1="132" y1="214" x2="244" y2="214" /><line x1="556" y1="166" x2="668" y2="166" /><line x1="556" y1="190" x2="644" y2="190" /><line x1="556" y1="214" x2="668" y2="214" /></g>
      <g stroke={K} strokeWidth="4"><line x1="200" y1="0" x2="200" y2="52" /><polygon points="168,52 232,52 216,96 184,96" fill="#F5C542" /><line x1="400" y1="0" x2="400" y2="52" /><polygon points="368,52 432,52 416,96 384,96" fill="#F5C542" /><line x1="600" y1="0" x2="600" y2="52" /><polygon points="568,52 632,52 616,96 584,96" fill="#F5C542" /></g>
      <g fill="#FFE9A8" opacity="0.55"><ellipse cx="200" cy="88" rx="52" ry="26" /><ellipse cx="400" cy="88" rx="52" ry="26" /><ellipse cx="600" cy="88" rx="52" ry="26" /></g>
      <g stroke={K} strokeWidth="5"><rect x="170" y="282" width="460" height="62" fill="#7C4A21" /><rect x="150" y="268" width="500" height="20" fill="#A9713F" /></g>
      <g stroke={K} strokeWidth="4"><rect x="196" y="238" width="150" height="32" fill="#BFE3F2" /><circle cx="232" cy="258" r="11" fill="#F2C57C" /><circle cx="264" cy="258" r="11" fill="#E4572E" /><circle cx="296" cy="258" r="11" fill="#F5C542" /><rect x="452" y="240" width="52" height="30" fill="#EDEDED" /><rect x="462" y="228" width="32" height="14" fill="#334155" /></g>
      <g stroke={K} strokeWidth="4"><rect x="56" y="258" width="90" height="84" fill="#5D4630" /><rect x="68" y="270" width="18" height="30" fill="#C94F38" /><rect x="90" y="272" width="18" height="28" fill="#38BDF8" /><rect x="112" y="270" width="18" height="30" fill="#F5C542" /></g>
      <g stroke={K} strokeWidth="4"><rect x="656" y="258" width="90" height="84" fill="#5D4630" /><circle cx="686" cy="284" r="10" fill="#EDEDED" /><circle cx="716" cy="284" r="10" fill="#EDEDED" /><rect x="670" y="306" width="62" height="18" fill="#8A5A33" /></g>
      <ellipse cx="104" cy="392" rx="86" ry="24" fill="#5D4630" stroke={K} strokeWidth="4" /><ellipse cx="696" cy="392" rx="86" ry="24" fill="#5D4630" stroke={K} strokeWidth="4" />
      <g fill="#3E7C43" stroke={K} strokeWidth="3"><path d="M104 366 Q84 330 62 338 Q86 312 104 340 Q122 312 146 338 Q124 330 104 366Z" /></g>
    </svg>);
    case 'newsDesk':
    case 'newsStudio': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <defs><linearGradient id="news-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#16295E" /><stop offset="1" stopColor="#0B1730" /></linearGradient>
      <radialGradient id="news-glow"><stop offset="0" stopColor="#7FB2E5" stopOpacity="0.5" /><stop offset="1" stopColor="#7FB2E5" stopOpacity="0" /></radialGradient></defs>
      <rect width="800" height="450" fill="url(#news-bg)" />
      <polygon points="90,0 250,0 190,320 40,320" fill="#FFFFFF" opacity="0.07" /><polygon points="710,0 550,0 610,320 760,320" fill="#FFFFFF" opacity="0.07" />
      <g stroke="#4EA8FF" strokeWidth="5"><rect x="196" y="56" width="408" height="196" rx="16" fill="#1D3A75" /></g>
      <circle cx="400" cy="154" r="86" fill="url(#news-glow)" />
      <circle cx="400" cy="154" r="54" fill="none" stroke="#7FB2E5" strokeWidth="5" /><path d="M352 130 Q400 160 448 130 M352 178 Q400 148 448 178 M400 100 L400 208" fill="none" stroke="#7FB2E5" strokeWidth="4" />
      <text x="400" y="132" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="30" fontWeight="800" fill="#FFFFFF">NEW HOPE</text>
      <text x="400" y="222" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="21" fontWeight="800" fill="#F5C542" letterSpacing="4">EVENING NEWS</text>
      <g fill="#FFD75E" opacity="0.9"><rect x="60" y="120" width="14" height="180" rx="6" /><rect x="726" y="120" width="14" height="180" rx="6" /></g>
      <g stroke={K} strokeWidth="4"><line x1="96" y1="330" x2="118" y2="268" /><polygon points="96,268 140,268 128,238 108,238" fill="#F5C542" /><line x1="704" y1="330" x2="682" y2="268" /><polygon points="660,268 704,268 692,238 672,238" fill="#F5C542" /></g>
      <polygon points="224,340 576,340 646,432 154,432" fill="#274B8F" stroke={K} strokeWidth="6" />
      <rect x="224" y="340" width="352" height="16" fill="#F5C542" stroke={K} strokeWidth="4" />
      <polygon points="270,392 530,392 560,424 240,424" fill="#1D3A75" opacity="0.8" />
      <rect y="432" width="800" height="18" fill="#0B1730" />
    </svg>);
    case 'suburban': return (<div style={{position: 'absolute', inset: 0}}>{sky('#8FC7EE', '#FFE3B8', 'sit-sky-sub')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect y="320" width="800" height="130" fill="#79B667" stroke={K} strokeWidth="6" />
      <g stroke={K} strokeWidth="5"><rect x="60" y="200" width="150" height="120" fill="#F6C79B" /><polygon points="45,205 135,150 225,205" fill="#C94F38" /><rect x="300" y="230" width="16" height="100" fill="#8A5A33" /><ellipse cx="308" cy="195" rx="70" ry="55" fill="#3E7C43" /></g>
      <polygon points="0,360 800,360 800,450 0,450" fill="#3A3F4A" stroke={K} strokeWidth="4" /></svg></div>);
    case 'street': return (<div style={{position: 'absolute', inset: 0}}>{sky('#7FB2E5', '#DCEEFF', 'sit-sky-st')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <circle cx="700" cy="70" r="34" fill="#FFD75E" stroke={K} strokeWidth="5" />
      <g stroke={K} strokeWidth="5"><rect x="20" y="150" width="110" height="190" fill="#5B6B82" /><rect x="560" y="130" width="100" height="210" fill="#3F4E68" /></g>
      <rect y="320" width="800" height="36" fill="#9AA3B2" stroke={K} strokeWidth="4" /><polygon points="0,356 800,356 800,450 0,450" fill="#343945" /></svg></div>);
    case 'forest': return (<div style={{position: 'absolute', inset: 0}}>{sky('#A8D8EA', '#E4F2DF', 'sit-sky-fo')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <g fill="#5F8F5E" opacity="0.8" stroke={K} strokeWidth="4"><polygon points="0,340 90,150 180,340" /><polygon points="420,340 510,140 600,340" /><polygon points="620,340 710,160 800,340" /></g>
      <rect y="330" width="800" height="120" fill="#6FA65F" stroke={K} strokeWidth="5" /></svg></div>);
    case 'kitchen': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#EAD9B8" stroke={K} strokeWidth="6" /><rect y="330" width="800" height="120" fill="#B08968" stroke={K} strokeWidth="6" />
      <rect x="300" y="60" width="200" height="150" fill="#BFE3F2" stroke="#8A6642" strokeWidth="10" />
      <rect x="40" y="250" width="720" height="16" fill="#8A5A33" stroke={K} strokeWidth="4" /><ellipse cx="400" cy="392" rx="190" ry="30" fill="#7C4A21" stroke={K} strokeWidth="5" /></svg>);
    case 'livingRoom': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#D8E2D0" stroke={K} strokeWidth="6" /><rect y="320" width="800" height="130" fill="#A9805A" stroke={K} strokeWidth="6" />
      <ellipse cx="400" cy="398" rx="280" ry="42" fill="#B5533C" stroke={K} strokeWidth="5" />
      <g fill="#7A9B76" stroke={K} strokeWidth="5"><rect x="240" y="270" width="320" height="80" rx="26" /></g></svg>);
    case 'classroom': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#E8E0C8" stroke={K} strokeWidth="6" /><rect y="330" width="800" height="120" fill="#A9805A" stroke={K} strokeWidth="6" />
      <rect x="200" y="70" width="400" height="180" fill="#2F5D46" stroke="#8A6642" strokeWidth="10" />
      <text x="400" y="150" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="44" fontWeight="800" fill="#FFFFFF">ABC 123</text></svg>);
    case 'diner': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#CFE8E2" stroke={K} strokeWidth="6" /><rect y="200" width="800" height="26" fill="#E4572E" stroke={K} strokeWidth="4" />
      <rect y="330" width="800" height="120" fill="#8A5A33" stroke={K} strokeWidth="6" /><rect x="60" y="282" width="680" height="18" fill="#EDEDED" stroke={K} strokeWidth="4" /></svg>);
    case 'park': return (<div style={{position: 'absolute', inset: 0}}>{sky('#8FC7EE', '#E2F4E4', 'sit-sky-pk')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect y="300" width="800" height="150" fill="#79B667" stroke={K} strokeWidth="6" />
      <g stroke={K} strokeWidth="5"><rect x="150" y="180" width="16" height="130" fill="#6B4A2F" /><circle cx="158" cy="150" r="64" fill="#3E7C43" /><rect x="620" y="170" width="16" height="140" fill="#6B4A2F" /><circle cx="628" cy="140" r="70" fill="#35753A" /></g></svg></div>);
    case 'beach': return (<div style={{position: 'absolute', inset: 0}}>{sky('#6FB7E8', '#CDEFFF', 'sit-sky-bc')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect y="250" width="800" height="90" fill="#2E9DB4" stroke={K} strokeWidth="5" /><rect y="338" width="800" height="112" fill="#F2D492" stroke={K} strokeWidth="5" /></svg></div>);
    case 'patio': return (<div style={{position: 'absolute', inset: 0}}>{sky('#F6A96B', '#FDE3B8', 'sit-sky-pt')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect y="330" width="800" height="120" fill="#79B667" stroke={K} strokeWidth="6" /><polygon points="180,450 620,450 560,340 240,340" fill="#CFC4B0" stroke={K} strokeWidth="5" /></svg></div>);
    case 'office': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#D9DEE8" stroke={K} strokeWidth="6" /><rect y="320" width="800" height="130" fill="#9AA5B5" stroke={K} strokeWidth="6" />
      <g stroke={K} strokeWidth="5"><rect x="90" y="60" width="260" height="190" fill="#BFE3F2" /><rect x="450" y="60" width="260" height="190" fill="#BFE3F2" /></g></svg>);
    case 'garage': return (<svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect width="800" height="450" fill="#C9CFD6" stroke={K} strokeWidth="6" /><rect y="330" width="800" height="120" fill="#8E97A3" stroke={K} strokeWidth="6" />
      <rect x="90" y="80" width="300" height="250" fill="#AAB4C0" stroke={K} strokeWidth="8" /></svg>);
    case 'mountainRoad': return (<div style={{position: 'absolute', inset: 0}}>{sky('#F6B17A', '#FDEBD2', 'sit-sky-mt')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <g stroke={K} strokeWidth="5"><polygon points="0,340 180,150 360,340" fill="#7A86A3" /><polygon points="300,340 520,110 740,340" fill="#5E6B8C" /></g>
      <rect y="332" width="800" height="118" fill="#8A7A5F" stroke={K} strokeWidth="5" /><polygon points="350,450 450,450 415,332 385,332" fill="#3A3F4A" /></svg></div>);
    case 'cutaway1849': return (<div style={{position: 'absolute', inset: 0}}>{sky('#F2C078', '#FBE3B8', 'sit-sky-49')}
      <svg viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}}>
      <rect y="330" width="800" height="120" fill="#C99B5F" stroke={K} strokeWidth="6" />
      <g stroke={K} strokeWidth="5"><rect x="90" y="170" width="220" height="170" fill="#A9713F" /><rect x="480" y="150" width="240" height="190" fill="#B98A58" /></g>
      <text x="200" y="158" textAnchor="middle" fontFamily="Georgia, serif" fontSize="30" fontWeight="700" fill="#FBE3B8">SALOON</text>
      <text x="600" y="140" textAnchor="middle" fontFamily="Georgia, serif" fontSize="28" fontWeight="700" fill="#FBE3B8">HOTEL</text></svg></div>);
    default: return (<div style={{position: 'absolute', inset: 0, background: 'linear-gradient(160deg,#35507A,#7FB2E5 55%,#2A4468)'}}>
      <div style={{position: 'absolute', bottom: '14%', left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.9)', fontFamily: 'Arial, sans-serif', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', fontSize: 34}}>{name}</div>
    </div>);
  }
}

// --- Full-body animated character -----------------------------------------
const SKIN_TONES = ['#F6C79B', '#EFC39A', '#E8B27D', '#C98A5B', '#F2D3AC'];
function hashOf(text) { let h = 0; for (const ch of String(text ?? '')) h = (h * 31 + ch.charCodeAt(0)) % 997; return h; }
function expressionForLineText(text) {
  const t = String(text ?? '').toLowerCase();
  if (/!{2,}|oh no|what\?!|seriously\?!|no way|impossible|wait, what/.test(t)) return 'shocked';
  if (/\b(angry|furious|hate|stupid|shut up|get out|stop it|leave me alone)\b/.test(t)) return 'angry';
  if (/\b(really\?|you sure|yeah, right|sure about that|uh-huh|i doubt it)\b/.test(t)) return 'skeptical';
  if (/\b(ha|haha|heh|lol|funny|hilarious|snort)\b/.test(t)) return 'smug';
  if (/\b(ugh|annoying|ridiculous|come on|give me a break)\b/.test(t)) return 'frustrated';
  return 'talking';
}

// Uploaded-art rule (no toggle): a member with any uploaded sprite art
// (hasSpriteArt) ALWAYS renders that original PNG — Noah, Grace, Caleb,
// Ezekiel, Pastor Mike, Gabriel, Duke and Deacon included. The vector rig
// below is strictly the no-sprite fallback, so uploaded art is never
// swapped for a stick figure.

// Fast prime-time sitcom cutting pattern, applied on every speaker change:
//   beat 0 of a scene  -> wide-establishing (the new location plants itself)
//   shoulder dialogue  -> medium-two-shot (Noah + Gabriel/Duke stay framed)
//   solo cast          -> close-up (tight chest-up on the speaker)
//   speaker change     -> alternate medium-two-shot (speaker + partner) and
//                         close-up (tight chest-up reverse/reaction on the
//                         new speaker); a continuing speaker holds the
//                         medium two-shot instead of cutting on themselves.
function primeTimeShotForBeat({indexInBlock = 0, speaker = null, previousSpeaker = null, presentCount = 1} = {}) {
  const beat = Math.max(0, Math.trunc(Number(indexInBlock) || 0));
  const present = Math.max(1, Math.trunc(Number(presentCount) || 1));
  if (beat <= 0) return 'wide-establishing';
  if (!speaker) return present > 1 ? 'medium-two-shot' : 'wide-establishing';
  const shoulderBeat = (speaker === 'GABRIEL' || speaker === 'DUKE')
    && ['NOAH', 'GABRIEL', 'DUKE'].includes(previousSpeaker ?? '');
  if (shoulderBeat) return 'medium-two-shot';
  if (present <= 1) return 'close-up';
  const speakerChanged = previousSpeaker !== null && previousSpeaker !== undefined && speaker !== previousSpeaker;
  if (!speakerChanged) return 'medium-two-shot';
  return beat % 2 === 1 ? 'medium-two-shot' : 'close-up';
}
const PRIME_TIME_SPECIAL_SHOTS = new Set(['dramatic-zoom', 'over-shoulder', 'gabriel-duke-split', 'aerial']);

// Mouth amplitude for the active line: measured per-frame dialogue RMS
// when the renderer supplied an envelope (mouth closes on pauses, opens on
// vowels — the compact remap keeps a hint of motion on quiet syllables),
// otherwise the organic sine fallback.
function lineLip(line, frame, phase = 0) {
  if (!line) return 0;
  if (Array.isArray(line.lipEnvelope) && line.lipEnvelope.length) {
    return 0.08 + 0.92 * lipAmplitudeAt(line.lipEnvelope, frame - (line.startFrame ?? 0));
  }
  return fallbackLip(frame, phase);
}

// --- Clean sprite compositing ---------------------------------------------
// Custom character PNGs often arrive photographed on a solid white (or
// near-white, or chroma-green) backdrop. Rendering one raw would put a
// white rectangle — or a green screen — on stage. Instead every sprite is
// drawn to a canvas once, its solid backdrop flood-filled away by
// src/lib/sprite-key.mjs (white/near-white/chroma keys, feathered edges,
// green despill), and re-encoded as a transparent PNG. Results are cached
// per source in module scope, so the 1,000-frame render pays the canvas
// pass once per character, and delayRender holds the frame until the
// cut-out is ready — an unkeyed sprite can never be captured. Sprites that
// are already transparent cut-outs come back unchanged.
const keyedSpritePromises = new Map();
const resolvedKeyedSprites = new Map();

function loadSpriteImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('sprite image failed to load'));
    img.src = src;
  });
}

function keyOutSpriteBackground(src) {
  if (keyedSpritePromises.has(src)) return keyedSpritePromises.get(src);
  const promise = (async () => {
    if (typeof document === 'undefined') return src;
    const img = await loadSpriteImage(src);
    const naturalW = img.naturalWidth || img.width || 0;
    const naturalH = img.naturalHeight || img.height || 0;
    if (!naturalW || !naturalH) return src;
    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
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
    return canvas.toDataURL('image/png');
  })().catch(() => src).then((out) => {
    resolvedKeyedSprites.set(src, out);
    if (resolvedKeyedSprites.size > 24) {
      const oldest = resolvedKeyedSprites.keys().next().value;
      resolvedKeyedSprites.delete(oldest);
      keyedSpritePromises.delete(oldest);
    }
    return out;
  });
  keyedSpritePromises.set(src, promise);
  return promise;
}

function KeyedSprite({src, style}) {
  const [readySrc, setReadySrc] = useState(() => resolvedKeyedSprites.get(src) ?? src);
  useEffect(() => {
    if (resolvedKeyedSprites.has(src)) {
      setReadySrc(resolvedKeyedSprites.get(src));
      return undefined;
    }
    const handle = delayRender('key-sprite-background');
    let settled = false;
    keyOutSpriteBackground(src).then((out) => {
      if (settled) return;
      settled = true;
      setReadySrc(out);
      continueRender(handle);
    });
    return () => {
      if (!settled) {
        settled = true;
        continueRender(handle);
      }
    };
  }, [src]);
  return <Img src={readySrc} style={style} />;
}

// --- Ground contact shadow --------------------------------------------------
// A soft elliptical shadow planted at the character's feet. It lives outside
// the body's bob transform, so it stays glued to the floor while the figure
// strides/bobs above it, shrinking and fading slightly as the figure lifts —
// the grounding cue that stops cast members floating over the set. Seated
// and kneeling figures (and hovering shoulder spirits on Noah) get their own
// wider/softer variants via `wide`/`soft`.
function GroundShadow({widthPx, heightPx, lift = 0, wide = false, soft = false}) {
  const shrink = 1 - lift * 0.16;
  return (
    <div style={{
      position: 'absolute', left: '50%', bottom: -heightPx * (soft ? 0.004 : 0.012),
      width: widthPx * (wide ? 0.58 : 0.46) * shrink, height: heightPx * (wide ? 0.08 : 0.07) * shrink,
      transform: 'translateX(-50%)', borderRadius: '50%',
      background: `rgba(20,14,8,${(soft ? 0.3 : 0.38) - lift * 0.1})`, filter: 'blur(6px)',
      pointerEvents: 'none',
    }} />
  );
}

function FullBodyArt({member, speaking, walking, facing, expression, lip, frame, phase = 0, pose = 'standing', heldProp = '', seated = false, look = null}) {
  const id = String(member?.id ?? '').toUpperCase();
  const ink = '#23202B';
  const walkSwing = walking ? Math.sin(frame * 0.55 + phase) * 22 : 0;
  // Articulated-puppet gesture: the speaking arm punches with the measured
  // dialogue amplitude (lip) on top of a slower rhetorical wave, the free
  // arm counter-gestures smaller, listeners sway idly, walkers swing.
  const gesture = Math.sin(frame * 0.24 + phase * 2.1);
  const idleSway = Math.sin(frame * 0.05 + phase * 1.7) * 3;
  const rightArm = (pose === 'bending' || pose === 'kneeling') && pose !== 'holdingCup' && pose !== 'eating'
    // Reaching down to the dropped object on the floor.
    ? 38 + Math.sin(frame * 0.12 + phase) * 5
    : speaking
    ? -30 - lip * 26 + gesture * 13
    : pose === 'gesturing'
      // Expressive non-speaking gesture: arm raised, waving for emphasis.
      ? -58 + Math.sin(frame * 0.3 + phase * 2.4) * 15
    : walking ? -walkSwing * 0.7 : idleSway;
  const leftArm = speaking
    ? 12 + lip * 14 - gesture * 9
    : pose === 'gesturing'
      ? 18 + Math.sin(frame * 0.3 + phase * 2.4 + 0.7) * 8
    : walking ? walkSwing * 0.7 : -idleSway;
  // Prop-action cycles: held coffee rises to the lips on a slow sip beat,
  // the eating fork travels to the mouth, and a dropped object is picked
  // up from the floor in a repeating bend cycle.
  const sipLift = Math.pow(Math.max(0, Math.sin(frame * 0.045 + phase * 2.7)), 6);
  const eatLift = Math.pow(Math.max(0, Math.sin(frame * 0.11 + phase * 1.9)), 2);
  const pickupLift = 0.5 + 0.5 * Math.sin(frame * 0.055 + phase * 2.2);
  // Eye-line tracking target (declared before the head tilt uses it):
  // pupils and a slight head turn aim at the active speaker.
  const lookDx = Math.max(-1, Math.min(1, Number(look?.dx) || 0));
  const lookDy = Math.max(-1, Math.min(1, Number(look?.dy) || 0));
  // Blinking lids (deterministic per character) and a living head tilt.
  const blink = blinkAmount(frame, phase);
  const headTilt = (speaking
    ? Math.sin(frame * 0.16 + phase * 2.3) * 3 + lip * 2.5 * (facing >= 0 ? 1 : -1)
    : Math.sin(frame * 0.04 + phase * 1.9) * 1.6) + lookDx * 3.5 - lookDy * 2;
  // Gabriel's wings flap while he hovers; Duke's cape flutters opposite.
  const wingFlap = Math.sin(frame * 0.55 + phase) * 11;
  const capeSway = Math.sin(frame * 0.3 + phase) * 7;
  const skin = {NOAH: '#F6C79B', GRACE: '#EFC39A', CALEB: '#F6C79B', EZEKIEL: '#D9A066', PASTORMIKE: '#E8B27D', GABRIEL: '#FBE3C2', DUKE: '#F6A679', AMES: '#E8B27D', JAMES: '#D9A066', JOSH: '#C68642', KAREN: '#F1C27D', KEV: '#E0AC69', MILES: '#8D5524'}[id]
    ?? SKIN_TONES[hashOf(id) % SKIN_TONES.length];
  const shirt = member?.color || '#F59E0B';
  const pants = id === 'CALEB' ? '#475569' : id === 'PASTORMIKE' ? '#B08968' : id === 'GABRIEL' ? '#F8EDD0' : id === 'DUKE' ? '#B91C1C' : '#334155';
  // Held-prop kind for the articulated prop arm: a phone lifted in the right
  // hand, a notebook cradled in the left, a coffee cup sipped, or a plate
  // eaten from — driven by the beat's prop name / line text, not just pose.
  const propText = String(heldProp ?? '').toLowerCase();
  const propKind = pose === 'holdingPhone' || /\bphone\b|cell ?phone/.test(propText) ? 'phone'
    : pose === 'holdingNotebook' || /notebook|journal/.test(propText) ? 'notebook'
    : pose === 'holdingCup' || /coffee|cup|mug/.test(propText) ? 'cup'
    : pose === 'eating' || /plate|pizza|pancake|burger|food/.test(propText) ? 'plate' : '';
  const phoneLift = Math.pow(Math.max(0, Math.sin(frame * 0.035 + phase * 2.4)), 2);
  const celClipId = `cel-torso-${id || 'guest'}`;
  // Pupils aim along the eye-line (facing plus the tracked look offset).
  const eyeDx = facing * 3 + lookDx * 3.5;
  const eyeDy = lookDy * 3;
  // Multi-shape lip-sync: the measured amplitude (lip) plus the syllable
  // cycle from visemeForLip picks a real mouth shape per frame — closed on
  // pauses, a slit on quiet consonants, pursed "oo" (narrow/tall) and wide
  // "ee" (spread/flat) cycling through mid syllables, an open oval with
  // tongue on vowels, and a full teeth-and-tongue opening on loud lines.
  // Non-speakers keep their expression mouth.
  const viseme = speaking ? visemeForLip(lip, frame, phase) : 'closed';
  // Prime-time phoneme mouths, mapped from the measured viseme so the shape
  // changes with the actual syllables in the voice audio:
  //   closed    — pauses between syllables (thin line)
  //   narrow    — quiet consonants (thin slit)
  //   round-O   — "oo/oh" rounding (narrow and tall)
  //   wide-A/E  — spread "ee" and open vowels (wide oval, teeth/tongue loud)
  //   grin      — teeth-bare smile between syllables / smug & skeptical beats
  const phoneme = speaking
    ? (viseme === 'closed' && (expression === 'smug' || expression === 'skeptical') ? 'grin'
      : {closed: 'closed', small: 'narrow', pursed: 'round-O', wide: 'wide-A/E', open: 'wide-A/E', wideOpen: 'wide-A/E'}[viseme] ?? 'wide-A/E')
    : (expression === 'smug' || expression === 'skeptical' || id === 'DUKE' ? 'grin' : 'closed');
  const grinMouth = (
    <g>
      <path d="M94 116 Q110 134 128 114 Q110 125 94 116Z" fill="#FFFFFF" stroke={ink} strokeWidth="4.5" strokeLinejoin="round" />
      <line x1="102" y1="121" x2="102" y2="127" stroke={ink} strokeWidth="2.5" />
      <line x1="110" y1="123" x2="110" y2="130" stroke={ink} strokeWidth="2.5" />
      <line x1="118" y1="121" x2="118" y2="126" stroke={ink} strokeWidth="2.5" />
    </g>
  );
  const mouth = speaking
    ? phoneme === 'closed'
      ? <path d="M98 122 Q110 126 122 122" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      : phoneme === 'grin'
        ? grinMouth
        : phoneme === 'narrow'
          ? <ellipse cx="110" cy="122" rx={5 + lip * 6} ry={2 + lip * 3} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
          : phoneme === 'round-O'
            ? <g><ellipse cx="110" cy="122" rx={4 + lip * 2} ry={5 + lip * 7} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />{lip > 0.5 && <ellipse cx="110" cy={127 + lip * 2} rx="2.5" ry={1.5 + lip * 2} fill="#E8798B" />}</g>
            : viseme === 'wide'
              ? <g><ellipse cx="110" cy="122" rx={9 + lip * 7} ry={2.5 + lip * 4} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />{lip > 0.5 && <path d={`M${101 + lip * 2} ${124 + lip * 2} Q110 ${128 + lip * 2} ${119 - lip * 2} ${124 + lip * 2}`} stroke="#FFFFFF" strokeWidth="3.5" fill="none" strokeLinecap="round" />}</g>
              : viseme === 'wideOpen'
                ? <g><ellipse cx="110" cy="123" rx={10 + lip * 5} ry={7 + lip * 8} fill="#7C3F21" stroke={ink} strokeWidth="4.5" /><path d="M101 118 Q110 121 119 118" stroke="#FFFFFF" strokeWidth="4.5" fill="none" strokeLinecap="round" /><ellipse cx="110" cy={130 + lip * 3} rx={4 + lip * 3} ry={2.5 + lip * 2.5} fill="#E8798B" /></g>
                : (<g>
                    <ellipse cx="110" cy="122" rx={5 + lip * 8} ry={2.5 + lip * 9} fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
                    {lip > 0.45 && <ellipse cx="110" cy={126 + lip * 2} rx={3 + lip * 3} ry={2 + lip * 2.5} fill="#E8798B" />}
                  </g>)
    : expression === 'shocked'
      ? <ellipse cx="110" cy="124" rx="7" ry="10" fill="#7C3F21" stroke={ink} strokeWidth="4.5" />
      : expression === 'angry' || expression === 'frustrated'
        ? <path d="M96 132 Q110 121 124 132" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
        : expression === 'skeptical'
          ? <path d="M97 124 L124 119" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          : phoneme === 'grin'
            ? grinMouth
            : <path d="M96 120 Q110 130 124 120" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />;
  // Eyebrows for every expression, animated while speaking: they lift and
  // dance with the line's energy, sharpen when frustrated, shoot up when
  // shocked, and one cocked brow sells smug.
  const browLift = speaking ? 2 + lip * 4 + Math.max(0, gesture) * 2 : 0;
  // Animated prime-time brows: neutral (gentle arc, lifts while speaking),
  // skeptical (one brow cocked high, the other flat), shocked (both shot
  // up), angry (steep inward V), frustrated (shallower angry V), smug.
  const brows = expression === 'angry'
    ? <g stroke={ink} strokeWidth="6.5" strokeLinecap="round"><line x1="76" y1={86 - browLift * 0.3} x2="100" y2={103 - browLift * 0.3} /><line x1="144" y1={86 - browLift * 0.3} x2="120" y2={103 - browLift * 0.3} /></g>
    : expression === 'frustrated'
      ? <g stroke={ink} strokeWidth="6" strokeLinecap="round"><line x1="80" y1={92 - browLift * 0.4} x2="98" y2={100 - browLift * 0.4} /><line x1="122" y1={100 - browLift * 0.4} x2="140" y2={92 - browLift * 0.4} /></g>
      : expression === 'shocked'
        ? <g stroke={ink} strokeWidth="5.5" strokeLinecap="round"><line x1="80" y1={86 - browLift} x2="98" y2={83 - browLift} /><line x1="122" y1={83 - browLift} x2="140" y2={86 - browLift} /></g>
        : expression === 'skeptical'
          ? <g stroke={ink} strokeWidth="6" strokeLinecap="round"><line x1="80" y1={82 - browLift - 3} x2="99" y2={86 - browLift - 3} /><line x1="121" y1="99" x2="140" y2="98" /></g>
          : expression === 'smug'
            ? <g stroke={ink} strokeWidth="5.5" strokeLinecap="round"><line x1="82" y1={90 - browLift - 2} x2="98" y2={92 - browLift - 2} /><line x1="122" y1="97" x2="138" y2="96" /></g>
            : <g stroke={ink} strokeWidth="5.5" strokeLinecap="round" opacity={speaking ? 1 : 0.9}><line x1="80" y1={93 - browLift} x2="98" y2={90 - browLift} /><line x1="122" y1={90 - browLift} x2="140" y2={93 - browLift} /></g>;
  // Large expressive prime-time eyes: white sclera with thick ink outline, a
  // pupil that tracks the eye-line, a catchlight, and lids that sweep shut
  // on the deterministic blink (sclera height collapses with blink amount).
  const eyes = blink > 0.5
    ? <g stroke={ink} strokeWidth="4.5" strokeLinecap="round" fill="none"><path d={`M${78 + eyeDx} ${106 + eyeDy} Q${88 + eyeDx} ${110 + blink + eyeDy} ${98 + eyeDx} ${106 + eyeDy}`} /><path d={`M${122 + eyeDx} ${106 + eyeDy} Q${132 + eyeDx} ${110 + blink + eyeDy} ${142 + eyeDx} ${106 + eyeDy}`} /></g>
    : <g>
        <ellipse cx={88 + eyeDx} cy={106 + eyeDy} rx="11" ry={13 * (1 - blink * 0.55)} fill="#FFFFFF" stroke={ink} strokeWidth="4.5" />
        <ellipse cx={132 + eyeDx} cy={106 + eyeDy} rx="11" ry={13 * (1 - blink * 0.55)} fill="#FFFFFF" stroke={ink} strokeWidth="4.5" />
        <circle cx={88 + eyeDx} cy={108 + eyeDy} r={5.5 * (1 - blink * 0.4)} fill={ink} />
        <circle cx={132 + eyeDx} cy={108 + eyeDy} r={5.5 * (1 - blink * 0.4)} fill={ink} />
        <circle cx={90 + eyeDx} cy={105 + eyeDy} r="1.9" fill="#FFFFFF" />
        <circle cx={134 + eyeDx} cy={105 + eyeDy} r="1.9" fill="#FFFFFF" />
      </g>;

  if (id === 'DEACON') {
    const wag = Math.sin(frame * 0.5 + phase) * 18;
    // Deacon's phoneme mouth: same closed/narrow/round-O/wide-A/E shapes as
    // the human cast, driven by his own barked line's lip envelope.
    const dogViseme = speaking ? visemeForLip(lip, frame, phase) : 'closed';
    const dogMouth = speaking
      ? dogViseme === 'closed'
        ? <path d="M160 298 Q172 304 184 298" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
        : dogViseme === 'small'
          ? <ellipse cx="172" cy="300" rx={4 + lip * 4} ry={2 + lip * 3} fill="#7C3F21" stroke={ink} strokeWidth="4" />
          : dogViseme === 'pursed'
            ? <ellipse cx="172" cy="300" rx={3 + lip * 2} ry={4 + lip * 6} fill="#7C3F21" stroke={ink} strokeWidth="4" />
            : dogViseme === 'wideOpen'
              ? <g><ellipse cx="172" cy="301" rx={6 + lip * 6} ry={3 + lip * 7} fill="#7C3F21" stroke={ink} strokeWidth="4" /><ellipse cx="172" cy={306 + lip * 2} rx={3 + lip * 2} ry={2 + lip * 2} fill="#E8798B" /></g>
              : <ellipse cx="172" cy="300" rx={5 + lip * 6} ry={3 + lip * 6} fill="#7C3F21" stroke={ink} strokeWidth="4" />
      : <path d="M158 296 Q172 304 186 296" fill="none" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />;
    return (
      <svg viewBox="0 0 220 440" style={{width: '100%', height: '100%', display: 'block', filter: 'drop-shadow(0 6px 6px rgba(0,0,0,0.35))'}}>
        <path d={`M58 300 Q18 260 ${26 + wag} 210`} fill="none" stroke="#B07B47" strokeWidth="18" strokeLinecap="round" />
        <g stroke={ink} strokeWidth="5.5">
          <ellipse cx="118" cy="320" rx="72" ry="52" fill="#D9A066" />
          <circle cx="172" cy="262" r="46" fill="#E8B27D" />
          <ellipse cx="140" cy="224" rx="13" ry="30" fill="#8A5A33" transform="rotate(-14 140 224)" />
          <ellipse cx="204" cy="224" rx="13" ry="30" fill="#8A5A33" transform="rotate(14 204 224)" />
          <ellipse cx="172" cy="288" rx="24" ry="16" fill="#F2D492" />
          <circle cx="172" cy="276" r="9" fill={ink} />
        </g>
        {blink > 0.5
          ? <g stroke={ink} strokeWidth="4.5" strokeLinecap="round" fill="none"><path d={`M${150 + eyeDx} 256 Q${158 + eyeDx} 260 ${166 + eyeDx} 256`} /><path d={`M${180 + eyeDx} 256 Q${188 + eyeDx} 260 ${196 + eyeDx} 256`} /></g>
          : <g><ellipse cx={158 + eyeDx} cy="256" rx="8" ry={9 * (1 - blink * 0.6)} fill="#FFFFFF" stroke={ink} strokeWidth="4" /><ellipse cx={188 + eyeDx} cy="256" rx="8" ry={9 * (1 - blink * 0.6)} fill="#FFFFFF" stroke={ink} strokeWidth="4" /><circle cx={158 + eyeDx} cy="258" r={4.5 * (1 - blink * 0.4)} fill={ink} /><circle cx={188 + eyeDx} cy="258" r={4.5 * (1 - blink * 0.4)} fill={ink} /><circle cx={160 + eyeDx} cy="255" r="1.6" fill="#FFFFFF" /><circle cx={190 + eyeDx} cy="255" r="1.6" fill="#FFFFFF" /></g>}
        {dogMouth}
        <path d="M140 300 L204 300 L196 330 L148 330Z" fill="#EF4444" stroke={ink} strokeWidth="5" />
        <g stroke={ink} strokeWidth="5.5" fill="#C98A5B">
          <rect x="70" y="348" width="24" height="62" rx="10" transform={`rotate(${walking ? walkSwing : 0} 82 348)`} />
          <rect x="146" y="348" width="24" height="62" rx="10" transform={`rotate(${walking ? -walkSwing : 0} 158 348)`} />
        </g>
      </svg>
    );
  }

  const accessories = () => {
    switch (id) {
      case 'NOAH': return (<g><path d="M62 74 Q58 26 110 24 Q162 26 158 74 Q140 52 110 54 Q80 52 62 74Z" fill="#5B3A24" stroke={ink} strokeWidth="5.5" /><g stroke={ink} strokeWidth="5.5" fill="none"><circle cx="88" cy="104" r="17" /><circle cx="132" cy="104" r="17" /><line x1="105" y1="104" x2="115" y2="104" /></g></g>);
      case 'GRACE': return (<g><path d="M64 84 Q60 22 110 22 Q160 22 156 84 Q150 140 158 172 L132 168 Q140 120 128 84 Q110 64 92 84 Q80 120 88 168 L62 172 Q70 140 64 84Z" fill="#4A2E1B" stroke={ink} strokeWidth="5.5" /><path d="M144 36 Q188 58 182 128 Q178 162 160 158 Q170 104 150 62Z" fill="#4A2E1B" stroke={ink} strokeWidth="5.5" /></g>);
      case 'CALEB': return (<g><path d="M66 66 Q110 24 154 66 L154 78 L66 78Z" fill="#F2694C" stroke={ink} strokeWidth="5.5" /><rect x="30" y="70" width="44" height="12" rx="6" fill="#D94F30" stroke={ink} strokeWidth="5.5" /></g>);
      case 'EZEKIEL': return (<path d="M58 132 Q48 30 110 26 Q172 30 162 132 L138 132 Q146 66 110 60 Q74 66 82 132Z" fill="#6D5BD0" stroke={ink} strokeWidth="5.5" />);
      case 'PASTORMIKE': return (<g><path d="M64 72 Q110 30 156 72 L156 84 Q110 60 64 84Z" fill="#6B4A2F" stroke={ink} strokeWidth="5.5" /><path d="M72 108 Q66 152 92 162 Q110 168 128 162 Q154 152 148 108 Q136 138 110 140 Q84 138 72 108Z" fill="#8A6642" stroke={ink} strokeWidth="5.5" /></g>);
      case 'GABRIEL': return (<g><g transform={`translate(0 ${Math.sin(frame * 0.5 + phase) * 2.5})`}><ellipse cx="110" cy="18" rx="30" ry="10" fill="none" stroke="#E9B949" strokeWidth="8" /></g><path d="M78 52 Q110 30 142 52 Q138 40 110 40 Q82 40 78 52Z" fill="#E9B949" stroke={ink} strokeWidth="5" /></g>);
      case 'DUKE': return (<g><polygon points="74,62 60,20 94,44" fill="#D63A2F" stroke={ink} strokeWidth="5.5" /><polygon points="146,62 160,20 126,44" fill="#D63A2F" stroke={ink} strokeWidth="5.5" /><path d="M72 76 Q110 46 148 76 L144 88 Q110 66 76 88Z" fill="#2B2118" stroke={ink} strokeWidth="5.5" /></g>);
      default: return (<path d="M66 70 Q110 28 154 70 Q148 52 110 50 Q72 52 66 70Z" fill="#334155" stroke={ink} strokeWidth="5.5" />);
    }
  };
  const torsoOverlay = () => {
    switch (id) {
      case 'NOAH': return (<g><path d="M62 150 L96 150 L92 268 L58 268 Q54 200 62 150Z" fill="#B45309" stroke={ink} strokeWidth="5.5" /><path d="M158 150 L124 150 L128 268 L162 268 Q166 200 158 150Z" fill="#B45309" stroke={ink} strokeWidth="5.5" /><path d="M66 190 L94 190 M126 190 L154 190 M64 230 L94 230 M126 230 L156 230" stroke="#FDE68A" strokeWidth="5" /></g>);
      case 'GRACE': return (<g><path d="M62 150 L94 150 L90 268 L58 268 Q54 200 62 150Z" fill="#2563EB" stroke={ink} strokeWidth="5.5" /><path d="M158 150 L126 150 L130 268 L162 268 Q166 200 158 150Z" fill="#2563EB" stroke={ink} strokeWidth="5.5" /></g>);
      case 'CALEB': return (<rect x="88" y="222" width="44" height="30" rx="8" fill="#D94F30" stroke={ink} strokeWidth="5.5" />);
      case 'EZEKIEL': return (<g><rect x="140" y="196" width="52" height="64" rx="6" fill="#FFF7E6" stroke={ink} strokeWidth="5.5" transform="rotate(8 166 228)" /><path d="M148 214 L184 214 M148 230 L184 230 M148 246 L172 246" stroke="#C94F38" strokeWidth="5" transform="rotate(8 166 228)" /></g>);
      case 'PASTORMIKE': return (<g stroke={ink} strokeWidth="5.5"><line x1="110" y1="152" x2="110" y2="266" /><circle cx="110" cy="186" r="6" fill={ink} /><circle cx="110" cy="216" r="6" fill={ink} /><circle cx="110" cy="246" r="6" fill={ink} /></g>);
      case 'GABRIEL': return (<path d="M110 158 L126 268 L94 268Z" fill="#FACC15" stroke={ink} strokeWidth="5" />);
      case 'DUKE': return (<path d="M96 160 L124 160 L120 268 L100 268Z" fill="#7F1D1D" stroke={ink} strokeWidth="5" />);
      default: return null;
    }
  };

  return (
    <svg viewBox="0 0 220 440" style={{width: '100%', height: '100%', display: 'block', overflow: 'visible', filter: 'drop-shadow(0 6px 6px rgba(0,0,0,0.35))'}}>
      {(id === 'GABRIEL' || id === 'DUKE') && (
        id === 'GABRIEL'
          ? <g fill="#FFFFFF" stroke={ink} strokeWidth="5.5"><path d="M62 170 Q6 190 16 252 Q48 226 66 236Z" transform={`rotate(${-wingFlap} 62 170)`} /><path d="M158 170 Q214 190 204 252 Q172 226 154 236Z" transform={`rotate(${wingFlap} 158 170)`} /><path d="M34 214 Q48 222 58 232 M186 214 Q172 222 162 232" fill="none" stroke={ink} strokeWidth="3.5" /></g>
          : <path d="M66 150 Q14 210 34 330 Q70 300 84 268Z" fill="#B91C1C" stroke={ink} strokeWidth="5.5" transform={`rotate(${capeSway} 66 150)`} />
      )}
      {(pose === 'sitting' || seated) ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M92 292 L62 340 L62 398" stroke={ink} strokeWidth="38" />
          <path d="M128 292 L158 340 L158 398" stroke={ink} strokeWidth="38" />
          <path d="M92 292 L62 340 L62 398" stroke={pants} strokeWidth="29" />
          <path d="M128 292 L158 340 L158 398" stroke={pants} strokeWidth="29" />
          <ellipse cx="66" cy="406" rx="24" ry="12" fill={id === 'DUKE' ? '#7F1D1D' : '#F8FAFC'} stroke={ink} strokeWidth="4" />
          <ellipse cx="162" cy="406" rx="24" ry="12" fill={id === 'DUKE' ? '#7F1D1D' : '#F8FAFC'} stroke={ink} strokeWidth="4" />
        </g>
      ) : pose === 'kneeling' ? (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M92 330 L92 394 L58 406" stroke={ink} strokeWidth="38" />
          <path d="M128 330 L128 394 L162 406" stroke={ink} strokeWidth="38" />
          <path d="M92 330 L92 394 L58 406" stroke={pants} strokeWidth="29" />
          <path d="M128 330 L128 394 L162 406" stroke={pants} strokeWidth="29" />
          <ellipse cx="60" cy="408" rx="22" ry="11" fill="#F8FAFC" stroke={ink} strokeWidth="4" />
          <ellipse cx="164" cy="408" rx="22" ry="11" fill="#F8FAFC" stroke={ink} strokeWidth="4" />
        </g>
      ) : (<>
        <g transform={`rotate(${walking ? walkSwing : 0} 88 258)`}>
          <rect x="72" y="252" width="32" height="148" rx="14" fill={pants} stroke={ink} strokeWidth="5.5" />
          <ellipse cx="86" cy="406" rx="24" ry="12" fill={id === 'DUKE' ? '#7F1D1D' : '#F8FAFC'} stroke={ink} strokeWidth="5.5" />
        </g>
        <g transform={`rotate(${walking ? -walkSwing : 0} 132 258)`}>
          <rect x="116" y="252" width="32" height="148" rx="14" fill={pants} stroke={ink} strokeWidth="5.5" />
          <ellipse cx="134" cy="406" rx="24" ry="12" fill={id === 'DUKE' ? '#7F1D1D' : '#F8FAFC'} stroke={ink} strokeWidth="5.5" />
        </g>
      </>)}
      <g transform={pose === 'bending' ? 'rotate(24 110 268)' : pose === 'leaning' ? `rotate(${7 * (facing >= 0 ? 1 : -1)} 110 330)` : pose === 'kneeling' ? 'translate(0 38)' : (pose === 'sitting' || seated) ? 'translate(0 14)' : ''}>
      {propKind === 'notebook' ? (
        <g>
          <path d="M64 196 Q34 216 48 248" fill="none" stroke={ink} strokeWidth="33" strokeLinecap="round" />
          <path d="M64 196 Q34 216 48 248" fill="none" stroke={id === 'NOAH' ? '#B45309' : shirt} strokeWidth="23" strokeLinecap="round" />
          <circle cx="50" cy="250" r="13" fill={skin} stroke={ink} strokeWidth="5" />
          <g transform={`rotate(${-7 + Math.sin(frame * 0.07 + phase) * 2.5} 68 224)`}>
            <rect x="36" y="188" width="64" height="76" rx="7" fill="#FFF7E6" stroke={ink} strokeWidth="5.5" />
            <path d="M44 188 L44 264 M52 188 L52 264" stroke="#C94F38" strokeWidth="3" />
            <path d="M60 208 L92 208 M60 224 L92 224 M60 240 L84 240" stroke="#2563EB" strokeWidth="3.5" strokeLinecap="round" />
          </g>
          <circle cx="96" cy="228" r="11" fill={skin} stroke={ink} strokeWidth="4.5" />
        </g>
      ) : (
      <g transform={`rotate(${leftArm} 64 172)`}>
        <rect x="50" y="168" width="28" height="108" rx="14" fill={id === 'NOAH' ? '#B45309' : shirt} stroke={ink} strokeWidth="5.5" />
        <circle cx="64" cy="282" r="14" fill={skin} stroke={ink} strokeWidth="5.5" />
      </g>
      )}
      <rect x="58" y="146" width="104" height="124" rx="34" fill={id === 'GABRIEL' ? '#FFF7E6' : shirt} stroke={ink} strokeWidth="6.5" />
      <clipPath id={celClipId}><rect x="58" y="146" width="104" height="124" rx="34" /></clipPath>
      <g clipPath={`url(#${celClipId})`} pointerEvents="none">
        <rect x="126" y="146" width="36" height="124" fill="#10131C" opacity="0.16" />
        <rect x="58" y="146" width="104" height="15" fill="#FFFFFF" opacity="0.12" />
      </g>
      {torsoOverlay()}
      {propKind === 'phone' ? (
        <g>
          <path d="M156 196 Q202 182 178 126" fill="none" stroke={ink} strokeWidth="34" strokeLinecap="round" />
          <path d="M156 196 Q202 182 178 126" fill="none" stroke={shirt} strokeWidth="24" strokeLinecap="round" />
          <circle cx="176" cy="126" r="14" fill={skin} stroke={ink} strokeWidth="5" />
          <g transform={`translate(${10 * phoneLift} ${-12 * phoneLift}) rotate(${10 + Math.sin(frame * 0.09 + phase) * 3} 176 126)`}>
            <rect x="162" y="90" width="28" height="54" rx="7" fill="#23202B" stroke={ink} strokeWidth="5" />
            <rect x="167" y="99" width="18" height="34" rx="3" fill="#BFEBFF" stroke={ink} strokeWidth="3" />
            <path d="M171 111 L181 111 M171 119 L181 119 M171 127 L178 127" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
          </g>
        </g>
      ) : pose === 'holdingCup' || propKind === 'cup' ? (
        <g>
          <path d="M156 196 Q202 178 172 140" fill="none" stroke={ink} strokeWidth="31" strokeLinecap="round" />
          <path d="M156 196 Q202 178 172 140" fill="none" stroke={shirt} strokeWidth="22" strokeLinecap="round" />
          <circle cx="170" cy="142" r="13" fill={skin} stroke={ink} strokeWidth="4" />
          <g transform={`translate(${-16 * sipLift} ${-4 * sipLift + Math.sin(frame * 0.05 + phase) * 2.5}) rotate(${-10 * sipLift} 170 140)`}>
            <rect x="150" y="108" width="38" height="32" rx="7" fill="#FFFFFF" stroke={ink} strokeWidth="4" />
            <rect x="150" y="118" width="38" height="10" fill="#F59E0B" stroke={ink} strokeWidth="3" />
            <path d="M188 114 Q202 122 188 134" fill="none" stroke={ink} strokeWidth="4" />
            <path d={`M162 ${104 + Math.sin(frame * 0.1 + phase) * 2} q4 -8 0 -14`} stroke="#9CA3AF" strokeWidth="3" fill="none" opacity="0.8" />
          </g>
          <text x="150" y="100" fontSize="17" fill={ink} opacity="0.85">{heldProp ? '☕' : ''}</text>
        </g>
      ) : pose === 'eating' || propKind === 'plate' ? (
        <g>
          <path d="M156 196 Q196 176 158 148" fill="none" stroke={ink} strokeWidth="31" strokeLinecap="round" />
          <path d="M156 196 Q196 176 158 148" fill="none" stroke={shirt} strokeWidth="22" strokeLinecap="round" />
          <ellipse cx="138" cy="258" rx="34" ry="13" fill="#FFFFFF" stroke={ink} strokeWidth="4" />
          <circle cx="126" cy="254" r="8" fill="#F59E0B" stroke={ink} strokeWidth="2.5" />
          <circle cx="148" cy="256" r="7" fill="#3E7C43" stroke={ink} strokeWidth="2.5" />
          <g transform={`translate(${-14 * eatLift} ${-16 * eatLift}) rotate(${Math.sin(frame * 0.18 + phase) * 7} 156 190)`}>
            <line x1="156" y1="190" x2="146" y2="152" stroke={ink} strokeWidth="5" strokeLinecap="round" />
            <path d="M140 150 L152 150 M143 150 L143 138 M146 150 L146 136 M149 150 L149 138" stroke={ink} strokeWidth="3" strokeLinecap="round" />
            <circle cx="157" cy="192" r="11" fill={skin} stroke={ink} strokeWidth="3.5" />
          </g>
        </g>
      ) : (
      <g transform={`rotate(${rightArm} 156 172)`}>
        <rect x="142" y="168" width="28" height="108" rx="14" fill={id === 'NOAH' ? '#B45309' : shirt} stroke={ink} strokeWidth="5.5" />
        <circle cx="156" cy="282" r="14" fill={skin} stroke={ink} strokeWidth="5.5" />
      </g>
      )}
      <rect x="96" y="128" width="28" height="30" fill={skin} stroke={ink} strokeWidth="5" />
      <g transform={`rotate(${headTilt} 110 152)`}>
        <circle cx="58" cy="108" r="12" fill={skin} stroke={ink} strokeWidth="5" />
        <circle cx="162" cy="108" r="12" fill={skin} stroke={ink} strokeWidth="5" />
        <circle cx="110" cy="98" r="54" fill={skin} stroke={ink} strokeWidth="6.5" />
        {accessories()}
        {brows}
        {eyes}
        {mouth}
      </g>
      </g>
      {(pose === 'bending' || pose === 'kneeling') && (
        // The dropped object (notebook) on the floor, rising into the
        // reaching hand on the pickup cycle.
        <g transform={`translate(${168 - pickupLift * 18} ${398 - pickupLift * 58})`}>
          <rect x="-19" y="-14" width="38" height="28" rx="4" fill="#FFF7E6" stroke={ink} strokeWidth="3.5" transform="rotate(-8)" />
          <path d="M-10 -5 L10 -8 M-10 3 L8 0" stroke="#C94F38" strokeWidth="3" strokeLinecap="round" transform="rotate(-8)" />
        </g>
      )}
      {id === 'DUKE' && <path d="M168 300 Q206 330 196 372" fill="none" stroke="#7F1D1D" strokeWidth="7" strokeLinecap="round" transform={`rotate(${Math.sin(frame * 0.45 + phase) * 12} 168 300)`} />}
    </svg>
  );
}

// --- Uniform custom-sprite framing -----------------------------------------
// Every uploaded sprite is normalized onto the same 58%-of-frame figure
// height as the built-in rigs, anchored on the stage floor (the figure
// wrapper's feet line). A full-body sprite (recorded height/width ≥ 1.6)
// fills that height; a waist-up/bust sprite (aspect < 1.6, or a legacy
// sprite with no recorded size — the safe default) is capped to the
// WAIST-UP fraction of the figure (head top → waist ≈ 0.53 of the rig,
// whose legs start at y=252/440) so a close-up bust like Grace's never
// renders as a 2× giant head again. Only the rig's clipped lower legs
// (below that waist line) may sit behind a bust sprite; the uploaded art
// itself always renders on top, never replaced by the rig.
const SPRITE_WAIST_UP_FRACTION = 0.53;
function spriteLayoutFor(member, containerWidthPx, heightPx) {
  const sprW = Number(member?.spriteWidth) || 0;
  const sprH = Number(member?.spriteHeight) || 0;
  const known = sprW > 0 && sprH > 0;
  const aspect = known ? sprW / sprH : 0; // width / height of the source art
  const torsoOnly = !known || sprH / sprW < 1.6;
  const fraction = torsoOnly ? SPRITE_WAIST_UP_FRACTION : 1;
  let widthPx = containerWidthPx;
  let heightPxForSprite = heightPx * fraction;
  if (known && aspect > 0) {
    widthPx = heightPxForSprite * aspect;
    if (widthPx > containerWidthPx) {
      widthPx = containerWidthPx;
      heightPxForSprite = widthPx / aspect;
    }
  }
  return {torsoOnly, known, aspect, fraction, widthPx, heightPx: heightPxForSprite};
}

// A face anchor is honoured ONLY when explicitly calibrated on the cast
// member (both axes present and in range; 0–1 fractions or 0–100
// percents). It is used solely as the nod/tilt pivot for the whole
// sprite — never as a licence to draw a mouth/eye graphic at a guessed
// percentage of an uploaded PNG (that parked floating lips on chests).
function calibratedFaceAnchor(member) {
  const pick = (...values) => {
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue;
      const v = Number(value);
      if (!Number.isFinite(v)) continue;
      if (v > 0 && v <= 1) return v * 100;
      if (v > 1 && v <= 100) return v;
      return null;
    }
    return null;
  };
  const x = pick(member?.faceAnchorX, member?.spriteFaceAnchorX, member?.faceX);
  const y = pick(member?.faceAnchorY, member?.spriteFaceAnchorY, member?.faceY);
  return x !== null && y !== null ? {x, y} : null;
}

function CharacterFigure({member, heightPx, speaking, walking, facing, expression, lip, frame, phase, pose = 'standing', heldProp = '', seated = false, look = null}) {
  // Squash-and-stretch rides the measured amplitude: loud syllables stretch
  // (and the whole figure bobs a few px with the jaw), quiet ones settle.
  const squash = speaking ? Math.sin(frame * 0.32 + phase) * 0.6 + lip * 0.4 : 0;
  const squashX = 1 - squash * 0.045;
  const squashY = 1 + squash * 0.055;
  const lipBob = speaking ? -lip * heightPx * 0.012 : 0;
  // Multi-mouth slots: while speaking, the measured lip amplitude picks the
  // talking-open frame (normal syllables) or the talking-wide frame (loud
  // vowels/exclamations) when the cast member uploaded them; the neutral
  // sprite (or either slot as fallback) shows while listening.
  const mouthSlot = mouthSpriteForMember(member, {speaking, lip: speaking ? lip : 0});
  // Uploaded art always wins: whenever the member has uploaded PNG art it
  // is rendered (keyed clean, flipped/nodding/bouncing below); the
  // cel-shaded vector puppet performs ONLY when no sprite was uploaded.
  if (hasSpriteArt(member)) {
    // Custom sprite support: the uploaded art is keyed clean at load (pure
    // near-white / chroma-green backdrops stripped, see KeyedSprite above),
    // so it composites onto the set with no rectangle and the drop-shadow
    // follows the real silhouette. NO mouth/eye graphic is ever drawn at a
    // fixed percentage over an uploaded PNG — a guessed anchor parked
    // floating lips/brows on the character's chest or shirt. Instead the
    // flat art is animated as one clean piece: speech-driven
    // squash-and-stretch and bounce from the measured lip envelope,
    // whole-sprite head-nod/tilt and gesture sway, stride bobbing while
    // walking, a lean toward the active speaker, sitting/kneeling drops,
    // and a warm expressive glow while speaking. An explicitly calibrated
    // face anchor (calibratedFaceAnchor) may set the nod pivot only. A
    // waist-up/bust sprite keeps the rig's clipped lower legs behind it
    // (below the waist line only, see spriteLayoutFor) so feet land on the
    // floor — the uploaded art itself always renders on top, unreplaced.
    const spriteTilt = speaking ? Math.sin(frame * 0.16 + phase) * 2 : 0;
    const poseTilt = pose === 'bending' ? 12 : pose === 'leaning' ? 6 * (facing >= 0 ? 1 : -1) : pose === 'kneeling' ? 4 : 0;
    const poseDrop = pose === 'kneeling' ? heightPx * 0.1 : pose === 'sitting' || seated ? heightPx * 0.04 : 0;
    const strideLift = walking ? -Math.abs(Math.sin(frame * 0.5 + phase)) * heightPx * 0.022 : 0;
    const gazeX = Math.max(-1, Math.min(1, Number(look?.dx) || 0)) * heightPx * 0.008;
    const sipLift = Math.pow(Math.max(0, Math.sin(frame * 0.045 + phase * 2.7)), 6);
    const pickupLift = 0.5 + 0.5 * Math.sin(frame * 0.055 + phase * 2.2);
    const propIcon = (icon, left, top, liftPx = 0) => (
      <span style={{position: 'absolute', left, top, transform: `translate(-50%,-50%) translateY(${-liftPx}px)`,
        fontSize: heightPx * 0.085, lineHeight: 1, filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.5))'}}>{icon}</span>
    );
    const containerWidthPx = heightPx * 0.62;
    const layout = spriteLayoutFor(member, containerWidthPx, heightPx);
    const torsoOnly = layout.torsoOnly;
    const faceAnchor = calibratedFaceAnchor(member);
    const gestureSway = walking
      ? Math.sin(frame * 0.5 + phase) * heightPx * 0.01
      : speaking ? Math.sin(frame * 0.24 + phase * 2.1) * heightPx * 0.006 : Math.sin(frame * 0.05 + phase) * heightPx * 0.002;
    // Whole-sprite speech life (no drawn-on face): a gentle bounce riding
    // the syllable wave plus the lip-envelope bob above, and a head
    // nod/tilt that sways with the line's rhythm and facing.
    const speechBounce = speaking
      ? -Math.abs(Math.sin(frame * 0.32 + phase)) * heightPx * 0.008 - lip * heightPx * 0.006
      : 0;
    const headTilt = speaking
      ? Math.sin(frame * 0.16 + phase * 2.3) * 2.5 + lip * 2 * (facing >= 0 ? 1 : -1)
      : Math.sin(frame * 0.04 + phase * 1.9) * 1.2;
    const spriteFilter = speaking
      ? `drop-shadow(0 0 ${Math.round(14 + lip * 12)}px rgba(245,158,11,${(0.55 + lip * 0.4).toFixed(2)})) drop-shadow(0 8px 8px rgba(0,0,0,0.5))`
      : 'drop-shadow(0 8px 8px rgba(0,0,0,0.5))';
    const spriteStyle = layout.known
      ? {position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', width: layout.widthPx, height: layout.heightPx, objectFit: 'contain', display: 'block', filter: spriteFilter}
      : {position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', width: '100%', height: `${layout.fraction * 100}%`, objectFit: 'contain', display: 'block', filter: spriteFilter};
    return (
      <div style={{position: 'relative', width: containerWidthPx, height: heightPx,
        transform: `translate(${gazeX + gestureSway}px, ${lipBob + poseDrop + strideLift + speechBounce}px) rotate(${spriteTilt + poseTilt + headTilt}deg) scaleX(${facing * squashX}) scaleY(${squashY})`,
        transformOrigin: faceAnchor ? `${faceAnchor.x}% ${faceAnchor.y}%` : '50% 100%'}}>
        {torsoOnly && (
          // Waist-up art has no legs of its own: only the rig's lower legs
          // (clipped to below the sprite's waist line) sit behind it. The
          // uploaded sprite renders on top and is never covered or replaced.
          <div style={{position: 'absolute', inset: 0, clipPath: `inset(${layout.fraction * 100}% 0 0 0)`}}>
            <FullBodyArt member={member} speaking={speaking} walking={walking} facing={facing} expression={expression} lip={lip} frame={frame} phase={phase} pose={pose} heldProp={heldProp} seated={seated} look={look} />
          </div>
        )}
        {/* The uploaded art alone (base or talking mouth slot) — no overlay
            mouth/eyes/brows are drawn over it at any guessed percentage. A
            talking-slot-only member still shows that slot while listening. */}
        <KeyedSprite src={mouthSlot.src || member.spriteUrl || member.talkingOpenSprite || member.talkingWideSprite} style={spriteStyle} />
        {pose === 'holdingCup' && propIcon('☕', '68%', `${24 - sipLift * 7}%`)}
        {pose === 'holdingPhone' && propIcon('📱', '72%', '26%')}
        {pose === 'holdingNotebook' && propIcon('📓', '34%', '52%')}
        {pose === 'eating' && propIcon('🍽️', '50%', '64%')}
        {(pose === 'bending' || pose === 'kneeling') && propIcon('📓', '62%', `${88 - pickupLift * 16}%`)}
      </div>
    );
  }
  return (
    <div style={{width: heightPx * 0.5, height: heightPx, transform: `scaleX(${facing * squashX}) scaleY(${squashY})`, transformOrigin: '50% 100%'}}>
      <FullBodyArt member={member} speaking={speaking} walking={walking} facing={facing} expression={expression} lip={lip} frame={frame} phase={phase} pose={pose} heldProp={heldProp} seated={seated} look={look} />
    </div>
  );
}

function WeatherOverlay({weather, frame, fps, width}) {
  if (weather === 'rain') return <AbsoluteFill style={{pointerEvents: 'none', background: 'repeating-linear-gradient(105deg, transparent 0 18px, rgba(174,194,224,0.35) 18px 19px, transparent 19px 36px)', backgroundSize: '150px 150px', backgroundPosition: `0 ${(frame * 9) % 150}px`}} />;
  if (weather === 'snow') return <AbsoluteFill style={{pointerEvents: 'none', opacity: 0.9, backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.95) 2px, transparent 3px), radial-gradient(circle, rgba(255,255,255,0.65) 1.5px, transparent 2.5px)', backgroundSize: '70px 70px, 46px 46px', backgroundPosition: `0 ${(frame * 1.4) % 70}px, 0 ${(frame * 0.9) % 46}px`}} />;
  if (weather === 'fog') return <AbsoluteFill style={{pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(203,213,225,0.12), rgba(203,213,225,0.45) 70%, rgba(203,213,225,0.6))'}} />;
  if (weather === 'night') return <AbsoluteFill style={{pointerEvents: 'none', background: 'rgba(8,12,42,0.38)'}} />;
  if (weather === 'sunset') return <AbsoluteFill style={{pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(251,146,60,0.10), rgba(234,88,12,0.30))'}} />;
  if (weather === 'sunny') return <AbsoluteFill style={{pointerEvents: 'none', background: `radial-gradient(circle at 82% 12%, rgba(255,215,94,${0.25 + 0.05 * Math.sin(frame / fps)}) , transparent 32%)`}} />;
  void width;
  return null;
}

const CAMERA_SCALE = {
  wide: 1.02, 'wide-establishing': 1.02, medium: 1.16, 'medium-two-shot': 1.3,
  // close-up = tight chest-up reverse/reaction shot on the active speaker.
  'close-up': 1.78, 'over-shoulder': 1.42, aerial: 1.1, 'dramatic-zoom': 1.7, 'gabriel-duke-split': 1.18,
};
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - (1 - t) * (1 - t);
function easeOutBack(t) { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

// Stage 1 painted plate: a scene's own 1920x1080 hand-painted background
// (scene.backdropImageUrl / paintedBackgroundUrl from the Stage 1 generator)
// rendered cleanly full-bleed — no labels, no chrome — with a subtle
// cinematic pan/zoom (slow Ken Burns drift) across the segment so the
// painting feels alive under the cast. Direction alternates per scene and
// the drift eases in/out over the segment span; the scale never drops below
// a slight overscan, so the pan can never expose an edge.
function PaintedSceneBackground({src, frame, fps, segStart = 0, segEnd = null, sceneIndex = 0}) {
  const duration = Math.max(1, (Number(segEnd) || (segStart + Math.round(fps * 6))) - segStart);
  const t = easeInOut(clamp01((frame - segStart) / duration));
  const dir = (Math.max(0, Math.trunc(Number(sceneIndex) || 0)) % 2) === 0 ? 1 : -1;
  const scale = interpolate(t, [0, 1], [1.05, 1.13], clamped);
  const panX = interpolate(t, [0, 1], [-1.4 * dir, 1.4 * dir], clamped);
  const panY = interpolate(t, [0, 1], [0.7 * dir, -0.7 * dir], clamped);
  return (
    <AbsoluteFill style={{overflow: 'hidden', backgroundColor: '#0B0E14'}}>
      <Img
        src={src}
        style={{
          position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover',
          transform: `translate(${panX}%, ${panY}%) scale(${scale})`,
          transformOrigin: '50% 50%',
        }}
      />
    </AbsoluteFill>
  );
}
export const PaintedBackground = PaintedSceneBackground;

export function SitcomVideo(props) {
  const frame = useCurrentFrame();
  const {width, height, fps} = useVideoConfig();
  const cast = Array.isArray(props.cast) ? props.cast : [];
  const castById = Object.fromEntries(cast.map((m) => [m.id, m]));
  const scenes = Array.isArray(props.scenes) ? props.scenes : [];
  const segments = Array.isArray(props.segments) ? props.segments : [];
  const lines = Array.isArray(props.lines) ? props.lines : [];
  const segment = segments.find((s) => frame >= s.startFrame && frame < s.endFrame) ?? segments.at(-1) ?? null;
  const scene = scenes.find((s) => s.id === segment?.sceneId) ?? scenes.find((s) => s.name === segment?.sceneId) ?? scenes[0] ?? null;
  const lineIndex = lines.findIndex((l) => frame >= l.startFrame && frame < l.endFrame);
  const line = lineIndex >= 0 ? lines[lineIndex] : null;
  const speakingId = line?.speaker || null;
  const portrait = height > width;
  const unit = width / WIDESCREEN_WIDTH;
  const titleOpacity = interpolate(frame, [0, fps * 0.4, fps * 1.8, fps * 2.4], [0, 1, 1, 0], clamped);
  // Clean broadcast cartoon by default: the bottom black subtitle bar is
  // hidden unless the production explicitly asks for burned-in subtitles.
  const showSubtitles = props.showSubtitles === true || props.showCaptions === true;
  // Clean TV frame: props.watermark (sent by older projects) is deliberately
  // ignored — no badge is ever drawn on the picture.

  // --- Scene-accurate blocking: only this segment's cast is on stage. -----
  const shoulderLeftId = scene?.shoulderLeftId || '';
  const shoulderRightId = scene?.shoulderRightId || '';
  const shoulderIdSet = new Set([shoulderLeftId, shoulderRightId].filter(Boolean));
  const placementById = Object.fromEntries((scene?.placements ?? []).map((p) => [p.castId, p]));
  const segmentCastIds = (segment?.castIds ?? []).filter((id) => castById[id]);
  const nonShoulderPresent = segmentCastIds.filter((id) => !shoulderIdSet.has(id));
  const stageIds = nonShoulderPresent.length ? nonShoulderPresent
    : (scene?.placements ?? []).map((p) => p.castId).filter((id) => castById[id] && !shoulderIdSet.has(id));
  const spreadFor = (index, total) => (total <= 1 ? 50 : 20 + (index * 60) / Math.max(1, total - 1));
  // Equally proportioned casting: every on-stage character is exactly 58%
  // of frame height, and their target X positions are de-overlapped
  // deterministically (sorted left-to-right, minimum gap from the shared
  // figure width, then pulled back inside the right edge) so neighbours
  // can never intersect — whatever placements the scene was saved with.
  const charHeightPx = Math.round(height * 0.58);
  const minGapPct = Math.min(36, Math.max(9, ((charHeightPx * 0.52) / width) * 100));
  const desiredXs = stageIds.map((castId, i) => placementById[castId]?.x ?? spreadFor(i, stageIds.length));
  const resolvedXs = [...desiredXs];
  const xOrder = stageIds.map((_, i) => i).sort((a, b) => desiredXs[a] - desiredXs[b]);
  for (let k = 1; k < xOrder.length; k++) {
    const idx = xOrder[k], prev = xOrder[k - 1];
    if (resolvedXs[idx] < resolvedXs[prev] + minGapPct) resolvedXs[idx] = resolvedXs[prev] + minGapPct;
  }
  if (xOrder.length && resolvedXs[xOrder.at(-1)] > 94) {
    resolvedXs[xOrder.at(-1)] = 94;
    for (let k = xOrder.length - 2; k >= 0; k--) {
      const idx = xOrder[k], next = xOrder[k + 1];
      if (resolvedXs[idx] > resolvedXs[next] - minGapPct) resolvedXs[idx] = resolvedXs[next] - minGapPct;
    }
  }
  const targetXById = Object.fromEntries(stageIds.map((castId, i) => [castId, Math.min(94, Math.max(6, resolvedXs[i]))]));
  // AI segment clip for this segment, when Google AI Motion provided one:
  // segment.videoUrl (from sitcom-render) or a props-level clip list/map.
  const segmentIndex = segment ? segments.indexOf(segment) : -1;
  const aiClipEntry = Array.isArray(props.aiClips) ? props.aiClips[segmentIndex] : null;
  const aiVideoSrc = segment?.videoUrl || segment?.clipUrl || segment?.videoSrc ||
    (Array.isArray(props.aiSegmentVideos) ? props.aiSegmentVideos[segmentIndex] : null) ||
    (props.aiClips && !Array.isArray(props.aiClips) ? (props.aiClips[segment?.sceneId] || props.aiClips[segmentIndex]) : null) ||
    aiClipEntry?.videoUrl || aiClipEntry?.clipUrl || aiClipEntry?.url || aiClipEntry || null;
  const segStart = segment?.startFrame ?? 0;
  const tSeg = frame - segStart;
  const paintedSceneIndex = Math.max(0, scenes.findIndex((s) => s.id === scene?.id));
  const paintedSrc = scene?.backdropImageUrl || scene?.paintedBackgroundUrl || scene?.paintedBackdropUrl || '';
  const walkDur = Math.round(fps * 1.15);

  const figures = stageIds.map((castId, i) => {
    const member = castById[castId];
    const placement = placementById[castId] ?? {castId, x: spreadFor(i, stageIds.length), y: 88, scale: 1, expression: ''};
    const targetX = targetXById[castId] ?? placement.x;
    const startX = targetX < 50 ? -10 : 110;
    const wp = easeInOut(clamp01(tSeg / walkDur));
    let x = lerp(startX, targetX, wp);
    const walking = wp < 1 && tSeg > 0;
    const speaking = speakingId === castId;
    // Small step-in toward the scene partner while delivering the line.
    let stepping = false;
    if (speaking && line) {
      const stepT = clamp01((frame - line.startFrame) / (fps * 0.45));
      const others = stageIds.filter((id) => id !== castId).map((id) => (targetXById[id] ?? placementById[id]?.x ?? 50));
      const partnerX = others.length ? others.reduce((a, b) => a + b, 0) / others.length : 50;
      // Step in toward the partner only when the de-overlapped gap allows
      // it — the speaker never walks into a neighbour.
      const nearestGap = others.length ? Math.min(...others.map((ox) => Math.abs(ox - targetX))) : 99;
      const stepMag = nearestGap < minGapPct + 3 ? 0 : 2.4;
      x += (partnerX >= targetX ? 1 : -1) * stepMag * easeOut(stepT) * wp;
      stepping = stepT > 0 && stepT < 1;
    }
    // Exit blocking: when the next segment's cast does not include this
    // character, they walk off toward the nearest edge during the final
    // beat of the scene instead of vanishing at the cut.
    let exiting = false;
    const nextSegment = segments[segmentIndex + 1];
    const segEndFrame = segment?.endFrame ?? 0;
    if (nextSegment && Array.isArray(nextSegment.castIds) && nextSegment.castIds.length
      && !nextSegment.castIds.includes(castId) && segEndFrame > walkDur && frame >= segEndFrame - walkDur) {
      const exitT = easeInOut(clamp01((frame - (segEndFrame - walkDur)) / walkDur));
      x = lerp(targetX, targetX < 50 ? -10 : 110, exitT);
      exiting = exitT > 0;
    }
    // Equally proportioned TV framing: exactly 58% of frame height for
    // every character, whatever the saved placement scale was.
    const charH = charHeightPx;
    void portrait;
    const strideBob = walking || exiting
      ? -Math.abs(Math.sin(frame * 0.5 + i * 1.7)) * 9 * unit * (portrait ? 0.7 : 1)
      : speaking
        ? -Math.abs(Math.sin(frame * 0.32 + i)) * 10 * unit
        : Math.sin(frame * 0.045 + i * 2.1) * 2.5 * unit;
    // Conversation auto-flip: face the CURRENT speaker (or the nearest
    // scene partner while speaking) using the de-overlapped animated stage
    // positions — never the raw saved placements, which can disagree with
    // where figures actually stand. The flip sweeps smoothly (scaleX through
    // 0) over the first ~0.22s of a new line instead of popping.
    const facingForSpeaker = (spkId) => {
      if (!spkId) return conversationFacing({selfX: targetX});
      if (spkId === castId) {
        const others = stageIds.filter((id) => id !== castId);
        if (!others.length) return conversationFacing({selfX: targetX, speaking: true});
        const nearest = others.reduce((bestId, id) =>
          Math.abs((targetXById[id] ?? 50) - targetX) < Math.abs((targetXById[bestId] ?? 50) - targetX) ? id : bestId, others[0]);
        return conversationFacing({selfX: targetX, speaking: true, partnerX: targetXById[nearest] ?? 50});
      }
      const spkIsShoulder = spkId === shoulderLeftId || spkId === shoulderRightId;
      const spkX = spkIsShoulder ? (targetXById.NOAH ?? targetX) : (targetXById[spkId] ?? placementById[spkId]?.x ?? null);
      return conversationFacing({selfX: targetX, speakerX: spkX});
    };
    let desiredFacing = facingForSpeaker(speakingId);
    if (walking && !speaking) desiredFacing = facingToward(x, targetX, desiredFacing);
    if (exiting) desiredFacing = targetX < 50 ? -1 : 1;
    const prevLineForFlip = lineIndex > 0 ? lines[lineIndex - 1] : null;
    const prevDesiredFacing = prevLineForFlip ? facingForSpeaker(prevLineForFlip.speaker || null) : desiredFacing;
    const flipT = line ? clamp01((frame - (line.startFrame ?? 0)) / Math.max(1, fps * 0.22)) : 1;
    const facing = flipScaleAt(prevDesiredFacing, desiredFacing, flipT);
    // Body language: authored placement pose / renderer-derived line pose /
    // furniture seating (booth, pews, car seats…) decide sit/sip/eat/kneel.
    const seating = scene?.world?.seating || scene?.seating || '';
    const derived = deriveStageAction({
      text: speaking ? (line?.text ?? '') : '',
      placementPose: placement.pose ?? '',
      seating,
      propNames: (scene?.props ?? []).map((p) => p.name),
    });
    const act = speaking && line?.pose
      ? {pose: line.pose, heldProp: line.heldProp || derived.heldProp}
      : derived;
    // Articulated hand props the dialogue is about: a phone lifted to the
    // ear/eye-line or a notebook cradled at the chest (from the beat's prop
    // tag or its text), unless a full-body pose (kneel/bend/walk/sit) owns
    // the beat. Coffee cup and plate flow through the derived pose above.
    const beatPropText = speaking ? `${line?.prop ?? ''} ${line?.text ?? ''}` : '';
    const phoneBeat = speaking && /\bphone\b|cell ?phone|text me/i.test(beatPropText)
      && !['kneeling', 'bending', 'walking', 'sitting'].includes(act.pose);
    const notebookBeat = speaking && !phoneBeat && /notebook|journal/i.test(beatPropText)
      && !['kneeling', 'bending', 'walking', 'sitting'].includes(act.pose);
    const pose = (walking || stepping || exiting) ? 'walking'
      : phoneBeat ? 'holdingPhone' : notebookBeat ? 'holdingNotebook' : act.pose;
    const heldProp = phoneBeat ? 'Phone' : notebookBeat ? 'Notebook'
      : (typeof act.heldProp === 'string' ? act.heldProp : (act.heldProp?.name ?? ''));
    const seated = pose === 'sitting' || (SITTING_SEATING.includes(seating) && ['holdingCup', 'eating', 'gesturing'].includes(pose) && placement.pose !== 'standing');
    // Eye-line: an authored per-beat eyeLineTarget wins (a cast ID, partner,
    // camera, prop, or a shoulder); otherwise speakers look at their partner
    // and listeners track the speaker (UP for Gabriel/Duke on Noah's shoulders).
    let look = {dx: 0, dy: 0};
    if (speaking) {
      const beatTarget = String(line?.eyeLineTarget ?? '').trim();
      if (beatTarget === 'camera') {
        look = {dx: 0, dy: 0};
      } else if (beatTarget === 'prop') {
        look = {dx: 0, dy: 1};
      } else if (beatTarget === 'shoulder-left' || beatTarget === 'shoulder-right') {
        look = {dx: beatTarget === 'shoulder-left' ? -0.8 : 0.8, dy: -1};
      } else if (beatTarget && beatTarget !== 'partner' && targetXById[beatTarget] !== undefined) {
        look = eyeLineToward({fromX: targetX, toX: targetXById[beatTarget], speakerSpeaking: true});
      } else {
        const othersX = stageIds.filter((id) => id !== castId).map((id) => targetXById[id] ?? placementById[id]?.x ?? 50);
        const partnerX = othersX.length ? othersX.reduce((a, b) => a + b, 0) / othersX.length : targetX + 20;
        look = eyeLineToward({fromX: targetX, toX: partnerX, speakerSpeaking: true});
      }
    } else if (speakingId) {
      const spkIsShoulder = speakingId === shoulderLeftId || speakingId === shoulderRightId;
      const spkX = spkIsShoulder ? (targetXById.NOAH ?? targetX) : (targetXById[speakingId] ?? placementById[speakingId]?.x ?? 50);
      look = eyeLineToward({fromX: targetX, toX: spkX, speakerIsShoulder: spkIsShoulder, speakerSpeaking: true});
    }
    const expression = speaking ? (line?.expression || expressionForLineText(line?.text)) : (placement.expression || member.expression || 'default');
    return {
      member, placement, x, targetX, charH, walking: walking || stepping || exiting, speaking, facing, expression, pose, heldProp, seated, look,
      bob: strideBob, phase: i * 1.37, lip: speaking ? lineLip(line, frame, i * 1.37) : 0,
      feetY: placement.y,
    };
  });
  const figureById = Object.fromEntries(figures.map((f) => [f.member.id, f]));
  // Gabriel/Duke anchor ONLY to Noah — never to whoever happens to be
  // first on stage. No Noah figure ⇒ no shoulder spirits at all.
  const noahAnchor = figureById.NOAH ?? null;
  const anchor = noahAnchor;
  const noahOnStage = Boolean(noahAnchor && stageIds.includes('NOAH'));
  // Noah's LIVE shoulder point this frame: animated x (walk-in/step-in/
  // exit included) and y from his feet line plus his current bob/pose
  // drop, raised to the shoulder line (0.68 of his height above feet).
  const noahShoulder = noahAnchor ? {
    x: noahAnchor.x,
    y: noahAnchor.feetY
      - (noahAnchor.charH * 0.68 / height) * 100
      + ((noahAnchor.bob ?? 0) / height) * 100
      + (noahAnchor.pose === 'kneeling' ? 0.1 : noahAnchor.seated || noahAnchor.pose === 'sitting' ? 0.04 : 0) * (noahAnchor.charH / height) * 100,
  } : null;

  // --- Prime-time sitcom camera: HARD CUT on every speaker change between
  // Wide Establishing (scene-opening beat), Medium Two-Shot (speaker +
  // partner) and tight chest-up reverse/reaction Close-Up on the speaker.
  // Authored special shots (dramatic-zoom, over-shoulder, gabriel-duke-split,
  // aerial) and an authored close-up/two-shot held by a continuing speaker
  // survive; generic wide/medium framing is re-cut by primeTimeShotForBeat.
  const segmentLines = segment
    ? lines.filter((l) => (l.startFrame ?? 0) >= segStart && (l.startFrame ?? 0) < (segment.endFrame ?? Number.POSITIVE_INFINITY))
    : lines;
  const segmentLineIndex = line ? Math.max(0, segmentLines.indexOf(line)) : 0;
  const prevSegmentLine = segmentLineIndex > 0 ? segmentLines[segmentLineIndex - 1] : null;
  const authoredShot = line?.shot ?? scene?.cameraShot ?? scene?.camera ?? 'wide-establishing';
  const speakerChangedShot = Boolean(line && prevSegmentLine && (prevSegmentLine.speaker || null) !== (line.speaker || null));
  const primeShot = primeTimeShotForBeat({
    indexInBlock: segmentLineIndex,
    speaker: speakingId,
    previousSpeaker: prevSegmentLine?.speaker ?? null,
    presentCount: Math.max(1, figures.length),
  });
  const baseShot = !line || PRIME_TIME_SPECIAL_SHOTS.has(authoredShot) ? authoredShot
    : speakerChangedShot || segmentLineIndex === 0 || !['medium-two-shot', 'close-up'].includes(authoredShot) ? primeShot
    : authoredShot;
  const shotFocus = (shot, speakerId) => {
    const spkFig = speakerId ? figureById[speakerId] : null;
    if (shot === 'close-up' && spkFig) return {x: spkFig.x, y: Math.max(18, spkFig.feetY - 44)};
    if (shot === 'medium-two-shot' || shot === 'over-shoulder' || shot === 'gabriel-duke-split') {
      const a = spkFig ?? anchor;
      const b = anchor && a !== anchor ? anchor : figures.find((f) => f !== a);
      const fx = a && b ? (a.x + b.x) / 2 : (a?.x ?? 50);
      const fy = a ? Math.max(20, a.feetY - 36) : 45;
      return {x: fx, y: fy};
    }
    return {x: 50, y: 46};
  };
  const prevLine = lineIndex > 0 ? lines[lineIndex - 1] : null;
  const curFocus = shotFocus(baseShot, speakingId);
  const curScale = CAMERA_SCALE[baseShot] ?? 1.02;
  let camScale = curScale;
  let camX = curFocus.x;
  let camY = curFocus.y;
  // Fast sitcom cut: the new framing lands within ~2 frames of the beat
  // change (a hard cut with a whisper of punch-in), never a slow push.
  const cutWindow = Math.max(2, Math.round(fps * 0.07));
  if (prevLine && frame - (line?.startFrame ?? 0) < cutWindow) {
    const t = easeOut(clamp01((frame - (line?.startFrame ?? 0)) / cutWindow));
    const prevShot = prevLine.shot ?? 'wide-establishing';
    const prevFocus = shotFocus(prevShot, prevLine.speaker || null);
    const prevScale = CAMERA_SCALE[prevShot] ?? 1.02;
    camScale = lerp(prevScale, curScale, t);
    camX = lerp(prevFocus.x, curFocus.x, t);
    camY = lerp(prevFocus.y, curFocus.y, t);
  }
  if (baseShot === 'dramatic-zoom') camScale = 1.55 + 0.18 * Math.sin(frame * 0.02);
  // Long lines (>4s) get a slow push-in reframing mid-line — the same
  // never-sit-still discipline as the broadcast renderer — instead of one
  // frozen framing for the whole speech.
  if (line && baseShot !== 'dramatic-zoom' && (line.endFrame ?? 0) - (line.startFrame ?? 0) > fps * 4) {
    camScale *= 1 + 0.05 * clamp01((frame - (line.startFrame ?? 0)) / Math.max(1, (line.endFrame ?? 0) - (line.startFrame ?? 0)));
  }

  // --- Clean sitcom establishing card at every scene transition: the new
  // location names itself over the opening Wide Establishing shot for ~2s
  // (segment.locationCard from sitcom-render). Scene 1's card waits for the
  // opening title to fade. The card rides above both the 2D stage and any
  // Google AI Motion clip, fading in/out like a classic TV lower-third.
  const cardSeconds = Math.max(0.8, Number(segment?.locationCardSeconds) || 2);
  const cardStartFrame = segStart + (segmentIndex === 0 ? Math.round(fps * 2.4) : 0);
  const cardAge = frame - cardStartFrame;
  const cardText = String(segment?.locationCard || scene?.name || '').trim();
  const cardOpacity = segment && cardText && cardAge >= 0 && cardAge < fps * cardSeconds
    ? interpolate(cardAge, [0, fps * 0.35, fps * (cardSeconds - 0.45), fps * cardSeconds], [0, 1, 1, 0], clamped)
    : 0;

  return (
    <AbsoluteFill style={{backgroundColor: '#050608', overflow: 'hidden', fontFamily: 'Arial, sans-serif'}}>
      {scene ? (
        aiVideoSrc ? (
          <AbsoluteFill style={{overflow: 'hidden'}}>
            <OffthreadVideo src={aiVideoSrc} muted style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover'}} />
          </AbsoluteFill>
        ) : (
        <AbsoluteFill style={{transform: `scale(${camScale})`, transformOrigin: `${camX}% ${camY}%`}}>
          {paintedSrc
            ? <PaintedSceneBackground src={paintedSrc} frame={frame} fps={fps} segStart={segStart} segEnd={segment?.endFrame} sceneIndex={paintedSceneIndex} />
            : <BackdropArt preset={scene.backdropPreset} name={scene.name} scene={scene} frame={frame} />}
          <WeatherOverlay weather={scene.weather} frame={frame} fps={fps} width={width} />
          {(scene.props ?? []).map((prop) => (
            <div key={prop.id} style={{position: 'absolute', left: `${prop.x}%`, top: `${prop.y}%`, transform: 'translate(-50%,-92%)',
              fontSize: width * 0.034 * (prop.scale ?? 1), lineHeight: 1, filter: 'drop-shadow(0 6px 6px rgba(0,0,0,0.45))', zIndex: 3}}>{prop.icon}</div>
          ))}
          {figures.map((fig) => (
            <div key={fig.member.id} style={{position: 'absolute', left: `${fig.x}%`, top: `${fig.feetY}%`, zIndex: 4,
              transform: 'translate(-50%,-100%)', display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
              {/* Contact shadow stays planted at the feet while the body
                  bobs/strides above it (lift shrinks + fades it). */}
              <GroundShadow widthPx={fig.charH} heightPx={fig.charH}
                lift={clamp01(-fig.bob / Math.max(1, height * 0.022))}
                wide={fig.pose === 'sitting' || fig.seated || fig.pose === 'kneeling'} />
              <div style={{transform: `translateY(${fig.bob}px)`, display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
                <CharacterFigure member={fig.member} heightPx={fig.charH} speaking={fig.speaking} walking={fig.walking}
                  facing={fig.facing} expression={fig.expression} lip={fig.lip} frame={frame} phase={fig.phase}
                  pose={fig.pose} heldProp={fig.heldProp} seated={fig.seated} look={fig.look} />
              </div>
            </div>
          ))}
          {noahOnStage && noahShoulder && [[shoulderLeftId, -1], [shoulderRightId, 1]].map(([castId, side]) => {
            const member = castById[castId];
            // Hidden automatically whenever Noah is not (yet/any longer)
            // on stage — including mid walk-off past the stage edge. The
            // scene shoulder slots are authoritative; legacy segments
            // whose castIds omit the spirits still pop them in beside Noah.
            if (!member || !castId || noahAnchor.x < 3 || noahAnchor.x > 97) return null;
            const speaking = speakingId === castId;
            const popT = clamp01((tSeg - (side < 0 ? 0 : fps * 0.18)) / (fps * 0.45));
            const popScale = Math.max(0.001, easeOutBack(popT));
            let pulse = 1;
            if (speaking && line) {
              const p = clamp01((frame - line.startFrame) / (fps * 0.4));
              pulse = 1 + 0.2 * Math.sin(p * Math.PI) * (1 - p);
            }
            const shoulderH = anchor.charH * 0.37;
            // Directly relative to Noah's live shoulder point: centre the
            // spirit half-on his shoulder (half his width + half the
            // spirit's width, overlapped slightly so it sits ON him).
            const anchorWFactor = hasSpriteArt(anchor.member) ? 0.62 : 0.5;
            const spiritWFactor = hasSpriteArt(member) ? 0.62 : 0.5;
            const anchorWPct = (anchor.charH * anchorWFactor / width) * 100;
            const shoulderWPct = (shoulderH * spiritWFactor / width) * 100;
            const x = Math.max(5, Math.min(95, noahShoulder.x + side * ((anchorWPct + shoulderWPct) / 2) * 0.84));
            const feetPct = noahShoulder.y + (shoulderH / height) * 100 * 0.08;
            const floatBob = speaking ? -Math.abs(Math.sin(frame * 0.4)) * 12 * unit : Math.sin(frame * 0.09 + side * 2) * 4 * unit;
            // Shoulder spirits face whoever is speaking (Noah while they
            // deliver their own line), falling back to facing Noah inward.
            const spiritTargetX = speaking ? noahAnchor.x : (speakingId && figureById[speakingId] ? figureById[speakingId].x : noahAnchor.x);
            const spiritFacing = facingToward(x, spiritTargetX, side < 0 ? 1 : -1);
            return (
              <div key={castId} style={{position: 'absolute', zIndex: 20, left: `${x}%`, top: `${feetPct}%`,
                transform: `translate(-50%,-100%) translateY(${floatBob}px) scale(${popScale * pulse})`,
                display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
                {/* Soft shadow where the hovering spirit meets Noah's shoulder. */}
                <GroundShadow widthPx={shoulderH} heightPx={shoulderH} soft wide
                  lift={clamp01(-floatBob / Math.max(1, height * 0.012))} />
                <CharacterFigure member={member} heightPx={shoulderH} speaking={speaking} walking={false}
                  facing={spiritFacing} expression={speaking ? (line?.expression || expressionForLineText(line?.text)) : (member.expression || 'default')}
                  lip={speaking ? lineLip(line, frame, side * 1.9) : 0} frame={frame} phase={side * 1.9}
                  pose={speaking ? (line?.pose || 'gesturing') : 'standing'}
                  look={{dx: speaking ? -side * 0.85 : -side * 0.5, dy: speaking ? 0.75 : 0.4}} />
              </div>
            );
          })}
        </AbsoluteFill>
        )
      ) : (
        <AbsoluteFill style={{display: 'grid', placeItems: 'center', color: '#F3F4F6', fontSize: 40, fontWeight: 700}}>THE GOOD SIDE</AbsoluteFill>
      )}

      {props.format === 'news' && (
        <div style={{position: 'absolute', left: width * 0.03, top: height * 0.035, zIndex: 25, background: '#B91C1C', color: '#FFFFFF',
          fontWeight: 800, fontSize: Math.max(16, width * 0.016), padding: `${height * 0.008}px ${width * 0.012}px`, borderRadius: 8, letterSpacing: '0.06em'}}>
          🔴 NEW HOPE EVENING NEWS
        </div>
      )}

      {cardOpacity > 0 && (
        <div style={{position: 'absolute', left: width * 0.035, bottom: height * 0.17, zIndex: 26, opacity: cardOpacity,
          pointerEvents: 'none', maxWidth: '72%',
          background: 'linear-gradient(135deg, rgba(8,10,16,0.82), rgba(8,10,16,0.62))',
          border: '1px solid rgba(251,191,36,0.55)', borderLeft: `${Math.max(3, width * 0.004)}px solid #FBBF24`,
          borderRadius: 10, padding: `${height * 0.014}px ${width * 0.016}px`, backdropFilter: 'blur(2px)'}}>
          <div style={{fontSize: Math.max(12, width * (portrait ? 0.03 : 0.0125)), fontWeight: 800, letterSpacing: '0.28em', color: '#FBBF24'}}>
            THE GOOD SIDE · NEW HOPE
          </div>
          <div style={{marginTop: height * 0.006, fontSize: Math.max(20, width * (portrait ? 0.052 : 0.026)), fontWeight: 900, lineHeight: 1.12, color: '#FFFFFF', textShadow: '0 3px 10px rgba(0,0,0,0.8)'}}>
            {cardText}
          </div>
        </div>
      )}

      {line && showSubtitles && (
        <div style={{position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 28, textAlign: 'center',
          padding: `${height * (portrait ? 0.05 : 0.038)}px ${width * 0.07} ${height * 0.016}px`,
          background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.42) 52%, rgba(0,0,0,0.72) 100%)'}}>
          <span style={{color: '#FFFFFF', fontWeight: 800, fontSize: Math.max(20, width * (portrait ? 0.034 : 0.021)), lineHeight: 1.28,
            WebkitTextStroke: `${Math.max(1.2, width * 0.0011)}px rgba(0,0,0,0.92)`,
            textShadow: '2px 2px 0 rgba(0,0,0,0.9), -2px 2px 0 rgba(0,0,0,0.9), 2px -2px 0 rgba(0,0,0,0.9), -2px -2px 0 rgba(0,0,0,0.9), 0 3px 8px rgba(0,0,0,0.85)'}}>
            <span style={{color: '#FBBF24'}}>{line.speakerName ?? line.speaker}: </span>{line.text}
          </span>
        </div>
      )}

      {titleOpacity > 0 && (
        <AbsoluteFill style={{opacity: titleOpacity, background: 'rgba(4,6,10,0.55)', display: 'grid', placeItems: 'center', zIndex: 40}}>
          <div style={{textAlign: 'center', color: '#FFFFFF', padding: '0 6%'}}>
            <div style={{fontSize: Math.max(30, width * 0.052), fontWeight: 900, letterSpacing: '0.04em', textShadow: '0 6px 24px rgba(0,0,0,0.7)'}}>
              {props.title || 'THE GOOD SIDE'}
            </div>
            <div style={{marginTop: height * 0.02, fontSize: Math.max(16, width * 0.018), fontWeight: 700, color: '#FDE68A', letterSpacing: '0.22em'}}>
              WESTERN WILDLIFE STUDIO
            </div>
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
}
