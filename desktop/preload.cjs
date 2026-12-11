const {contextBridge,ipcRenderer}=require('electron');

contextBridge.exposeInMainWorld('studio',Object.freeze({
  request(path,body) {
    return ipcRenderer.invoke('studio:request',{path,body});
  },
  // Native "Download MP4": opens the real Windows Save dialog in the
  // main process ('save-video-file'), copies the finished MP4 to the
  // chosen path, reveals it in Explorer and returns the exact saved
  // path so the UI can display it (the in-page anchor the old Download
  // MP4 link relied on can never save from the sandboxed renderer).
  saveVideoFile(payload) {
    return ipcRenderer.invoke('save-video-file',payload);
  },
  saveRenderedVideo(payload) {
    return ipcRenderer.invoke('save-video-file',payload);
  },
  revealVideoFile(filePath) {
    return ipcRenderer.invoke('reveal-video-file',filePath);
  },
  openVideoFolder(filePath) {
    return ipcRenderer.invoke('reveal-video-file',filePath);
  },
  revealRenderedVideo(filePath) {
    return ipcRenderer.invoke('reveal-video-file',filePath);
  },
  diagnosticsList() {
    return ipcRenderer.invoke('diagnostics:list');
  },
  clearDiagnostics() {
    return ipcRenderer.invoke('diagnostics:clear');
  },
  reportDiagnostic(report) {
    return ipcRenderer.invoke('diagnostics:record',report);
  },
  onDiagnostic(callback) {
    if(typeof callback!=='function') return ()=>{};
    const listener=(_event,record)=>callback(record);
    ipcRenderer.on('diagnostics:new',listener);
    return ()=>ipcRenderer.removeListener('diagnostics:new',listener);
  },
  // AI Supervisor (live watchdog HUD): watched-event status, the
  // Ollama + opencode auto-fixer and the git-snapshot undo.
  aiSupervisorStatus() {
    return ipcRenderer.invoke('ai-supervisor:status');
  },
  diagnoseAndFix(payload) {
    return ipcRenderer.invoke('ai-supervisor:diagnose-and-fix',payload);
  },
  undoLastFix() {
    return ipcRenderer.invoke('ai-supervisor:undo-last-fix');
  },
  onAiSupervisorEvent(callback) {
    if(typeof callback!=='function') return ()=>{};
    const listener=(_event,entry)=>callback(entry);
    ipcRenderer.on('ai-supervisor:event',listener);
    return ()=>ipcRenderer.removeListener('ai-supervisor:event',listener);
  },
}));
