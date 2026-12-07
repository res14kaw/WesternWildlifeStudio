import {execFile} from 'node:child_process';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

export const PHONE_BACKEND_PORT=3499;
export const PHONE_SERVE_PORT=8443;
const proxyTarget='http://127.0.0.1:'+PHONE_BACKEND_PORT;
const httpsFlag='--https='+PHONE_SERVE_PORT;
const exec=promisify(execFile);
const statusMessage={
  NOT_INSTALLED:'Install Tailscale on this Windows computer to enable Phone Studio.',
  SIGN_IN_REQUIRED:'Sign in to Tailscale on this Windows computer and connect it to your tailnet.',
  IDENTITY_UNAVAILABLE:'Tailscale is connected, but Studio could not verify the Windows device name and its user account.',
  CONSENT_REQUIRED:'The tailnet owner needs to enable Tailscale HTTPS Certificates before Phone Studio can be shared.',
  ELEVATION_REQUIRED:'Windows denied the Tailscale change. Run the Phone Studio setup from an elevated Windows session.',
  CONFLICT:'Tailscale port 8443 already has a different Serve or Funnel configuration.',
  CONFIG_CHANGED:'The Tailscale configuration changed while Studio was checking it. Check the current setup before retrying.',
  STATUS_UNAVAILABLE:'Studio could not verify the current Tailscale configuration.',
  COMMAND_TIMEOUT:'Tailscale took too long to answer. Check that the Windows Tailscale service is running.',
  COMMAND_FAILED:'Tailscale could not complete the Phone Studio change.',
  VERIFY_FAILED:'Tailscale did not confirm the requested private Phone Studio configuration.',
  BUSY:'A Phone Studio Tailscale change is already running.',
};

export class PhoneTailscaleError extends Error {
  constructor(code) {
    super(statusMessage[code]);
    this.name='PhoneTailscaleError';
    this.code=code;
  }
}

function classifyCliError(error,fallback) {
  if(error instanceof PhoneTailscaleError) return error;
  const detail=[error?.stderr,error?.stdout,error?.message].filter(value=>typeof value==='string').join('\n');
  if(error?.code==='ENOENT') return new PhoneTailscaleError('NOT_INSTALLED');
  if(/another client is changing|precondition failed/i.test(detail)) return new PhoneTailscaleError('CONFIG_CHANGED');
  if(/error enabling https feature|https certificates?.*(?:enable|disabled)|enable https|login\.tailscale\.com\/f\//i.test(detail)) {
    return new PhoneTailscaleError('CONSENT_REQUIRED');
  }
  if(/not logged in|not signed in|needslogin|no active profile/i.test(detail)) return new PhoneTailscaleError('SIGN_IN_REQUIRED');
  if(['EACCES','EPERM'].includes(error?.code)||/access (?:is )?denied|permission denied|requires elevation|run as administrator/i.test(detail)) {
    return new PhoneTailscaleError('ELEVATION_REQUIRED');
  }
  if(error?.killed||error?.code==='ETIMEDOUT') return new PhoneTailscaleError('COMMAND_TIMEOUT');
  return new PhoneTailscaleError(fallback);
}

async function runWindowsTailscale(args) {
  if(process.platform!=='win32') throw new PhoneTailscaleError('NOT_INSTALLED');
  const roots=new Set([process.env.ProgramW6432,process.env.ProgramFiles,process.env['ProgramFiles(x86)']]);
  for(const root of roots) {
    if(typeof root!=='string'||!path.win32.isAbsolute(root)) continue;
    const binary=path.win32.join(root,'Tailscale','tailscale.exe');
    try { await access(binary); }
    catch(error) {
      if(error.code==='ENOENT'||error.code==='ENOTDIR') continue;
      throw error;
    }
    const {stdout}=await exec(binary,args,{encoding:'utf8',timeout:12_000,maxBuffer:2*1024*1024,windowsHide:true});
    return stdout;
  }
  throw new PhoneTailscaleError('NOT_INSTALLED');
}

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function configMap(config,name) {
  const map=config[name];
  if(map==null) return {};
  if(!record(map)) throw new PhoneTailscaleError('STATUS_UNAVAILABLE');
  return map;
}

function servePortEntries(config) {
  if(!record(config)) throw new PhoneTailscaleError('STATUS_UNAVAILABLE');
  const tcpMap=configMap(config,'TCP');
  const tcp=Object.hasOwn(tcpMap,String(PHONE_SERVE_PORT));
  const onPhonePort=key=>/:0*8443$/.test(key);
  const web=Object.entries(configMap(config,'Web')).filter(([host])=>onPhonePort(host));
  const publicAccess=Object.entries(configMap(config,'AllowFunnel')).some(([host,enabled])=>onPhonePort(host)&&enabled!==false);
  return {tcp,tcpHandler:tcpMap[PHONE_SERVE_PORT],web,publicAccess,occupied:tcp||web.length>0||publicAccess};
}

function phoneConfiguration(config,host) {
  const local=servePortEntries(config);
  const other=[...Object.values(configMap(config,'Foreground')),...Object.values(configMap(config,'Services'))]
    .some(entry=>servePortEntries(entry).occupied);
  const [webHost,webConfig]=local.web[0]??[];
  const handlers=record(webConfig)?webConfig.Handlers:null;
  const handler=record(handlers)?handlers['/']:null;
  const configured=!other&&!local.publicAccess&&local.web.length===1&&webHost===host&&
    local.tcpHandler?.HTTPS===true&&Object.keys(local.tcpHandler).length===1&&
    record(handler)&&Object.keys(handlers).length===1&&Object.keys(handler).length===1&&handler.Proxy===proxyTarget;
  return {configured,conflict:!configured&&(other||local.occupied)};
}

function nodeName(value) {
  const name=typeof value==='string'?value.toLowerCase().replace(/\.$/,''):'';
  return name.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(name)?name:null;
}

function identityKey(id) {
  if(typeof id==='string'&&/^[1-9]\d*$/.test(id)) return id;
  return Number.isSafeInteger(id)&&id>0?String(id):null;
}

async function runCommand(run,args,fallback) {
  try {return await run(args);}
  catch(error) {throw classifyCliError(error,fallback);}
}

async function jsonStatus(run,args,{empty=false}={}) {
  const output=await runCommand(run,args,'STATUS_UNAVAILABLE');
  let result;
  try {result=JSON.parse(output);}
  catch {throw new PhoneTailscaleError('STATUS_UNAVAILABLE');}
  if(empty&&result===null) return {};
  if(!record(result)) throw new PhoneTailscaleError('STATUS_UNAVAILABLE');
  return result;
}

export async function inspectPhoneTailscale({run=runWindowsTailscale}={}) {
  const state={connected:false,configured:false,conflict:false,host:null,ownerLogin:null,peerOnline:false,
    httpsReady:false,code:null,reason:null};
  try {
    const status=await jsonStatus(run,['status','--json']);
    if(status.BackendState!=='Running') throw new PhoneTailscaleError('SIGN_IN_REQUIRED');
    state.connected=true;
    const name=nodeName(status.Self?.DNSName);
    const userID=identityKey(status.Self?.UserID);
    const login=userID&&status.User?.[userID]?.LoginName;
    if(!name||typeof login!=='string'||!login||login.length>320||!/^[\x21-\x2b\x2d-\x7e]+$/.test(login)) {
      throw new PhoneTailscaleError('IDENTITY_UNAVAILABLE');
    }
    state.host=name+':'+PHONE_SERVE_PORT;
    state.ownerLogin=login;
    state.peerOnline=Object.values(status.Peer??{}).some(peer=>peer?.Online===true&&
      typeof peer.OS==='string'&&peer.OS.toLowerCase()==='ios'&&identityKey(peer.UserID)===userID);
    state.httpsReady=Array.isArray(status.CertDomains)&&status.CertDomains.some(domain=>nodeName(domain)===name);
    const config=await jsonStatus(run,['serve','status','--json'],{empty:true});
    Object.assign(state,phoneConfiguration(config,state.host));
    if(state.conflict) throw new PhoneTailscaleError('CONFLICT');
    if(!state.httpsReady) throw new PhoneTailscaleError('CONSENT_REQUIRED');
  } catch(error) {
    const safe=classifyCliError(error,'STATUS_UNAVAILABLE');
    state.code=safe.code;
    state.reason=safe.message;
  }
  return state;
}

let changing=false;

async function changePhoneTailscale(enable,{run=runWindowsTailscale}={}) {
  if(changing) throw new PhoneTailscaleError('BUSY');
  changing=true;
  try {
    const before=await inspectPhoneTailscale({run});
    if(before.code&&(enable||before.code!=='CONSENT_REQUIRED')) throw new PhoneTailscaleError(before.code);
    if(before.configured===enable) return before;
    // Explicit root mount limits the off command to the path Studio owns.
    const args=enable?['serve','--bg',httpsFlag,proxyTarget]:['serve','--bg',httpsFlag,'--set-path=/','off'];
    await runCommand(run,args,'COMMAND_FAILED');
    const after=await inspectPhoneTailscale({run});
    if(after.code&&(enable||after.code!=='CONSENT_REQUIRED')) throw new PhoneTailscaleError(after.code);
    if(before.host!==after.host||before.ownerLogin!==after.ownerLogin) throw new PhoneTailscaleError('CONFIG_CHANGED');
    if(after.configured!==enable) throw new PhoneTailscaleError('VERIFY_FAILED');
    return after;
  } finally {
    changing=false;
  }
}

export function enablePhoneTailscale(options) {
  return changePhoneTailscale(true,options);
}

export function disablePhoneTailscale(options) {
  return changePhoneTailscale(false,options);
}
