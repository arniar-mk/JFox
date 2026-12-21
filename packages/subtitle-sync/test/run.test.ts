import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_INDEX_BYTES,
  MAX_KEYS_BYTES,
  encodeSignedFile,
  parseSignedFile,
  runSync,
  utf8Decode,
  utf8Encode,
  type MemoryStorage,
  type SubtitleIndex,
  type SyncEvent,
  type SyncOptions,
  type SyncResult,
  type SyncState,
  type SyncStorage,
} from '../src/index';
import {
  Client,
  DAY,
  HOUR,
  HookedStorage,
  NOW,
  Publisher,
  activeIds,
  createKey,
  crypto,
  expectApplied,
  flipBit,
  json,
  makePackage,
  sha256,
  signFile,
  tick,
} from './helpers';

const FILMS = ['JFX-150', 'JFX-171', 'JFX-188', 'JFX-204', 'JFX-231'];

/** A publisher with these packages and a first index on the host. */
async function library(ids: readonly string[] = FILMS): Promise<Publisher> {
  const publisher = await Publisher.create();
  for (const id of ids) await publisher.add(id);
  await publisher.publishIndex();
  return publisher;
}

const pathOf = (publisher: Publisher, id: string): string => `p/${publisher.packages.get(id)!.sha256}`;

/** Every stored package is, byte for byte, a file the publisher issued, under the hash its record names. */
async function expectGenuine(client: Client): Promise<void> {
  for (const record of await client.memory.list()) {
    const bytes = (await client.memory.read(record.id))!;
    expect(await sha256(bytes), record.id).toBe(record.sha256);
    expect(client.publisher.issued.get(record.sha256), record.id).toEqual(bytes);
  }
}

/** Every stored package is the one the publisher lists as active now. */
async function expectInSync(client: Client): Promise<void> {
  const publisher = client.publisher;
  expect(await client.ids()).toEqual(activeIds(publisher));
  for (const record of await client.memory.list()) {
    const published = publisher.packages.get(record.id)!;
    expect(record).toEqual({
      id: published.id,
      kind: published.kind,
      revision: published.revision,
      sha256: published.sha256,
      size: published.bytes.length,
      languages: published.languages,
    });
    expect(await client.memory.read(record.id)).toEqual(published.bytes);
  }
}

/** The payload offset of a signed file: where its first line ends. */
const payloadStart = (file: Uint8Array): number => file.indexOf(0x0a) + 1;

/** SHA-256 of what a signed file's signatures cover. */
const payloadHash = (file: Uint8Array): Promise<string> => sha256(parseSignedFile(file)!.payload);

describe('a first sync', () => {
  it('fetches the key statement, the index and every active package, and stores what it verified', async () => {
    const publisher = await library();
    await publisher.add('JFX-199');
    publisher.withdraw('JFX-199');
    await publisher.publishIndex();
    const client = new Client(publisher);

    const result = expectApplied(await client.sync({ concurrency: 1 }));

    expect(result.status).toBe('complete');
    expect(result.index.version).toBe(2);
    expect(result.stored.map((s) => s.id)).toEqual(FILMS);
    expect(result.stored.every((s) => s.previous === null && s.revision === 1)).toBe(true);
    expect(result).toMatchObject({ mode: 'packages', removed: [], failed: [], unchanged: 0 });
    expect(result.bytesFetched).toBe(publisher.active.reduce((sum, p) => sum + p.bytes.length, 0));
    await expectInSync(client);
    expect(client.host.requests).toEqual(['keys.signed', 'index.signed', ...FILMS.map((id) => pathOf(publisher, id))]);
    expect(await client.memory.readState()).toEqual({
      keysVersion: 1,
      keysSha256: await payloadHash(publisher.files.get('keys.signed')!),
      indexVersion: 2,
      indexSha256: await payloadHash(publisher.files.get('index.signed')!),
      appliedVersion: 2,
      syncedAt: NOW,
    });
  });

  it('tells what it is doing, in order', async () => {
    const publisher = await library(['JFX-204', 'JFX-188']);
    const client = new Client(publisher);
    await client.sync({ concurrency: 1 });
    const sizes = ['JFX-204', 'JFX-188'].map((id) => publisher.packages.get(id)!.bytes.length);
    const total = sizes[0]! + sizes[1]!;
    expect(client.events).toEqual<SyncEvent[]>([
      { type: 'keys', version: 1 },
      { type: 'index', version: 1, entries: 2 },
      { type: 'plan', download: 2, replace: 0, remove: 0, unchanged: 0, bytes: total },
      { type: 'stored', id: 'JFX-204', revision: 1, replaced: false },
      { type: 'progress', packagesDone: 1, packagesTotal: 2, bytesDone: sizes[0]!, bytesTotal: total },
      { type: 'stored', id: 'JFX-188', revision: 1, replaced: false },
      { type: 'progress', packagesDone: 2, packagesTotal: 2, bytesDone: total, bytesTotal: total },
    ]);
  });

  it('asks for nothing but the two signed files when nothing has changed', async () => {
    const client = new Client(await library());
    await client.sync();
    client.host.forget();
    const result = expectApplied(await client.sync({ now: () => NOW + HOUR }));
    expect(result).toMatchObject({
      status: 'complete',
      stored: [],
      removed: [],
      failed: [],
      unchanged: 5,
      bytesFetched: 0,
    });
    expect(client.host.requests).toEqual(['keys.signed', 'index.signed']);
    // A sync that found everything in place is still a sync.
    expect(await client.memory.readState()).toMatchObject({ appliedVersion: 1, syncedAt: NOW + HOUR });
  });

  it('syncs an empty library', async () => {
    const client = new Client(await library([]));
    expect(await client.sync()).toMatchObject({ status: 'complete', stored: [], unchanged: 0 });
    expect(client.memory.count).toBe(0);
  });
});

describe('an update', () => {
  it('replaces what was re-issued, adds what is new, removes what was withdrawn or dropped', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    // One at a time, so that the store lists the films in the order of the index.
    await client.sync({ concurrency: 1 });
    const before = (await client.memory.list()).find((r) => r.id === 'JFX-204')!;

    await publisher.add('JFX-204', { languages: ['zh', 'ja', 'en'] }); // revision 2, a language added
    await publisher.add('JFX-240');
    await publisher.add('JFX-151');
    publisher.withdraw('JFX-150', 'JFX-151');
    publisher.withdraw('JFX-171');
    publisher.drop('JFX-188');
    await publisher.publishIndex();
    client.host.forget();

    const result = expectApplied(await client.sync({ concurrency: 1 }));
    expect(result.status).toBe('complete');
    expect(result.stored).toEqual([
      { id: 'JFX-240', revision: 1, previous: null },
      { id: 'JFX-151', revision: 1, previous: null },
      { id: 'JFX-204', revision: 2, previous: before },
    ]);
    expect(result.removed).toEqual([
      { id: 'JFX-150', reason: 'superseded', successor: 'JFX-151' },
      { id: 'JFX-171', reason: 'withdrawn', successor: null },
      { id: 'JFX-188', reason: 'unlisted', successor: null },
    ]);
    expect(result.unchanged).toBe(1);
    expect(client.host.downloads).toEqual(['JFX-240', 'JFX-151', 'JFX-204'].map((id) => pathOf(publisher, id)));
    await expectInSync(client);
    expect((await client.memory.list()).find((r) => r.id === 'JFX-204')!.languages).toEqual(['zh', 'ja', 'en']);
  });
});

describe('a tampered index', () => {
  it('is refused when one bit of it was changed on the way', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? flipBit(bytes!, (payloadStart(bytes!) + 40) * 8) : bytes;
    const result = await client.sync();
    expect(result).toMatchObject({ status: 'refused', stage: 'index', reason: 'bad-signature' });
    expect(client.memory.count).toBe(0);
    expect(client.host.downloads).toEqual([]);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 0, appliedVersion: 0, syncedAt: null });
  });

  it('is refused when an entry was rewritten under the old signature', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    // The attacker's own package, listed in place of a real one.
    const planted = json({ planted: true });
    const plantedHash = await sha256(planted);
    client.host.intercept = (path, bytes) => {
      if (path === `p/${plantedHash}`) return planted;
      if (path !== 'index.signed') return bytes;
      const signed = parseSignedFile(bytes!)!;
      const index = JSON.parse(utf8Decode(signed.payload)!) as { entries: { sha256: string; size: number }[] };
      index.entries[0]!.sha256 = plantedHash;
      index.entries[0]!.size = planted.length;
      return encodeSignedFile(json(index), signed.signatures);
    };
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'bad-signature' });
    expect(client.host.requests).toEqual(['keys.signed', 'index.signed']);
  });

  it('is refused when the attacker signs it with a key of their own', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const attacker = await createKey();
    const forged = await signFile(json(await publisher.buildIndex({ version: 99 })), attacker);
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? forged : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'untrusted-key' });
    // Nor with a key statement of their own making.
    const keys = await signFile(
      json({
        type: 'jfox.subtitle-keys',
        schema: 1,
        version: 99,
        issued: '2026-12-01T00:00:00Z',
        expires: '2027-12-01T00:00:00Z',
        current: attacker.publicKey,
        next: null,
        revoked: [],
      }),
      attacker,
    );
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? forged : path === 'keys.signed' ? keys : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'untrusted-key' });
    expect(client.memory.count).toBe(0);
  });

  it('changes nothing in a store that is already in sync', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? flipBit(bytes!, bytes!.length * 8 - 20) : bytes;
    expect(await client.sync()).toMatchObject({ status: 'refused', reason: 'bad-signature' });
    await expectInSync(client);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 1 });
  });

  it('is refused when it is not a signed file at all, or far too long', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? json({ entries: [] }) : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'malformed' });

    // A genuine index, longer than this client was told to take.
    client.host.intercept = (_path, bytes) => bytes;
    const length = publisher.files.get('index.signed')!.length;
    const asked: number[] = [];
    const fetch: typeof client.host.fetch = (request) => (asked.push(request.maxBytes), client.host.fetch(request));
    const result = await client.sync({ maxIndexBytes: length - 1, fetch });
    expect(result).toMatchObject({ status: 'refused', stage: 'index', reason: 'malformed' });
    expect(client.memory.count).toBe(0);
    // The fetch was told how much it may read.
    expect(asked).toEqual([MAX_KEYS_BYTES, length - 1]);
    expect(await client.sync({ maxIndexBytes: length, fetch })).toMatchObject({ status: 'complete' });
    expect(DEFAULT_MAX_INDEX_BYTES).toBe(32 * 1024 * 1024);
  });

  it('reads a limit that is not a number as the default, not as no limit at all', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const asked: number[] = [];
    const fetch: typeof client.host.fetch = (request) => (asked.push(request.maxBytes), client.host.fetch(request));
    expect(await client.sync({ maxIndexBytes: Number.NaN, fetch })).toMatchObject({ status: 'complete' });
    expect(asked[1]).toBe(DEFAULT_MAX_INDEX_BYTES);
  });
});

describe('a tampered package', () => {
  it('is not stored; the rest of the sync goes on, and the next run fetches it again', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const target = pathOf(publisher, 'JFX-188');
    client.host.intercept = (path, bytes) => (path === target ? flipBit(bytes!, 1234) : bytes);

    const first = expectApplied(await client.sync());
    expect(first.status).toBe('partial');
    expect(first.failed).toMatchObject([{ id: 'JFX-188', reason: 'hash' }]);
    expect(first.stored.map((s) => s.id).sort()).toEqual(FILMS.filter((id) => id !== 'JFX-188'));
    expect(await client.memory.read('JFX-188')).toBeNull();
    await expectGenuine(client);
    // The index is accepted, but not applied: no sync has completed yet.
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 0, syncedAt: null });
    expect(client.events).toContainEqual(expect.objectContaining({ type: 'failed', id: 'JFX-188', reason: 'hash' }));

    client.host.intercept = (_path, bytes) => bytes;
    client.host.forget();
    const second = expectApplied(await client.sync());
    expect(second).toMatchObject({ status: 'complete', failed: [], unchanged: 4 });
    expect(client.host.downloads).toEqual([target]);
    await expectInSync(client);
  });

  it('is refused by its length when it was cut short or padded', async () => {
    const publisher = await library(['JFX-204', 'JFX-188']);
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) =>
      path === pathOf(publisher, 'JFX-204')
        ? bytes!.subarray(0, bytes!.length - 1)
        : path === pathOf(publisher, 'JFX-188')
          ? Uint8Array.from([...bytes!, 0x20])
          : bytes;
    const result = expectApplied(await client.sync({ concurrency: 1 }));
    expect(result.failed).toMatchObject([
      { id: 'JFX-204', reason: 'size' },
      { id: 'JFX-188', reason: 'size' },
    ]);
    expect(client.memory.count).toBe(0);
  });

  it('is refused when the host answers with another genuine package', async () => {
    const publisher = await library(['JFX-204', 'JFX-188']);
    // Same length, so that only the hash can tell.
    expect(publisher.packages.get('JFX-204')!.bytes.length).toBe(publisher.packages.get('JFX-188')!.bytes.length);
    const client = new Client(publisher);
    const other = publisher.packages.get('JFX-188')!.bytes;
    client.host.intercept = (path, bytes) => (path === pathOf(publisher, 'JFX-204') ? other : bytes);
    const result = expectApplied(await client.sync());
    expect(result.failed).toMatchObject([{ id: 'JFX-204', reason: 'hash' }]);
    expect(await client.ids()).toEqual(['JFX-188']);
  });

  it('never reaches the storage, whatever the host does to any package', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const hooked = new HookedStorage(client.memory);
    const wrong: string[] = [];
    client.storage = hooked;
    client.host.intercept = (path, bytes) => {
      if (!path.startsWith('p/')) return bytes;
      const which = FILMS.findIndex((id) => pathOf(publisher, id) === path);
      if (which === 0) return flipBit(bytes!, 7);
      if (which === 1) return new Uint8Array(0);
      if (which === 2) return utf8Encode('x'.repeat(bytes!.length));
      if (which === 3) throw new Error('connection reset');
      return bytes;
    };
    const pending: Promise<void>[] = [];
    hooked.beforeWrite = (record, bytes) => {
      pending.push(sha256(bytes).then((hash) => void (hash !== record.sha256 && wrong.push(record.id))));
    };
    const result = expectApplied(await client.sync());
    await Promise.all(pending);
    expect(result.failed.map((f) => [f.id, f.reason]).sort()).toEqual([
      ['JFX-150', 'hash'],
      ['JFX-171', 'size'],
      ['JFX-188', 'hash'],
      ['JFX-204', 'fetch'],
    ]);
    expect(hooked.written).toEqual(['JFX-231']);
    expect(wrong).toEqual([]);
    await expectGenuine(client);
  });

  it('is refused when the publisher listed something that is not a package, or not this package', async () => {
    const publisher = await library(['JFX-204']);
    await publisher.addBytes('JFX-301', utf8Encode('WEBVTT\n\n00:01.000 --> 00:03.000\n好久不见。\n'));
    await publisher.addBytes('JFX-302', json({ schema: 1, id: 'JFX-302' }));
    await publisher.addBytes('JFX-303', publisher.packages.get('JFX-204')!.bytes); // JFX-204 under another id
    await publisher.add('JFX-304', { revision: 2 });
    await publisher.publishIndex({
      edit: (index) => {
        index.entries = index.entries.map((e) => (e.id === 'JFX-304' ? { ...e, revision: 3 } : e));
      },
    });
    const client = new Client(publisher);
    const result = expectApplied(await client.sync({ concurrency: 1 }));
    expect(result.status).toBe('partial');
    expect(result.failed.map((f) => [f.id, f.reason])).toEqual([
      ['JFX-301', 'unreadable'],
      ['JFX-302', 'schema'],
      ['JFX-303', 'mismatch'],
      ['JFX-304', 'mismatch'],
    ]);
    expect(await client.ids()).toEqual(['JFX-204']);
  });
});

describe('a replayed old index', () => {
  it('is refused once a newer one has been accepted', async () => {
    const publisher = await library();
    const old = publisher.files.get('index.signed')!;
    const client = new Client(publisher);
    await publisher.add('JFX-204');
    await publisher.add('JFX-240');
    await publisher.publishIndex();
    await client.sync();

    client.host.intercept = (path, bytes) => (path === 'index.signed' ? old : bytes);
    client.host.forget();
    const result = await client.sync();
    expect(result).toMatchObject({ status: 'refused', stage: 'index', reason: 'rollback' });
    expect(client.host.downloads).toEqual([]);
    await expectInSync(client);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 2, appliedVersion: 2 });
  });

  it('cannot bring a withdrawn package back', async () => {
    const publisher = await library();
    const old = publisher.files.get('index.signed')!;
    const withdrawnBytes = publisher.packages.get('JFX-171')!.bytes;
    const withdrawnPath = pathOf(publisher, 'JFX-171');
    const client = new Client(publisher);
    await client.sync();
    publisher.withdraw('JFX-171');
    await publisher.publishIndex();
    await client.sync();
    expect(await client.memory.read('JFX-171')).toBeNull();

    // The attacker kept both the old index and the withdrawn file.
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? old : path === withdrawnPath ? withdrawnBytes : bytes;
    expect(await client.sync()).toMatchObject({ status: 'refused', reason: 'rollback' });
    expect(await client.memory.read('JFX-171')).toBeNull();
  });

  it('is refused also after the app has been closed and opened again', async () => {
    const publisher = await library();
    const old = publisher.files.get('index.signed')!;
    await publisher.publishIndex();
    const first = new Client(publisher);
    await first.sync();
    // A new process over the same storage: only what was persisted is known.
    const second = new Client(publisher, first.memory.clone());
    second.host.intercept = (path, bytes) => (path === 'index.signed' ? old : bytes);
    expect(await second.sync()).toMatchObject({ status: 'refused', reason: 'rollback' });
  });

  it('is remembered even when the newer index could not be applied in full', async () => {
    const publisher = await library();
    const old = publisher.files.get('index.signed')!;
    await publisher.add('JFX-240');
    await publisher.publishIndex();
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/')) throw new Error('offline');
      return bytes;
    };
    expect(await client.sync()).toMatchObject({ status: 'partial' });
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? old : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', reason: 'rollback' });
  });
});

describe('an expired index', () => {
  it('is refused, and what is held stays as it is', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    await publisher.add('JFX-240');
    await publisher.publishIndex({ expires: NOW + 3 * DAY });

    client.host.forget();
    const late = await client.sync({ now: () => NOW + 3 * DAY });
    expect(late).toMatchObject({ status: 'refused', stage: 'index', reason: 'expired' });
    expect(client.host.downloads).toEqual([]);
    expect(await client.ids()).toEqual(FILMS);
    // Not accepted, so not remembered either.
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1 });

    expect(await client.sync({ now: () => NOW + 3 * DAY - 1 })).toMatchObject({ status: 'complete' });
    await expectInSync(client);
  });

  it('is taken again once the publisher has issued a fresh one', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const later = NOW + 30 * DAY;
    expect(await client.sync({ now: () => later })).toMatchObject({ status: 'refused', reason: 'expired' });
    await publisher.publishIndex({ issued: later - HOUR, expires: later + 14 * DAY });
    expect(await client.sync({ now: () => later })).toMatchObject({ status: 'complete' });
  });

  it('is told apart from an expired key statement', async () => {
    const publisher = await library();
    await publisher.publishKeys({ expires: NOW + DAY });
    const client = new Client(publisher);
    expect(await client.sync({ now: () => NOW + DAY })).toMatchObject({
      status: 'refused',
      stage: 'keys',
      reason: 'expired',
    });
    expect(client.host.requests).toEqual(['keys.signed']);
  });
});

describe('a change of signing key', () => {
  it('accepts the next key before any new statement exists', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const next = publisher.next!;
    await publisher.add('JFX-240');
    await publisher.publishIndex({ signers: [next] });
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 1, indexVersion: 2 });
    await expectInSync(client);
  });

  it('stops accepting the old key once a statement no longer names it', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const old = publisher.current;

    await publisher.rotate();
    await publisher.publishKeys();
    await publisher.add('JFX-240');
    await publisher.publishIndex();
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 2, indexVersion: 2 });

    await publisher.add('JFX-241');
    await publisher.publishIndex({ signers: [old] });
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'untrusted-key' });
    expect(await client.ids()).not.toContain('JFX-241');
  });

  it('accepts an index signed with the old and the new key, before and after the statement changes', async () => {
    const publisher = await library();
    const early = new Client(publisher);
    const old = publisher.current;
    const next = publisher.next!;
    await publisher.add('JFX-240');
    await publisher.publishIndex({ signers: [old, next] });
    expect(await early.sync()).toMatchObject({ status: 'complete' });

    await publisher.rotate();
    await publisher.publishKeys();
    const late = new Client(publisher);
    expect(await late.sync()).toMatchObject({ status: 'complete' });
    expect(await early.sync()).toMatchObject({ status: 'complete' });
  });

  it('can change keys again and again', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    for (let round = 0; round < 4; round++) {
      await publisher.rotate();
      await publisher.publishKeys();
      await publisher.add(`JFX-3${round}0`);
      await publisher.publishIndex();
      expect(await client.sync()).toMatchObject({ status: 'complete' });
    }
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 5, indexVersion: 5 });
    await expectInSync(client);
  });

  it('does not accept a key statement signed by a signing key', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await publisher.publishKeys({ signers: [publisher.current] });
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'untrusted-key' });
  });
});

describe('a revoked key', () => {
  /** The signing key leaks; the root revokes it and moves on to the next. */
  async function compromise() {
    const publisher = await library();
    const stolen = publisher.current;
    const oldStatement = publisher.files.get('keys.signed')!;
    // What the thief can make: an index of their own, signed with the stolen key, with a high version.
    await publisher.add('JFX-666');
    const forged = await signFile(json(await publisher.buildIndex({ version: 1000 })), stolen);
    publisher.drop('JFX-666');

    publisher.revoked = [stolen.publicKey];
    await publisher.rotate();
    await publisher.publishKeys();
    await publisher.publishIndex();
    return { publisher, stolen, oldStatement, forged };
  }

  it('signs nothing a client will take once the client has seen the revocation', async () => {
    const { publisher, forged } = await compromise();
    const client = new Client(publisher);
    await client.sync();
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? forged : bytes);
    client.host.forget();
    const result = await client.sync();
    expect(result).toMatchObject({ status: 'refused', stage: 'index', reason: 'revoked-key' });
    expect(client.host.downloads).toEqual([]);
    expect(await client.ids()).toEqual(FILMS);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 2 });
  });

  it('cannot be brought back by replaying the statement that named it', async () => {
    const { publisher, forged, oldStatement } = await compromise();
    const client = new Client(publisher);
    await client.sync();
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? forged : path === 'keys.signed' ? oldStatement : bytes;
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'rollback' });
    expect(await client.ids()).toEqual(FILMS);
    // Also in a new process over the same storage.
    const reopened = new Client(publisher, client.memory.clone());
    reopened.host.intercept = client.host.intercept;
    expect(await reopened.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'rollback' });
  });

  it('is remembered from the statement alone, even if no index followed', async () => {
    const { publisher, forged, oldStatement } = await compromise();
    const client = new Client(publisher);
    // The index cannot be fetched this time; the statement can.
    client.host.intercept = (path, bytes) => {
      if (path === 'index.signed') throw new Error('timeout');
      return bytes;
    };
    expect(await client.sync()).toMatchObject({ status: 'unavailable', stage: 'index' });
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 2, indexVersion: 0 });
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? forged : path === 'keys.signed' ? oldStatement : bytes;
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'rollback' });
  });

  it('still fools a client that has never seen the revocation, but only until the old statement expires', async () => {
    const { publisher, forged, oldStatement } = await compromise();
    const replay = (path: string, bytes: Uint8Array | undefined) =>
      path === 'index.signed' ? forged : path === 'keys.signed' ? oldStatement : bytes;

    // The limit of the scheme, stated as a test: a fresh install behind a hostile network.
    const fresh = new Client(publisher);
    fresh.host.intercept = replay;
    expect(await fresh.sync()).toMatchObject({ status: 'partial' });
    expect(await fresh.memory.read('JFX-666')).toBeNull(); // the thief has no host for its package here

    const later = new Client(publisher);
    later.host.intercept = replay;
    expect(await later.sync({ now: () => NOW + 365 * DAY })).toMatchObject({
      status: 'refused',
      stage: 'keys',
      reason: 'expired',
    });
  });
});

describe('a withdrawal', () => {
  async function withdrawn() {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    publisher.withdraw('JFX-171');
    await publisher.add('JFX-240');
    await publisher.add('JFX-241');
    await publisher.publishIndex();
    client.host.forget();
    client.events.length = 0;
    return { publisher, client };
  }

  it('takes the package off the device', async () => {
    const { client } = await withdrawn();
    const result = expectApplied(await client.sync());
    expect(result.removed).toEqual([{ id: 'JFX-171', reason: 'withdrawn', successor: null }]);
    expect(await client.memory.read('JFX-171')).toBeNull();
    expect(await client.ids()).not.toContain('JFX-171');
    expect(client.events).toContainEqual({ type: 'removed', id: 'JFX-171', reason: 'withdrawn' });
  });

  it('happens before anything is downloaded', async () => {
    const { client } = await withdrawn();
    const hooked = new HookedStorage(client.memory);
    client.storage = hooked;
    const downloadsAtRemoval: number[] = [];
    hooked.beforeRemove = () => downloadsAtRemoval.push(client.host.downloads.length);
    await client.sync();
    expect(downloadsAtRemoval).toEqual([0]);
  });

  it('happens even when every download fails', async () => {
    const { client } = await withdrawn();
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/')) throw new Error('offline');
      return bytes;
    };
    const result = expectApplied(await client.sync());
    expect(result.status).toBe('partial');
    expect(result.failed.map((f) => f.reason)).toEqual(['fetch', 'fetch']);
    expect(await client.memory.read('JFX-171')).toBeNull();
  });

  it('happens even when the sync is stopped before it downloads anything', async () => {
    const { client } = await withdrawn();
    const result = expectApplied(await client.sync({ signal: { aborted: true } }));
    expect(result).toMatchObject({ status: 'aborted', stored: [], removed: [{ id: 'JFX-171' }] });
    expect(client.host.downloads).toEqual([]);
    expect(await client.memory.read('JFX-171')).toBeNull();
  });

  it('is reported as failed, and tried again, when the storage would not remove it', async () => {
    const { client } = await withdrawn();
    const hooked = new HookedStorage(client.memory);
    client.storage = hooked;
    hooked.beforeRemove = () => {
      throw new Error('file is locked');
    };
    const first = expectApplied(await client.sync());
    expect(first.status).toBe('partial');
    expect(first.removed).toEqual([]);
    expect(first.failed).toEqual([{ id: 'JFX-171', reason: 'storage', detail: 'file is locked' }]);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 2, appliedVersion: 1 });

    hooked.beforeRemove = () => {};
    const second = expectApplied(await client.sync());
    expect(second).toMatchObject({ status: 'complete', removed: [{ id: 'JFX-171' }] });
    await expectInSync(client);
  });

  it('also reaches a client that was away for many versions', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    publisher.withdraw('JFX-171');
    await publisher.publishIndex();
    for (let round = 0; round < 5; round++) {
      await publisher.add(`JFX-4${round}0`);
      await publisher.publishIndex();
    }
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.memory.read('JFX-171')).toBeNull();
    await expectInSync(client);
  });
});

describe('an interrupted sync', () => {
  const MANY = Array.from({ length: 30 }, (_, i) => `JFX-${500 + i}`);

  it('goes on where the connection dropped', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    let served = 0;
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/') && ++served > 12) throw new Error('connection lost');
      return bytes;
    };
    const first = expectApplied(await client.sync({ concurrency: 3 }));
    expect(first.status).toBe('partial');
    expect(first.stored).toHaveLength(12);
    expect(first.failed).toHaveLength(18);
    expect(first.failed.every((f) => f.reason === 'fetch' && f.detail === 'connection lost')).toBe(true);
    expect(client.memory.count).toBe(12);
    await expectGenuine(client);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 0 });

    client.host.intercept = (_path, bytes) => bytes;
    client.host.forget();
    const second = expectApplied(await client.sync({ concurrency: 3 }));
    expect(second).toMatchObject({ status: 'complete', unchanged: 12, failed: [] });
    expect(second.stored).toHaveLength(18);
    // Nothing that was already stored is asked for again.
    const already = new Set(first.stored.map((s) => pathOf(publisher, s.id)));
    expect(client.host.downloads).toHaveLength(18);
    expect(client.host.downloads.some((path) => already.has(path))).toBe(false);
    await expectInSync(client);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 1, syncedAt: NOW });
  });

  it('goes on after the process died in the middle of it', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    const hooked = new HookedStorage(client.memory);
    client.storage = hooked;
    // What the disk holds at the moment the process is killed: eleven packages written.
    let disk: MemoryStorage | null = null;
    hooked.beforeWrite = () => {
      if (hooked.written.length === 11 && disk === null) disk = client.memory.clone();
    };
    await client.sync({ concurrency: 4 });
    expect(disk).not.toBeNull();

    const restarted = new Client(publisher, disk!);
    expect(restarted.memory.count).toBe(11);
    expect(await restarted.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 0, syncedAt: null });
    const result = expectApplied(await restarted.sync());
    expect(result).toMatchObject({ status: 'complete', unchanged: 11 });
    expect(result.stored).toHaveLength(19);
    expect(restarted.host.downloads).toHaveLength(19);
    await expectInSync(restarted);
  });

  it('stops when told to, keeps what it has, and goes on the next time', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    const signal = { aborted: false };
    const result = expectApplied(
      await client.sync({
        concurrency: 1,
        signal,
        onEvent: (event) => {
          if (event.type === 'stored' && event.id === MANY[7]) signal.aborted = true;
        },
      }),
    );
    expect(result).toMatchObject({ status: 'aborted', failed: [] });
    expect(result.stored.map((s) => s.id)).toEqual(MANY.slice(0, 8));
    expect(client.host.downloads).toHaveLength(8);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 0 });

    const resumed = expectApplied(await client.sync());
    expect(resumed).toMatchObject({ status: 'complete', unchanged: 8 });
    expect(resumed.stored).toHaveLength(22);
    await expectInSync(client);
  });

  it('does not count a request dropped by the stop as a failed package', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    const signal = { aborted: false };
    let requests = 0;
    const result = expectApplied(
      await client.sync({
        concurrency: 4,
        signal,
        fetch: async (request) => {
          if (request.path.startsWith('p/') && ++requests > 6) {
            // The platform's fetch, dropping what is in flight when the signal fires.
            expect(request.signal).toBe(signal);
            signal.aborted = true;
            throw new Error('aborted');
          }
          return client.host.fetch(request);
        },
      }),
    );
    expect(result.status).toBe('aborted');
    expect(result.failed).toEqual([]);
    expect(result.stored).toHaveLength(6);
  });

  it('can be stopped by a listener that has seen the plan, before the first download', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    await client.sync();
    publisher.withdraw(MANY[3]!);
    for (let i = 0; i < 8; i++) await publisher.add(`JFX-65${i}`);
    await publisher.publishIndex();
    client.host.forget();

    // Say the device is on a metered connection and the plan is larger than it wants to pay for.
    const signal = { aborted: false };
    let planned = 0;
    const result = expectApplied(
      await client.sync({
        signal,
        onEvent: (event) => {
          if (event.type !== 'plan') return;
          planned = event.bytes;
          signal.aborted = event.bytes > 1000;
        },
      }),
    );
    expect(planned).toBeGreaterThan(1000);
    expect(result).toMatchObject({ status: 'aborted', stored: [], removed: [{ id: MANY[3], reason: 'withdrawn' }] });
    expect(client.host.downloads).toEqual([]);
    // The withdrawal did not wait for the answer.
    expect(await client.memory.read(MANY[3]!)).toBeNull();
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    await expectInSync(client);
  });

  it('is complete, not stopped, when the stop comes after the last download', async () => {
    const publisher = await library(['JFX-204']);
    const client = new Client(publisher);
    const signal = { aborted: false };
    const result = await client.sync({ signal, onEvent: (e) => void (e.type === 'stored' && (signal.aborted = true)) });
    expect(result).toMatchObject({ status: 'complete' });
  });

  it('keeps the old revision of a package until the new one is stored', async () => {
    const publisher = await library(['JFX-204', 'JFX-188']);
    const client = new Client(publisher);
    await client.sync();
    const oldBytes = publisher.packages.get('JFX-204')!.bytes;
    await publisher.add('JFX-204');
    await publisher.publishIndex();
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/')) throw new Error('connection lost');
      return bytes;
    };
    expect(await client.sync()).toMatchObject({ status: 'partial', failed: [{ id: 'JFX-204', reason: 'fetch' }] });
    expect(await client.memory.read('JFX-204')).toEqual(oldBytes);
    expect((await client.memory.list()).find((r) => r.id === 'JFX-204')!.revision).toBe(1);

    client.host.intercept = (_path, bytes) => bytes;
    expect(await client.sync()).toMatchObject({ status: 'complete', stored: [{ id: 'JFX-204', revision: 2 }] });
    await expectInSync(client);
  });

  it('keeps the old revision of a package when the new one is refused', async () => {
    const publisher = await library(['JFX-204']);
    const client = new Client(publisher);
    await client.sync();
    const oldBytes = publisher.packages.get('JFX-204')!.bytes;
    await publisher.add('JFX-204');
    await publisher.publishIndex();
    const target = pathOf(publisher, 'JFX-204');
    client.host.intercept = (path, bytes) => (path === target ? flipBit(bytes!, 40) : bytes);
    expect(await client.sync()).toMatchObject({ status: 'partial', failed: [{ id: 'JFX-204', reason: 'hash' }] });
    expect(await client.memory.read('JFX-204')).toEqual(oldBytes);
  });

  it('moves on to a newer index if one was published in the meantime', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    let served = 0;
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/') && ++served > 10) throw new Error('connection lost');
      return bytes;
    };
    await client.sync();
    publisher.withdraw(MANY[0]!);
    await publisher.add(MANY[1]!);
    await publisher.add('JFX-600');
    await publisher.publishIndex();
    client.host.intercept = (_path, bytes) => bytes;
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    await expectInSync(client);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 2, appliedVersion: 2 });
  });
});

describe('concurrency', () => {
  const MANY = Array.from({ length: 24 }, (_, i) => `JFX-${700 + i}`);

  it('keeps at most the given number of requests in flight, and uses them all', async () => {
    const publisher = await library(MANY);
    for (const limit of [1, 2, 5]) {
      const client = new Client(publisher);
      client.host.latency = (path) => (path.startsWith('p/') ? 1 + (path.charCodeAt(4) % 3) : 0);
      expect(await client.sync({ concurrency: limit })).toMatchObject({ status: 'complete' });
      expect(client.host.maxInFlight, `limit ${limit}`).toBe(limit);
      expect(client.memory.count).toBe(MANY.length);
    }
  });

  it('runs four at a time unless told otherwise', async () => {
    const client = new Client(await library(MANY));
    client.host.latency = () => 1;
    await client.sync();
    expect(client.host.maxInFlight).toBe(4);
  });

  it('makes sense of any number it is given', async () => {
    const publisher = await library(MANY);
    const inFlight = async (concurrency: number) => {
      const client = new Client(publisher);
      client.host.latency = () => 1;
      expect(await client.sync({ concurrency })).toMatchObject({ status: 'complete' });
      return client.host.maxInFlight;
    };
    expect(await inFlight(0)).toBe(1);
    expect(await inFlight(-3)).toBe(1);
    expect(await inFlight(2.9)).toBe(2);
    expect(await inFlight(Number.NaN)).toBe(4);
    expect(await inFlight(1000)).toBe(MANY.length);
  });

  it('never keeps more than 32 requests in flight, however many it is allowed', async () => {
    const publisher = await library(Array.from({ length: 40 }, (_, i) => `JFX-${760 + i}`));
    for (const concurrency of [33, 1000, Number.POSITIVE_INFINITY]) {
      const client = new Client(publisher);
      client.host.latency = () => 1;
      expect(await client.sync({ concurrency })).toMatchObject({ status: 'complete' });
      expect(client.host.maxInFlight, String(concurrency)).toBe(32);
    }
  });

  it('downloads in the order of the index when it runs one at a time', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    await client.sync({ concurrency: 1 });
    expect(client.host.downloads).toEqual(MANY.map((id) => pathOf(publisher, id)));
  });

  it('reports progress that only grows and ends at the total, whatever order requests end in', async () => {
    const publisher = await library(MANY);
    const client = new Client(publisher);
    // Later requests answer sooner.
    let order = 0;
    client.host.latency = (path) => (path.startsWith('p/') ? Math.max(1, 6 - (order++ % 6)) : 0);
    client.host.intercept = (path, bytes) => (path === pathOf(publisher, MANY[5]!) ? flipBit(bytes!, 3) : bytes);
    const result = expectApplied(await client.sync({ concurrency: 6 }));
    const progress = client.events.filter((e) => e.type === 'progress');
    const total = publisher.active.reduce((sum, p) => sum + p.bytes.length, 0);
    expect(progress).toHaveLength(MANY.length);
    progress.forEach((event, i) => {
      expect(event.packagesDone).toBe(i + 1);
      expect(event.packagesTotal).toBe(MANY.length);
      expect(event.bytesTotal).toBe(total);
      if (i > 0) expect(event.bytesDone).toBeGreaterThan(progress[i - 1]!.bytesDone);
    });
    expect(progress.at(-1)).toMatchObject({ packagesDone: MANY.length, bytesDone: total });
    // A failed package still counts as done: the bar reaches its end, the result says partial.
    expect(result.status).toBe('partial');
    expect(client.events.filter((e) => e.type === 'stored')).toHaveLength(MANY.length - 1);
    expect(client.events.filter((e) => e.type === 'failed')).toHaveLength(1);
  });
});

describe('when what a sync needs is not there', () => {
  it('says so for the key statement and for the index, and touches nothing', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    client.host.intercept = () => {
      throw new Error('no route to host');
    };
    expect(await client.sync()).toEqual({ status: 'unavailable', stage: 'keys', detail: 'no route to host' });
    client.host.intercept = (path, bytes) => {
      if (path === 'index.signed') throw new Error('503');
      return bytes;
    };
    expect(await client.sync()).toEqual({ status: 'unavailable', stage: 'index', detail: '503' });
    await expectInSync(client);
  });

  it('says so when the host has no such file', async () => {
    const publisher = await Publisher.create();
    const client = new Client(publisher);
    expect(await client.sync()).toMatchObject({ status: 'unavailable', stage: 'index', detail: '404 index.signed' });
  });

  it('says so when the storage fails', async () => {
    const publisher = await library();
    const broken = (configure: (storage: HookedStorage) => void) => {
      const client = new Client(publisher);
      const hooked = new HookedStorage(client.memory);
      configure(hooked);
      client.storage = hooked;
      return client.sync();
    };
    const fail = () => {
      throw new Error('disk error');
    };
    const unavailable = { status: 'unavailable', stage: 'storage', detail: 'disk error' };
    expect(await broken((s) => (s.beforeReadState = fail))).toEqual(unavailable);
    expect(await broken((s) => (s.beforeWriteState = fail))).toEqual(unavailable);
    expect(await broken((s) => (s.beforeList = fail))).toEqual(unavailable);
    // The last write of all: the packages are in, the completion could not be noted.
    expect(await broken((s) => (s.beforeWriteState = (state) => void (state.appliedVersion > 0 && fail())))).toEqual(
      unavailable,
    );
  });

  it('does not start from zero when the stored state is damaged', async () => {
    const publisher = await library();
    const old = publisher.files.get('index.signed')!;
    await publisher.publishIndex();
    const client = new Client(publisher);
    await client.sync();
    client.host.forget();
    // A state that lost its versions would let the old index back in. It is an error instead.
    for (const damaged of [
      {},
      { keysVersion: 1 },
      { keysVersion: 1, indexVersion: Number.NaN, appliedVersion: 2, syncedAt: null },
    ]) {
      await client.memory.writeState(damaged as SyncState);
      client.host.intercept = (path, bytes) => (path === 'index.signed' ? old : bytes);
      expect(await client.sync()).toEqual({
        status: 'unavailable',
        stage: 'storage',
        detail: 'the stored sync state is not valid',
      });
    }
    expect(client.host.requests).toEqual([]);
    await expectInSync(client);
  });

  it('does not start from zero when the storage answers with nothing at all', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const { memory } = client;
    // `null` is a fresh install; `undefined` is a backend that lost the state, or never read it.
    const forgetful: SyncStorage = {
      readState: async () => undefined as unknown as null,
      writeState: (state) => memory.writeState(state),
      list: () => memory.list(),
      read: (id) => memory.read(id),
      write: (record, bytes) => memory.write(record, bytes),
      remove: (id) => memory.remove(id),
    };
    client.storage = forgetful;
    client.host.forget();
    expect(await client.sync()).toEqual({
      status: 'unavailable',
      stage: 'storage',
      detail: 'the stored sync state is not valid',
    });
    expect(client.host.requests).toEqual([]);
  });

  it('resolves, and says so, when it is given no storage or no options at all', async () => {
    // From JavaScript, or through a cast: the promise still resolves.
    const none = { status: 'unavailable', stage: 'storage', detail: 'no storage was given' };
    const client = new Client(await library());
    expect(await client.sync({ storage: undefined as unknown as SyncStorage })).toEqual(none);
    expect(await runSync(undefined as unknown as SyncOptions)).toEqual(none);
    expect(client.host.requests).toEqual([]);
  });

  it('refuses everything when the clock is not a number', async () => {
    const client = new Client(await library());
    expect(await client.sync({ now: () => Number.NaN })).toMatchObject({
      status: 'refused',
      stage: 'keys',
      reason: 'expired',
    });
    expect(client.memory.count).toBe(0);
  });

  it('reports a package the storage would not take, and stores the others', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const hooked = new HookedStorage(client.memory);
    client.storage = hooked;
    hooked.beforeWrite = (record) => {
      if (record.id === 'JFX-188') throw new Error('disk full');
    };
    const result = expectApplied(await client.sync());
    expect(result.status).toBe('partial');
    expect(result.failed).toEqual([{ id: 'JFX-188', reason: 'storage', detail: 'disk full' }]);
    expect(await client.ids()).toEqual(FILMS.filter((id) => id !== 'JFX-188'));
  });

  it('says so when the platform has no Ed25519', async () => {
    const client = new Client(await library());
    const result = await client.sync({
      crypto: {
        sha256: crypto.sha256,
        verifyEd25519: async () => {
          throw Object.assign(new Error('Unrecognized algorithm name'), { name: 'NotSupportedError' });
        },
      },
    });
    expect(result).toEqual({ status: 'unavailable', stage: 'platform', detail: 'Unrecognized algorithm name' });
    expect(client.memory.count).toBe(0);
  });

  it('says so when hashing fails in the middle of the downloads, and lets no request run on', async () => {
    const client = new Client(await library());
    // Counted from the plan on: the two signed files are hashed before it.
    let downloading = false;
    let hashed = 0;
    const result = await client.sync({
      concurrency: 2,
      onEvent: (event) => void (event.type === 'plan' && (downloading = true)),
      crypto: {
        ...crypto,
        sha256: async (data) => {
          if (downloading && ++hashed > 2) throw new Error('digest failed');
          return crypto.sha256(data);
        },
      },
    });
    expect(result).toEqual({ status: 'unavailable', stage: 'platform', detail: 'digest failed' });
    await tick(5);
    expect(client.host.inFlight).toBe(0);
    expect(client.memory.count).toBe(2);
    await expectGenuine(client);
    expect(await client.memory.readState()).toMatchObject({ appliedVersion: 0 });
  });

  it('says so when select throws', async () => {
    const client = new Client(await library());
    const result = await client.sync({
      select: () => {
        throw new Error('select failed');
      },
    });
    expect(result).toEqual({ status: 'unavailable', stage: 'platform', detail: 'select failed' });
  });

  it('is not disturbed by a listener that throws', async () => {
    const client = new Client(await library());
    const result = await client.sync({
      onEvent: () => {
        throw new Error('listener failed');
      },
    });
    expect(result).toMatchObject({ status: 'complete' });
    await expectInSync(client);
  });

  it('takes an ArrayBuffer for bytes, and nothing that is not bytes', async () => {
    const publisher = await library(['JFX-204']);
    const buffers = new Client(publisher);
    const asBuffer = await buffers.sync({
      fetch: async (request) => (await buffers.host.fetch(request)).slice().buffer as unknown as Uint8Array,
    });
    expect(asBuffer).toMatchObject({ status: 'complete' });
    await expectInSync(buffers);

    const text = new Client(publisher);
    const asText = await text.sync({
      fetch: async (request) =>
        request.path.startsWith('p/')
          ? (utf8Decode(await text.host.fetch(request)) as unknown as Uint8Array)
          : text.host.fetch(request),
    });
    expect(asText).toMatchObject({ status: 'partial', failed: [{ id: 'JFX-204', reason: 'fetch' }] });
    const nothing = await text.sync({ fetch: async () => undefined as unknown as Uint8Array });
    expect(nothing).toMatchObject({ status: 'unavailable', stage: 'keys' });
  });

  it('refuses a key statement that is far too long, even a genuine one', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    // Signed by the root, valid in every field, and padded with a field no client reads.
    await publisher.publishKeys({
      edit: (statement) => Object.assign(statement, { comment: 'x'.repeat(MAX_KEYS_BYTES) }),
    });
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'malformed' });
    expect(await client.memory.readState()).toBeNull();
    await publisher.publishKeys({ edit: (statement) => Object.assign(statement, { comment: 'x'.repeat(100) }) });
    expect(await client.sync()).toMatchObject({ status: 'complete' });
  });
});

describe('an equivocating publisher', () => {
  it('cannot make a client take other content under an index version it has accepted', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    // The publisher adds a film and signs the index again, without a new version.
    await publisher.add('JFX-240');
    const forked = await signFile(json(await publisher.buildIndex({ version: 1 })), publisher.current);
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? forked : bytes);
    client.host.forget();
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'equivocation' });
    expect(client.host.downloads).toEqual([]);
    expect(await client.ids()).toEqual(FILMS);
    expect(await client.memory.readState()).toMatchObject({ indexVersion: 1, appliedVersion: 1 });
    // Also in a new process over the same storage.
    const reopened = new Client(publisher, client.memory.clone());
    reopened.host.intercept = client.host.intercept;
    expect(await reopened.sync()).toMatchObject({ status: 'refused', stage: 'index', reason: 'equivocation' });
    // A newer version is followed again.
    await publisher.publishIndex();
    client.host.intercept = (_path, bytes) => bytes;
    expect(await client.sync()).toMatchObject({ status: 'complete', stored: [{ id: 'JFX-240' }] });
    await expectInSync(client);
  });

  it('takes the same index again, also under other signatures', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const payload = parseSignedFile(publisher.files.get('index.signed')!)!.payload.slice();
    const both = await signFile(payload, publisher.next!, publisher.current);
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? both : bytes);
    expect(await client.sync()).toMatchObject({ status: 'complete', unchanged: FILMS.length });
  });

  it('goes on with an interrupted sync under the same index, and not under another copy of its version', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) => {
      if (path.startsWith('p/')) throw new Error('offline');
      return bytes;
    };
    expect(await client.sync()).toMatchObject({ status: 'partial' });
    await publisher.add('JFX-240');
    const forked = await signFile(json(await publisher.buildIndex({ version: 1 })), publisher.current);
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? forked : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', reason: 'equivocation' });
    expect(client.memory.count).toBe(0);
    client.host.intercept = (_path, bytes) => bytes;
    const resumed = expectApplied(await client.sync());
    expect(resumed.status).toBe('complete');
    expect(resumed.stored.map((change) => change.id).sort()).toEqual(FILMS);
  });

  it('cannot put a withdrawn key back in use by issuing the version that withdrew it a second time', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const stolen = publisher.current;
    // Statement 2 as first issued: a routine re-issue that still names the key.
    const lax = await publisher.publishKeys({ expires: NOW + 400 * DAY });
    // The key leaks. Statement 2 is issued again, revoking it, instead of a statement 3.
    publisher.revoked = [stolen.publicKey];
    await publisher.rotate();
    await publisher.publishKeys({ version: 2 });
    await publisher.publishIndex();
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 2, indexVersion: 2 });

    // The thief serves the first copy of statement 2 and an index of its own, signed with the stolen key.
    const planted = json(makePackage('JFX-666'));
    const plantedHash = await sha256(planted);
    await publisher.addBytes('JFX-666', planted);
    const forged = await signFile(json(await publisher.buildIndex({ version: 1000 })), stolen);
    publisher.drop('JFX-666');
    client.host.intercept = (path, bytes) =>
      path === 'keys.signed' ? lax : path === 'index.signed' ? forged : path === `p/${plantedHash}` ? planted : bytes;
    client.host.forget();
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'equivocation' });
    expect(client.host.requests).toEqual(['keys.signed']);
    expect(await client.memory.read('JFX-666')).toBeNull();
    expect(await client.memory.readState()).toMatchObject({ keysVersion: 2, indexVersion: 2 });
  });

  it('holds a client to the copy it saw first until a newer version comes', async () => {
    // The limit, stated as a test: the client cannot tell which copy the publisher meant.
    const publisher = await library();
    const first = await publisher.publishKeys({ expires: NOW + 100 * DAY });
    const second = await publisher.publishKeys({ version: 2, expires: NOW + 200 * DAY });
    const client = new Client(publisher);
    client.host.intercept = (path, bytes) => (path === 'keys.signed' ? first : bytes);
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    client.host.intercept = (path, bytes) => (path === 'keys.signed' ? second : bytes);
    expect(await client.sync()).toMatchObject({ status: 'refused', stage: 'keys', reason: 'equivocation' });
    await publisher.publishKeys();
    client.host.intercept = (_path, bytes) => bytes;
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.memory.readState()).toMatchObject({
      keysVersion: 3,
      keysSha256: await payloadHash(publisher.files.get('keys.signed')!),
    });
  });
});

describe('one sync at a time', () => {
  it('turns away a second sync on the same storage while the first is running', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    client.host.latency = (path) => (path.startsWith('p/') ? 2 : 0);
    const first = client.sync();
    const second = await client.sync();
    expect(second).toEqual({
      status: 'unavailable',
      stage: 'busy',
      detail: 'another sync is running on this storage',
    });
    expect(await first).toMatchObject({ status: 'complete' });
    // Free again once it has ended, also when it ended badly.
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.sync({ now: () => Number.NaN })).toMatchObject({ status: 'refused' });
    expect(await client.sync()).toMatchObject({ status: 'complete' });
  });

  it('cannot have the remembered index version lowered by a slower sync of an older index', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    let planned: () => void = () => {};
    let release: () => void = () => {};
    const plannedOnce = new Promise<void>((resolve) => (planned = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    // The first sync plans under index 1, and its downloads hang until the second sync has ended.
    const slow = client.sync({
      onEvent: (event) => void (event.type === 'plan' && planned()),
      fetch: async (request) => {
        if (request.path.startsWith('p/')) await gate;
        return client.host.fetch(request);
      },
    });
    await plannedOnce;
    await publisher.add('JFX-240');
    await publisher.publishIndex();
    const fast = await client.sync();
    release();
    const results: SyncResult[] = [await slow, fast];
    const accepted = results.flatMap((result) => ('index' in result ? [result.index.version] : []));
    const state = (await client.memory.readState())!;
    // Without a guard both complete, and the first, ending last, writes index 1 over index 2.
    expect(state.indexVersion).toBe(Math.max(...accepted));
    expect(state.appliedVersion).toBeLessThanOrEqual(state.indexVersion);
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    await expectInSync(client);
  });
});

describe('selection', () => {
  async function mixed() {
    const publisher = await library(['JFX-204', 'JFX-188']);
    await publisher.add('ani-yoru-no-eki/e01', { kind: 'animation' });
    await publisher.add('ani-yoru-no-eki/e02', { kind: 'animation', languages: ['zh', 'ja', 'en'] });
    await publisher.publishIndex();
    return publisher;
  }

  it('holds both kinds from one index when nothing is held back', async () => {
    const client = new Client(await mixed());
    expect(await client.sync()).toMatchObject({ status: 'complete' });
    expect(await client.ids()).toEqual(['JFX-188', 'JFX-204', 'ani-yoru-no-eki/e01', 'ani-yoru-no-eki/e02']);
    expect((await client.memory.list()).map((r) => r.kind).sort()).toEqual([
      'animation',
      'animation',
      'live-action',
      'live-action',
    ]);
  });

  it('holds only what is selected, and fetches the rest when the selection widens', async () => {
    const publisher = await mixed();
    const client = new Client(publisher);
    const liveAction = await client.sync({ select: (entry) => entry.kind === 'live-action' });
    expect(liveAction).toMatchObject({ status: 'complete' });
    expect(await client.ids()).toEqual(['JFX-188', 'JFX-204']);
    expect(client.host.downloads).toHaveLength(2);

    client.host.forget();
    expect(await client.sync()).toMatchObject({ status: 'complete', unchanged: 2 });
    expect(client.host.downloads).toHaveLength(2);
    expect(await client.ids()).toHaveLength(4);

    // And lets go of it again when the selection narrows.
    const narrowed = expectApplied(await client.sync({ select: (entry) => entry.kind === 'live-action' }));
    expect(narrowed.removed.map((r) => [r.id, r.reason]).sort()).toEqual([
      ['ani-yoru-no-eki/e01', 'unselected'],
      ['ani-yoru-no-eki/e02', 'unselected'],
    ]);
    expect(await client.ids()).toEqual(['JFX-188', 'JFX-204']);
  });

  it('never asks for a package of a kind it does not know', async () => {
    const publisher = await library(['JFX-204']);
    await publisher.addBytes('doc-1', json({ schema: 9, kind: 'documentary' }), { kind: 'documentary' });
    await publisher.publishIndex();
    const client = new Client(publisher);
    expect(await client.sync()).toMatchObject({ status: 'complete', failed: [] });
    expect(client.host.downloads).toEqual([pathOf(publisher, 'JFX-204')]);
    expect(await client.ids()).toEqual(['JFX-204']);
  });
});

describe('shards', () => {
  const MANY = Array.from({ length: 14 }, (_, i) => `JFX-${800 + i}`);
  const SHARD = 2048;

  async function sharded(ids: readonly string[] = MANY) {
    const publisher = await Publisher.create();
    for (const id of ids) await publisher.add(id, { cues: 2 + (Number(id.slice(-1)) % 4) });
    const { index } = await publisher.publishIndex({ shardSize: SHARD });
    return { publisher, index };
  }

  const shardsNeeded = (index: SubtitleIndex) => index.shards!.files.map((hash) => `s/${hash}`);

  it('fetches whole shards and never a single package', async () => {
    const { publisher, index } = await sharded();
    expect(index.shards!.files.length).toBeGreaterThan(3);
    const client = new Client(publisher);
    const result = expectApplied(await client.sync({ mode: 'shards', concurrency: 1 }));
    expect(result).toMatchObject({ status: 'complete', mode: 'shards', failed: [] });
    expect(client.host.downloads).toEqual(shardsNeeded(index));
    expect(client.host.requests.some((path) => path.startsWith('p/'))).toBe(false);
    expect(result.bytesFetched).toBe(index.shards!.files.length * SHARD);
    await expectInSync(client);
  });

  it('asks the fetch for exactly the fixed length of a shard', async () => {
    const { publisher } = await sharded();
    const client = new Client(publisher);
    const asked = new Set<number>();
    await client.sync({
      mode: 'shards',
      fetch: (request) => {
        if (request.path.startsWith('s/')) asked.add(request.maxBytes);
        return client.host.fetch(request);
      },
    });
    expect([...asked]).toEqual([SHARD]);
  });

  it('ends with the same store as a sync by single packages', async () => {
    const { publisher } = await sharded();
    const byShards = new Client(publisher);
    const byPackages = new Client(publisher);
    await byShards.sync({ mode: 'shards' });
    await byPackages.sync();
    const sorted = async (client: Client) => (await client.memory.list()).sort((a, b) => a.id.localeCompare(b.id));
    expect(await sorted(byShards)).toEqual(await sorted(byPackages));
    for (const id of MANY) expect(await byShards.memory.read(id)).toEqual(await byPackages.memory.read(id));
  });

  it('stores copies, not views into a shard', async () => {
    const { publisher } = await sharded();
    const client = new Client(publisher);
    const hooked = new HookedStorage(client.memory);
    client.storage = hooked;
    const lengths: boolean[] = [];
    hooked.beforeWrite = (record, bytes) => lengths.push(bytes.buffer.byteLength === record.size);
    await client.sync({ mode: 'shards' });
    expect(lengths).toHaveLength(MANY.length);
    expect(lengths.every(Boolean)).toBe(true);
  });

  it('reports progress by shard, counting the packages each one brought', async () => {
    const { publisher, index } = await sharded();
    const client = new Client(publisher);
    await client.sync({ mode: 'shards', concurrency: 1 });
    const files = index.shards!.files.length;
    const progress = client.events.filter((e) => e.type === 'progress');
    expect(progress).toHaveLength(files);
    expect(progress.at(-1)).toEqual({
      type: 'progress',
      packagesDone: MANY.length,
      packagesTotal: MANY.length,
      bytesDone: files * SHARD,
      bytesTotal: files * SHARD,
    });
    expect(client.events.find((e) => e.type === 'plan')).toMatchObject({ download: MANY.length, bytes: files * SHARD });
  });

  it('refuses a tampered shard as a whole, and fetches it again the next time', async () => {
    const { publisher, index } = await sharded();
    const client = new Client(publisher);
    const target = `s/${index.shards!.files[1]}`;
    const inSecond = index.entries.filter((e) => e.shard![0] === 1).map((e) => e.id);
    // One bit of the padding at the very end: every package in the shard is intact.
    client.host.intercept = (path, bytes) => (path === target ? flipBit(bytes!, SHARD * 8 - 1) : bytes);
    const first = expectApplied(await client.sync({ mode: 'shards' }));
    expect(first.status).toBe('partial');
    expect(first.failed.map((f) => f.id)).toEqual(inSecond);
    expect(first.failed.every((f) => f.reason === 'hash' && f.detail.startsWith('shard 1: '))).toBe(true);
    expect(await client.ids()).toEqual(MANY.filter((id) => !inSecond.includes(id)));
    await expectGenuine(client);

    client.host.intercept = (_path, bytes) => bytes;
    client.host.forget();
    expect(await client.sync({ mode: 'shards' })).toMatchObject({ status: 'complete' });
    expect(client.host.downloads).toEqual([target]);
    await expectInSync(client);
  });

  it('refuses a shard of another length, and one that could not be fetched', async () => {
    const { publisher, index } = await sharded();
    const client = new Client(publisher);
    const [first, second] = shardsNeeded(index);
    client.host.intercept = (path, bytes) => {
      if (path === first) return bytes!.subarray(0, SHARD - 1);
      if (path === second) throw new Error('connection lost');
      return bytes;
    };
    const result = expectApplied(await client.sync({ mode: 'shards' }));
    const reasons = new Map(result.failed.map((f) => [f.id, f.reason]));
    for (const entry of index.entries) {
      const expected = entry.shard![0] === 0 ? 'size' : entry.shard![0] === 1 ? 'fetch' : undefined;
      expect(reasons.get(entry.id), entry.id).toBe(expected);
    }
    await expectGenuine(client);
  });

  it('refuses a shard that is genuine but another one', async () => {
    const { publisher, index } = await sharded();
    const client = new Client(publisher);
    const [first, second] = shardsNeeded(index);
    const other = publisher.files.get(second!)!;
    client.host.intercept = (path, bytes) => (path === first ? other : bytes);
    const result = expectApplied(await client.sync({ mode: 'shards' }));
    expect(result.failed.length).toBeGreaterThan(0);
    expect(result.failed.every((f) => f.reason === 'hash')).toBe(true);
    await expectGenuine(client);
  });

  it('refuses a package that the publisher put at the wrong place in a shard', async () => {
    const publisher = await Publisher.create();
    await publisher.add('JFX-204');
    await publisher.add('JFX-188');
    await publisher.publishIndex({
      shardSize: SHARD,
      edit: (index) => {
        index.entries = index.entries.map((e) => (e.id === 'JFX-188' ? { ...e, shard: [0, e.shard![1] + 1] } : e));
      },
    });
    const client = new Client(publisher);
    const result = expectApplied(await client.sync({ mode: 'shards' }));
    expect(result.failed).toMatchObject([{ id: 'JFX-188', reason: 'hash' }]);
    expect(await client.ids()).toEqual(['JFX-204']);
  });

  it('will not fall back to single packages when the index has no shards', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    const result = await client.sync({ mode: 'shards' });
    expect(result).toMatchObject({ status: 'refused', stage: 'index', reason: 'no-shards' });
    expect(client.host.downloads).toEqual([]);
    expect(client.memory.count).toBe(0);
  });

  it('after an update fetches only the shards in which something changed', async () => {
    const { publisher } = await sharded();
    const client = new Client(publisher);
    await client.sync({ mode: 'shards' });
    await publisher.add(MANY[0]!, { cues: 2 });
    publisher.withdraw(MANY[9]!);
    const { index } = await publisher.publishIndex({ shardSize: SHARD });
    client.host.forget();
    const result = expectApplied(await client.sync({ mode: 'shards' }));
    expect(result).toMatchObject({ status: 'complete', removed: [{ id: MANY[9] }] });
    expect(result.stored.map((s) => s.id)).toEqual([MANY[0]]);
    const changed = index.entries.find((e) => e.id === MANY[0])!.shard![0];
    expect(client.host.downloads).toEqual([`s/${index.shards!.files[changed]}`]);
    await expectInSync(client);
  });

  it('can change mode between syncs without fetching anything twice', async () => {
    const { publisher } = await sharded();
    const client = new Client(publisher);
    await client.sync({ mode: 'shards' });
    client.host.forget();
    expect(await client.sync({ mode: 'packages' })).toMatchObject({ status: 'complete', unchanged: MANY.length });
    expect(client.host.downloads).toEqual([]);
  });

  it('resumes an interrupted sync by fetching only the shards still needed', async () => {
    const { publisher, index } = await sharded();
    const client = new Client(publisher);
    const signal = { aborted: false };
    let shards = 0;
    const first = expectApplied(
      await client.sync({
        mode: 'shards',
        concurrency: 1,
        signal,
        onEvent: (event) => void (event.type === 'progress' && ++shards === 2 && (signal.aborted = true)),
      }),
    );
    expect(first.status).toBe('aborted');
    client.host.forget();
    expect(await client.sync({ mode: 'shards', concurrency: 1 })).toMatchObject({ status: 'complete' });
    expect(client.host.downloads).toEqual(shardsNeeded(index).slice(2));
    await expectInSync(client);
  });
});

describe('an audit', () => {
  it('finds a package damaged on disk and fetches it again', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    // The disk loses a bit of one package behind the storage's back.
    const record = (await client.memory.list()).find((r) => r.id === 'JFX-188')!;
    await client.memory.write(record, flipBit((await client.memory.read('JFX-188'))!, 99));

    client.host.forget();
    expect(await client.sync()).toMatchObject({ status: 'complete', stored: [], unchanged: 5 });
    expect(client.host.downloads).toEqual([]);

    const audited = expectApplied(await client.sync({ audit: true }));
    expect(audited).toMatchObject({ status: 'complete', unchanged: 4 });
    expect(audited.stored).toEqual([{ id: 'JFX-188', revision: 1, previous: record }]);
    expect(client.host.downloads).toEqual([pathOf(publisher, 'JFX-188')]);
    await expectInSync(client);
  });

  it('removes a damaged package that has been withdrawn in the meantime', async () => {
    const publisher = await library();
    const client = new Client(publisher);
    await client.sync();
    const record = (await client.memory.list()).find((r) => r.id === 'JFX-171')!;
    await client.memory.write(record, new Uint8Array(record.size));
    publisher.withdraw('JFX-171');
    await publisher.publishIndex();
    const result = expectApplied(await client.sync({ audit: true }));
    expect(result).toMatchObject({ status: 'complete', removed: [{ id: 'JFX-171', reason: 'withdrawn' }], stored: [] });
    await expectInSync(client);
  });
});

describe('a library that is stored packed', () => {
  it('stores the packed form it verified and reads the package through the unpacker', async () => {
    const turn = (bytes: Uint8Array) => bytes.map((byte) => byte ^ 0xff);
    const publisher = await Publisher.create();
    const packed = turn(json(makePackage('JFX-204')));
    await publisher.addBytes('JFX-204', packed);
    await publisher.publishIndex();
    const client = new Client(publisher);

    expect(await client.sync()).toMatchObject({ status: 'partial', failed: [{ id: 'JFX-204', reason: 'unreadable' }] });
    expect(await client.sync({ decode: turn })).toMatchObject({ status: 'complete' });
    expect(await client.memory.read('JFX-204')).toEqual(packed);
    expect((await client.memory.list())[0]).toMatchObject({ size: packed.length, sha256: await sha256(packed) });
  });
});

describe('paths', () => {
  it('asks where it is told to', async () => {
    const publisher = await library(['JFX-204']);
    const hash = publisher.packages.get('JFX-204')!.sha256;
    const files = new Map([
      ['v1/keys', publisher.files.get('keys.signed')!],
      ['v1/index', publisher.files.get('index.signed')!],
      [`v1/packages/${hash.slice(0, 2)}/${hash}.json`, publisher.files.get(`p/${hash}`)!],
    ]);
    const requests: string[] = [];
    const client = new Client(publisher);
    const result = await client.sync({
      paths: { keys: 'v1/keys', index: 'v1/index', package: (h) => `v1/packages/${h.slice(0, 2)}/${h}.json` },
      fetch: async ({ path }) => {
        requests.push(path);
        const bytes = files.get(path);
        if (!bytes) throw new Error(`404 ${path}`);
        return bytes;
      },
    });
    expect(result).toMatchObject({ status: 'complete' });
    expect(requests).toEqual([...files.keys()]);
  });
});
