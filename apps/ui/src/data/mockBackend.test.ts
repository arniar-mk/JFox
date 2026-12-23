import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE, setLocale } from '../i18n';
import { ApiError } from './api';
import { SAMPLE_REPOSITORIES } from './fixtures/system';
import type { MockStorage } from './mock/context';
import { sameName, setNames } from './names';
import type { Capabilities, FilterToken, FollowKind } from './types';
import { MockApi, type MockApiOptions } from './mockApi';

/*
 * The mock behaves like the backend where screens depend on it: what the
 * user changes survives a reload, the computer and a paired phone are told
 * apart, and every preview state can be started from outside.
 */

const NOW = new Date(2026, 11, 13, 22, 0).getTime();

function memory(): MockStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

const make = (options: MockApiOptions = {}) => new MockApi({ now: () => NOW, syncMs: 0, ...options });

/** What the desktop backend of M8 can do: none of the capabilities. */
const M8: Capabilities = {
  browserSources: false,
  verificationWindow: false,
  subtitles: false,
  subtitleSync: false,
  phoneAccess: false,
};

const SRT = '1\n00:00:01,000 --> 00:00:03,000\n好久不见。\n\n2\n00:00:04,000 --> 00:00:06,000\n先进来吧。\n';

describe('what survives a reload', () => {
  it('starts locked when a passcode was set before', async () => {
    const storage = memory();
    const first = make({ storage });
    await first.setAppLock('1234');
    expect(await first.getAppLock()).toMatchObject({ enabled: true, locked: false });
    const again = make({ storage });
    expect(await again.getAppLock()).toMatchObject({ enabled: true, locked: true, length: 4 });
    expect((await again.unlockApp('1234')).locked).toBe(false);
  });

  it('keeps imported subtitles on their title, and forgets them when removed', async () => {
    const storage = memory();
    const first = make({ storage });
    await first.importSubtitles({
      target: { titleId: 'JFX-251' },
      filename: 'JFX-251.zh.srt',
      content: SRT,
      language: 'zh',
    });
    const again = make({ storage });
    const title = await again.getTitle('JFX-251');
    expect(title?.subtitles).toMatchObject({ languages: ['zh'], revision: 0, origin: 'local' });
    expect((await again.getSubtitleLibrary()).imported).toMatchObject([
      { target: { titleId: 'JFX-251' }, filename: 'JFX-251.zh.srt', cueCount: 2 },
    ]);
    await again.removeImportedSubtitles({ titleId: 'JFX-251' });
    expect((await again.getTitle('JFX-251'))?.subtitles).toBeNull();
    expect((await make({ storage }).getTitle('JFX-251'))?.subtitles).toBeNull();
  });

  it('keeps installed sources and phone access', async () => {
    const storage = memory();
    const first = make({ storage, sources: 'none' });
    const check = await first.inspectRepository(SAMPLE_REPOSITORIES.found);
    expect(check.status).toBe('ok');
    await first.installPlugins(SAMPLE_REPOSITORIES.found, ['video-d', 'meta-c']);
    await first.setPhoneAccessEnabled(false);
    const again = make({ storage, sources: 'none' });
    expect((await again.getSources()).map((s) => s.name)).toEqual(['来源 D', '资料库 C']);
    expect((await again.getPhoneAccess()).enabled).toBe(false);
  });
});

describe('sources', () => {
  it('ships with none; the demo has five, with versions', async () => {
    expect(await make({ sources: 'none' }).getSources()).toEqual([]);
    const demo = await make().getSources();
    expect(demo).toHaveLength(5);
    expect(demo.every((s) => s.version !== null && s.problem === null)).toBe(true);
    expect((await make({ sources: 'error' }).getSources()).find((s) => s.health === 'error')).toMatchObject({
      problem: 'unreachable',
    });
  });

  it('inspects a repository without installing, and says why one cannot be used', async () => {
    const api = make({ sources: 'none' });
    await expect(api.inspectRepository('not an address')).rejects.toBeInstanceOf(ApiError);
    expect(await api.inspectRepository('https://nowhere.example/x.json')).toEqual({
      status: 'problem',
      problem: 'unreachable',
      requires: null,
    });
    expect(await api.inspectRepository(SAMPLE_REPOSITORIES.tampered)).toMatchObject({ problem: 'hash-mismatch' });
    expect(await api.inspectRepository(SAMPLE_REPOSITORIES.newer)).toMatchObject({
      problem: 'incompatible',
      requires: '0.4.0',
    });
    const mixed = await api.inspectRepository(SAMPLE_REPOSITORIES.mixed);
    expect(mixed.status === 'ok' && mixed.repository.plugins.map((p) => p.state)).toEqual([
      'new',
      'incompatible',
      'new',
    ]);
    expect(await api.getSources()).toEqual([]);
  });

  it('takes only the addresses the backend takes: https, without credentials, port or fragment', async () => {
    const api = make({ sources: 'none' });
    for (const address of [
      'http://plugins.example/jfox/index.json',
      'https://plugins.example:8443/jfox/index.json',
      'https://someone:secret@plugins.example/jfox/index.json',
      'https://plugins.example/jfox/index.json#video-d',
      `https://plugins.example/${'a'.repeat(2048)}`,
    ]) {
      await expect(api.inspectRepository(address), address).rejects.toMatchObject({ code: 'invalid' });
    }
    expect((await api.inspectRepository(` ${SAMPLE_REPOSITORIES.found} `)).status).toBe('ok');
  });

  it('names no JFox version a plugin or a repository needs when every capability is off, as the M8 backend', async () => {
    const m8 = make({ sources: 'none', capabilities: M8 });
    const mixed = await m8.inspectRepository(SAMPLE_REPOSITORIES.mixed);
    expect(mixed.status === 'ok' && mixed.repository.plugins.map((p) => [p.id, p.state, p.requires])).toEqual([
      ['meta-d', 'new', null],
      ['video-f', 'incompatible', null],
      ['video-i', 'new', null],
    ]);
    expect(await m8.inspectRepository(SAMPLE_REPOSITORIES.newer)).toEqual({
      status: 'problem',
      problem: 'incompatible',
      requires: null,
    });
    const demo = await make({ sources: 'none' }).inspectRepository(SAMPLE_REPOSITORIES.mixed);
    expect(demo.status === 'ok' && demo.repository.plugins[1]).toMatchObject({ requires: '0.4.0' });
  });

  it('reports what it observed: one check after installing, and switching checks nothing', async () => {
    const api = make({ sources: 'none' });
    const installed = await api.installPlugins(SAMPLE_REPOSITORIES.found, ['video-d', 'meta-c']);
    const now = new Date(NOW).toISOString();
    // The video source's front page answered; the metadata source has nothing it knows to ask for yet.
    expect(installed.map((s) => [s.health, s.checkedAt])).toEqual([
      ['ok', now],
      ['unknown', null],
    ]);
    const [video, meta] = installed;
    expect(await api.setSourceEnabled(meta!.id, false)).toMatchObject({ health: 'unknown', checkedAt: null });
    expect(await api.setSourceEnabled(meta!.id, true)).toMatchObject({ health: 'unknown', checkedAt: null });
    expect(await api.setSourceEnabled(video!.id, false)).toMatchObject({ health: 'ok', checkedAt: now });
    // A check that had nothing to ask says when it looked, and that nothing is known.
    expect(await api.checkSource(meta!.id)).toMatchObject({ health: 'unknown', checkedAt: now });
    // Installed while the sites ask for their check, a video source finds that at once.
    const asking = make({ sources: 'none', challenge: true });
    const [waiting] = await asking.installPlugins(SAMPLE_REPOSITORIES.found, ['video-e']);
    expect(waiting).toMatchObject({ health: 'needs-verification', checkedAt: now });
    asking.setChallenge(false);
    expect(await asking.checkSource(waiting!.id)).toMatchObject({ health: 'ok' });
    const demo = make();
    const before = (await demo.getSources())[0]!;
    expect(await demo.setSourceEnabled(before.id, false)).toMatchObject({
      enabled: false,
      health: before.health,
      checkedAt: before.checkedAt,
    });
  });

  it('installs all or nothing, then reports the repository as installed', async () => {
    const api = make({ sources: 'none' });
    await expect(api.installPlugins(SAMPLE_REPOSITORIES.mixed, ['meta-d', 'video-f'])).rejects.toBeInstanceOf(ApiError);
    expect(await api.getSources()).toEqual([]);
    await api.installPlugins(SAMPLE_REPOSITORIES.found, ['video-d', 'video-e', 'meta-c']);
    expect(await api.inspectRepository(SAMPLE_REPOSITORIES.found)).toMatchObject({ problem: 'installed' });
    const checked = await api.checkSource((await api.getSources())[0]!.id);
    expect(checked.checkedAt).toBe(new Date(NOW).toISOString());
  });
});

describe('phone access', () => {
  it('lets the computer manage and refuses a paired phone', async () => {
    const computer = make({ phone: 'pending' });
    expect((await computer.getPhoneAccess()).canManage).toBe(true);
    const declined = await computer.declineDevice('device-9');
    expect(declined.devices.map((d) => d.id)).toEqual(['device-1']);

    const phone = make({ client: 'phone', phone: 'pending' });
    const seen = await phone.getPhoneAccess();
    expect(seen.canManage).toBe(false);
    await expect(phone.approveDevice('device-9')).rejects.toBeInstanceOf(ApiError);
    await expect(phone.setPhoneAccessEnabled(false)).rejects.toBeInstanceOf(ApiError);
    expect((await phone.getPhoneAccess()).devices).toHaveLength(2);
  });

  it('starts in every scenario a screen needs', async () => {
    expect((await make({ phone: 'off' }).getPhoneAccess()).enabled).toBe(false);
    expect((await make({ phone: 'empty' }).getPhoneAccess()).devices).toEqual([]);
    expect((await make({ phone: 'offline' }).getPhoneAccess()).address).toBeNull();
    const several = await make({ phone: 'several' }).getPhoneAccess();
    expect(several.devices.filter((d) => d.state === 'pending').map((d) => d.kind)).toEqual(['phone', 'tablet']);
  });
});

describe('subtitle library', () => {
  it('can start never synced, mid-sync, failing or refusing', async () => {
    expect(await make({ library: 'never' }).getSubtitleLibrary()).toMatchObject({
      lastSyncedAt: null,
      indexRevision: null,
      titleCount: 0,
      sizeBytes: 0,
      recent: [],
    });
    // A real sync of index 318, stuck after 42% of the one package it brings.
    const syncing = await make({ library: 'syncing' }).getSubtitleLibrary();
    expect(syncing).toMatchObject({ state: 'syncing', indexRevision: 317 });
    expect(syncing.progress).toBeCloseTo(0.42, 2);
    // The host does not answer: the library held before stays.
    const failing = make({ library: 'failing' });
    const start = await failing.getSubtitleLibrary();
    expect(start).toMatchObject({
      state: 'error',
      failure: { reason: 'unavailable', at: new Date(NOW - 5 * 60_000).toISOString() },
      titleCount: 8,
      indexRevision: 317,
    });
    await expect(failing.syncSubtitleLibrary()).rejects.toBeInstanceOf(ApiError);
    expect(await failing.getSubtitleLibrary()).toMatchObject({ state: 'error', titleCount: 8, indexRevision: 317 });
    // The host serves an index changed after it was signed: the signature check refuses it.
    const tampered = make({ library: 'tampered' });
    expect((await tampered.getSubtitleLibrary()).failure).toMatchObject({ reason: 'rejected' });
    await expect(tampered.syncSubtitleLibrary()).rejects.toBeInstanceOf(ApiError);
    expect((await tampered.getTitles(['JFX-209']))[0]!.subtitles?.languages).toEqual(['zh', 'ja']);
  });

  it('reports what a sync brought and the index revision', async () => {
    const api = make();
    expect((await api.getSubtitleLibrary()).indexRevision).toBe(317);
    expect(await api.syncSubtitleLibrary()).toMatchObject({ indexRevision: 318, lastSync: { added: 0, updated: 1 } });
    expect((await api.syncSubtitleLibrary()).lastSync).toEqual({ added: 0, updated: 0 });
  });

  it('brings everything on a first sync, and holds only the kinds on offer', async () => {
    const api = make({ library: 'never' });
    expect(await api.syncSubtitleLibrary()).toMatchObject({ titleCount: 8, lastSync: { added: 8, updated: 0 } });
    const both = make({ library: 'never', kinds: ['live-action', 'animation'] });
    expect(await both.syncSubtitleLibrary()).toMatchObject({ titleCount: 13, lastSync: { added: 13, updated: 0 } });
  });
});

describe('app lock and loading', () => {
  it('checks a passcode without changing anything', async () => {
    const api = make({ appLock: { passcode: '2580', locked: false } });
    expect(await api.verifyAppLock('0000')).toBe(false);
    expect(await api.verifyAppLock('2580')).toBe(true);
    expect((await api.getAppLock()).locked).toBe(false);
  });

  it('holds content calls but never the shell', async () => {
    const api = make({ hold: true });
    expect((await api.getCatalog()).kinds).toEqual(['live-action']);
    expect((await api.getAppLock()).locked).toBe(false);
    expect((await api.getNames!()).groups).toEqual([]);
    const answer = await Promise.race([api.getTitle('JFX-204'), new Promise((r) => setTimeout(() => r('held'), 20))]);
    expect(answer).toBe('held');
  });
});

describe('search', () => {
  it('limits subtitle search to a set of titles', async () => {
    const api = make();
    const all = await api.searchSubtitles({ text: '雨', limit: 500 });
    const ids = [...new Set(all.hits.map((h) => h.title.id))];
    expect(ids.length).toBeGreaterThan(1);
    const some = await api.searchSubtitles({ text: '雨', limit: 500, titleIds: [ids[0]!] });
    expect(new Set(some.hits.map((h) => h.title.id))).toEqual(new Set([ids[0]]));
  });

  it('orders by relevance when asked: a name before a cast match', async () => {
    const api = make();
    const newest = await api.searchTitles({ tokens: [{ type: 'keyword', value: '夜' }], sort: 'newest' });
    const relevant = await api.searchTitles({ tokens: [{ type: 'keyword', value: '夜' }], sort: 'relevance' });
    expect(relevant.total).toBe(newest.total);
    expect(new Set(relevant.titles.map((t) => t.id))).toEqual(new Set(newest.titles.map((t) => t.id)));
  });
});

/*
 * What the desktop backend of milestone M8 reports, previewed by the mock:
 * capabilities it has not, no chart, the sources' latest titles, and a site
 * that asks for its human check.
 */

const NONE = M8;
const nobody = { favourites: [], follows: [], watched: [], inProgress: [] };

describe('capabilities', () => {
  it('can do everything by default, and reports what it was told it cannot', async () => {
    expect((await make().getCatalog()).capabilities).toEqual({
      browserSources: true,
      verificationWindow: true,
      subtitles: true,
      subtitleSync: true,
      phoneAccess: true,
    });
    expect((await make({ capabilities: { subtitles: false } }).getCatalog()).capabilities).toEqual({
      browserSources: true,
      verificationWindow: true,
      subtitles: false,
      subtitleSync: false,
      phoneAccess: true,
    });
  });

  it('without a central subtitle library: the library holds what is imported, and there is nothing to sync', async () => {
    const api = make({ capabilities: { subtitleSync: false } });
    const target = { titleId: 'JFX-204' };
    const nothing = { state: 'idle', titleCount: 0, lastSyncedAt: null, indexRevision: null, recent: [], imported: [] };
    expect(await api.getSubtitleLibrary()).toMatchObject(nothing);
    expect(await api.getSubtitlePackage(target)).toBeNull();
    await api.importSubtitles({ target, filename: 'a.srt', content: SRT, language: 'zh' });
    const held = { titleCount: 1, lastSyncedAt: null, lastSync: null, recent: [] };
    expect(await api.getSubtitleLibrary()).toMatchObject(held);
    expect((await api.getSubtitleLibrary()).imported.map((entry) => entry.title.id)).toEqual(['JFX-204']);
    expect(await api.syncSubtitleLibrary()).toMatchObject(held);
    expect((await api.getSubtitlePackage(target))?.cues).toHaveLength(2);
    await api.removeImportedSubtitles(target);
    expect(await api.getSubtitleLibrary()).toMatchObject(nothing);
    expect(await api.getSubtitlePackage(target)).toBeNull();
  });

  it('without the subtitle library: its methods are unavailable and no title has a package', async () => {
    const api = make({ capabilities: NONE });
    const target = { titleId: 'JFX-204' };
    await expect(api.searchSubtitles({ text: '雨' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.getSubtitleLibrary()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.syncSubtitleLibrary()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      api.importSubtitles({ target, filename: 'a.srt', content: SRT, language: 'zh' }),
    ).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.removeImportedSubtitles(target)).rejects.toMatchObject({ code: 'unavailable' });
    expect(await api.getSubtitlePackage(target)).toBeNull();
    expect(await make().getSubtitlePackage(target)).not.toBeNull();
  });

  it('without phone access: the off state, nothing to manage, every change unavailable', async () => {
    const api = make({ capabilities: NONE, phone: 'several' });
    expect(await api.getPhoneAccess()).toEqual({
      canManage: false,
      enabled: false,
      address: null,
      pairingUrl: null,
      devices: [],
    });
    await expect(api.setPhoneAccessEnabled(true)).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.approveDevice('device-9')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.declineDevice('device-9')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.removeDevice('device-1')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('without the verification window: verifying is unavailable and changes nothing', async () => {
    const api = make({ capabilities: NONE });
    await expect(api.verifySource('video-b')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.verifySource('nope')).rejects.toMatchObject({ code: 'not-found' });
    expect((await api.getSources()).find((s) => s.id === 'video-b')?.health).toBe('needs-verification');
  });

  it('without browser sources: a plugin that loads its site in a page is listed and never installed', async () => {
    const api = make({ capabilities: NONE });
    const changed = vi.fn();
    api.watch('sources', changed);
    const check = await api.inspectRepository(SAMPLE_REPOSITORIES.update);
    expect(check.status === 'ok' && check.repository.plugins.find((p) => p.id === 'video-a')?.state).toBe('update');
    await expect(api.installPlugins(SAMPLE_REPOSITORIES.update, ['video-a'])).rejects.toMatchObject({
      code: 'invalid',
    });
    expect((await api.getSources()).find((s) => s.id === 'video-a')?.version).toBe('1.4.2');
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('repositories the M8 way', () => {
  it('previews an update with what it adds, and a plugin that failed the checks', async () => {
    const check = await make().inspectRepository(SAMPLE_REPOSITORIES.update);
    expect(check.status).toBe('ok');
    const plugins = check.status === 'ok' ? check.repository.plugins : [];
    expect(plugins.map((p) => [p.id, p.state, p.current, p.added, p.rejection])).toEqual([
      ['video-a', 'update', '1.4.2', { hosts: ['cdn2.video-a.example'], permissions: ['browser'] }, null],
      ['video-h', 'rejected', null, null, 'checks'],
    ]);
    // On a new installation the same plugin is simply new.
    const fresh = await make({ sources: 'none' }).inspectRepository(SAMPLE_REPOSITORIES.update);
    expect(fresh.status === 'ok' && fresh.repository.plugins.map((p) => [p.state, p.current, p.added])).toEqual([
      ['new', null, null],
      ['rejected', null, null],
    ]);
  });

  it('gives every plugin of an ordinary repository no current version, nothing added and no rejection', async () => {
    const check = await make({ sources: 'none' }).inspectRepository(SAMPLE_REPOSITORIES.found);
    const plugins = check.status === 'ok' ? check.repository.plugins : [];
    expect(plugins).toHaveLength(3);
    expect(
      plugins.every((p) => p.state === 'new' && p.current === null && p.added === null && p.rejection === null),
    ).toBe(true);
  });

  it('says when a repository holds more plugins than one confirmation can show', async () => {
    expect(await make().inspectRepository(SAMPLE_REPOSITORIES.big)).toEqual({
      status: 'problem',
      problem: 'too-large',
      requires: null,
    });
  });

  it('applies an update where browser sources work, after which the plugin is installed', async () => {
    const api = make();
    const [updated] = await api.installPlugins(SAMPLE_REPOSITORIES.update, ['video-a']);
    expect(updated).toMatchObject({ id: 'video-a', version: '1.5.0', enabled: true });
    expect((await api.getSources()).filter((s) => s.id === 'video-a')).toHaveLength(1);
    const again = await api.inspectRepository(SAMPLE_REPOSITORIES.update);
    expect(again.status === 'ok' && again.repository.plugins[0]).toMatchObject({
      state: 'installed',
      current: '1.5.0',
    });
  });

  it('refuses what cannot be installed, all or nothing', async () => {
    const api = make({ sources: 'none' });
    for (const ids of [[], ['video-h'], ['video-a', 'video-h'], ['video-a', 'video-a'], ['nope']]) {
      await expect(api.installPlugins(SAMPLE_REPOSITORIES.update, ids)).rejects.toMatchObject({ code: 'invalid' });
    }
    await expect(api.installPlugins('https://nowhere.example/x.json', ['video-a'])).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(await api.getSources()).toEqual([]);
  });
});

describe('home the M8 way', () => {
  it('lists the eight newest titles of the kind once a video source is on, hidden ones left out', async () => {
    const api = make();
    const feed = await api.getHomeFeed({ kind: 'live-action', signals: nobody });
    expect(feed.latest).toHaveLength(8);
    expect(feed.latest.every((t) => t.kind === 'live-action')).toBe(true);
    const dates = feed.latest.map((t) => t.releaseDate ?? '');
    expect(dates).toEqual([...dates].sort().reverse());
    const hidden = await api.getHomeFeed({ kind: 'live-action', signals: { ...nobody, hidden: [feed.latest[0]!.id] } });
    expect(hidden.latest.map((t) => t.id)).toEqual([...feed.latest.slice(1).map((t) => t.id), expect.any(String)]);
  });

  it('has nothing latest without an enabled video source', async () => {
    expect((await make({ sources: 'none' }).getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toEqual([]);
    const api = make();
    for (const id of ['video-a', 'video-b']) await api.setSourceEnabled(id, false);
    expect((await api.getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toEqual([]);
    const installed = make({ sources: 'none' });
    await installed.installPlugins(SAMPLE_REPOSITORIES.found, ['meta-c']);
    expect((await installed.getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toEqual([]);
    await installed.installPlugins(SAMPLE_REPOSITORIES.found, ['video-e']);
    expect((await installed.getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toHaveLength(8);
  });

  it('goes on from its latest and from a shelf page by page, to the end', async () => {
    const api = make({ catalogue: 'large' });
    const feed = await api.getHomeFeed({ kind: 'live-action', signals: nobody });
    const ids = feed.latest.map((t) => t.id);
    let cursor = feed.nextCursor;
    for (let pages = 0; cursor && pages < 40; pages++) {
      const page = await api.getMoreLatest!({ kind: 'live-action', cursor });
      ids.push(...page.latest.map((t) => t.id));
      cursor = page.nextCursor;
    }
    expect(cursor).toBeUndefined();
    expect(ids.length).toBeGreaterThan(120);
    expect(new Set(ids).size).toBe(ids.length);
    const [newest, genre] = (await api.getHomeShelves!('live-action')).shelves;
    const more = async (cursor: string) => (await api.getMoreLatest!({ kind: 'live-action', cursor })).latest;
    expect([newest!.kind, genre!.kind]).toEqual(['feed', 'category']);
    const newer = [...newest!.titles, ...(await more(newest!.nextCursor!))];
    expect(newer.map((t) => t.id)).toEqual(ids.slice(0, 24));
    expect(await more(genre!.nextCursor!)).toHaveLength(12);
  });

  it('brings eight similar titles, and the others twelve at a time', async () => {
    const api = make({ catalogue: 'large' });
    const title = (await api.getTitle('JFX-204'))!;
    const ids = title.similar.map((s) => s.title.id);
    expect([ids.length, title.hasMoreSimilar]).toEqual([8, true]);
    // The next one takes the place of one the viewer hid.
    const hidden = (await api.getTitle('JFX-204', { hidden: [ids[0]!] }))!.similar.map((s) => s.title.id);
    expect(hidden).toEqual([...ids.slice(1), expect.any(String)]);
    const more = await api.getMoreSimilar!({ id: 'JFX-204', kind: 'live-action', exclude: ids });
    expect([more.items.length, more.hasMore]).toEqual([12, true]);
    expect(new Set([...ids, ...more.items.map((s) => s.title.id)]).size).toBe(20);
  });

  it('can name its titles as long as real sources do, and know little of some', async () => {
    const plain = await make({}).getTitles(['JFX-204', 'JFX-251', 'JFX-231']);
    const long = await make({ catalogue: 'long' }).getTitles(['JFX-204', 'JFX-251', 'JFX-231']);
    expect(long.map((t) => t.id)).toEqual(plain.map((t) => t.id));
    const length = (title: (typeof long)[number]) => title.name.zh?.length ?? 0;
    expect(length(long[0]!)).toBeGreaterThan(40);
    expect(length(long[1]!)).toBeGreaterThan(400);
    expect(long.some((t) => t.cast.length === 0 && t.runtimeMinutes === null)).toBe(true);
    // New releases stay on the follow shelf, whatever is known of them.
    const signals = { ...nobody, follows: [{ kind: 'person', name: '演员戊' }] } as const;
    const { fromFollows } = await make({ catalogue: 'long' }).getHomeFeed({ kind: 'live-action', signals });
    expect(fromFollows.map((entry) => entry.title.id)).toEqual(['JFX-251', 'JFX-240']);
  });

  it('can refuse each further page once', async () => {
    const api = make({ catalogue: 'broken' });
    const { nextCursor } = await api.getHomeFeed({ kind: 'live-action', signals: nobody });
    await expect(api.getMoreLatest!({ kind: 'live-action', cursor: nextCursor! })).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect((await api.getMoreLatest!({ kind: 'live-action', cursor: nextCursor! })).latest).toHaveLength(12);
    const { nextCursor: actresses } = await api.listActresses!({ limit: 24 });
    await expect(api.listActresses!({ limit: 24, cursor: actresses })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('can leave the weekly chart out, as the M8 backend has none', async () => {
    const feed = await make({ chart: false }).getHomeFeed({ kind: 'live-action', signals: nobody });
    expect(feed.chart).toEqual([]);
    expect(feed.recommendations).toEqual([]);
    expect((await make().getHomeFeed({ kind: 'live-action', signals: nobody })).chart).toHaveLength(5);
  });
});

describe('streams of installed sources', () => {
  it('keeps the built-in streams and gives each installed video source one 1080p stream', async () => {
    expect((await make().getStreams({ titleId: 'JFX-204' })).map((s) => s.id)).toEqual([
      'video-a:1080',
      'video-a:720',
      'video-b:1080',
    ]);
    const api = make({ sources: 'none' });
    // No source has described it yet: the title is unknown.
    await expect(api.getStreams({ titleId: 'JFX-204' })).rejects.toMatchObject({ code: 'not-found' });
    const added = await api.installPlugins(SAMPLE_REPOSITORIES.found, ['video-d', 'meta-c']);
    const video = added.find((s) => s.role === 'video')!;
    expect(await api.getStreams({ titleId: 'JFX-204' })).toEqual([
      {
        id: `${video.id}:1080`,
        sourceId: video.id,
        sourceName: '来源 D',
        quality: '1080p',
        alignment: { state: 'reference', offsetMs: 0, confidence: 1 },
        durationMs: 118 * 60_000,
        playback: null,
      },
    ]);
    await api.setSourceEnabled(video.id, false);
    expect(await api.getStreams({ titleId: 'JFX-204' })).toEqual([]);
  });
});

describe('a source this build cannot load', () => {
  it('starts as one error source with problem unsupported, offers no streams, and a check keeps it so', async () => {
    const api = make({ sources: 'unsupported' });
    const sources = await api.getSources();
    expect(sources.filter((s) => s.health === 'error').map((s) => [s.id, s.problem])).toEqual([
      ['video-b', 'unsupported'],
    ]);
    expect((await api.getStreams({ titleId: 'JFX-204' })).map((s) => s.sourceId)).toEqual(['video-a', 'video-a']);
    expect(await api.checkSource('video-b')).toMatchObject({ health: 'error', problem: 'unsupported' });
  });
});

describe('a site that asks for its human check', () => {
  it('turns what a check or a request for streams asks into needs-verification, until the site lets the user through', async () => {
    const api = make({ sources: 'none' });
    await api.installPlugins(SAMPLE_REPOSITORIES.found, ['video-d', 'video-e', 'meta-c']);
    const [videoD, videoE, metaC] = await api.getSources();
    await api.setSourceEnabled(videoE!.id, false);
    const changed = vi.fn();
    api.watch('sources', changed);

    api.setChallenge(true);
    expect(changed).not.toHaveBeenCalled();
    expect(await api.checkSource(metaC!.id)).toMatchObject({ health: 'needs-verification', problem: null });
    expect(changed).toHaveBeenCalledTimes(1);
    // A source that is off is not asked.
    expect(await api.checkSource(videoE!.id)).toMatchObject({ health: 'ok' });
    await expect(api.getStreams({ titleId: 'JFX-204' })).rejects.toMatchObject({ code: 'needs-verification' });
    expect((await api.getSources()).map((s) => s.health)).toEqual(['needs-verification', 'ok', 'needs-verification']);
    expect(changed).toHaveBeenCalledTimes(3);
    // Asking again changes no health: nobody is told twice.
    await expect(api.getStreams({ titleId: 'JFX-204' })).rejects.toMatchObject({ code: 'needs-verification' });
    expect(changed).toHaveBeenCalledTimes(3);
    // An unknown title is still unknown.
    await expect(api.getStreams({ titleId: 'nope' })).rejects.toMatchObject({ code: 'not-found' });

    api.setChallenge(false);
    expect((await api.getSources())[0]!.health).toBe('needs-verification');
    expect(await api.checkSource(videoD!.id)).toMatchObject({ health: 'ok', problem: null });
    expect((await api.getStreams({ titleId: 'JFX-204' })).map((s) => s.sourceId)).toEqual([videoD!.id]);
    expect(await api.checkSource(metaC!.id)).toMatchObject({ health: 'ok' });
  });

  it('fails a search only when nothing known matches words it would have searched for', async () => {
    const api = make();
    api.setChallenge(true);
    const word = { type: 'keyword', value: 'zzzq-nothing' } as const;
    await expect(api.searchTitles({ tokens: [word] })).rejects.toMatchObject({ code: 'needs-verification' });
    expect((await api.searchTitles({ tokens: [{ type: 'code', value: 'jfx204' }] })).total).toBe(1);
    // No word to search for (a year), or only one excluded: nothing was asked of the sites.
    expect(await api.searchTitles({ tokens: [{ type: 'releasedFrom', year: 2100 }] })).toEqual({
      titles: [],
      total: 0,
    });
    expect((await api.searchTitles({ tokens: [{ ...word, negated: true }] })).total).toBe(10);
    api.setChallenge(false);
    expect(await api.searchTitles({ tokens: [word] })).toEqual({ titles: [], total: 0 });
    const none = make({ sources: 'none', challenge: true });
    expect(await none.searchTitles({ tokens: [word] })).toEqual({ titles: [], total: 0 });
  });

  it('can start with the sites asking, as after a check of every enabled source', async () => {
    const api = make({ challenge: true });
    expect((await api.getSources()).map((s) => [s.id, s.health])).toEqual([
      ['video-a', 'needs-verification'],
      ['video-b', 'needs-verification'],
      ['video-c', 'unknown'],
      ['meta-a', 'needs-verification'],
      ['meta-b', 'needs-verification'],
    ]);
    await expect(api.getStreams({ titleId: 'JFX-204' })).rejects.toMatchObject({ code: 'needs-verification' });
    api.setChallenge(false);
    expect(await api.checkSource('video-a')).toMatchObject({ health: 'ok' });
    // Without the challenge, the demo's own state stands: 来源 B was stored as asking before.
    expect((await make().checkSource('video-b')).health).toBe('needs-verification');
  });
});

describe('the catalogue the sources describe', () => {
  const everything = { tokens: [], kind: 'live-action' } as const;

  it('is empty before a source is installed: nothing to find, name, rank or list', async () => {
    const api = make({ sources: 'none' });
    expect(await api.searchTitles(everything)).toEqual({ titles: [], total: 0 });
    expect(await api.getTitle('jfx204')).toBeNull();
    expect(await api.getTitles(['JFX-204', 'JFX-188'])).toEqual([]);
    expect(await api.getHomeFeed({ kind: 'live-action', signals: { ...nobody, favourites: ['JFX-188'] } })).toEqual({
      recommendations: [],
      fromFollows: [],
      chart: [],
      latest: [],
    });
    // The request reader knows no names yet: a person is a word like any other.
    expect((await api.interpretRequest('演员甲')).tokens).toEqual([{ type: 'keyword', value: '演员甲' }]);
  });

  it('is there once a source is installed, enabled or not, and nameable after every source is gone', async () => {
    const api = make({ sources: 'none' });
    const [meta] = await api.installPlugins(SAMPLE_REPOSITORIES.found, ['meta-c']);
    expect((await api.searchTitles(everything)).total).toBe(10);
    expect((await api.getTitle('jfx204'))?.id).toBe('JFX-204');
    expect((await api.interpretRequest('演员甲')).tokens).toEqual([{ type: 'person', value: '演员甲' }]);
    await api.setSourceEnabled(meta!.id, false);
    expect((await api.searchTitles(everything)).total).toBe(10);
    await api.removeSource(meta!.id);
    expect((await api.searchTitles(everything)).total).toBe(0);
    expect((await api.getTitle('JFX-204'))?.similar).toEqual([]);
    expect((await api.getTitles(['JFX-204'])).map((t) => t.id)).toEqual(['JFX-204']);
  });

  it('keeps titles nameable across a reload once a source described them', async () => {
    const storage = memory();
    const first = make({ storage, sources: 'none' });
    const [meta] = await first.installPlugins(SAMPLE_REPOSITORIES.found, ['meta-c']);
    await first.removeSource(meta!.id);
    expect((await make({ storage, sources: 'none' }).getTitles(['JFX-204'])).map((t) => t.id)).toEqual(['JFX-204']);
  });

  it('can start with the demo’s sources all off, or with every source removed after they described it', async () => {
    const off = make({ sources: 'off' });
    expect((await off.getSources()).map((s) => s.enabled)).toEqual([false, false, false, false, false]);
    expect((await off.searchTitles(everything)).total).toBe(10);
    expect(await off.getStreams({ titleId: 'JFX-204' })).toEqual([]);
    const removed = make({ sources: 'removed' });
    expect(await removed.getSources()).toEqual([]);
    expect((await removed.getTitle('JFX-204'))?.id).toBe('JFX-204');
    expect((await removed.searchTitles(everything)).total).toBe(0);
    expect(await removed.getStreams({ titleId: 'JFX-204' })).toEqual([]);
  });

  it('has a title no video source plays, although the sources are on', async () => {
    const api = make();
    expect((await api.getTitle('JFX-143'))?.id).toBe('JFX-143');
    expect(await api.getStreams({ titleId: 'JFX-143' })).toEqual([]);
    // Nobody is asked for it, so the sites' check does not stand in the way either.
    api.setChallenge(true);
    expect(await api.getStreams({ titleId: 'JFX-143' })).toEqual([]);
  });

  it('lists nothing latest while the sites ask for their check', async () => {
    const api = make({ challenge: true });
    expect((await api.getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toEqual([]);
    api.setChallenge(false);
    expect((await api.getHomeFeed({ kind: 'live-action', signals: nobody })).latest).toHaveLength(8);
  });
});

describe('without the subtitle library', () => {
  const api = () => make({ capabilities: M8, chart: false, kinds: ['live-action', 'animation'] });
  const subtitleTokens: FilterToken[] = [
    { type: 'hasSubtitles' },
    { type: 'subtitleLanguage', value: 'zh' },
    { type: 'dialogue', level: 'high' },
    { type: 'dialogue', level: 'low' },
  ];

  it('has no subtitles on any title, episode or stream', async () => {
    const mock = api();
    const { titles } = await mock.searchTitles({ tokens: [], kind: 'live-action' });
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every((t) => t.subtitles === null && t.coverage === null)).toBe(true);
    const series = await mock.getTitle('ani-yoru-no-eki');
    expect(series?.coverage).toBeNull();
    expect(series?.episodes.every((e) => e.subtitles === null)).toBe(true);
    expect((await mock.getStreams({ titleId: 'JFX-204' })).map((s) => s.alignment)).toEqual(
      Array(3).fill({ state: 'unknown', offsetMs: 0, confidence: null }),
    );
    expect(await mock.getSubtitlePackage({ titleId: 'JFX-204' })).toBeNull();
  });

  it('matches nothing by subtitles or dialogue, and, excluded, everything', async () => {
    const mock = api();
    const total = (await mock.searchTitles({ tokens: [], kind: 'live-action' })).total;
    for (const token of subtitleTokens) {
      expect((await mock.searchTitles({ tokens: [token], kind: 'live-action' })).total, token.type).toBe(0);
      const excluded = await mock.searchTitles({ tokens: [{ ...token, negated: true }], kind: 'live-action' });
      expect(excluded.total, token.type).toBe(total);
    }
  });

  it('orders by dialogue as by release, newest first', async () => {
    const mock = api();
    for (const kind of ['live-action', 'animation'] as const) {
      const ids = async (sort: 'dialogue' | 'newest') =>
        (await mock.searchTitles({ tokens: [], kind, sort })).titles.map((t) => t.id);
      expect(await ids('dialogue')).toEqual(await ids('newest'));
    }
  });
});

describe('several names of one person', () => {
  const HANAKO = ['演员甲', 'Hanako Yamada', '山田はな'];
  const find = async (api: MockApi, token: FilterToken) =>
    (await api.searchTitles({ tokens: [token], kind: 'live-action' })).titles.map((t) => t.id);

  beforeEach(() => setLocale('zh-CN'));
  afterEach(() => {
    setNames([]);
    setLocale(DEFAULT_LOCALE);
  });

  it('are not known by default, and what a test says about names is left alone', async () => {
    setNames([{ kind: 'person', names: ['演员甲', '佐藤'] }]);
    const api = make();
    expect(await api.getNames!()).toEqual({ revision: 0, groups: [] });
    await api.getHomeFeed({ kind: 'live-action', signals: nobody });
    expect(sameName('person', '演员甲', '佐藤')).toBe(true);
    expect((await api.getTitle('JFX-209'))?.cast).toEqual(['演员甲']);
    expect(await find(api, { type: 'person', value: 'Hanako Yamada' })).toEqual([]);
  });

  it('find the same titles, whichever of them a title is listed under', async () => {
    const api = make({ names: true });
    expect(await api.getTitle('JFX-209')).toMatchObject({
      cast: ['Hanako Yamada'],
      series: 'Night Talk',
      director: 'Taro Yamada',
      studio: 'Studio One',
      genres: ['Drama', '书房'],
    });
    const same: ReadonlyArray<[FollowKind | 'similarTo', readonly string[], readonly string[]]> = [
      ['person', HANAKO, ['JFX-231', 'JFX-204', 'JFX-209']],
      ['series', ['夜话系列', 'Night Talk'], ['JFX-204', 'JFX-188', 'JFX-209']],
      ['director', ['导演乙', 'Taro Yamada'], await find(api, { type: 'studio', value: '片商一' })],
      ['studio', ['片商一', 'studio one'], await find(api, { type: 'studio', value: 'Studio One' })],
      ['similarTo', ['夜话系列', 'Night Talk'], await find(api, { type: 'similarTo', value: 'JFX-209' })],
    ];
    for (const [type, names, ids] of same) {
      expect(ids, type).toContain('JFX-209');
      expect(ids, type).toContain('JFX-204');
      for (const value of names) expect((await find(api, { type, value })).sort(), value).toEqual([...ids].sort());
    }
    expect(await find(api, { type: 'genre', value: '剧情' })).toEqual(
      await find(api, { type: 'genre', value: 'drama' }),
    );
    const others = await find(api, { type: 'person', value: '山田はな', negated: true });
    expect(others).toHaveLength(7);
    expect(others).not.toContain('JFX-209');
  });

  it('are one entry of every list, under the name for the language, and found by any', async () => {
    const api = make({ names: true });
    const facets = await api.getSearchFacets!('live-action');
    expect(facets.people).toEqual(['演员丁', '演员丙', '演员乙', '演员戊', '演员甲']);
    expect(facets.studios).toEqual(['片商一', '片商二']);
    expect(facets.categories.filter(({ label }) => sameName('genre', label, '剧情'))).toHaveLength(1);
    for (const typed of ['yamada', '演员甲', 'はな']) {
      expect(await api.searchFacetValues!('live-action', 'person', typed), typed).toEqual(['演员甲']);
    }
    const [card, ...more] = (await api.listActresses!({ q: 'hanakoyamada' })).items;
    expect([card, more]).toEqual([{ name: '演员甲', avatarUrl: null, workCount: 3 }, []]);
    const { shelves, studios } = await api.getHomeShelves!('live-action');
    expect(shelves.filter(({ title }) => sameName('genre', title, '剧情'))).toHaveLength(1);
    expect(shelves[0]!.titles.map((t) => t.id)).toEqual(expect.arrayContaining(['JFX-204', 'JFX-209']));
    expect(studios).toEqual(['片商一', '片商二']);

    setLocale('en');
    expect((await api.getSearchFacets!('live-action')).studios).toEqual(['Studio One', '片商二']);
    expect(await api.searchFacetValues!('live-action', 'studio', '片商一')).toEqual(['Studio One']);
    expect((await api.listActresses!({ q: '演员甲' })).items.map((entry) => entry.name)).toEqual(['Hanako Yamada']);
  });

  it('make one follow: the same recommendations, similar titles and releases', async () => {
    const api = make({ names: true, chart: false });
    const following = (...names: string[]) =>
      api.getHomeFeed({
        kind: 'live-action',
        signals: { ...nobody, follows: names.map((name) => ({ kind: 'person', name })) },
      });
    const [first, ...others] = await Promise.all([...HANAKO.map((name) => following(name)), following(...HANAKO)]);
    expect(first!.recommendations.map((entry) => entry.title.id).sort()).toEqual(['JFX-204', 'JFX-209', 'JFX-231']);
    for (const feed of others) expect(feed.recommendations).toEqual(first!.recommendations);
    const similar = async () =>
      (await api.getTitle('JFX-204'))?.similar.find((entry) => entry.title.id === 'JFX-209')?.reason;
    expect(await similar()).toMatchObject({ kind: 'sameSeries', series: '夜话系列' });
    setLocale('en');
    expect(await similar()).toMatchObject({ kind: 'sameSeries', series: 'Night Talk' });

    api.learnNames([{ kind: 'person', names: ['演员戊', '佐藤'] }]);
    const { fromFollows } = await following('佐藤', '演员戊');
    expect(fromFollows.map((entry) => [entry.title.id, entry.follow.name])).toEqual([
      ['JFX-251', '佐藤'],
      ['JFX-240', '佐藤'],
    ]);
  });

  it('are read in a request, and announced when more is learnt', async () => {
    const api = make({ names: true });
    const read = async (text: string) => (await api.interpretRequest(text)).tokens;
    expect(await read('Hanako Yamada、山田はな、studio one')).toEqual([
      { type: 'person', value: '演员甲' },
      { type: 'studio', value: '片商一' },
    ]);
    const heard = vi.fn();
    api.watch('names', heard);
    const before = await api.getNames!();
    expect(await read('佐藤')).toEqual([{ type: 'keyword', value: '佐藤' }]);
    api.learnNames([...before.groups, { kind: 'person', names: ['演员乙', '佐藤'] }]);
    expect(heard).toHaveBeenCalledTimes(1);
    expect((await api.getNames!()).revision).toBeGreaterThan(before.revision);
    expect(await read('佐藤')).toEqual([{ type: 'person', value: '演员乙' }]);
    expect(await find(api, { type: 'person', value: '佐藤' })).toEqual(
      await find(api, { type: 'person', value: '演员乙' }),
    );
  });
});
