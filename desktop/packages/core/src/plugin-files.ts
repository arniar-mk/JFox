// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Upstream's registry and installation journal refuse to load when the file of any plugin
// they name is missing or altered: an installed one, an earlier version, one of a source
// removed long ago. Before they load, every reference to such a file is turned to a
// stand-in, a script that registers nothing. The source stays listed and fails every call
// until it is installed again; nothing of an altered file runs.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, type SourceRegistry } from '@hentai-park/source-host';
import type { CorePaths } from './config.js';

const STAND_IN = '// JFox: the file of this source is missing or damaged. Install the source again.\n';
const STAND_IN_SHA256 = sha256(STAND_IN);
const STAND_IN_FILE = STAND_IN_SHA256 + '.js';

/** How registry and journal name a plugin's file, which is called after its checksum. */
interface Reference {
  packagePath: string;
  sha256?: string;
  /** The file the stand-in is there for; it is used again once it is back. */
  lost?: string;
}

/** Turns the references in registry and journal to the stand-in, or back to a file that is there again. */
export async function standInForLostFiles(paths: CorePaths): Promise<void> {
  // An altered file is set aside, since installing the source again needs its name.
  const intact = async (name: string): Promise<boolean> => {
    const file = join(paths.plugins, name);
    try {
      if (sha256(await readFile(file)) + '.js' === name) return true;
      await rename(file, file + '.damaged');
    } catch {}
    return false;
  };

  const settle = async (value: unknown): Promise<void> => {
    if (!value || typeof value !== 'object') return;
    const item = value as Partial<Reference> & { next?: Reference };
    if (typeof item.packagePath !== 'string') {
      for (const part of Object.values(item)) await settle(part);
      // A line of the journal repeats the checksum of what it installed.
      if (item.next?.sha256) item.sha256 = item.next.sha256;
      return;
    }
    const name = (item.lost ?? item.packagePath).split(/[\\/]/).at(-1)!;
    if (!(await intact(name))) {
      Object.assign(item, { packagePath: STAND_IN_FILE, sha256: STAND_IN_SHA256, lost: name });
      if (!(await intact(STAND_IN_FILE))) await writeFile(join(paths.plugins, STAND_IN_FILE), STAND_IN);
    } else if (item.lost) {
      Object.assign(item, { packagePath: name, sha256: name.slice(0, -3), lost: undefined });
    }
  };

  for (const file of [paths.registry, paths.journal]) {
    let state: unknown;
    try {
      state = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      // Missing, as on the first start, or unreadable: for upstream's own reading to say.
      continue;
    }
    const before = JSON.stringify(state);
    await settle(state);
    const after = JSON.stringify(state);
    if (after === before) continue;
    await writeFile(file + '.tmp', after, { flush: true });
    await rename(file + '.tmp', file);
  }
}

/** The installed sources that have only the stand-in. */
export function sourcesWithoutFile(registry: SourceRegistry): string[] {
  return registry
    .list()
    .filter((record) => record.sha256 === STAND_IN_SHA256)
    .map((record) => record.source);
}
