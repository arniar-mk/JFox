import type { ContentKind, LanguageCode } from '@jfox/subtitle-core';
import { sha256Hex, type SyncCrypto } from './crypto';
import { isSha256 } from './document';

/*
 * Where the library keeps what it has downloaded. The desktop backend supplies
 * the real one (files on disk); `MemoryStorage` is the reference and what the
 * tests run on.
 */

/** What is known about a package that is held locally. */
export interface StoredPackage {
  readonly id: string;
  readonly kind: ContentKind;
  readonly revision: number;
  /** Lowercase hex SHA-256 of the stored bytes. */
  readonly sha256: string;
  readonly size: number;
  readonly languages: readonly LanguageCode[];
}

/** What a client remembers between syncs. All of it is small. */
export interface SyncState {
  /** Version of the newest key statement accepted; 0 for none. An older statement is refused. */
  readonly keysVersion: number;
  /**
   * Lowercase hex SHA-256 of that statement's signed payload; `null` exactly when `keysVersion`
   * is 0. Another statement under the same version is refused.
   */
  readonly keysSha256: string | null;
  /** Version of the newest index accepted; 0 for none. An older index is refused. */
  readonly indexVersion: number;
  /** The same for the index; `null` exactly when `indexVersion` is 0. */
  readonly indexSha256: string | null;
  /** Version of the last index that was applied completely; 0 for none. */
  readonly appliedVersion: number;
  /** When that happened, epoch milliseconds; `null` before the first complete sync. */
  readonly syncedAt: number | null;
}

export const EMPTY_SYNC_STATE: SyncState = {
  keysVersion: 0,
  keysSha256: null,
  indexVersion: 0,
  indexSha256: null,
  appliedVersion: 0,
  syncedAt: null,
};

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A hash for every version accepted, and none before the first. */
const isRemembered = (version: number, sha256: unknown): boolean =>
  version === 0 ? sha256 === null : isSha256(sha256);

/**
 * Whether a value read back from storage is a state the sync can rely on. The
 * two versions and their hashes are what stands between a client and a
 * replayed or a second copy of a file, so a state that does not hold them is
 * an error, never a reason to start from zero.
 */
export function isSyncState(value: unknown): value is SyncState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Partial<Record<keyof SyncState, unknown>>;
  return (
    isCount(state.keysVersion) &&
    isRemembered(state.keysVersion, state.keysSha256) &&
    isCount(state.indexVersion) &&
    isRemembered(state.indexVersion, state.indexSha256) &&
    isCount(state.appliedVersion) &&
    state.appliedVersion <= state.indexVersion &&
    (state.syncedAt === null || (typeof state.syncedAt === 'number' && Number.isFinite(state.syncedAt)))
  );
}

/**
 * The contract:
 * - `write` is atomic: after it resolves the package with that id is the new
 *   one; if it fails or the process dies, it is still the old one or absent,
 *   never half of either.
 * - `list` reports only packages that `write` has completed.
 * - `remove` of an id that is not there resolves.
 * - Name files by `sha256`, never by `id`: an id is text from the index.
 * - One sync at a time on one storage. `runSync` turns a second one away while
 *   it runs on the same object (`busy`), but it cannot see two objects over
 *   the same files, or another process.
 */
export interface SyncStorage {
  /** `null` on a fresh install, and only then: a state that was lost must not read as a fresh install. */
  readState(): Promise<SyncState | null>;
  writeState(state: SyncState): Promise<void>;
  list(): Promise<StoredPackage[]>;
  /** The package's bytes exactly as they were written, or `null`. */
  read(id: string): Promise<Uint8Array | null>;
  /** Stores a package, in place of any package with the same id. */
  write(record: StoredPackage, bytes: Uint8Array): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Everything in memory; nothing survives the process. Bytes are copied on the way in and on the way out. */
export class MemoryStorage implements SyncStorage {
  private state: SyncState | null = null;
  private readonly packages = new Map<string, { record: StoredPackage; bytes: Uint8Array }>();

  /** Number of packages held. */
  get count(): number {
    return this.packages.size;
  }

  /** Total size of the packages held, in bytes. */
  get sizeBytes(): number {
    let total = 0;
    for (const { bytes } of this.packages.values()) total += bytes.length;
    return total;
  }

  /** An independent copy: what a process that died at this moment would find on restart. */
  clone(): MemoryStorage {
    const copy = new MemoryStorage();
    copy.state = this.state;
    for (const [id, { record, bytes }] of this.packages) copy.packages.set(id, { record, bytes: bytes.slice() });
    return copy;
  }

  async readState(): Promise<SyncState | null> {
    return this.state;
  }

  async writeState(state: SyncState): Promise<void> {
    this.state = { ...state };
  }

  async list(): Promise<StoredPackage[]> {
    return Array.from(this.packages.values(), ({ record }) => record);
  }

  async read(id: string): Promise<Uint8Array | null> {
    return this.packages.get(id)?.bytes.slice() ?? null;
  }

  async write(record: StoredPackage, bytes: Uint8Array): Promise<void> {
    this.packages.set(record.id, {
      record: { ...record, languages: [...record.languages] },
      bytes: bytes.slice(),
    });
  }

  async remove(id: string): Promise<void> {
    this.packages.delete(id);
  }
}

/**
 * Re-reads every stored package and returns the ids whose bytes are missing,
 * of another length or of another hash than their record says. For a storage
 * that cannot promise atomic writes, or after a disk error; `runSync` with
 * `audit: true` fetches those packages again.
 */
export async function auditStorage(storage: SyncStorage, crypto: SyncCrypto): Promise<string[]> {
  const damaged: string[] = [];
  for (const record of await storage.list()) {
    const bytes = await storage.read(record.id);
    if (bytes === null || bytes.length !== record.size || (await sha256Hex(crypto, bytes)) !== record.sha256) {
      damaged.push(record.id);
    }
  }
  return damaged;
}
