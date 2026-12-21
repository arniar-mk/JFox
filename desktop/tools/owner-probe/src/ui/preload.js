'use strict';

// Preload of the probe's OWN toolbar page (src/ui/index.html). It is never attached to a site:
// the site view is created without any preload.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('probe', {
  command: (name, payload) => ipcRenderer.invoke('probe:command', name, payload),
  onState: (listener) => {
    ipcRenderer.on('probe:state', (_event, state) => listener(state));
  },
  onFocusAddress: (listener) => {
    ipcRenderer.on('probe:focus-address', () => listener());
  },
});
