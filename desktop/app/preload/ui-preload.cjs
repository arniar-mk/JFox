// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Preload of the UI window. It runs sandboxed (which is why it is CommonJS) and exposes
// exactly one frozen object to the page, window.jfoxDesktop:
//
//   shell      'electron'
//   platform   process.platform of the app ('darwin', 'win32', 'linux')
//   version    the app's version
//
// Three strings and nothing else: no function, no IPC channel, nothing of Node or
// Electron. Its presence is how the UI knows it runs inside the app's own window
// (apps/ui/src/lib/platform.ts). Everything the UI does goes over HTTP to the loopback
// application on its own origin.
//
// The plan's fourth member, onVerificationDone(callback), arrives with the verification
// windows (milestone M7) that send it; the UI already treats it as optional.
'use strict';

const { contextBridge } = require('electron');

const argument = (name) => {
  const prefix = '--jfox-' + name + '=';
  const found = process.argv.find((value) => typeof value === 'string' && value.startsWith(prefix));
  return found ? found.slice(prefix.length) : '';
};

contextBridge.exposeInMainWorld(
  'jfoxDesktop',
  Object.freeze({
    shell: 'electron',
    platform: process.platform,
    version: argument('version'),
  }),
);
