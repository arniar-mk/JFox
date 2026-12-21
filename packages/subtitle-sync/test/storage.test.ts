import { describe, expect, it } from 'vitest';
import {
  EMPTY_SYNC_STATE,
  MemoryStorage,
  auditStorage,
  isSyncState,
  utf8Encode,
  type StoredPackage,
} from '../src/index';
import { crypto, sha256 } from './helpers';

const bytes = utf8Encode('{"id":"JFX-204"}');
const HASH_A = 'a'.repeat(64);
const HASH_B = '0123456789abcdef'.repeat(4);

async function record(id: string, content: Uint8Array, revision = 1): Promise<StoredPackage> {
  return {
    id,
    kind: 'live-action',
    revision,
    sha256: await sha256(content),
    size: content.length,
    languages: ['zh', 'ja'],
  };
}

describe('MemoryStorage', () => {
  it('starts empty, with no state', async () => {
    const storage = new MemoryStorage();
    expect(await storage.readState()).toBeNull();
    expect(await storage.list()).toEqual([]);
    expect(await storage.read('JFX-204')).toBeNull();
    expect(storage.count).toBe(0);
    expect(storage.sizeBytes).toBe(0);
  });

  it('keeps the state it is given', async () => {
    const storage = new MemoryStorage();
    const state = { ...EMPTY_SYNC_STATE, keysVersion: 2, keysSha256: HASH_A, indexVersion: 42, indexSha256: HASH_B };
    await storage.writeState(state);
    expect(await storage.readState()).toEqual(state);
    expect(EMPTY_SYNC_STATE).toEqual({
      keysVersion: 0,
      keysSha256: null,
      indexVersion: 0,
      indexSha256: null,
      appliedVersion: 0,
      syncedAt: null,
    });
  });

  it('stores, lists, reads and removes packages', async () => {
    const storage = new MemoryStorage();
    const first = await record('JFX-204', bytes);
    const other = utf8Encode('{"id":"JFX-188"}');
    await storage.write(first, bytes);
    await storage.write(await record('JFX-188', other), other);
    expect((await storage.list()).map((r) => r.id)).toEqual(['JFX-204', 'JFX-188']);
    expect(await storage.read('JFX-204')).toEqual(bytes);
    expect(storage.count).toBe(2);
    expect(storage.sizeBytes).toBe(bytes.length + other.length);
    await storage.remove('JFX-204');
    expect(await storage.read('JFX-204')).toBeNull();
    expect((await storage.list()).map((r) => r.id)).toEqual(['JFX-188']);
    // Removing what is not there is not an error.
    await expect(storage.remove('JFX-204')).resolves.toBeUndefined();
  });

  it('replaces a package with the same id', async () => {
    const storage = new MemoryStorage();
    const newer = utf8Encode('{"id":"JFX-204","revision":2}');
    await storage.write(await record('JFX-204', bytes), bytes);
    await storage.write(await record('JFX-204', newer, 2), newer);
    expect(await storage.list()).toEqual([await record('JFX-204', newer, 2)]);
    expect(await storage.read('JFX-204')).toEqual(newer);
  });

  it('holds copies: nothing outside can change what is stored', async () => {
    const storage = new MemoryStorage();
    const mine = bytes.slice();
    const languages = ['zh', 'ja'];
    await storage.write({ ...(await record('JFX-204', mine)), languages }, mine);
    mine.fill(0);
    languages.push('en');
    const read = (await storage.read('JFX-204'))!;
    expect(read).toEqual(bytes);
    read.fill(0);
    expect(await storage.read('JFX-204')).toEqual(bytes);
    expect((await storage.list())[0]!.languages).toEqual(['zh', 'ja']);
  });

  it('clones into a storage of its own', async () => {
    const storage = new MemoryStorage();
    await storage.writeState({ ...EMPTY_SYNC_STATE, indexVersion: 3, indexSha256: HASH_A });
    await storage.write(await record('JFX-204', bytes), bytes);
    const copy = storage.clone();
    await storage.remove('JFX-204');
    await storage.writeState({ ...EMPTY_SYNC_STATE, indexVersion: 4, indexSha256: HASH_B });
    expect(await copy.read('JFX-204')).toEqual(bytes);
    expect(await copy.readState()).toMatchObject({ indexVersion: 3 });
    expect(storage.count).toBe(0);
    expect(copy.count).toBe(1);
  });
});

describe('isSyncState', () => {
  const good = {
    keysVersion: 2,
    keysSha256: HASH_A,
    indexVersion: 42,
    indexSha256: HASH_B,
    appliedVersion: 41,
    syncedAt: null,
  };

  it('accepts the states a sync writes', () => {
    expect(isSyncState(EMPTY_SYNC_STATE)).toBe(true);
    expect(isSyncState(good)).toBe(true);
    expect(isSyncState({ ...good, syncedAt: 1_797_217_200_000 })).toBe(true);
    expect(isSyncState({ ...good, appliedVersion: 42 })).toBe(true);
    // A statement accepted, no index yet.
    expect(isSyncState({ ...EMPTY_SYNC_STATE, keysVersion: 1, keysSha256: HASH_A })).toBe(true);
  });

  it('refuses anything that would switch the version checks off', () => {
    const bad: unknown[] = [
      null,
      undefined,
      'state',
      [],
      {},
      { ...good, keysVersion: undefined },
      { ...good, keysVersion: '2' },
      { ...good, indexVersion: Number.NaN },
      { ...good, indexVersion: -1 },
      { ...good, indexVersion: 1.5 },
      { ...good, appliedVersion: null },
      { ...good, syncedAt: undefined },
      { ...good, syncedAt: '2026-12-14T03:00:00Z' },
      { ...good, syncedAt: Number.POSITIVE_INFINITY },
    ];
    for (const value of bad) expect(isSyncState(value), JSON.stringify(value)).toBe(false);
  });

  it('refuses a state that has lost what tells one copy of a version from another', () => {
    const bad: unknown[] = [
      // The shape of the state before the hashes were remembered.
      { keysVersion: 2, indexVersion: 42, appliedVersion: 41, syncedAt: null },
      { ...good, keysSha256: undefined },
      { ...good, keysSha256: null },
      { ...good, indexSha256: null },
      { ...good, indexSha256: HASH_B.toUpperCase() },
      { ...good, indexSha256: HASH_B.slice(1) },
      { ...good, keysSha256: 7 },
      // A hash for a version that was never accepted.
      { ...EMPTY_SYNC_STATE, keysSha256: HASH_A },
      { ...EMPTY_SYNC_STATE, indexSha256: HASH_A },
    ];
    for (const value of bad) expect(isSyncState(value), JSON.stringify(value)).toBe(false);
  });

  it('refuses a state that has applied an index newer than any it accepted', () => {
    expect(isSyncState({ ...good, appliedVersion: 43 })).toBe(false);
  });
});

describe('auditStorage', () => {
  /** A disk that has lost or changed what was written to it. */
  class Damaged extends MemoryStorage {
    readonly damage = new Map<string, Uint8Array | null>();
    override async read(id: string): Promise<Uint8Array | null> {
      return this.damage.has(id) ? this.damage.get(id)! : super.read(id);
    }
  }

  it('finds nothing wrong with a storage that holds what it says', async () => {
    const storage = new MemoryStorage();
    await storage.write(await record('JFX-204', bytes), bytes);
    expect(await auditStorage(storage, crypto)).toEqual([]);
    expect(await auditStorage(new MemoryStorage(), crypto)).toEqual([]);
  });

  it('finds bytes that are changed, cut short or gone', async () => {
    const storage = new Damaged();
    for (const id of ['a', 'b', 'c', 'd']) await storage.write(await record(id, bytes), bytes);
    const changed = bytes.slice();
    changed[3] = changed[3]! ^ 1;
    storage.damage.set('a', changed);
    storage.damage.set('b', bytes.subarray(0, 5));
    storage.damage.set('c', null);
    expect(await auditStorage(storage, crypto)).toEqual(['a', 'b', 'c']);
  });
});
