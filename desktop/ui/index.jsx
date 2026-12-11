import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import Studio from '../../src/app/page.jsx';
import ObsidianStudioWorkspace from '../../src/app/obsidian-studio.jsx';
import {StudioErrorBoundary} from '../../src/app/diagnostics-panel.jsx';
import '../../src/app/globals.css';
import '../../src/app/workflow.css';
import '../../src/app/obsidian-studio.css';

const workspaces = [
  ['wildlife', 'Wildlife & Universal Studio'],
  ['sitcom', 'Sitcom Studio 2.0'],
];
const storageKey = 'wws.desktop.workspace.v1';

function initialWorkspace() {
  const forced=new URLSearchParams(window.location.search).get('studio');
  if (forced==='sitcom'||forced==='wildlife') return forced;
  try {
    return localStorage.getItem(storageKey) === 'sitcom' ? 'sitcom' : 'wildlife';
  } catch {
    return 'wildlife';
  }
}

// Desktop shell: a switch bar at the top selects between the full existing
// Wildlife & Universal Studio (src/app/page.jsx — projects, wildlife media,
// YouTube publishing, settings, diagnostics) and Sitcom Studio 2.0
// (src/app/obsidian-studio.jsx). Both workspaces stay mounted; the inactive
// one is hidden, so switching never loses in-progress prompts, project
// state, polling, or sitcom script/voice selections.
function DesktopShell() {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const forcedWorkspace=new URLSearchParams(window.location.search).get('studio');
  function select(next) {
    setWorkspace(next);
    try { localStorage.setItem(storageKey, next); } catch { /* private mode: keep in-memory choice */ }
  }
  const bar = {display:'flex',alignItems:'center',gap:8,height:48,padding:'0 14px',background:'#12151E',borderBottom:'1px solid #23293D',position:'sticky',top:0,zIndex:100};
  const button = active => ({
    padding:'8px 14px',borderRadius:999,fontWeight:700,fontSize:13,cursor:'pointer',
    border:active ? '1px solid #F59E0B' : '1px solid #23293D',
    background:active ? '#261E14' : '#181C28',color:active ? '#FBBF24' : '#F3F4F6',
  });
  return <>
    <div style={bar} role="tablist" aria-label="Studio workspace">
      <span style={{fontSize:12,fontWeight:800,letterSpacing:'.06em',color:'#9CA3AF',marginRight:4}}>WESTERN WILDLIFE STUDIO</span>
      {workspaces.filter(([id])=>!forcedWorkspace||id===forcedWorkspace).map(([id,label]) => (
        <button key={id} type="button" role="tab" aria-selected={workspace===id}
          style={button(workspace===id)} onClick={() => select(id)}>{label}</button>
      ))}
    </div>
    <div hidden={workspace!=='wildlife'} style={workspace==='wildlife' ? undefined : {display:'none'}}>
      <StudioErrorBoundary><Studio/></StudioErrorBoundary>
    </div>
    <div hidden={workspace!=='sitcom'}
      style={workspace==='sitcom' ? {display:'flex',flexDirection:'column',height:'calc(100vh - 48px)',minHeight:0} : {display:'none'}}>
      <StudioErrorBoundary><ObsidianStudioWorkspace/></StudioErrorBoundary>
    </div>
  </>;
}

createRoot(document.getElementById('root')).render(<DesktopShell/>);
