// Shared by `pnpm app:dev` (dev.mjs) and `pnpm test:app` (test.mjs): make sure everything
// the shell loads is built, and start the Electron app as a child that never outlives
// this script.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { electronBinary } from '../../scripts/electron-node.mjs';
import { desktopRoot } from '../../scripts/lib/fsx.mjs';

export { desktopRoot };
export const appRoot = join(desktopRoot, 'app');
export const repositoryRoot = join(desktopRoot, '..');
export const uiIndex = join(repositoryRoot, 'apps', 'ui', 'dist', 'index.html');
export const runnerLockFile = join(appRoot, 'RUNNER.lock.json');

const say = (line) => console.log('[jfox] ' + line);

function node(script, args, cwd = desktopRoot) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

/**
 * Builds what is missing, in order: the vendored backend, the headless core, the
 * repository's libraries the backend bundles (app/shared, only when missing), the shell
 * (always: tsc takes about a second), the runner lock (only when there is none) and, if
 * asked, the UI of the other team (only when there is none, or always with `rebuildUi`).
 */
export function prepare({ build = true, uiBuild = true, rebuildUi = false } = {}) {
  if (!existsSync(join(desktopRoot, 'backend/apps/source-runner/dist/index.js')) || !existsSync(join(desktopRoot, 'backend/apps/api/dist/index.js'))) {
    say('the vendored backend is not built: pnpm build:backend');
    if (node(join(desktopRoot, 'scripts/build-backend.mjs'), []) !== 0) throw new Error('pnpm build:backend failed');
  }
  if (!existsSync(join(desktopRoot, 'packages/core/dist/index.js'))) {
    say('the headless core is not built: pnpm build:packages packages/core');
    if (node(join(desktopRoot, 'scripts/build-packages.mjs'), ['packages/core']) !== 0) throw new Error('building packages/core failed');
  }
  if (!existsSync(join(appRoot, 'shared', 'codes', 'index.js')) || !existsSync(join(appRoot, 'shared', 'subtitle-core', 'index.js'))) {
    say('the shared libraries are not built: pnpm build:shared');
    if (node(join(desktopRoot, 'scripts/build-shared-libs.mjs'), []) !== 0) throw new Error('pnpm build:shared failed');
  }
  if (build) {
    // tsc straight into app/dist (no clean first: an app started from there a moment ago keeps its files).
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    if (node(tsc, ['-p', join(appRoot, 'tsconfig.json'), '--pretty', 'false']) !== 0) throw new Error('the shell does not compile');
  } else if (!existsSync(join(appRoot, 'dist/main.js'))) {
    throw new Error('app/dist is missing; run without --no-build');
  }
  if (!existsSync(runnerLockFile)) {
    say('no app/RUNNER.lock.json yet: recording the runner closure as built now (pnpm runner:lock)');
    if (node(join(desktopRoot, 'scripts/runner-lock.mjs'), ['--write']) !== 0) throw new Error('writing the runner lock failed');
  }
  if (uiBuild && (rebuildUi || !existsSync(uiIndex))) {
    say((rebuildUi ? 'rebuilding the UI' : 'no UI build in apps/ui/dist') + ': running `pnpm build` at the repository root (it only writes apps/ui/dist)');
    if (node(join(repositoryRoot, 'scripts/build.mjs'), [], repositoryRoot) !== 0) {
      if (rebuildUi) throw new Error('the UI build failed');
      say('the UI build failed; the window shows the placeholder page');
    }
  }
}

/** A fresh, empty directory for userData in the system's temporary directory. */
export function freshDirectory(label) {
  return realpathSync(mkdtempSync(join(tmpdir(), 'jfox-' + label + '-')));
}

export const removeDirectory = (directory) => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/**
 * Starts the app: the Electron binary with desktop/app as its application, in a process
 * group of its own. Exactly one stop signal is passed on: Ctrl-C in a terminal reaches
 * pnpm and this script at once, and pnpm may pass it on again, but Chromium treats a
 * second SIGINT or SIGTERM as "exit now" and would skip the app's own shutdown (server,
 * plugin runners, mock). If the app has not exited 20 s after that one signal it is
 * killed, and it is killed when this script exits first, so no Electron process (or
 * plugin runner, or mock) outlives it.
 *
 * Returns { child, exited }, where `exited` resolves to { code, signal }.
 */
export function startApp(args, { env = {}, stdio = ['ignore', 'inherit', 'inherit'], timeoutMs } = {}) {
  const binary = electronBinary();
  if (!binary) throw new Error('the Electron binary is not installed (pnpm install in desktop/)');
  const environment = { ...process.env, ...env };
  // Set by `pnpm electron-node`; here it would start a bare Node instead of the app.
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(binary, [appRoot, ...args], { cwd: desktopRoot, env: environment, stdio, windowsHide: true, detached: process.platform !== 'win32' });
  const alive = () => child.exitCode === null && child.signalCode === null;
  const killOnExit = () => {
    if (alive()) child.kill('SIGKILL');
  };
  let stopping = false;
  const stop = (signal) => {
    if (!alive()) return;
    if (stopping) return;
    stopping = true;
    child.kill(signal);
    setTimeout(killOnExit, 20_000).unref();
  };
  const handlers = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal) => [signal, () => stop(signal === 'SIGHUP' ? 'SIGTERM' : signal)]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  process.on('exit', killOnExit);
  let timer;
  if (timeoutMs) {
    timer = setTimeout(() => {
      console.error('[jfox] the app did not finish within ' + Math.round(timeoutMs / 1000) + ' s; stopping it');
      stop('SIGTERM');
    }, timeoutMs);
  }
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      if (timer) clearTimeout(timer);
      for (const [name, handler] of handlers) process.off(name, handler);
      process.off('exit', killOnExit);
      resolve({ code, signal });
    });
  });
  return { child, exited };
}

/** Lines of `ps` whose command contains `needle` (empty on Windows). */
export function processesMentioning(needle) {
  if (process.platform === 'win32') return [];
  const listing = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';
  return listing.split('\n').filter((line) => line.includes(needle) && !line.includes('ps -axo'));
}
