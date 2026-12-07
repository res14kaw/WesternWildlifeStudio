const {contextBridge,ipcRenderer}=require('electron');

contextBridge.exposeInMainWorld('studio',Object.freeze({
  request(path,body) {
    return ipcRenderer.invoke('studio:request',{path,body});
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
}));
