import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createPhoneControl} from '../desktop/phone-control.mjs';

async function fixture(t,settings={}) {
  const profile=await mkdtemp(path.join(os.tmpdir(),'wws-phone-control-'));
  t.after(()=>rm(profile,{recursive:true,force:true}));
  const calls=[];
  const route={connected:true,configured:false,conflict:false,host:'studio.tail.ts.net:8443',
    ownerLogin:'phone-owner@example.com',peerOnline:true,...settings};
  const control=createPhoneControl({profile,ui:profile,requestWorker:()=>{},
    inspect:async()=>({...route}),
    enable:async()=>{calls.push('serve');route.configured=true;return {...route};},
    disable:async()=>{calls.push('disable');route.configured=false;return {...route};},
    startBridge:async({host,ownerLogin})=>{
      calls.push('bind');
      assert.equal(host,route.host);
      assert.equal(ownerLogin,route.ownerLogin);
      return {
        status:()=>({listening:true,paired:true,url:'https://'+host}),
        pair:()=>({code:'12345678',expiresAt:Date.now()+1000}),
        close:async()=>{calls.push('close');},
        revoke:async()=>{calls.push('revoke');},
      };
    },
  });
  return {profile,control,route,calls};
}

test('phone access is opt-in and enables only the dedicated route with a private listener',async t=>{
  const {control,profile,calls}=await fixture(t);
  await control.restore();
  assert.deepEqual(calls,[]);
  const status=await control.request('phone/enable',{});
  assert.equal(status.url,'https://studio.tail.ts.net:8443');
  assert.equal(status.connected,true);
  assert.equal(status.ownerLogin,undefined);
  assert.deepEqual(calls,['bind','serve']);
  assert.deepEqual(JSON.parse(await readFile(path.join(profile,'phone-settings.json'),'utf8')),{enabled:true});
  assert.equal((await control.request('phone/pair',{})).code,'12345678');
  assert.equal((await control.request('phone/disable',{})).connected,false);
  assert.deepEqual(calls,['bind','serve','revoke','close','disable']);
});

test('restore never configures a new Tailscale route or works around a port conflict',async t=>{
  const {control,profile,route,calls}=await fixture(t);
  await writeFile(path.join(profile,'phone-settings.json'),'{"enabled":true}');
  await control.restore();
  assert.deepEqual(calls,[]);
  route.conflict=true;
  await assert.rejects(control.request('phone/enable',{}));
  assert.deepEqual(calls,[]);
  route.conflict=false;
  route.configured=true;
  await control.restore();
  assert.deepEqual(calls,['bind']);
  route.connected=false;
  assert.equal((await control.request('phone/status')).connected,false);
  assert.deepEqual(calls,['bind','close']);
});
