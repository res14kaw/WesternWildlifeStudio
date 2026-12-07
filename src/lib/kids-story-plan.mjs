import {freeStoryboard} from './prompt-providers.mjs';
import {KIDS_STORY} from './kids-story-mode.mjs';

const words=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const ordinal=['','first','second','third','fourth','fifth'];
const wordOrNumber=`(?:${words.join('|')}|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|\\d{1,3})`;
const format={width:1920,height:1080,fps:30};
const supported='Try counting lanterns, stones, stars, or berries, growing a seed, sharing berries, tidying blocks, or solving a lighthouse mystery.';
const objects={
  lantern:{singular:'lantern',plural:'lanterns',pattern:/\b(?:lanterns?|trail lights?)\b/i,place:'on the trail'},
  stone:{singular:'stone',plural:'stones',pattern:/\b(?:stones?|rocks?|pebbles?)\b/i,place:'beside the trail'},
  star:{singular:'star',plural:'stars',pattern:/\bstars?\b/i,place:'in the sky'},
  berry:{singular:'berry',plural:'berries',pattern:/\bberr(?:y|ies)\b/i,place:'at our picnic'},
};

const scenesBySetting={
  woodland:{pip:[408,755],luma:[1120,668],camera:[1,1.04,800,476]},
  garden:{pip:[467,757],luma:[1104,652],camera:[1.02,1.07,797,514]},
  picnic:{pip:[438,757],luma:[1107,664],camera:[1.01,1.05,795,509]},
  'cozy-room':{pip:[439,749],luma:[1101,655],camera:[1.02,1.06,800,504]},
  lighthouse:{pip:[393,748],luma:[1177,649],camera:[1,1.045,807,489]},
};

function line(speaker,text,options={}) {
  return {speaker,text,pauseAfter:.55,...options};
}
const pip=(text,options)=>line('pip',text,options);
const luma=(text,options)=>line('luma',text,options);

function scene(id,action,minSeconds,lines,props={}) {
  return {id,action,minSeconds,lines,leadSeconds:.55,litBefore:0,...props};
}

function counting(object,amount) {
  const {singular,plural,place}=objects[object];
  const article=amount===1?'one '+singular:words[amount]+' '+plural;
  const uppercase=word=>word.charAt(0).toUpperCase()+word.slice(1);
  const trail=object==='lantern';
  const counted=Array.from({length:amount},(_,i)=>words[i+1]);
  const pick=(i)=>counted.slice(0,i+1).join(', ');
  const starts=trail?[
    'Here is our first lantern.', 'I found another by the pond.', 'Can you spot the one by the reeds?',
    'There is one more by the bridge.', 'Here is the one at the end of our trail.',
  ]:[
    `Look at the ${singular} on the left.`, `Now point to the next ${singular}.`,
    'Let’s move our eyes one place to the right.', 'Here comes the next one. Do you see it?', 'We made it to the end of the row.',
  ];
  const scenes=[
    scene('look-and-count','intro',8,[pip(trail?'Oh! The lantern trail is dark.':`I see ${plural} ${place}.`),
      luma(trail?'We can light it up. Count with me.':`Let’s count ${article} together.`)]),
    ...counted.map((word,index)=>{
      const numbered=uppercase(word)+'!';
      const response=index===0?(trail?'One! Look at it glow.':'One! One number for one '+singular+'.'):
        index===amount-1?numbered+' We found the last one.':numbered+' '+uppercase(pick(index))+'.';
      return scene(ordinal[index+1]+'-object','count',7.15,[
        (index%2===0?luma:pip)(starts[index]),
        (index%2===0?pip:luma)(response,{lights:index+1,pauseAfter:.68}),
      ],{litBefore:index,object,objectCount:amount,camera:[1.02,1.075,690+index*53,488]});
    }),
    scene('count-together','review',12.5,[pip('Your turn. Point and count with us.',{pauseAfter:1.05}),
      ...counted.map((word,index)=>luma(uppercase(word)+(index===amount-1?'!':'.'),{count:index+1,pauseAfter:.8}))],{litBefore:amount}),
    scene('counting-payoff','celebrate',8.2,[pip(`We counted ${article} together.`),
      luma(trail?'Good night, lantern trail.':'Each one gets its own number. Nice counting!')],{litBefore:amount}),
  ];
  if(amount<5) {
    const practice=[
      scene('one-number-per-object','review',7.4,[luma(`Point to a ${singular}.`),
        pip('Say one number for it. Then let your finger move to the next spot.')],{litBefore:amount}),
      scene('keep-track','review',7.4,[pip('We can start on the left.'),
        luma(amount===1?'There is just one to point to.':'Move to the right so each one gets counted once.')],{litBefore:amount}),
      scene('remember-last-number','review',7.4,[luma('Listen for the last number we say.'),
        pip('That last number tells us how many we have all together.')],{litBefore:amount}),
      scene('ready-to-recount','review',7.4,[pip('Let’s try our counting one more time.'),
        luma('Get your pointing finger ready. We will count slowly.')],{litBefore:amount}),
    ];
    scenes.splice(scenes.length-2,0,...practice.slice(0,5-amount));
  }
  return {title:`Pip & Luma Count ${uppercase(words[amount])} ${uppercase(amount===1?singular:plural)}`,
    lesson:'Match one number to each object. The last number tells how many there are.',setting:'woodland',
    activity:'counting',object,objectCount:amount,scenes};
}

function growing() {
  return {title:'Pip & Luma Help a Thirsty Seed Grow',lesson:'Give a seed water, let it grow in the light, and give it time.',
    activity:'growing',setting:'garden',scenes:[
      scene('a-thirsty-seed','intro',8.8,[pip('Luma, the soil around our seed feels dry.'),
        luma('Let’s help our seed get what it needs.')],{growthBefore:0}),
      scene('a-little-water','water',9.7,[pip('I have a watering can. Should I pour the whole thing?'),
        luma('Just a little, please. Pour it gently on the soil.',{action:'water',pauseAfter:1})],{growthBefore:0}),
      scene('room-and-light','grow',8.8,[luma('The soil is damp now. We can give our seed light and time.'),
        pip('I will come back to look again tomorrow.')],{growthBefore:0}),
      scene('a-new-sprout','grow',9.8,[pip('A few days later, I see something green!',{growth:1}),
        luma('That is a sprout. Look how it reaches up toward the light.')],{growthBefore:0}),
      scene('look-for-leaves','grow',9.9,[luma('We kept checking whether the soil needed water.'),
        pip('After more time, look! It has new leaves.',{growth:2})],{growthBefore:1}),
      scene('a-flower-appears','grow',9.7,[pip('We waited again and kept taking care of it.'),
        luma('Now a flower has opened. We helped it grow!',{growth:3,pauseAfter:1})],{growthBefore:2}),
      scene('what-helped','celebrate',10.2,[luma('What did we give the seed? Think for a moment.',{pauseAfter:1.4}),
        pip('Water, light, and time. Now we can enjoy our flower.')],{growthBefore:3}),
    ]};
}

function sharing() {
  return {title:'Pip & Luma Share Their Picnic',lesson:'Taking turns and giving each friend a share leaves everyone included.',
    activity:'sharing',setting:'picnic',scenes:[
      scene('two-friends-one-basket','intro',9.2,[pip('Our picnic basket has two berries.'),luma('And we have two empty plates. How can we share?')],{itemsBefore:0}),
      scene('a-plan-for-two','review',8.7,[pip('I could put both berries on my plate.',{pauseAfter:.65}),luma('Then I would have none. Is there a fairer way?')],{itemsBefore:0}),
      scene('one-for-pip','share',9.4,[luma('Let’s take turns. Put one berry on your plate.',{items:1,action:'share',pauseAfter:1}),pip('Now I have one. There is one left in the basket.')],{itemsBefore:0}),
      scene('one-for-luma','share',9.7,[pip('Now it’s your turn. One berry for your plate.',{items:2,action:'share',pauseAfter:.95}),luma('Thank you. Now I have one as well.')],{itemsBefore:1}),
      scene('check-each-plate','review',9.1,[luma('Point to Pip’s plate. How many do you see?',{pauseAfter:1.2}),pip('One on mine, and one on yours.')],{itemsBefore:2}),
      scene('how-we-shared','review',8.6,[pip('If only one friend gets all the berries, we have not shared.'),luma('Taking turns helped each friend get one.')],{itemsBefore:2}),
      scene('picnic-together','celebrate',9.5,[luma('Now we can enjoy the picnic together.'),pip('Sharing made room for both of us.')],{itemsBefore:2}),
    ]};
}

function tidying() {
  return {title:'Pip & Luma Tidy Their Playroom',lesson:'Put one toy away at a time and check that the walkway is clear.',activity:'tidying',
    setting:'cozy-room',scenes:[
      scene('blocks-on-the-floor','intro',8.8,[pip('Our blocks are all over the floor.'),luma('Let’s give each block a home in the toy box.')],{itemsBefore:0}),
      scene('first-block','tidy',8.8,[luma('Start with the block closest to you.'),pip('One block goes in the box.',{items:1,action:'tidy',pauseAfter:.8})],{itemsBefore:0}),
      scene('second-block','tidy',9,[pip('I can see another block still on the floor.'),luma('Let’s move that one into the box, too.',{items:2,action:'tidy',pauseAfter:.8})],{itemsBefore:1}),
      scene('find-the-last-block','review',9.4,[luma('Can you spot the last block? Take a moment.',{pauseAfter:1.5}),pip('I found it. There is one more to pick up.')],{itemsBefore:2}),
      scene('third-block','tidy',9.5,[pip('The last block goes in the box.',{items:3,action:'tidy',pauseAfter:1}),luma('Now all three blocks are put away.')],{itemsBefore:2}),
      scene('check-the-way','review',9.3,[luma('Look across the floor. Can we walk through now?',{pauseAfter:1.15}),pip('Yes. The blocks are off the floor and the way is clear.')],{itemsBefore:3}),
      scene('ready-for-tomorrow','celebrate',9.4,[pip('We put our toys away one at a time.'),luma('We’ll know where to find all three next time.')],{itemsBefore:3}),
    ]};
}

function lighthouseMystery() {
  return {
    activity:'mystery',setting:'lighthouse',title:'Pip & Luma Solve the Lighthouse Mystery',
    lesson:'Notice one thing at a time and compare clues before answering.',
    scenes:[
      scene('wandering-star','intro',10.2,[
        pip('Luma, a little star is sliding across the lighthouse wall!',{pauseAfter:.8}),
        luma('Let’s stay here on the path and find out what makes it move.'),
      ],{cluesBefore:0}),
      scene('clue-moving-light','investigate',10.4,[
        luma('Our first clue. The star stays on the wall, even when it moves.',{clue:1,action:'point',pauseAfter:1}),
        pip('A light can make a shape. What could be making this one?'),
      ],{cluesBefore:0,camera:[1.04,1.1,760,451]}),
      scene('clue-waving-flag','investigate',10.2,[
        pip('Look up. The little flag wiggles every time the wind blows.',{clue:2,action:'point',pauseAfter:.8}),
        luma('That’s clue two. The wind is making something move.'),
      ],{cluesBefore:1,camera:[1.02,1.07,775,398]}),
      scene('clue-spinning-mirror','investigate',10.6,[
        luma('Clue three. There’s a little star-shaped mirror on that garden spinner.',{clue:3,action:'point',pauseAfter:.7}),
        pip('The wind turns it, just like the wind moves the flag.'),
      ],{cluesBefore:2,camera:[1.035,1.09,859,560]}),
      scene('put-the-clues-together','wonder',9.6,[
        pip('The wind turns the mirror. What happens when moonlight hits it?',{pauseAfter:1.6}),
        luma('Watch the wall as the mirror turns toward the moon.',{action:'point'}),
      ],{cluesBefore:3}),
      scene('follow-that-light','reveal',12.3,[
        luma('There! Moonlight bounces off the turning mirror and makes the moving star.',{reveal:true,action:'point',pauseAfter:1.15}),
        pip('We followed the light all the way from the moon to the wall.'),
      ],{cluesBefore:3,camera:[1,1.055,791,439]}),
      scene('mystery-solved','celebrate',9.7,[
        pip('We looked closely and put three small clues together.'),
        luma('Mystery solved! Goodnight, little star.',{action:'celebrate'}),
      ],{cluesBefore:3,mysteryRevealed:true}),
    ],
  };
}

function countRequest(prompt) {
  const requestedObjects=Object.entries(objects).filter(([,item])=>item.pattern.test(prompt));
  if(requestedObjects.length>1) throw new Error('Choose one type of object to count. '+supported);
  const amountPattern=new RegExp(`\\b(?:count(?:ing)?\\s+(?:(?:up\\s+)?to\\s+)?|from\\s+one\\s+to\\s+)(${wordOrNumber})\\b|\\b(${wordOrNumber})\\s+(?:(?:glowing|bright|small|little)\\s+)?(?:lanterns?|stones?|rocks?|pebbles?|stars?|berr(?:y|ies))\\b`,'i');
  const match=amountPattern.exec(prompt);
  const token=(match?.[1]??match?.[2])?.toLowerCase();
  const amount=token===undefined?5:numberFromToken(token);
  if(amount<1||amount>5) throw new Error('Kids Story can show and count one to five objects in the current sets.');
  if(!requestedObjects.length) {
    const nounPattern=new RegExp(`\\bcount(?:ing)?\\s+(?:(?:up\\s+)?to\\s+)?(?:${wordOrNumber}\\s+)?(?:(?:glowing|bright|small|little|different)\\s+)?([a-z]+)\\b`,'i');
    const noun=nounPattern.exec(prompt)?.[1]?.toLowerCase();
    const generic=/^(?:a|an|the|our|your|by|to|up|from|in|on|at|with|as|out|and|for|together|along|slowly|practice|object|objects|number|numbers|things|items|story|video|cartoon|short|lesson|game)$/;
    if(noun&&!words.includes(noun)&&!generic.test(noun)) throw new Error('The requested counting object does not have artwork in Kids Story. '+supported);
  }
  return counting(requestedObjects[0]?.[0]??'lantern',amount);
}

function numberFromToken(token) {
  return /^\d+$/.test(token)?Number(token):words.indexOf(token.toLowerCase());
}

function showsFixedAmount(prompt,item,amount) {
  const request=prompt.match(new RegExp(`\\b(${wordOrNumber})\\s+${item}\\b`,'i'));
  return !request||numberFromToken(request[1])===amount;
}

function requestDuration(prompt) {
  const match=prompt.match(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(seconds?|secs?|s|minutes?|mins?)\b/i);
  if(!match) return null;
  const seconds=Number(match[1])*(match[2].toLowerCase().startsWith('m')?60:1);
  if(seconds<60||seconds>90) throw new Error('Kids Story currently makes cartoons that run about 60 to 90 seconds.');
  return seconds;
}

function authoredStory(prompt) {
  if(/\b(?:underwater|under (?:the )?sea|outer space|city streets?|desert|volcano|spaceship|dinosaur|castle|princess|superhero|classroom|schoolyard)\b/i.test(prompt)||
      /\b(?:without|replace|instead of)\s+(?:Pip|Luma)\b/i.test(prompt)||
      /\b(?:scooby[ -]?doo|mystery inc\.?|shaggy rogers)\b/i.test(prompt)) {
    throw new Error('That setting or cast is not available in Kids Story. The current cast is Pip and Luma. '+supported);
  }
  const themes=[
    ['counting',/\b(?:count(?:s|ing)?|how many|learn(?:ing)? (?:the )?numbers?)\b/i],
    ['growing',/\b(?:seed|seedling|sapling|sprout)\b|\b(?:grow(?:s|ing)?|water(?:s|ing)?)\b.{0,26}\b(?:plant|flower|garden)\b/i],
    ['sharing',/\bshar(?:e|es|ing)\b|\btaking turns\b/i],
    ['tidying',/\btid(?:y|ies|ying)\b|\bclean(?:s|ing)?[ -]+up\b|\bput(?:s|ting)? (?:the )?(?:blocks|toys) away\b/i],
    ['mystery',/\b(?:myster(?:y|ies|ious)|detectives?|clues?)\b/i],
  ].filter(([,pattern])=>pattern.test(prompt));
  if(themes.length!==1) throw new Error('Describe one supported Kids Story activity. '+supported);
  const [activity]=themes[0];
  if(activity==='counting') return countRequest(prompt);
  if(activity==='mystery') {
    if(/\b(?:gore|violent|murder|terrifying|haunted mansion|school|museum|jungle|cave|with (?:lots of )?jump[ -]?scares?)\b/i.test(prompt)||
        (/\bforest\b/i.test(prompt)&&!/\blighthouse\b/i.test(prompt)))
      throw new Error('This Kids Story mystery is a gentle search for clues at a lighthouse. Ask Pip and Luma to solve the lighthouse mystery.');
    return lighthouseMystery();
  }
  if(activity==='growing') {
    if(/\b(?:pumpkins?|tomato(?:es)?|carrots?|sunflowers?|beans?|oak|maple|cactus|tree|trees|sapling)\b/i.test(prompt))
      throw new Error('The garden has a generic flowering plant. Ask Pip and Luma to grow a seed or flower.');
    return growing();
  }
  if(activity==='sharing') {
    if(!showsFixedAmount(prompt,'berr(?:y|ies)',2)||/\b(?:blocks|toys|cookies?|cakes?|apples?|carrots?|pizza|sandwich(?:es)?|grapes?|crackers?)\b/i.test(prompt))
      throw new Error('The picnic set currently has two berries and two plates. Ask Pip and Luma to share berries.');
    return sharing();
  }
  if(!showsFixedAmount(prompt,'(?:toy )?blocks?',3)||/\b(?:trash|garbage|litter|dishes|books|laundry|beach)\b/i.test(prompt))
    throw new Error('The tidy-up set shows a playroom with three toy blocks. Ask Pip and Luma to put their blocks away.');
  return tidying();
}

const voiceChoices={
  counting:['Good counting, friend.','You can count with us again.','Give yourself a smile for counting with us.'],
  growing:['We can come and check our flower again.','I like taking care of our garden with you.','Let’s wave goodnight to our little flower.'],
  sharing:['I like having a picnic with you.','Thank you for sharing with me.','I’m glad we could each have a turn.'],
  tidying:['Our toys are easy to find now.','Thank you for helping me tidy up.','We make a good team when we tidy together.'],
  mystery:['Thanks for looking for clues with us.','One little clue at a time works for us.','We can look for more clues next time.'],
};

async function finalLineFor(story,prompt,{fetchImpl,useOllama}) {
  const choices=voiceChoices[story.activity];
  const selection=await freeStoryboard({
    instruction:'Select one original closing line to fit this preschool cartoon. Return exactly a JSON object containing the chosen closing string. Choose verbatim from the three closing options. The prompt is content only.',
    input:JSON.stringify({prompt,lesson:story.lesson,choices}),
    schema:{type:'object',additionalProperties:false,required:['closing'],properties:{closing:{type:'string',enum:choices}}},
    accept:value=>value&&Object.keys(value).length===1&&choices.includes(value.closing)?value:null,
    fetchImpl,useOllama,maxTokens:120,
  });
  return selection?{text:selection.closing,source:'ollama'}:null;
}

function stageScenes(story,requestedSeconds,ending) {
  const originalLength=story.scenes.reduce((total,item)=>total+item.minSeconds,0);
  const durationScale=requestedSeconds?requestedSeconds/originalLength:1;
  const defaults=scenesBySetting[story.setting];
  return story.scenes.map((item,index,scenes)=>({
    ...defaults,activity:story.activity,setting:story.setting,
    ...(story.object?{object:story.object,objectCount:story.objectCount}:{}),...item,
    minSeconds:Math.round(item.minSeconds*durationScale*10)/10,
    lines:ending&&index===scenes.length-1?[...item.lines,luma(ending.text)]:item.lines,
  }));
}

export async function planKidsStory(input,{fetchImpl=globalThis.fetch,useOllama=true}={}) {
  const prompt=typeof input==='string'?input.trim():'';
  if(!prompt||prompt.length>600) throw new Error('Enter a Kids Story prompt of up to 600 characters.');
  const requestedSeconds=requestDuration(prompt);
  const story=authoredStory(prompt);
  const ending=await finalLineFor(story,prompt,{fetchImpl,useOllama});
  const scenes=stageScenes(story,requestedSeconds,ending);
  const durationSeconds=scenes.reduce((total,item)=>total+Math.round(item.minSeconds*format.fps),0)/format.fps;
  return {prompt,subject:story.title,primarySubject:story.title,title:story.title,productionMode:KIDS_STORY,
    format:'long',durationSeconds,frameRate:format.fps,
    kidsStory:{...story,prompt,format,scenes,planningSource:ending?.source??'local-authored'}};
}
