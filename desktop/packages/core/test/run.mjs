#!/usr/bin/env node
// Runs the core's tests with node:test, on whichever Node started this script:
//
//   node packages/core/test/run.mjs                              the system Node
//   node scripts/electron-node.mjs packages/core/test/run.mjs    Electron's own Node (the one the app ships on)
//
// Test files are listed by reading the directory and skipping dot files: on this exFAT
// volume macOS puts a "._name" sidecar next to every file, and a glob would run those too.
// Extra arguments go to node:test (for example --test-name-pattern=restart).
//
// "Nothing left behind" means nothing of this run. The run has a work directory and a
// process group of its own (tools/mock-source/src/test-run.mjs): every mock the tests start
// writes into that directory, and every test process and plugin runner stays in that
// group. A `pnpm core:dev --mock` or another test run on the same machine neither fails
// this run nor hides what it leaves.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTestsScoped } from '../../../tools/mock-source/src/test-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.dirname(here);
const desktop = path.resolve(packageRoot, '..', '..');

const visible = (directory, suffix) => (fs.existsSync(directory) ? fs.readdirSync(directory) : [])
  .filter((name) => !name.startsWith('.') && name.endsWith(suffix))
  .sort()
  .map((name) => path.join(directory, name));

// The tests import dist/, so a build that is missing or older than its sources would test old code.
const sources = visible(path.join(packageRoot, 'src'), '.ts');
const stale = sources.filter((file) => {
  const built = path.join(packageRoot, 'dist', path.basename(file, '.ts') + '.js');
  return !fs.existsSync(built) || fs.statSync(built).mtimeMs < fs.statSync(file).mtimeMs;
});
if (stale.length) {
  console.error('packages/core/dist is missing or older than src (' + stale.map((file) => path.basename(file)).join(', ') + '). Run `pnpm build:packages` in desktop/.');
  process.exit(1);
}
for (const required of ['backend/apps/source-runner/dist/index.js', 'backend/assets/runtime/polyfills.js', 'node_modules/@hentai-park/api/index.js']) {
  if (!fs.existsSync(path.join(desktop, required))) {
    console.error('missing ' + required + '. Run `pnpm build:backend` in desktop/.');
    process.exit(1);
  }
}

const args = process.argv.slice(2);
const files = visible(here, '.test.mjs');
console.log('core tests on ' + (process.versions.electron ? 'Electron ' + process.versions.electron + ' as Node ' + process.versions.node : 'Node ' + process.versions.node) + ': ' + files.map((file) => path.basename(file)).join(', '));
// A hard limit for the whole run; it ends the whole process group, so a hung child can never stay behind.
const run = await runTestsScoped(process.execPath, ['--test', '--test-timeout=120000', ...args, ...files], { label: 'core tests' });

// Nothing of this run may be left behind: no work folder of a mock, no runner of the vendored backend, no other process.
let failed = run.code !== 0;
if (run.leftFolders.length) {
  console.error("left-over folders in this run's mock work directory: " + run.leftFolders.join(', '));
  failed = true;
}
if (run.leftProcesses.length) {
  const runner = path.join(desktop, 'backend/apps/source-runner/dist/index.js');
  console.error('processes of this run were still running (now stopped):\n' + run.leftProcesses.map((row) => '  ' + row.pid + (row.command.includes(runner) ? ' [plugin runner] ' : ' ') + row.command.slice(0, 200)).join('\n'));
  failed = true;
}
process.exit(failed ? 1 : 0);
