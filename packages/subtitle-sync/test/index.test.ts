import { describe, expect, it } from 'vitest';
import * as subtitleSync from '../src/index';
import { MemoryStorage, runSync, webCrypto, type SyncResult } from '../src/index';
import { Host, NOW, Publisher, platform } from './helpers';

describe('@jfox/subtitle-sync', () => {
  it('exports what the README lists', () => {
    const functions = Object.entries(subtitleSync)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name)
      .sort();
    expect(functions).toEqual([
      'MemoryStorage',
      'auditStorage',
      'checkIndex',
      'checkKeyStatement',
      'encodeSignedFile',
      'fromBase64',
      'fromHex',
      'isKeyStatement',
      'isKnownKind',
      'isSubtitleIndex',
      'isSyncState',
      'parseSignedFile',
      'planSync',
      'runSync',
      'sha256Hex',
      'signingKeys',
      'sliceShard',
      'toBase64',
      'toHex',
      'utf8Decode',
      'utf8Encode',
      'verifyIndex',
      'verifyKeyStatement',
      'verifyPackage',
      'verifyShard',
      'verifySignedFile',
      'webCrypto',
    ]);
  });

  it('runs the example of the README', async () => {
    // The publisher's side: three films on a static host.
    const publisher = await Publisher.create();
    for (const id of ['JFX-188', 'JFX-204', 'JFX-231']) await publisher.add(id);
    await publisher.add('ani-yoru-no-eki/e01', { kind: 'animation' });
    await publisher.publishIndex();
    const host = new Host(publisher.files);

    // The client's side, as in the README.
    const storage = new MemoryStorage();
    const progress: number[] = [];
    const result: SyncResult = await runSync({
      fetch: host.fetch,
      storage,
      crypto: webCrypto(platform.crypto.subtle),
      rootKeys: [publisher.root.publicKey],
      select: (entry) => entry.kind === 'live-action',
      now: () => NOW,
      onEvent: (event) => {
        if (event.type === 'progress') progress.push(event.bytesDone / event.bytesTotal);
      },
    });

    expect(result.status).toBe('complete');
    if (result.status !== 'complete') return;
    expect(result.stored.map((change) => change.id).sort()).toEqual(['JFX-188', 'JFX-204', 'JFX-231']);
    expect(result.index.version).toBe(1);
    expect(progress.at(-1)).toBe(1);
    expect(storage.count).toBe(3);
    expect(await storage.readState()).toMatchObject({
      keysVersion: 1,
      indexVersion: 1,
      appliedVersion: 1,
      syncedAt: NOW,
    });
  });
});
