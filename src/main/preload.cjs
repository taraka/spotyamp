const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['state', 'status', 'signed-out', 'open-dialog'];

contextBridge.exposeInMainWorld('spotyamp', {
  call: (method, ...args) => ipcRenderer.invoke('call', method, args),
  on: (event, listener) => {
    if (EVENTS.includes(event)) ipcRenderer.on(event, (_e, data) => listener(data));
  },
});
