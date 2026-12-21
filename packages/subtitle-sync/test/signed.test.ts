import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_HEADER_BYTES,
  encodeSignedFile,
  parseSignedFile,
  toBase64,
  utf8Decode,
  utf8Encode,
  verifySignedFile,
  type FileSignature,
} from '../src/index';
import { concatBytes } from '../src/bytes';
import { createKey, createRandom, crypto, flipBit, signFile, type TestKey } from './helpers';

const payload = utf8Encode('{"type":"example","title":"JFX-204"}\n');
const header = (value: unknown) => utf8Encode(JSON.stringify(value) + '\n');

let a: TestKey;
let b: TestKey;
let c: TestKey;
let byA: FileSignature;
let byB: FileSignature;

beforeAll(async () => {
  [a, b, c] = await Promise.all([createKey(), createKey(), createKey()]);
  byA = await a.sign(payload);
  byB = await b.sign(payload);
});

describe('parseSignedFile', () => {
  it('splits at the first line feed and leaves the payload as it is', () => {
    const file = encodeSignedFile(payload, [byA, byB]);
    const parsed = parseSignedFile(file)!;
    expect(parsed.signatures).toEqual([byA, byB]);
    expect(parsed.payload).toEqual(payload);
    // A view into the file, not a copy.
    expect(parsed.payload.buffer).toBe(file.buffer);
  });

  it('takes any bytes as payload: more lines, no text at all, nothing', () => {
    const binary = Uint8Array.from([0x0a, 0xff, 0x00, 0x0a, 0x80]);
    expect(parseSignedFile(encodeSignedFile(binary, [byA]))!.payload).toEqual(binary);
    expect(parseSignedFile(encodeSignedFile(new Uint8Array(0), [byA]))!.payload).toEqual(new Uint8Array(0));
  });

  it('ignores header fields it does not know, and a carriage return before the line feed', () => {
    const file = concatBytes(utf8Encode(JSON.stringify({ note: 'x', signatures: [byA] }) + '\r\n'), payload);
    expect(parseSignedFile(file)).toEqual({ payload, signatures: [byA] });
  });

  it('is null for anything else', () => {
    const cases: Record<string, Uint8Array> = {
      empty: new Uint8Array(0),
      'no line feed': utf8Encode(JSON.stringify({ signatures: [byA] })),
      'not JSON': concatBytes(utf8Encode('signatures\n'), payload),
      'not an object': concatBytes(header([byA]), payload),
      'no signatures': concatBytes(header({}), payload),
      'signatures not a list': concatBytes(header({ signatures: byA }), payload),
      'an empty list': concatBytes(header({ signatures: [] }), payload),
      'nine signatures': concatBytes(header({ signatures: Array(9).fill(byA) }), payload),
      'an entry that is not an object': concatBytes(header({ signatures: ['x'] }), payload),
      'a key of 31 bytes': concatBytes(
        header({ signatures: [{ ...byA, key: toBase64(new Uint8Array(31)) }] }),
        payload,
      ),
      'a signature of 63 bytes': concatBytes(
        header({ signatures: [{ ...byA, signature: toBase64(new Uint8Array(63)) }] }),
        payload,
      ),
      'a key that is not base64': concatBytes(header({ signatures: [{ ...byA, key: '*'.repeat(44) }] }), payload),
      'a key in the URL alphabet': concatBytes(
        header({ signatures: [{ ...byA, key: toBase64(new Uint8Array(32).fill(255)).replace(/\//g, '_') }] }),
        payload,
      ),
      'a key that is a number': concatBytes(header({ signatures: [{ ...byA, key: 7 }] }), payload),
      'a header that is not UTF-8': concatBytes(Uint8Array.from([0xff, 0x0a]), payload),
      'the payload alone': payload,
    };
    for (const [name, file] of Object.entries(cases)) expect(parseSignedFile(file), name).toBeNull();
  });

  it('reads eight signatures and no header longer than the limit', () => {
    expect(parseSignedFile(encodeSignedFile(payload, Array(8).fill(byA)))!.signatures).toHaveLength(8);
    const padded = (length: number) => {
      const start = JSON.stringify({ signatures: [byA], pad: '' });
      return concatBytes(
        utf8Encode(JSON.stringify({ signatures: [byA], pad: ' '.repeat(length - start.length) }) + '\n'),
        payload,
      );
    };
    expect(parseSignedFile(padded(MAX_HEADER_BYTES))).not.toBeNull();
    expect(parseSignedFile(padded(MAX_HEADER_BYTES + 1))).toBeNull();
  });
});

describe('verifySignedFile', () => {
  const verify = (file: Uint8Array, trusted: TestKey[], revoked: TestKey[] = []) =>
    verifySignedFile(
      file,
      { trusted: trusted.map((k) => k.publicKey), revoked: revoked.map((k) => k.publicKey) },
      crypto,
    );

  it('accepts a payload signed by a trusted key', async () => {
    const result = await verify(encodeSignedFile(payload, [byA]), [a]);
    expect(result).toEqual({ ok: true, payload, key: a.publicKey });
    expect(utf8Decode((result as { payload: Uint8Array }).payload)).toContain('JFX-204');
  });

  it('accepts a signed payload of no bytes', async () => {
    expect((await verify(await signFile(new Uint8Array(0), a), [a])).ok).toBe(true);
  });

  it('refuses a file that is not a signed file', async () => {
    expect(await verify(payload, [a])).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('refuses a payload that was changed after it was signed', async () => {
    const changed = utf8Encode('{"type":"example","title":"JFX-205"}\n');
    expect(await verify(encodeSignedFile(changed, [byA]), [a])).toMatchObject({ ok: false, reason: 'bad-signature' });
  });

  it('refuses the signature of one file under the payload of another', async () => {
    const other = utf8Encode('{"type":"example","title":"JFX-188"}\n');
    const otherByA = await a.sign(other);
    expect(await verify(encodeSignedFile(payload, [otherByA]), [a])).toMatchObject({ reason: 'bad-signature' });
  });

  it('refuses a key it was not told to trust, however valid the signature', async () => {
    expect(await verify(encodeSignedFile(payload, [byB]), [a])).toMatchObject({ ok: false, reason: 'untrusted-key' });
    expect(await verify(encodeSignedFile(payload, [byA]), [])).toMatchObject({ ok: false, reason: 'untrusted-key' });
  });

  it('refuses a signature that claims a trusted key but was made with another', async () => {
    const forged = { key: a.publicKey, signature: byB.signature };
    expect(await verify(encodeSignedFile(payload, [forged]), [a])).toMatchObject({ reason: 'bad-signature' });
  });

  it('refuses a revoked key, also when it is still listed as trusted', async () => {
    expect(await verify(encodeSignedFile(payload, [byA]), [b], [a])).toMatchObject({
      ok: false,
      reason: 'revoked-key',
    });
    expect(await verify(encodeSignedFile(payload, [byA]), [a, b], [a])).toMatchObject({ reason: 'revoked-key' });
  });

  it('needs one good signature of a trusted key; the others do not count', async () => {
    // Old and new key during a change of keys.
    expect(await verify(encodeSignedFile(payload, [byA, byB]), [b])).toMatchObject({ ok: true, key: b.publicKey });
    expect(await verify(encodeSignedFile(payload, [byA, byB]), [b], [a])).toMatchObject({ ok: true, key: b.publicKey });
    // A broken signature beside a good one.
    const broken = { key: a.publicKey, signature: byB.signature };
    expect(await verify(encodeSignedFile(payload, [broken, byB]), [a, b])).toMatchObject({
      ok: true,
      key: b.publicKey,
    });
    // A stranger's signature beside a good one.
    const byC = await c.sign(payload);
    expect(await verify(encodeSignedFile(payload, [byC, byA]), [a])).toMatchObject({ ok: true, key: a.publicKey });
  });

  it('says tampered rather than untrusted when both are true', async () => {
    const broken = { key: a.publicKey, signature: byB.signature };
    expect(await verify(encodeSignedFile(payload, [byB, broken]), [a], [b])).toMatchObject({ reason: 'bad-signature' });
  });

  it('refuses every file that differs from a signed one in a single bit', async () => {
    const file = await signFile(payload, a);
    const headerBits = (file.length - payload.length) * 8;
    const random = createRandom(31);
    const bits = [
      // Every bit of the header line, and a sample of the payload.
      ...Array.from({ length: headerBits }, (_, bit) => bit),
      ...Array.from({ length: 150 }, () => headerBits + random.int(payload.length * 8)),
    ];
    for (const bit of bits) {
      const result = await verify(flipBit(file, bit), [a]);
      expect(result.ok, `bit ${bit}`).toBe(false);
    }
  });

  it('refuses every cut-off file', async () => {
    const file = await signFile(payload, a);
    for (let length = 0; length < file.length; length++) {
      expect((await verify(file.subarray(0, length), [a])).ok, `${length} bytes`).toBe(false);
    }
  });

  it('refuses a file with bytes added at either end', async () => {
    const file = await signFile(payload, a);
    expect((await verify(concatBytes(file, utf8Encode(' ')), [a])).ok).toBe(false);
    expect((await verify(concatBytes(utf8Encode('\n'), file), [a])).ok).toBe(false);
  });
});
