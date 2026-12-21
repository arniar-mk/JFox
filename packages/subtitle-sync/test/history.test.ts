import { describe, expect, it } from 'vitest';
import {
  parseSignedFile,
  utf8Decode,
  type StoredPackage,
  type SyncMode,
  type SyncResult,
  type SyncState,
} from '../src/index';
import {
  Client,
  HOUR,
  NOW,
  Publisher,
  activeIds,
  createRandom,
  flipBit,
  iso,
  json,
  sha256,
  signFile,
  type Random,
  type TestKey,
} from './helpers';

/*
 * Whole histories instead of single cases: a publisher that adds, re-issues,
 * withdraws, supersedes and drops packages and changes its keys, and a client
 * that syncs in between over a host that fails, lies, replays old files, serves
 * a second copy of a version or is cut off. Whatever happens, the store must
 * only ever hold genuine packages that the accepted index lists as active, and
 * a clean sync must end in the publisher's library exactly.
 */

const SHARD = 2048;

/** What the histories ran into, so that the last test can tell a property that held from one that was never tried. */
const seen = {
  histories: { packages: 0, shards: 0 },
  status: { complete: 0, partial: 0, aborted: 0, refused: 0, unavailable: 0 },
  refusedAsRequired: 0,
  equivocations: 0,
  removed: 0,
  replaced: 0,
  failed: new Map<string, number>(),
  keyChanges: 0,
};

interface World {
  readonly random: Random;
  readonly publisher: Publisher;
  readonly client: Client;
  readonly mode: SyncMode;
  /** Every signed index and key statement ever published, for replays. */
  readonly oldIndexes: { version: number; file: Uint8Array }[];
  readonly oldStatements: { version: number; file: Uint8Array }[];
  /** A key change that no statement has announced yet: the next one has to wait for it. */
  pendingRotation: boolean;
  /**
   * The client may hold a second copy of the newest statement or index (one the publisher signed
   * twice under the same version); only a newer version brings it back to the genuine one.
   */
  forkedKeys: boolean;
  forkedIndex: boolean;
  serial: number;
}

async function publish(world: World): Promise<void> {
  const { publisher } = world;
  const { index, file } = await publisher.publishIndex({ shardSize: SHARD });
  world.oldIndexes.push({ version: index.version, file });
  world.forkedIndex = false;
}

async function publishKeys(world: World): Promise<void> {
  const file = await world.publisher.publishKeys();
  world.oldStatements.push({ version: world.publisher.keysVersion, file });
  world.pendingRotation = false;
  world.forkedKeys = false;
}

/** A few things a publisher does between two issues of the index. */
async function edit(world: World): Promise<void> {
  const { random, publisher } = world;
  // A client may have taken a second copy of the newest statement: the publisher moves on to a new version.
  if (world.forkedKeys) await publishKeys(world);
  const steps = 1 + random.int(4);
  for (let step = 0; step < steps; step++) {
    const active = publisher.active;
    const roll = random.next();
    if (roll < 0.3 || active.length === 0) {
      const kind = random.chance(0.25) ? 'animation' : 'live-action';
      const languages = random.chance(0.3) ? ['zh', 'ja', 'en'] : ['zh', 'ja'];
      await publisher.add(`JFX-${900 + world.serial++}`, { kind, languages, cues: 1 + random.int(5) });
    } else if (roll < 0.55) {
      const target = random.pick(active);
      await publisher.add(target.id, { kind: target.kind as 'live-action', cues: 1 + random.int(5) });
    } else if (roll < 0.7) {
      publisher.withdraw(random.pick(active).id);
    } else if (roll < 0.8) {
      const target = random.pick(active);
      const successor = await publisher.add(`JFX-${900 + world.serial++}`, { cues: 1 + random.int(5) });
      publisher.withdraw(target.id, successor.id);
    } else if (roll < 0.88) {
      publisher.drop(random.pick(active).id);
    } else if (!world.pendingRotation) {
      const old: TestKey = publisher.current;
      seen.keyChanges++;
      await publisher.rotate();
      world.pendingRotation = true;
      if (random.chance(0.4)) publisher.revoked = [...publisher.revoked, old.publicKey];
      // Often the statement follows at once; sometimes the next key signs for a while first.
      if (publisher.revoked.includes(old.publicKey) || random.chance(0.6)) await publishKeys(world);
    }
  }
  await publish(world);
}

type Fault =
  | 'none'
  | 'flaky'
  | 'lying'
  | 'replayed-index'
  | 'replayed-keys'
  | 'forked-index'
  | 'forked-keys'
  | 'broken-index'
  | 'stopped';
const FAULTS: readonly Fault[] = [
  'none',
  'none',
  'flaky',
  'lying',
  'replayed-index',
  'replayed-keys',
  'forked-index',
  'forked-keys',
  'broken-index',
  'stopped',
];

const isDownload = (path: string): boolean => path.startsWith('p/') || path.startsWith('s/');

/** One sync under one kind of trouble. Returns what the client did and what would make it wrong. */
async function syncUnder(
  world: World,
  fault: Fault,
): Promise<{ result: SyncResult; mustRefuse: boolean; reason: string | null }> {
  const { random, client, mode, publisher } = world;
  const stopAfter = fault === 'stopped' ? random.int(4) : Infinity;
  const signal = { aborted: stopAfter === 0 };
  let mustRefuse = false;
  let reason: string | null = null;
  const state = (await client.memory.readState()) ?? { indexVersion: 0, keysVersion: 0 };
  client.host.intercept = (_path, bytes) => bytes;

  if (fault === 'flaky') {
    client.host.intercept = (path, bytes) => {
      if (isDownload(path) && random.chance(0.35)) throw new Error('connection lost');
      return bytes;
    };
  } else if (fault === 'lying') {
    client.host.intercept = (path, bytes) =>
      isDownload(path) && bytes && random.chance(0.35) ? flipBit(bytes, random.int(bytes.length * 8)) : bytes;
  } else if (fault === 'replayed-index') {
    const old = random.pick(world.oldIndexes);
    mustRefuse = old.version < state.indexVersion;
    client.host.intercept = (path, bytes) => (path === 'index.signed' ? old.file : bytes);
  } else if (fault === 'replayed-keys') {
    const old = random.pick(world.oldStatements);
    mustRefuse = old.version < state.keysVersion;
    client.host.intercept = (path, bytes) => (path === 'keys.signed' ? old.file : bytes);
  } else if (fault === 'forked-index' || fault === 'forked-keys') {
    // Another copy of a version, signed as genuinely as the first, with another expiry: of the version
    // the client holds if it holds one (which it must refuse), else of the newest (which it takes).
    const keys = fault === 'forked-keys';
    const held = keys ? state.keysVersion : state.indexVersion;
    const issued = keys ? world.oldStatements : world.oldIndexes;
    const original = held > 0 ? issued.find((old) => old.version === held)! : issued.at(-1)!;
    const document = JSON.parse(utf8Decode(parseSignedFile(original.file)!.payload)!) as { expires: string };
    document.expires = iso(Date.parse(document.expires) + (1 + world.serial++) * HOUR);
    // The index under whatever key the publisher signs with now: the statement on the host names it.
    const file = await signFile(json(document), keys ? publisher.root : publisher.current);
    if (held > 0) {
      mustRefuse = true;
      reason = 'equivocation';
    } else if (keys) world.forkedKeys = true;
    else world.forkedIndex = true;
    client.host.intercept = (path, bytes) => (path === (keys ? 'keys.signed' : 'index.signed') ? file : bytes);
  } else if (fault === 'broken-index') {
    mustRefuse = true;
    client.host.intercept = (path, bytes) =>
      path === 'index.signed' ? flipBit(bytes!, random.int(bytes!.length * 8)) : bytes;
  }

  let stored = 0;
  const result = await client.sync({
    mode,
    concurrency: 1 + random.int(4),
    signal,
    onEvent: (event) => {
      if (event.type === 'stored' && ++stored >= stopAfter) signal.aborted = true;
    },
  });
  return { result, mustRefuse, reason };
}

async function snapshot(client: Client): Promise<{ records: StoredPackage[]; state: SyncState | null }> {
  const records = (await client.memory.list()).sort((a, b) => a.id.localeCompare(b.id));
  return { records, state: await client.memory.readState() };
}

async function history(seed: number): Promise<void> {
  const random = createRandom(seed);
  const publisher = await Publisher.create();
  const world: World = {
    random,
    publisher,
    client: new Client(publisher),
    mode: random.chance(0.4) ? 'shards' : 'packages',
    oldIndexes: [],
    oldStatements: [{ version: 1, file: publisher.files.get('keys.signed')! }],
    pendingRotation: false,
    forkedKeys: false,
    forkedIndex: false,
    serial: 0,
  };
  const { client } = world;
  seen.histories[world.mode]++;
  for (let i = 0; i < 3 + random.int(5); i++)
    await publisher.add(`JFX-${900 + world.serial++}`, { cues: 1 + random.int(5) });
  await publish(world);

  const rounds = 10;
  for (let round = 0; round < rounds; round++) {
    const at = `seed ${seed}, round ${round}`;
    if (round > 0) await edit(world);
    const before = await snapshot(client);
    const fault = random.pick(FAULTS);
    const { result, mustRefuse, reason } = await syncUnder(world, fault);
    const after = await snapshot(client);
    const where = `${at}, ${fault}: ${result.status}`;
    seen.status[result.status]++;

    if (mustRefuse) {
      expect(result.status, where).toBe('refused');
      if (reason !== null) expect(result, where).toMatchObject({ reason });
      seen.refusedAsRequired++;
    }
    if (result.status === 'refused' && result.reason === 'equivocation') seen.equivocations++;

    // Versions never go back.
    expect(after.state?.indexVersion ?? 0, where).toBeGreaterThanOrEqual(before.state?.indexVersion ?? 0);
    expect(after.state?.keysVersion ?? 0, where).toBeGreaterThanOrEqual(before.state?.keysVersion ?? 0);
    expect(after.state?.appliedVersion ?? 0, where).toBeLessThanOrEqual(after.state?.indexVersion ?? 0);

    // Whatever is stored is a file the publisher issued, under the hash its record names.
    for (const record of after.records) {
      const bytes = (await client.memory.read(record.id))!;
      expect(await sha256(bytes), `${where}: ${record.id}`).toBe(record.sha256);
      expect(publisher.issued.has(record.sha256), `${where}: ${record.id}`).toBe(true);
    }

    if (result.status === 'refused' || result.status === 'unavailable') {
      // Nothing was accepted, so nothing may have moved.
      expect(after.records, where).toEqual(before.records);
      continue;
    }

    seen.removed += result.removed.length;
    seen.replaced += result.stored.filter((change) => change.previous !== null).length;
    for (const failure of result.failed) seen.failed.set(failure.reason, (seen.failed.get(failure.reason) ?? 0) + 1);

    // The index was accepted: nothing it withdraws or does not list may be left, even if the
    // downloads failed or were stopped.
    const active = new Map(result.index.entries.filter((e) => e.status === 'active').map((e) => [e.id, e]));
    for (const record of after.records)
      expect(active.has(record.id), `${where}: ${record.id} is still held`).toBe(true);
    expect(after.state?.indexVersion, where).toBe(Math.max(result.index.version, before.state?.indexVersion ?? 0));

    if (result.status === 'complete') {
      expect(
        after.records.map((r) => [r.id, r.sha256]),
        where,
      ).toEqual([...active.values()].map((e) => [e.id, e.sha256]).sort((a, b) => a[0]!.localeCompare(b[0]!)));
      expect(after.state, where).toMatchObject({ appliedVersion: result.index.version, syncedAt: NOW });
    } else {
      // Not complete: the completed version is not moved.
      expect(after.state?.appliedVersion, where).toBe(before.state?.appliedVersion ?? 0);
    }
  }

  // The trouble ends. One clean sync, and the store is the publisher's library.
  if (world.pendingRotation || world.forkedKeys) await publishKeys(world);
  if (world.forkedIndex) await publish(world);
  client.host.intercept = (_path, bytes) => bytes;
  const final = await client.sync({ mode: world.mode });
  expect(final.status, `seed ${seed}, final`).toBe('complete');
  expect(await client.ids(), `seed ${seed}, final`).toEqual(activeIds(publisher));
  for (const record of await client.memory.list()) {
    expect(await client.memory.read(record.id)).toEqual(publisher.packages.get(record.id)!.bytes);
  }
  // And a second one has nothing to fetch.
  client.host.forget();
  expect(await client.sync({ mode: world.mode })).toMatchObject({ status: 'complete', stored: [], removed: [] });
  expect(client.host.downloads).toEqual([]);
}

describe('any history of a library, over a host that fails, lies and replays', () => {
  const seeds = Array.from({ length: 60 }, (_, i) => 1000 + i);
  for (let batch = 0; batch < seeds.length; batch += 10) {
    it(`keeps the store genuine and in step (seeds ${seeds[batch]} to ${seeds[batch + 9]})`, async () => {
      for (const seed of seeds.slice(batch, batch + 10)) await history(seed);
    });
  }

  it('ran into every kind of trouble often enough to mean something', () => {
    // Only when the histories above ran: with a test filter there is nothing to count.
    if (seen.histories.packages + seen.histories.shards < seeds.length) return;
    // Far below what the seeds produce (277 complete, 74 partial, 27 stopped, 222 refused, 101 of them
    // as equivocation, at the time of writing): the point is that no branch above went untried, not the
    // exact count.
    expect(seen.histories.packages).toBeGreaterThan(10);
    expect(seen.histories.shards).toBeGreaterThan(10);
    expect(seen.status.complete).toBeGreaterThan(100);
    expect(seen.status.partial).toBeGreaterThan(30);
    expect(seen.status.aborted).toBeGreaterThan(10);
    expect(seen.status.refused).toBeGreaterThan(60);
    expect(seen.refusedAsRequired).toBeGreaterThan(60);
    expect(seen.equivocations).toBeGreaterThan(30);
    expect(seen.removed).toBeGreaterThan(100);
    expect(seen.replaced).toBeGreaterThan(50);
    expect(seen.failed.get('fetch')).toBeGreaterThan(20);
    expect(seen.failed.get('hash')).toBeGreaterThan(20);
    expect(seen.keyChanges).toBeGreaterThan(30);
  });
});
