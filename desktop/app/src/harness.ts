// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Development only (marker for release checks: JFOX_TEST_HOOK). The in-app test harness:
// it runs node:test files INSIDE the main process of the running app, so that a test
// reaches the real thing from both sides at once: the loopback application over real
// HTTP, through the gate, the allow-list and the CSP hook, and the objects behind it
// (the core, the windows, the UI partition).
//
// Started by JFOX_APP_TEST (options.ts), which a packaged build ignores. This module is
// loaded with a dynamic import only then.
//
// What a test file gets is globalThis.__jfoxAppHarness:
//
//   createCore({dataDir, keyDir, network})   replaces the app's backend by one on the given
//                                            data directory and returns the core, with
//                                            listen() and close() going through the shell.
//                                            It is what packages/core/test/helpers.mjs
//                                            hands to the M3 and M4 suites instead of the
//                                            headless createCore.
//   decorate(method, url, headers)           adds what a legitimate caller has: the gate
//                                            cookie, and for a route of the internal list
//                                            the per-launch internal header (counted).
//   shell, electron, parameters              the Shell, the Electron module, JFOX_APP_TEST.parameters
//
// node:test in one process: with isolation 'none' the run never reports its own end (it
// waits for the process to exit, which an app does not do), so the harness appends a
// sentinel file whose single test resolves `finished`.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { inspect } from 'node:util';
import * as electron from 'electron';
import type { Core, CoreConfig } from '../../packages/core/dist/index.js';
import type { TestConfig } from './options.js';
import { GATE_COOKIE, INTERNAL_HEADER } from './shell-hooks.js';
import type { Shell } from './shell.js';
import { UI_PARTITION } from './windows.js';

const fingerprint = (secret: string) => createHash('sha256').update(secret).digest('hex').slice(0, 16);

/** 'boot': the facts a launch test compares between launches. Secrets appear only as fingerprints. */
async function bootReport(shell: Shell): Promise<Record<string, unknown>> {
  const ui = shell.ui;
  const origin = shell.backend?.origin ?? '';
  const cookies = await electron.session.fromPartition(UI_PARTITION).cookies.get({ url: origin, name: GATE_COOKIE });
  // Reads the page's own bridge object; the UI is this project's own page.
  const bridge = ui
    ? await ui.webContents.executeJavaScript(
        'window.jfoxDesktop ? { shell: window.jfoxDesktop.shell, platform: window.jfoxDesktop.platform, version: window.jfoxDesktop.version, keys: Object.keys(window.jfoxDesktop).sort(), frozen: Object.isFrozen(window.jfoxDesktop) } : null',
      )
    : null;
  return {
    ...(await shell.facts()),
    sources: shell.backend ? shell.backend.core.host.registry.list().length : null,
    pid: process.pid,
    execPath: process.execPath,
    gateFingerprint: fingerprint(shell.gateSecret),
    internalFingerprint: fingerprint(shell.internalSecret),
    gateCookie: cookies.map((cookie) => ({ httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, session: cookie.session, matches: cookie.value === shell.gateSecret, domain: cookie.domain, path: cookie.path })),
    uiWindow: ui ? { url: ui.webContents.getURL(), title: ui.webContents.getTitle(), visible: ui.isVisible(), bridge } : null,
  };
}

async function runSuites(shell: Shell, config: TestConfig): Promise<number> {
  const files = config.files ?? [];
  if (!files.length) throw new Error('JFOX_APP_TEST.files is empty');
  let finish: () => void = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const internalUse = new Map<string, number>();

  const harness = {
    shell,
    electron,
    parameters: config.parameters ?? {},
    gate: { cookie: GATE_COOKIE, value: shell.gateSecret },
    internal: { header: INTERNAL_HEADER, value: shell.internalSecret },
    internalUse,
    finished: () => finish(),

    async createCore(coreConfig: CoreConfig): Promise<Core> {
      const unknown = Object.keys(coreConfig).filter((key) => !['dataDir', 'keyDir', 'network'].includes(key));
      if (unknown.length) throw new Error('inside the app the shell owns ' + unknown.join(', ') + '; a test passes dataDir, keyDir and network only');
      await shell.stopBackend();
      const backend = await shell.startBackend({ dataDir: coreConfig.dataDir, keyDir: coreConfig.keyDir, network: coreConfig.network ?? {} });
      return {
        ...backend.core,
        // The shell already listens on the app's persisted port; the UI window follows the new backend.
        async listen() {
          await shell.showUi();
          return { port: backend.port, origin: backend.origin };
        },
        async close() {
          if (shell.backend === backend) await shell.stopBackend();
          else await backend.stop();
        },
      };
    },

    decorate(method: string, url: string, headers: Record<string, string>): Record<string, string> {
      const backend = shell.backend;
      let target: URL;
      try {
        target = new URL(url);
      } catch {
        return headers;
      }
      if (!backend || target.origin !== backend.origin) return headers;
      headers.cookie = [headers.cookie, GATE_COOKIE + '=' + shell.gateSecret].filter(Boolean).join('; ');
      const resolved = backend.hooks.table.resolvePath(method, target.pathname);
      if (resolved.kind === 'internal' && resolved.pattern) {
        headers[INTERNAL_HEADER] = shell.internalSecret;
        const key = method.toUpperCase() + ' ' + resolved.pattern;
        internalUse.set(key, (internalUse.get(key) ?? 0) + 1);
      }
      return headers;
    },
  };
  (globalThis as Record<string, unknown>).__jfoxAppHarness = harness;

  const sentinel = join(shell.paths.appRoot, 'test', 'in-app', 'sentinel.mjs');
  const tally = { pass: 0, fail: 0, skip: 0, todo: 0 };
  const failures: string[] = [];
  const stream = run({ files: [...files, sentinel], isolation: 'none', concurrency: false, timeout: 15 * 60 * 1000 });
  stream.on('test:pass', (event) => {
    if (event.details.type === 'suite' || event.file === sentinel) return;
    if (event.skip !== undefined) tally.skip++;
    else if (event.todo !== undefined) tally.todo++;
    else tally.pass++;
  });
  stream.on('test:fail', (event) => {
    if (event.details.type === 'suite') {
      // A suite fails by itself when a before or after hook throws; its tests are then cancelled.
      const error = event.details.error as Error & { cause?: unknown; failureType?: string };
      if (error?.failureType !== 'subtestsFailed') {
        tally.fail++;
        failures.push('suite "' + event.name + '": ' + inspect(error?.cause ?? error, { depth: 4 }));
      }
      return;
    }
    if (event.todo !== undefined) {
      tally.todo++;
      return;
    }
    tally.fail++;
    const error = event.details.error as Error & { cause?: unknown };
    failures.push('"' + event.name + '" (' + (event.file ?? '') + ':' + (event.line ?? '') + ')\n' + inspect(error?.cause ?? error, { depth: 4 }));
  });
  stream.compose(spec).pipe(process.stdout, { end: false });
  await finished;
  // Let the reporter flush the sentinel's own line.
  await new Promise((resolve) => setTimeout(resolve, 200));

  if (failures.length) {
    console.log('\nFAILED TESTS');
    for (const failure of failures) console.log('\n✖ ' + failure);
  }
  if (internalUse.size) {
    console.log('\nUpstream routes these suites reached only with the internal header (closed to the UI window):');
    for (const [route, count] of [...internalUse].sort()) console.log('  ' + String(count).padStart(5) + '  ' + route);
  }
  console.log('\nJFOX_APP_SUITES ' + JSON.stringify(tally));
  return tally.fail === 0 && tally.pass > 0 ? 0 : 1;
}

export async function runHarness(shell: Shell, config: TestConfig): Promise<number> {
  if (config.mode === 'boot') {
    console.log('JFOX_APP_RESULT ' + JSON.stringify(await bootReport(shell)));
    return 0;
  }
  return runSuites(shell, config);
}
