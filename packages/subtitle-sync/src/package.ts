import { checkPackage, type PackageIssue, type SubtitlePackage } from '@jfox/subtitle-core';
import { asBytes } from './bytes';
import { sha256Hex, type SyncCrypto } from './crypto';
import { errorMessage, parseJson, refuse, type Refused } from './document';
import type { IndexEntry, ShardLayout } from './schema';

/*
 * A package is trusted because the signed index names the hash of its bytes.
 * The order below is the point: length, then hash, and only then is anything
 * unpacked or parsed.
 */

/**
 * - `size`: not the length the index lists.
 * - `hash`: not the bytes the index lists.
 * - `unreadable`: the listed bytes, but they do not unpack to UTF-8 JSON.
 * - `schema`: JSON, but not a subtitle package (`issues` says where).
 * - `mismatch`: a package, but not the one the entry describes (id, revision, kind or languages differ).
 */
export type PackageRefusal = 'size' | 'hash' | 'unreadable' | 'schema' | 'mismatch';

export interface PackageOptions {
  /**
   * For a library published compressed: turns the stored form into the JSON
   * text's bytes. It is called only on bytes whose hash has been checked, and
   * the hash and the size in the index are those of the stored form.
   */
  readonly decode?: (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;
}

export type PackageResult =
  | { readonly ok: true; readonly package: SubtitlePackage }
  | (Refused<PackageRefusal> & { readonly issues?: readonly PackageIssue[] });

/** Checks bytes received for an index entry. Rejects only if `crypto` does. */
export async function verifyPackage(
  bytes: Uint8Array,
  entry: IndexEntry,
  crypto: SyncCrypto,
  options: PackageOptions = {},
): Promise<PackageResult> {
  if (bytes.length !== entry.size) return refuse('size', `${bytes.length} bytes, the index lists ${entry.size}`);
  const hash = await sha256Hex(crypto, bytes);
  if (hash !== entry.sha256) return refuse('hash', `sha256 is ${hash}, the index lists ${entry.sha256}`);

  let text: Uint8Array | null = bytes;
  if (options.decode) {
    try {
      text = asBytes(await options.decode(bytes));
    } catch (error) {
      return refuse('unreadable', `could not be unpacked: ${errorMessage(error)}`);
    }
    if (text === null) return refuse('unreadable', 'unpacking did not return bytes');
  }
  const document = parseJson(text);
  if (document === undefined) return refuse('unreadable', 'not UTF-8 JSON');
  const issues = checkPackage(document);
  if (issues.length > 0) {
    return { ...refuse('schema', `${issues[0]!.path || 'package'}: ${issues[0]!.message}`), issues };
  }

  const pack = document as SubtitlePackage;
  if (pack.id !== entry.id) return refuse('mismatch', `the package is "${pack.id}", the entry is "${entry.id}"`);
  if (pack.revision !== entry.revision) {
    return refuse('mismatch', `the package is revision ${pack.revision}, the entry lists ${entry.revision}`);
  }
  if (pack.kind !== entry.kind) return refuse('mismatch', `the package is ${pack.kind}, the entry lists ${entry.kind}`);
  if (!sameSet(pack.languages, entry.languages)) {
    return refuse(
      'mismatch',
      `the package has ${pack.languages.join(', ')}, the entry lists ${entry.languages.join(', ')}`,
    );
  }
  return { ok: true, package: pack };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const item of left) if (!right.has(item)) return false;
  return true;
}

/** Checks a shard file as received against the index: its fixed length, then its hash. */
export async function verifyShard(
  bytes: Uint8Array,
  layout: ShardLayout,
  file: number,
  crypto: SyncCrypto,
): Promise<{ readonly ok: true } | Refused<'size' | 'hash'>> {
  const listed = layout.files[file];
  if (listed === undefined) return refuse('hash', `the index lists no shard ${file}`);
  if (bytes.length !== layout.size) return refuse('size', `${bytes.length} bytes, every shard has ${layout.size}`);
  const hash = await sha256Hex(crypto, bytes);
  if (hash !== listed) return refuse('hash', `sha256 is ${hash}, the index lists ${listed}`);
  return { ok: true };
}

/**
 * The bytes of one entry inside its shard: a view, not a copy, and not yet
 * verified (`verifyPackage` does that). `null` when the entry has no place in
 * a shard or the place lies outside these bytes.
 */
export function sliceShard(shard: Uint8Array, entry: IndexEntry): Uint8Array | null {
  if (entry.shard === undefined) return null;
  const offset = entry.shard[1];
  const end = offset + entry.size;
  if (!Number.isSafeInteger(offset) || offset < 0 || end > shard.length) return null;
  return shard.subarray(offset, end);
}
