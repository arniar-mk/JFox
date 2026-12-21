import { concatBytes, fromBase64, utf8Decode, utf8Encode } from './bytes';
import type { SyncCrypto } from './crypto';
import { isPublicKey, isRecord, isSignature, refuse, type Refused } from './document';

/*
 * A signed file is one file, so that a static host can never serve a document
 * of one version beside a signature of another:
 *
 *   {"signatures":[{"key":"<base64, 32 bytes>","signature":"<base64, 64 bytes>"}]}\n
 *   <payload: every byte after the first line feed, as it was signed>
 *
 * The signature is plain Ed25519 over the payload bytes. Nothing is put into a
 * canonical form, and only the short first line is parsed before the signature
 * has been checked.
 */

/** A public key and its signature over the payload, both base64. */
export interface FileSignature {
  readonly key: string;
  readonly signature: string;
}

export interface SignedFile {
  /** A view into the file: the bytes that were signed. */
  readonly payload: Uint8Array;
  readonly signatures: readonly FileSignature[];
}

/** The first line: room for a handful of signatures, and nothing an attacker can make large. */
export const MAX_HEADER_BYTES = 2048;
export const MAX_SIGNATURES = 8;

const LINE_FEED = 0x0a;

/** Splits a signed file into payload and signatures. Verifies nothing. `null`: not a signed file. */
export function parseSignedFile(file: Uint8Array): SignedFile | null {
  const end = file.subarray(0, MAX_HEADER_BYTES + 1).indexOf(LINE_FEED);
  if (end < 0) return null;
  const text = utf8Decode(file.subarray(0, end));
  if (text === null) return null;
  let header: unknown;
  try {
    header = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(header) || !Array.isArray(header.signatures)) return null;
  const listed: unknown[] = header.signatures;
  if (listed.length === 0 || listed.length > MAX_SIGNATURES) return null;
  const signatures: FileSignature[] = [];
  for (const item of listed) {
    if (!isRecord(item) || !isPublicKey(item.key) || !isSignature(item.signature)) return null;
    signatures.push({ key: item.key, signature: item.signature });
  }
  return { payload: file.subarray(end + 1), signatures };
}

/**
 * Writes the file format above around signatures made elsewhere. It does not
 * sign and does not check what it is given: for a publisher written in
 * TypeScript, and for tests.
 */
export function encodeSignedFile(payload: Uint8Array, signatures: readonly FileSignature[]): Uint8Array {
  const header = JSON.stringify({ signatures: signatures.map(({ key, signature }) => ({ key, signature })) });
  return concatBytes(utf8Encode(header + '\n'), payload);
}

/** Whose signature counts. Keys are base64, compared as strings. */
export interface TrustedKeys {
  readonly trusted: readonly string[];
  /** Keys that must not be accepted even if they are also listed as trusted. */
  readonly revoked?: readonly string[];
}

/**
 * - `malformed`: not a signed file.
 * - `untrusted-key`: no signature is by a trusted key.
 * - `revoked-key`: the only signatures by known keys are by revoked ones.
 * - `bad-signature`: a trusted key is named, but its signature does not fit the payload.
 */
export type SignatureRefusal = 'malformed' | 'untrusted-key' | 'revoked-key' | 'bad-signature';

export interface VerifiedFile {
  readonly ok: true;
  /** A view into the file: the bytes that were signed. */
  readonly payload: Uint8Array;
  /** The trusted key whose signature holds. */
  readonly key: string;
}

/**
 * Accepts a file when one trusted key that is not revoked has signed its
 * payload. Other signatures do not matter, which is what lets a publisher sign
 * with the old and the new key while it changes keys.
 */
export async function verifySignedFile(
  file: Uint8Array,
  keys: TrustedKeys,
  crypto: SyncCrypto,
): Promise<VerifiedFile | Refused<SignatureRefusal>> {
  const signed = parseSignedFile(file);
  if (!signed) return refuse('malformed', 'not a signed file');
  const trusted = new Set(keys.trusted);
  const revoked = new Set(keys.revoked ?? []);
  let sawRevoked = false;
  let sawBad = false;
  for (const { key, signature } of signed.signatures) {
    if (revoked.has(key)) {
      sawRevoked = true;
    } else if (trusted.has(key)) {
      // Both were checked to be canonical base64 of the right length by parseSignedFile.
      if (await crypto.verifyEd25519(fromBase64(key)!, fromBase64(signature)!, signed.payload)) {
        return { ok: true, payload: signed.payload, key };
      }
      sawBad = true;
    }
  }
  if (sawBad) return refuse('bad-signature', 'the signature of a trusted key does not fit the payload');
  if (sawRevoked) return refuse('revoked-key', 'signed with a revoked key');
  return refuse('untrusted-key', 'no signature by a trusted key');
}
