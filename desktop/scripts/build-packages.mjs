#!/usr/bin/env node
// Builds JFox's own TypeScript packages (desktop/packages/*, desktop/apps/*, desktop/app) with tsc:
// src/ -> dist/, with declarations. The vendored backend has its own build
// (scripts/build-backend.mjs) and must be built first, because these packages import it
// by package name (@hentai-park/...) and are type-checked against its declarations.
//
//   node scripts/build-packages.mjs                    every package that has a tsconfig.json
//   node scripts/build-packages.mjs packages/core      only the named ones
//   node scripts/build-packages.mjs --types-only       typecheck, write nothing
//
// Nothing is linked: other code imports a package by relative path to its dist/
// (this volume is exFAT; see README.md, "This volume has no links").
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { desktopRoot, isSidecar, removeTree } from './lib/fsx.mjs';

const args = process.argv.slice(2);
const typesOnly = args.includes('--types-only');
const quiet = args.includes('--quiet');
const named = args.filter((value) => !value.startsWith('--'));
const log = (...values) => {
  if (!quiet) console.log(...values);
};

function discover() {
  const found = [];
  for (const group of ['packages', 'apps']) {
    const directory = join(desktopRoot, group);
    if (!existsSync(directory)) continue;
    for (const name of readdirSync(directory).sort()) {
      if (isSidecar(name) || name.startsWith('.')) continue;
      if (existsSync(join(directory, name, 'tsconfig.json'))) found.push(group + '/' + name);
    }
  }
  // The Electron shell is one package of its own, desktop/app.
  if (existsSync(join(desktopRoot, 'app', 'tsconfig.json'))) found.push('app');
  return found;
}

const projects = named.length ? named.map((value) => value.replace(/[\\/]+$/, '')) : discover();
if (!projects.length) {
  log('no JFox package with a tsconfig.json');
  process.exit(0);
}
if (!existsSync(join(desktopRoot, 'node_modules/@hentai-park/api/index.d.ts')) || !existsSync(join(desktopRoot, 'backend/apps/api/dist/index.d.ts'))) {
  console.error('the vendored backend is not built; run `pnpm build:backend` first');
  process.exit(1);
}

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const started = Date.now();
for (const project of projects) {
  const directory = join(desktopRoot, project);
  if (!existsSync(join(directory, 'tsconfig.json'))) {
    console.error(project + ' has no tsconfig.json');
    process.exit(1);
  }
  log((typesOnly ? 'typecheck ' : 'build ') + project);
  if (!typesOnly) removeTree(join(directory, 'dist'));
  const result = spawnSync(process.execPath, [tsc, '-p', join(directory, 'tsconfig.json'), '--pretty', 'false', ...(typesOnly ? ['--noEmit'] : [])], {
    cwd: desktopRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
log((typesOnly ? 'typecheck' : 'build') + ' PASS (' + projects.length + ' package' + (projects.length === 1 ? '' : 's') + ', ' + ((Date.now() - started) / 1000).toFixed(1) + ' s)');
