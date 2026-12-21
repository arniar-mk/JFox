/*
 * @jfox/subtitle-sync: the client side of the published subtitle library.
 * Everything a consumer may import is exported from this file.
 */
export { webCrypto, sha256Hex, type SubtleCryptoLike, type SyncCrypto } from './crypto';
export { type DocumentIssue, type Refused } from './document';
export {
  MAX_HEADER_BYTES,
  MAX_SIGNATURES,
  encodeSignedFile,
  parseSignedFile,
  verifySignedFile,
  type FileSignature,
  type SignatureRefusal,
  type SignedFile,
  type TrustedKeys,
  type VerifiedFile,
} from './signed';
export {
  KEY_STATEMENT_SCHEMA,
  KEY_STATEMENT_TYPE,
  checkKeyStatement,
  isKeyStatement,
  signingKeys,
  verifyKeyStatement,
  type KeyRefusal,
  type KeyStatement,
  type KeyStatementOptions,
  type KeyStatementResult,
} from './keys';
export {
  SUBTITLE_INDEX_SCHEMA,
  SUBTITLE_INDEX_TYPE,
  checkIndex,
  isSubtitleIndex,
  verifyIndex,
  type EntryStatus,
  type IndexEntry,
  type IndexOptions,
  type IndexRefusal,
  type IndexResult,
  type ShardLayout,
  type ShardPosition,
  type SubtitleIndex,
} from './schema';
export {
  isKnownKind,
  planSync,
  type LocalLibrary,
  type PlanOptions,
  type PlanRefusal,
  type PlanResult,
  type PlannedFetch,
  type PlannedRemoval,
  type PlannedReplacement,
  type RemovalReason,
  type SyncMode,
  type SyncPlan,
} from './plan';
export {
  sliceShard,
  verifyPackage,
  verifyShard,
  type PackageOptions,
  type PackageRefusal,
  type PackageResult,
} from './package';
export {
  EMPTY_SYNC_STATE,
  MemoryStorage,
  auditStorage,
  isSyncState,
  type StoredPackage,
  type SyncState,
  type SyncStorage,
} from './storage';
export {
  DEFAULT_CONCURRENCY,
  DEFAULT_MAX_INDEX_BYTES,
  DEFAULT_SYNC_PATHS,
  MAX_KEYS_BYTES,
  runSync,
  type AbortSignalLike,
  type AppliedSync,
  type FailureReason,
  type FetchBytes,
  type FetchRequest,
  type RefusedSync,
  type StoredChange,
  type SyncEvent,
  type SyncFailure,
  type SyncOptions,
  type SyncPaths,
  type SyncResult,
  type UnavailableSync,
} from './run';
export { fromBase64, fromHex, toBase64, toHex, utf8Decode, utf8Encode } from './bytes';
