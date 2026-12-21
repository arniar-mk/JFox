import { sha256Hex, type SyncCrypto } from './crypto';
import {
  createIssues,
  isPublicKey,
  isRecord,
  isVersion,
  parseJson,
  parseTimestamp,
  refuse,
  type DocumentIssue,
  type Refused,
} from './document';
import { verifySignedFile, type SignatureRefusal } from './signed';

/*
 * The key statement. The app ships with the public half of a root key that
 * stays offline. The root signs a short statement naming the key that signs
 * the index today and the key that will sign it next. The publisher can start
 * using the next key at any moment, without the root; a later statement makes
 * it the current one. A key that is left out of a later statement is no longer
 * accepted, and the statement's version, which only increases, keeps an older
 * statement from bringing it back. A client also remembers the hash of what it
 * accepted, so that a second, different statement under the same version (the
 * publisher re-issuing it without a new version) cannot bring a key back either.
 */

export const KEY_STATEMENT_TYPE = 'jfox.subtitle-keys';
export const KEY_STATEMENT_SCHEMA = 1 as const;

export interface KeyStatement {
  readonly type: typeof KEY_STATEMENT_TYPE;
  readonly schema: typeof KEY_STATEMENT_SCHEMA;
  /** Only increases. A client refuses a statement older than the newest it has accepted. */
  readonly version: number;
  /** UTC, `2026-12-14T03:00:00Z`. */
  readonly issued: string;
  /** UTC. From this moment on the statement is refused. */
  readonly expires: string;
  /** The key that signs the index: a raw Ed25519 public key, base64. */
  readonly current: string;
  /** The key that will sign it next, accepted already; `null` when none is prepared. */
  readonly next: string | null;
  /** Keys withdrawn from use, so that a refusal can say why. Neither `current` nor `next` may be listed. */
  readonly revoked: readonly string[];
}

/** Every problem found; an empty list means the value is a usable `KeyStatement`. */
export function checkKeyStatement(input: unknown): DocumentIssue[] {
  if (!isRecord(input)) return [{ path: '', message: 'not an object' }];
  const { list, fail } = createIssues();

  if (input.type !== KEY_STATEMENT_TYPE) fail('type', `expected "${KEY_STATEMENT_TYPE}"`);
  if (input.schema !== KEY_STATEMENT_SCHEMA) fail('schema', `expected ${KEY_STATEMENT_SCHEMA}`);
  if (!isVersion(input.version)) fail('version', 'expected a positive integer');
  const issued = parseTimestamp(input.issued);
  const expires = parseTimestamp(input.expires);
  if (issued === null) fail('issued', 'expected a UTC timestamp such as 2026-12-14T03:00:00Z');
  if (expires === null) fail('expires', 'expected a UTC timestamp such as 2026-12-14T03:00:00Z');
  else if (issued !== null && expires <= issued) fail('expires', 'must be after issued');

  if (!isPublicKey(input.current)) fail('current', 'expected an Ed25519 public key in base64');
  if (input.next !== null && !isPublicKey(input.next))
    fail('next', 'expected an Ed25519 public key in base64, or null');
  else if (input.next !== null && input.next === input.current) fail('next', 'must differ from current');

  if (!Array.isArray(input.revoked)) {
    fail('revoked', 'expected an array');
  } else {
    input.revoked.forEach((key: unknown, i: number) => {
      if (!isPublicKey(key)) fail(`revoked[${i}]`, 'expected an Ed25519 public key in base64');
      else if (key === input.current || key === input.next) fail(`revoked[${i}]`, 'is also named as a signing key');
    });
  }
  return list;
}

export function isKeyStatement(input: unknown): input is KeyStatement {
  return checkKeyStatement(input).length === 0;
}

/** The keys whose signature on an index counts under a statement: the current one, then the next. */
export function signingKeys(statement: KeyStatement): string[] {
  return statement.next === null ? [statement.current] : [statement.current, statement.next];
}

/**
 * - `invalid`: signed by a root key, but not a key statement of this schema.
 * - `rollback`: older than the statement already accepted.
 * - `equivocation`: the version already accepted, with other content.
 * - `expired`: past its expiry on this device's clock.
 */
export type KeyRefusal = SignatureRefusal | 'invalid' | 'rollback' | 'equivocation' | 'expired';

export interface KeyStatementOptions {
  /** The root public keys the app ships with (base64). One of them must have signed. */
  readonly rootKeys: readonly string[];
  readonly crypto: SyncCrypto;
  /** Epoch milliseconds. */
  readonly now: number;
  /** `SyncState.keysVersion`: the newest statement version accepted so far; 0 or absent for none. */
  readonly trustedVersion?: number;
  /**
   * `SyncState.keysSha256`: the hash of the payload accepted at `trustedVersion`. Given, a
   * statement of that version with another payload is refused (`equivocation`).
   */
  readonly trustedSha256?: string | null;
}

export type KeyStatementResult =
  | {
      readonly ok: true;
      readonly statement: KeyStatement;
      /** Lowercase hex SHA-256 of the signed payload: what `SyncState.keysSha256` remembers. */
      readonly sha256: string;
    }
  | (Refused<KeyRefusal> & { readonly issues?: readonly DocumentIssue[] });

/**
 * Checks a key statement file as fetched: the root's signature, the schema, the version (older,
 * or the same with other content), the expiry.
 */
export async function verifyKeyStatement(file: Uint8Array, options: KeyStatementOptions): Promise<KeyStatementResult> {
  const signed = await verifySignedFile(file, { trusted: options.rootKeys }, options.crypto);
  if (!signed.ok) return signed;
  const document = parseJson(signed.payload);
  const issues = checkKeyStatement(document);
  if (issues.length > 0) {
    return { ...refuse('invalid', `key statement: ${issues[0]!.path || 'document'}: ${issues[0]!.message}`), issues };
  }
  const statement = document as KeyStatement;
  const trusted = options.trustedVersion ?? 0;
  // Written so that a number that is not one (NaN) refuses instead of slipping through.
  if (!(statement.version >= trusted)) {
    return refuse('rollback', `key statement version ${statement.version} is older than ${trusted}`);
  }
  const sha256 = await sha256Hex(options.crypto, signed.payload);
  const remembered = options.trustedSha256 ?? null;
  if (statement.version === trusted && remembered !== null && sha256 !== remembered) {
    return refuse('equivocation', `key statement version ${statement.version} was accepted with other content`);
  }
  if (!(options.now < parseTimestamp(statement.expires)!)) {
    return refuse('expired', `key statement expired at ${statement.expires}`);
  }
  return { ok: true, statement, sha256 };
}
