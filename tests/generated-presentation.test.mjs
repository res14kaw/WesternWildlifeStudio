import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import {illustrationArtwork} from '../src/lib/local-illustration.mjs';
import {captionPhrases,spokenCaption} from '../src/video/caption-phrases.mjs';

test('timed captions stay together through a short spoken phrase and clear on longer pauses',()=>{
  const words=[['Look',0,180],['at',180,270],['the',270,330],['wings.',330,575],['Now',1100,1230],
    ['watch',1260,1430],['the',1430,1490],['glide.',1490,1710]].map(([text,startMs,endMs])=>({text,startMs,endMs}));
  const pages=captionPhrases(words);
  assert.deepEqual(pages.map(({text})=>text),['Look at the wings.','Now watch the glide.']);
  const timing={voiceStartMs:1000};
  assert.equal(spokenCaption(timing,pages,1190),'Look at the wings.');
  assert.equal(spokenCaption(timing,pages,1900),'');
  assert.equal(spokenCaption(timing,pages,2130),'Now watch the glide.');
});

test('paper-glide variants use undistorted HD sprites and keep repeated action cuts distinct',async()=>{
  const assets=await Promise.all([
    {format:'long',visualAction:'launch'},
    {format:'short',visualAction:'lift'},
    {format:'long',visualAction:'lift'},
  ].map(async ({format,visualAction},index)=>{
    const artwork=illustrationArtwork({format,prompt:'How a Paper Airplane Glides'},
      {sceneId:'scene-'+index,visualAction,heading:'Paper airplane'});
    assert.equal(artwork.motionPreset,'paper-glide');
    assert.doesNotMatch(artwork.svg,/<text\b/u);
    const buffer=await sharp(Buffer.from(artwork.svg)).png().toBuffer();
    const image=sharp(buffer);
    const {width,height,hasAlpha}=await image.metadata();
    assert.deepEqual([width,height],[1920,1080]);
    assert.equal(hasAlpha,true);
    const {min,max}= (await image.stats()).channels[3];
    assert.deepEqual([min,max],[0,255]);
    return createHash('sha256').update(buffer).digest('hex');
  }));
  assert.equal(new Set(assets).size,3);
  assert.equal(illustrationArtwork({format:'long',prompt:'The reef'},{sceneId:'opening',heading:'The reef'}).motionPreset,undefined);
});
