#!/usr/bin/env node
// Runs every check of the owner probe, in order. Nothing here contacts a real site.
//   1. unit tests (plain Node)            2. static rule check
//   3. end-to-end in Electron against the local page server, twice (first start, restart)
//   4. the real launcher: start, ready, stop

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const unit = fs
  .readdirSync(path.join(root, 'test', 'unit'))
  .filter((name) => name.endsWith('.test.mjs') && !name.startsWith('._'))
  .map((name) => path.join('test', 'unit', name));

const steps = [
  ['unit tests', ['--test', ...unit]],
  ['rule check', ['scripts/check-rules.mjs']],
  ['end-to-end', ['test/e2e/run.mjs']],
  ['launch smoke', ['test/e2e/launch-smoke.mjs']],
];

let failed = 0;
for (const [name, args] of steps) {
  console.log(`\n########## ${name} ##########`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    failed += 1;
    console.error(`${name}: FAILED`);
  }
}
console.log(failed ? `\n${failed} step(s) failed` : '\nall steps passed');
process.exit(failed ? 1 : 0);
