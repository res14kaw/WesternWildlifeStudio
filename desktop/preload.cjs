const {contextBridge,ipcRenderer}=require('electron');

contextBridge.exposeInMainWorld('studio',Object.freeze({
  request(path,body) {
    return ipcRenderer.invoke('studio:request',{path,body});
  },
}));
