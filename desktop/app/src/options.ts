// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// How this launch was asked to run. A packaged build takes nothing from the command line
// or the environment: every switch below exists for development and tests only, and
// readLaunchOptions() returns the fixed production answer when `packaged` is true.
//
//   --jfox-user-data=<dir>   where userData goes (default in development: <appData>/JFox-dev)
//   --jfox-proxy=<url>       HTTP proxy for source requests, for this launch only
//   --jfox-mock              start the local mock source and use it as the only reachable
//                            network; userData is a throw-away directory
//   --jfox-debug-page        open the developer debug page at start
//   --jfox-background        no Dock icon, windows are created but never shown (tests)
//   JFOX_APP_TEST=<json>     run the in-app test harness (see harness.ts)
//
// This module does not import 'electron'.

/** JFOX_APP_TEST. Marker for release checks: JFOX_TEST_HOOK. */
export interface TestConfig {
  /**
   * 'boot'   start, print one line of facts ("JFOX_APP_RESULT {...}"), quit.
   * 'suites' start, then run the given node:test files inside the main process and quit
   *          with their result.
   */
  mode: 'boot' | 'suites';
  /** Absolute paths of the test files ('suites'). */
  files?: string[];
  /** Another runner closure and its lock (the tamper test). */
  backendRoot?: string;
  runnerLock?: string;
  /** Free-form values a test file reads from the harness (for example the soak's length). */
  parameters?: Record<string, unknown>;
}

export interface LaunchOptions {
  packaged: boolean;
  /** Debug page and debug routes, mock mode, test harness: development builds only. */
  development: boolean;
  userData?: string;
  proxyUrl?: string;
  mock: boolean;
  openDebugPage: boolean;
  background: boolean;
  noUi?: boolean;
  devProxyFile?: string;
  test?: TestConfig;
}

export class LaunchOptionsError extends Error {
  readonly code = 'LAUNCH_OPTIONS_INVALID';
}

function parseTest(raw: string): TestConfig {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new LaunchOptionsError('JFOX_APP_TEST is not JSON');
  }
  const record = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  if (record.mode !== 'boot' && record.mode !== 'suites') throw new LaunchOptionsError('JFOX_APP_TEST.mode must be "boot" or "suites"');
  const text = (name: string) => {
    const item = record[name];
    if (item !== undefined && typeof item !== 'string') throw new LaunchOptionsError('JFOX_APP_TEST.' + name + ' must be a string');
    return item as string | undefined;
  };
  const files = record.files;
  if (files !== undefined && (!Array.isArray(files) || files.some((file) => typeof file !== 'string'))) throw new LaunchOptionsError('JFOX_APP_TEST.files must be a list of paths');
  const parameters = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters) ? (record.parameters as Record<string, unknown>) : undefined;
  return { mode: record.mode, files: files as string[] | undefined, backendRoot: text('backendRoot'), runnerLock: text('runnerLock'), parameters };
}

export function readLaunchOptions(argv: readonly string[], environment: NodeJS.ProcessEnv, packaged: boolean): LaunchOptions {
  if (packaged) return { packaged: true, development: false, mock: false, openDebugPage: false, background: false, noUi: false };
  const flag = (name: string) => argv.includes('--jfox-' + name);
  const value = (name: string) => {
    const prefix = '--jfox-' + name + '=';
    const found = argv.find((argument) => argument.startsWith(prefix));
    return found === undefined ? undefined : found.slice(prefix.length) || undefined;
  };
  const test = environment.JFOX_APP_TEST ? parseTest(environment.JFOX_APP_TEST) : undefined;
  return {
    packaged: false,
    development: true,
    userData: value('user-data'),
    proxyUrl: value('proxy'),
    mock: flag('mock'),
    openDebugPage: flag('debug-page'),
    background: flag('background') || Boolean(test),
    noUi: flag('no-ui'),
    devProxyFile: value('dev-proxy-file'),
    test,
  };
}
