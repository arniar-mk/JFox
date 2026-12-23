import { checkPackage, createCueIndex, dialogueShare, hasFlag } from '@jfox/subtitle-core';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { ANIMATION_RESUME, RAW_ANIMATION } from './fixtures/animation';
import { DEMO_RESUME_MS, DEMO_TITLE_ID, fixtureSummary, getFixtureCatalog } from './fixtures/catalog';
import { RAW_TITLES } from './fixtures/titles';
import { buildUserSeed } from './fixtures/userSeed';
import { MockApi } from './mockApi';
import { hasSubtitles, playableKey } from './types';
import { selectContinueWatching, selectSignals } from '../state/userStore';
import { describeReason, describeToken } from '../i18n/format';
import { setLocale } from '../i18n';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

const NOW = new Date(2026, 11, 13, 22, 0).getTime();
const api = () => new MockApi({ now: () => NOW });
const both = (options = {}) => new MockApi({ now: () => NOW, kinds: ['live-action', 'animation'], ...options });
const seed = buildUserSeed(NOW);
const signals = selectSignals(seed, NOW);
const previewSeed = buildUserSeed(NOW, { animation: true });
const previewSignals = selectSignals(previewSeed, NOW);

describe('fixtures', () => {
  const catalog = getFixtureCatalog();
  const live = [...catalog.records.values()].filter((r) => r.kind === 'live-action');

  it('holds the ten live-action titles of the brief, two of them without subtitles', () => {
    expect(live.map((r) => r.id)).toEqual(RAW_TITLES.map((r) => r.id));
    expect(live).toHaveLength(10);
    expect(
      live
        .filter((t) => t.subtitles === null)
        .map((t) => t.id)
        .sort(),
    ).toEqual(['JFX-240', 'JFX-251']);
    expect(live.every((t) => t.coverage === null && t.episodeCount === null && t.episodes.length === 0)).toBe(true);
  });

  it('builds a valid schema v1 package for every playable unit with subtitles', () => {
    expect(catalog.packages.size).toBeGreaterThan(20);
    for (const [key, pack] of catalog.packages) {
      expect(checkPackage(pack)).toEqual([]);
      // A package says which title and episode it belongs to.
      expect(playableKey(pack.unit)).toBe(key);
      expect(catalog.records.get(pack.unit.titleId)?.kind).toBe(pack.kind);
    }
  });

  it('gives the demo film about 16% dialogue in short conversations', () => {
    const demo = catalog.packages.get(DEMO_TITLE_ID)!;
    expect(demo.durationMs).toBe(118 * 60_000);
    const speech = demo.cues.reduce((sum, cue) => sum + cue.end - cue.start, 0) / demo.durationMs;
    expect(speech).toBeGreaterThan(0.15);
    expect(speech).toBeLessThan(0.17);
    for (const cue of demo.cues) {
      expect(cue.end - cue.start).toBeGreaterThanOrEqual(2000);
      expect(cue.end - cue.start).toBeLessThanOrEqual(6000);
    }
    expect(demo.cues.some((cue) => hasFlag(cue, 'unclear'))).toBe(true);
    expect(demo.cues.filter((cue) => hasFlag(cue, 'unclear')).every((cue) => cue.text.zh === '（听不清）')).toBe(true);
  });

  it('resumes the demo film inside a line of dialogue at 00:42:48', () => {
    const demo = catalog.packages.get(DEMO_TITLE_ID)!;
    expect(createCueIndex(demo.cues).at(DEMO_RESUME_MS)).toBeDefined();
    expect(Math.floor(DEMO_RESUME_MS / 1000)).toBe(42 * 60 + 48);
    expect(selectContinueWatching(seed)).toMatchObject({
      titleId: DEMO_TITLE_ID,
      positionMs: DEMO_RESUME_MS,
      kind: 'live-action',
    });
  });

  it('keeps the dialogue share in step with each film density', () => {
    for (const raw of RAW_TITLES) {
      const pack = catalog.packages.get(raw.id);
      if (!pack) continue;
      const speech = pack.cues.reduce((sum, cue) => sum + cue.end - cue.start, 0) / pack.durationMs;
      expect(Math.abs(speech - raw.density * 0.5)).toBeLessThan(0.06);
      expect(dialogueShare(pack.band, pack.durationMs)).toBeGreaterThan(speech);
    }
  });

  it('only writes the languages a title has', () => {
    const pack = catalog.packages.get('JFX-231')!;
    expect(pack.languages).toEqual(['zh', 'ja']);
    expect(Object.keys(pack.cues[0]!.text).sort()).toEqual(['ja', 'zh']);
  });
});

describe('phase 2 fixtures: animation', () => {
  const catalog = getFixtureCatalog();
  const record = (id: string) => catalog.records.get(id)!;

  it('covers a partly subtitled series, a complete one with seasons, films, specials and a sparse title', () => {
    expect(RAW_ANIMATION.map((r) => r.id)).toEqual(
      [...catalog.records.values()].filter((r) => r.kind === 'animation').map((r) => r.id),
    );
    expect(record('ani-yoru-no-eki')).toMatchObject({
      code: null,
      runtimeMinutes: null,
      subtitles: null,
      episodeCount: 12,
    });
    expect(record('ani-yoru-no-eki').coverage).toEqual({
      total: 12,
      withSubtitles: 3,
      available: [true, true, true, ...Array<boolean>(9).fill(false)],
    });
    expect(record('ani-natsu-no-oto').coverage).toMatchObject({ total: 13, withSubtitles: 12 });
    expect(record('ani-natsu-no-oto').episodes[2]).toMatchObject({ season: 2, number: 3, label: null });
    expect(record('ani-natsu-no-oto').episodes[12]).toMatchObject({
      id: 'sp-01',
      number: null,
      label: 'SP',
      subtitles: null,
    });
    expect(record('ani-kaze-no-machi')).toMatchObject({ episodeCount: null, coverage: null, runtimeMinutes: 96 });
    expect(record('ani-kaze-no-machi').subtitles).not.toBeNull();
    expect(record('ani-tsuki-no-yubin').episodes.map((e) => e.label)).toEqual(['OVA 1', 'OVA 2']);
    expect(record('ani-hoshikuzu')).toMatchObject({
      cast: [],
      series: null,
      studio: null,
      director: null,
      releaseDate: null,
      genres: [],
    });
    expect(record('ani-hoshikuzu').cover).toEqual({ palette: null, imageUrl: null });
  });

  it('says whether anything of a title can be watched with subtitles', () => {
    expect(hasSubtitles(fixtureSummary('ani-yoru-no-eki'))).toBe(true);
    expect(hasSubtitles(fixtureSummary('ani-kaze-no-machi'))).toBe(true);
    expect(hasSubtitles(fixtureSummary('ani-hoshikuzu'))).toBe(false);
    expect(hasSubtitles(fixtureSummary('ani-tsuki-no-yubin'))).toBe(false);
    expect(hasSubtitles(fixtureSummary('JFX-251'))).toBe(false);
  });

  it('gives every subtitled episode its own package, with a song and a sign that are not dialogue', () => {
    const pack = catalog.packages.get('ani-yoru-no-eki#ep-03')!;
    expect(pack).toMatchObject({
      kind: 'animation',
      durationMs: 24 * 60_000,
      unit: { titleId: 'ani-yoru-no-eki', episodeId: 'ep-03', episodeNumber: 3 },
    });
    const song = pack.cues.find((cue) => hasFlag(cue, 'song'))!;
    expect(song.end - song.start).toBe(88_000);
    expect(pack.cues.some((cue) => hasFlag(cue, 'sign'))).toBe(true);
    // The band is where people speak: nothing of it lies under the opening song.
    expect(pack.band.every(([start, end]) => end <= song.start || start >= song.end)).toBe(true);
    expect(record('ani-yoru-no-eki').episodes[2]!.subtitles).toMatchObject({
      durationMs: pack.durationMs,
      band: pack.band,
    });
    expect(catalog.packages.has('ani-yoru-no-eki#ep-04')).toBe(false);
    expect(catalog.packages.has('ani-yoru-no-eki')).toBe(false);
  });

  it('stops the preview viewer inside a line of episode 3', () => {
    const pack = catalog.packages.get(playableKey(ANIMATION_RESUME))!;
    const cue = createCueIndex(pack.cues).at(ANIMATION_RESUME.positionMs);
    expect(cue).toBeDefined();
    expect(hasFlag(cue!, 'song')).toBe(false);
    expect(selectContinueWatching(previewSeed, 'animation')).toMatchObject({ ...ANIMATION_RESUME, kind: 'animation' });
    // The film played more recently still leads live action.
    expect(selectContinueWatching(previewSeed, 'live-action')?.titleId).toBe(DEMO_TITLE_ID);
  });
});

describe('catalogue and feed', () => {
  it('offers one content kind by default, and two when asked', async () => {
    expect((await api().getCatalog()).kinds).toEqual(['live-action']);
    expect((await both().getCatalog()).kinds).toEqual(['live-action', 'animation']);
    expect((await new MockApi({ kinds: [] }).getCatalog()).kinds).toEqual(['live-action']);
  });

  it('recommends with @jfox/recommend, from the demo viewer’s own signals', async () => {
    const feed = await api().getHomeFeed({ kind: 'live-action', signals });
    // What can be watched with subtitles first; the two without (演员戊's) last.
    expect(feed.recommendations.map((r) => [r.title.id, describeReason(r.reason)])).toEqual([
      ['JFX-209', '你关注了夜话系列'],
      ['JFX-175', '你关注了演员乙'],
      ['JFX-231', '你关注了演员甲'],
      ['JFX-143', '和你看完的 JFX-117 同系列、同导演'],
      ['JFX-162', '和你看完的 JFX-117 同样出自片商二'],
      ['JFX-240', '你关注了演员戊'],
      ['JFX-251', '你关注了演员戊'],
    ]);
    expect(feed.recommendations.length).toBeGreaterThanOrEqual(6);
    // Never what the viewer is watching, has finished or saved.
    const own = [...signals.watched, ...signals.inProgress, ...signals.favourites];
    expect(feed.recommendations.filter((r) => own.includes(r.title.id))).toEqual([]);
    expect(feed.fromFollows.map((r) => [r.title.id, r.follow.name, r.title.subtitles])).toEqual([
      ['JFX-251', '演员戊', null],
      ['JFX-240', '演员戊', null],
    ]);
    expect(feed.chart.map((c) => [c.rank, c.title.id])).toEqual([
      [1, 'JFX-209'],
      [2, 'JFX-117'],
      [3, 'JFX-188'],
      [4, 'JFX-231'],
      [5, 'JFX-143'],
    ]);
  });

  it('follows the signals: a hidden title goes, an abandoned one weighs against what resembles it', async () => {
    const hidden = await api().getHomeFeed({ kind: 'live-action', signals: { ...signals, hidden: ['JFX-209'] } });
    expect(hidden.recommendations.map((r) => r.title.id)).not.toContain('JFX-209');
    // A taste for the series of a favourite, before and after the viewer abandons one of its films.
    const fan = { favourites: ['JFX-188'], follows: [], watched: [], inProgress: [] };
    const before = await api().getHomeFeed({ kind: 'live-action', signals: fan });
    expect(describeReason(before.recommendations[0]!.reason)).toBe('和你收藏的 JFX-188 同属夜话系列');
    const after = await api().getHomeFeed({ kind: 'live-action', signals: { ...fan, abandoned: ['JFX-209'] } });
    expect(after.recommendations.map((r) => r.title.id)).not.toContain('JFX-209');
    // Follows of another content kind name nobody here.
    const elsewhere = await api().getHomeFeed({
      kind: 'live-action',
      signals: { favourites: [], follows: [{ kind: 'person', name: '声优甲' }], watched: [], inProgress: [] },
    });
    expect(elsewhere.recommendations).toEqual([]);
  });

  it('leaves the chart to itself for a viewer it knows nothing about', async () => {
    const feed = await api().getHomeFeed({
      kind: 'live-action',
      signals: { favourites: [], follows: [], watched: [], inProgress: [] },
    });
    expect(feed.recommendations).toEqual([]);
    expect(feed.fromFollows).toEqual([]);
    expect(feed.chart).toHaveLength(5);
  });

  it('has an animation feed once animation is on offer, with reasons that name titles without codes', async () => {
    expect(await api().getHomeFeed({ kind: 'animation', signals })).toEqual({
      recommendations: [],
      fromFollows: [],
      chart: [],
      latest: [],
    });
    const feed = await both().getHomeFeed({ kind: 'animation', signals: previewSignals });
    expect(feed.recommendations.map((r) => [r.title.id, describeReason(r.reason)])).toEqual([
      ['ani-fuyu-no-hikari', '你关注了四季系列'],
      ['ani-machikado', '你关注了声优甲'],
      ['ani-kaze-no-machi', '和你收藏的《夏之音》同样有声优乙'],
      ['ani-tsuki-no-yubin', '你关注了声优甲'],
      ['ani-hoshikuzu', '本周热门第 5 名'],
    ]);
    expect(feed.fromFollows.map((r) => [r.title.id, r.follow.name])).toEqual([['ani-tsuki-no-yubin', '声优甲']]);
    expect(feed.chart.map((c) => c.title.id)).toEqual([
      'ani-natsu-no-oto',
      'ani-yoru-no-eki',
      'ani-machikado',
      'ani-kaze-no-machi',
      'ani-hoshikuzu',
    ]);
    expect(feed.chart.every((c) => c.title.kind === 'animation')).toBe(true);
    // The live-action feed is the same with or without a second kind.
    expect(await both().getHomeFeed({ kind: 'live-action', signals })).toEqual(
      await api().getHomeFeed({ kind: 'live-action', signals }),
    );
  });

  it('returns title details, similar titles and null for unknown ids', async () => {
    const title = await api().getTitle('JFX-204');
    expect(title).toMatchObject({
      code: 'JFX-204',
      studio: '片商一',
      director: '导演乙',
      genres: ['剧情', '访客', '夜晚'],
      episodes: [],
    });
    expect(title!.stills).toHaveLength(6);
    expect(title!.similar.every((s) => s.title.id !== 'JFX-204' && s.title.kind === 'live-action')).toBe(true);
    expect(await api().getTitle('nope')).toBeNull();
  });

  it('works out similar titles with @jfox/recommend, best first, and leaves out what the viewer hid', async () => {
    const similar = (await api().getTitle('JFX-204'))!.similar;
    expect(similar.map((s) => [s.title.id, describeReason(s.reason)])).toEqual([
      ['JFX-209', '同属夜话系列'],
      ['JFX-188', '同属夜话系列'],
      ['JFX-231', '同样有演员甲'],
      ['JFX-162', '同样是夜晚题材'],
      ['JFX-240', '同样是导演乙的作品'],
      ['JFX-251', '同样是导演乙的作品'],
      ['JFX-117', '同样是剧情题材'],
      ['JFX-175', '同样是剧情题材'],
    ]);
    const hidden = (await api().getTitle('JFX-204', { hidden: ['JFX-209'] }))!.similar;
    expect(hidden.map((s) => s.title.id)).toEqual(similar.slice(1).map((s) => s.title.id));
    // A title that shares nothing with any other has none.
    expect((await both().getTitle('ani-hoshikuzu'))!.similar).toEqual([]);
  });

  it('finds a title by its code however it is written', async () => {
    for (const id of ['JFX-204', 'jfx204', 'JFX-00204', 'jfx-204']) {
      expect((await api().getTitle(id))?.id, id).toBe('JFX-204');
    }
    expect((await api().getTitles(['jfx209', 'JFX-00117'])).map((t) => t.id)).toEqual(['JFX-209', 'JFX-117']);
    expect(await api().getTitle('JFX-999')).toBeNull();
  });

  it('describes an episodic title with its episodes, and the sparse one without anything', async () => {
    const series = await both().getTitle('ani-yoru-no-eki');
    expect(series!.episodes).toHaveLength(12);
    expect(series!.episodes[0]).toMatchObject({
      id: 'ep-01',
      number: 1,
      name: { zh: '末班车之后' },
      releaseDate: '2025-10-04',
      runtimeMinutes: 24,
    });
    expect(series!.episodes[1]!.releaseDate).toBe('2025-10-11');
    expect(series!.episodes.map((e) => e.subtitles !== null)).toEqual(series!.coverage!.available);
    expect(series!.similar.map((s) => [s.title.id, s.reason.kind])).toContainEqual(['ani-machikado', 'sameCast']);

    const sparse = await both().getTitle('ani-hoshikuzu');
    expect(sparse).toMatchObject({
      kind: 'animation',
      code: null,
      cast: [],
      series: null,
      runtimeMinutes: null,
      subtitles: null,
      episodeCount: 12,
      similar: [],
    });
    expect(await both().getSubtitlePackage({ titleId: 'ani-hoshikuzu', episodeId: 'ep-01' })).toBeNull();
  });

  it('returns summaries in the order asked and skips unknown ids', async () => {
    const titles = await api().getTitles(['JFX-143', 'nope', 'JFX-204']);
    expect(titles.map((t) => t.id)).toEqual(['JFX-143', 'JFX-204']);
    expect(titles[0]).not.toHaveProperty('episodes');
  });

  it('lists streams with their alignment, and only from enabled sources', async () => {
    const mock = api();
    const streams = await mock.getStreams({ titleId: 'JFX-204' });
    expect(streams.map((s) => [s.sourceName, s.quality, s.alignment.state, s.alignment.offsetMs])).toEqual([
      ['来源 A', '1080p', 'reference', 0],
      ['来源 A', '720p', 'reference', 0],
      ['来源 B', '1080p', 'estimated', 2400],
    ]);
    // Nothing to hand to a video element in the demo; the length is known.
    expect(streams.map((s) => [s.playback, s.durationMs])).toEqual([
      [null, 7_080_000],
      [null, 7_080_000],
      [null, 7_082_400],
    ]);
    expect((await mock.getStreams({ titleId: 'JFX-251' })).every((s) => s.alignment.state === 'unknown')).toBe(true);
    await mock.setSourceEnabled('video-b', false);
    expect(await mock.getStreams({ titleId: 'JFX-204' })).toHaveLength(2);
    await expect(mock.getStreams({ titleId: 'nope' })).rejects.toBeInstanceOf(ApiError);
  });

  it('lists streams per episode', async () => {
    const mock = both();
    const subtitled = await mock.getStreams({ titleId: 'ani-yoru-no-eki', episodeId: 'ep-03' });
    expect(subtitled[0]).toMatchObject({ durationMs: 1_440_000, alignment: { state: 'reference' } });
    const bare = await mock.getStreams({ titleId: 'ani-yoru-no-eki', episodeId: 'ep-09' });
    expect(bare[0]!.alignment.state).toBe('unknown');
    await expect(mock.getStreams({ titleId: 'ani-yoru-no-eki', episodeId: 'ep-99' })).rejects.toMatchObject({
      code: 'not-found',
    });
  });
});

describe('search', () => {
  const ids = async (text: string, mock = api()) => {
    const { tokens } = await mock.interpretRequest(text);
    return (await mock.searchTitles({ tokens })).titles.map((t) => t.id);
  };

  it('interprets a request and applies every token', async () => {
    expect(await ids('2024 年以后、剧情向、有中文字幕')).toEqual(['JFX-209', 'JFX-204', 'JFX-188', 'JFX-175']);
    expect(await ids('和夜话系列类似、演员甲')).toEqual(['JFX-209', 'JFX-204']);
    expect(await ids('jfx204')).toEqual(['JFX-204']);
    expect(await ids('演员戊')).toEqual(['JFX-251', 'JFX-240']);
    expect(await ids('隣の部屋')).toEqual(['JFX-231']);
  });

  it('finds a title by its code however it is typed, and keeps a variant as a variant', async () => {
    for (const text of ['jfx204', 'JFX-00204', '[xxx]JFX-204-C', '番号 jfx 204']) {
      expect(await ids(text), text).toEqual(['JFX-204']);
    }
    const reading = await api().interpretRequest('[xxx]JFX-204-C');
    expect(reading.tokens).toEqual([{ type: 'code', value: 'JFX-204', variant: 'sub' }]);
    expect(describeToken(reading.tokens[0]!)).toBe('番号：JFX-204（中字版）');
    // An old address with a code written loosely finds the title too.
    expect((await api().searchTitles({ tokens: [{ type: 'code', value: 'jfx00204' }] })).total).toBe(1);
  });

  it('excludes what the request excludes, and reads the order it asks for', async () => {
    const found = await ids('剧情、不要演员甲');
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((id) => !fixtureSummary(id).cast.includes('演员甲'))).toBe(true);
    expect(found).not.toContain('JFX-204');
    expect(await ids('没有字幕')).toEqual(['JFX-251', 'JFX-240']);
    const reading = await api().interpretRequest('最新的剧情片');
    expect(reading.sort).toBe('newest');
    expect(reading.spans.map((span) => reading.text.slice(...span))).toEqual(['剧情片']);
  });

  it('filters by dialogue share and runtime', async () => {
    const found = await ids('对白多一点、两小时以内');
    expect(found.length).toBeGreaterThan(0);
    for (const id of found) {
      const title = fixtureSummary(id);
      expect(title.runtimeMinutes).toBeLessThanOrEqual(120);
      expect(dialogueShare(title.subtitles!.band, title.subtitles!.durationMs)).toBeGreaterThanOrEqual(0.2);
    }
  });

  it('returns everything, newest first, for no tokens, and pages', async () => {
    const all = await api().searchTitles({ tokens: [] });
    expect(all.total).toBe(10);
    expect(all.titles[0]!.id).toBe('JFX-251');
    const page = await api().searchTitles({ tokens: [], limit: 3, offset: 3 });
    expect(page.total).toBe(10);
    expect(page.titles.map((t) => t.id)).toEqual(all.titles.slice(3, 6).map((t) => t.id));
    expect((await api().searchTitles({ tokens: [], kind: 'animation' })).total).toBe(0);
  });

  it('searches the selected kind, and a kind asked for in words wins over it', async () => {
    const mock = both();
    expect((await mock.searchTitles({ tokens: [], kind: 'animation' })).total).toBe(RAW_ANIMATION.length);
    expect((await mock.searchTitles({ tokens: [] })).total).toBe(10 + RAW_ANIMATION.length);
    const { tokens } = await mock.interpretRequest('动漫、有字幕');
    expect(tokens).toEqual([{ type: 'kind', value: 'animation' }, { type: 'hasSubtitles' }]);
    const found = await mock.searchTitles({ tokens, kind: 'live-action' });
    expect(found.titles.map((t) => t.id).sort()).toEqual([
      'ani-fuyu-no-hikari',
      'ani-kaze-no-machi',
      'ani-machikado',
      'ani-natsu-no-oto',
      'ani-yoru-no-eki',
    ]);
    // Voice actors, studios and series of animation are recognised by name too.
    expect(await ids('声优甲', mock)).toEqual(['ani-tsuki-no-yubin', 'ani-yoru-no-eki', 'ani-machikado']);
    expect((await mock.interpretRequest('制作社二')).tokens).toEqual([{ type: 'studio', value: '制作社二' }]);
    // Without animation on offer its names are plain keywords and its titles are not found.
    expect((await api().interpretRequest('声优甲')).tokens).toEqual([{ type: 'keyword', value: '声优甲' }]);
    expect(await ids('声优甲')).toEqual([]);
  });

  it('searches inside subtitles across the library', async () => {
    const result = await api().searchSubtitles({ text: '那封信' });
    expect(result.total).toBeGreaterThan(8);
    expect(new Set(result.hits.map((h) => h.title.id)).size).toBeGreaterThan(1);
    const hit = result.hits[0]!;
    expect(hit.text.zh).toBe('那封信，你收到了吗？');
    expect(hit.ranges.zh).toEqual([[0, 3]]);
    expect(hit.endMs).toBeGreaterThan(hit.startMs);
    expect(result.hits.every((h) => h.episodeId === null && h.title.kind === 'live-action')).toBe(true);
  });

  it('restricts subtitle search to a title, a language and a limit', async () => {
    const mock = api();
    const inTitle = await mock.searchSubtitles({ text: 'letter', titleId: 'JFX-204' });
    expect(inTitle.total).toBeGreaterThan(0);
    expect(inTitle.hits.every((h) => h.title.id === 'JFX-204')).toBe(true);
    expect((await mock.searchSubtitles({ text: 'letter', languages: ['zh'] })).total).toBe(0);
    const limited = await mock.searchSubtitles({ text: '雨', limit: 5 });
    expect(limited.hits).toHaveLength(5);
    expect(limited.total).toBeGreaterThan(5);
    expect((await mock.searchSubtitles({ text: '  ' })).total).toBe(0);
  });

  it('finds lines in episodes and says which episode', async () => {
    const mock = both();
    // The series' episodes open on different scenes: the line is in some of them, not in all.
    const saying = [...getFixtureCatalog().packages.values()]
      .filter((pack) => pack.unit.titleId === 'ani-natsu-no-oto')
      .filter((pack) => pack.cues.some((cue) => cue.text.zh?.includes('好久不见')))
      .map((pack) => pack.unit.episodeId);
    expect(saying.length).toBeGreaterThan(1);
    expect(saying.length).toBeLessThan(12);
    const inSeries = await mock.searchSubtitles({ text: '好久不见', titleId: 'ani-natsu-no-oto' });
    expect(new Set(inSeries.hits.map((h) => h.episodeId))).toEqual(new Set(saying));
    const episodeId = saying[0]!;
    const inEpisode = await mock.searchSubtitles({ text: '好久不见', titleId: 'ani-natsu-no-oto', episodeId });
    expect(inEpisode.total).toBeGreaterThan(0);
    expect(
      inEpisode.hits.every((h) => h.episodeId === episodeId && h.episodeNumber === Number(episodeId!.slice(3))),
    ).toBe(true);
    const animationOnly = await mock.searchSubtitles({ text: '好久不见', kind: 'animation', limit: 500 });
    expect(animationOnly.hits.every((h) => h.title.kind === 'animation')).toBe(true);
    // Katakana finds the hiragana line.
    expect((await mock.searchSubtitles({ text: 'ドウゾ', titleId: 'JFX-204' })).total).toBeGreaterThan(0);
  });
});

describe('subtitle library', () => {
  it('serves packages for subtitled titles and episodes only', async () => {
    const mock = both();
    expect((await mock.getSubtitlePackage({ titleId: 'JFX-204' }))?.revision).toBe(3);
    expect(await mock.getSubtitlePackage({ titleId: 'JFX-251' })).toBeNull();
    expect(
      (await mock.getSubtitlePackage({ titleId: 'ani-yoru-no-eki', episodeId: 'ep-02' }))?.unit.episodeNumber,
    ).toBe(2);
    expect(await mock.getSubtitlePackage({ titleId: 'ani-yoru-no-eki', episodeId: 'ep-04' })).toBeNull();
    expect(await mock.getSubtitlePackage({ titleId: 'ani-yoru-no-eki' })).toBeNull();
  });

  it('reports what a real sync of the signed index left on the device, and recent updates it holds', async () => {
    const status = await api().getSubtitleLibrary();
    // Index 317, synced 38 minutes ago: the eight live-action films with subtitles.
    expect(status).toMatchObject({
      state: 'idle',
      progress: null,
      titleCount: 8,
      indexRevision: 317,
      lastSyncedAt: new Date(NOW - 38 * 60_000).toISOString(),
      failure: null,
      lastSync: null,
    });
    expect(status.sizeBytes).toBeGreaterThan(100_000);
    // 318's update (English for JFX-209) is not on the device yet, so it is not listed.
    expect(status.recent.map((u) => [u.title.id, u.change, u.language, u.revision])).toEqual([
      ['JFX-204', 'retranslated', 'zh', 3],
      ['JFX-231', 'added', null, 1],
      ['JFX-175', 'retimed', null, 2],
    ]);
    const recent = (await both().getSubtitleLibrary()).recent;
    expect(recent.map((u) => [u.title.id, u.episodeId])).toContainEqual(['ani-yoru-no-eki', 'ep-03']);
    expect((await both().getSubtitleLibrary()).titleCount).toBe(13);
  });

  it('syncs for real: progress while packages arrive, then what the new index brought, applied to the catalogue', async () => {
    let now = NOW;
    const mock = new MockApi({ now: () => now, syncMs: 8 });
    expect((await mock.getTitles(['JFX-209']))[0]!.subtitles).toMatchObject({ revision: 1, languages: ['zh', 'ja'] });
    const before = await mock.getSubtitleLibrary();
    const seen: Array<[string, number | null]> = [];
    const stop = mock.watch('subtitle-library', () => {
      void mock.getSubtitleLibrary().then((s) => seen.push([s.state, s.progress]));
    });
    now += 60_000;
    const running = mock.syncSubtitleLibrary();
    expect(mock.syncSubtitleLibrary()).toBe(running);
    const done = await running;
    expect(done).toMatchObject({
      state: 'idle',
      progress: null,
      indexRevision: 318,
      lastSyncedAt: new Date(now).toISOString(),
      lastSync: { added: 0, updated: 1 },
      titleCount: 8,
    });
    expect(done.sizeBytes).toBeGreaterThan(before.sizeBytes);
    expect(done.recent[0]).toMatchObject({ title: { id: 'JFX-209' }, change: 'languageAdded', language: 'en' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The package arrived in pieces: the share rose to the end, then the sync was over.
    const shares = seen.filter(([state]) => state === 'syncing').map(([, share]) => share!);
    expect(shares[0]).toBe(0);
    expect(shares.some((share) => share > 0 && share < 1)).toBe(true);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
    expect(seen[seen.length - 1]).toEqual(['idle', null]);
    stop();
    // What it stored is what the title now has.
    const title = (await mock.getTitles(['JFX-209']))[0]!;
    expect(title.subtitles).toMatchObject({ revision: 2, languages: ['zh', 'en', 'ja'] });
    expect((await mock.getSubtitlePackage({ titleId: 'JFX-209' }))?.languages).toContain('en');
    // A second sync finds nothing new.
    expect((await mock.syncSubtitleLibrary()).lastSync).toEqual({ added: 0, updated: 0 });
  });

  it('imports a local file, reports its diagnostics and gives the title its subtitles', async () => {
    const mock = api();
    const result = await mock.importSubtitles({
      target: { titleId: 'JFX-251' },
      filename: 'snow.srt',
      language: 'zh',
      content: '1\n00:00:01,000 --> 00:00:03,000\n灯塔亮了。\n\n2\n00:00:09,000 --> 00:00:08,000\n反了\n',
    });
    expect(result.cueCount).toBe(1);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['negative-duration']);
    const pack = await mock.getSubtitlePackage({ titleId: 'JFX-251' });
    expect(checkPackage(pack)).toEqual([]);
    expect(pack?.cues[0]?.text).toEqual({ zh: '灯塔亮了。' });
    expect(pack?.band).toEqual([[1000, 3000]]);
    // The card, the title page and search now see the subtitles.
    expect((await mock.getTitles(['JFX-251']))[0]!.subtitles).toMatchObject({
      languages: ['zh'],
      revision: 0,
      band: [[1000, 3000]],
    });
    expect((await mock.searchSubtitles({ text: '灯塔' })).hits.map((h) => h.title.id)).toEqual(['JFX-251']);
    // Another instance is untouched: imports live in memory.
    expect((await api().getTitles(['JFX-251']))[0]!.subtitles).toBeNull();
    await expect(
      mock.importSubtitles({ target: { titleId: 'JFX-251' }, filename: 'x.txt', language: 'zh', content: 'hello' }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      mock.importSubtitles({ target: { titleId: 'nope' }, filename: 'x.srt', language: 'zh', content: '' }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('imports into an episode and updates the coverage of its series', async () => {
    const mock = both();
    const content = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nお久しぶりです。\n';
    await mock.importSubtitles({
      target: { titleId: 'ani-hoshikuzu', episodeId: 'ep-02' },
      filename: 'ep2.vtt',
      language: 'ja',
      content,
    });
    const title = await mock.getTitle('ani-hoshikuzu');
    expect(title!.coverage).toMatchObject({ total: 12, withSubtitles: 1 });
    expect(title!.coverage!.available.slice(0, 3)).toEqual([false, true, false]);
    expect(title!.episodes[1]!.subtitles?.languages).toEqual(['ja']);
    expect((await mock.getSubtitlePackage({ titleId: 'ani-hoshikuzu', episodeId: 'ep-02' }))?.unit).toEqual({
      titleId: 'ani-hoshikuzu',
      episodeId: 'ep-02',
      episodeNumber: 2,
    });
    // A series takes subtitles per episode, never as a whole.
    await expect(
      mock.importSubtitles({ target: { titleId: 'ani-hoshikuzu' }, filename: 'x.vtt', language: 'ja', content }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      mock.importSubtitles({
        target: { titleId: 'ani-hoshikuzu', episodeId: 'ep-99' },
        filename: 'x.vtt',
        language: 'ja',
        content,
      }),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('sources and phone access', () => {
  it('lists sources by role with their health', async () => {
    const sources = await api().getSources();
    expect(sources.map((s) => [s.name, s.role, s.enabled, s.health])).toEqual([
      ['来源 A', 'video', true, 'ok'],
      ['来源 B', 'video', true, 'needs-verification'],
      ['来源 C', 'video', false, 'unknown'],
      ['资料库 A', 'metadata', true, 'ok'],
      ['资料库 B', 'metadata', true, 'unknown'],
    ]);
  });

  it('enables, verifies and removes sources, telling watchers each time', async () => {
    const mock = api();
    const changed = vi.fn();
    mock.watch('sources', changed);
    // Switching a source on checks nothing: it is as unknown as before, until a check looks at it.
    expect(await mock.setSourceEnabled('video-c', true)).toMatchObject({
      enabled: true,
      health: 'unknown',
      checkedAt: null,
    });
    expect(await mock.checkSource('video-c')).toMatchObject({ health: 'ok' });
    expect(await mock.verifySource('video-b')).toMatchObject({ health: 'ok' });
    await mock.removeSource('video-c');
    expect(await mock.getSources()).toHaveLength(4);
    await expect(mock.removeSource('nope')).rejects.toMatchObject({ code: 'not-found' });
    await expect(mock.setSourceEnabled('nope', true)).rejects.toMatchObject({ code: 'not-found' });
    await expect(mock.verifySource('nope')).rejects.toMatchObject({ code: 'not-found' });
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('pairs and removes devices, and hides the address while disabled', async () => {
    const mock = api();
    const changed = vi.fn();
    const stop = mock.watch('phone-access', changed);
    const access = await mock.getPhoneAccess();
    expect(access.enabled).toBe(true);
    expect(access.address).toMatch(/^http:\/\/192\.168\./);
    expect(access.devices).toHaveLength(1);
    expect((await mock.setPhoneAccessEnabled(false)).address).toBeNull();
    expect((await mock.removeDevice('device-1')).devices).toEqual([]);
    await expect(mock.approveDevice('device-1')).rejects.toMatchObject({ code: 'not-found' });
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    await mock.setPhoneAccessEnabled(true);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

describe('app lock', () => {
  it('is off by default and cannot lock without a passcode', async () => {
    const mock = api();
    expect(await mock.getAppLock()).toEqual({
      enabled: false,
      locked: false,
      length: 0,
      biometrics: false,
      retryAfterMs: 0,
    });
    expect((await mock.lockApp()).locked).toBe(false);
  });

  it('sets, checks, changes and removes a passcode', async () => {
    const mock = api();
    const changed = vi.fn();
    mock.watch('app-lock', changed);
    await expect(mock.setAppLock('12')).rejects.toMatchObject({ code: 'invalid' });
    await expect(mock.setAppLock('abcd')).rejects.toMatchObject({ code: 'invalid' });
    expect(await mock.setAppLock('2580')).toMatchObject({ enabled: true, locked: false, length: 4 });
    expect((await mock.lockApp()).locked).toBe(true);
    // A wrong attempt resolves, still locked; it is not an error.
    expect((await mock.unlockApp('0000')).locked).toBe(true);
    expect((await mock.unlockApp('2580')).locked).toBe(false);
    await expect(mock.setAppLock('135790')).rejects.toMatchObject({ code: 'invalid' });
    expect(await mock.setAppLock('135790', '2580')).toMatchObject({ enabled: true, length: 6 });
    await expect(mock.setAppLock(null, 'wrong')).rejects.toMatchObject({ code: 'invalid' });
    expect(await mock.setAppLock(null, '135790')).toMatchObject({ enabled: false, locked: false });
    expect(changed).toHaveBeenCalledTimes(5);
  });

  it('makes wrong passcodes wait after five in a row: 30 s, then 1, 5 and 15 minutes', async () => {
    let now = NOW;
    const mock = new MockApi({ now: () => now, appLock: { passcode: '1357' } });
    const changed = vi.fn();
    mock.watch('app-lock', changed);
    for (let i = 0; i < 4; i++) expect(await mock.unlockApp('9999')).toMatchObject({ locked: true, retryAfterMs: 0 });
    expect(changed).not.toHaveBeenCalled();
    // The fifth wrong one starts a wait, and says so.
    expect(await mock.unlockApp('9999')).toMatchObject({ locked: true, retryAfterMs: 30_000 });
    expect(changed).toHaveBeenCalledTimes(1);
    // During the wait nothing is checked, not even the right passcode, wherever it is tried.
    expect(await mock.unlockApp('1357')).toMatchObject({ locked: true, retryAfterMs: 30_000 });
    await expect(mock.verifyAppLock('1357')).rejects.toMatchObject({ code: 'throttled', retryAfterMs: 30_000 });
    await expect(mock.setAppLock('2468', '1357')).rejects.toMatchObject({ code: 'throttled' });
    now += 10_000;
    expect(await mock.getAppLock()).toMatchObject({ retryAfterMs: 20_000 });
    // Each further wrong one waits longer.
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
      now += (await mock.getAppLock()).retryAfterMs;
      waits.push((await mock.unlockApp('9999')).retryAfterMs);
    }
    expect(waits).toEqual([60_000, 300_000, 900_000, 900_000, 900_000]);
    // A right one, once it may be tried, unlocks and starts the count again.
    now += 900_000;
    expect(await mock.unlockApp('1357')).toMatchObject({ locked: false, retryAfterMs: 0 });
    await mock.lockApp();
    expect(await mock.unlockApp('9999')).toMatchObject({ retryAfterMs: 0 });
  });

  it('counts a wrong passcode in Settings like one on the lock screen', async () => {
    const mock = new MockApi({ now: () => NOW, appLock: { passcode: '1357', locked: false } });
    for (let i = 0; i < 4; i++) expect(await mock.verifyAppLock('0000')).toBe(false);
    await expect(mock.setAppLock('2468', '0000')).rejects.toMatchObject({ code: 'invalid' });
    expect(await mock.getAppLock()).toMatchObject({ locked: false, retryAfterMs: 30_000 });
    await expect(mock.verifyAppLock('1357')).rejects.toMatchObject({ code: 'throttled', retryAfterMs: 30_000 });
  });

  it('can start locked, for the lock screen preview', async () => {
    const mock = new MockApi({ appLock: { passcode: '2580' } });
    expect(await mock.getAppLock()).toMatchObject({ enabled: true, locked: true, length: 4 });
  });
});
