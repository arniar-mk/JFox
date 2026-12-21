// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// What the embedding application (the Electron main process, or a test) tells the core.
// Nothing here is read from the environment: upstream's start script took its mode, data
// directory, proxy and credentials from environment variables, the desktop app takes them
// from its own settings and passes them in.
import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApiOptions } from '@hentai-park/api';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * The plugin compatibility version: upstream's application version at the vendored
 * commit (pubspec.yaml), which upstream's own start script passes to SourceHost. It is
 * recorded in desktop/UPSTREAM.lock.json (pluginCompatibility.appVersion); a test fails
 * when the two differ, so a pin bump cannot forget this constant.
 *
 * It must be passed explicitly: SourceHost's built-in default is older (0.14.8) and
 * refuses current plugins.
 */
export const PLUGIN_COMPATIBILITY_VERSION = '0.16.1';

/** The port of the owner's own upstream instance. The core never listens on it. */
export const RESERVED_PORT = 8787;

export interface NetworkSettings {
  /**
   * HTTP or HTTPS CONNECT proxy for every source request, for example
   * 'http://127.0.0.1:7890'. Undefined means direct connections, pinned to the address
   * that passed upstream's checks. With a proxy, names are resolved by the proxy.
   */
  proxyUrl?: string;
  /** Accept a proxy on a loopback or private address, as upstream's local mode does. Default true. */
  allowLocalProxy?: boolean;
  /**
   * Accept DNS answers in 198.18.0.0/15 and 2001:2::/48, which TUN VPNs in fake-IP mode
   * hand out, as upstream's local mode does. Default true.
   */
  allowFakeIp?: boolean;
}

export interface RunnerSettings {
  /** The binary that runs the plugin runner. Default: this process's own binary. */
  execPath?: string;
  /**
   * Added to the runner's otherwise empty environment (upstream passes only NODE_ENV).
   * Default inside Electron: ELECTRON_RUN_AS_NODE=1, and on Windows SystemRoot.
   * Default under plain Node: nothing.
   */
  env?: Record<string, string>;
}

export interface CoreConfig {
  /** Upstream's data directory (the desktop app uses <userData>/data). Created when missing. */
  dataDir: string;
  /** Where the 32-byte volume key is kept (<userData>/keys). Must be outside dataDir. */
  keyDir: string;
  /**
   * Root of the vendored backend as built: it contains apps/source-runner/dist/index.js
   * and assets/runtime/{park_runtime.js,polyfills.js}. Default: desktop/backend, next to
   * this package (the development layout). The packaged app passes its runner closure.
   */
  backendRoot?: string;
  network?: NetworkSettings;
  runner?: RunnerSettings;
  /**
   * The one User-Agent of native requests (and, from milestone M6, of every source page).
   * Default inside Electron: upstream's format with the real Chromium version. Default
   * under plain Node: upstream's built-in string.
   */
  userAgent?: string;
  /** Patch P7: runs right after the Fastify instance exists, before any upstream hook. */
  configure?: ApiOptions['configure'];
  /** Patch P7: runs after every upstream hook, route and the error handler exist. */
  extend?: ApiOptions['extend'];
  /**
   * Answers GET and HEAD requests outside /api/ that no route matched (the place for the
   * UI's static files, as in upstream's start script). Without it they get a JSON 404.
   */
  staticFallback?: (request: FastifyRequest, reply: FastifyReply) => unknown;
}

export interface CorePaths {
  data: string;
  keys: string;
  database: string;
  plugins: string;
  privateState: string;
  logs: string;
  imageCache: string;
  registry: string;
  journal: string;
  instanceKey: string;
  /** Upstream's download directory. Named because upstream's checks take it; never created. */
  downloads: string;
  backendRoot: string;
  runner: string;
  runtime: string;
}

export type CoreConfigErrorCode =
  | 'DATA_DIR_REQUIRED'
  | 'KEY_DIR_REQUIRED'
  | 'KEY_DIR_INSIDE_DATA'
  | 'BACKEND_NOT_BUILT'
  | 'INVALID_USER_AGENT'
  | 'INVALID_PROXY'
  | 'INVALID_PORT'
  | 'PORT_RESERVED'
  | 'ALREADY_RUNNING';

/** A mistake in the configuration, found before anything is written. */
export class CoreConfigError extends Error {
  constructor(
    readonly code: CoreConfigErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'CoreConfigError';
  }
}

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
};

/** desktop/backend as seen from this file (packages/core/dist or packages/core/src). */
const developmentBackendRoot = () => fileURLToPath(new URL('../../../backend/', import.meta.url));

export function resolvePaths(config: CoreConfig): CorePaths {
  if (typeof config.dataDir !== 'string' || !config.dataDir) throw new CoreConfigError('DATA_DIR_REQUIRED', 'dataDir is required');
  if (typeof config.keyDir !== 'string' || !config.keyDir) throw new CoreConfigError('KEY_DIR_REQUIRED', 'keyDir is required');
  const data = resolve(config.dataDir);
  const keys = resolve(config.keyDir);
  const downloads = join(data, 'downloads');
  // Upstream refuses a key that lives inside the volume it protects (WEB_DATA_KEY_INVALID),
  // but only after creating the directory. Say it first and plainly.
  if (inside(data, keys)) throw new CoreConfigError('KEY_DIR_INSIDE_DATA', 'keyDir must be outside dataDir');
  const backendRoot = resolve(config.backendRoot ?? developmentBackendRoot());
  const runner = join(backendRoot, 'apps/source-runner/dist/index.js');
  const runtime = join(backendRoot, 'assets/runtime/park_runtime.js');
  for (const required of [runner, runtime, join(backendRoot, 'assets/runtime/polyfills.js')]) {
    if (!existsSync(required)) throw new CoreConfigError('BACKEND_NOT_BUILT', 'missing ' + required + ' (run `pnpm build:backend` in desktop/)');
  }
  return {
    data,
    keys,
    database: join(data, 'web.sqlite'),
    plugins: join(data, 'plugins'),
    privateState: join(data, 'private'),
    logs: join(data, 'logs'),
    imageCache: join(data, 'cache/images'),
    registry: join(data, 'source-registry.json'),
    journal: join(data, 'source-installations.json'),
    instanceKey: join(data, 'instance.key'),
    downloads,
    backendRoot,
    runner,
    runtime,
  };
}
