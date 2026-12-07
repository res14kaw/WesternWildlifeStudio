const canvasWidth=1000;
const canvasHeight=562;

const harbor=`
  <defs>
    <linearGradient id="handoff-sky" x2="0" y2="1" gradientUnits="objectBoundingBox">
      <stop stop-color="#20364f"/><stop offset=".67" stop-color="#87a4a3"/><stop offset="1" stop-color="#d6ae86"/>
    </linearGradient>
    <linearGradient id="handoff-water" x2="0" y2="1" gradientUnits="objectBoundingBox">
      <stop stop-color="#527c82"/><stop offset="1" stop-color="#263f50"/>
    </linearGradient>
    <linearGradient id="handoff-stone" x2="1" y2="0" gradientUnits="objectBoundingBox">
      <stop stop-color="#686f70"/><stop offset=".65" stop-color="#92908a"/><stop offset="1" stop-color="#626969"/>
    </linearGradient>
    <radialGradient id="handoff-window-glow">
      <stop stop-color="#f9c477" stop-opacity=".45"/><stop offset="1" stop-color="#f9c477" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1000" height="562" fill="url(#handoff-sky)"/>
  <path d="M0 174c145-18 291 8 390 2s234-29 382-9 172 9 228 0" fill="none" stroke="#d9bda1" stroke-width="13" opacity=".28"/>
  <path d="M0 246h1000v316H0z" fill="url(#handoff-water)"/>
  <path d="m0 255 57-13 33 5 42-17 84 22 78-4 36 17H0zm1000-31-46 18-58-4-74 24h178z" fill="#52727b"/>
  <path d="M0 294h176m32 0h50m-136 29h223m53-32h238m-54 32h238m-593 40h104m-322 8h153" stroke="#bfd0c1" stroke-width="3" opacity=".28" stroke-linecap="round"/>
  <path d="M0 537 49 516 128 512 216 482 312 498l120-41 144 4 98-42 113 5 85-59 128-20v217H0Z" fill="#324855"/>
  <path d="m690 451 60-29 50 14 102-61 98-18v205H621z" fill="#576268"/>
  <path d="m796 450 106-75 98-18v69l-112 39-96 45z" fill="#717571"/>
  <path d="m810 387 22-250 108 0 28 235-52 24z" fill="url(#handoff-stone)" stroke="#45575d" stroke-width="4"/>
  <path d="m827 144 133 0-11-22-112 0z" fill="#44525d"/>
  <path d="M838 120V90h105v30zm-16-27 66-41 69 41z" fill="#374955" stroke="#273e4d" stroke-width="4" stroke-linejoin="round"/>
  <path d="M850 94h22v22h-22zm28 0h22v22h-22zm28 0h22v22h-22z" fill="#ffbf71"/>
  <path d="M833 178h94m-98 38h102m-105 39h119m-125 38h126m-131 39h139" fill="none" stroke="#53636a" stroke-opacity=".53" stroke-width="3"/>
  <path d="M866 383v-69a25 25 0 0 1 50 0v76z" fill="#3a444e"/>
  <path d="M874 384v-69a17 17 0 0 1 34 0v74z" fill="#bf8255"/>
  <circle cx="891" cy="314" r="73" fill="url(#handoff-window-glow)"/>
  <path d="m877 371 27 2m-27 6 27 2" stroke="#d9985d" stroke-width="2"/>
  <path d="M927 273h16v28h-16z" fill="#863e40" stroke="#39444b" stroke-width="3"/>
  <path d="m926 273 9-9 9 9m-9 7v14" fill="none" stroke="#ffc87a" stroke-width="3"/>
  <path d="M0 478c229-23 418-18 609 7l-9 18c-212-15-393-9-600 16z" fill="#455757"/>
  <path d="m3 513 112-17m131-9 112 1m441-7 70-35m32-2 99-35" stroke="#8a8172" stroke-width="4" stroke-linecap="round" opacity=".42"/>`;

const ferryman=`
  <path d="M183 562c1-118 25-199 68-247 20-23 50-35 91-38 27 4 56 31 63 63 4 90 22 161 26 222Z" fill="#2c686c" stroke="#243d49" stroke-width="6"/>
  <path d="M184 562c13-126 35-205 75-242l28-21c-39 70-46 165-52 263z" fill="#224f5b"/>
  <path d="M275 304c35-21 64-30 90-5l-6 45c-34-14-58-21-93-8z" fill="#377e77"/>
  <path d="M307 259v47l28 21 24-28-9-53z" fill="#bd7d67" stroke="#443d45" stroke-width="3"/>
  <path d="M278 299l32-20 34 35 17-30 25 20-16 42-26-22-36 16z" fill="#28555f" stroke="#29474f" stroke-width="3" stroke-linejoin="round"/>
  <path d="M336 334c-12 79-12 146-8 214" fill="none" stroke="#244d54" stroke-width="4"/>
  <path d="M322 373h5m-9 38h5m-8 44h5m-6 44h5" stroke="#c39561" stroke-width="5" stroke-linecap="round"/>
  <path d="M267 226c-4-33 13-68 44-78 26-9 54 5 64 26 4 9 5 24 7 30l12 13c4 4 2 9-4 10l-10 3-2 20c-2 16-14 23-31 22-42-3-67-26-80-46Z" fill="#dd9d7a" stroke="#493b3e" stroke-width="4"/>
  <path d="M270 222c5 25 28 41 51 47s39 8 53-5l5-12-9 1c-20 4-33-10-40-26l-23-8z" fill="#9d4e3a"/>
  <path d="M363 229c5-4 13-4 17 1l-2 7-14-2Z" fill="#a7583d"/>
  <path d="M272 235c-22-12-23-41-11-61l-11 1c9-23 37-40 63-41 25 0 47 10 64 29l-16 2 12 14c-14-1-29-5-42-11-6 14-15 27-28 36-12-10-24-2-26 7z" fill="#a85d43" stroke="#5d413c" stroke-width="4" stroke-linejoin="round"/>
  <path d="M263 176c21-28 47-34 71-29-18 4-33 11-43 25m33-18 29 9" fill="none" stroke="#e69a5e" stroke-width="4" stroke-linecap="round"/>
  <path d="M285 208c-14-8-22 8-10 21 6 8 17 7 23 3" fill="#dd9d7a" stroke="#56404a" stroke-width="3"/>
  <path d="M283 220c3-5 7-5 11-3m53-18 15 1m-4 42h12" fill="none" stroke="#68423b" stroke-width="3" stroke-linecap="round"/>
  <path d="M348 208c7-3 15-3 19 0" fill="none" stroke="#513943" stroke-width="3" stroke-linecap="round"/>
  <circle cx="358" cy="211" r="3" fill="#243b47"/>
  <g transform="translate(0 -37)">
    <path d="M295 330c15 3 30 18 42 34l99-8 18 43c-42 17-111 26-146 21-29-8-48-38-54-57-5-14 15-40 41-33Z" fill="#397d75" stroke="#254954" stroke-width="5"/>
    <path d="M265 359c15 29 40 46 72 47l103-17-2 13c-41 12-94 21-130 18-23-6-39-27-47-44z" fill="#306367"/>
    <path d="m431 359 17-4 15 38-16 5z" fill="#28535c" stroke="#274952" stroke-width="3"/>
    <path d="M448 359c10-5 20-9 31-9l15 8c3 2 3 7-1 8l-14-2 10 8c3 5 0 9-4 10l-15-2c-5 7-13 9-16 8z" fill="#df9f7c" stroke="#654946" stroke-width="3" stroke-linejoin="round"/>
  </g>`;

const keeper=`
  <path d="M570 562c6-60 17-168 51-229 19-34 39-54 76-59 61 1 106 18 134 63 30 48 53 140 55 225Z" fill="#523f55" stroke="#343744" stroke-width="6"/>
  <path d="M781 310c48 32 74 126 82 252h-35c-2-118-23-196-60-239z" fill="#463a4d"/>
  <path d="M659 253v44l20 28 37-25 7-65z" fill="#bc846b" stroke="#54424a" stroke-width="3"/>
  <path d="M643 301c22-20 59-27 88-18l17 26c-22 33-57 57-96 52l-24-21z" fill="#dac5a3" stroke="#726364" stroke-width="3" stroke-linejoin="round"/>
  <path d="M698 328c17 2 28-6 45-19l22 30-12 147-28 22-21-34z" fill="#ceb28d" stroke="#736372" stroke-width="3" stroke-linejoin="round"/>
  <path d="m717 472 7 27m2-25 7 24m3-25 6 21" stroke="#aa8b73" stroke-width="3" stroke-linecap="round"/>
  <ellipse cx="759" cy="192" rx="23" ry="28" fill="#929ba7" stroke="#596372" stroke-width="4"/>
  <path d="M766 170q16 17 4 38" fill="none" stroke="#b8bfca" stroke-width="3" stroke-linecap="round"/>
  <path d="M654 173c13-26 51-37 76-16 20 17 25 37 21 57-6 32-30 56-58 60-29 3-44-18-48-40l-13-5c-4-2-4-8 1-11l14-11c1-10 2-22 7-34Z" fill="#d5a18a" stroke="#514754" stroke-width="4"/>
  <path d="M650 188c-4-24 11-39 35-45 31-8 54 4 73 25 20 23 13 57-6 75-10 10-18 9-28 9 19-15 20-40 13-50-10-10-20 1-23 12l-11 2-8-18c-9-4-19-16-24-28-6 11-12 18-21 18Z" fill="#a3aab3" stroke="#596372" stroke-width="4" stroke-linejoin="round"/>
  <path d="M662 166c24-23 66-16 85 8m-65-5c9 14 24 20 44 23m-48-23c2 9 7 18 13 23" fill="none" stroke="#d7d9d7" stroke-width="5" stroke-linecap="round"/>
  <path d="M710 209c5-14 23-15 27-1 4 12-4 22-17 23" fill="#ddb096" stroke="#6b5360" stroke-width="3"/>
  <path d="M721 217c4-5 9-6 12-2" fill="none" stroke="#8d635c" stroke-width="3" stroke-linecap="round"/>
  <path d="M645 200h24c10 0 13 12 6 18-5 4-23 3-28-2-4-4-4-11-2-16zm32 5 35-4" fill="none" stroke="#635157" stroke-width="3.5" stroke-linejoin="round"/>
  <circle cx="659" cy="210" r="3" fill="#303d4b"/>
  <path d="M653 242c7 5 13 3 18-2m-10-16 12 1m-10 23 7-1" fill="none" stroke="#956657" stroke-width="2.5" stroke-linecap="round"/>
  <g transform="translate(0 -37)">
    <path d="M653 326c27-17 51 7 47 35-4 19-23 31-47 31l-88-8-4-45 66-4z" fill="#725c72" stroke="#483745" stroke-width="5"/>
    <path d="M587 372l73 7c17 2 32-5 42-18-7 22-20 33-50 34l-74-7z" fill="#5c475e"/>
    <path d="m562 339 17-1 6 47-19-1z" fill="#d8b594" stroke="#635763" stroke-width="3"/>
    <path d="M567 342c-10-2-21-4-32-3l-17 9c-5 3-4 9 2 9l15-4-10 11c-3 4 0 9 5 8 12-5 24 7 35 4z" fill="#d5a18a" stroke="#69515b" stroke-width="3" stroke-linejoin="round"/>
  </g>`;

const envelope=`
  <g transform="translate(0 -37)">
    <g id="lantern-envelope-handoff" transform="translate(500 357) rotate(-8)">
      <rect x="-49" y="-25" width="102" height="63" rx="5" fill="#263b46" opacity=".36"/>
      <rect x="-53" y="-31" width="106" height="64" rx="5" fill="#f0cb66" stroke="#815735" stroke-width="3"/>
      <path d="m-51 28 39-26m63 26L12 2" fill="none" stroke="#bd8b43" stroke-width="2.5"/>
      <path d="m-51-28 46 35c3 3 7 3 10 0l45-35Z" fill="#ffe39b" stroke="#ae773d" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="0" cy="8" r="8" fill="#9e453b" stroke="#7b403a" stroke-width="1.5"/>
      <path d="m-2 8 2-2 2 2-2 2z" fill="#d88363"/>
    </g>
    <path d="m451 362 15-4c6-1 8 5 3 8l-14 6z" fill="#e5a786" stroke="#8f6556" stroke-width="2" stroke-linejoin="round"/>
    <path d="m562 352-18 2c-4 0-5 5-1 7l18 2z" fill="#d7a58c" stroke="#987569" stroke-width="2" stroke-linejoin="round"/>
  </g>`;

export function lanternHandoffLayers({width,height}) {
  return `<g transform="scale(${width/canvasWidth} ${height/canvasHeight})">${harbor}${ferryman}${keeper}${envelope}</g>`;
}
