import { beforeAll, describe, expect, it } from 'vitest';
import {
  checkIndex,
  isSubtitleIndex,
  toHex,
  utf8Encode,
  verifyIndex,
  type IndexEntry,
  type KeyStatement,
  type SubtitleIndex,
} from '../src/index';
import { MAX_ISSUES } from '../src/document';
import { DAY, HOUR, NOW, createKey, createRandom, crypto, flipBit, iso, json, signFile, type TestKey } from './helpers';

const hash = (digit: string) => digit.repeat(64);

const entry = (id: string, extra: Partial<IndexEntry> = {}): IndexEntry => ({
  id,
  kind: 'live-action',
  revision: 1,
  sha256: hash('a'),
  size: 61_234,
  languages: ['zh', 'ja'],
  status: 'active',
  ...extra,
});

const valid: SubtitleIndex = {
  type: 'jfox.subtitle-index',
  schema: 1,
  version: 42,
  issued: iso(NOW - HOUR),
  expires: iso(NOW + 14 * DAY),
  entries: [
    entry('JFX-204', { revision: 3 }),
    entry('JFX-188', { sha256: hash('b') }),
    entry('JFX-199', { sha256: hash('c'), status: 'withdrawn', supersededBy: 'JFX-231' }),
    entry('JFX-231', { sha256: hash('d') }),
    entry('ani-yoru-no-eki/e03', { kind: 'animation', sha256: hash('e'), languages: ['zh', 'ja', 'en'] }),
  ],
};

const paths = (input: unknown) => checkIndex(input).map((issue) => issue.path);
const withEntry = (extra: Record<string, unknown>) => ({ ...valid, entries: [{ ...entry('JFX-204'), ...extra }] });

describe('checkIndex', () => {
  it('accepts a valid index', () => {
    expect(checkIndex(valid)).toEqual([]);
    expect(isSubtitleIndex({ ...valid, entries: [] })).toBe(true);
    expect(isSubtitleIndex({ ...valid, shards: null })).toBe(true);
  });

  it('rejects values that are not objects', () => {
    expect(checkIndex(null)).toEqual([{ path: '', message: 'not an object' }]);
    expect(isSubtitleIndex([])).toBe(false);
    expect(isSubtitleIndex(JSON.stringify(valid))).toBe(false);
  });

  it('points at every broken field of the document', () => {
    expect(paths({ ...valid, type: 'jfox.subtitle-keys' })).toEqual(['type']);
    expect(paths({ ...valid, schema: 2 })).toEqual(['schema']);
    expect(paths({ ...valid, version: 0 })).toEqual(['version']);
    expect(paths({ ...valid, version: -1 })).toEqual(['version']);
    expect(paths({ ...valid, version: 42.5 })).toEqual(['version']);
    expect(paths({ ...valid, version: '42' })).toEqual(['version']);
    expect(paths({ ...valid, issued: '2026-12-14' })).toEqual(['issued']);
    expect(paths({ ...valid, expires: null })).toEqual(['expires']);
    expect(paths({ ...valid, expires: iso(NOW - DAY) })).toEqual(['expires']);
    expect(paths({ ...valid, entries: {} })).toEqual(['entries']);
    expect(paths({})).toEqual(['type', 'schema', 'version', 'issued', 'expires', 'entries']);
  });

  it('points at every broken field of an entry', () => {
    expect(paths(withEntry({ id: '' }))).toEqual(['entries[0].id']);
    expect(paths(withEntry({ id: 204 }))).toEqual(['entries[0].id']);
    expect(paths(withEntry({ id: 'x'.repeat(257) }))).toEqual(['entries[0].id']);
    expect(paths(withEntry({ id: 'JFX-204\n' }))).toEqual(['entries[0].id']);
    expect(paths(withEntry({ id: 'JFX\u0000204' }))).toEqual(['entries[0].id']);
    expect(paths(withEntry({ kind: '' }))).toEqual(['entries[0].kind']);
    expect(paths(withEntry({ kind: null }))).toEqual(['entries[0].kind']);
    expect(paths(withEntry({ revision: -1 }))).toEqual(['entries[0].revision']);
    expect(paths(withEntry({ revision: 1.5 }))).toEqual(['entries[0].revision']);
    expect(paths(withEntry({ sha256: hash('A') }))).toEqual(['entries[0].sha256']);
    expect(paths(withEntry({ sha256: 'a'.repeat(63) }))).toEqual(['entries[0].sha256']);
    expect(paths(withEntry({ sha256: 'a'.repeat(64) + '\n' }))).toEqual(['entries[0].sha256']);
    expect(paths(withEntry({ size: 0 }))).toEqual(['entries[0].size']);
    expect(paths(withEntry({ size: '61234' }))).toEqual(['entries[0].size']);
    expect(paths(withEntry({ size: 2 ** 53 }))).toEqual(['entries[0].size']);
    expect(paths(withEntry({ languages: 'zh' }))).toEqual(['entries[0].languages']);
    expect(paths(withEntry({ languages: ['zh', ''] }))).toEqual(['entries[0].languages']);
    // A record that says 中文 twice would reach the interface as it is.
    expect(paths(withEntry({ languages: ['zh', 'ja', 'zh'] }))).toEqual(['entries[0].languages']);
    expect(paths(withEntry({ status: 'deleted' }))).toEqual(['entries[0].status']);
    expect(paths(withEntry({ status: undefined }))).toEqual(['entries[0].status']);
    expect(paths({ ...valid, entries: [null, 'JFX-204'] })).toEqual(['entries[0]', 'entries[1]']);
    expect(paths({ ...valid, entries: [{}] })).toEqual(
      ['id', 'kind', 'revision', 'sha256', 'size', 'languages', 'status'].map((field) => `entries[0].${field}`),
    );
  });

  it('accepts what a later publisher may add', () => {
    expect(paths(withEntry({ kind: 'documentary' }))).toEqual([]);
    expect(paths(withEntry({ unit: { titleId: 'JFX-204', episodeId: null }, note: 1 }))).toEqual([]);
    expect(paths({ ...valid, generator: 'pipeline 7' })).toEqual([]);
    expect(paths(withEntry({ languages: [] }))).toEqual([]);
    expect(paths(withEntry({ revision: 0 }))).toEqual([]);
    expect(paths(withEntry({ id: '夜之车站 第 3 集' }))).toEqual([]);
  });

  it('wants every id once', () => {
    expect(paths({ ...valid, entries: [entry('JFX-204'), entry('JFX-188'), entry('JFX-204')] })).toEqual([
      'entries[2].id',
    ]);
  });

  it('wants a successor to be another entry of the same index', () => {
    const superseded = (supersededBy: unknown, others: IndexEntry[] = []) => ({
      ...valid,
      entries: [{ ...entry('JFX-199', { status: 'withdrawn' }), supersededBy }, ...others],
    });
    expect(paths(superseded('JFX-231', [entry('JFX-231')]))).toEqual([]);
    expect(paths(superseded(null))).toEqual([]);
    expect(paths(superseded(undefined))).toEqual([]);
    expect(paths(superseded('JFX-231'))).toEqual(['entries[0].supersededBy']);
    expect(paths(superseded('JFX-199'))).toEqual(['entries[0].supersededBy']);
    expect(paths(superseded(''))).toEqual(['entries[0].supersededBy']);
    expect(paths(superseded(231))).toEqual(['entries[0].supersededBy']);
  });

  describe('with shards', () => {
    const shards = { size: 100_000, files: [hash('1'), hash('2')] };
    const sharded = (extra: Record<string, unknown>, layout: unknown = shards) => ({
      ...valid,
      shards: layout,
      entries: [{ ...entry('JFX-204', { size: 60_000 }), shard: [1, 40_000], ...extra }],
    });

    it('accepts entries that lie inside a listed shard', () => {
      expect(paths(sharded({}))).toEqual([]);
      expect(paths(sharded({ shard: [0, 0] }))).toEqual([]);
      // A tombstone has no bytes to place.
      expect(paths(sharded({ status: 'withdrawn', shard: undefined }))).toEqual([]);
    });

    it('checks the layout', () => {
      expect(paths(sharded({}, { size: 0, files: [hash('1'), hash('2')] }))).toContain('shards.size');
      expect(paths(sharded({}, { size: 100_000, files: [] }))).toContain('shards.files');
      expect(paths(sharded({}, { size: 100_000, files: [hash('1'), 'x'] }))).toEqual(['shards.files[1]']);
      expect(paths(sharded({}, 'none'))).toContain('shards');
    });

    it('checks where an entry lies', () => {
      expect(paths(sharded({ shard: undefined }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [2, 0] }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [1, 40_001] }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [1, -1] }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [1] }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [1, 0, 0] }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: { file: 1, offset: 0 } }))).toEqual(['entries[0].shard']);
      expect(paths(sharded({ shard: [0.5, 0] }))).toEqual(['entries[0].shard']);
    });

    it('does not take a place in a shard from an index that lists none', () => {
      expect(paths(withEntry({ shard: [0, 0] }))).toEqual(['entries[0].shard']);
    });
  });

  it('stops listing problems after the first hundred', () => {
    const broken = { ...valid, entries: Array.from({ length: 5000 }, () => ({})) };
    expect(checkIndex(broken)).toHaveLength(MAX_ISSUES);
  });

  it('finds a problem in every index with one field damaged', () => {
    const random = createRandom(41);
    const damage: Array<(target: Record<string, unknown>, field: string) => void> = [
      (target, field) => delete target[field],
      (target, field) => (target[field] = null),
      (target, field) => (target[field] = typeof target[field] === 'number' ? 'x' : -3),
      (target, field) => (target[field] = [target[field]]),
    ];
    for (let round = 0; round < 300; round++) {
      const copy = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
      const inEntry = random.chance(0.6);
      const entries = copy.entries as Record<string, unknown>[];
      const at = random.int(entries.length);
      const target = inEntry ? entries[at]! : copy;
      const field = random.pick(
        inEntry
          ? ['id', 'kind', 'revision', 'sha256', 'size', 'languages', 'status']
          : ['type', 'schema', 'version', 'issued', 'expires', 'entries'],
      );
      random.pick(damage)(target, field);
      const found = paths(copy);
      const expected = inEntry ? `entries[${at}].${field}` : field;
      // Damage to an id can also leave another entry's successor dangling, and a list wrapped in a
      // list is named by its first item; the field itself is always pointed at.
      const named = found.some((path) => path === expected || path.startsWith(`${expected}[`));
      expect(named, `round ${round}: ${expected} not in ${found.join(', ')}`).toBe(true);
    }
  });
});

describe('verifyIndex', () => {
  let root: TestKey;
  let current: TestKey;
  let next: TestKey;
  let retired: TestKey;
  let keys: KeyStatement;

  beforeAll(async () => {
    [root, current, next, retired] = await Promise.all([createKey(), createKey(), createKey(), createKey()]);
    keys = {
      type: 'jfox.subtitle-keys',
      schema: 1,
      version: 1,
      issued: iso(NOW - HOUR),
      expires: iso(NOW + 90 * DAY),
      current: current.publicKey,
      next: next.publicKey,
      revoked: [retired.publicKey],
    };
  });

  const verify = (file: Uint8Array) => verifyIndex(file, { keys, crypto });

  it('accepts an index signed by the current key, or already by the next, and names the hash of the payload', async () => {
    const payload = json(valid);
    const sha256 = toHex(await crypto.sha256(payload));
    expect(await verify(await signFile(payload, current))).toEqual({
      ok: true,
      index: valid,
      key: current.publicKey,
      sha256,
    });
    expect(await verify(await signFile(payload, next))).toEqual({
      ok: true,
      index: valid,
      key: next.publicKey,
      sha256,
    });
    // The payload, not the file: another set of signatures over the same bytes is the same index.
    expect(await verify(await signFile(payload, next, current))).toMatchObject({ ok: true, sha256 });
  });

  it('refuses an index signed by anyone else: a stranger, the root, a revoked key', async () => {
    expect(await verify(await signFile(json(valid), await createKey()))).toMatchObject({ reason: 'untrusted-key' });
    expect(await verify(await signFile(json(valid), root))).toMatchObject({ reason: 'untrusted-key' });
    expect(await verify(await signFile(json(valid), retired))).toMatchObject({ reason: 'revoked-key' });
    expect((await verify(await signFile(json(valid), retired, current))).ok).toBe(true);
  });

  it('refuses an index in which one entry was changed after signing', async () => {
    const file = await signFile(json(valid), current);
    const text = JSON.stringify(valid);
    const headerLength = file.length - utf8Encode(text).length;
    // A hash, a status and the version: each changed by a single bit.
    for (const needle of [hash('b'), 'withdrawn', '"version":42']) {
      const at = headerLength + text.indexOf(needle) + needle.length - 1;
      expect(await verify(flipBit(file, at * 8)), needle).toMatchObject({ ok: false, reason: 'bad-signature' });
    }
  });

  it('refuses a correctly signed document that is not an index', async () => {
    const result = await verify(await signFile(json(keys), current));
    expect(result).toMatchObject({ ok: false, reason: 'invalid', issues: [{ path: 'type' }, { path: 'entries' }] });
    expect(await verify(await signFile(utf8Encode('[]'), current))).toMatchObject({ reason: 'invalid' });
    expect(await verify(await signFile(utf8Encode('{"type":'), current))).toMatchObject({ reason: 'invalid' });
    expect(await verify(await signFile(Uint8Array.from([0xc0, 0x80]), current))).toMatchObject({ reason: 'invalid' });
  });

  it('refuses a file that is not signed at all', async () => {
    expect(await verify(json(valid))).toMatchObject({ ok: false, reason: 'malformed' });
  });
});
