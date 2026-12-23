// The patch engine fails loudly when upstream moves; the ten patches are well-formed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../scripts/lib/fsx.mjs';
import { FILES } from '../scripts/upstream/manifest.mjs';
import { PATCHES, applyPatch } from '../scripts/upstream/patches.mjs';

const patch = (edits) => ({ id: 'PX', file: 'x.ts', edits });

test('a find edit replaces a single occurrence', () => {
  assert.equal(applyPatch(patch([{ find: 'b', replace: 'B' }]), 'abc', sha256), 'aBc');
});

test('a find edit refuses a missing anchor', () => {
  assert.throws(() => applyPatch(patch([{ find: 'z', replace: 'Z' }]), 'abc', sha256), /found 0 times/);
});

test('a find edit refuses an ambiguous anchor', () => {
  assert.throws(() => applyPatch(patch([{ find: 'a', replace: 'Z' }]), 'aba', sha256), /found 2 times/);
});

test('a range edit replaces the span when its hash is the pinned one', () => {
  const text = 'keep\nstart\nremoved\nend\nkeep\n';
  const span = 'start\nremoved\nend\n';
  const result = applyPatch(patch([{ from: 'start\n', through: 'end\n', replace: 'new\n', removedSha256: sha256(span) }]), text, sha256);
  assert.equal(result, 'keep\nnew\nkeep\n');
});

test('a range edit refuses a span whose content changed', () => {
  const pinned = sha256('start\nremoved\nend\n');
  assert.throws(
    () => applyPatch(patch([{ from: 'start\n', through: 'end\n', replace: '', removedSha256: pinned }]), 'start\nCHANGED\nend\n', sha256),
    /changed upstream/,
  );
});

test('a range edit refuses a missing end anchor', () => {
  assert.throws(() => applyPatch(patch([{ from: 'start\n', through: 'end\n', replace: '', removedSha256: 'x' }]), 'start\nmiddle\n', sha256), /end anchor not found/);
});

test('there are exactly ten patches, P1 to P10, each used by one manifest entry', () => {
  assert.deepEqual(PATCHES.map((item) => item.id), ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10']);
  for (const item of PATCHES) {
    assert.ok(item.title && item.why && item.file && item.edits.length, item.id + ' is complete');
    const users = FILES.filter((file) => file.patch === item.id);
    assert.equal(users.length, 1, item.id + ' is referenced once');
    assert.equal(users[0].upstream, item.file);
    assert.equal(users[0].status, 'patched');
    for (const edit of item.edits) {
      if ('from' in edit) assert.match(edit.removedSha256, /^[0-9a-f]{64}$/, item.id + ' pins the span it replaces');
    }
  }
});

test("P8 and P9 do not write an address of upstream's official index into this repository", () => {
  // The removed lines are identified by their boundaries and hashes only.
  const text = JSON.stringify(PATCHES.filter((item) => ['P8', 'P9'].includes(item.id)));
  assert.doesNotMatch(text, /githubusercontent|https?:\/\/[a-z]/i);
});
