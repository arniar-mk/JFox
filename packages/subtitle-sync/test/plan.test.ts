import { describe, expect, it } from 'vitest';
import {
  checkIndex,
  isKnownKind,
  planSync,
  type IndexEntry,
  type StoredPackage,
  type SubtitleIndex,
  type SyncPlan,
} from '../src/index';
import { DAY, HOUR, NOW, createRandom, iso, platform, type Random } from './helpers';

/** A hash that stands for "the bytes of this id at this revision". */
const hashOf = (id: string, revision: number): string => {
  let h = 2166136261;
  for (const char of `${id}@${revision}`) h = Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0').repeat(8);
};

const entry = (id: string, revision = 1, extra: Partial<IndexEntry> = {}): IndexEntry => ({
  id,
  kind: 'live-action',
  revision,
  sha256: hashOf(id, revision),
  size: 60_000 + revision,
  languages: ['zh', 'ja'],
  status: 'active',
  ...extra,
});

const held = (id: string, revision = 1, extra: Partial<StoredPackage> = {}): StoredPackage => ({
  id,
  kind: 'live-action',
  revision,
  sha256: hashOf(id, revision),
  size: 60_000 + revision,
  languages: ['zh', 'ja'],
  ...extra,
});

const indexOf = (version: number, entries: IndexEntry[], extra: Partial<SubtitleIndex> = {}): SubtitleIndex => ({
  type: 'jfox.subtitle-index',
  schema: 1,
  version,
  issued: iso(NOW - HOUR),
  expires: iso(NOW + 14 * DAY),
  entries,
  ...extra,
});

const plan = (
  packages: StoredPackage[],
  index: SubtitleIndex,
  options: Partial<Parameters<typeof planSync>[2]> & { indexVersion?: number } = {},
): SyncPlan => {
  const { indexVersion = 0, ...rest } = options;
  const result = planSync({ indexVersion, packages }, index, { now: NOW, ...rest });
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.plan;
};

const ids = (entries: readonly IndexEntry[]) => entries.map((e) => e.id);

describe('planSync', () => {
  it('downloads every active entry on a first sync and nothing that is withdrawn', () => {
    const index = indexOf(1, [entry('JFX-204'), entry('JFX-188', 2), entry('JFX-199', 1, { status: 'withdrawn' })]);
    const result = plan([], index);
    expect(ids(result.download)).toEqual(['JFX-204', 'JFX-188']);
    expect(result).toMatchObject({ version: 1, mode: 'packages', replace: [], remove: [], unchanged: 0 });
    expect(result.fetches).toEqual([
      { type: 'package', sha256: hashOf('JFX-204', 1), size: 60_001, entries: [index.entries[0]] },
      { type: 'package', sha256: hashOf('JFX-188', 2), size: 60_002, entries: [index.entries[1]] },
    ]);
    expect(result.bytes).toBe(120_003);
  });

  it('plans nothing when everything is held', () => {
    const result = plan([held('JFX-204'), held('JFX-188', 2)], indexOf(1, [entry('JFX-204'), entry('JFX-188', 2)]));
    expect(result).toMatchObject({ download: [], replace: [], remove: [], unchanged: 2, fetches: [], bytes: 0 });
  });

  it('replaces a package whose bytes have changed and says what was there', () => {
    const local = [held('JFX-204', 3), held('JFX-188')];
    const result = plan(local, indexOf(2, [entry('JFX-204', 4), entry('JFX-188')]));
    expect(result.replace).toEqual([{ entry: entry('JFX-204', 4), from: local[0] }]);
    expect(result).toMatchObject({ download: [], remove: [], unchanged: 1, bytes: 60_004 });
  });

  it('follows the index when the publisher goes back to an earlier revision', () => {
    const result = plan([held('JFX-204', 4)], indexOf(9, [entry('JFX-204', 3)]), { indexVersion: 8 });
    expect(ids(result.replace.map((r) => r.entry))).toEqual(['JFX-204']);
  });

  it('removes what the index withdraws', () => {
    const index = indexOf(2, [entry('JFX-204'), entry('JFX-199', 1, { status: 'withdrawn' })]);
    const result = plan([held('JFX-204'), held('JFX-199')], index);
    expect(result.remove).toEqual([{ id: 'JFX-199', reason: 'withdrawn', successor: null }]);
    expect(result).toMatchObject({ download: [], replace: [], unchanged: 1, fetches: [] });
  });

  it('removes a withdrawn package even when the tombstone still lists the bytes that are held', () => {
    const result = plan([held('JFX-199', 2)], indexOf(2, [entry('JFX-199', 2, { status: 'withdrawn' })]));
    expect(result.remove).toEqual([{ id: 'JFX-199', reason: 'withdrawn', successor: null }]);
  });

  it('names the successor of a superseded package and fetches it', () => {
    const index = indexOf(2, [entry('JFX-199', 1, { status: 'withdrawn', supersededBy: 'JFX-231' }), entry('JFX-231')]);
    const result = plan([held('JFX-199')], index);
    expect(result.remove).toEqual([{ id: 'JFX-199', reason: 'superseded', successor: 'JFX-231' }]);
    expect(ids(result.download)).toEqual(['JFX-231']);
  });

  it('follows a chain of successors to the entry that is active', () => {
    const index = indexOf(3, [
      entry('a', 1, { status: 'withdrawn', supersededBy: 'b' }),
      entry('b', 1, { status: 'withdrawn', supersededBy: 'c' }),
      entry('c'),
    ]);
    expect(plan([held('a'), held('b')], index).remove).toEqual([
      { id: 'a', reason: 'superseded', successor: 'c' },
      { id: 'b', reason: 'superseded', successor: 'c' },
    ]);
  });

  it('treats a chain that ends withdrawn, or runs in a circle, as a plain withdrawal', () => {
    const deadEnd = indexOf(3, [
      entry('a', 1, { status: 'withdrawn', supersededBy: 'b' }),
      entry('b', 1, { status: 'withdrawn' }),
    ]);
    expect(plan([held('a')], deadEnd).remove).toEqual([{ id: 'a', reason: 'withdrawn', successor: null }]);
    const circle = indexOf(3, [
      entry('a', 1, { status: 'withdrawn', supersededBy: 'b' }),
      entry('b', 1, { status: 'withdrawn', supersededBy: 'a' }),
    ]);
    expect(checkIndex(circle)).toEqual([]);
    expect(plan([held('a'), held('b')], circle).remove).toEqual([
      { id: 'a', reason: 'withdrawn', successor: null },
      { id: 'b', reason: 'withdrawn', successor: null },
    ]);
  });

  it('removes what the index no longer lists at all', () => {
    const result = plan([held('JFX-204'), held('JFX-150')], indexOf(2, [entry('JFX-204')]));
    expect(result.remove).toEqual([{ id: 'JFX-150', reason: 'unlisted', successor: null }]);
  });

  it('holds exactly what is selected', () => {
    const index = indexOf(1, [
      entry('JFX-204'),
      entry('JFX-188'),
      entry('ani-yoru-no-eki/e01', 1, { kind: 'animation' }),
      entry('ani-yoru-no-eki/e02', 1, { kind: 'animation' }),
    ]);
    const liveAction = (e: IndexEntry) => e.kind === 'live-action';
    const first = plan([held('ani-yoru-no-eki/e01', 1, { kind: 'animation' })], index, { select: liveAction });
    expect(ids(first.download)).toEqual(['JFX-204', 'JFX-188']);
    expect(first.remove).toEqual([{ id: 'ani-yoru-no-eki/e01', reason: 'unselected', successor: null }]);
    // The same index with nothing held back: both kinds live side by side.
    expect(ids(plan([], index).download)).toHaveLength(4);
    expect(plan([], index, { select: () => false })).toMatchObject({ download: [], fetches: [], bytes: 0 });
  });

  it('never asks select about a withdrawn entry', () => {
    const asked: string[] = [];
    plan([held('JFX-199')], indexOf(1, [entry('JFX-204'), entry('JFX-199', 1, { status: 'withdrawn' })]), {
      select: (e) => {
        asked.push(e.id);
        return true;
      },
    });
    expect(asked).toEqual(['JFX-204']);
  });

  it('leaves entries of a kind it does not know alone, and does not keep them', () => {
    const index = indexOf(1, [entry('JFX-204'), entry('doc-1', 1, { kind: 'documentary' })]);
    expect(isKnownKind('documentary')).toBe(false);
    expect(isKnownKind('animation')).toBe(true);
    expect(ids(plan([], index).download)).toEqual(['JFX-204']);
    const local = [held('doc-1', 1, { kind: 'documentary' as StoredPackage['kind'] })];
    expect(plan(local, index).remove).toEqual([{ id: 'doc-1', reason: 'unselected', successor: null }]);
  });

  it('is not confused by ids and kinds that are names of object members', () => {
    const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
    for (const name of names) expect(isKnownKind(name), name).toBe(false);
    const index = indexOf(2, [
      ...names.map((name) => entry(name)),
      entry('odd-kind', 1, { kind: 'constructor' }),
      entry('valueOf', 1, { status: 'withdrawn', supersededBy: '__proto__' }),
    ]);
    expect(checkIndex(index)).toEqual([]);
    const result = plan([held('__proto__', 2), held('valueOf'), held('toString')], index);
    expect(ids(result.download)).toEqual(['constructor', 'hasOwnProperty']);
    expect(ids(result.replace.map((r) => r.entry))).toEqual(['__proto__']);
    expect(result.remove).toEqual([{ id: 'valueOf', reason: 'superseded', successor: '__proto__' }]);
    expect(result.unchanged).toBe(1);
  });

  it('refuses an index older than the one already accepted', () => {
    const index = indexOf(41, [entry('JFX-204')]);
    expect(planSync({ indexVersion: 42, packages: [] }, index, { now: NOW })).toMatchObject({
      ok: false,
      reason: 'rollback',
    });
    // The same version again is how an interrupted sync goes on.
    expect(planSync({ indexVersion: 41, packages: [] }, index, { now: NOW }).ok).toBe(true);
    expect(planSync({ indexVersion: 40, packages: [] }, index, { now: NOW }).ok).toBe(true);
  });

  it('refuses an index from the moment it expires', () => {
    const expires = NOW + 14 * DAY;
    const index = indexOf(1, [entry('JFX-204')]);
    expect(planSync({ indexVersion: 0, packages: [] }, index, { now: expires - 1 }).ok).toBe(true);
    expect(planSync({ indexVersion: 0, packages: [] }, index, { now: expires })).toMatchObject({
      ok: false,
      reason: 'expired',
    });
    expect(planSync({ indexVersion: 0, packages: [] }, index, { now: expires + 365 * DAY })).toMatchObject({
      reason: 'expired',
    });
  });

  it('refuses an index whose expiry it cannot read, rather than keep it for ever', () => {
    const index = { ...indexOf(1, []), expires: 'never' };
    expect(planSync({ indexVersion: 0, packages: [] }, index, { now: NOW })).toMatchObject({ reason: 'expired' });
  });

  it('refuses when the clock or the remembered version is not a number at all', () => {
    const index = indexOf(3, [entry('JFX-204')]);
    expect(planSync({ indexVersion: 0, packages: [] }, index, { now: Number.NaN })).toMatchObject({
      reason: 'expired',
    });
    expect(planSync({ indexVersion: Number.NaN, packages: [] }, index, { now: NOW })).toMatchObject({
      reason: 'rollback',
    });
    const damaged = { indexVersion: undefined as unknown as number, packages: [] };
    expect(planSync(damaged, index, { now: NOW })).toMatchObject({ ok: false, reason: 'rollback' });
  });

  it('refuses other content under the index version already accepted, and takes the same content again', () => {
    const index = indexOf(41, [entry('JFX-204')]);
    const accepted = hashOf('index', 41);
    const other = hashOf('index', 410);
    const local = { indexVersion: 41, indexSha256: accepted, packages: [] };
    expect(planSync(local, index, { now: NOW, payloadSha256: other })).toMatchObject({
      ok: false,
      reason: 'equivocation',
    });
    expect(planSync(local, index, { now: NOW, payloadSha256: accepted }).ok).toBe(true);
    // Remembered but not given: there is nothing to compare with, so it is refused rather than let through.
    expect(planSync(local, index, { now: NOW })).toMatchObject({ ok: false, reason: 'equivocation' });
    // A newer index may say anything; a caller that remembers no hash asks for no comparison.
    expect(planSync(local, indexOf(42, [entry('JFX-204')]), { now: NOW, payloadSha256: other }).ok).toBe(true);
    expect(planSync({ indexVersion: 41, indexSha256: null, packages: [] }, index, { now: NOW }).ok).toBe(true);
    expect(planSync({ indexVersion: 41, packages: [] }, index, { now: NOW, payloadSha256: other }).ok).toBe(true);
  });

  it('reports rollback before equivocation, and equivocation before expiry', () => {
    const local = { indexVersion: 5, indexSha256: hashOf('index', 5), packages: [] };
    const expired = { ...indexOf(5, []), expires: iso(NOW - DAY), issued: iso(NOW - 2 * DAY) };
    const other = hashOf('index', 50);
    expect(planSync(local, { ...expired, version: 4 }, { now: NOW, payloadSha256: other })).toMatchObject({
      reason: 'rollback',
    });
    expect(planSync(local, expired, { now: NOW, payloadSha256: other })).toMatchObject({ reason: 'equivocation' });
  });

  it('reports rollback before expiry: an old index is first of all old', () => {
    const index = { ...indexOf(3, []), expires: iso(NOW - DAY), issued: iso(NOW - 2 * DAY) };
    expect(planSync({ indexVersion: 5, packages: [] }, index, { now: NOW })).toMatchObject({ reason: 'rollback' });
  });

  describe('with shards', () => {
    const files = [hashOf('shard', 0), hashOf('shard', 1), hashOf('shard', 2)];
    const index = indexOf(
      1,
      [
        entry('a', 1, { shard: [0, 0] }),
        entry('b', 1, { shard: [2, 0] }),
        entry('c', 1, { shard: [0, 70_000] }),
        entry('d', 1, { shard: [1, 0] }),
        entry('e', 1, { status: 'withdrawn' }),
      ],
      { shards: { size: 200_000, files } },
    );

    it('fetches whole shards, each once, and only those that hold something wanted', () => {
      const result = plan([held('d')], index, { mode: 'shards' });
      expect(result.mode).toBe('shards');
      expect(ids(result.download)).toEqual(['a', 'b', 'c']);
      expect(result.fetches).toEqual([
        { type: 'shard', file: 0, sha256: files[0], size: 200_000, entries: [index.entries[0], index.entries[2]] },
        { type: 'shard', file: 2, sha256: files[2], size: 200_000, entries: [index.entries[1]] },
      ]);
      expect(result.bytes).toBe(400_000);
    });

    it('still fetches single packages when that is the mode', () => {
      const result = plan([], index);
      expect(result.fetches.map((f) => f.type)).toEqual(['package', 'package', 'package', 'package']);
    });

    it('fetches the shard of a package that is replaced', () => {
      const result = plan([held('a'), held('b', 7), held('c'), held('d')], index, { mode: 'shards' });
      expect(result.fetches).toMatchObject([{ type: 'shard', file: 2, entries: [{ id: 'b' }] }]);
    });

    it('refuses rather than fall back to single packages when the index has no shards', () => {
      const plain = indexOf(1, [entry('a')]);
      expect(planSync({ indexVersion: 0, packages: [] }, plain, { now: NOW, mode: 'shards' })).toMatchObject({
        ok: false,
        reason: 'no-shards',
      });
      expect(
        planSync({ indexVersion: 0, packages: [] }, { ...plain, shards: null }, { now: NOW, mode: 'shards' }),
      ).toMatchObject({ ok: false, reason: 'no-shards' });
    });
  });

  it('does not change what it is given', () => {
    const index = indexOf(2, [entry('JFX-204', 2), entry('JFX-199', 1, { status: 'withdrawn' })]);
    const local = [held('JFX-204'), held('JFX-199')];
    const before = JSON.stringify([index, local]);
    plan(local, index);
    expect(JSON.stringify([index, local])).toBe(before);
  });
});

// Properties, over random libraries and random local states.

const KINDS = ['live-action', 'live-action', 'live-action', 'animation', 'documentary'] as const;

function randomWorld(random: Random): { index: SubtitleIndex; local: StoredPackage[] } {
  const count = random.int(40);
  const entries: IndexEntry[] = [];
  for (let i = 0; i < count; i++) {
    const withdrawn = random.chance(0.2);
    entries.push(
      entry(`t-${i}`, 1 + random.int(4), {
        kind: random.pick(KINDS),
        status: withdrawn ? 'withdrawn' : 'active',
        ...(withdrawn && count > 1 && random.chance(0.5)
          ? { supersededBy: `t-${(i + 1 + random.int(count - 1)) % count}` }
          : {}),
      }),
    );
  }
  const local: StoredPackage[] = [];
  for (const e of entries) {
    if (!isKnownKind(e.kind) || !random.chance(0.6)) continue;
    // Held at the listed revision, or at another one.
    local.push(held(e.id, random.chance(0.6) ? e.revision : e.revision + 1, { kind: e.kind }));
  }
  for (let i = 0; i < random.int(5); i++) local.push(held(`gone-${i}`));
  return { index: indexOf(1 + random.int(50), random.shuffle(entries)), local: random.shuffle(local) };
}

/** What the store holds after a plan has been carried out in full. */
function apply(local: readonly StoredPackage[], result: SyncPlan): Map<string, string> {
  const store = new Map(local.map((record) => [record.id, record.sha256]));
  for (const removal of result.remove) store.delete(removal.id);
  for (const fetch of result.fetches) for (const e of fetch.entries) store.set(e.id, e.sha256);
  return store;
}

describe('planSync, for any library and any local state', () => {
  const rounds = 300;

  it('leads to exactly the selected active entries, each with the listed bytes', () => {
    const random = createRandom(51);
    for (let round = 0; round < rounds; round++) {
      const { index, local } = randomWorld(random);
      expect(checkIndex(index), `round ${round}`).toEqual([]);
      const selectOdd = random.chance(0.3);
      const select = selectOdd ? (e: IndexEntry) => e.revision % 2 === 1 : undefined;
      const result = plan(local, index, { select });
      const wanted = new Map(
        index.entries
          .filter((e) => e.status === 'active' && isKnownKind(e.kind) && (!select || select(e)))
          .map((e) => [e.id, e.sha256]),
      );
      expect(apply(local, result), `round ${round}`).toEqual(wanted);
    }
  });

  it('puts every held package in exactly one of kept, replaced and removed', () => {
    const random = createRandom(52);
    for (let round = 0; round < rounds; round++) {
      const { index, local } = randomWorld(random);
      const result = plan(local, index);
      const replaced = new Set(result.replace.map((r) => r.entry.id));
      const removed = new Set(result.remove.map((r) => r.id));
      const fetched = new Set(result.download.map((e) => e.id));
      for (const id of replaced) expect(removed.has(id) || fetched.has(id)).toBe(false);
      for (const id of removed) expect(fetched.has(id)).toBe(false);
      expect(result.unchanged + replaced.size + removed.size, `round ${round}`).toBe(local.length);
      // Each wanted entry is fetched exactly once.
      const units = result.fetches.flatMap((f) => f.entries.map((e) => e.id));
      expect(units.sort()).toEqual([...fetched, ...replaced].sort());
      expect(result.bytes).toBe(result.fetches.reduce((sum, f) => sum + f.size, 0));
    }
  });

  it('never keeps a package the index withdraws or does not list', () => {
    const random = createRandom(53);
    for (let round = 0; round < rounds; round++) {
      const { index, local } = randomWorld(random);
      const after = apply(local, plan(local, index));
      const active = new Set(index.entries.filter((e) => e.status === 'active').map((e) => e.id));
      for (const id of after.keys()) expect(active.has(id), `round ${round}: ${id}`).toBe(true);
    }
  });

  it('has nothing left to do once a plan has been carried out', () => {
    const random = createRandom(54);
    for (let round = 0; round < rounds; round++) {
      const { index, local } = randomWorld(random);
      const after = apply(local, plan(local, index));
      const kinds = new Map(index.entries.map((e) => [e.id, e.kind]));
      const records = Array.from(after, ([id, sha256]) =>
        held(id, 1, { sha256, kind: kinds.get(id) as StoredPackage['kind'] }),
      );
      const again = plan(records, index, { indexVersion: index.version });
      expect(again, `round ${round}`).toMatchObject({ download: [], replace: [], remove: [], fetches: [], bytes: 0 });
      expect(again.unchanged).toBe(records.length);
    }
  });

  it('names as successor only an active entry of the same index', () => {
    const random = createRandom(55);
    let superseded = 0;
    for (let round = 0; round < rounds; round++) {
      const { index, local } = randomWorld(random);
      const byId = new Map(index.entries.map((e) => [e.id, e]));
      for (const removal of plan(local, index).remove) {
        expect(removal.reason === 'superseded').toBe(removal.successor !== null);
        if (removal.successor === null) continue;
        superseded++;
        expect(byId.get(removal.successor)?.status).toBe('active');
        expect(removal.successor).not.toBe(removal.id);
      }
    }
    expect(superseded).toBeGreaterThan(20);
  });
});

describe('planSync, at the size of the library', () => {
  /** A library in which a fifth of what is held has moved on, and a few titles were withdrawn. */
  const library = (count: number) => {
    const random = createRandom(count);
    const entries: IndexEntry[] = [];
    const local: StoredPackage[] = [];
    for (let i = 0; i < count; i++) {
      const id = `JFX-${String(i).padStart(4, '0')}`;
      const revision = 1 + random.int(5);
      const withdrawn = random.chance(0.03);
      entries.push(entry(id, revision, { status: withdrawn ? 'withdrawn' : 'active' }));
      if (random.chance(0.9)) local.push(held(id, random.chance(0.8) ? revision : revision + 1));
    }
    return { index: indexOf(7, entries), local };
  };

  const fastest = (runs: number, work: () => void): number => {
    let best = Infinity;
    for (let run = 0; run < runs; run++) {
      const start = platform.performance.now();
      work();
      best = Math.min(best, platform.performance.now() - start);
    }
    return best;
  };

  it('plans a 1,000-entry index in a few milliseconds', () => {
    const { index, local } = library(1000);
    const result = plan(local, index);
    expect(result.unchanged + result.replace.length + result.download.length).toBeGreaterThan(900);
    expect(result.remove.length).toBeGreaterThan(5);
    // Measured at well under a tenth of a millisecond; the bound leaves room for a busy machine.
    expect(fastest(30, () => plan(local, index))).toBeLessThan(3);
  });

  it('checks a 1,000-entry index in a few milliseconds', () => {
    const { index } = library(1000);
    const parsed: unknown = JSON.parse(JSON.stringify(index));
    expect(checkIndex(parsed)).toEqual([]);
    expect(fastest(30, () => checkIndex(parsed))).toBeLessThan(5);
  });

  it('plans a 10,000-entry index well inside one frame of video', () => {
    const { index, local } = library(10_000);
    expect(fastest(10, () => plan(local, index))).toBeLessThan(20);
  });
});
