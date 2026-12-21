// The types snapshot check (scripts/contract-snapshot.mjs --check) on a copy of the UI's
// contract: it passes on the copy as it is and after edits that change no declaration (a
// comment, a function body), and fails, naming the declaration, on a changed field type,
// on a changed method of the Api interface and on a new member of the wire types.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { copyTree, desktopRoot } from '../scripts/lib/fsx.mjs';

const repoRoot = join(desktopRoot, '..');
const script = join(desktopRoot, 'scripts', 'contract-snapshot.mjs');
let root;

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'jfox-contract-')));
  copyTree(join(repoRoot, 'apps', 'ui', 'src', 'data'), join(root, 'apps', 'ui', 'src', 'data'));
  copyTree(join(repoRoot, 'packages', 'subtitle-core', 'src'), join(root, 'packages', 'subtitle-core', 'src'));
});

after(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const check = () => spawnSync(process.execPath, [script, '--check', '--ui-root', root], { encoding: 'utf8' });

/** Replaces `from` (which must be there exactly once) in a file of the copy; returns the undo. */
function edit(path, from, to) {
  const file = join(root, path);
  const text = readFileSync(file, 'utf8');
  assert.equal(text.split(from).length, 2, `${path} holds "${from}" once`);
  writeFileSync(file, text.replace(from, to));
  return () => writeFileSync(file, text);
}

test('passes on a copy of the contract', () => {
  const result = check();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /contract snapshot matches/);
});

test('still passes after a comment and a function body change', () => {
  const undo = [
    edit('apps/ui/src/data/api.ts', 'Every rejection from an `Api` method is an `ApiError`.', 'Rejections are ApiErrors.'),
    edit('apps/ui/src/data/types/titles.ts', '`${ref.titleId}#${ref.episodeId}`', '`${ref.titleId}/${ref.episodeId}`'),
  ];
  try {
    const result = check();
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    undo.forEach((restore) => restore());
  }
});

test('fails on a changed field type, naming the declaration and the source', () => {
  const undo = edit('apps/ui/src/data/types/system.ts', 'readonly version: string | null;', 'readonly version: number | null;');
  try {
    const result = check();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /changed {2}apps\/ui\/src\/data\/types\/system\.d\.ts/);
    assert.match(result.stderr, /Sources changed since the snapshot:\n {2}apps\/ui\/src\/data\/types\/system\.ts/);
    assert.match(result.stderr, /run pnpm contract:snapshot in desktop\/ and review the diff/);
  } finally {
    undo();
  }
});

test('fails on a changed method of the Api interface', () => {
  const undo = edit('apps/ui/src/data/api.ts', '  getStreams(ref: PlayableRef): Promise<Stream[]>;', '  getStreams(ref: PlayableRef, quality?: string): Promise<Stream[]>;');
  try {
    const result = check();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /changed {2}apps\/ui\/src\/data\/api\.d\.ts/);
    assert.match(result.stderr, /Sources changed since the snapshot:\n {2}apps\/ui\/src\/data\/api\.ts/);
  } finally {
    undo();
  }
});

test('fails on a new member of the wire types', () => {
  const undo = edit(
    'apps/ui/src/data/http/wire.ts',
    "  readonly backend: 'jfox';\n",
    "  readonly backend: 'jfox';\n  readonly build: string;\n",
  );
  try {
    const result = check();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /changed {2}apps\/ui\/src\/data\/http\/wire\.d\.ts/);
  } finally {
    undo();
  }
});
