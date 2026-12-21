const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  getToken: () => ipcRenderer.invoke('builtin:token'),
  report: (type, detail) => ipcRenderer.send('builtin:report', type, detail),
});
