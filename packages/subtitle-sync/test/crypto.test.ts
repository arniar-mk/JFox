import { describe, expect, it } from 'vitest';
import { fromHex, sha256Hex, toHex, utf8Encode, webCrypto, type SubtleCryptoLike } from '../src/index';
import { createKey, crypto, platform } from './helpers';
import { fromBase64 } from '../src/bytes';

const hex = (text: string) => fromHex(text)!;

describe('webCrypto', () => {
  it('hashes with SHA-256', async () => {
    expect(await sha256Hex(crypto, utf8Encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await sha256Hex(crypto, new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes the bytes of a view, not the buffer under it', async () => {
    const buffer = utf8Encode('__abc__');
    expect(await sha256Hex(crypto, buffer.subarray(2, 5))).toBe(await sha256Hex(crypto, utf8Encode('abc')));
  });

  it('verifies the Ed25519 vectors of RFC 8032', async () => {
    // Section 7.1, TEST 1 (empty message) and TEST 2 (one byte).
    const empty = {
      key: hex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'),
      signature: hex(
        'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
      ),
      message: new Uint8Array(0),
    };
    const one = {
      key: hex('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c'),
      signature: hex(
        '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
      ),
      message: hex('72'),
    };
    expect(await crypto.verifyEd25519(empty.key, empty.signature, empty.message)).toBe(true);
    expect(await crypto.verifyEd25519(one.key, one.signature, one.message)).toBe(true);
    expect(await crypto.verifyEd25519(one.key, one.signature, hex('73'))).toBe(false);
    expect(await crypto.verifyEd25519(empty.key, one.signature, one.message)).toBe(false);
  });

  it('answers false, without an error, for keys and signatures of the wrong shape', async () => {
    const key = await createKey();
    const message = utf8Encode('JFX-204');
    const signed = await key.sign(message);
    const publicKey = fromBase64(signed.key)!;
    const signature = fromBase64(signed.signature)!;
    expect(await crypto.verifyEd25519(publicKey, signature, message)).toBe(true);
    expect(await crypto.verifyEd25519(publicKey.subarray(0, 31), signature, message)).toBe(false);
    expect(await crypto.verifyEd25519(publicKey, signature.subarray(0, 63), message)).toBe(false);
    expect(await crypto.verifyEd25519(new Uint8Array(0), new Uint8Array(0), message)).toBe(false);
    expect(await crypto.verifyEd25519(new Uint8Array(33), signature, message)).toBe(false);
    expect(await crypto.verifyEd25519(new Uint8Array(32).fill(255), signature, message)).toBe(false);
    expect(await crypto.verifyEd25519(publicKey, new Uint8Array(64), message)).toBe(false);
  });

  /** A stand-in for a platform: delegates, or fails the way a platform would. */
  const failing = (name: string | null): SubtleCryptoLike => ({
    digest: (algorithm, data) => platform.crypto.subtle.digest(algorithm, data),
    importKey: async () => {
      if (name === null) return {};
      throw Object.assign(new Error('refused'), { name });
    },
    verify: async () => {
      throw Object.assign(new Error('refused'), { name: 'OperationError' });
    },
  });

  it('tells a platform without Ed25519 apart from a wrong signature', async () => {
    const args = [new Uint8Array(32), new Uint8Array(64), new Uint8Array(1)] as const;
    await expect(webCrypto(failing('NotSupportedError')).verifyEd25519(...args)).rejects.toThrow('refused');
    // A key the platform will not import, or a verification that fails, is about the bytes.
    expect(await webCrypto(failing('DataError')).verifyEd25519(...args)).toBe(false);
    expect(await webCrypto(failing(null)).verifyEd25519(...args)).toBe(false);
  });

  it('does not ask the platform about a key or a signature of the wrong length', async () => {
    let asked = 0;
    const agreeable: SubtleCryptoLike = {
      digest: (algorithm, data) => platform.crypto.subtle.digest(algorithm, data),
      importKey: async () => (asked++, {}),
      verify: async () => true,
    };
    const lenient = webCrypto(agreeable);
    expect(await lenient.verifyEd25519(new Uint8Array(31), new Uint8Array(64), new Uint8Array(1))).toBe(false);
    expect(await lenient.verifyEd25519(new Uint8Array(32), new Uint8Array(65), new Uint8Array(1))).toBe(false);
    expect(asked).toBe(0);
    expect(await lenient.verifyEd25519(new Uint8Array(32), new Uint8Array(64), new Uint8Array(1))).toBe(true);
  });

  it('answers true only for a real true', async () => {
    const truthy: SubtleCryptoLike = {
      digest: (algorithm, data) => platform.crypto.subtle.digest(algorithm, data),
      importKey: async () => ({}),
      verify: async () => 1 as unknown as boolean,
    };
    expect(await webCrypto(truthy).verifyEd25519(new Uint8Array(32), new Uint8Array(64), new Uint8Array(1))).toBe(
      false,
    );
  });

  it('copies bytes that live in shared memory before handing them to the platform', async () => {
    const seen: boolean[] = [];
    const strict: SubtleCryptoLike = {
      digest: (algorithm, data) => {
        seen.push(data.buffer instanceof ArrayBuffer);
        return platform.crypto.subtle.digest(algorithm, data);
      },
      importKey: async () => ({}),
      verify: async () => false,
    };
    const shared = new Uint8Array(new SharedArrayBuffer(3));
    shared.set(utf8Encode('abc'));
    expect(toHex(await webCrypto(strict).sha256(shared))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(seen).toEqual([true]);
  });
});
