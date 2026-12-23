import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, type Api } from '../../data/api';
import { decodeTokens } from '../../data/filters';
import { ANIMATION_RESUME } from '../../data/fixtures/animation';
import { fixtureSummary } from '../../data/fixtures/catalog';
import { buildUserSeed } from '../../data/fixtures/userSeed';
import { MockApi } from '../../data/mockApi';
import { namesOf, setNames } from '../../data/names';
import type { FollowTarget } from '../../data/types';
import { fromStartFromQuery, parseHash, startTimeFromQuery } from '../../lib/routes';
import { createUserStore, selectFollows, selectHistory, type Progress } from '../../state/userStore';
import {
  followFactsReader,
  followHref,
  groupHistory,
  hasCoverArt,
  loadLibraryTitles,
  placesOf,
  restartHref,
  resumeHref,
  union,
  unitsOf,
  unknownTitle,
} from './libraryData';

const NOW = new Date(2026, 11, 13, 22, 0).getTime();
const seed = buildUserSeed(NOW);
const both = buildUserSeed(NOW, { animation: true });
const api = () => new MockApi({ now: () => NOW, kinds: ['live-action', 'animation'] });

const unit = (titleId: string, episodeId: string | null, extra: Partial<Progress> = {}): Progress => ({
  titleId,
  episodeId,
  kind: 'live-action',
  positionMs: 60_000,
  durationMs: 600_000,
  completed: false,
  streamId: null,
  updatedAt: NOW,
  ...extra,
});

describe('history by title', () => {
  it('keeps one line per film, in the order of the history', () => {
    const lines = groupHistory(selectHistory(seed, 'live-action'));
    expect(lines.map((line) => line.titleId)).toEqual(['JFX-204', 'JFX-117', 'JFX-188']);
    expect(lines.every((line) => line.units.length === 1 && line.latest === line.units[0])).toBe(true);
  });

  it('folds the episodes of a series into one line that speaks for the one watched last', () => {
    const lines = groupHistory(selectHistory(both, 'animation'));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.latest.episodeId).toBe(ANIMATION_RESUME.episodeId);
    expect(lines[0]!.units.map((u) => u.episodeId)).toEqual(['ep-03', 'ep-02', 'ep-01']);
  });

  it('orders titles by their most recent unit, wherever the older ones sit', () => {
    const lines = groupHistory([unit('a', 'e2'), unit('b', null), unit('a', 'e1'), unit('c', null)]);
    expect(lines.map((line) => [line.titleId, line.units.length])).toEqual([
      ['a', 2],
      ['b', 1],
      ['c', 1],
    ]);
    expect(groupHistory([])).toEqual([]);
  });

  it('removes every unit of a line from the store', () => {
    const store = createUserStore({ initial: both });
    const [line] = groupHistory(selectHistory(store.getState(), 'animation'));
    for (const ref of unitsOf(line!)) store.removeFromHistory(ref);
    expect(selectHistory(store.getState(), 'animation')).toEqual([]);
    // The other kind's history is untouched.
    expect(selectHistory(store.getState(), 'live-action')).toHaveLength(3);
  });

  it('puts every unit of a removed line back where it was', () => {
    const store = createUserStore({ initial: both });
    const before = store.getState();
    const [line] = groupHistory(selectHistory(before, 'animation'));
    const places = placesOf(before.history, line!);
    expect(places.map((place) => place.index)).toEqual([...places.map((place) => place.index)].sort((a, b) => a - b));
    expect(places).toHaveLength(3);
    for (const ref of unitsOf(line!)) store.removeFromHistory(ref);
    for (const { unit, index } of places) store.restoreHistory(unit, index);
    expect(store.getState().history).toEqual(before.history);
    expect(store.getState().progress).toEqual(before.progress);
  });

  it('knows no place for a unit that is no longer in the history', () => {
    const [line] = groupHistory(selectHistory(seed, 'live-action'));
    expect(placesOf([], line!)).toEqual([]);
    expect(placesOf(seed.history, line!)).toEqual([{ unit: line!.latest, index: seed.history.indexOf('JFX-204') }]);
  });
});

describe('where the play button leads', () => {
  it('resumes an unfinished film without naming a time: the player keeps the position, and plays', () => {
    const [demo] = selectHistory(seed, 'live-action');
    const route = parseHash(resumeHref(demo!));
    expect(route.name).toBe('play');
    expect(route.params.id).toBe('JFX-204');
    expect(startTimeFromQuery(route.query)).toBeNull();
    expect(fromStartFromQuery(route.query)).toBe(false);
  });

  it('starts a finished film again, and names the episode of a series', () => {
    expect(resumeHref(unit('JFX-117', null, { completed: true, positionMs: 600_000 }))).toBe(
      '#/play/JFX-117?from=start',
    );
    expect(resumeHref(unit('ani-yoru-no-eki', 'ep-03', { positionMs: 551_200 }))).toBe(
      '#/play/ani-yoru-no-eki?ep=ep-03',
    );
    expect(restartHref(unit('ani-yoru-no-eki', 'ep-03', { positionMs: 551_200 }))).toBe(
      '#/play/ani-yoru-no-eki?from=start&ep=ep-03',
    );
  });
});

describe('follows', () => {
  afterEach(() => setNames([]));

  const named = (follows: readonly FollowTarget[]) =>
    follows.map((follow) => ({ ...follow, names: namesOf(follow.kind, follow.name) }));

  it('opens Find with the follow as its one filter', () => {
    for (const follow of selectFollows(both)) {
      const route = parseHash(followHref(follow));
      expect(route.name).toBe('find');
      expect(decodeTokens(route.query.f)).toEqual([{ type: follow.kind, value: follow.name }]);
    }
  });

  it('counts the titles of each follow within its own content kind', async () => {
    const facts = await followFactsReader(api(), 'live-action')(named(selectFollows(both)));
    expect(Object.fromEntries(facts.map(({ follow, found }) => [follow.name, found.total]))).toEqual({
      演员甲: 3,
      演员乙: 2,
      演员戊: 2,
      夜话系列: 3,
      声优甲: 3,
      四季系列: 2,
    });
  });

  it('puts the cover of the newest title with cover art in front of each follow', async () => {
    const real = api();
    const follows = named(selectFollows(both));
    const facts = await followFactsReader(real, 'live-action')(follows);
    for (const follow of follows) {
      const { titles } = await real.searchTitles({
        tokens: [{ type: follow.kind, value: follow.name }],
        kind: follow.contentKind ?? 'live-action',
        sort: 'newest',
      });
      expect(facts.find((entry) => entry.follow === follow)?.face?.id).toBe(titles.find(hasCoverArt)?.id);
    }
    expect(facts[0]).toMatchObject({ follow: { name: '演员甲' }, face: { id: expect.any(String) } });
  });

  it('has no cover for a follow none of whose titles has cover art', async () => {
    const real = api();
    const bare = Object.create(real) as Api;
    bare.searchTitles = async (query) => {
      const found = await real.searchTitles(query);
      return {
        ...found,
        titles: found.titles.map((title) => ({ ...title, cover: { palette: null, imageUrl: null } })),
      };
    };
    const facts = await followFactsReader(bare, 'live-action')(named(selectFollows(seed)));
    expect(facts[0]).toMatchObject({ follow: { name: '演员甲' }, found: { total: 3 }, face: null });
  });

  it('leaves out a follow that cannot be read instead of failing the rest', async () => {
    const real = api();
    const flaky = Object.create(real) as Api;
    flaky.searchTitles = (query) =>
      query.tokens.some((token) => token.type === 'series')
        ? Promise.reject(new ApiError('unavailable'))
        : real.searchTitles(query);
    const facts = await followFactsReader(flaky, 'live-action')(named(selectFollows(seed)));
    expect(facts.map(({ follow }) => follow.name)).toEqual(['演员甲', '演员乙', '演员戊']);

    // Nothing found because a source did not answer is not known either.
    flaky.searchTitles = () => Promise.resolve({ titles: [], total: 0, hasMore: true, unanswered: true });
    expect(await followFactsReader(flaky, 'live-action')(named(selectFollows(seed)))).toEqual([]);
  });

  it('asks again only about somebody who has another name since, or could not be read', async () => {
    const real = api();
    const asked: string[] = [];
    let down = true;
    const counting = Object.create(real) as Api;
    counting.searchTitles = (query) => {
      const [token] = query.tokens as [{ type: string; value: string }];
      asked.push(token.value);
      return down && token.type === 'series' ? Promise.reject(new ApiError('unavailable')) : real.searchTitles(query);
    };
    const read = followFactsReader(counting, 'live-action');
    const follows = selectFollows(seed);
    const all = ['演员甲', '演员乙', '演员戊', '夜话系列'];
    expect(await read(named(follows))).toHaveLength(3);
    expect(asked.splice(0)).toEqual(all);

    down = false;
    setNames([{ kind: 'person', names: ['演员乙', 'Performer B'] }]);
    const facts = await read(named(follows));
    expect(asked.splice(0)).toEqual(['演员乙', '夜话系列']);
    expect(facts.map(({ follow }) => follow.name)).toEqual(all);

    // One less in the list, and that one back again.
    await read(named(follows.slice(1)));
    expect(await read(named(follows))).toEqual(facts);
    expect(asked).toEqual([]);
  });
});

describe('the titles behind the ids', () => {
  it('reads summaries, and episodes only for the series that were asked for with theirs', async () => {
    const loaded = await loadLibraryTitles(
      api(),
      ['JFX-188', 'ani-yoru-no-eki', 'ani-natsu-no-oto', 'JFX-999'],
      ['ani-yoru-no-eki', 'JFX-188', 'JFX-999'],
    );
    expect([...loaded.titles.keys()]).toEqual(['JFX-188', 'ani-yoru-no-eki', 'ani-natsu-no-oto']);
    expect([...loaded.episodes.keys()]).toEqual(['ani-yoru-no-eki']);
    expect(loaded.episodes.get('ani-yoru-no-eki')).toHaveLength(12);
  });

  it('follows an id the catalogue has left behind to the title it is now, and says where it went', async () => {
    const now = fixtureSummary('JFX-204');
    // The backend answers summaries by their canonical id: a superseded id, or a code as typed, comes back under another.
    const asked: string[] = [];
    const backend = {
      getTitles: (ids: readonly string[]) =>
        Promise.resolve(ids.flatMap((id) => (id === 'JFX-204' || id === '~src~d29yaw' ? [now] : []))),
      getTitle: (id: string) => {
        asked.push(id);
        if (id === '~src~d29yaw')
          return Promise.resolve({
            ...now,
            studio: null,
            director: null,
            genres: [],
            stills: [],
            episodes: [],
            similar: [],
          });
        if (id === 'broken') return Promise.reject(new ApiError('unavailable'));
        return Promise.resolve(null);
      },
    } as unknown as Api;
    const loaded = await loadLibraryTitles(backend, ['~src~d29yaw', 'JFX-204', 'JFX-999', 'broken'], []);
    expect(asked).toEqual(['~src~d29yaw', 'JFX-999', 'broken']);
    expect(loaded.titles.get('~src~d29yaw')?.id).toBe('JFX-204');
    expect(loaded.titles.get('JFX-204')?.id).toBe('JFX-204');
    expect(loaded.titles.has('JFX-999')).toBe(false);
    expect(loaded.titles.has('broken')).toBe(false);
    expect([...loaded.moved]).toEqual([['~src~d29yaw', 'JFX-204']]);
  });

  it('moves nothing when every id is the title’s own', async () => {
    const loaded = await loadLibraryTitles(api(), ['JFX-188', 'JFX-204'], []);
    expect(loaded.moved.size).toBe(0);
  });

  it('asks for nothing when there is nothing to ask for', async () => {
    const silent = { getTitles: () => Promise.reject(new ApiError('unavailable')) } as unknown as Api;
    const loaded = await loadLibraryTitles(silent, [], []);
    expect(loaded.titles.size + loaded.episodes.size).toBe(0);
  });

  it('stands in for a title the catalogue no longer knows', () => {
    const gone = unknownTitle('JFX-999', 'live-action');
    expect(gone).toMatchObject({ id: 'JFX-999', kind: 'live-action', code: null, subtitles: null, coverage: null });
    expect(gone.cover).toEqual({ palette: null, imageUrl: null });
  });
});

describe('union', () => {
  it('adds what is new and keeps the same array when nothing is', () => {
    const known = ['a', 'b'];
    expect(union(known, ['b', 'a'])).toBe(known);
    expect(union(known, [])).toBe(known);
    expect(union(known, ['c', 'a', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
    expect(known).toEqual(['a', 'b']);
  });
});
