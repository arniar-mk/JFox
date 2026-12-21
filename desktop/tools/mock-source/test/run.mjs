#!/usr/bin/env node
// Runs the kit's tests with node:test.
//   node test/run.mjs               the standalone suite (standard library only)
//   node test/run.mjs --upstream    also the checks against upstream's own code (see README)
// Test files are listed here by hand instead of by a glob: on an exFAT volume macOS
// puts a "._name" sidecar next to every file, and a glob would try to run those too.
//
// The run has a work directory and a process group of its own (src/test-run.mjs), so
// "nothing left behind" means nothing of this run: a mock or a core running elsewhere on
// the machine at the same time neither fails this run nor hides its leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTestsScoped } from '../src/test-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
  .filter((name) => !name.startsWith('.') && name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(dir, name));

const args = process.argv.slice(2);
const withUpstream = args.includes('--upstream') || Boolean(process.env.JFOX_UPSTREAM_GIT);
const files = [...list(here), ...(withUpstream ? list(path.join(here, 'upstream')) : [])];
// A hard limit for the whole run; it ends the whole process group, so a hung child can never stay behind.
const run = await runTestsScoped(process.execPath, ['--test', '--test-timeout=120000', ...args.filter((a) => a !== '--upstream'), ...files], { label: 'mock-source tests' });

let failed = run.code !== 0;
if (run.leftFolders.length) {
  process.stderr.write(`left-over folders in this run's work directory: ${run.leftFolders.join(', ')}\n`);
  failed = true;
}
if (run.leftProcesses.length) {
  process.stderr.write(`processes of this run were still running (now stopped):\n${run.leftProcesses.map((row) => `  ${row.pid} ${row.command.slice(0, 200)}`).join('\n')}\n`);
  failed = true;
}
process.exit(failed ? 1 : 0);
