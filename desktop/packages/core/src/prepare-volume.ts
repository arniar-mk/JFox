// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Adapted from upstream's clients/web/apps/api/src/web-volume.ts (commit 5b382d3), which
// is not vendored because it imports the backup and tavern modules. What is kept is the
// order upstream prescribes for a data volume:
//
//   1. load (or, on a fresh volume, create) the volume key, which lives OUTSIDE the data
//      directory, and check it against the volume's marker file;
//   2. refuse to start when the database is gone but other data of the volume is still there;
//   3. open the database once, migrate sealed columns and the per-source private files;
//   4. close it again and hand the key to the caller.
//
// Added: a private file that cannot be read is set aside first, where upstream would
// refuse the whole volume. Dropped: importing a backup file at start, and the
// command-line entry.
import { mkdir, opendir, readdir, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { loadVolumeKey, migrateDatabase, migrateHostFiles, type VolumeKey } from '@hentai-park/api/data-key';
import { AppDatabase } from '@hentai-park/api/database';

/** Upstream's error names for a volume that cannot be opened. They are the `message` of the error upstream throws. */
export const VOLUME_ERROR_CODES = [
  'WEB_DATA_KEY_REQUIRED',
  'WEB_DATA_KEY_INVALID',
  'WEB_DATA_KEY_MISMATCH',
  'WEB_DATA_KEY_MARKER_MISSING',
  'WEB_DATA_KEY_MIGRATION_BUSY',
  'WEB_DATA_KEY_FORMAT',
  'missing_web_database',
] as const;
export type VolumeErrorCode = (typeof VOLUME_ERROR_CODES)[number];

async function containsData(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) return info.size > 0;
    const directory = await opendir(path);
    try {
      return (await directory.read()) !== null;
    } finally {
      await directory.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** private/<source>.json: one source's cookies and settings. Without the file that source starts afresh. */
async function setAsideUnreadable(directory: string, key: VolumeKey): Promise<void> {
  const names = await readdir(directory).catch(() => []);
  for (const name of names.filter((one) => /^[\w-]+\.json$/.test(one))) {
    const file = join(directory, name);
    const text = await readFile(file, 'utf8');
    try {
      const state = JSON.parse(text.startsWith('hp1:') ? key.open('host:' + name.slice(0, -5), text) : text);
      if (state.cookies) continue;
    } catch {}
    await rename(file, file + '.damaged');
  }
}

/**
 * Prepares the upstream data volume and returns its key.
 *
 * @param root      the data directory (<userData>/data)
 * @param file      the database file (<root>/web.sqlite)
 * @param downloads upstream's download directory; JFox never creates it, but the key must not live inside it either
 * @param keyDirectory where the 32-byte key file is kept; must be outside `root`
 *
 * The key directory reaches upstream's data-key.ts through the environment variable it
 * reads (WEB_DATA_KEY_DIR). WEB_DATA_KEY_FILE would take precedence over it, so it is
 * removed: the location of the key is decided here and not by the user's shell.
 */
export async function prepareVolume(root: string, file: string, downloads: string, keyDirectory: string): Promise<VolumeKey> {
  delete process.env.WEB_DATA_KEY_FILE;
  process.env.WEB_DATA_KEY_DIR = keyDirectory;
  const { key, initialize, finish } = await loadVolumeKey(root, downloads, file, true);
  if (!(await containsData(file))) {
    // Same list as upstream. Several of these never exist in JFox; a volume that has any
    // of them but no database was damaged or half-copied, and its sealed data must not
    // be bound to a new, empty database.
    const assets = [
      downloads,
      ...[
        'game-state',
        'tavern-private',
        'plugins',
        'private',
        'automatic-backups',
        'plugin-management',
        'instance.key',
        'source-registry.json',
        'source-installations.json',
      ].map((name) => join(root, name)),
      file + '-wal',
      file + '-shm',
      file + '-journal',
    ];
    for (const path of assets) {
      if (await containsData(path)) throw new Error('missing_web_database');
    }
  }
  await mkdir(root, { recursive: true });
  await initialize?.();
  const database = new AppDatabase(file);
  try {
    await migrateDatabase(database.db, root, key);
    await setAsideUnreadable(join(root, 'private'), key);
    await migrateHostFiles(root, key);
    if (finish) {
      // A database from before sealing: reclaim the pages that held plaintext, then replace the marker.
      database.db.exec('VACUUM');
      if (database.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy !== 0) throw new Error('WEB_DATA_KEY_MIGRATION_BUSY');
      await finish();
    }
  } finally {
    database.close();
  }
  return key;
}
