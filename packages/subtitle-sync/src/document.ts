import { fromBase64, utf8Decode } from './bytes';
import { ED25519_KEY_BYTES, ED25519_SIGNATURE_BYTES } from './crypto';

/* What the key statement and the index have in common: how a refusal and a schema problem are told. */

/** A check that did not pass. `reason` is for code, `detail` for a log; neither is interface text. */
export interface Refused<Reason extends string> {
  readonly ok: false;
  readonly reason: Reason;
  readonly detail: string;
}

export function refuse<Reason extends string>(reason: Reason, detail: string): Refused<Reason> {
  return { ok: false, reason, detail };
}

/** One problem in a document, as `checkPackage` of subtitle-core reports them. */
export interface DocumentIssue {
  /** JSON-pointer-like location, e.g. `entries[3].sha256`. */
  readonly path: string;
  readonly message: string;
}

/** A long broken index does not need ten thousand lines to say so. */
export const MAX_ISSUES = 100;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Versions start at 1; 0 is "none seen yet" in the local state. */
export const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

const SHA256 = /^[0-9a-f]{64}$/;
export const isSha256 = (value: unknown): value is string => typeof value === 'string' && SHA256.test(value);

/** A raw Ed25519 public key, 32 bytes, in canonical base64 (44 characters). */
export const isPublicKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 44 && fromBase64(value)?.length === ED25519_KEY_BYTES;

/** An Ed25519 signature, 64 bytes, in canonical base64 (88 characters). */
export const isSignature = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 88 && fromBase64(value)?.length === ED25519_SIGNATURE_BYTES;

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

/**
 * A UTC timestamp, `2026-12-14T03:00:00Z` (fractions of a second allowed), as
 * epoch milliseconds. One spelling only, and a date that does not exist (the
 * 30th of February) is `null` rather than whatever the engine makes of it:
 * every client must read an expiry the same way.
 */
export function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = TIMESTAMP.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((group) => Number(match[group]));
  const fraction = Number((match[7] ?? '').padEnd(3, '0'));
  if (hour! > 23 || minute! > 59 || second! > 59) return null;
  const time = Date.UTC(year!, month! - 1, day!, hour, minute, second, fraction);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) return null;
  return time;
}

/** The JSON value in a payload, or `undefined` when the bytes are not UTF-8 or not JSON. */
export function parseJson(payload: Uint8Array): unknown {
  const text = utf8Decode(payload);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Collects issues up to `MAX_ISSUES`. */
export function createIssues(): { readonly list: DocumentIssue[]; fail(path: string, message: string): void } {
  const list: DocumentIssue[] = [];
  return {
    list,
    fail(path, message) {
      if (list.length < MAX_ISSUES) list.push({ path, message });
    },
  };
}

export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
