const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['state', 'status', 'cursor', 'list', 'windows', 'signed-in', 'open-dialog', 'find', 'fullscreen', 'listening', 'listening-failed', 'equaliser', 'effect', 'skin', 'open-selected', 'show-artist', 'new-playlist', 'upcoming'];

contextBridge.exposeInMainWorld('spotyamp', {
  call: (method, ...args) => ipcRenderer.invoke('call', method, args),
  on: (event, listener) => {
    if (EVENTS.includes(event)) ipcRenderer.on(event, (_e, data) => listener(data));
  },
});
