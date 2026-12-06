import {createServer} from 'node:http';
import {beginYoutubeOAuth,finishYoutubeOAuth} from '../src/lib/youtube.mjs';

const callbackPath='/api/youtube/callback';
const callbackLifetime=10*60_000;

export function createDesktopOAuth({begin=beginYoutubeOAuth,finish=finishYoutubeOAuth,lifetime=callbackLifetime}={}) {
  let pending;

  return async function beginDesktopOAuth() {
    if(pending&&(pending.starting||pending.finishing)) throw new Error('Wait for the current Google sign-in operation.');
    pending?.close();
    let origin;
    let expectedState;
    let timer;
    const server=createServer(async (request,response)=>{
      response.setHeader('Content-Type','text/plain; charset=utf-8');
      response.setHeader('Cache-Control','no-store');
      response.setHeader('Referrer-Policy','no-referrer');
      response.setHeader('X-Content-Type-Options','nosniff');

      let target;
      try {target=new URL(request.url??'/',origin);} catch { /* Invalid request target */ }
      if(!target||!origin||request.method!=='GET'||target.origin!==origin||
        request.headers.host!==new URL(origin).host||target.pathname!==callbackPath) {
        response.writeHead(404).end('This local listener only accepts the Google sign-in callback.');
        return;
      }
      const state=target.searchParams.get('state');
      if(!expectedState||state!==expectedState||session.finishing) {
        response.writeHead(400).end('This sign-in request did not match Western Wildlife Studio.');
        return;
      }
      session.finishing=true;
      try {
        await finish({state,code:target.searchParams.get('code'),error:target.searchParams.get('error')});
        response.end('Wild Calls of North America is connected. Return to Western Wildlife Studio.');
      } catch(error) {
        response.writeHead(400).end(typeof error?.message==='string'?error.message:'Google sign-in did not complete.');
      } finally {
        session.close();
      }
    });
    const session={starting:true,finishing:false,close(){
      clearTimeout(timer);
      if(server.listening) {
        server.close();
        server.closeIdleConnections();
      }
      if(pending===session) pending=undefined;
    }};
    pending=session;
    try {
      await new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(0,'127.0.0.1',resolve);
      });
      origin='http://127.0.0.1:'+server.address().port;
      server.unref();
      const flow=await begin({redirectUri:origin+callbackPath});
      expectedState=new URL(flow.authorizationUrl).searchParams.get('state');
      if(!expectedState) throw new Error('Google sign-in is missing its verification state.');
      timer=setTimeout(session.close,lifetime);
      timer.unref();
      session.starting=false;
      return flow;
    } catch(error) {
      session.close();
      throw error;
    }
  };
}

export const beginDesktopOAuth=createDesktopOAuth();
