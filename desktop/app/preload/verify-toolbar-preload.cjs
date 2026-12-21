// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Sandboxed preload for the visible verification/login window's toolbar.
// Exposes only Done, Cancel and state updates; never touches the site view.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'jfoxToolbar',
  Object.freeze({
    done: () => ipcRenderer.send('jfox-toolbar:done'),
    cancel: () => ipcRenderer.send('jfox-toolbar:cancel'),
    onState: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const wrapped = (_event, state) => listener(state);
      ipcRenderer.on('jfox-toolbar:state', wrapped);
      return () => ipcRenderer.removeListener('jfox-toolbar:state', wrapped);
    },
  }),
);
