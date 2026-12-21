import { beforeAll, describe, expect, it } from 'vitest';
import {
  checkKeyStatement,
  isKeyStatement,
  signingKeys,
  toBase64,
  utf8Encode,
  verifyKeyStatement,
  type KeyStatement,
} from '../src/index';
import { parseTimestamp } from '../src/document';
import { DAY, HOUR, NOW, createKey, crypto, flipBit, iso, json, sha256, signFile, type TestKey } from './helpers';

let root: TestKey;
let current: TestKey;
let next: TestKey;
let old: TestKey;
let valid: KeyStatement;

beforeAll(async () => {
  [root, current, next, old] = await Promise.all([createKey(), createKey(), createKey(), createKey()]);
  valid = {
    type: 'jfox.subtitle-keys',
    schema: 1,
    version: 3,
    issued: iso(NOW - HOUR),
    expires: iso(NOW + 90 * DAY),
    current: current.publicKey,
    next: next.publicKey,
    revoked: [old.publicKey],
  };
});

describe('parseTimestamp', () => {
  it('reads UTC timestamps to the millisecond', () => {
    expect(parseTimestamp('2026-12-14T03:00:00Z')).toBe(Date.UTC(2026, 11, 14, 3, 0, 0));
    expect(parseTimestamp('2026-12-14T03:00:00.5Z')).toBe(Date.UTC(2026, 11, 14, 3, 0, 0, 500));
    expect(parseTimestamp('2026-12-14T03:00:00.123Z')).toBe(Date.UTC(2026, 11, 14, 3, 0, 0, 123));
    expect(parseTimestamp('2028-02-29T23:59:59Z')).toBe(Date.UTC(2028, 1, 29, 23, 59, 59));
    expect(parseTimestamp('1970-01-01T00:00:00Z')).toBe(0);
  });

  it('reads one spelling only', () => {
    const refused = [
      '2026-12-14',
      '2026-12-14T03:00:00',
      '2026-12-14T03:00:00+08:00',
      '2026-12-14T03:00:00z',
      '2026-12-14 03:00:00Z',
      '2026-12-14T03:00Z',
      '2026-12-14T03:00:00.1234Z',
      ' 2026-12-14T03:00:00Z',
      '20261214T030000Z',
      'Mon, 14 Dec 2026 03:00:00 GMT',
      '',
    ];
    for (const text of refused) expect(parseTimestamp(text), text).toBeNull();
    for (const value of [1_797_217_200_000, null, undefined, {}, new Date(NOW)])
      expect(parseTimestamp(value)).toBeNull();
  });

  it('refuses dates and times that do not exist', () => {
    const refused = [
      '2026-02-30T00:00:00Z',
      '2027-02-29T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-00-10T00:00:00Z',
      '2026-04-31T00:00:00Z',
      '2026-12-00T00:00:00Z',
      '2026-12-14T24:00:00Z',
      '2026-12-14T03:60:00Z',
      '2026-12-14T03:00:60Z',
      '0026-12-14T03:00:00Z',
    ];
    for (const text of refused) expect(parseTimestamp(text), text).toBeNull();
  });
});

describe('checkKeyStatement', () => {
  const paths = (input: unknown) => checkKeyStatement(input).map((issue) => issue.path);

  it('accepts a valid statement, with or without a next key', () => {
    expect(checkKeyStatement(valid)).toEqual([]);
    expect(isKeyStatement({ ...valid, next: null, revoked: [] })).toBe(true);
    expect(isKeyStatement({ ...valid, comment: 'ignored' })).toBe(true);
  });

  it('rejects values that are not objects', () => {
    expect(checkKeyStatement(null)).toEqual([{ path: '', message: 'not an object' }]);
    expect(isKeyStatement([valid])).toBe(false);
    expect(isKeyStatement(JSON.stringify(valid))).toBe(false);
    expect(isKeyStatement(undefined)).toBe(false);
  });

  it('points at every broken field', () => {
    expect(paths({ ...valid, type: 'jfox.subtitle-index' })).toEqual(['type']);
    expect(paths({ ...valid, schema: 2 })).toEqual(['schema']);
    expect(paths({ ...valid, version: 0 })).toEqual(['version']);
    expect(paths({ ...valid, version: 1.5 })).toEqual(['version']);
    expect(paths({ ...valid, version: '3' })).toEqual(['version']);
    expect(paths({ ...valid, version: 2 ** 53 })).toEqual(['version']);
    expect(paths({ ...valid, issued: 'yesterday' })).toEqual(['issued']);
    expect(paths({ ...valid, expires: NOW })).toEqual(['expires']);
    expect(paths({ ...valid, expires: valid.issued })).toEqual(['expires']);
    expect(paths({ ...valid, current: 'key' })).toEqual(['current']);
    expect(paths({ ...valid, current: toBase64(new Uint8Array(31)) })).toEqual(['current']);
    expect(paths({ ...valid, next: undefined })).toEqual(['next']);
    expect(paths({ ...valid, next: valid.current })).toEqual(['next']);
    expect(paths({ ...valid, revoked: null })).toEqual(['revoked']);
    expect(paths({ ...valid, revoked: [old.publicKey, 'x'] })).toEqual(['revoked[1]']);
    expect(paths({})).toEqual(['type', 'schema', 'version', 'issued', 'expires', 'current', 'next', 'revoked']);
  });

  it('does not let a key be both in use and revoked', () => {
    expect(paths({ ...valid, revoked: [valid.current] })).toEqual(['revoked[0]']);
    expect(paths({ ...valid, revoked: [old.publicKey, valid.next] })).toEqual(['revoked[1]']);
  });

  it('names the keys that may sign an index: current, then next', () => {
    expect(signingKeys(valid)).toEqual([current.publicKey, next.publicKey]);
    expect(signingKeys({ ...valid, next: null })).toEqual([current.publicKey]);
  });
});

describe('verifyKeyStatement', () => {
  const verify = (
    file: Uint8Array,
    options: { now?: number; trustedVersion?: number; trustedSha256?: string | null; roots?: TestKey[] } = {},
  ) =>
    verifyKeyStatement(file, {
      rootKeys: (options.roots ?? [root]).map((key) => key.publicKey),
      crypto,
      now: options.now ?? NOW,
      trustedVersion: options.trustedVersion,
      trustedSha256: options.trustedSha256,
    });

  it('accepts a statement signed by the root, and names the hash of what was signed', async () => {
    const payload = json(valid);
    expect(await verify(await signFile(payload, root))).toEqual({
      ok: true,
      statement: valid,
      sha256: await sha256(payload),
    });
  });

  it('refuses other content under the version already accepted, and takes the same content again', async () => {
    // Version 3 as first issued, and version 3 issued again with one more key revoked and no new version.
    const first = json(valid);
    const again = json({ ...valid, revoked: [old.publicKey, next.publicKey], next: null });
    const accepted = await sha256(first);
    const reissued = await signFile(again, root);
    expect(await verify(reissued, { trustedVersion: 3, trustedSha256: accepted })).toMatchObject({
      ok: false,
      reason: 'equivocation',
    });
    // The other way round as well: whichever copy came first is the one that stays.
    expect(
      await verify(await signFile(first, root), { trustedVersion: 3, trustedSha256: await sha256(again) }),
    ).toMatchObject({
      ok: false,
      reason: 'equivocation',
    });
    // The same payload, also under another set of signatures.
    expect((await verify(await signFile(first, root), { trustedVersion: 3, trustedSha256: accepted })).ok).toBe(true);
    const second = await createKey();
    const twice = await signFile(first, second, root);
    expect((await verify(twice, { trustedVersion: 3, trustedSha256: accepted, roots: [root, second] })).ok).toBe(true);
    // A newer version may say anything; an unknown hash cannot be compared.
    expect((await verify(reissued, { trustedVersion: 2, trustedSha256: accepted })).ok).toBe(true);
    expect((await verify(reissued, { trustedVersion: 3, trustedSha256: null })).ok).toBe(true);
    expect((await verify(reissued, { trustedVersion: 3 })).ok).toBe(true);
  });

  it('reports a rollback before an equivocation, and an equivocation before an expiry', async () => {
    const file = await signFile(json(valid), root);
    const other = await sha256(json({ ...valid, version: 4 }));
    expect(await verify(file, { trustedVersion: 4, trustedSha256: other })).toMatchObject({ reason: 'rollback' });
    expect(await verify(file, { trustedVersion: 3, trustedSha256: other, now: NOW + 400 * DAY })).toMatchObject({
      reason: 'equivocation',
    });
  });

  it('accepts any one of several roots', async () => {
    const second = await createKey();
    const file = await signFile(json(valid), second);
    expect((await verify(file, { roots: [root, second] })).ok).toBe(true);
    expect(await verify(file, { roots: [root] })).toMatchObject({ ok: false, reason: 'untrusted-key' });
  });

  it('refuses a statement the signing key wrote about itself', async () => {
    const selfMade = { ...valid, version: 99, current: old.publicKey, revoked: [] };
    expect(await verify(await signFile(json(selfMade), current))).toMatchObject({ ok: false, reason: 'untrusted-key' });
    expect(await verify(await signFile(json(selfMade), old))).toMatchObject({ ok: false, reason: 'untrusted-key' });
  });

  it('refuses a statement changed after it was signed', async () => {
    const file = await signFile(json(valid), root);
    const text = JSON.stringify(valid);
    const headerLength = file.length - utf8Encode(text).length;
    // One bit inside the version number.
    const at = headerLength + text.indexOf('"version":3') + '"version":'.length;
    expect(await verify(flipBit(file, at * 8))).toMatchObject({ ok: false, reason: 'bad-signature' });
  });

  it('refuses a root-signed document that is not a key statement', async () => {
    const notKeys = { ...valid, type: 'jfox.subtitle-index' };
    const result = await verify(await signFile(json(notKeys), root));
    expect(result).toMatchObject({ ok: false, reason: 'invalid', issues: [{ path: 'type' }] });
    expect(await verify(await signFile(utf8Encode('not json'), root))).toMatchObject({ reason: 'invalid' });
    expect(await verify(await signFile(Uint8Array.from([0xff, 0xfe]), root))).toMatchObject({ reason: 'invalid' });
  });

  it('refuses a statement older than the one already accepted, and takes the same one again', async () => {
    const file = await signFile(json(valid), root);
    expect(await verify(file, { trustedVersion: 4 })).toMatchObject({ ok: false, reason: 'rollback' });
    expect((await verify(file, { trustedVersion: 3 })).ok).toBe(true);
    expect((await verify(file, { trustedVersion: 2 })).ok).toBe(true);
    expect((await verify(file, { trustedVersion: 0 })).ok).toBe(true);
  });

  it('refuses a statement from the moment it expires', async () => {
    const file = await signFile(json(valid), root);
    const expires = NOW + 90 * DAY;
    expect((await verify(file, { now: expires - 1 })).ok).toBe(true);
    expect(await verify(file, { now: expires })).toMatchObject({ ok: false, reason: 'expired' });
    expect(await verify(file, { now: expires + DAY })).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses when the clock or the remembered version is not a number at all', async () => {
    const file = await signFile(json(valid), root);
    expect(await verify(file, { now: Number.NaN })).toMatchObject({ ok: false, reason: 'expired' });
    expect(await verify(file, { trustedVersion: Number.NaN })).toMatchObject({ ok: false, reason: 'rollback' });
  });

  it('checks the signature before it reads anything else', async () => {
    // Expired, older and of the wrong type, but first of all not signed by the root.
    const file = await signFile(json({ ...valid, type: 'x', version: 1 }), current);
    expect(await verify(file, { now: NOW + 400 * DAY, trustedVersion: 9 })).toMatchObject({ reason: 'untrusted-key' });
  });
});
