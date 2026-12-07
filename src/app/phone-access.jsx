'use client';

import {useEffect,useState} from 'react';
import {Copy,Smartphone} from 'lucide-react';
import './phone-access.css';

export default function PhoneAccess({api}) {
  const [status,setStatus]=useState(null);
  const [code,setCode]=useState(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  useEffect(()=>{
    let current=true;
    void api('phone/status').then(data=>{
      if(current) setStatus(data);
    },failure=>{
      if(current) setError(failure.message);
    }).finally(()=>{if(current) setBusy(false);});
    return ()=>{current=false;};
  },[api]);

  useEffect(()=>{
    if(!code) return;
    const remaining=Math.max(0, new Date(code.expiresAt).getTime()-Date.now());
    const timer=setTimeout(()=>setCode(null),remaining);
    return ()=>clearTimeout(timer);
  },[code]);

  async function run(name) {
    if(busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result=await api('phone/'+name,{});
      if(name==='pair') setCode(result);
      else {
        setCode(null);
        setStatus(result);
      }
    } catch(failure) {
      setError(failure.message);
      try {setStatus(await api('phone/status'));} catch { /* Keep the actionable error. */ }
    } finally {
      setBusy(false);
    }
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(status.url);
      setNotice('Private address copied.');
    } catch {
      setNotice('You can select and copy the address below.');
    }
  }

  if(status?.available===false) return null;
  const connected=status?.connected===true;
  return <section className="phone-access" aria-labelledby="phone-access-heading">
    <div className="phone-access-heading">
      <Smartphone size={20} aria-hidden="true"/>
      <h3 id="phone-access-heading">Phone access</h3>
      <span className="phone-access-state" role="status">{connected?'Private link active':busy?'Checking…':'Off'}</span>
    </div>
    {connected ? <>
      <p>Open this link in iPhone Safari while Tailscale is connected. Add it to your Home Screen, then enter the pairing code from the new icon.</p>
      <div className="phone-access-address">
        <code>{status.url}</code>
        <button type="button" className="subbutton" onClick={()=>void copyAddress()}><Copy size={15}/>Copy link</button>
      </div>
      {notice&&<p role="status">{notice}</p>}
      {code&&<div className="phone-access-pair" role="status">
        <span>Enter this code on your phone</span>
        <strong>{code.code}</strong>
        <span>Expires at {new Date(code.expiresAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}.</span>
      </div>}
      <div className="phone-access-actions">
        <button type="button" className="subbutton" disabled={busy} onClick={()=>void run('pair')}>{code?'New pairing code':'Pair a phone'}</button>
        <button type="button" className="subbutton" disabled={busy} onClick={()=>void run('revoke')}>Revoke phone access</button>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void run('disable')}>Turn off</button>
      </div>
    </> : <>
      <p>Send prompts and review finished renders on your iPhone while Studio is open on this PC.</p>
      {status?.reason&&<p>{status.reason}</p>}
      <button type="button" className="subbutton" disabled={busy||status?.conflict===true} onClick={()=>void run('enable')}>
        {status?.enabled?'Reconnect phone access':'Enable phone access'}
      </button>
    </>}
    {error&&<p className="job-error" role="alert">{error}</p>}
  </section>;
}
