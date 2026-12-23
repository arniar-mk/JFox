// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The backend of the desktop app with the mock source, for tests that run under
// Electron-as-Node (scripts/electron-node.mjs): BACKEND's own route tests (app/test/jfox)
// and the client package's conformance runner (app/test/conformance).
//
// What it starts is app/dist/backend.js, the same code the app's main process runs, with
// the shell's gate, allow-list, lock and CSP hooks in front, on a free loopback port. The
// mock source (tools/mock-source) is the only network: its CONNECT router is the backend's
// proxy, and this process trusts its throw-away certificate authority and nothing else.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { startBackend } from '../../dist/backend.js';
import { EventLoopMonitor } from '../../dist/debug-routes.js';
import { choosePort } from '../../dist/settings.js';
import { GATE_COOKIE } from '../../dist/shell-hooks.js';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { removeFolder } from './files.mjs';

export const appRoot = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
export const desktopRoot = dirname(appRoot);
const hlsDir = join(dirname(createRequire(import.meta.url).resolve('hls.js/package.json')), 'dist');

/**
 * Starts the mock source (route P) and the backend (app/dist/backend.js) on a free loopback
 * port with fresh user data, gate and internal secrets, no UI build, debug routes off.
 * Runs under Electron-as-Node (scripts/electron-node.mjs).
 *
 * `options` (BACKEND's own tests): `debug` registers the debug routes and opens upstream's
 * source routes, as a development build does; `jfox` sets the clock and deadlines of JFox's
 * rules (BackendOptions.jfox); `userData` reuses a directory (a restart), which stop() then
 * leaves in place; `mock` reuses a running mock, which stop() then leaves running; `port`
 * and `newPort` are the backend's own (BackendOptions), in place of a free port.
 *
 * @returns {Promise<{ origin: string, gate: string, mock: import('../../src/dev-mock.js').DevMock,
 *                      backend: import('../../src/backend.js').Backend, stop(): Promise<void> }>}
 *   gate: the cookie pair 'jfox_gate=<secret>'; stop(): backend, mock, user data removed.
 */
export async function startTestBackend(options = {}) {
  const ownMock = !options.mock;
  const mock = options.mock ?? (await startMockSource());
  tls.setDefaultCACertificates([mock.caCertPem]);
  const ownData = !options.userData;
  const userData = options.userData ?? realpathSync(mkdtempSync(join(tmpdir(), 'jfox-backend-')));
  const gateSecret = randomBytes(32).toString('base64url');
  const eventLoop = new EventLoopMonitor();
  let backend;
  try {
    backend = await startBackend({
      dataDir: join(userData, 'data'),
      keyDir: join(userData, 'keys'),
      jfoxDatabase: join(userData, 'jfox.sqlite'),
      network: { proxyUrl: mock.proxyUrl },
      port: options.port ?? (await choosePort()),
      newPort: options.newPort,
      gateSecret,
      internalSecret: randomBytes(32).toString('base64url'),
      files: { uiDir: undefined, shellDir: join(appRoot, 'static'), hlsDir, debug: options.debug === true },
      debug: options.debug === true,
      eventLoop,
      ...(options.jfox ? { jfox: options.jfox } : {}),
    });
  } catch (error) {
    eventLoop.stop();
    if (ownMock) await mock.close();
    if (ownData) await removeFolder(userData);
    throw error;
  }
  let stopped;
  return {
    origin: backend.origin,
    gate: GATE_COOKIE + '=' + gateSecret,
    mock,
    backend,
    userData,
    stop() {
      stopped ??= (async () => {
        try {
          await backend.stop();
        } finally {
          eventLoop.stop();
          if (ownMock) await mock.close();
          if (ownData) await removeFolder(userData);
        }
      })();
      return stopped;
    },
  };
}
