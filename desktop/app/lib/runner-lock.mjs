// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// RUNNER.lock.json: the SHA-256 of every file of the runner closure.
//
// The runner closure is everything the sandboxed plugin process loads from disk: the
// vendored source-runner, its node_modules (two vendored packages, QuickJS and its WASM
// files) and the plugin SDK with its polyfills. Plugins run inside it, so a changed file
// there changes what every plugin is allowed to do. The shell checks the closure against
// this lock at startup, before the first runner process is started, and refuses to start
// on any difference: a changed, missing or added file.
//
// What it is and is not: it detects modified shipped files. It is not a boundary against
// another process of the same user, which can change the lock as easily as the files
// (in the packaged app the lock lives inside app.asar, covered by ASAR integrity; that
// is milestone M11).
//
// Plain JavaScript on purpose: the build script that writes the lock
// (scripts/runner-lock.mjs) and the shell that checks it share this one implementation,
// and the build script must work before any TypeScript of the shell is compiled.
// It imports nothing but Node's own modules.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const RUNNER_LOCK_VERSION = 1;

/** Directories and files of the closure, relative to the backend root, in upstream's shape. */
export const RUNNER_CLOSURE_ROOTS = Object.freeze([
  'apps/source-runner/dist',
  'apps/source-runner/node_modules',
  'apps/source-runner/package.json',
  'assets/runtime/park_runtime.js',
  'assets/runtime/polyfills.js',
]);

/** AppleDouble sidecars (exFAT, macOS) and Finder files are never content and never hashed. */
const isSidecar = (name) => name.startsWith('._') || name === '.DS_Store';

/**
 * Every file of the closure as a sorted list of paths relative to `backendRoot`, with
 * forward slashes. A symbolic link anywhere in the closure is an error: the closure is
 * shipped as real files, and a link would let the checked path and the loaded file differ.
 */
export function runnerClosureFiles(backendRoot) {
  const found = [];
  const visit = (relative) => {
    const absolute = join(backendRoot, ...relative.split('/'));
    const info = lstatSync(absolute, { throwIfNoEntry: false });
    if (!info) return;
    if (info.isSymbolicLink()) throw Object.assign(new Error('symbolic link in the runner closure: ' + relative), { code: 'RUNNER_LOCK_LINK' });
    if (info.isDirectory()) {
      for (const name of readdirSync(absolute).sort()) {
        if (!isSidecar(name)) visit(relative + '/' + name);
      }
    } else if (info.isFile()) {
      found.push(relative);
    }
  };
  for (const root of RUNNER_CLOSURE_ROOTS) visit(root);
  return found.sort();
}

const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The lock for the closure as it is on disk now. */
export function computeRunnerLock(backendRoot) {
  const files = {};
  let bytes = 0;
  for (const relative of runnerClosureFiles(backendRoot)) {
    const absolute = join(backendRoot, ...relative.split('/'));
    files[relative] = sha256File(absolute);
    bytes += lstatSync(absolute).size;
  }
  return { version: RUNNER_LOCK_VERSION, algorithm: 'sha256', count: Object.keys(files).length, bytes, files };
}

/** Reads and shape-checks a lock file. Throws with code RUNNER_LOCK_MISSING or RUNNER_LOCK_INVALID. */
export function readRunnerLock(lockPath) {
  if (!existsSync(lockPath)) throw Object.assign(new Error('RUNNER.lock.json is missing: ' + lockPath), { code: 'RUNNER_LOCK_MISSING' });
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch (error) {
    throw Object.assign(new Error('RUNNER.lock.json is not JSON'), { code: 'RUNNER_LOCK_INVALID', cause: error });
  }
  const valid =
    lock && lock.version === RUNNER_LOCK_VERSION && lock.algorithm === 'sha256' && lock.files && typeof lock.files === 'object' && !Array.isArray(lock.files) &&
    Object.entries(lock.files).every(([name, digest]) => typeof name === 'string' && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest));
  if (!valid || Object.keys(lock.files).length === 0) throw Object.assign(new Error('RUNNER.lock.json has an unknown shape'), { code: 'RUNNER_LOCK_INVALID' });
  return lock;
}

/**
 * Compares the closure on disk with a lock.
 * `modified`: hash differs. `missing`: listed but not on disk. `unexpected`: on disk but not listed.
 */
export function verifyRunnerLock(backendRoot, lock) {
  const modified = [];
  const missing = [];
  const onDisk = new Set(runnerClosureFiles(backendRoot));
  for (const [relative, digest] of Object.entries(lock.files)) {
    if (!onDisk.has(relative)) missing.push(relative);
    else if (sha256File(join(backendRoot, ...relative.split('/'))) !== digest) modified.push(relative);
  }
  const unexpected = [...onDisk].filter((relative) => !Object.hasOwn(lock.files, relative));
  return { ok: modified.length + missing.length + unexpected.length === 0, checked: Object.keys(lock.files).length, modified, missing, unexpected };
}
