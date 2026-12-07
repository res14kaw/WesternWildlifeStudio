import assert from 'node:assert/strict';
import test from 'node:test';
import {disablePhoneTailscale,enablePhoneTailscale,inspectPhoneTailscale,PhoneTailscaleError} from '../desktop/phone-tailscale.mjs';

const dns='studio-pc.tailfixture.ts.net';
const host=dns+':8443';
const login='studio-owner@example.com';
const enableArgs=['serve','--bg','--https=8443','http://127.0.0.1:3499'];
const disableArgs=['serve','--bg','--https=8443','--set-path=/','off'];
const nodeStatus={
  BackendState:'Running',
  Self:{DNSName:dns+'.',UserID:7},
  User:{7:{LoginName:login},9:{LoginName:'other-person@example.com'}},
  Peer:{myPhone:{OS:'iOS',UserID:7,Online:true},otherPhone:{OS:'iOS',UserID:9,Online:true}},
  CertDomains:[dns],
};

function serveFixture() {
  return {TCP:{443:{HTTPS:true}},Web:{[dns+':443']:{Handlers:{'/':{Proxy:'http://127.0.0.1:8000'}}}}};
}

function addStudioRoute(config) {
  config.TCP['8443']={HTTPS:true};
  config.Web[host]={Handlers:{'/':{Proxy:'http://127.0.0.1:3499'}}};
  return config;
}

function mockTailnet({status=nodeStatus,config=serveFixture(),change}={}) {
  const calls=[];
  return {calls,config,async run(args) {
    calls.push(args);
    if(args.join(' ')==='status --json') return JSON.stringify(status);
    if(args.join(' ')==='serve status --json') return JSON.stringify(config);
    if(args.join(' ')===enableArgs.join(' ')) {
      if(change) return change(config,args);
      addStudioRoute(config);
      return '';
    }
    assert.deepEqual(args,disableArgs);
    if(change) return change(config,args);
    delete config.TCP['8443'];
    delete config.Web[host];
    return '';
  }};
}

test('Phone Studio reads the exact Windows owner, HTTPS domain, and own iPhone without surfacing raw status',async()=>{
  const {run,calls}=mockTailnet();
  assert.deepEqual(await inspectPhoneTailscale({run}),{
    connected:true,configured:false,conflict:false,host,ownerLogin:login,peerOnline:true,httpsReady:true,code:null,reason:null,
  });
  assert.deepEqual(calls,[['status','--json'],['serve','status','--json']]);

  const shared=mockTailnet({status:{...nodeStatus,Peer:{external:{OS:'iOS',UserID:9,Online:true}}}});
  assert.equal((await inspectPhoneTailscale({run:shared.run})).peerOnline,false);
});

test('enabling and disabling only the private 8443 root preserves existing 443 and verifies each change',async()=>{
  const {run,calls,config}=mockTailnet();
  const options={run};
  assert.equal((await enablePhoneTailscale(options)).configured,true);
  assert.equal((await enablePhoneTailscale(options)).configured,true);
  assert.equal((await disablePhoneTailscale(options)).configured,false);
  assert.equal((await disablePhoneTailscale(options)).configured,false);
  assert.deepEqual(calls.filter(args=>!args.includes('status')),[enableArgs,disableArgs]);
  assert.deepEqual(config,serveFixture());
});

test('existing HTTP, TCP, HTTPS mounts, or Funnel at 8443 block changes',async()=>{
  const cases={
    'other proxy':config=>{addStudioRoute(config).Web[host].Handlers['/'].Proxy='http://127.0.0.1:7777';},
    'another mount':config=>{addStudioRoute(config).Web[host].Handlers['/existing']={Text:'Reserved'};},
    'another hostname':config=>{config.Web['other.tailfixture.ts.net:8443']={Handlers:{'/':{Text:'Reserved'}}};},
    'public Funnel':config=>{config.AllowFunnel={[host]:true}; addStudioRoute(config);},
    'unrelated public Funnel':config=>{config.AllowFunnel={'other.tailfixture.ts.net:8443':true};},
    'HTTP':config=>{config.TCP['8443']={HTTP:true};},
    'TCP':config=>{config.TCP['8443']={TCPForward:'127.0.0.1:8000'};},
    'foreground proxy':config=>{config.Foreground={other:{TCP:{8443:{HTTPS:true}}}};},
  };
  for(const [scenario,modify] of Object.entries(cases)) {
    const {run,calls,config}=mockTailnet();
    modify(config);
    const state=await inspectPhoneTailscale({run});
    assert.equal(state.conflict,true,scenario);
    assert.equal(state.configured,false,scenario);
    await assert.rejects(enablePhoneTailscale({run}),{code:'CONFLICT'});
    await assert.rejects(disablePhoneTailscale({run}),{code:'CONFLICT'});
    assert.equal(calls.every(args=>args.includes('status')),true,scenario);
  }
});

test('owner identity, HTTPS consent and readable Serve config are prerequisites for registration',async()=>{
  const cases=[
    [{...nodeStatus,BackendState:'NeedsLogin'},serveFixture(),'SIGN_IN_REQUIRED'],
    [{...nodeStatus,Self:{...nodeStatus.Self,UserID:6}},serveFixture(),'IDENTITY_UNAVAILABLE'],
    [{...nodeStatus,Self:{...nodeStatus.Self,DNSName:'wrong.invalid'}},serveFixture(),'IDENTITY_UNAVAILABLE'],
    [{...nodeStatus,CertDomains:[]},serveFixture(),'CONSENT_REQUIRED'],
    [nodeStatus,{TCP:'unsupported shape'},'STATUS_UNAVAILABLE'],
  ];
  for(const [status,config,code] of cases) {
    const {run,calls}=mockTailnet({status,config});
    await assert.rejects(enablePhoneTailscale({run}),{code});
    assert.equal(calls.every(args=>args.includes('status')),true,code);
  }
});

test('registration refuses a success response until the exact private route is read back',async()=>{
  const absent=mockTailnet({change:()=>''});
  await assert.rejects(enablePhoneTailscale({run:absent.run}),{code:'VERIFY_FAILED'});

  const exposed=mockTailnet({change:config=>{
    addStudioRoute(config).AllowFunnel={[host]:true};
    return '';
  }});
  await assert.rejects(enablePhoneTailscale({run:exposed.run}),{code:'CONFLICT'});
  assert.deepEqual(exposed.calls.filter(args=>!args.includes('status')),[enableArgs]);
});

test('CLI failures are sanitized and distinguish missing Tailscale, HTTPS consent, and elevation',async()=>{
  const absent=await inspectPhoneTailscale({run:()=>{throw Object.assign(new Error('private path'),{code:'ENOENT'});}});
  assert.equal(absent.code,'NOT_INSTALLED');
  assert.doesNotMatch(absent.reason,/private path/);

  for(const [detail,code] of [
    ['Open https://login.tailscale.com/f/secret-consent-token','CONSENT_REQUIRED'],
    ['Access is denied. Private account secret','ELEVATION_REQUIRED'],
    ['Another client is changing the serve config','CONFIG_CHANGED'],
  ]) {
    const failed=mockTailnet({change:()=>{throw Object.assign(new Error('raw-data'),{stderr:detail});}});
    await assert.rejects(enablePhoneTailscale({run:failed.run}),error=>{
      assert.ok(error instanceof PhoneTailscaleError);
      assert.equal(error.code,code);
      assert.doesNotMatch(error.message,/secret|raw-data|login\.tailscale/);
      return true;
    });
  }
});
