#!/usr/bin/env node
// @ts-check
/*
 * pnpm build
 *
 * Builds the UI into apps/ui/dist. Several people run this at the same
 * moment, so it never builds in place: Vite writes into a directory of this
 * process's own, and only a finished build is moved to apps/ui/dist. A build
 * that fails leaves the previous dist as it was.
 *
 *   --check   build and throw the result away (does not touch apps/ui/dist)
 *   --release the build that ships: preview switches compiled out (vite --mode release)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uiDir = join(root, 'apps', 'ui');
const distDir = join(uiDir, 'dist');
// On the same volume as dist, so that the finished build is moved, not copied; and ignored by every tool.
const cacheDir = join(root, 'node_modules', '.cache', 'jfox-build');
const workDir = join(cacheDir, String(process.pid));
const check = process.argv.includes('--check');
const release = process.argv.includes('--release');

const remove = (/** @type {string} */ dir) =>
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

mkdirSync(cacheDir, { recursive: true });
process.on('exit', () => remove(workDir));

const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const built = spawnSync(
  process.execPath,
  [vite, 'build', '--outDir', workDir, '--emptyOutDir', ...(release ? ['--mode', 'release'] : [])],
  {
    cwd: uiDir,
    stdio: 'inherit',
  },
);
if (built.status !== 0) process.exit(built.status ?? 1);
if (!existsSync(join(workDir, 'index.html'))) {
  console.error('The build produced no index.html.');
  process.exit(1);
}

if (!check) {
  // Another build may be swapping its own result in right now: the last one to finish wins, whole.
  let moved = false;
  for (let attempt = 0; attempt < 20 && !moved; attempt++) {
    try {
      remove(distDir);
      renameSync(workDir, distDir);
      moved = true;
    } catch {
      await sleep(50 + attempt * 25);
    }
  }
  if (!moved) {
    console.error(`Could not move the build to ${distDir}.`);
    process.exit(1);
  }
  console.log(`Built ${distDir}`);
}
