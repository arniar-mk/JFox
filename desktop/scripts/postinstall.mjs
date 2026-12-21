#!/usr/bin/env node
// Runs after `pnpm install` in desktop/.
//  1. Electron 45 no longer downloads its binary at install time; fetch it now with
//     Electron's own installer (checksum-verified) so that scripts can start it without a
//     first-use download. Its download cache is desktop/.tmp/electron-cache, not the
//     user's cache directory (the home disk has little space; nothing is written outside
//     desktop/).
//  2. Re-create the package links in node_modules/@hentai-park, in case the package
//     manager cleaned them away.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { desktopRoot } from './lib/fsx.mjs';

const electron = join(desktopRoot, 'node_modules/electron');
if (existsSync(join(electron, 'install.js')) && !existsSync(join(electron, 'path.txt')) && process.env.JFOX_SKIP_ELECTRON_DOWNLOAD !== '1') {
  console.log('postinstall: fetching the Electron binary');
  const cache = join(desktopRoot, '.tmp', 'electron-cache');
  // @electron/get reads electron_config_cache; ELECTRON_CACHE is honoured by electron-builder later (M11).
  const env = { ...process.env, electron_config_cache: cache, ELECTRON_CACHE: cache };
  const result = spawnSync(process.execPath, [join(electron, 'install.js')], { stdio: 'inherit', env });
  if (result.status !== 0) console.warn('postinstall: Electron binary not installed; run `node node_modules/electron/install.js` later');
}
const link = spawnSync(process.execPath, [join(desktopRoot, 'scripts/build-backend.mjs'), '--link-only', '--quiet'], { stdio: 'inherit' });
process.exit(link.status ?? 1);
