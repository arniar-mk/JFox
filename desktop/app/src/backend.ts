// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Starts the headless core (packages/core) the way the desktop app hosts it: with the
// shell's gate, route allow-list, lock and CSP hooks in front of upstream's application
// (patch P7), JFox's own routes after upstream's (milestone M8, jfox/), the UI's files
// behind the not-found handler, and listening on the one persisted loopback port.
//
// Order: jfox.sqlite is opened first (the title index, health, the app lock), then the
// core is created with JFox's routes registered in its extend stage; once the core exists
// JFox's state is bound to it (routes answer 503 until then) and the lock hook to the lock.
//
// This module does not import 'electron'; the main process calls it, and so can a test
// under Electron-as-Node.
import { randomBytes } from 'node:crypto';
import { createCore, type Core, type NetworkSettings } from '../../packages/core/dist/index.js';
import { EventLoopMonitor, registerDebugRoutes, type DebugInfo } from './debug-routes.js';
import { codesHash } from './jfox/libs.js';
import { registerJfoxRoutes } from './jfox/routes.js';
import { Jfox, type Deadlines, type NetworkControl } from './jfox/service.js';
import type { UpdateOptions } from './jfox/update.js';
import type { PhoneOptions } from './phone/access.js';
import { createShellHooks, GATE_COOKIE, type ShellHooks } from './shell-hooks.js';
import { createStaticFiles, type StaticFiles, type StaticOptions } from './static-files.js';
import type { VerificationCoordinator } from './verification.js';

export interface BackendOptions {
  /** <userData>/data: upstream's data directory. */
  dataDir: string;
  /** <userData>/keys: the volume key, outside the data directory. */
  keyDir: string;
  /** <userData>/jfox.sqlite: JFox's own database. */
  jfoxDatabase: string;
  network?: NetworkSettings;
  /** The runner closure. Default: desktop/backend (the development layout). */
  backendRoot?: string;
  /** The persisted loopback port. Never chosen here. */
  port: number;
  gateSecret: string;
  internalSecret: string;
  files: StaticOptions;
  /** Register the debug routes (development builds only). */
  debug: boolean;
  debugInfo?: DebugInfo;
  eventLoop: EventLoopMonitor;
  /** Tests only: the clock and deadlines of JFox's rules. */
  jfox?: { now?: () => number; deadlines?: Partial<Deadlines>; keepAliveMs?: number; changeLogRows?: number; update?: UpdateOptions };
  capabilities?: { readonly browserSources?: boolean; readonly verificationWindow?: boolean; readonly subtitles?: boolean };
  verifier?: VerificationCoordinator;
  networkControl?: NetworkControl;
  update?: UpdateOptions;
  /** Phone access; the default is this computer's address on the home network. */
  phone?: PhoneOptions;
  attachBrowserExecutor?: (core: Core, jfox: Jfox) => void;
}

export interface Backend {
  readonly core: Core;
  /** http://127.0.0.1:<port> */
  readonly origin: string;
  readonly port: number;
  readonly hooks: ShellHooks;
  readonly files: StaticFiles;
  /** JFox's own state: title index, health, lock, events, session caches. */
  readonly jfox: Jfox;
  /** Stops the server, every plugin runner and both databases. Safe to call twice. */
  stop(): Promise<void>;
}

export class BackendError extends Error {
  constructor(
    readonly code: 'PORT_IN_USE',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'BackendError';
  }
}

export async function startBackend(options: BackendOptions): Promise<Backend> {
  const deviceSecret = randomBytes(32).toString('base64url');
  const hooks = createShellHooks({ port: options.port, gateSecret: options.gateSecret, internalSecret: options.internalSecret, deviceSecret, debug: options.debug });
  const files = createStaticFiles(options.files);
  const jfox = new Jfox({
    database: options.jfoxDatabase,
    codesHash: codesHash(),
    capabilities: options.capabilities,
    verifier: options.verifier,
    networkControl: options.networkControl,
    update: options.update,
    phone: options.phone,
    ...options.jfox,
  });
  let core: Awaited<ReturnType<typeof createCore>>;
  try {
    core = await createCore({
      dataDir: options.dataDir,
      keyDir: options.keyDir,
      network: options.network,
      backendRoot: options.backendRoot,
      // First stage of patch P7: J1 gate, J2 allow-list, J4 lock and J3 CSP go in before anything of upstream's.
      configure: hooks.configure,
      // Second stage: JFox's own routes, once upstream's hooks and error handler exist.
      extend(app) {
        registerJfoxRoutes(app, hooks, jfox);
        if (options.debug) registerDebugRoutes(app, hooks, options.debugInfo ?? (() => ({})), options.eventLoop);
      },
      staticFallback: (request, reply) => files.handle(request, reply),
    });
  } catch (error) {
    jfox.close();
    throw error;
  }
  jfox.bind(core);
  options.attachBrowserExecutor?.(core, jfox);
  hooks.setLockCheck((device) => jfox.lock.locked(device));
  hooks.setMediaFailure((token, session) => jfox.sessions.markStale(token, session));
  try {
    await core.listen(options.port);
  } catch (error) {
    await core.close().catch(() => {});
    jfox.close();
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      // The UI's local store belongs to the origin http://127.0.0.1:<port>. Moving to
      // another port would silently show an empty library, so the port is never changed here.
      throw new BackendError('PORT_IN_USE', 'port ' + options.port + ' on 127.0.0.1 is in use by another program', { cause: error });
    }
    throw error;
  }
  // Phones come in only once there is something to send them on to. Off unless the user turned it on.
  await jfox.phone.attach({
    port: options.port,
    gateCookie: GATE_COOKIE + '=' + options.gateSecret,
    deviceSecret,
    table: hooks.table,
    computerOnly: hooks.computerOnly,
    shellDir: options.files.shellDir,
  });
  let stopping: Promise<void> | undefined;
  return {
    core,
    origin: hooks.origin,
    port: options.port,
    hooks,
    files,
    jfox,
    stop() {
      // Open event streams first: the server's close waits for every connection.
      stopping ??= (async () => {
        await jfox.phone.stop();
        jfox.events.closeAll();
        try {
          await core.close();
        } finally {
          jfox.close();
        }
      })();
      return stopping;
    },
  };
}
