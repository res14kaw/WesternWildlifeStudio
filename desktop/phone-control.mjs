import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {startPhoneBridge} from './phone-bridge.mjs';
import {disablePhoneTailscale,enablePhoneTailscale,inspectPhoneTailscale} from './phone-tailscale.mjs';

export function createPhoneControl({profile,ui,requestWorker,disabled=false,
  inspect=inspectPhoneTailscale,enable=enablePhoneTailscale,disable=disablePhoneTailscale,startBridge=startPhoneBridge}) {
  const settingsFile=path.join(profile,'phone-settings.json');
  const sessionFile=path.join(profile,'phone-sessions.json');
  let bridge;
  let bridgeHost;
  let bridgeLogin;
  let issue='';
  let serial=Promise.resolve();

  async function configured() {
    try {return JSON.parse(await readFile(settingsFile,'utf8')).enabled===true;}
    catch(error) {
      if(error.code==='ENOENT') return false;
      throw new Error('Phone access settings could not be read.');
    }
  }

  async function remember(enabled) {
    await mkdir(profile,{recursive:true});
    const temporary=settingsFile+'.tmp';
    await writeFile(temporary,JSON.stringify({enabled})+'\n',{mode:0o600});
    await rename(temporary,settingsFile);
  }

  async function closeBridge() {
    const previous=bridge;
    bridge=undefined;
    bridgeHost=undefined;
    bridgeLogin=undefined;
    await previous?.close();
  }

  async function startFor(tailscale) {
    if(bridge&&tailscale.host===bridgeHost&&tailscale.ownerLogin===bridgeLogin) return;
    await closeBridge();
    bridge=await startBridge({ui,requestWorker,sessionFile,host:tailscale.host,ownerLogin:tailscale.ownerLogin});
    bridgeHost=tailscale.host;
    bridgeLogin=tailscale.ownerLogin;
  }

  async function restore() {
    if(disabled||!await configured()) return;
    try {
      const state=await inspect();
      if(state.connected&&state.configured&&!state.conflict) await startFor(state);
      else issue=state.reason||'Reconnect phone access in Settings.';
    } catch {
      issue='Phone access could not start. Open Settings to reconnect.';
    }
  }

  async function status() {
    if(disabled) return {available:false,enabled:false,connected:false,reason:'Phone access is unavailable in this Studio session.'};
    const enabled=await configured();
    const network=await inspect();
    if(bridge&&(!enabled||!network.connected||network.conflict||!network.configured||network.host!==bridgeHost||
      network.ownerLogin!==bridgeLogin)) await closeBridge();
    if(enabled&&!bridge&&network.connected&&network.configured&&!network.conflict) {
      try {await startFor(network);issue='';}
      catch {issue='Studio could not start its private phone listener.';}
    }
    const local=bridge?.status();
    return {
      available:true,enabled,connected:Boolean(local?.listening&&network.configured),
      paired:Boolean(local?.paired),url:network.configured&&local?.listening?local.url:null,
      peerOnline:Boolean(network.peerOnline),reason:network.reason||issue||'',
      pairingExpiresAt:local?.pairingExpiresAt??null,conflict:Boolean(network.conflict),
    };
  }

  async function enableAccess() {
    const initial=await inspect();
    if(!initial.connected||initial.conflict) throw new Error(initial.reason||'Sign in to Tailscale on Windows to enable phone access.');
    try {
      await startFor(initial);
      const active=initial.configured?initial:await enable();
      if(!active.configured||active.host!==initial.host||active.ownerLogin!==initial.ownerLogin) {
        throw new Error('Tailscale did not confirm the private Studio address.');
      }
      await remember(true);
      issue='';
    } catch(error) {
      await closeBridge();
      throw error;
    }
    return status();
  }

  async function disableAccess() {
    await remember(false);
    try {
      if(bridge) await bridge.revoke();
    } finally {
      await closeBridge();
      await rm(sessionFile,{force:true});
    }
    await disable();
    issue='';
    return status();
  }

  async function run(route,body) {
    if(route==='phone/status'&&body===undefined) return status();
    if(disabled||body===undefined||Object.keys(body).length) throw new Error('Unsupported phone access request.');
    if(route==='phone/enable') return enableAccess();
    if(route==='phone/disable') return disableAccess();
    if(route==='phone/pair'||route==='phone/revoke') {
      const current=await status();
      if(!current.connected||!bridge) throw new Error('Enable private phone access before pairing or revoking a phone.');
      if(route==='phone/pair') return bridge.pair();
      await bridge.revoke();
      return status();
    }
    throw new Error('Unsupported phone access request.');
  }

  function request(route,body) {
    const next=serial.then(()=>run(route,body));
    serial=next.catch(()=>{});
    return next;
  }

  return {restore,request,close:closeBridge};
}
