#!/usr/bin/env node
// The UI's contract as desktop/ sees it: the declarations of apps/ui/src/data/api.ts and
// apps/ui/src/data/http/wire.ts (and every type they reach), committed under
// app/src/contract/ui/, so that a change of the UI's types shows up as a diff here.
//
//   node scripts/contract-snapshot.mjs --write    regenerate app/src/contract/ui/ (pnpm contract:snapshot)
//   node scripts/contract-snapshot.mjs --check    fail when the declarations differ (pnpm check:contract)
//   ... --ui-root <dir>                           read apps/ and packages/ from <dir> instead of the repository
//
// --check emits into .tmp/contract-check/ and compares the declaration files byte for byte, so
// a comment or a function body never fails it; a changed type does. Beside the differing files
// it prints, as a diagnostic only, the sources whose hash differs from SNAPSHOT.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { emitDeclarations, TYPESCRIPT_VERSION } from './lib/declarations.mjs';
import { desktopRoot, removeTree, toPosix, walk } from './lib/fsx.mjs';

const ENTRIES = ['apps/ui/src/data/api.ts', 'apps/ui/src/data/http/wire.ts'];
const SNAPSHOT_DIR = join(desktopRoot, 'app', 'src', 'contract', 'ui');
const SNAPSHOT_FILE = join(SNAPSHOT_DIR, 'SNAPSHOT.json');
const CHECK_DIR = join(desktopRoot, '.tmp', 'contract-check');

const args = process.argv.slice(2);
const mode = args.includes('--write') ? 'write' : args.includes('--check') ? 'check' : null;
const rootIndex = args.indexOf('--ui-root');
if (!mode || (rootIndex >= 0 && !args[rootIndex + 1])) {
  console.error('usage: node scripts/contract-snapshot.mjs --write | --check [--ui-root <dir>]');
  process.exit(2);
}
const uiRoot = rootIndex >= 0 ? resolve(args[rootIndex + 1]) : resolve(desktopRoot, '..');

const emit = (outDir) => {
  removeTree(outDir);
  try {
    return emitDeclarations({ repoRoot: uiRoot, entries: ENTRIES, outDir });
  } catch (error) {
    console.error('contract: ' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
};

const snapshotJson = (sources) =>
  JSON.stringify({ typescript: TYPESCRIPT_VERSION, sources: Object.fromEntries(sources) }, null, 2) + '\n';

if (mode === 'write') {
  const { files, sources } = emit(SNAPSHOT_DIR);
  writeFileSync(SNAPSHOT_FILE, snapshotJson(sources));
  console.log(`contract snapshot written: ${files.size} declaration files from ${toPosix(relative(desktopRoot, uiRoot)) || '.'} (typescript ${TYPESCRIPT_VERSION})`);
  process.exit(0);
}

const { files, sources } = emit(CHECK_DIR);
const committed = new Map(
  walk(SNAPSHOT_DIR)
    .filter((file) => file.endsWith('.d.ts'))
    .map((file) => [toPosix(relative(SNAPSHOT_DIR, file)), readFileSync(file, 'utf8')]),
);
const differing = [];
for (const [path, text] of files) {
  if (!committed.has(path)) differing.push('added    ' + path);
  else if (committed.get(path) !== text) differing.push('changed  ' + path);
}
for (const path of committed.keys()) if (!files.has(path)) differing.push('removed  ' + path);

if (!differing.length) {
  console.log(`contract snapshot matches: ${files.size} declaration files`);
  process.exit(0);
}

console.error('The UI contract changed: these declarations differ from app/src/contract/ui/');
for (const line of differing.sort((a, b) => (a.slice(9) < b.slice(9) ? -1 : 1))) console.error('  ' + line);
console.error('(emitted into ' + toPosix(relative(desktopRoot, CHECK_DIR)) + '/)');

// Diagnostic only: which sources changed since the snapshot was written.
let recorded = { typescript: null, sources: {} };
if (existsSync(SNAPSHOT_FILE)) {
  try {
    recorded = JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8'));
  } catch {
    console.error('SNAPSHOT.json cannot be read');
  }
}
const changedSources = [];
for (const [path, hash] of sources) if (recorded.sources?.[path] !== hash) changedSources.push(path);
for (const path of Object.keys(recorded.sources ?? {})) if (!sources.has(path)) changedSources.push(path + ' (gone)');
if (changedSources.length) {
  console.error('Sources changed since the snapshot:');
  for (const path of changedSources.sort()) console.error('  ' + path);
}
if (recorded.typescript && recorded.typescript !== TYPESCRIPT_VERSION) {
  console.error(`The snapshot was written by typescript ${recorded.typescript}; this is ${TYPESCRIPT_VERSION}.`);
}
console.error('run pnpm contract:snapshot in desktop/ and review the diff');
process.exit(1);
