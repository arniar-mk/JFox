import { describe, expect, it } from 'vitest';
import type { SubtitlePackage } from '@jfox/subtitle-core';
import { sliceShard, utf8Encode, verifyPackage, verifyShard, type IndexEntry, type PackageOptions } from '../src/index';
import { concatBytes } from '../src/bytes';
import { createRandom, crypto, flipBit, json, makePackage, sha256 } from './helpers';

const pack = makePackage('JFX-204', { revision: 3 });
const bytes = json(pack);

/** The entry a publisher would list for these bytes. */
async function entryFor(content: Uint8Array, extra: Partial<IndexEntry> = {}): Promise<IndexEntry> {
  return {
    id: 'JFX-204',
    kind: 'live-action',
    revision: 3,
    sha256: await sha256(content),
    size: content.length,
    languages: ['zh', 'ja'],
    status: 'active',
    ...extra,
  };
}

const verify = (content: Uint8Array, entry: IndexEntry, options?: PackageOptions) =>
  verifyPackage(content, entry, crypto, options);

describe('verifyPackage', () => {
  it('accepts the bytes the index lists and returns the package', async () => {
    expect(await verify(bytes, await entryFor(bytes))).toEqual({ ok: true, package: pack });
  });

  it('refuses bytes of another length before it hashes anything', async () => {
    const entry = await entryFor(bytes);
    let hashed = 0;
    const counting = { ...crypto, sha256: (data: Uint8Array) => (hashed++, crypto.sha256(data)) };
    expect(await verifyPackage(bytes.subarray(0, bytes.length - 1), entry, counting)).toMatchObject({ reason: 'size' });
    expect(await verifyPackage(concatBytes(bytes, utf8Encode(' ')), entry, counting)).toMatchObject({ reason: 'size' });
    expect(await verifyPackage(new Uint8Array(0), entry, counting)).toMatchObject({ ok: false, reason: 'size' });
    expect(hashed).toBe(0);
  });

  it('refuses bytes of the right length and another hash', async () => {
    const entry = await entryFor(bytes);
    // One character of one line of dialogue.
    const changed = json(JSON.parse(JSON.stringify(pack).replace('好久不见', '好久不贝')));
    expect(changed.length).toBe(bytes.length);
    expect(await verify(changed, entry)).toMatchObject({ ok: false, reason: 'hash' });
  });

  it('refuses every package that differs from the listed one in a single bit', async () => {
    const entry = await entryFor(bytes);
    const random = createRandom(61);
    for (let round = 0; round < 200; round++) {
      const bit = random.int(bytes.length * 8);
      expect(await verify(flipBit(bytes, bit), entry), `bit ${bit}`).toMatchObject({ ok: false, reason: 'hash' });
    }
  });

  it('refuses listed bytes that are not UTF-8 JSON', async () => {
    for (const content of [Uint8Array.from([0xff, 0xfe, 0x00]), utf8Encode('{"schema":1,'), utf8Encode('WEBVTT\n')]) {
      expect(await verify(content, await entryFor(content))).toMatchObject({ ok: false, reason: 'unreadable' });
    }
  });

  it('refuses listed JSON that is not a subtitle package, and says where', async () => {
    const broken = json({ ...pack, cues: [{ start: 5000, end: 1000, text: { zh: '谢谢。' } }], band: [] });
    const result = await verify(broken, await entryFor(broken));
    expect(result).toMatchObject({ ok: false, reason: 'schema', issues: [{ path: 'cues[0].end' }] });
    for (const content of [json(null), json([]), json({}), json('JFX-204')]) {
      expect(await verify(content, await entryFor(content))).toMatchObject({ ok: false, reason: 'schema' });
    }
  });

  it('refuses a package that is not the one its entry describes', async () => {
    const mismatch = async (extra: Partial<IndexEntry>) => verify(bytes, await entryFor(bytes, extra));
    expect(await mismatch({ id: 'JFX-188' })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(await mismatch({ revision: 4 })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(await mismatch({ kind: 'animation' })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(await mismatch({ languages: ['zh'] })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(await mismatch({ languages: ['zh', 'ja', 'en'] })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(await mismatch({ languages: ['zh', 'en'] })).toMatchObject({ ok: false, reason: 'mismatch' });
    // The order of the languages is the package's to choose.
    expect((await mismatch({ languages: ['ja', 'zh'] })).ok).toBe(true);
  });

  it('accepts a package with no cues at all', async () => {
    const empty: SubtitlePackage = { ...pack, cues: [], band: [] };
    const content = json(empty);
    expect(await verify(content, await entryFor(content))).toEqual({ ok: true, package: empty });
  });

  describe('with a library that is stored packed', () => {
    // A stand-in for a compressor: every byte turned over.
    const packBytes = (plain: Uint8Array) => plain.map((byte) => byte ^ 0xff);
    const decode = (stored: Uint8Array) => stored.map((byte) => byte ^ 0xff);
    const stored = packBytes(bytes);

    it('hashes the stored form and unpacks only after that', async () => {
      const calls: number[] = [];
      const counted = (content: Uint8Array) => (calls.push(content.length), decode(content));
      const entry = await entryFor(stored);
      expect(await verify(stored, entry, { decode: counted })).toEqual({ ok: true, package: pack });
      expect(calls).toEqual([stored.length]);
      // Bytes that fail the hash never reach the unpacker.
      expect(await verify(flipBit(stored, 77), entry, { decode: counted })).toMatchObject({ reason: 'hash' });
      expect(await verify(stored.subarray(1), entry, { decode: counted })).toMatchObject({ reason: 'size' });
      expect(calls).toEqual([stored.length]);
    });

    it('takes an unpacker that is asynchronous, and one that hands back a buffer', async () => {
      const entry = await entryFor(stored);
      expect((await verify(stored, entry, { decode: async (content) => decode(content) })).ok).toBe(true);
      const asBuffer = (content: Uint8Array) => decode(content).buffer as unknown as Uint8Array;
      expect((await verify(stored, entry, { decode: asBuffer })).ok).toBe(true);
    });

    it('reports an unpacker that fails as an unreadable package', async () => {
      const entry = await entryFor(stored);
      const failing = () => {
        throw new Error('corrupt stream');
      };
      expect(await verify(stored, entry, { decode: failing })).toMatchObject({
        ok: false,
        reason: 'unreadable',
        detail: 'could not be unpacked: corrupt stream',
      });
      const wrong = () => 'text' as unknown as Uint8Array;
      expect(await verify(stored, entry, { decode: wrong })).toMatchObject({ ok: false, reason: 'unreadable' });
      // Without the unpacker the stored form is not JSON.
      expect(await verify(stored, entry)).toMatchObject({ ok: false, reason: 'unreadable' });
    });
  });
});

describe('shards', () => {
  const first = json(makePackage('JFX-204'));
  const second = json(makePackage('JFX-188'));
  const size = 4096;
  const shard = new Uint8Array(size);
  shard.set(first, 0);
  shard.set(second, first.length);

  it('accepts a shard of the fixed length and the listed hash', async () => {
    const layout = { size, files: ['0'.repeat(64), await sha256(shard)] };
    expect(await verifyShard(shard, layout, 1, crypto)).toEqual({ ok: true });
  });

  it('refuses a shard of another length, of another hash, or one the index does not list', async () => {
    const layout = { size, files: [await sha256(shard)] };
    expect(await verifyShard(shard.subarray(0, size - 1), layout, 0, crypto)).toMatchObject({ reason: 'size' });
    expect(await verifyShard(concatBytes(shard, new Uint8Array(1)), layout, 0, crypto)).toMatchObject({
      reason: 'size',
    });
    // One bit of the padding: no package changes, the shard still does.
    expect(await verifyShard(flipBit(shard, size * 8 - 1), layout, 0, crypto)).toMatchObject({ reason: 'hash' });
    expect(await verifyShard(shard, layout, 1, crypto)).toMatchObject({ ok: false, reason: 'hash' });
    expect(await verifyShard(shard, layout, -1, crypto)).toMatchObject({ ok: false, reason: 'hash' });
  });

  it('cuts an entry out of its shard as a view', async () => {
    const entry = await entryFor(second, { id: 'JFX-188', revision: 1, shard: [0, first.length] });
    const slice = sliceShard(shard, entry)!;
    expect(slice).toEqual(second);
    expect(slice.buffer).toBe(shard.buffer);
    expect((await verify(slice, entry)).ok).toBe(true);
  });

  it('has nothing to cut for an entry without a place, or with one outside the bytes', async () => {
    const entry = await entryFor(second, { id: 'JFX-188', revision: 1 });
    expect(sliceShard(shard, entry)).toBeNull();
    expect(sliceShard(shard, { ...entry, shard: [0, size - second.length + 1] })).toBeNull();
    expect(sliceShard(shard, { ...entry, shard: [0, -1] })).toBeNull();
    expect(sliceShard(shard, { ...entry, shard: [0, 0.5] })).toBeNull();
    expect(sliceShard(shard, { ...entry, shard: [0, size - second.length] })).toHaveLength(second.length);
  });

  it('does not take a package that sits at the wrong place in a good shard', async () => {
    const entry = await entryFor(second, { id: 'JFX-188', revision: 1, shard: [0, first.length - 1] });
    expect(await verify(sliceShard(shard, entry)!, entry)).toMatchObject({ ok: false, reason: 'hash' });
  });
});
