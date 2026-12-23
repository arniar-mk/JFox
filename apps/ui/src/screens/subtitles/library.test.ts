import { describe, expect, it } from 'vitest';
import { MockApi } from '../../data/mockApi';
import type { SubtitleLibraryStatus } from '../../data/types';
import { syncLine, syncPhase } from './library';

const NOW = new Date(2026, 11, 13, 22, 0).getTime();
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const status = (over: Partial<SubtitleLibraryStatus> = {}): SubtitleLibraryStatus => ({
  state: 'idle',
  progress: null,
  titleCount: 1024,
  sizeBytes: 46 * 1024 * 1024,
  lastSyncedAt: iso(38),
  indexRevision: 318,
  failure: null,
  lastSync: null,
  recent: [],
  imported: [],
  ...over,
});

const SRT = `1
00:00:01,000 --> 00:00:03,000
请进，外面雨很大。
`;

describe('syncPhase', () => {
  it('is syncing while the library says so, and from the moment a sync was asked for here', () => {
    expect(syncPhase(status({ state: 'syncing', progress: 0.5 }), false)).toBe('syncing');
    expect(syncPhase(status(), true)).toBe('syncing');
    expect(syncPhase(status({ state: 'error', failure: { reason: 'offline', at: iso(5) } }), true)).toBe('syncing');
  });

  it('has failed while a failure stands, and is idle otherwise', () => {
    expect(syncPhase(status({ state: 'error', failure: { reason: 'offline', at: iso(5) } }), false)).toBe('failed');
    expect(syncPhase(status({ state: 'error' }), false)).toBe('failed');
    expect(syncPhase(status(), false)).toBe('idle');
    expect(syncPhase(status({ lastSyncedAt: null, indexRevision: null }), false)).toBe('idle');
  });
});

describe('syncLine', () => {
  it('says nothing when there is nothing new: the facts tell when it last synced', () => {
    expect(syncLine(status(), false)).toBeNull();
  });

  it('gives the progress the library reports, and none for a sync it does not report yet', () => {
    expect(syncLine(status({ state: 'syncing', progress: 0.42 }), false)).toEqual({ kind: 'syncing', progress: 0.42 });
    expect(syncLine(status({ lastSync: { added: 0, updated: 2 } }), true)).toEqual({ kind: 'syncing', progress: null });
  });

  it('names why and when a sync failed, and copes with a failure that says neither', () => {
    expect(syncLine(status({ state: 'error', failure: { reason: 'rejected', at: iso(7) } }), false)).toEqual({
      kind: 'failed',
      reason: 'rejected',
      at: iso(7),
    });
    expect(syncLine(status({ state: 'error' }), false)).toEqual({ kind: 'failed', reason: null, at: null });
  });

  it('tells what the last sync of this session brought', () => {
    expect(syncLine(status({ lastSync: { added: 3, updated: 12 } }), false)).toEqual({
      kind: 'synced',
      added: 3,
      updated: 12,
    });
  });
});

/* What the screen relies on in the library itself (the mock stands in for the backend). */
describe('the library the screen reads', () => {
  it('syncs: progress while it runs, then a result and a later sync time', async () => {
    const api = new MockApi({ syncMs: 4 });
    const before = await api.getSubtitleLibrary();
    expect(before.lastSync).toBeNull();
    const seen: Array<SubtitleLibraryStatus['state']> = [];
    const stop = api.watch('subtitle-library', () => void api.getSubtitleLibrary().then((s) => seen.push(s.state)));
    const after = await api.syncSubtitleLibrary();
    stop();
    expect(seen).toContain('syncing');
    // The mock's library has one update waiting (index 318: English for JFX-209).
    expect(syncLine(after, false)).toEqual({ kind: 'synced', added: 0, updated: 1 });
    expect(Date.parse(after.lastSyncedAt!)).toBeGreaterThanOrEqual(Date.parse(before.lastSyncedAt!));
  });

  it('fails with a reason and keeps what it held', async () => {
    const api = new MockApi({ syncMs: 4, library: 'failing' });
    const start = await api.getSubtitleLibrary();
    expect(syncPhase(start, false)).toBe('failed');
    await expect(api.syncSubtitleLibrary()).rejects.toThrow();
    const after = await api.getSubtitleLibrary();
    expect(syncLine(after, false)).toMatchObject({ kind: 'failed', reason: 'unavailable' });
    expect(after.titleCount).toBe(start.titleCount);
  });

  it('starts empty before the first sync, with nothing recent', async () => {
    const never = await new MockApi({ library: 'never' }).getSubtitleLibrary();
    expect(never.lastSyncedAt).toBeNull();
    expect(never.indexRevision).toBeNull();
    expect(never.recent).toEqual([]);
  });

  it('lists an import as local, and forgets it when it is removed', async () => {
    const api = new MockApi();
    for (const language of ['ja', 'zh'])
      await api.importSubtitles({ target: { titleId: 'JFX-240' }, filename: 'a.srt', content: SRT, language });
    const { imported } = await api.getSubtitleLibrary();
    expect(imported.map((entry) => [entry.title.id, entry.cueCount, entry.title.subtitles?.origin])).toEqual([
      ['JFX-240', 1, 'local'],
    ]);
    expect(imported[0]!.languages).toEqual(['zh', 'ja']);
    await api.removeImportedSubtitles({ titleId: 'JFX-240' });
    expect((await api.getSubtitleLibrary()).imported).toEqual([]);
    expect((await api.getTitles(['JFX-240']))[0]!.subtitles).toBeNull();
  });
});
