import type { ContentKind, LanguageCode } from '@jfox/subtitle-core';
import {
  createIssues,
  isRecord,
  isSha256,
  isVersion,
  parseJson,
  parseTimestamp,
  refuse,
  type DocumentIssue,
  type Refused,
} from './document';
import { sha256Hex, type SyncCrypto } from './crypto';
import { signingKeys, type KeyStatement } from './keys';
import { verifySignedFile, type SignatureRefusal } from './signed';

/*
 * The index: one static, signed list of every package of the library. A
 * package is named by the SHA-256 of its bytes, so the index is all a client
 * has to trust.
 */

export const SUBTITLE_INDEX_TYPE = 'jfox.subtitle-index';
export const SUBTITLE_INDEX_SCHEMA = 1 as const;

export type EntryStatus = 'active' | 'withdrawn';

/** Where an entry's bytes lie when shards are fetched: `files[file]`, from `offset`, `size` bytes long. */
export type ShardPosition = readonly [file: number, offset: number];

export interface IndexEntry {
  /** The package's id (`SubtitlePackage.id`). Unique in an index. */
  readonly id: string;
  /**
   * Content kind. A kind this client does not know is valid and left alone,
   * so that a later kind does not lock older clients out of the library.
   */
  readonly kind: ContentKind | (string & {});
  /** Increases every time the package is re-issued. */
  readonly revision: number;
  /** Lowercase hex SHA-256 of the package file, which is also its address. */
  readonly sha256: string;
  /** Length of the package file in bytes. */
  readonly size: number;
  readonly languages: readonly LanguageCode[];
  /**
   * `withdrawn`: the package must not be kept. The entry stays as a tombstone,
   * with the fields of its last revision, for as long as a client may have
   * been offline.
   */
  readonly status: EntryStatus;
  /** The id of the entry that takes this one's place. */
  readonly supersededBy?: string | null;
  /** Present on every active entry of an index that offers shards. */
  readonly shard?: ShardPosition;
}

/** Shards: files of one fixed size that each hold several packages, so that a request does not name a title. */
export interface ShardLayout {
  /** Every shard file is exactly this long (padded at the end). */
  readonly size: number;
  /** Lowercase hex SHA-256 of each shard file, which is also its address. */
  readonly files: readonly string[];
}

export interface SubtitleIndex {
  readonly type: typeof SUBTITLE_INDEX_TYPE;
  readonly schema: typeof SUBTITLE_INDEX_SCHEMA;
  /** Only increases. A client refuses an index older than the newest it has accepted. */
  readonly version: number;
  /** UTC, `2026-12-14T03:00:00Z`. */
  readonly issued: string;
  /** UTC. From this moment on the index is refused. */
  readonly expires: string;
  /** Absent or `null`: the library is offered as single packages only. */
  readonly shards?: ShardLayout | null;
  readonly entries: readonly IndexEntry[];
}

const MAX_ID_LENGTH = 256;
const MAX_SHARD_FILES = 65_536;

/** An id is opaque, but it is not a place to hide a line break or a NUL. */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * Structural check of an untrusted value against index schema 1. Returns the
 * problems found (the first hundred); an empty list means the value is a
 * usable `SubtitleIndex`. Fields it does not know are ignored.
 */
export function checkIndex(input: unknown): DocumentIssue[] {
  if (!isRecord(input)) return [{ path: '', message: 'not an object' }];
  const { list, fail } = createIssues();

  if (input.type !== SUBTITLE_INDEX_TYPE) fail('type', `expected "${SUBTITLE_INDEX_TYPE}"`);
  if (input.schema !== SUBTITLE_INDEX_SCHEMA) fail('schema', `expected ${SUBTITLE_INDEX_SCHEMA}`);
  if (!isVersion(input.version)) fail('version', 'expected a positive integer');
  const issued = parseTimestamp(input.issued);
  const expires = parseTimestamp(input.expires);
  if (issued === null) fail('issued', 'expected a UTC timestamp such as 2026-12-14T03:00:00Z');
  if (expires === null) fail('expires', 'expected a UTC timestamp such as 2026-12-14T03:00:00Z');
  else if (issued !== null && expires <= issued) fail('expires', 'must be after issued');

  let shardSize = 0;
  let shardFiles = 0;
  const hasShards = input.shards !== undefined && input.shards !== null;
  if (hasShards) {
    const shards = input.shards;
    if (!isRecord(shards)) {
      fail('shards', 'expected { size, files }');
    } else {
      if (!isCount(shards.size) || shards.size === 0) fail('shards.size', 'expected a positive integer');
      else shardSize = shards.size;
      if (!Array.isArray(shards.files) || shards.files.length === 0 || shards.files.length > MAX_SHARD_FILES) {
        fail('shards.files', `expected 1 to ${MAX_SHARD_FILES} hashes`);
      } else {
        shardFiles = shards.files.length;
        shards.files.forEach((hash: unknown, i: number) => {
          if (!isSha256(hash)) fail(`shards.files[${i}]`, 'expected 64 lowercase hex digits');
        });
      }
    }
  }

  if (!Array.isArray(input.entries)) {
    fail('entries', 'expected an array');
    return list;
  }
  const entries: unknown[] = input.entries;
  const ids = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const at = `entries[${i}]`;
    if (!isRecord(entry)) {
      fail(at, 'not an object');
      continue;
    }
    if (!isName(entry.id) || entry.id.length > MAX_ID_LENGTH || hasControlCharacter(entry.id)) {
      fail(`${at}.id`, `expected a string of 1 to ${MAX_ID_LENGTH} characters without control characters`);
    } else if (ids.has(entry.id)) {
      fail(`${at}.id`, 'appears more than once');
    } else ids.add(entry.id);
    if (!isName(entry.kind)) fail(`${at}.kind`, 'expected a content kind');
    if (!isCount(entry.revision)) fail(`${at}.revision`, 'expected a non-negative integer');
    if (!isSha256(entry.sha256)) fail(`${at}.sha256`, 'expected 64 lowercase hex digits');
    const sizeValid = isCount(entry.size) && entry.size > 0;
    if (!sizeValid) fail(`${at}.size`, 'expected a positive integer');
    if (!Array.isArray(entry.languages) || !entry.languages.every(isName)) {
      fail(`${at}.languages`, 'expected an array of language tags');
    } else if (new Set(entry.languages).size !== entry.languages.length) {
      fail(`${at}.languages`, 'names a language more than once');
    }
    if (entry.status !== 'active' && entry.status !== 'withdrawn') fail(`${at}.status`, 'expected active or withdrawn');
    if (entry.supersededBy !== undefined && entry.supersededBy !== null) {
      if (!isName(entry.supersededBy)) fail(`${at}.supersededBy`, 'expected an id, or null');
      else if (entry.supersededBy === entry.id) fail(`${at}.supersededBy`, 'names the entry itself');
    }

    const shard = entry.shard;
    if (shard === undefined) {
      if (hasShards && entry.status === 'active') fail(`${at}.shard`, 'an active entry needs its place in a shard');
    } else if (!hasShards) {
      fail(`${at}.shard`, 'the index declares no shards');
    } else if (!Array.isArray(shard) || shard.length !== 2 || !isCount(shard[0]) || !isCount(shard[1])) {
      fail(`${at}.shard`, 'expected [file, offset]');
    } else if (shard[0] >= shardFiles) {
      fail(`${at}.shard`, 'names a shard file that is not listed');
    } else if (sizeValid && shard[1] + (entry.size as number) > shardSize) {
      fail(`${at}.shard`, 'runs past the end of the shard');
    }
  }

  // Second pass: a successor must be an entry of this same index.
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (isRecord(entry) && isName(entry.supersededBy) && !ids.has(entry.supersededBy)) {
      fail(`entries[${i}].supersededBy`, 'names no entry of this index');
    }
  }
  return list;
}

export function isSubtitleIndex(input: unknown): input is SubtitleIndex {
  return checkIndex(input).length === 0;
}

/** `invalid`: signed by a signing key, but not an index of this schema. */
export type IndexRefusal = SignatureRefusal | 'invalid';

export interface IndexOptions {
  /** The key statement accepted by `verifyKeyStatement`. */
  readonly keys: KeyStatement;
  readonly crypto: SyncCrypto;
}

export type IndexResult =
  | {
      readonly ok: true;
      readonly index: SubtitleIndex;
      /** The signing key whose signature holds. */
      readonly key: string;
      /**
       * Lowercase hex SHA-256 of the signed payload: what `SyncState.indexSha256` remembers, and
       * what `planSync` compares with it (`PlanOptions.payloadSha256`).
       */
      readonly sha256: string;
    }
  | (Refused<IndexRefusal> & { readonly issues?: readonly DocumentIssue[] });

/**
 * Checks an index file as fetched: the signature of the current or the next
 * signing key, then the schema. Whether the index is new enough and not yet
 * expired is the planner's question (`planSync`).
 */
export async function verifyIndex(file: Uint8Array, options: IndexOptions): Promise<IndexResult> {
  const { keys, crypto } = options;
  const signed = await verifySignedFile(file, { trusted: signingKeys(keys), revoked: keys.revoked }, crypto);
  if (!signed.ok) return signed;
  const document = parseJson(signed.payload);
  const issues = checkIndex(document);
  if (issues.length > 0) {
    return { ...refuse('invalid', `index: ${issues[0]!.path || 'document'}: ${issues[0]!.message}`), issues };
  }
  return {
    ok: true,
    index: document as SubtitleIndex,
    key: signed.key,
    sha256: await sha256Hex(crypto, signed.payload),
  };
}
