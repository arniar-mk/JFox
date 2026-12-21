#!/usr/bin/env node
// Runs a script (or any Node command line) with the Node that ships inside the pinned
// Electron: the Electron binary started with ELECTRON_RUN_AS_NODE=1. No window, no
// application, just Node - the same Node the packaged backend will run on.
//
//   node scripts/electron-node.mjs <script.mjs> [arguments...]
//   node scripts/electron-node.mjs --test "test/**/*.test.mjs"
//
// The Electron child runs in a process group of its own (scripts/lib/process-tree.mjs).
// SIGINT, SIGTERM and SIGHUP sent to this wrapper - by a terminal, pnpm, a CI job or a
// harness that knows only this pid - are passed on to that group once; whatever still
// runs 10 s later ($JFOX_STOP_GRACE_MS) is killed. When the child has exited, anything it
// left behind (plugin runners, a mock, test processes) is stopped and named on stderr,
// and a run that ended with code 0 but left processes behind ends with code 1. The exit
// code is the child's, or 128 + the signal number when a signal ended it.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopRoot } from './lib/fsx.mjs';
import { exitCodeOf, runSupervised } from './lib/process-tree.mjs';

/** Absolute path of the Electron binary installed in desktop/node_modules, or undefined. */
export function electronBinary() {
  // path.txt is written by Electron's own install step (scripts/postinstall.mjs runs it).
  const directory = join(desktopRoot, 'node_modules/electron');
  const pathFile = join(directory, 'path.txt');
  if (!existsSync(pathFile)) return undefined;
  const binary = join(directory, 'dist', readFileSync(pathFile, 'utf8'));
  return existsSync(binary) ? binary : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const binary = electronBinary();
  if (!binary) {
    console.error('The Electron binary is not installed. Run: node node_modules/electron/install.js');
    process.exit(1);
  }
  const { done } = runSupervised(binary, process.argv.slice(2), { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, label: 'electron-node' });
  const { code, signal, leftovers } = await done;
  let exitCode = exitCodeOf(code, signal);
  if (leftovers.length) {
    console.error('[electron-node] stopped ' + leftovers.length + ' process(es) that were still running after the script had ended:');
    for (const row of leftovers) console.error('  ' + row.pid + ' ' + row.command.slice(0, 200));
    if (exitCode === 0) exitCode = 1;
  }
  process.exit(exitCode);
}
