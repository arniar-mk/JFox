import { checkPackage, type ContentKind, type SubtitlePackage } from '@jfox/subtitle-core';
import { describe, expect, it } from 'vitest';
import { getFixtureCatalog } from '../fixtures/catalog';
import { createLibraryClient, createPublisher, failureOf, STALL_SHARE, withoutLanguage } from './library';

/*
 * The mock's subtitle library: a throw-away publisher signs an index of the
 * fixture packages, and the client syncs it with @jfox/subtitle-sync.
 */

const NOW = Date.UTC(2026, 11, 14, 3, 0, 0);
const packages = [...getFixtureCatalog().packages.values()];
const live = packages.filter((pack) => pack.kind === 'live-action');

async function library(
  published: readonly SubtitlePackage[] = packages,
  kinds: readonly ContentKind[] = ['live-action'],
) {
  const publisher = await createPublisher(NOW);
  publisher.host.durationMs = 0;
  await publisher.publish(1, published, NOW - 60_000);
  return { publisher, client: createLibraryClient(publisher, kinds) };
}

describe('the mock’s subtitle library', () => {
  it('derives an earlier revision that is still a valid package', () => {
    const pack = live.find((p) => p.languages.includes('en'))!;
    const before = withoutLanguage(pack, 'en', pack.revision - 1);
    expect(checkPackage(before)).toEqual([]);
    expect(before.languages).not.toContain('en');
    expect(before.cues.every((cue) => !('en' in cue.text))).toBe(true);
    expect(before.band).toEqual(pack.band);
  });

  it('syncs the signed index for real: every package of the kinds on offer, verified and stored', async () => {
    const { client } = await library();
    const shares: number[] = [];
    const outcome = await client.sync(
      () => NOW,
      (share) => shares.push(share),
    );
    expect(outcome).toMatchObject({ ok: true, added: live.length, updated: 0 });
    // What was stored is what was published, read back from the bytes.
    expect(outcome.stored.map((pack) => pack.id).sort()).toEqual(live.map((pack) => pack.id).sort());
    expect(outcome.stored.find((pack) => pack.id === live[0]!.id)).toEqual(live[0]);
    expect(client.holding()).toMatchObject({ titleCount: live.length, indexVersion: 1, syncedAt: NOW });
    expect(shares[shares.length - 1]).toBe(1);
    // Nothing new the second time.
    expect(
      await client.sync(
        () => NOW,
        () => undefined,
      ),
    ).toMatchObject({ ok: true, added: 0, updated: 0, stored: [] });
  });

  it('brings a new revision as an update, counted by title', async () => {
    const { publisher, client } = await library(live);
    await client.sync(
      () => NOW,
      () => undefined,
    );
    const changed = live.map((pack, i) =>
      i === 0 ? { ...pack, revision: pack.revision + 1, cues: pack.cues.slice(1) } : pack,
    );
    await publisher.publish(2, changed, NOW);
    const outcome = await client.sync(
      () => NOW,
      () => undefined,
    );
    expect(outcome).toMatchObject({ ok: true, added: 0, updated: 1 });
    expect(client.holding().indexVersion).toBe(2);
  });

  it('refuses an index changed after it was signed, and keeps what it held', async () => {
    const { publisher, client } = await library(live);
    await client.sync(
      () => NOW,
      () => undefined,
    );
    const held = client.holding();
    publisher.host.mode = 'tampered';
    await publisher.publish(2, live.slice(1), NOW);
    expect(
      await client.sync(
        () => NOW,
        () => undefined,
      ),
    ).toEqual({ ok: false, reason: 'rejected', stored: [] });
    expect(client.holding()).toEqual(held);
  });

  it('fails as unavailable when the host does not answer', async () => {
    const { publisher, client } = await library(live);
    publisher.host.mode = 'down';
    expect(
      await client.sync(
        () => NOW,
        () => undefined,
      ),
    ).toEqual({ ok: false, reason: 'unavailable', stored: [] });
    expect(client.holding()).toMatchObject({ titleCount: 0, indexVersion: null, syncedAt: null });
    expect(failureOf({ status: 'unavailable', stage: 'index', detail: '' })).toBe('unavailable');
  });

  it('stops where a stalled host stops, and says how far it got', async () => {
    const one = live.slice(0, 1);
    const { publisher, client } = await library(one);
    publisher.host.mode = 'stalled';
    const shares: number[] = [];
    const stalled = new Promise<void>((resolve) => (publisher.host.onStall = resolve));
    void client.sync(
      () => NOW,
      (share) => shares.push(share),
    );
    await stalled;
    expect(shares[shares.length - 1]).toBeCloseTo(STALL_SHARE, 3);
  });

  it('holds animation only when it is on offer', async () => {
    const both = await library(packages, ['live-action', 'animation']);
    expect(
      await both.client.sync(
        () => NOW,
        () => undefined,
      ),
    ).toMatchObject({ ok: true });
    expect(both.client.holding().titleCount).toBe(new Set(packages.map((pack) => pack.unit.titleId)).size);
  });
});
