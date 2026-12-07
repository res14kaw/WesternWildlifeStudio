const sceneWidth=1000;
const sceneHeight=562;

export function lanternClosingLayers({width=sceneWidth,height=sceneHeight}={}) {
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0) {
    throw new TypeError('The closing illustration needs a positive canvas size.');
  }

  return `<g transform="scale(${width/sceneWidth} ${height/sceneHeight})">
    <defs>
      <linearGradient id="closing-sky" x2="0" y2="1">
        <stop stop-color="#263743"/><stop offset="1" stop-color="#7d9492"/>
      </linearGradient>
      <linearGradient id="closing-water" x2="0" y2="1">
        <stop stop-color="#536f73"/><stop offset="1" stop-color="#293d45"/>
      </linearGradient>
      <radialGradient id="closing-wall-light" cx=".4" cy=".45" r=".55">
        <stop stop-color="#ffd091" stop-opacity=".58"/><stop offset="1" stop-color="#db8e45" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="closing-lantern-glow">
        <stop stop-color="#ffd19a" stop-opacity=".46"/><stop offset="1" stop-color="#e89743" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="closing-lantern-glass" x2="0" y2="1">
        <stop stop-color="#fff0b2"/><stop offset="1" stop-color="#ef9a49"/>
      </linearGradient>
    </defs>

    <path d="M0 0h1000v562H0Z" fill="url(#closing-sky)"/>
    <path d="M0 236q62-36 110-30 39 6 94-27 48-27 109-9l153 98H0Z" fill="#5f777b"/>
    <path d="M0 258q94-35 181-18l187 28H0Z" fill="#8fa3a0" opacity=".55"/>
    <path d="M0 264h1000v298H0Z" fill="url(#closing-water)"/>
    <g fill="none" stroke-linecap="round" stroke-width="2">
      <path d="M16 283q93-10 195 1m-184 18q83-8 167 1m-157 95q62-9 134 0m-173-55q61-4 128 1" stroke="#acc0bd" opacity=".47"/>
      <path d="M0 381q88-8 170 5m-121 38q84-2 161 12m-131-72q65-11 189 3" stroke="#81a1a3" opacity=".37"/>
    </g>

    <path d="M399 0h601v509H364l-15-54Z" fill="#526065"/>
    <path d="M399 0h601v509H364l-15-54Z" fill="url(#closing-wall-light)"/>
    <g fill="none" stroke="#253a40" stroke-width="2" opacity=".34">
      <path d="m389 85 102 4 113-5 109 4 141-3 146 3M381 143l107 4 123-4 124 6 133-2 132 3m-626 59 91 3 123-3 98 6 155-2 159 4m-633 56 90 3 119-5 112 8 139-5 173 2m-639 61 101-3 151 4 112-4 102 5 173-7m-647 60 121-1 91 6 123-7 146 6 166-6"/>
      <path d="M462 0l3 83m52 6-2 55M423 147l-2 63m29 3-2 61m-44 3-4 58m55 1v55m-42 5 3 63M809 5l-4 82m118 1-3 58m-72 5-4 62m94 2-3 59m-76 4-5 57m61 3 2 57m-80 3-4 67"/>
    </g>
    <path d="M950 0h50v493h-44Z" fill="#34474c" opacity=".73"/>
    <path d="M0 509q64-9 114-8l62-24 57 12 59-30 74 20 111-5 88 19 435 1v68H0Z" fill="#29383d"/>
    <path d="M150 507l67-13 60 4 19-11 66 6 49-2 25 11-92 15-68 3-43 13-106-6Zm661 12 89-13 100 1v13l-96 3-72 10Z" fill="#435356" opacity=".71"/>

    <!-- Keep the painted star and handle clear of the keeper's silhouette. -->
    <path d="M484 477V226c0-80 53-131 130-131h93c72 0 125 51 125 131v251Z" fill="#615e4d" stroke="#354346" stroke-width="8"/>
    <path d="M498 478V226c0-71 48-118 117-118h90c65 0 113 47 113 118v252Z" fill="#a8966c" opacity=".91"/>
    <path d="M514 478V230c0-65 42-108 104-108h85c58 0 99 43 99 108v248Z" fill="#263b3b"/>
    <path d="M530 472V230c0-55 38-93 92-93h78c52 0 87 38 87 93v242Z" fill="#304641" stroke="#203531" stroke-width="5"/>
    <g fill="none" stroke-linecap="round">
      <path d="M555 199v271m28-307v307m30-329v329m31-335v335m34-334v334m34-329v329m31-310v310m28-285v285" stroke="#233d39" stroke-width="2"/>
      <path d="M561 221v209m30-214v241m49-279v211m32-176v242m33-267v91m35-54v219m24-154v145" stroke="#718071" stroke-width="1.5" opacity=".24"/>
    </g>
    <ellipse cx="531" cy="298" rx="176" ry="192" fill="url(#closing-wall-light)" opacity=".86"/>
    <ellipse cx="630" cy="282" rx="129" ry="136" fill="none" stroke="#ffd088" stroke-width="17" opacity=".18"/>
    <ellipse cx="630" cy="282" rx="129" ry="136" fill="none" stroke="#ffbc62" stroke-width="6" opacity=".68"/>
    <path d="M505 242c16-58 67-96 124-96 48 0 90 26 114 68" fill="none" stroke="#ffe3a4" stroke-width="3" stroke-linecap="round" opacity=".73"/>
    <path d="M512 466h292l23 14-3 13H491l-2-13Z" fill="#687067" stroke="#303e3f" stroke-width="4"/>
    <path d="M522 481h281" stroke="#a3a297" stroke-width="2" stroke-linecap="round" opacity=".65"/>

    <!-- A five-point star painted above the latch. -->
    <polygon id="lantern-door-star" points="680,237 685,251 700,251 688,260 693,274 680,265 667,274 672,260 660,251 675,251"
      fill="#ffffff" stroke="#2d413e" stroke-width="1.8" stroke-linejoin="round"/>
    <rect x="673" y="285" width="15" height="43" rx="6" fill="#765841" stroke="#253732" stroke-width="2.5"/>
    <circle cx="681" cy="300" r="6" fill="#dca45d" stroke="#7c5b38" stroke-width="2"/>
    <path d="M683 300h-26" stroke="#402e27" stroke-width="11" stroke-linecap="round"/>
    <path d="M683 298h-26" stroke="#e2b375" stroke-width="7" stroke-linecap="round"/>
    <circle cx="681" cy="317" r="2.3" fill="#3e3329"/>

    <!-- The keeper reaches toward the hook, with her fingertips beside the lantern loop. -->
    <ellipse cx="331" cy="505" rx="100" ry="16" fill="#192731" opacity=".48"/>
    <path d="M295 416v73l-13 18h35q12-11 12-25l7-66m10 1 8 69 36 8q9-8-1-14l-15-6-2-59" fill="#303640" stroke="#242f36" stroke-width="5" stroke-linejoin="round"/>
    <path d="M296 315q15-33 48-22 24 9 27 45l18 106q-53 23-113 7l5-70q2-46 15-66Z" fill="#38445b" stroke="#273239" stroke-width="5"/>
    <path d="M302 325q-16 52-15 114m52-113q10 50 14 109" stroke="#687a91" stroke-width="3" fill="none" opacity=".73"/>
    <path d="M308 329q-12 27-12 66 9 14 29 19" fill="none" stroke="#303b51" stroke-width="16" stroke-linecap="round"/>
    <path d="M322 405q10-4 15 7 3 8-9 11-10-3-11-11Z" fill="#bc846b"/>
    <path d="M301 301q18-10 43-6l17 17-18 15q-22-5-37-19l-13 43-13-4 14-46Z" fill="#dac5a3" stroke="#534955" stroke-width="3"/>
    <path d="M298 284q-7-22 5-42 11-17 32-14 24 5 25 29l9 15-8 5q-3 15-14 19l-8 10-26-6-3-10Z" fill="#bc846b" stroke="#3b3c42" stroke-width="4" stroke-linejoin="round"/>
    <ellipse cx="302" cy="257" rx="22" ry="23" fill="#a4afae" stroke="#4a5559" stroke-width="3"/>
    <path d="M298 278q-13-28 5-46 17-17 39-6 16 8 17 25-10-1-18-10-6 18-23 21l-8 14-5 15Z" fill="#bdc6c3" stroke="#4d5e63" stroke-width="4"/>
    <path d="M294 248q19-25 41-15m-45 22q9-13 19-13m3 12q11-7 18-17" fill="none" stroke="#e1e3d8" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M316 272q-8-7-10 0 0 6 6 7" fill="none" stroke="#84584f" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M345 258q7-5 13-1m-7 26q5 1 9-2" fill="none" stroke="#583e3e" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="353" cy="263" r="2.3" fill="#2d393c"/>
    <path d="M345 261l-30 6" stroke="#524b4e" stroke-width="1.8" stroke-linecap="round"/>
    <ellipse cx="353" cy="264" rx="8" ry="7" fill="none" stroke="#524b4e" stroke-width="2"/>

    <ellipse cx="441" cy="250" rx="135" ry="146" fill="url(#closing-lantern-glow)"/>
    <path d="M347 327q22-9 44-27l26-65" fill="none" stroke="#313743" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M347 327q22-9 44-27l26-65" fill="none" stroke="#536580" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="m410 236 6-18q5-12 14-12l10 3q4 4 0 8l-10 4-7 18Z" fill="#cf9876" stroke="#634744" stroke-width="3" stroke-linejoin="round"/>
    <path d="M446 177h32q9 0 9 9v12h-8v-11h-33" fill="none" stroke="#34403c" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M443 210q-21-24-1-26 18-2 13 20l-5 9" fill="none" stroke="#7a3c3c" stroke-width="5" stroke-linecap="round"/>
    <path d="M423 248h47l-4 64h-36Z" fill="url(#closing-lantern-glass)" stroke="#692e35" stroke-width="5"/>
    <path d="M420 248q7-17 19-21v-12h15v12q16 5 20 21Z" fill="#b64c4b" stroke="#672f3b" stroke-width="4" stroke-linejoin="round"/>
    <path d="m436 249 3 63m21-63-3 63" stroke="#aa4947" stroke-width="4"/>
    <path d="M441 295q-3-8 6-18 2 8 7 12 4 7-3 10-7 2-10-4Z" fill="#fff5bf"/>
    <path d="m425 309 45 1 6 11-6 6h-43l-8-6Z" fill="#bb5350" stroke="#702f38" stroke-width="4" stroke-linejoin="round"/>
    <path d="M428 242q10-8 16-10m-14 84h33" fill="none" stroke="#ed8f70" stroke-width="2" stroke-linecap="round"/>
  </g>`;
}
