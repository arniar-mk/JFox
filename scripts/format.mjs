#!/usr/bin/env node
// @ts-check
/*
 * pnpm format <path…>
 *
 * Prettier on the files and folders named, and on nothing else: several
 * people edit this tree at once, so nobody formats all of it in passing.
 * (Without a path Prettier would wait for text on standard input.)
 */
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (!args.some((arg) => !arg.startsWith('-'))) {
  console.error('Name what to format, for example: pnpm format apps/ui/src/screens/find packages/codes');
  process.exit(2);
}
const prettier = join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
const result = spawnSync(process.execPath, [prettier, '--write', ...args], { stdio: 'inherit' });
process.exit(result.status ?? 1);
