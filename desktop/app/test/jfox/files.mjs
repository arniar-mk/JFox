// JFox file. SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';

/**
 * Removes a test's folder. Windows refuses while anything in it is still open: a file this
 * process is closing just now (so the wait must let the event loop go on, which rmSync does
 * not), or one a virus scanner is reading. It tries for about five seconds, then names what is left.
 */
export async function removeFolder(path) {
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    let left = [];
    try {
      left = readdirSync(path, { recursive: true });
    } catch {}
    error.message += '; still there: ' + (left.join(', ') || 'the folder itself');
    throw error;
  }
}
