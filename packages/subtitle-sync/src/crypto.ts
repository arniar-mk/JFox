import { toHex } from './bytes';

/**
 * The two primitives the library needs. It never signs and never holds a
 * private key.
 */
export interface SyncCrypto {
  sha256(data: Uint8Array): Promise<Uint8Array>;
  /**
   * `true` only for a valid signature. A key or a signature of the wrong shape
   * is `false`, not an error. Rejects when the platform cannot do Ed25519 at all.
   */
  verifyEd25519(publicKey: Uint8Array, signature: Uint8Array, message: Uint8Array): Promise<boolean>;
}

/**
 * The part of WebCrypto's `SubtleCrypto` that is used, typed here because the
 * compiler sees no platform. `crypto.subtle` of a browser, of Electron and of
 * Node all fit.
 */
export interface SubtleCryptoLike {
  digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>;
  importKey(
    format: 'raw',
    keyData: Uint8Array<ArrayBuffer>,
    algorithm: { name: string },
    extractable: boolean,
    keyUsages: 'verify'[],
  ): Promise<unknown>;
  verify(
    algorithm: { name: string },
    key: never,
    signature: Uint8Array<ArrayBuffer>,
    data: Uint8Array<ArrayBuffer>,
  ): Promise<boolean>;
}

export const ED25519_KEY_BYTES = 32;
export const ED25519_SIGNATURE_BYTES = 64;

/** WebCrypto wants a view over a plain `ArrayBuffer`; anything else (shared memory) is copied. */
function plain(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
}

const errorName = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';

/**
 * `SyncCrypto` over the platform's WebCrypto: `webCrypto(crypto.subtle)`.
 * `crypto.subtle` exists only in a secure context (https, localhost, the
 * desktop shell), so not on a page opened over plain http on the home network.
 */
export function webCrypto(subtle: SubtleCryptoLike): SyncCrypto {
  const algorithm = { name: 'Ed25519' };
  return {
    async sha256(data) {
      return new Uint8Array(await subtle.digest('SHA-256', plain(data)));
    },
    async verifyEd25519(publicKey, signature, message) {
      if (publicKey.length !== ED25519_KEY_BYTES || signature.length !== ED25519_SIGNATURE_BYTES) return false;
      try {
        const key = await subtle.importKey('raw', plain(publicKey), algorithm, false, ['verify']);
        return (await subtle.verify(algorithm, key as never, plain(signature), plain(message))) === true;
      } catch (error) {
        // A platform without Ed25519 must not read as "the signature is wrong".
        if (errorName(error) === 'NotSupportedError') throw error;
        // Anything else is about these bytes: a key that is not a point on the curve, for one.
        return false;
      }
    },
  };
}

/** Lowercase hex SHA-256: the content address of a package or a shard. */
export async function sha256Hex(crypto: SyncCrypto, data: Uint8Array): Promise<string> {
  return toHex(await crypto.sha256(data));
}
