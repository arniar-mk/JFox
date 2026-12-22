#!/usr/bin/env node
// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// pnpm build:shared - the repository's own libraries the backend uses, built for Node
// (spec M8 7.4): @jfox/codes (catalogue codes as title identity), @jfox/names (which
// spellings are one name) and @jfox/subtitle-core (text folding for search). The UI imports
// the same sources, so a code or a name is the same one in the window and in the backend.
//
// For each library, into desktop/app/shared/<name>/ (git-ignored, staged into app.asar at
// jfox/app/shared/ by build-release.mjs):
//   index.js          packages/<name>/src/index.ts bundled by desktop's esbuild (ESM,
//                     platform neutral, ES2023); the backend imports it by relative path
//   index.js.sha256   its SHA-256: a new @jfox/codes bundle re-keys the title index
//   index.d.ts        re-exports the declarations in types/ (scripts/lib/declarations.mjs)
//
// Deterministic: the same sources give the same bytes.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { emitDeclarations } from './lib/declarations.mjs';
import { desktopRoot, removeTree } from './lib/fsx.mjs';

export const SHARED_LIBS = ['codes', 'names', 'subtitle-core'];
export const sharedRoot = join(desktopRoot, 'app', 'shared');
const repositoryRoot = dirname(desktopRoot);

export async function buildSharedLibs({ quiet = false } = {}) {
  removeTree(sharedRoot);
  for (const name of SHARED_LIBS) {
    const entry = 'packages/' + name + '/src/index.ts';
    const outDir = join(sharedRoot, name);
    const result = await build({
      entryPoints: [join(repositoryRoot, entry)],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2023',
      write: false,
      legalComments: 'none',
      logLevel: 'error',
      outfile: join(outDir, 'index.js'),
    });
    const bundle = result.outputFiles.find((file) => file.path.endsWith('index.js'));
    if (!bundle) throw new Error('esbuild produced no bundle for ' + entry);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'index.js'), bundle.contents);
    const digest = createHash('sha256').update(bundle.contents).digest('hex');
    writeFileSync(join(outDir, 'index.js.sha256'), digest + '\n');
    emitDeclarations({ repoRoot: repositoryRoot, entries: [entry], outDir: join(outDir, 'types') });
    writeFileSync(join(outDir, 'index.d.ts'), "export * from './types/packages/" + name + "/src/index.js';\n");
    if (!quiet) console.log('shared ' + name + ': ' + bundle.contents.length + ' bytes, sha256 ' + digest.slice(0, 16));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSharedLibs({ quiet: process.argv.includes('--quiet') });
}
