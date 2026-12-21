import type { ContentKind } from '@jfox/subtitle-core';
import { asBytes } from './bytes';
import type { SyncCrypto } from './crypto';
import { errorMessage } from './document';
import { verifyKeyStatement, type KeyRefusal } from './keys';
import { sliceShard, verifyPackage, verifyShard, type PackageOptions, type PackageRefusal } from './package';
import {
  planSync,
  type PlanRefusal,
  type PlannedFetch,
  type PlannedRemoval,
  type RemovalReason,
  type SyncMode,
} from './plan';
import { verifyIndex, type IndexEntry, type IndexRefusal, type SubtitleIndex } from './schema';
import {
  auditStorage,
  EMPTY_SYNC_STATE,
  isSyncState,
  type StoredPackage,
  type SyncState,
  type SyncStorage,
} from './storage';

/*
 * The runner: key statement, index, plan, removals, downloads. The only way
 * out to the network is the `fetch` it is given. It keeps no state of its own
 * between runs: the storage is the checkpoint, so a sync that was cut short
 * goes on where it stopped when `runSync` is called again.
 */

/** What an `AbortSignal` has in common with anything else that can say "stop". */
export interface AbortSignalLike {
  readonly aborted: boolean;
}

export interface FetchRequest {
  /** Relative to wherever the library is published; see `SyncPaths`. */
  readonly path: string;
  /** The answer is refused if it is longer: stop reading there. For a package or a shard it is the exact length. */
  readonly maxBytes: number;
  /** `SyncOptions.signal`, passed on so that a request in flight can be dropped. */
  readonly signal?: AbortSignalLike;
}

/**
 * Fetches one static file and resolves with its bytes; rejects when it cannot.
 * Retrying, caching and time-outs belong here, not in the library.
 */
export type FetchBytes = (request: FetchRequest) => Promise<Uint8Array>;

export interface SyncPaths {
  readonly keys: string;
  readonly index: string;
  readonly package: (sha256: string) => string;
  readonly shard: (sha256: string) => string;
}

export const DEFAULT_SYNC_PATHS: SyncPaths = {
  keys: 'keys.signed',
  index: 'index.signed',
  package: (sha256) => `p/${sha256}`,
  shard: (sha256) => `s/${sha256}`,
};

export const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 32;
/** A key statement is a few hundred bytes. */
export const MAX_KEYS_BYTES = 16 * 1024;
/** About 250 bytes an entry: room for a library far past ten thousand titles. */
export const DEFAULT_MAX_INDEX_BYTES = 32 * 1024 * 1024;

export interface SyncOptions {
  readonly fetch: FetchBytes;
  readonly storage: SyncStorage;
  readonly crypto: SyncCrypto;
  /** The root public keys the app ships with (base64). */
  readonly rootKeys: readonly string[];
  /** Epoch milliseconds; default `Date.now`. */
  readonly now?: () => number;
  /** Default `packages`. `shards` never asks for a single package. */
  readonly mode?: SyncMode;
  /** Requests in flight at once, 1 to 32 (a number past either end is taken as that end); default 4. */
  readonly concurrency?: number;
  /** Which active entries to hold; default all. Strict, see `PlanOptions.select`. */
  readonly select?: (entry: IndexEntry) => boolean;
  readonly paths?: Partial<SyncPaths>;
  /** See `PackageOptions.decode`. */
  readonly decode?: PackageOptions['decode'];
  /** Re-hash what is stored before planning and fetch again what is damaged. Default false. */
  readonly audit?: boolean;
  /** Stops the downloads; what is stored stays, and the next run goes on from there. */
  readonly signal?: AbortSignalLike;
  readonly onEvent?: (event: SyncEvent) => void;
  /** The longest index file taken; default `DEFAULT_MAX_INDEX_BYTES`, also for a value that is not a number. */
  readonly maxIndexBytes?: number;
}

export type SyncEvent =
  | { readonly type: 'keys'; readonly version: number }
  | { readonly type: 'index'; readonly version: number; readonly entries: number }
  | {
      readonly type: 'plan';
      readonly download: number;
      readonly replace: number;
      readonly remove: number;
      readonly unchanged: number;
      readonly bytes: number;
    }
  | { readonly type: 'removed'; readonly id: string; readonly reason: RemovalReason }
  | { readonly type: 'stored'; readonly id: string; readonly revision: number; readonly replaced: boolean }
  | { readonly type: 'failed'; readonly id: string; readonly reason: FailureReason; readonly detail: string }
  | {
      /** After every request that has ended, whether its packages were stored or failed. */
      readonly type: 'progress';
      readonly packagesDone: number;
      readonly packagesTotal: number;
      readonly bytesDone: number;
      readonly bytesTotal: number;
    };

/** `fetch`: the request failed. `storage`: the storage refused the write or the removal. */
export type FailureReason = PackageRefusal | 'fetch' | 'storage';

export interface SyncFailure {
  readonly id: string;
  readonly reason: FailureReason;
  readonly detail: string;
}

export interface StoredChange {
  readonly id: string;
  readonly revision: number;
  /** What was held under this id before; `null` for a package that is new here. */
  readonly previous: StoredPackage | null;
}

/** The index was accepted and applied as far as it went. */
export interface AppliedSync {
  /**
   * - `complete`: the store now holds exactly what the index lists (and was selected).
   * - `partial`: some packages failed; they are in `failed`, and the next run tries them again.
   * - `aborted`: stopped by `signal` before every download had started.
   */
  readonly status: 'complete' | 'partial' | 'aborted';
  readonly index: SubtitleIndex;
  readonly mode: SyncMode;
  readonly stored: readonly StoredChange[];
  readonly removed: readonly PlannedRemoval[];
  readonly failed: readonly SyncFailure[];
  readonly unchanged: number;
  /** Bytes of packages or shards received in this run, including those that then failed a check. */
  readonly bytesFetched: number;
}

/**
 * The key statement or the index was there and was turned down. No package
 * was touched. (A newer key statement that was accepted just before an index
 * was refused stays remembered.)
 */
export interface RefusedSync {
  readonly status: 'refused';
  readonly stage: 'keys' | 'index';
  readonly reason: KeyRefusal | IndexRefusal | PlanRefusal;
  readonly detail: string;
}

/**
 * Something the sync needs was not there: the key statement or the index
 * could not be fetched, the storage failed or holds a state that is not valid,
 * the platform could not do the work (no Ed25519, a `select` that throws), or
 * another sync is still running on the same storage (`busy`; nothing was done).
 */
export interface UnavailableSync {
  readonly status: 'unavailable';
  readonly stage: 'keys' | 'index' | 'storage' | 'platform' | 'busy';
  readonly detail: string;
}

export type SyncResult = AppliedSync | RefusedSync | UnavailableSync;

/** Storages with a sync running on them, in this process. */
const running = new WeakSet<object>();

/**
 * One sync. Always resolves; what went wrong is in the result.
 *
 * Order: the key statement is fetched and checked against the root keys; the
 * index is fetched and checked against the statement; the plan is made, which
 * is where an older or an expired index is refused; packages that must go are
 * removed, before anything is downloaded; then the downloads run, each stored
 * as soon as it has been verified.
 *
 * While it runs, another `runSync` on the same storage object resolves at once
 * with `busy`: two syncs over one store would undo each other's removals, and
 * the one that ends last would write back the versions it started with.
 */
export async function runSync(options: SyncOptions): Promise<SyncResult> {
  // Optional chaining for a caller in JavaScript: the promise resolves whatever it is given.
  const storage: unknown = (options as SyncOptions | undefined)?.storage;
  if (typeof storage !== 'object' || storage === null) return unavailable('storage', 'no storage was given');
  if (running.has(storage)) return unavailable('busy', 'another sync is running on this storage');
  running.add(storage);
  try {
    return await run(options);
  } catch (error) {
    return unavailable('platform', error);
  } finally {
    running.delete(storage);
  }
}

const unavailable = (stage: UnavailableSync['stage'], error: unknown): UnavailableSync => ({
  status: 'unavailable',
  stage,
  detail: errorMessage(error),
});

const refused = (stage: RefusedSync['stage'], reason: RefusedSync['reason'], detail: string): RefusedSync => ({
  status: 'refused',
  stage,
  reason,
  detail,
});

function concurrencyOf(value: number | undefined): number {
  if (value === undefined || Number.isNaN(value)) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.min(MAX_CONCURRENCY, Math.floor(value)));
}

async function run(options: SyncOptions): Promise<SyncResult> {
  const { storage, crypto, signal } = options;
  const now = options.now ?? Date.now;
  const paths: SyncPaths = { ...DEFAULT_SYNC_PATHS, ...options.paths };
  const mode = options.mode ?? 'packages';
  const maxIndexBytes =
    options.maxIndexBytes === undefined || Number.isNaN(options.maxIndexBytes)
      ? DEFAULT_MAX_INDEX_BYTES
      : options.maxIndexBytes;
  const aborted = () => signal?.aborted === true;
  const emit = (event: SyncEvent) => {
    try {
      options.onEvent?.(event);
    } catch {
      // A listener that throws must not stop a sync.
    }
  };
  const fetchBytes = async (path: string, maxBytes: number): Promise<Uint8Array> => {
    const bytes = asBytes(await options.fetch({ path, maxBytes, signal }));
    if (bytes === null) throw new TypeError(`fetch of ${path} did not resolve with bytes`);
    return bytes;
  };

  let remembered: unknown;
  try {
    remembered = await storage.readState();
  } catch (error) {
    return unavailable('storage', error);
  }
  // `null` is a fresh install, and nothing else is: a state that was lost must not start over at zero.
  if (remembered !== null && !isSyncState(remembered)) {
    return unavailable('storage', 'the stored sync state is not valid');
  }
  let state: SyncState = remembered ?? EMPTY_SYNC_STATE;

  // The key statement, against the root keys.
  let keysFile: Uint8Array;
  try {
    keysFile = await fetchBytes(paths.keys, MAX_KEYS_BYTES);
  } catch (error) {
    return unavailable('keys', error);
  }
  if (keysFile.length > MAX_KEYS_BYTES) return refused('keys', 'malformed', `longer than ${MAX_KEYS_BYTES} bytes`);
  const keys = await verifyKeyStatement(keysFile, {
    rootKeys: options.rootKeys,
    crypto,
    now: now(),
    trustedVersion: state.keysVersion,
    trustedSha256: state.keysSha256,
  });
  if (!keys.ok) return refused('keys', keys.reason, keys.detail);
  if (keys.statement.version > state.keysVersion) {
    // Remembered before anything else happens: from here on neither an older statement nor another
    // copy of this one can bring a key back.
    state = { ...state, keysVersion: keys.statement.version, keysSha256: keys.sha256 };
    try {
      await storage.writeState(state);
    } catch (error) {
      return unavailable('storage', error);
    }
  }
  emit({ type: 'keys', version: keys.statement.version });

  // The index, against the statement.
  let indexFile: Uint8Array;
  try {
    indexFile = await fetchBytes(paths.index, maxIndexBytes);
  } catch (error) {
    return unavailable('index', error);
  }
  if (indexFile.length > maxIndexBytes) return refused('index', 'malformed', `longer than ${maxIndexBytes} bytes`);
  const verified = await verifyIndex(indexFile, { keys: keys.statement, crypto });
  if (!verified.ok) return refused('index', verified.reason, verified.detail);
  const index = verified.index;

  // The plan, against what is held.
  let held: StoredPackage[];
  let damaged: ReadonlySet<string>;
  try {
    held = await storage.list();
    damaged = new Set(options.audit ? await auditStorage(storage, crypto) : []);
  } catch (error) {
    return unavailable('storage', error);
  }
  const previous = new Map<string, StoredPackage>();
  for (const record of held) previous.set(record.id, record);
  // A damaged package is planned as one held with other bytes: replaced if still listed, removed if not.
  const packages = damaged.size === 0 ? held : held.map((r) => (damaged.has(r.id) ? { ...r, sha256: '' } : r));
  const planned = planSync({ indexVersion: state.indexVersion, indexSha256: state.indexSha256, packages }, index, {
    now: now(),
    payloadSha256: verified.sha256,
    mode,
    select: options.select,
  });
  if (!planned.ok) return refused('index', planned.reason, planned.detail);
  const plan = planned.plan;
  if (index.version > state.indexVersion) {
    state = { ...state, indexVersion: index.version, indexSha256: verified.sha256 };
    try {
      await storage.writeState(state);
    } catch (error) {
      return unavailable('storage', error);
    }
  }
  emit({ type: 'index', version: index.version, entries: index.entries.length });
  emit({
    type: 'plan',
    download: plan.download.length,
    replace: plan.replace.length,
    remove: plan.remove.length,
    unchanged: plan.unchanged,
    bytes: plan.bytes,
  });

  const stored: StoredChange[] = [];
  const removed: PlannedRemoval[] = [];
  const failed: SyncFailure[] = [];
  const fail = (id: string, reason: FailureReason, detail: string) => {
    failed.push({ id, reason, detail });
    emit({ type: 'failed', id, reason, detail });
  };

  // Removals first: a withdrawn package goes even if every download after this fails or is stopped.
  for (const removal of plan.remove) {
    try {
      await storage.remove(removal.id);
    } catch (error) {
      fail(removal.id, 'storage', errorMessage(error));
      continue;
    }
    removed.push(removal);
    emit({ type: 'removed', id: removal.id, reason: removal.reason });
  }

  const packagesTotal = plan.download.length + plan.replace.length;
  let packagesDone = 0;
  let bytesDone = 0;
  let bytesFetched = 0;
  let unitsEnded = 0;
  /** Errors that are neither the network's nor the storage's: the platform itself. */
  const fatal: unknown[] = [];

  /** Verifies one package and stores it. `bytes` must not be a view into something larger. */
  const store = async (entry: IndexEntry, bytes: Uint8Array): Promise<void> => {
    const checked = await verifyPackage(bytes, entry, crypto, { decode: options.decode });
    if (!checked.ok) return fail(entry.id, checked.reason, checked.detail);
    const record: StoredPackage = {
      id: entry.id,
      // The planner wants only kinds this client knows.
      kind: entry.kind as ContentKind,
      revision: entry.revision,
      sha256: entry.sha256,
      size: entry.size,
      languages: [...entry.languages],
    };
    try {
      await storage.write(record, bytes);
    } catch (error) {
      return fail(entry.id, 'storage', errorMessage(error));
    }
    const before = previous.get(entry.id) ?? null;
    stored.push({ id: entry.id, revision: entry.revision, previous: before });
    emit({ type: 'stored', id: entry.id, revision: entry.revision, replaced: before !== null });
  };

  const work = async (unit: PlannedFetch): Promise<void> => {
    let bytes: Uint8Array;
    try {
      bytes = await fetchBytes(
        unit.type === 'package' ? paths.package(unit.sha256) : paths.shard(unit.sha256),
        unit.size,
      );
    } catch (error) {
      // A request dropped because the sync was stopped is not a failure of the package.
      if (aborted()) return;
      for (const entry of unit.entries) fail(entry.id, 'fetch', errorMessage(error));
      return ended(unit);
    }
    bytesFetched += bytes.length;
    if (unit.type === 'package') {
      await store(unit.entries[0], bytes);
    } else {
      const shard = await verifyShard(bytes, index.shards!, unit.file, crypto);
      for (const entry of unit.entries) {
        if (!shard.ok) {
          fail(entry.id, shard.reason, `shard ${unit.file}: ${shard.detail}`);
          continue;
        }
        const slice = sliceShard(bytes, entry);
        if (slice === null) fail(entry.id, 'size', `shard ${unit.file}: the entry lies outside it`);
        // A copy: the storage must not hold on to the whole shard through a view of it.
        else await store(entry, slice.slice());
      }
    }
    ended(unit);
  };

  const ended = (unit: PlannedFetch): void => {
    unitsEnded++;
    packagesDone += unit.entries.length;
    bytesDone += unit.size;
    emit({ type: 'progress', packagesDone, packagesTotal, bytesDone, bytesTotal: plan.bytes });
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    while (fatal.length === 0 && !aborted()) {
      const unit = plan.fetches[next++];
      if (unit === undefined) return;
      try {
        await work(unit);
      } catch (error) {
        // The other workers finish the request they hold and take no new one.
        fatal.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrencyOf(options.concurrency), plan.fetches.length) }, worker));
  if (fatal.length > 0) return unavailable('platform', fatal[0]);

  const status = unitsEnded < plan.fetches.length ? 'aborted' : failed.length > 0 ? 'partial' : 'complete';
  if (status === 'complete') {
    state = { ...state, appliedVersion: index.version, syncedAt: now() };
    try {
      await storage.writeState(state);
    } catch (error) {
      return unavailable('storage', error);
    }
  }
  return { status, index, mode, stored, removed, failed, unchanged: plan.unchanged, bytesFetched };
}
