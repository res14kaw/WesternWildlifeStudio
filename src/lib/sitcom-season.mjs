// THE GOOD SIDE — Season 1 AI Showrunner planner.
//
// Twelve 6-minute episodes. Every episode cuts across 6–8 distinct scenes
// (~45–60 seconds each) in locations the infinite-world composer can build
// from the location text alone (woods/campground, car interior, mall,
// arcade, church sanctuary, diner booth, porch…), with a Gabriel-vs-Duke
// shoulder debate and a Pastor Mike mentor tag in each. Pure data + helpers:
// the browser studio imports this directly to plan/generate the season, and
// the server showrunner route (sitcom/showrunner) returns the same plan.

export const SEASON_ONE_TARGET = Object.freeze({
  runtimeSeconds: 360,
  scenesPerEpisode: Object.freeze([6, 8]),
  secondsPerScene: Object.freeze([45, 60]),
});

const EP = (episodeNumber, title, logline, scenes, shoulderDebate, tag) => ({
  episodeNumber,
  season: 1,
  code: `S01E${String(episodeNumber).padStart(2, '0')}`,
  title,
  logline,
  scenes,
  shoulderDebate,
  tag,
});

const SC = (name, location, cast, poseHint = '') => ({name, location, cast, poseHint});

export const SEASON_ONE_EPISODES = Object.freeze([
  EP(1, 'New Hope Pilot', 'Noah rehearses a normal-human greeting for nine minutes, spills the brave-face plan all over Grind Coffee, and still says the honest thing by lunch.',
    [
      SC("Noah's Bedroom — 7:12 AM", 'teen bedroom with desk lamp and notebook', ['NOAH']),
      SC('Grind Coffee Shop — the usual table', 'coffee shop cafe with counter and pastry case', ['NOAH', 'GRACE', 'CALEB'], 'holdingCup'),
      SC('New Hope High — between classes', 'high school hallway with lockers', ['NOAH', 'GRACE', 'EZEKIEL']),
      SC('Youth Group Room — Wednesday night', 'church youth room with sofa circle', ['PASTORMIKE', 'NOAH', 'GRACE', 'DEACON'], 'sitting'),
      SC('Main Street at golden hour', 'small-town main street at sunset', ['NOAH', 'CALEB', 'DEACON']),
      SC('Front porch, last light', 'house exterior porch with oak tree', ['NOAH', 'GRACE'], 'leaning'),
      SC('Bedroom, lights low', 'teen bedroom at night with string lights', ['NOAH']),
    ],
    'Gabriel: say hi like a normal person. Duke: fake a phone call and run.', 'Kindness first — even if it takes you nine minutes and one deep breath.'),
  EP(2, 'Camp Capers', 'The youth group camps in the woods; Noah is in charge of the tent, which is in charge of a small public humiliation.',
    [
      SC('Trailhead sign-in', 'woods trailhead with pine trees', ['PASTORMIKE', 'NOAH', 'GRACE']),
      SC('Campsite setup', 'campground with tent and picnic table', ['NOAH', 'CALEB', 'EZEKIEL'], 'bending'),
      SC('Campfire circle', 'campfire at dusk with log seats', ['NOAH', 'GRACE', 'CALEB', 'DEACON'], 'sitting'),
      SC('The tent, midnight', 'campground tent under the stars at night', ['NOAH', 'EZEKIEL']),
      SC('Lake edge, sunrise', 'lake shore at sunrise with dock', ['GRACE', 'CALEB', 'DEACON']),
      SC('Trail back, hero shot', 'forest trail in morning light', ['NOAH', 'PASTORMIKE'], 'walking'),
    ],
    'Gabriel: ask for help with the tent poles. Duke: the pole that flew into the lake is now a boat.', 'Brave people ask for help before the tent wins.'),
  EP(3, 'Mall Behavior', 'Grace is appointed mall chaperone. The mall union immediately files for hazard pay.',
    [
      SC('Mall entrance, Saturday', 'shopping mall entrance with skylight', ['GRACE', 'NOAH', 'CALEB']),
      SC('Food court booth', 'restaurant booth in a mall food court', ['NOAH', 'GRACE', 'CALEB'], 'holdingCup'),
      SC('Pretzel cart ambush', 'mall pretzel kiosk', ['CALEB', 'EZEKIEL'], 'eating'),
      SC('Store window standoff', 'mall storefronts and benches', ['GRACE', 'NOAH'], 'leaning'),
      SC('Fountain plaza', 'mall fountain plaza', ['NOAH', 'GRACE', 'CALEB', 'DEACON']),
      SC('Parking lot, bags loaded', 'house exterior driveway at dusk', ['GRACE', 'NOAH']),
    ],
    'Gabriel: buy the pretzel, skip the scheme. Duke: the fountain is a wishing well with coins. Spend them.', 'Fun is better with a budget and one (1) pretzel.'),
  EP(4, 'High Score Heartbreak', 'Caleb challenges the arcade champion. Noah discovers the high score is literally his name misspelled.',
    [
      SC('Arcade neon entrance', 'arcade with neon sign', ['CALEB', 'NOAH', 'EZEKIEL']),
      SC('Cabinet showdown', 'arcade cabinets row', ['CALEB', 'NOAH'], 'gesturing'),
      SC('Ticket counter negotiation', 'arcade ticket counter', ['EZEKIEL', 'GRACE'], 'leaning'),
      SC('Pizza slice summit', 'arcade pizza table', ['NOAH', 'GRACE', 'CALEB'], 'eating'),
      SC('Champion ceremony', 'arcade prize counter', ['CALEB', 'PASTORMIKE']),
      SC('Sidewalk, tokens spent', 'small-town street at night', ['NOAH', 'CALEB']),
    ],
    'Gabriel: congratulate the champion. Duke: the champion is a plant. Challenge the plant.', 'Winning is fun. Losing to a friend is also somehow fun. Science.'),
  EP(5, 'Pew Perspective', 'Sunday rehearsal goes sideways when the choir needs a tenor and Noah\'s voice is busy being brave.',
    [
      SC('Sanctuary doors, pre-service', 'church sanctuary entrance with stained glass', ['PASTORMIKE', 'GRACE']),
      SC('Pew rehearsal', 'church sanctuary pews with hymnals', ['NOAH', 'GRACE', 'PASTORMIKE'], 'sitting'),
      SC('Organ loft visit', 'church organ pipes and balcony', ['EZEKIEL', 'CALEB']),
      SC('Fellowship hall coffee', 'church fellowship hall with coffee urn', ['PASTORMIKE', 'NOAH', 'DEACON'], 'holdingCup'),
      SC('Sanctuary, full voices', 'church sanctuary at golden light through stained glass', ['NOAH', 'GRACE', 'PASTORMIKE', 'DEACON'], 'sitting'),
      SC('Church steps, handshakes', 'church steps and town square', ['PASTORMIKE', 'NOAH']),
    ],
    'Gabriel: sing the harmony you rehearsed. Duke: harmonize with the organ. From inside the organ.', 'Your voice counts most when it joins the others.'),
  EP(6, 'Road Trip Rules', 'One car, four teens, a scrolling road, and a mixtape with exactly one (1) skip left in it.',
    [
      SC('Driveway, loaded and late', 'house exterior driveway with red pickup truck', ['NOAH', 'GRACE', 'CALEB']),
      SC('Back seat parliament', 'car interior with scrolling road', ['NOAH', 'GRACE', 'CALEB'], 'sitting'),
      SC('Roadside diner booth', 'diner booth with milkshakes and fries', ['NOAH', 'GRACE', 'EZEKIEL'], 'eating'),
      SC('Scenic overlook', 'mountain road scenic overlook', ['GRACE', 'NOAH', 'DEACON']),
      SC('Gas station snack raid', 'roadside gas station at dusk', ['CALEB', 'EZEKIEL'], 'holdingCup'),
      SC('Home streetlights', 'suburban street at night', ['NOAH', 'GRACE']),
      SC('Driveway, hero parking', 'house exterior driveway at night', ['PASTORMIKE', 'NOAH', 'CALEB']),
    ],
    'Gabriel: let Grace pick the song. Duke: skip the song. Skip all songs. Drive in snack silence.', 'The destination is great. The back-seat parliament is better.'),
  EP(7, 'Science Fair Betrayal', 'Ezekiel\'s volcano erupts exactly once — during judging, onto his own whiteboard.',
    [
      SC('Classroom, period one', 'classroom with chalkboard and desks', ['EZEKIEL', 'NOAH', 'GRACE'], 'sitting'),
      SC('Gym exhibit row', 'school gymnasium with display tables', ['EZEKIEL', 'CALEB'], 'bending'),
      SC('Judges\' table', 'gymnasium judges table with scoreboard', ['PASTORMIKE', 'GRACE']),
      SC('Cafeteria debrief', 'school cafeteria tables', ['NOAH', 'EZEKIEL', 'CALEB'], 'eating'),
      SC('Hallway red-string wall', 'high school hallway bulletin board', ['EZEKIEL', 'NOAH'], 'gesturing'),
      SC('Award ribbon moment', 'school gymnasium awards stage', ['EZEKIEL', 'PASTORMIKE', 'DEACON']),
    ],
    'Gabriel: let the volcano do its one eruption. Duke: add MORE lava. Judgment be damned.', 'The best experiment is the one that fails uphill.'),
  EP(8, 'Porch Light Protocol', 'A surprise porch birthday for Pastor Mike. The surprise is also a surprise to Pastor Mike\'s porch.',
    [
      SC('Porch, operation balloons', 'house exterior porch with balloons', ['GRACE', 'CALEB', 'NOAH'], 'bending'),
      SC('Kitchen command center', 'suburban kitchen with island counter', ['GRACE', 'NOAH'], 'holdingCup'),
      SC('Living room ambush positions', 'living room sofa and lamplight', ['NOAH', 'CALEB', 'EZEKIEL'], 'sitting'),
      SC('Porch doorbell moment', 'house front porch at night', ['PASTORMIKE', 'NOAH', 'GRACE']),
      SC('Cake table summit', 'diner booth table with birthday cake', ['PASTORMIKE', 'NOAH', 'GRACE', 'DEACON'], 'eating'),
      SC('Porch steps, quiet finale', 'front porch steps under string lights', ['PASTORMIKE', 'NOAH']),
    ],
    'Gabriel: hide behind the sofa like a pro. Duke: jump out from INSIDE the cake.', 'The best surprises are just love with timing.'),
  EP(9, 'Boardwalk Bet', 'Grace bets Caleb he cannot be chill for one (1) boardwalk afternoon. The ocean takes notes.',
    [
      SC('Boardwalk entrance', 'beach boardwalk with stalls', ['GRACE', 'CALEB', 'NOAH']),
      SC('Ice cream stand standoff', 'boardwalk ice cream stand', ['CALEB', 'GRACE'], 'holdingCup'),
      SC('Beach chairs summit', 'beach chairs and umbrella', ['NOAH', 'EZEKIEL'], 'sitting'),
      SC('Pier rail sunset', 'beach pier at sunset', ['NOAH', 'GRACE'], 'leaning'),
      SC('Tide pool discovery', 'rocky tide pools at the beach', ['CALEB', 'DEACON'], 'kneeling'),
      SC('Boardwalk lights, rematch scheduled', 'boardwalk at night with string lights', ['GRACE', 'CALEB']),
    ],
    'Gabriel: be chill, it is ONE afternoon. Duke: the seagull looked at you. Chase the seagull.', 'Calm is a team sport. Bring snacks.'),
  EP(10, 'Library Hours', 'Study hall becomes a heist movie when Ezekiel misplaces the one book that explains everything.',
    [
      SC('Library steps, cram session', 'library entrance and reading tables', ['NOAH', 'GRACE', 'EZEKIEL'], 'sitting'),
      SC('Stacks expedition', 'library tall bookshelves stacks', ['EZEKIEL', 'NOAH'], 'walking'),
      SC('Reading table summit', 'library reading table with lamps', ['GRACE', 'CALEB'], 'leaning'),
      SC('Librarian\'s desk truce', 'library front desk', ['PASTORMIKE', 'NOAH']),
      SC('Book cart victory lap', 'library stacks at golden window light', ['EZEKIEL', 'DEACON']),
      SC('Library steps, sunset', 'library steps outside at sunset', ['NOAH', 'GRACE']),
    ],
    'Gabriel: ask the librarian. Duke: the book is in the stacks. All of them. Search by vibes.', 'Every mystery ends at the front desk if you ask nicely.'),
  EP(11, 'Talent Show Tantrum', 'The school talent show needs an emcee. Noah volunteers his anxiety in three languages.',
    [
      SC('Auditorium backstage', 'theater stage backstage with curtain', ['NOAH', 'GRACE', 'CALEB']),
      SC('Judges\' table, act one', 'theater stage judges table', ['EZEKIEL', 'PASTORMIKE']),
      SC('Stage fright summit', 'theater stage footlights', ['NOAH', 'GRACE'], 'leaning'),
      SC('Spotlight duet', 'theater stage under spotlight', ['NOAH', 'CALEB', 'DEACON'], 'gesturing'),
      SC('Curtain call chaos', 'theater stage curtain call', ['NOAH', 'GRACE', 'CALEB', 'EZEKIEL']),
      SC('Auditorium doors, applause', 'school auditorium entrance at night', ['PASTORMIKE', 'NOAH']),
    ],
    'Gabriel: bomb kindly, then bow. Duke: encore the act that set off the fire alarm. Twice.', 'Courage looks great under a spotlight.'),
  EP(12, 'The Good Side Finale', 'The whole town square gathers for the kindness-first bake-off. Duke has entered a cake. Gabriel has entered feelings.',
    [
      SC('Town square dawn setup', 'town square gazebo at sunrise', ['PASTORMIKE', 'GRACE', 'CALEB']),
      SC('Bake-off booth row', 'town square gazebo and market stalls', ['NOAH', 'GRACE', 'EZEKIEL']),
      SC('Judges\' gazebo', 'town square gazebo judges table', ['PASTORMIKE', 'NOAH'], 'sitting'),
      SC('Shoulder summit, golden hour', 'town square at sunset with oak trees', ['NOAH', 'GRACE']),
      SC('Church steps finale', 'church sanctuary steps and town square', ['PASTORMIKE', 'NOAH', 'GRACE', 'CALEB', 'DEACON']),
      SC('Town square, picnic lights', 'town square picnic benches at dusk', ['NOAH', 'GRACE', 'EZEKIEL', 'DEACON'], 'eating'),
      SC('Bedroom, season one complete', 'teen bedroom at night with string lights', ['NOAH']),
    ],
    'Gabriel: bake with love. Duke: the entry marked “cake” is structurally a hat. Wear it.', 'Season One lesson: New Hope runs on kindness and one very committed dog.'),
]);

export const SEASON_ONE_PLAN = Object.freeze({
  show: 'THE GOOD SIDE',
  season: 1,
  episodeCount: SEASON_ONE_EPISODES.length,
  target: SEASON_ONE_TARGET,
  episodes: SEASON_ONE_EPISODES,
});

export function planSeasonOne({showName = 'THE GOOD SIDE'} = {}) {
  return {
    show: String(showName || 'THE GOOD SIDE').slice(0, 80),
    season: 1,
    episodeCount: SEASON_ONE_EPISODES.length,
    target: {...SEASON_ONE_TARGET, scenesPerEpisode: [...SEASON_ONE_TARGET.scenesPerEpisode], secondsPerScene: [...SEASON_ONE_TARGET.secondsPerScene]},
    episodes: SEASON_ONE_EPISODES.map((ep) => ({
      ...ep,
      runtimeSeconds: SEASON_ONE_TARGET.runtimeSeconds,
      sceneCount: ep.scenes.length,
      secondsPerScene: Number((SEASON_ONE_TARGET.runtimeSeconds / ep.scenes.length).toFixed(1)),
      scenes: ep.scenes.map((s) => ({...s, cast: [...s.cast]})),
      title: `THE GOOD SIDE — ${ep.title}`,
    })),
    note: 'Each episode: cold open + 5–7 locations (~45–60s each, 6 minutes total), one Gabriel-vs-Duke shoulder debate, Pastor Mike mentor tag. Locations compose procedurally — any future location text works, no preset shortlist required.',
  };
}

// Rich one-episode outline for the Showrunner selector: logline, the
// sequential location beats with their cast and pacing, the shoulder
// debate and the mentor tag — everything the selector preview shows and
// the episode builder consumes.
export function seasonOneOutline(episodeNumber) {
  const ep = seasonOneEpisode(episodeNumber);
  if (!ep) return null;
  return {
    season: 1,
    episodeNumber: ep.episodeNumber,
    code: ep.code,
    title: ep.title,
    logline: ep.logline,
    runtimeSeconds: SEASON_ONE_TARGET.runtimeSeconds,
    sceneCount: ep.scenes.length,
    secondsPerScene: Number((SEASON_ONE_TARGET.runtimeSeconds / ep.scenes.length).toFixed(1)),
    locationBeats: ep.scenes.map((scene, index) => ({
      index: index + 1,
      name: scene.name,
      location: scene.location,
      cast: [...scene.cast],
      poseHint: scene.poseHint ?? '',
    })),
    shoulderDebate: ep.shoulderDebate,
    tag: ep.tag,
  };
}

export function seasonOneEpisode(episodeNumber) {
  const n = Math.round(Number(episodeNumber) || 0);
  return SEASON_ONE_EPISODES.find((ep) => ep.episodeNumber === n) ?? null;
}
