import assert from 'node:assert/strict';
import test from 'node:test';
import {createDesktopOAuth} from '../desktop/oauth.mjs';

test('desktop sign-in uses a temporary random loopback callback and closes after matching state',async()=>{
  let redirectUri;
  const received=[];
  const connect=createDesktopOAuth({
    lifetime:120_000,
    async begin(input) {
      ({redirectUri}=input);
      return {authorizationUrl:'https://accounts.google.com/o/oauth2/v2/auth?state=fixture-state'};
    },
    async finish(input) {received.push(input);},
  });
  await connect();
  assert.match(redirectUri,/^http:\/\/127\.0\.0\.1:\d+\/api\/youtube\/callback$/);
  const wrong=await fetch(redirectUri+'?state=wrong&code=wrong-code');
  assert.equal(wrong.status,400);
  assert.deepEqual(received,[]);
  const valid=await fetch(redirectUri+'?state=fixture-state&code=example-code');
  assert.equal(valid.status,200);
  await valid.text();
  assert.deepEqual(received,[{state:'fixture-state',code:'example-code',error:null}]);
  await assert.rejects(fetch(redirectUri),TypeError);
});
