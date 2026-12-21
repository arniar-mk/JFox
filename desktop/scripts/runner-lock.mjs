#!/usr/bin/env node
// Writes or checks app/RUNNER.lock.json: the SHA-256 of every file of the plugin runner's
// closure (backend/apps/source-runner/{dist,node_modules,package.json} and
// backend/assets/runtime/{park_runtime.js,polyfills.js}). The desktop shell checks the
// closure against this file at every start and refuses to start on a difference.
//
//   node scripts/runner-lock.mjs --write     record the closure as it is now (run by `pnpm build:backend`)
//   node scripts/runner-lock.mjs             check it; exit 1 on any changed, missing or added file
//   node scripts/runner-lock.mjs --root <backend root> --lock <file> [--write]    another closure (used by tests)
//
// The lock is build output (like dist/): it describes the closure this machine built.
// In the packaged app it will be created by the packaging step and live inside app.asar.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { computeRunnerLock, readRunnerLock, verifyRunnerLock } from '../app/lib/runner-lock.mjs';
import { desktopRoot } from './lib/fsx.mjs';

const args = process.argv.slice(2);
const value = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const backendRoot = resolve(value('--root') ?? join(desktopRoot, 'backend'));
const lockPath = resolve(value('--lock') ?? join(desktopRoot, 'app', 'RUNNER.lock.json'));

if (!existsSync(join(backendRoot, 'apps/source-runner/dist/index.js'))) {
  console.error('no runner closure at ' + backendRoot + ' (run `pnpm build:backend` first)');
  process.exit(1);
}

if (args.includes('--write')) {
  const lock = computeRunnerLock(backendRoot);
  mkdirSync(dirname(lockPath), { recursive: true });
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  if (!args.includes('--quiet')) console.log('runner lock: ' + lock.count + ' files, ' + lock.bytes.toLocaleString('en-US') + ' bytes -> ' + lockPath);
  process.exit(0);
}

let lock;
try {
  lock = readRunnerLock(lockPath);
} catch (error) {
  console.error((error.code ?? 'ERROR') + ': ' + error.message);
  process.exit(1);
}
const verdict = verifyRunnerLock(backendRoot, lock);
for (const [label, list] of [['modified', verdict.modified], ['missing', verdict.missing], ['not in the lock', verdict.unexpected]]) {
  for (const file of list) console.error(label + ': ' + file);
}
console.log('runner lock: ' + verdict.checked + ' files checked, ' + (verdict.ok ? 'PASS' : 'FAILED'));
process.exit(verdict.ok ? 0 : 1);
