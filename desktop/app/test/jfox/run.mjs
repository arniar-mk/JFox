#!/usr/bin/env node
// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// pnpm test:jfox - the tests of JFox's own routes and title service (milestone M8), with
// node:test, on whichever Node started this script:
//
//   node scripts/electron-node.mjs app/test/jfox/run.mjs     Electron's own Node (what pnpm test:jfox does)
//
// Each file starts the backend (app/dist/backend.js) with the mock source on route P
// (harness.mjs). The run has a work directory and a process group of its own
// (tools/mock-source/src/test-run.mjs), and fails when it leaves a mock folder or a
// process behind. Test files are listed by reading the directory and skipping dot files
// (exFAT sidecars). Extra arguments go to node:test.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTestsScoped } from '../../../tools/mock-source/src/test-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const desktop = path.dirname(appRoot);

const visible = (directory, suffix) =>
  (fs.existsSync(directory) ? fs.readdirSync(directory, { recursive: true }) : [])
    .map(String)
    .filter((name) => !name.split(path.sep).some((part) => part.startsWith('.')) && name.endsWith(suffix))
    .sort()
    .map((name) => path.join(directory, name));

// The tests import app/dist and app/shared: a build older than its sources would test old code.
const stale = visible(path.join(appRoot, 'src'), '.ts')
  .filter((file) => !file.endsWith('.d.ts'))
  .filter((file) => {
    const built = path.join(appRoot, 'dist', path.relative(path.join(appRoot, 'src'), file).replace(/\.ts$/, '.js'));
    return !fs.existsSync(built) || fs.statSync(built).mtimeMs < fs.statSync(file).mtimeMs;
  });
if (stale.length) {
  console.error('app/dist is missing or older than src (' + stale.map((file) => path.relative(appRoot, file)).slice(0, 5).join(', ') + '). Run `pnpm build:packages` in desktop/.');
  process.exit(1);
}
if (!fs.existsSync(path.join(appRoot, 'shared', 'codes', 'index.js'))) {
  console.error('app/shared is missing. Run `pnpm build:shared` in desktop/.');
  process.exit(1);
}
for (const required of ['backend/apps/source-runner/dist/index.js', 'packages/core/dist/index.js']) {
  if (!fs.existsSync(path.join(desktop, required))) {
    console.error('missing ' + required + '. Run `pnpm build:backend` and `pnpm build:packages` in desktop/.');
    process.exit(1);
  }
}

const args = process.argv.slice(2);
const files = fs
  .readdirSync(here)
  .filter((name) => !name.startsWith('.') && name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(here, name));
console.log('JFox route tests on ' + (process.versions.electron ? 'Electron ' + process.versions.electron + ' as Node ' + process.versions.node : 'Node ' + process.versions.node) + ': ' + files.map((file) => path.basename(file)).join(', '));
const run = await runTestsScoped(process.execPath, ['--test', '--test-timeout=300000', '--test-concurrency=1', ...args, ...files], { label: 'jfox tests', timeoutMs: 20 * 60 * 1000 });

let failed = run.code !== 0;
if (run.leftFolders.length) {
  console.error("left-over folders in this run's mock work directory: " + run.leftFolders.join(', '));
  failed = true;
}
if (run.leftProcesses.length) {
  console.error('processes of this run were still running (now stopped):\n' + run.leftProcesses.map((row) => '  ' + row.pid + ' ' + row.command.slice(0, 200)).join('\n'));
  failed = true;
}
process.exit(failed ? 1 : 0);
