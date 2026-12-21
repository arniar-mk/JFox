import type { ContentKind } from '@jfox/subtitle-core';
import { parseTimestamp, refuse, type Refused } from './document';
import type { IndexEntry, SubtitleIndex } from './schema';
import type { StoredPackage } from './storage';

/*
 * The planner: what has to happen so that the local store holds exactly the
 * packages the index lists as active (and the caller selects). Pure and
 * synchronous; it reads no clock and touches no storage.
 */

/** `packages`: one request per package, by hash. `shards`: whole fixed-size shards only. */
export type SyncMode = 'packages' | 'shards';

/**
 * Why a package that is held locally must go.
 * - `withdrawn`: the index lists it as withdrawn.
 * - `superseded`: withdrawn, and another entry has taken its place (`successor`).
 * - `unlisted`: the index does not list it at all.
 * - `unselected`: active in the index, but not selected, or of a kind this client does not know.
 */
export type RemovalReason = 'withdrawn' | 'superseded' | 'unlisted' | 'unselected';

export interface PlannedRemoval {
  readonly id: string;
  readonly reason: RemovalReason;
  /** The active entry that replaces it, following `supersededBy` to its end; otherwise `null`. */
  readonly successor: string | null;
}

export interface PlannedReplacement {
  readonly entry: IndexEntry;
  /** What is held now under the same id, with other bytes. */
  readonly from: StoredPackage;
}

/** One request to the host and the entries it brings. */
export type PlannedFetch =
  | {
      readonly type: 'package';
      readonly sha256: string;
      readonly size: number;
      readonly entries: readonly [IndexEntry];
    }
  | {
      readonly type: 'shard';
      /** Position in `index.shards.files`. */
      readonly file: number;
      readonly sha256: string;
      readonly size: number;
      /** The entries wanted from this shard; it may hold others. */
      readonly entries: readonly IndexEntry[];
    };

export interface SyncPlan {
  /** The index version the plan leads to. */
  readonly version: number;
  readonly mode: SyncMode;
  /** Not held locally. In index order. */
  readonly download: readonly IndexEntry[];
  /** Held locally with other bytes: a new revision, or damage found by an audit. In index order. */
  readonly replace: readonly PlannedReplacement[];
  /** Held locally and not to be kept. In the order of the local list. */
  readonly remove: readonly PlannedRemoval[];
  /** Packages already held with exactly the listed bytes. */
  readonly unchanged: number;
  /** What goes over the wire for `download` and `replace`. */
  readonly fetches: readonly PlannedFetch[];
  /** Total size of `fetches`. */
  readonly bytes: number;
}

export interface LocalLibrary {
  /** `SyncState.indexVersion`: the newest index version accepted so far; 0 for none. */
  readonly indexVersion: number;
  /**
   * `SyncState.indexSha256`: the payload hash of the index accepted at `indexVersion`. Given, an
   * index of that version with another payload is refused (`equivocation`).
   */
  readonly indexSha256?: string | null;
  readonly packages: readonly StoredPackage[];
}

export interface PlanOptions {
  /** Epoch milliseconds, for the expiry. */
  readonly now: number;
  /**
   * The payload hash `verifyIndex` returned for this index. Needed when `LocalLibrary.indexSha256`
   * is given and the versions are the same; without it such an index is refused.
   */
  readonly payloadSha256?: string;
  /** Default `packages`. */
  readonly mode?: SyncMode;
  /**
   * Which active entries to hold; default all of them. The rule is strict:
   * what is not selected is not kept. To keep what is already there, select it.
   */
  readonly select?: (entry: IndexEntry) => boolean;
}

/**
 * - `rollback`: the index is older than one already accepted.
 * - `equivocation`: the version already accepted, with other content.
 * - `expired`: past its expiry on this device's clock.
 * - `no-shards`: shards were asked for and the index offers none. Never answered with single packages.
 */
export type PlanRefusal = 'rollback' | 'equivocation' | 'expired' | 'no-shards';

export type PlanResult = { readonly ok: true; readonly plan: SyncPlan } | Refused<PlanRefusal>;

// A record, so that a kind added to subtitle-core does not compile until it is listed here.
const KNOWN_KINDS: Readonly<Record<ContentKind, true>> = { 'live-action': true, animation: true };

/** Whether this client can hold packages of the entry's kind. */
export function isKnownKind(kind: string): kind is ContentKind {
  return Object.hasOwn(KNOWN_KINDS, kind);
}

/**
 * Compares what is held locally with a verified index. An index of the same
 * version as the last one is accepted if it is the same index, which is how an
 * interrupted sync goes on: what is already stored is left alone and only the
 * rest is planned.
 */
export function planSync(local: LocalLibrary, index: SubtitleIndex, options: PlanOptions): PlanResult {
  // Both comparisons are written so that a number that is not one (NaN from a broken clock or a
  // damaged state) refuses instead of slipping through.
  if (!(index.version >= local.indexVersion)) {
    return refuse('rollback', `index version ${index.version} is older than ${local.indexVersion}`);
  }
  const remembered = local.indexSha256 ?? null;
  if (index.version === local.indexVersion && remembered !== null && options.payloadSha256 !== remembered) {
    return refuse('equivocation', `index version ${index.version} was accepted with other content`);
  }
  const expires = parseTimestamp(index.expires);
  if (expires === null || !(options.now < expires)) return refuse('expired', `index expired at ${index.expires}`);
  const mode = options.mode ?? 'packages';
  const shards = index.shards ?? null;
  if (mode === 'shards' && shards === null) return refuse('no-shards', 'the index offers no shards');

  const select = options.select;
  const held = new Map<string, StoredPackage>();
  for (const record of local.packages) held.set(record.id, record);

  const byId = new Map<string, IndexEntry>();
  const wanted = new Set<string>();
  const download: IndexEntry[] = [];
  const replace: PlannedReplacement[] = [];
  let unchanged = 0;
  for (const entry of index.entries) {
    byId.set(entry.id, entry);
    if (entry.status !== 'active' || !isKnownKind(entry.kind) || (select !== undefined && !select(entry))) continue;
    wanted.add(entry.id);
    const from = held.get(entry.id);
    if (from === undefined) download.push(entry);
    else if (from.sha256 !== entry.sha256) replace.push({ entry, from });
    else unchanged++;
  }

  const remove: PlannedRemoval[] = [];
  for (const id of held.keys()) {
    if (wanted.has(id)) continue;
    const entry = byId.get(id);
    if (entry === undefined) remove.push({ id, reason: 'unlisted', successor: null });
    else if (entry.status === 'active') remove.push({ id, reason: 'unselected', successor: null });
    else {
      const successor = successorOf(entry, byId);
      remove.push({ id, reason: successor === null ? 'withdrawn' : 'superseded', successor });
    }
  }

  const fetches: PlannedFetch[] = [];
  let bytes = 0;
  if (shards === null || mode === 'packages') {
    const add = (entry: IndexEntry) => {
      fetches.push({ type: 'package', sha256: entry.sha256, size: entry.size, entries: [entry] });
      bytes += entry.size;
    };
    download.forEach(add);
    for (const { entry } of replace) add(entry);
  } else {
    const perFile = new Map<number, IndexEntry[]>();
    const add = (entry: IndexEntry) => {
      // checkIndex has made sure every active entry of an index with shards has a place in one.
      const file = entry.shard![0];
      const group = perFile.get(file);
      if (group === undefined) perFile.set(file, [entry]);
      else group.push(entry);
    };
    download.forEach(add);
    for (const { entry } of replace) add(entry);
    for (const file of Array.from(perFile.keys()).sort((a, b) => a - b)) {
      fetches.push({
        type: 'shard',
        file,
        sha256: shards.files[file]!,
        size: shards.size,
        entries: perFile.get(file)!,
      });
      bytes += shards.size;
    }
  }

  return { ok: true, plan: { version: index.version, mode, download, replace, remove, unchanged, fetches, bytes } };
}

/** The active entry at the end of an entry's `supersededBy` chain, if the chain has one. */
function successorOf(entry: IndexEntry, byId: ReadonlyMap<string, IndexEntry>): string | null {
  const seen = new Set<string>([entry.id]);
  let current: IndexEntry | undefined = entry;
  while (current !== undefined && current.status !== 'active') {
    const next: string | null | undefined = current.supersededBy;
    if (next === undefined || next === null || seen.has(next)) return null;
    seen.add(next);
    current = byId.get(next);
  }
  return current === undefined ? null : current.id;
}
