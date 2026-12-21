#!/usr/bin/env node
// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// pnpm test:conformance - the UI's conformance suite (apps/ui/src/data/conformance) on
// HttpApi against the desktop backend with the mock source: the `http` world of spec M8 §8.
//
//   node scripts/electron-node.mjs app/test/conformance/run.mjs     Electron's own Node
//
// 1. Bundles apps/ui/src/data/conformance/node.ts (the cases, HttpApi and ApiError) with
//    desktop's esbuild into .tmp/conformance/node.mjs, `@jfox/<name>` resolved to the root
//    library's source (packages/<name>/src/index.ts). Nothing of the UI is loaded otherwise.
// 2. Runs http.test.mjs with node:test through tools/mock-source/src/test-run.mjs: a work
//    directory and a process group of its own, and a failure when the run leaves a mock
//    folder or a process behind. Extra arguments go to node:test.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { runTestsScoped } from '../../../tools/mock-source/src/test-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const desktop = path.dirname(appRoot);
const repoRoot = path.dirname(desktop);
const BUNDLE = path.join(desktop, '.tmp', 'conformance', 'node.mjs');

// The test starts app/dist/backend.js: a build older than its sources would test old code.
const sources = (fs.existsSync(path.join(appRoot, 'src')) ? fs.readdirSync(path.join(appRoot, 'src'), { recursive: true }) : [])
  .map(String)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.split(path.sep).some((part) => part.startsWith('.')));
const stale = sources.filter((name) => {
  const built = path.join(appRoot, 'dist', name.replace(/\.ts$/, '.js'));
  return !fs.existsSync(built) || fs.statSync(built).mtimeMs < fs.statSync(path.join(appRoot, 'src', name)).mtimeMs;
});
if (stale.length) {
  console.error('app/dist is missing or older than src (' + stale.slice(0, 5).join(', ') + '). Run `pnpm build:packages` in desktop/.');
  process.exit(1);
}
for (const required of ['app/shared/codes/index.js', 'backend/apps/source-runner/dist/index.js', 'packages/core/dist/index.js']) {
  if (!fs.existsSync(path.join(desktop, required))) {
    console.error('missing ' + required + '. Run `pnpm build:backend`, `pnpm build:shared` and `pnpm build:packages` in desktop/.');
    process.exit(1);
  }
}

/** `@jfox/<name>` is the root library's source, as every workspace of the repository resolves it. */
const rootLibraries = {
  name: 'jfox-root-libraries',
  setup(build) {
    build.onResolve({ filter: /^@jfox\/[a-z0-9-]+$/ }, (args) => ({
      path: path.join(repoRoot, 'packages', args.path.slice('@jfox/'.length), 'src', 'index.ts'),
    }));
  },
};

fs.rmSync(path.dirname(BUNDLE), { recursive: true, force: true });
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'apps', 'ui', 'src', 'data', 'conformance', 'node.ts')],
  outfile: BUNDLE,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2023',
  plugins: [rootLibraries],
  logLevel: 'warning',
});

const args = process.argv.slice(2);
const files = [path.join(here, 'http.test.mjs')];
console.log('conformance suite, http world, on ' + (process.versions.electron ? 'Electron ' + process.versions.electron + ' as Node ' + process.versions.node : 'Node ' + process.versions.node));
const run = await runTestsScoped(process.execPath, ['--test', '--test-timeout=300000', '--test-concurrency=1', ...args, ...files], {
  label: 'conformance',
  timeoutMs: 15 * 60 * 1000,
});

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
