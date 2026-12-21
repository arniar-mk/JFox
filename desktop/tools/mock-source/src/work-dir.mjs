// Where the kit puts throw-away files, and the removal of folders whose process is gone.
//
// Every mock writes its CA certificate into a folder of its own, `run-<pid>-<id>`, inside
// the work directory, and removes it on close(). A process that is killed cannot do that.
// Such a folder names a process that no longer exists, so the next mock removes it.
//
// A test runner gives each run a work directory of its own through $JFOX_MOCK_WORK_DIR
// (see test-run.mjs), so that its "nothing left behind" check sees only its own folders
// and never those of another mock running on the same machine.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** $JFOX_MOCK_WORK_DIR when it is set, else `<kit>/.work`. Read at each call. */
export function defaultWorkDir() {
  const fromRun = process.env.JFOX_MOCK_WORK_DIR;
  return fromRun ? path.resolve(fromRun) : path.join(KIT_ROOT, '.work');
}

/** True while a process with this pid exists (also when it belongs to another user). */
export function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Removes the entries `<prefix>-<pid>` and `<prefix>-<pid>-<anything>` of `directory`
 * whose process no longer exists. Entries of living processes, and every other name, stay.
 * Returns the names removed.
 */
export function removeStaleFolders(directory, prefix) {
  if (!fs.existsSync(directory)) return [];
  const pattern = new RegExp(`^${prefix}-(\\d+)(?:-|$)`);
  const removed = [];
  for (const name of fs.readdirSync(directory)) {
    const match = pattern.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid === process.pid || processExists(pid)) continue;
    fs.rmSync(path.join(directory, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
