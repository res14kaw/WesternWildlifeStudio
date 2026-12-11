// Infinite procedural 2D world & set generator for THE GOOD SIDE.
//
// Any location a script can name — a campground in the woods, a diner booth,
// a car interior with a scrolling road, a mall, an arcade, a church
// sanctuary — composes into a layered set spec (palette, architecture
// motifs, furniture, props, seating, lighting) instead of falling back to a
// hardcoded shortlist. Known hero sets keep their hand-drawn art in the
// renderers; every other (and every future) location is drawn procedurally
// from this spec by src/video/sitcom.jsx and the live studio stage.
//
// Pure module (no Node/browser APIs) so the server renderer, the Remotion
// composition, the AI Director and the browser studio all compose the same
// world from the same scene text.

export const WORLD_ARCHETYPE_KEYS = Object.freeze([
  'bedroom', 'hallway', 'coffeeShop', 'youthRoom', 'townSquare', 'newsStudio',
  'school', 'newsDesk', 'suburban', 'kitchen', 'livingRoom', 'patio', 'street',
  'forest', 'park', 'beach', 'office', 'diner', 'classroom', 'garage',
  'mountainRoad', 'cutaway1849', 'campground', 'cafe', 'dinerBooth',
  'churchSanctuary', 'carInterior', 'houseExterior', 'mall', 'arcade',
  'library', 'gym', 'theater', 'farm', 'custom',
]);

// Display options for the Scene Builder dropdown. These are *seeds* for the
// composer, not a ceiling: typing any other place in the backdrop prompt (or
// a script SCENE heading) composes a fresh set from its keywords.
export const WORLD_PRESET_OPTIONS = Object.freeze([
  {key: 'bedroom', label: "Noah's Bedroom", type: 'indoor'},
  {key: 'hallway', label: 'High School Hallway', type: 'indoor'},
  {key: 'classroom', label: 'Classroom', type: 'indoor'},
  {key: 'school', label: 'New Hope High School (exterior)', type: 'outdoor'},
  {key: 'youthRoom', label: 'Church Youth Room', type: 'indoor'},
  {key: 'churchSanctuary', label: 'Church Sanctuary', type: 'indoor'},
  {key: 'coffeeShop', label: 'Coffee Shop / Café', type: 'indoor'},
  {key: 'diner', label: 'Restaurant & Diner Booth', type: 'indoor'},
  {key: 'kitchen', label: 'Suburban Kitchen', type: 'indoor'},
  {key: 'livingRoom', label: 'Living Room', type: 'indoor'},
  {key: 'houseExterior', label: 'House Exterior & Porch', type: 'outdoor'},
  {key: 'carInterior', label: 'Car Interior (scrolling road)', type: 'indoor'},
  {key: 'campground', label: 'Woods & Campground', type: 'outdoor'},
  {key: 'forest', label: 'Forest Clearing', type: 'outdoor'},
  {key: 'park', label: 'Park', type: 'outdoor'},
  {key: 'mall', label: 'Shopping Mall', type: 'indoor'},
  {key: 'arcade', label: 'Arcade', type: 'indoor'},
  {key: 'library', label: 'Library', type: 'indoor'},
  {key: 'gym', label: 'Gymnasium', type: 'indoor'},
  {key: 'theater', label: 'Theater Stage', type: 'indoor'},
  {key: 'farm', label: 'Farm & Barn', type: 'outdoor'},
  {key: 'office', label: 'Office', type: 'indoor'},
  {key: 'garage', label: 'Garage / Workshop', type: 'indoor'},
  {key: 'townSquare', label: 'New Hope Town Square', type: 'outdoor'},
  {key: 'suburban', label: 'Suburban Street — New Hope', type: 'outdoor'},
  {key: 'street', label: 'City Street', type: 'outdoor'},
  {key: 'beach', label: 'Beach & Boardwalk', type: 'outdoor'},
  {key: 'patio', label: 'Backyard Patio', type: 'outdoor'},
  {key: 'mountainRoad', label: 'Mountain Road', type: 'outdoor'},
  {key: 'newsDesk', label: 'New Hope Evening News Desk', type: 'indoor'},
  {key: 'newsStudio', label: 'Fake TV News Studio', type: 'indoor'},
  {key: 'cutaway1849', label: '1849 Cutaway Gag', type: 'outdoor'},
  {key: 'custom', label: 'Anywhere else — type it (infinite world)', type: 'custom'},
]);

const ARCHETYPES = {
  campground: {
    label: 'Woods & Campground', indoor: false, seating: 'logSeats',
    palette: {skyTop: '#8FC7EE', skyBot: '#EAF6D8', floor: '#6FA65F', wall: '#DCEFD2', accent: '#B5533C'},
    motifs: ['pines', 'tent', 'campfire', 'logSeats', 'rocks', 'stringLights'],
    furniture: ['picnicTable'],
    props: [{name: 'Tent', icon: '⛺'}, {name: 'Campfire', icon: '🔥'}, {name: 'Backpack', icon: '🎒'}, {name: 'Marshmallow stick', icon: '🍢'}],
    keywords: /campground|campsite|\btent\b|woods|woodland|forest clearing|in the trees|pine forest|bonfire|campfire|hiking trail|under the stars/i,
  },
  forest: {
    label: 'Forest Clearing', indoor: false, seating: 'logSeats',
    palette: {skyTop: '#A8D8EA', skyBot: '#E4F2DF', floor: '#6FA65F', wall: '#D8ECD2', accent: '#3E7C43'},
    motifs: ['pines', 'rocks', 'toadstools'],
    furniture: ['logSeats'],
    props: [{name: 'Pine tree', icon: '🌲'}, {name: 'Oak tree', icon: '🌳'}, {name: 'Rock', icon: '🪨'}],
    keywords: /forest|\bwoods\b|clearing|in the trees|deep woods/i,
  },
  carInterior: {
    label: 'Car Interior', indoor: true, seating: 'carSeats', scrolling: true,
    palette: {skyTop: '#F6B17A', skyBot: '#FDEBD2', floor: '#3A3F4A', wall: '#26303E', accent: '#E4572E'},
    motifs: ['dashboard', 'windshieldRoad', 'rearSeat', 'hangingDice'],
    furniture: ['carSeats', 'dashboard'],
    props: [{name: 'Coffee cup', icon: '☕'}, {name: 'Road map', icon: '🗺️'}, {name: 'Sunglasses', icon: '🕶️'}],
    keywords: /car interior|inside (?:the )?car|\bback ?seat\b|passenger seat|driver'?s seat|road trip|driving|in the car/i,
  },
  dinerBooth: {
    label: 'Restaurant & Diner Booth', indoor: true, seating: 'booth',
    palette: {skyTop: '#CFE8E2', skyBot: '#F3E9D2', floor: '#8A5A33', wall: '#CFE8E2', accent: '#C94F38'},
    motifs: ['boothSeats', 'pendantLamps', 'jukebox', 'windowBlinds'],
    furniture: ['boothSeats', 'dinerTable'],
    props: [{name: 'Plate of fries', icon: '🍟'}, {name: 'Milkshake', icon: '🥤'}, {name: 'Coffee cup', icon: '☕'}, {name: 'Ketchup bottle', icon: '🍅'}],
    keywords: /diner booth|restaurant booth|\bbooth\b|roadside diner|\bdiner\b/i,
  },
  cafe: {
    label: 'Coffee Shop / Café', indoor: true, seating: 'cafeTables',
    palette: {skyTop: '#FFF3DC', skyBot: '#F3D9AE', floor: '#A9713F', wall: '#FFF3DC', accent: '#8A5A33'},
    motifs: ['counter', 'chalkMenu', 'pendantLamps', 'pastryCase'],
    furniture: ['cafeTables', 'counter'],
    props: [{name: 'Coffee cup', icon: '☕'}, {name: 'Latte', icon: '☕'}, {name: 'Croissant', icon: '🥐'}, {name: 'Notebook', icon: '📓'}],
    keywords: /\bcaf[eé]\b|coffee shop|coffeehouse|grind coffee|espresso bar|bakery caf[eé]/i,
  },
  mall: {
    label: 'Shopping Mall', indoor: true, seating: 'mallBenches',
    palette: {skyTop: '#F8EDD8', skyBot: '#EAD9BE', floor: '#C9B18A', wall: '#F2E3BC', accent: '#7C5CBF'},
    motifs: ['storefronts', 'skylight', 'fountain', 'mallBenches'],
    furniture: ['mallBenches', 'kiosk'],
    props: [{name: 'Shopping bags', icon: '🛍️'}, {name: 'Pretzel', icon: '🥨'}, {name: 'Balloon', icon: '🎈'}],
    keywords: /\bmall\b|shopping center|food court|department store|inside the mall/i,
  },
  arcade: {
    label: 'Arcade', indoor: true, seating: 'arcadeStools',
    palette: {skyTop: '#171233', skyBot: '#2B1B4D', floor: '#3A2B5C', wall: '#1D1440', accent: '#F472B6'},
    motifs: ['arcadeCabinets', 'neonSign', 'ticketCounter'],
    furniture: ['arcadeCabinets'],
    props: [{name: 'Arcade cabinet', icon: '🕹️'}, {name: 'Game token', icon: '🪙'}, {name: 'Pizza slice', icon: '🍕'}],
    keywords: /arcade|video games|game room|pinball|air hockey/i,
  },
  churchSanctuary: {
    label: 'Church Sanctuary', indoor: true, seating: 'pews',
    palette: {skyTop: '#EFE3C8', skyBot: '#F8EDD2', floor: '#B08968', wall: '#EFE3C8', accent: '#8A5A33'},
    motifs: ['pews', 'stainedGlass', 'cross', 'organPipes'],
    furniture: ['pews', 'pulpit'],
    props: [{name: 'Hymnal', icon: '📖'}, {name: 'Bible', icon: '📖'}, {name: 'Bulletin', icon: '🗞️'}],
    keywords: /sanctuary|\bpews\b|church service|sunday morning service|inside the church|cathedral|chapel/i,
  },
  houseExterior: {
    label: 'House Exterior & Porch', indoor: false, seating: 'porchSteps',
    palette: {skyTop: '#8FC7EE', skyBot: '#FFE3B8', floor: '#79B667', wall: '#F6C79B', accent: '#C94F38'},
    motifs: ['houseFront', 'porch', 'oakTree', 'mailbox', 'pickupTruck'],
    furniture: ['porchSteps', 'rockingChairs'],
    props: [{name: 'Mailbox', icon: '📫'}, {name: 'Bicycle', icon: '🚲'}, {name: 'Welcome mat', icon: '🧹'}],
    keywords: /porch|front (?:yard|steps|door)|house exterior|outside (?:the )?house|driveway|in front of (?:noah'?s|grace'?s|the) house/i,
  },
  hallway: {
    label: 'High School Hallway', indoor: true, seating: 'none',
    palette: {skyTop: '#E8D9B8', skyBot: '#F2E3BC', floor: '#C9A86A', wall: '#F2E3BC', accent: '#B5533C'},
    motifs: ['lockers', 'classroomDoors', 'bulletinBoard', 'schoolBanner'],
    furniture: ['lockers'],
    props: [{name: 'Backpack', icon: '🎒'}, {name: 'Books', icon: '📚'}, {name: 'Locker', icon: '🗄️'}],
    keywords: /hallway|school corridor|between classes|\blockers\b/i,
  },
  classroom: {
    label: 'Classroom', indoor: true, seating: 'desks',
    palette: {skyTop: '#E8E0C8', skyBot: '#F2EAD2', floor: '#A9805A', wall: '#E8E0C8', accent: '#2F5D46'},
    motifs: ['chalkboard', 'desks', 'wallClock', 'bookshelf'],
    furniture: ['desks', 'teacherDesk'],
    props: [{name: 'Textbook', icon: '📚'}, {name: 'Pencil', icon: '✏️'}, {name: 'Globe', icon: '🌍'}],
    keywords: /classroom|\bhomeroom\b|science class|math class|in class/i,
  },
  bedroom: {
    label: 'Bedroom', indoor: true, seating: 'bedEdge',
    palette: {skyTop: '#FFE9C9', skyBot: '#F5C489', floor: '#B08968', wall: '#FFE9C9', accent: '#C94F38'},
    motifs: ['bed', 'windowCurtains', 'deskLamp', 'posters', 'stringLights'],
    furniture: ['bed', 'desk'],
    props: [{name: 'Notebook', icon: '📓'}, {name: 'Lamp', icon: '💡'}, {name: 'Alarm clock', icon: '⏰'}],
    keywords: /bedroom|noah'?s room|in bed|my room/i,
  },
  livingRoom: {
    label: 'Living Room', indoor: true, seating: 'sofa',
    palette: {skyTop: '#D8E2D0', skyBot: '#E9EFE0', floor: '#A9805A', wall: '#D8E2D0', accent: '#B5533C'},
    motifs: ['sofa', 'tvWall', 'rug', 'floorLamp', 'bookshelf'],
    furniture: ['sofa', 'coffeeTable'],
    props: [{name: 'Sofa', icon: '🛋️'}, {name: 'TV', icon: '📺'}, {name: 'Remote', icon: '📺'}, {name: 'Popcorn bowl', icon: '🍿'}],
    keywords: /living room|\bsofa\b|\bcouch\b|family room/i,
  },
  kitchen: {
    label: 'Kitchen', indoor: true, seating: 'kitchenTable',
    palette: {skyTop: '#EAD9B8', skyBot: '#F5EAD0', floor: '#B08968', wall: '#EAD9B8', accent: '#8A5A33'},
    motifs: ['cabinets', 'kitchenWindow', 'islandCounter'],
    furniture: ['kitchenTable', 'islandCounter'],
    props: [{name: 'Plate', icon: '🍽️'}, {name: 'Mug', icon: '☕'}, {name: 'Frying pan', icon: '🍳'}],
    keywords: /\bkitchen\b|cooking|breakfast table|made dinner/i,
  },
  youthRoom: {
    label: 'Church Youth Room', indoor: true, seating: 'sofaCircle',
    palette: {skyTop: '#FFE8C7', skyBot: '#FFF0D8', floor: '#B08968', wall: '#FFE8C7', accent: '#7FB5A8'},
    motifs: ['sofaCircle', 'stringLights', 'whiteboard', 'cross'],
    furniture: ['sofaCircle', 'bookshelf'],
    props: [{name: 'Guitar', icon: '🎸'}, {name: 'Bible', icon: '📖'}, {name: 'Sofa', icon: '🛋️'}],
    keywords: /youth group|youth room|church youth|wednesday night youth/i,
  },
  library: {
    label: 'Library', indoor: true, seating: 'readingTables',
    palette: {skyTop: '#E6DCC3', skyBot: '#F2EAD2', floor: '#8A6A45', wall: '#E6DCC3', accent: '#6B4A2F'},
    motifs: ['bookshelves', 'readingTables', 'globeStand'],
    furniture: ['readingTables', 'bookshelves'],
    props: [{name: 'Book stack', icon: '📚'}, {name: 'Reading glasses', icon: '👓'}],
    keywords: /\blibrary\b|book stacks|reading room|study hall/i,
  },
  gym: {
    label: 'Gymnasium', indoor: true, seating: 'bleachers',
    palette: {skyTop: '#D9E4EC', skyBot: '#EFF4F8', floor: '#C98A4B', wall: '#D9E4EC', accent: '#B5533C'},
    motifs: ['bleachers', 'scoreboard', 'hoops', 'courtLines'],
    furniture: ['bleachers'],
    props: [{name: 'Basketball', icon: '🏀'}, {name: 'Whistle', icon: '🏃'}],
    keywords: /\bgym\b|gymnasium|bleachers|pep rally|basketball court/i,
  },
  theater: {
    label: 'Theater Stage', indoor: true, seating: 'stageEdge',
    palette: {skyTop: '#3A1220', skyBot: '#5C1A24', floor: '#6B4A2F', wall: '#4A1626', accent: '#F5C542'},
    motifs: ['stageCurtain', 'footlights', 'spotlight'],
    furniture: ['stageEdge'],
    props: [{name: 'Microphone', icon: '🎤'}, {name: 'Script pages', icon: '📜'}],
    keywords: /theater stage|theatre|school play|talent show|on stage|auditorium/i,
  },
  farm: {
    label: 'Farm & Barn', indoor: false, seating: 'hayBales',
    palette: {skyTop: '#9ED2F2', skyBot: '#FDEBD2', floor: '#8FBF6F', wall: '#C94F38', accent: '#B5533C'},
    motifs: ['barn', 'fenceLines', 'hayBales', 'windmill'],
    furniture: ['hayBales', 'fenceLines'],
    props: [{name: 'Hay bale', icon: '🌾'}, {name: 'Pitchfork', icon: '🧹'}, {name: 'Apple', icon: '🍎'}],
    keywords: /\bfarm\b|\bbarn\b|pasture|hay bales|out at the farm/i,
  },
  office: {
    label: 'Office', indoor: true, seating: 'desks',
    palette: {skyTop: '#D9DEE8', skyBot: '#E8EDF4', floor: '#9AA5B5', wall: '#D9DEE8', accent: '#5B6B82'},
    motifs: ['officeWindows', 'cubicles', 'deskLamps'],
    furniture: ['desks', 'cubicles'],
    props: [{name: 'Laptop', icon: '💻'}, {name: 'Stapler', icon: '📎'}, {name: 'Coffee mug', icon: '☕'}],
    keywords: /\boffice\b|workplace|cubicle|pastor'?s office/i,
  },
  garage: {
    label: 'Garage / Workshop', indoor: true, seating: 'workbench',
    palette: {skyTop: '#C9CFD6', skyBot: '#DCE2EA', floor: '#8E97A3', wall: '#C9CFD6', accent: '#5D4630'},
    motifs: ['garageDoor', 'toolWall', 'workbench'],
    furniture: ['workbench'],
    props: [{name: 'Toolbox', icon: '🧰'}, {name: 'Wrench', icon: '🔧'}],
    keywords: /\bgarage\b|workshop|under the car/i,
  },
  beach: {
    label: 'Beach & Boardwalk', indoor: false, seating: 'beachChairs',
    palette: {skyTop: '#6FB7E8', skyBot: '#CDEFFF', floor: '#F2D492', wall: '#BFE3F2', accent: '#2E9DB4'},
    motifs: ['oceanBand', 'boardwalk', 'beachUmbrella', 'palm'],
    furniture: ['beachChairs'],
    props: [{name: 'Umbrella', icon: '⛱️'}, {name: 'Ice cream', icon: '🍦'}, {name: 'Beach ball', icon: '🏖️'}],
    keywords: /\bbeach\b|boardwalk|seashore|shoreline|lakeside|pool deck/i,
  },
  park: {
    label: 'Park', indoor: false, seating: 'parkBench',
    palette: {skyTop: '#8FC7EE', skyBot: '#E2F4E4', floor: '#79B667', wall: '#CDE8C8', accent: '#3E7C43'},
    motifs: ['oakTrees', 'parkBench', 'path'],
    furniture: ['parkBench'],
    props: [{name: 'Bench', icon: '🪑'}, {name: 'Tree', icon: '🌳'}, {name: 'Frisbee', icon: '🥏'}],
    keywords: /\bpark\b|playground|picnic lawn/i,
  },
  townSquare: {
    label: 'New Hope Town Square', indoor: false, seating: 'parkBench',
    palette: {skyTop: '#F6A96B', skyBot: '#FFE9C4', floor: '#7FB069', wall: '#FFE9C4', accent: '#C94F38'},
    motifs: ['gazebo', 'oakTrees', 'churchSteeple', 'benches'],
    furniture: ['parkBench'],
    props: [{name: 'Red pickup truck', icon: '🛻'}, {name: 'Lamp post', icon: '💡'}, {name: 'Flowers', icon: '🌷'}],
    keywords: /town square|gazebo|main street square|downtown plaza/i,
  },
  suburban: {
    label: 'Suburban Street', indoor: false, seating: 'none',
    palette: {skyTop: '#8FC7EE', skyBot: '#FFE3B8', floor: '#3A3F4A', wall: '#F6C79B', accent: '#C94F38'},
    motifs: ['housesRow', 'oakTree', 'road'],
    furniture: [],
    props: [{name: 'Red pickup truck', icon: '🛻'}, {name: 'Oak tree', icon: '🌳'}, {name: 'Bicycle', icon: '🚲'}],
    keywords: /suburban|neighborhood street|oak trees street/i,
  },
  street: {
    label: 'City Street', indoor: false, seating: 'none',
    palette: {skyTop: '#7FB2E5', skyBot: '#DCEEFF', floor: '#343945', wall: '#5B6B82', accent: '#F5C542'},
    motifs: ['buildingsRow', 'trafficLight', 'road'],
    furniture: [],
    props: [{name: 'Building', icon: '🏢'}, {name: 'Traffic light', icon: '🚦'}, {name: 'Car', icon: '🚗'}],
    keywords: /city street|downtown|busy street|crosswalk|big city/i,
  },
  mountainRoad: {
    label: 'Mountain Road', indoor: false, seating: 'none', scrolling: true,
    palette: {skyTop: '#F6B17A', skyBot: '#FDEBD2', floor: '#8A7A5F', wall: '#7A86A3', accent: '#F5C542'},
    motifs: ['mountains', 'windingRoad'],
    furniture: [],
    props: [{name: 'Car', icon: '🚗'}, {name: 'Road sign', icon: '🪧'}],
    keywords: /mountain road|mountain pass|winding road|scenic overlook/i,
  },
  newsStudio: {
    label: 'Evening News Studio', indoor: true, seating: 'newsDesk',
    palette: {skyTop: '#16295E', skyBot: '#0B1730', floor: '#0B1730', wall: '#16295E', accent: '#F5C542'},
    motifs: ['newsScreen', 'newsDesk', 'studioLights'],
    furniture: ['newsDesk'],
    props: [{name: 'Microphone', icon: '🎤'}, {name: 'Studio light', icon: '💡'}],
    keywords: /evening news|news desk|news studio|tv studio|broadcast studio|newsroom|anchor desk/i,
  },
  school: {
    label: 'New Hope High School (exterior)', indoor: false, seating: 'none',
    palette: {skyTop: '#AEE2F5', skyBot: '#E8F4FA', floor: '#7FB069', wall: '#F2C57C', accent: '#C94F38'},
    motifs: ['schoolFront', 'flagpole', 'bikeRack'],
    furniture: [],
    props: [{name: 'Flag', icon: '🚩'}, {name: 'Bicycle', icon: '🚲'}],
    keywords: /new hope high|high school exterior|front of the school|school steps/i,
  },
  patio: {
    label: 'Backyard Patio', indoor: false, seating: 'patioChairs',
    palette: {skyTop: '#F6A96B', skyBot: '#FDE3B8', floor: '#79B667', wall: '#FDE3B8', accent: '#5D4630'},
    motifs: ['stringLights', 'fence', 'patioSlab'],
    furniture: ['patioChairs'],
    props: [{name: 'Grill', icon: '🔥'}, {name: 'Lawn chair', icon: '🪑'}],
    keywords: /patio|backyard|back garden|deck/i,
  },
  cutaway1849: {
    label: '1849 Cutaway Gag', indoor: false, seating: 'none',
    palette: {skyTop: '#F2C078', skyBot: '#FBE3B8', floor: '#C99B5F', wall: '#A9713F', accent: '#8A5A33'},
    motifs: ['saloonFront', 'hotelFront', 'wagonWheel'],
    furniture: [],
    props: [{name: 'Wagon wheel', icon: '🛞'}, {name: 'Barrel', icon: '🛢️'}],
    keywords: /1849|old west|saloon|western town|cutaway gag/i,
  },
  newsDesk: {
    label: 'New Hope Evening News Desk', indoor: true, seating: 'newsDesk',
    palette: {skyTop: '#16295E', skyBot: '#1D3A75', floor: '#0B1730', wall: '#16295E', accent: '#F5C542'},
    motifs: ['newsScreen', 'newsDesk', 'studioLights'],
    furniture: ['newsDesk'],
    props: [{name: 'Microphone', icon: '🎤'}, {name: 'Podium', icon: '🎙️'}],
    keywords: /news desk|anchor desk/i,
  },
};

// Canonical preset spellings -> archetype keys (older plans used many names).
const PRESET_ALIASES = {
  grindCoffee: 'cafe', grindCoffeeShop: 'cafe', coffee: 'cafe', coffeeShop: 'cafe',
  restaurant: 'dinerBooth', restaurantBooth: 'dinerBooth', booth: 'dinerBooth', roadsideDiner: 'dinerBooth', diner: 'dinerBooth',
  highSchoolHallway: 'hallway', schoolHallway: 'hallway',
  noahsBedroom: 'bedroom', noahBedroom: 'bedroom',
  mainStreet: 'townSquare', townsquare: 'townSquare', town: 'townSquare', bigCity: 'street',
  highSchool: 'school', nationalPark: 'campground', boardwalk: 'beach',
  courthouse: 'townSquare', church: 'churchSanctuary', sanctuary: 'churchSanctuary',
  woods: 'campground', car: 'carInterior', porch: 'houseExterior',
};

export function hashSeed(text) {
  let h = 7;
  for (const ch of String(text ?? '')) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return h;
}

// Deterministic pseudo-random in [0,1) from a seed + slot index, so the same
// location text always composes the same set and a new name varies it.
export function seedRand(seed, slot) {
  const x = Math.sin((Number(seed) || 0) * 127.1 + (Number(slot) || 0) * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function inferWorldArchetype(text) {
  const t = String(text ?? '');
  for (const [key, spec] of Object.entries(ARCHETYPES)) {
    if (key !== 'custom' && spec.keywords?.test(t)) return key;
  }
  return 'custom';
}

export function canonicalWorldPreset(value, hintText = '') {
  const raw = String(value ?? '').trim();
  if (PRESET_ALIASES[raw]) return PRESET_ALIASES[raw];
  if (WORLD_ARCHETYPE_KEYS.includes(raw) && raw !== 'custom') return raw;
  const inferred = inferWorldArchetype(`${raw} ${hintText}`);
  return inferred;
}

const GENERIC_PROPS = [
  {name: 'Coffee cup', icon: '☕'}, {name: 'Notebook', icon: '📓'}, {name: 'Plant', icon: '🪴'},
  {name: 'Backpack', icon: '🎒'}, {name: 'Bench', icon: '🪑'}, {name: 'Lamp', icon: '💡'},
];

// Compose the layered set spec for one scene. Accepts the loose scene shapes
// used across the app ({name, backdropPreset, backdropPrompt, location,
// timeOfDay, weather}) and never throws: unknown places still get a distinct
// palette, architecture motif set and prop dressing derived from their text.
export function composeWorld(scene = {}) {
  const name = String(scene.name ?? '').trim();
  const prompt = String(scene.backdropPrompt ?? '').trim();
  const locationText = String(
    scene.locationText
    ?? (scene.location && typeof scene.location === 'object'
      ? [scene.location.customPlace, scene.location.city, scene.location.state, scene.location.country].filter(Boolean).join(', ')
      : scene.location ?? ''),
  ).trim();
  const hint = [name, prompt, locationText].join(' ');
  const presetRaw = String(scene.backdropPreset ?? '').trim();
  let archetype = canonicalWorldPreset(presetRaw, hint);
  if (archetype === 'custom' && scene.world?.archetype && ARCHETYPES[scene.world.archetype]) {
    archetype = scene.world.archetype;
  }
  const base = ARCHETYPES[archetype] ?? ARCHETYPES.cafe;
  const seed = hashSeed(`${archetype}|${hint}`) || 1;
  const generic = archetype === 'custom';
  // For a truly novel place, mine its own words for architecture so distinct
  // requests ("underwater tea studio", "volcano laundromat") compose
  // distinctly instead of collapsing onto one gradient.
  const novelMotifs = generic ? novelMotifsFor(hint, seed) : base.motifs;
  const props = generic
    ? [...novelPropsFor(hint), ...GENERIC_PROPS].slice(0, 4)
    : (base.props ?? []);
  const signText = (name || prompt || 'NEW HOPE')
    .replace(/^(scene\s*\d*\s*[:\-–—]\s*)/i, '')
    .split(/[-–—\n]/)[0].trim().slice(0, 26).toUpperCase() || 'NEW HOPE';
  return {
    archetype,
    label: generic ? (name || prompt.slice(0, 40) || 'Somewhere in New Hope') : base.label,
    indoor: generic ? !/\b(woods|forest|beach|park|street|porch|outside|garden|mountain|farm)\b/i.test(hint) : base.indoor,
    palette: {...base.palette},
    motifs: [...novelMotifs],
    furniture: generic ? furnitureForMotifs(novelMotifs) : [...(base.furniture ?? [])],
    props: props.map((p) => ({...p})),
    seating: generic ? seatingForMotifs(novelMotifs) : (base.seating ?? 'none'),
    scrolling: Boolean(base.scrolling),
    seed,
    signText,
    locationText: locationText || name,
    timeOfDay: ['day', 'sunset', 'night', 'neon'].includes(scene.timeOfDay) ? scene.timeOfDay : 'day',
    prompt: prompt.slice(0, 300),
    name: name.slice(0, 80),
  };
}

function novelMotifsFor(text, seed) {
  const t = String(text ?? '').toLowerCase();
  const motifs = [];
  const add = (...m) => { for (const x of m) if (!motifs.includes(x)) motifs.push(x); };
  if (/window|glass|sunroom|greenhouse/.test(t)) add('windows');
  if (/door|entrance|porch|gate/.test(t)) add('doorway');
  if (/counter|bar|shop|store|market|stall/.test(t)) add('counter', 'signBoard');
  if (/tree|garden|park|forest|plant/.test(t)) add('treesRow');
  if (/water|lake|river|pool|fountain|pond/.test(t)) add('waterBand');
  if (/stage|theater|screen|cinema/.test(t)) add('stageEdge');
  if (/desk|office|class|study/.test(t)) add('desks');
  if (/sofa|couch|lounge|fireside/.test(t)) add('sofa');
  if (/counter|diner|booth|table/.test(t)) add('boothSeats');
  if (/stairs|steps|balcony|loft/.test(t)) add('stairs');
  if (/sign|billboard|marquee|neon/.test(t)) add('signBoard');
  if (/underwater|ocean|sea|deep/.test(t)) add('waterBand', 'windows');
  if (/volcano|lava|fire|forge/.test(t)) add('rocks');
  if (/snow|winter|ice/.test(t)) add('pines');
  if (/desert|canyon|dune/.test(t)) add('rocks', 'cactus');
  if (/space|moon|mars|rocket|station/.test(t)) add('signBoard', 'windows');
  if (!motifs.length) {
    const pool = ['windows', 'treesRow', 'signBoard', 'doorway', 'counter'];
    add(pool[seed % pool.length], pool[(seed >> 2) % pool.length]);
    if (!motifs.includes('signBoard')) add('signBoard');
  }
  return motifs;
}

function novelPropsFor(text) {
  const t = String(text ?? '').toLowerCase();
  const props = [];
  const push = (name, icon) => { if (!props.some((p) => p.name === name)) props.push({name, icon}); };
  if (/laundromat|washing/.test(t)) push('Laundry basket', '🧺');
  if (/tea|underwater/.test(t)) push('Teacup', '🍵');
  if (/volcano|forge/.test(t)) push('Glowing rock', '🌋');
  if (/space|rocket|station/.test(t)) push('Rocket model', '🚀');
  if (/desert|cactus/.test(t)) push('Cactus', '🌵');
  if (/snow|ice/.test(t)) push('Snowman', '⛄');
  if (/book|library|study/.test(t)) push('Book stack', '📚');
  if (/coffee|caf[eé]/.test(t)) push('Coffee cup', '☕');
  if (/gym|sport/.test(t)) push('Basketball', '🏀');
  return props;
}

function furnitureForMotifs(motifs) {
  const out = [];
  if (motifs.includes('sofa')) out.push('sofa');
  if (motifs.includes('boothSeats')) out.push('dinerTable');
  if (motifs.includes('desks')) out.push('desks');
  if (motifs.includes('counter')) out.push('counter');
  return out;
}

function seatingForMotifs(motifs) {
  if (motifs.includes('sofa')) return 'sofa';
  if (motifs.includes('boothSeats')) return 'booth';
  if (motifs.includes('desks')) return 'desks';
  if (motifs.includes('stageEdge')) return 'stageEdge';
  return 'none';
}

// Short human description of the composed set, for AI image prompts/logs.
export function describeWorld(scene = {}) {
  const world = composeWorld(scene);
  return `${world.label} (${world.indoor ? 'interior' : 'exterior'}): ${world.motifs.join(', ')}; furniture: ${world.furniture.join(', ') || 'none'}; props: ${world.props.map((p) => p.name).join(', ')}; sign: “${world.signText}”`;
}
