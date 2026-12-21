// Read-only access to upstream through a durable bare copy inside desktop/.upstream.
//
// Nothing here checks out, fetches into, or otherwise changes the clone the copy was
// made from. All reads are `git show <commit>:<path>` (or cat-file/ls-tree/log) against
// the bare copy.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { desktopRoot, isSidecar } from './fsx.mjs';
import { UPSTREAM } from '../upstream/manifest.mjs';

export const bareDirectory = join(desktopRoot, UPSTREAM.bareCopy);

const MAX = 256 * 1024 * 1024;

export function git(args, options = {}) {
  return execFileSync('git', ['--git-dir=' + bareDirectory, ...args], {
    maxBuffer: MAX,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

export function hasCommit(commit) {
  try {
    git(['cat-file', '-e', commit + '^{commit}']);
    return true;
  } catch {
    return false;
  }
}

/**
 * On exFAT macOS drops "._name" sidecars next to new files. Inside a git directory they look
 * like objects, packs and refs to git ("non-monotonic index ._pack-....idx"), so remove them.
 */
function removeSidecars(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (isSidecar(entry.name)) rmSync(path, { force: true });
    else if (entry.isDirectory()) removeSidecars(path);
  }
}

/**
 * Make sure desktop/.upstream/<name>.git exists and contains the pinned commit.
 * `source` is a path (or URL) of an existing clone; it is only read from.
 */
export function ensureBareCopy(source) {
  if (!existsSync(join(bareDirectory, 'HEAD'))) {
    if (!source) {
      throw new Error(
        'The bare copy of upstream is missing: ' + bareDirectory + '\n' +
          'Create it from an existing clone (read-only for that clone):\n' +
          '  node scripts/vendor-upstream.mjs --source <path-to-a-clone-of-' + UPSTREAM.name + '>\n' +
          'or set JFOX_UPSTREAM_SOURCE to that path.',
      );
    }
    mkdirSync(dirname(bareDirectory), { recursive: true });
    // --no-hardlinks: exFAT has none, and the copy must not share objects with the source.
    execFileSync('git', ['clone', '--bare', '--no-hardlinks', '--quiet', source, bareDirectory], { stdio: ['ignore', 'inherit', 'inherit'] });
  }
  removeSidecars(bareDirectory);
  if (!hasCommit(UPSTREAM.commit)) {
    throw new Error('The bare copy at ' + bareDirectory + ' does not contain the pinned commit ' + UPSTREAM.commit);
  }
  return bareDirectory;
}

/** Bytes of one file at one commit. Throws when the path does not exist there. */
export function showBlob(commit, path) {
  return git(['show', commit + ':' + path]);
}

export function blobExists(commit, path) {
  try {
    git(['cat-file', '-e', commit + ':' + path]);
    return true;
  } catch {
    return false;
  }
}

/** All file paths below `prefix` at `commit`. */
export function listTree(commit, prefix) {
  return git(['ls-tree', '-r', '--name-only', '-z', commit, '--', prefix])
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
}

export function commitInfo(commit) {
  const [hash, date, subject] = git(['log', '-1', '--format=%H%x00%cI%x00%s', commit]).toString('utf8').trim().split('\0');
  return { hash, date, subject };
}

export function resolveCommit(reference) {
  return git(['rev-parse', '--verify', reference + '^{commit}']).toString('utf8').trim();
}
