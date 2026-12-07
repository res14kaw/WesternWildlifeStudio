'use client';

import {Component,useEffect,useRef,useState} from 'react';
import {Bug,Clipboard,Copy,Trash2,X} from 'lucide-react';

function formatDiagnosis(record) {
  if(!record) return 'No diagnostic report is selected.';
  return [
    'Western Wildlife Studio — Diagnostic Report',
    `Timestamp: ${record.timestamp??'unknown'}`,
    `App version: ${record.appVersion??'unknown'}`,
    `Pipeline stage: ${record.stage??'unknown'}`,
    `Source: ${record.source??'unknown'}`,
    `Route: ${record.method??''} ${record.route??''}`.trim(),
    `HTTP status: ${record.httpStatus??'not available'}`,
    `Error code: ${record.errorCode??'not available'}`,
    `Message: ${record.message??'unknown'}`,
    '',
    'Sanitized request payload:',
    JSON.stringify(record.requestPayload??null,null,2),
    '',
    'Raw API response (secrets redacted):',
    typeof record.rawApiResponse==='string'?record.rawApiResponse:JSON.stringify(record.rawApiResponse??null,null,2),
    '',
    'Stack trace (secrets redacted):',
    record.stackTrace||'(not available)',
    '',
    'Environment check:',
    JSON.stringify(record.environment??{},null,2),
  ].join('\n');
}

function errorObject(error) {
  if(error instanceof Error) return {name:error.name,message:error.message,stack:error.stack,
    statusCode:error.statusCode??error.status??null,code:error.code??null,
    rawResponse:error.rawResponse??error.response?.data??error.details??null};
  return {name:'Error',message:String(error??'Unknown UI error.'),stack:null};
}

export function reportUiFailure(stage,error,context={}) {
  if(!window.studio?.reportDiagnostic) return;
  const details=errorObject(error);
  if(context.rawResponse) details.rawResponse=context.rawResponse;
  void window.studio.reportDiagnostic({stage,error:details,requestPayload:context.requestPayload??null,
    route:context.route??null,method:context.method??null,source:context.source??'renderer',rendererOnline:navigator.onLine}).catch(()=>{});
}

export class StudioErrorBoundary extends Component {
  state={error:null};
  static getDerivedStateFromError(error) {return {error};}
  componentDidCatch(error,info) {
    reportUiFailure('UI render / React component',error,{source:'React error boundary',rawResponse:info.componentStack});
  }
  render() {
    if(!this.state.error) return this.props.children;
    return <main className="diagnostics-fatal" role="alert"><Bug size={28}/><h1>Western Wildlife Studio could not draw this screen</h1>
      <p>The application recorded the rendering error. Open the report to copy its stack trace and environment check.</p>
      <DiagnosticsPanel standalone/></main>;
  }
}

export default function DiagnosticsPanel({standalone=false}) {
  const [records,setRecords]=useState([]);
  const [open,setOpen]=useState(Boolean(standalone));
  const [banner,setBanner]=useState(null);
  const [copied,setCopied]=useState(false);
  const [copyFailed,setCopyFailed]=useState(false);
  const dialog=useRef(null);
  const copyTimer=useRef(null);

  useEffect(()=>{
    let active=true;
    if(window.studio?.diagnosticsList) {
      const mountedAt=Date.now();
      window.studio.diagnosticsList().then(items=>{
        if(!active)return;
        const saved=Array.isArray(items)?items:[];
        setRecords(current=>[...new Map([...current,...saved].map(item=>[item.id,item])).values()]
          .sort((first,second)=>Date.parse(second.timestamp)-Date.parse(first.timestamp)).slice(0,200));
        const recent=saved.find(item=>Date.parse(item.timestamp)>=mountedAt-30_000);
        if(recent)setBanner(current=>current??recent);
      }).catch(()=>{});
    }
    const off=window.studio?.onDiagnostic?.(record=>{
      if(!record||!active)return;
      setRecords(current=>[record,...current.filter(item=>item.id!==record.id)].slice(0,200));
      setBanner(record);
    });
    return ()=>{active=false;off?.();clearTimeout(copyTimer.current);};
  },[]);

  useEffect(()=>{
    const element=dialog.current;
    if(!element)return;
    if(open&&!element.open) element.showModal();
    else if(!open&&element.open) element.close();
  },[open]);

  async function copyLatest(record=records[0]) {
    if(!record)return;
    try {
      await navigator.clipboard.writeText(formatDiagnosis(record));
      setCopied(true);setCopyFailed(false);clearTimeout(copyTimer.current);copyTimer.current=setTimeout(()=>setCopied(false),2400);
    } catch {
      setCopied(false);setCopyFailed(true);clearTimeout(copyTimer.current);copyTimer.current=setTimeout(()=>setCopyFailed(false),3500);
    }
  }

  async function clearLogs() {
    try {
      await window.studio?.clearDiagnostics?.();
      setRecords([]);setBanner(null);setCopied(false);
    } catch {}
  }

  const latest=records[0];
  return <>
    <button type="button" className="diagnostics-trigger" onClick={()=>setOpen(true)} aria-label={`Diagnostics and error log, ${records.length} stored failures`}>
      <Bug size={17} aria-hidden="true"/><span>Diagnostics</span>{records.length>0&&<span className="diagnostics-count" aria-label={`${records.length} errors`}>{records.length>99?'99+':records.length}</span>}
    </button>
    {banner&&<aside className="diagnostics-alert" role="alert" aria-live="assertive">
      <Bug size={18} aria-hidden="true"/><div className="diagnostics-alert-copy"><strong>Western Wildlife Studio hit an error</strong>
        <span>{banner.stage}: {banner.message}</span></div>
      <button type="button" className="diagnostics-alert-action" onClick={()=>setOpen(true)}>View &amp; Copy Diagnosis</button>
      <button type="button" className="diagnostics-alert-dismiss" aria-label="Dismiss diagnostic alert" onClick={()=>setBanner(null)}><X size={17}/></button>
    </aside>}
    <dialog className="diagnostics-dialog" ref={dialog} aria-labelledby="diagnostics-title"
      onCancel={event=>{event.preventDefault();setOpen(false);}} onClose={()=>setOpen(false)}>
      <section className="diagnostics-drawer">
        <header className="diagnostics-heading"><div><p>LOCAL ERROR LOG</p><h2 id="diagnostics-title">Diagnostics / Error Log</h2>
          <span>{records.length} saved {records.length===1?'report':'reports'} · secrets are redacted before storage</span></div>
          <button type="button" className="diagnostics-icon" aria-label="Close diagnostics" onClick={()=>setOpen(false)}><X size={20}/></button>
        </header>
        <div className="diagnostics-body">
          {!latest?<div className="diagnostics-empty"><Bug size={25}/><h3>No errors recorded</h3><p>Generation, API, render, file and playback failures will appear here.</p></div>:
            <><div className="diagnostics-report-heading"><div><strong>{latest.stage}</strong><span>{latest.timestamp} · v{latest.appVersion} · HTTP {latest.httpStatus??'—'}</span></div>
                <button type="button" className="diagnostics-copy" onClick={()=>void copyLatest(latest)}><Copy size={16}/>{copied?'Copied!':copyFailed?'Clipboard unavailable':'Copy Diagnosis for AI'}</button></div>
              <pre className="diagnostics-report">{formatDiagnosis(latest)}</pre>
              {records.length>1&&<details className="diagnostics-history"><summary>Earlier reports ({records.length-1})</summary>
                <div className="diagnostics-history-list">{records.slice(1).map(record=><button type="button" key={record.id}
                  className="diagnostics-history-item" onClick={()=>void copyLatest(record)}><span>{record.timestamp} · {record.stage}</span><small>{record.message}</small></button>)}</div>
              </details>}
            </>}
        </div>
        <footer className="diagnostics-footer"><button type="button" className="diagnostics-clear" disabled={!records.length} onClick={()=>void clearLogs()}><Trash2 size={16}/>Clear Logs</button>
          <span><Clipboard size={15}/>Copy only sends when you paste it yourself.</span></footer>
      </section>
    </dialog>
  </>;
}
