// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Why JFox cannot start, in the words of the box that says so (main.ts). A damaged file is
// named with its folder and with what the user can do about it. JFox itself never replaces
// or removes one: it may be all that is left of what was in it.
//
// This module does not import 'electron'.
import { basename, dirname } from 'node:path';
import { CoreConfigError, CoreVolumeError } from '../../packages/core/dist/index.js';
import { BackendError } from './backend.js';
import { StoreError } from './jfox/store.js';
import { SettingsError } from './settings.js';

/** Startup cannot continue. `code` is stable and safe to show; `message` says what to do. */
export class StartupError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'StartupError';
  }
}

export interface StartupPaths {
  userData: string;
  config: string;
  jfoxDatabase: string;
}

function damaged(file: string, reason: unknown, otherwise: string): string {
  return (
    'The file ' + basename(file) + ' in the folder ' + dirname(file) + ' is damaged or cannot be opened' +
    (reason instanceof Error ? ' (' + reason.message + ')' : '') +
    '. Put it back from a backup, or ' + otherwise
  );
}

/** What stopped the start, as the box says it. An error nobody expected comes back as it is. */
export function startupError(error: unknown, paths: StartupPaths): unknown {
  const as = (code: string, message: string) => new StartupError(code, message, { cause: error });
  if (error instanceof CoreVolumeError) {
    const reason = error.code === 'FILE_DAMAGED' ? error.cause : undefined;
    return as(error.code, damaged(error.file, reason, 'move the folders data and keys out of ' + paths.userData + ': JFox then starts without sources, and they have to be added again.'));
  }
  // The core names its own database, so this is the other one.
  if ((error as { code?: unknown } | undefined)?.code === 'ERR_SQLITE_ERROR') {
    return as('FILE_DAMAGED', damaged(paths.jfoxDatabase, error, 'move it out of that folder: JFox then starts with a new, empty one.'));
  }
  if (error instanceof SettingsError) return as(error.code, error.message + (error.code === 'CONFIG_INVALID' ? '. Fix or remove ' + paths.config : '') + '.');
  if (error instanceof BackendError) return as(error.code, error.message + '. Close the other program or restart the computer, then start JFox again.');
  if (error instanceof StoreError) return as(error.code, error.message + '. Use the JFox version that wrote it.');
  if (error instanceof CoreConfigError) return as(error.code, error.message);
  return error;
}
