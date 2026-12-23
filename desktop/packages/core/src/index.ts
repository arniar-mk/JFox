// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The JFox bootstrap: builds the vendored upstream Web backend into one running core.
// Adapted from upstream's start script clients/web/scripts/runtime.mjs (commit 5b382d3).
//
// Kept from upstream, in upstream's order:
//   fake-IP and proxy configuration        (runtime.mjs 41-50)
//   data volume, directories, instance key (61-90)
//   registry, journal, SourceHost, recover (86-105, 133)
//   database, volume key binding, pruning  (144-152)
//   SourceOperations, enabled-state sync, SourceCatalog (174-188)
//   upstream's buildApp, JSON 404, dispose on close     (236 onward)
//
// Changed:
//   - the plugin compatibility version is a pinned constant (upstream read pubspec.yaml);
//   - the runner child is started with ELECTRON_RUN_AS_NODE when this is Electron (patch P1);
//   - the proxy and the data locations come from the caller, not from the environment;
//   - a plugin file that is missing or altered costs that source, not the start (plugin-files.ts);
//   - SourceOperations gets no bundled packages, so a fresh data directory lists zero sources.
//
// Not carried over: the browser worker and its executor (a browser-mode request answers
// UNSUPPORTED until milestone M6 attaches one with host.setBrowserExecutor), bundled
// plugins and bootstrapBundled, the official plugin index, the task-worker scheduler
// (downloads, subscriptions), server mode, and the static files of upstream's UI.
//
// This module does not import 'electron'. It runs in the Electron main process and
// equally under Electron started as Node, which is how its tests run.
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { buildApp, DiagnosticsLogger } from '@hentai-park/api';
import { SourceCatalog, type CatalogHost } from '@hentai-park/api/catalog';
import type { VolumeKey } from '@hentai-park/api/data-key';
import { AppDatabase } from '@hentai-park/api/database';
import { MediaProxy } from '@hentai-park/api/media';
import { SourceOperations } from '@hentai-park/api/source-operations';
import { chromiumUserAgent, type BrowserWorker } from '@hentai-park/browser-worker';
import {
  configureFakeIpAllowed,
  configureHttpProxy,
  configureRunnerProcess,
  configureSourceUserAgent,
  getSourceUserAgent,
  InstallationJournal,
  SourceRegistry,
  type SourceHost,
} from '@hentai-park/source-host';
import type { FastifyInstance } from 'fastify';
import { ReadableSourceHost } from './answers.js';
import { closeOfficialPaths } from './closed-paths.js';
import { CoreConfigError, PLUGIN_COMPATIBILITY_VERSION, RESERVED_PORT, resolvePaths, type CoreConfig, type CorePaths } from './config.js';
import { sourcesWithoutFile, standInForLostFiles } from './plugin-files.js';
import { prepareVolume, VOLUME_ERROR_CODES, type VolumeErrorCode } from './prepare-volume.js';

export { closeOfficialPaths } from './closed-paths.js';
export {
  CoreConfigError,
  PLUGIN_COMPATIBILITY_VERSION,
  RESERVED_PORT,
  resolvePaths,
  type CoreConfig,
  type CoreConfigErrorCode,
  type CorePaths,
  type NetworkSettings,
  type RunnerSettings,
} from './config.js';
export { prepareVolume, VOLUME_ERROR_CODES, type VolumeErrorCode } from './prepare-volume.js';

/**
 * The data volume could not be opened. `code` is upstream's own name for the reason, or
 * JFox's: INSTANCE_KEY_DAMAGED, data/instance.key exists but holds no usable secret;
 * FILE_DAMAGED, a file cannot be read or written, and `cause` says why. `file` is the one
 * it is about. It is left as it is.
 */
export class CoreVolumeError extends Error {
  constructor(
    readonly code: VolumeErrorCode | 'INSTANCE_KEY_DAMAGED' | 'FILE_DAMAGED',
    readonly file: string,
    options?: ErrorOptions,
  ) {
    super('The data volume cannot be opened: ' + code + ' (' + file + ')', options);
    this.name = 'CoreVolumeError';
  }
}

export interface Core {
  /** Upstream's Fastify application in local mode. Not listening until listen() is called. */
  readonly app: FastifyInstance;
  readonly db: AppDatabase;
  /** Upstream's plugin host. It has no browser executor; milestone M6 attaches one with host.setBrowserExecutor(). */
  readonly host: SourceHost;
  readonly catalog: SourceCatalog;
  /**
   * Upstream's media proxy, unmodified: the tokens of POST /api/v1/media/tokens and what
   * GET/HEAD /api/v1/media/:token serve. One instance per core; a second application
   * built on this core (the later phone listener) must be given this same object.
   */
  readonly media: MediaProxy;
  readonly sourceOperations: SourceOperations;
  /** The installed sources whose plugin file was missing or altered at this start: listed, failing every call until they are installed again. */
  readonly sourcesWithoutFile: readonly string[];
  readonly paths: CorePaths;
  /** What SourceHost judges a plugin's minAppVersion against. */
  readonly compatibilityVersion: string;
  /** The User-Agent of native source requests. */
  readonly userAgent: string;
  /** Listens on 127.0.0.1 only. Port 0 (the default) lets the system choose. */
  listen(port?: number): Promise<{ port: number; origin: string }>;
  /** Stops the server, every plugin runner and the database. Safe to call twice. */
  close(): Promise<void>;
}

/**
 * SourceOperations and SourceCatalog take upstream's server-side browser sessions as a
 * constructor argument. JFox has none: the only code that used the one in
 * SourceOperations is removed by patch P6, and SourceCatalog is built without it.
 * This stand-in makes any later use fail loudly instead of silently.
 */
const unsupportedBrowser = () => Object.assign(new Error('JFox has no server-side browser sessions'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });
const noBrowserWorker: BrowserWorker = Object.freeze({
  create(): string {
    throw unsupportedBrowser();
  },
  get(): never {
    throw unsupportedBrowser();
  },
  async cancel(): Promise<void> {
    throw unsupportedBrowser();
  },
});

// source-host keeps the proxy, the fake-IP switch, the User-Agent and the runner settings
// in module state, and the volume key location travels through process.env. Two cores in
// one process would overwrite each other's network settings, so there is at most one.
let running = false;

/** Upstream's built-in User-Agent, read before this module configures anything. */
const builtInUserAgent = getSourceUserAgent();

function applyProcessSettings(config: CoreConfig): string {
  // Upstream's session layer would read this when no origin is passed. In local mode
  // the Origin of a write must match the request's own Host; nothing else is accepted.
  delete process.env.WEB_ALLOWED_ORIGIN;

  const network = config.network ?? {};
  configureFakeIpAllowed(network.allowFakeIp !== false);
  try {
    configureHttpProxy(network.proxyUrl, { allowLocal: network.allowLocalProxy !== false });
  } catch (error) {
    throw new CoreConfigError('INVALID_PROXY', 'network.proxyUrl is not a usable HTTP or HTTPS proxy address', { cause: error });
  }

  // Patch P1. Inside Electron the runner child must be told to behave as Node, or the
  // same binary would start a second application.
  const electron = Boolean(process.versions.electron);
  const defaults: Record<string, string> = electron
    ? { ELECTRON_RUN_AS_NODE: '1', ...(process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) }
    : {};
  // config.runner.env is added to these defaults, as its documentation says; it never removes them.
  configureRunnerProcess({ execPath: config.runner?.execPath, env: { ...defaults, ...(config.runner?.env ?? {}) } });

  try {
    // One string for native requests and (from M6) for every source page: upstream's
    // format with the Chromium version this binary really contains. Plain Node has no
    // Chromium; there upstream's built-in string stays.
    configureSourceUserAgent(config.userAgent ?? (process.versions.chrome ? chromiumUserAgent(process.versions.chrome) : builtInUserAgent));
  } catch (error) {
    throw new CoreConfigError('INVALID_USER_AGENT', 'userAgent must be 1 to 1024 printable ASCII characters', { cause: error });
  }
  return getSourceUserAgent();
}

/**
 * Reads data/instance.key, creating it first if there is none. A new key is written to a
 * temporary file, flushed to disk and then renamed into place, so a crash can leave a
 * stray temporary file but never an empty or short instance.key. An existing key is never
 * replaced. One that holds no usable secret is reported as CoreVolumeError
 * INSTANCE_KEY_DAMAGED.
 */
async function instanceSecret(file: string): Promise<string> {
  const exists = () =>
    stat(file).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
  if (!(await exists())) {
    const temporary = file + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex');
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(randomBytes(32).toString('base64url'));
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!(await exists())) await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  const secret = (await readFile(file, 'utf8')).trim();
  if (secret.length < 16) throw new CoreVolumeError('INSTANCE_KEY_DAMAGED', file);
  return secret;
}

async function load(state: SourceRegistry | InstallationJournal, file: string): Promise<void> {
  try {
    await state.load();
  } catch (error) {
    throw new CoreVolumeError('FILE_DAMAGED', file, { cause: error });
  }
}

/** The file one of upstream's reasons is about. */
function volumeFile(code: VolumeErrorCode, paths: CorePaths): string {
  if (code === 'WEB_DATA_KEY_REQUIRED' || code === 'WEB_DATA_KEY_INVALID') return join(paths.keys, 'instance.key');
  if (code === 'WEB_DATA_KEY_MISMATCH' || code === 'WEB_DATA_KEY_MARKER_MISSING') return join(paths.data, '.park-key-check');
  return paths.database;
}

async function openVolume(paths: CorePaths): Promise<VolumeKey> {
  try {
    return await prepareVolume(paths.data, paths.database, paths.downloads, paths.keys);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const code = VOLUME_ERROR_CODES.find((value) => value === message);
    if (code) throw new CoreVolumeError(code, volumeFile(code, paths), { cause: error });
    throw error;
  }
}

export async function createCore(config: CoreConfig): Promise<Core> {
  const paths = resolvePaths(config);
  if (running) throw new CoreConfigError('ALREADY_RUNNING', 'a core is already running in this process; close it first');
  running = true;

  let host: SourceHost | undefined;
  let db: AppDatabase | undefined;
  let server: FastifyInstance | undefined;
  let gcTimer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    if (gcTimer) clearInterval(gcTimer);
    let failure: unknown;
    for (const close of [() => host?.dispose(), () => db?.close()]) {
      try {
        await close();
      } catch (error) {
        failure ??= error;
      }
    }
    configureHttpProxy(undefined);
    running = false;
    if (failure) throw failure;
  };

  try {
    const userAgent = applyProcessSettings(config);
    const volumeKey = await openVolume(paths);
    for (const directory of [paths.data, paths.plugins, paths.privateState, paths.logs, paths.imageCache]) {
      await mkdir(directory, { recursive: true });
    }

    // Upstream's per-instance secret. In local mode it is the credential the app lock falls back to.
    const secret = await instanceSecret(paths.instanceKey);

    const diagnosticsLogger = new DiagnosticsLogger(join(paths.logs, 'app.log'));
    const registry = new SourceRegistry(paths.registry, paths.plugins);
    const journal = new InstallationJournal(paths.journal, paths.plugins);
    await standInForLostFiles(paths);
    await load(registry, paths.registry);
    await load(journal, paths.journal);

    let lastRuntimeError: { code: string; at: string } | undefined;
    host = new ReadableSourceHost(paths.runner, PLUGIN_COMPATIBILITY_VERSION, {
      registry,
      journal,
      runtimePath: paths.runtime,
      pluginDirectory: paths.plugins,
      stateDirectory: paths.privateState,
      stateCipher: volumeKey,
      onError: () => {
        lastRuntimeError = { code: 'SOURCE_REAP_FAILED', at: new Date().toISOString() };
        diagnosticsLogger.record({ level: 'warn', event: 'sourceHost.reapFailed', code: 'SOURCE_REAP_FAILED' });
      },
    });
    // An installation interrupted by a crash is rolled back to the previous registry record.
    await host.recover();

    db = new AppDatabase(paths.database);
    const database = db;
    volumeKey.bind(database.db);
    database.pruneMaintenance();
    gcTimer = setInterval(
      () => {
        try {
          database.pruneMaintenance();
        } catch {}
      },
      6 * 60 * 60 * 1000,
    );
    gcTimer.unref();

    // No bundled packages: nothing is listed or installable that the user did not add.
    // The package directory is only read for bundled packages and does not exist.
    const sourceOperations = new SourceOperations(host, noBrowserWorker, [], join(paths.data, 'no-bundled-sources'));
    // The database remembers what the user switched off; the registry file follows it.
    for (const record of host.registry.list()) {
      const saved = database.db.prepare('SELECT enabled FROM source_registry WHERE source=?').get(record.source);
      if (saved && Boolean(saved.enabled) !== record.enabled) await host.setEnabled(record.source, Boolean(saved.enabled));
    }

    // Built without a browser, so upstream's server-side web players are never created.
    // Upstream's start script is plain JavaScript and hands SourceHost over unchecked. The
    // two types differ in one place: importPrivateState resolves with a small record where
    // the catalog's interface says void (the catalog ignores the value). Every other
    // member is checked here, so a later upstream change still fails the build.
    const catalogHost = (host satisfies Omit<CatalogHost, 'importPrivateState'>) as unknown as CatalogHost;
    const catalog = new SourceCatalog(database, catalogHost, undefined, new Map());
    catalog.syncRegistry();

    const events = new EventEmitter();
    events.setMaxListeners(100);

    // Upstream's defaults: global fetch, the system clock, node:dns. Built here and not
    // inside buildApp so that the core can hand the same proxy to whoever needs it.
    const media = new MediaProxy();

    const app = (server = buildApp(database, media, {
      catalog,
      sourceOperations,
      dataDirectory: paths.data,
      downloadDir: paths.downloads,
      sessionMode: 'local',
      authToken: secret,
      // JFox has no task worker (downloads, subscriptions). /health reports the database.
      workerStatus: () => 'ready',
      events,
      diagnosticsLogger,
      runtimeDiagnostics: () => ({
        browser: 'absent',
        sourceHost: 'ready',
        appCompatVersion: PLUGIN_COMPATIBILITY_VERSION,
        runtimeError: lastRuntimeError,
      }),
      // The application's hooks come first (its gate must precede everything), then the core's.
      configure: (instance) => {
        config.configure?.(instance);
        closeOfficialPaths(instance);
      },
      extend: config.extend,
    }));

    app.setNotFoundHandler(async (request, reply) => {
      if (config.staticFallback && !request.url.startsWith('/api/') && ['GET', 'HEAD'].includes(request.method)) {
        return config.staticFallback(request, reply);
      }
      // Upstream's shape for an unknown address (runtime.mjs).
      return reply.code(404).send({
        error: {
          code: 'NOT_FOUND',
          messageKey: 'error.not_found',
          retryable: false,
          requestId: request.id,
          operation: request.url.split('?')[0],
          causeCategory: 'not_found',
        },
      });
    });
    app.addHook('onClose', dispose);
    diagnosticsLogger.record({ level: 'info', event: 'runtime.ready' });

    const sourceHost = host;
    return {
      app,
      db: database,
      host: sourceHost,
      catalog,
      media,
      sourceOperations,
      sourcesWithoutFile: sourcesWithoutFile(registry),
      paths,
      compatibilityVersion: PLUGIN_COMPATIBILITY_VERSION,
      userAgent,
      async listen(port = 0) {
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new CoreConfigError('INVALID_PORT', 'port must be an integer from 0 to 65535');
        if (port === RESERVED_PORT) throw new CoreConfigError('PORT_RESERVED', 'port ' + RESERVED_PORT + ' is reserved and never used by JFox');
        await app.listen({ host: '127.0.0.1', port });
        const actual = (app.server.address() as AddressInfo).port;
        return { port: actual, origin: 'http://127.0.0.1:' + actual };
      },
      async close() {
        await app.close();
      },
    };
  } catch (error) {
    // Both steps run whatever the other does: if closing the application object fails,
    // the plugin host and the database are still closed and the one-core-per-process
    // flag is still released, so a later createCore in this process can start.
    let cleanupError: unknown;
    try {
      // If the application object already exists, closing it also closes the catalog and media proxy.
      if (server) await server.close();
    } catch (closeError) {
      cleanupError = closeError;
    } finally {
      try {
        await dispose();
      } catch (disposeError) {
        cleanupError ??= disposeError;
      }
    }
    if (cleanupError !== undefined) throw new AggregateError([error, cleanupError], 'Core startup failed and cleanup reported an error');
    // There is one database here, so what SQLite refuses is about that file.
    if ((error as NodeJS.ErrnoException).code === 'ERR_SQLITE_ERROR') throw new CoreVolumeError('FILE_DAMAGED', paths.database, { cause: error });
    throw error;
  }
}
