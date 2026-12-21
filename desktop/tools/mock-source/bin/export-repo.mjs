#!/usr/bin/env node
// Writes the mock repository (index.json, index.stage2.json, index.stage3.json,
// other/index.json and every plugin script, byte for byte as the mock serves them) to a
// directory, so that the scripts can be given to upstream's runner for manifest inspection.
//   node bin/export-repo.mjs [directory]      default: .work/repo-export
import path from 'node:path';
import { exportRepository, PACKAGE_ROOT } from '../src/index.mjs';

const outDir = path.resolve(process.argv[2] ?? path.join(PACKAGE_ROOT, '.work', 'repo-export'));
const repository = exportRepository(path.join(PACKAGE_ROOT, 'plugins'), outDir);
process.stdout.write(`${outDir}\n`);
for (const plugin of repository.files.values()) {
  process.stdout.write(`  plugins/${plugin.file}  ${plugin.key}@${plugin.version}  minAppVersion ${plugin.minAppVersion}  sha256 ${plugin.sha256}\n`);
}
