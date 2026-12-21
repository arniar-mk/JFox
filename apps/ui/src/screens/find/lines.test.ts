import { describe, expect, it } from 'vitest';
import { fixtureSummary } from '../../data/fixtures/catalog';
import { MockApi } from '../../data/mockApi';
import type { SubtitleHit } from '../../data/types';
import { episodesWithHits, groupHits, hitBand, lineLanguages, mergeHits, mergeRanges, searchLines } from './lines';

const film = fixtureSummary('JFX-204');
const other = fixtureSummary('JFX-188');
const series = fixtureSummary('ani-yoru-no-eki');

function hit(over: Partial<SubtitleHit> = {}): SubtitleHit {
  return {
    title: film,
    episodeId: null,
    episodeNumber: null,
    cueIndex: 0,
    startMs: 1000,
    endMs: 3000,
    text: { zh: '好久不见。', ja: 'お久しぶりです。' },
    ranges: { zh: [[0, 4]] },
    ...over,
  };
}

describe('marks on a line', () => {
  it('joins overlapping and touching ranges and sorts the rest', () => {
    expect(
      mergeRanges(
        [
          [6, 8],
          [0, 2],
        ],
        [
          [1, 4],
          [8, 9],
        ],
      ),
    ).toEqual([
      [0, 4],
      [6, 9],
    ]);
  });
});

describe('hits of several words', () => {
  it('lists a line found by two words once, with the marks of both', () => {
    const merged = mergeHits([
      [hit({ ranges: { zh: [[0, 2]] } }), hit({ cueIndex: 4, startMs: 9000 })],
      [hit({ ranges: { zh: [[2, 4]], ja: [[0, 1]] } })],
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.ranges).toEqual({ zh: [[0, 4]], ja: [[0, 1]] });
  });

  it('keeps the same cue number of two episodes apart', () => {
    const merged = mergeHits([
      [hit({ title: series, episodeId: 'ep-01', episodeNumber: 1 })],
      [hit({ title: series, episodeId: 'ep-02', episodeNumber: 2 })],
    ]);
    expect(merged).toHaveLength(2);
  });
});

describe('lines by title', () => {
  it('puts the title with the most lines first and keeps a title in time order', () => {
    const groups = groupHits([
      hit({ title: other, cueIndex: 7, startMs: 70_000 }),
      hit({ cueIndex: 9, startMs: 90_000 }),
      hit({ cueIndex: 2, startMs: 20_000 }),
    ]);
    expect(groups.map((group) => group.title.id)).toEqual(['JFX-204', 'JFX-188']);
    expect(groups[0]!.hits.map((h) => h.startMs)).toEqual([20_000, 90_000]);
  });

  it('runs through an episodic title episode by episode, specials last', () => {
    const groups = groupHits([
      hit({ title: series, episodeId: 'sp-01', episodeNumber: null, startMs: 5000 }),
      hit({ title: series, episodeId: 'ep-02', episodeNumber: 2, startMs: 1000 }),
      hit({ title: series, episodeId: 'ep-01', episodeNumber: 1, startMs: 9000 }),
      hit({ title: series, episodeId: 'ep-01', episodeNumber: 1, startMs: 2000, cueIndex: 1 }),
    ]);
    expect(groups[0]!.hits.map((h) => `${h.episodeId}@${h.startMs}`)).toEqual([
      'ep-01@2000',
      'ep-01@9000',
      'ep-02@1000',
      'sp-01@5000',
    ]);
  });

  it('maps the lines of a film onto its length, and has no map for a series', () => {
    const [group] = groupHits([hit({ startMs: 60_000, endMs: 62_000 })]);
    expect(hitBand(group!)).toEqual({ band: [[60_000, 62_000]], durationMs: film.subtitles!.durationMs });
    const [episodic] = groupHits([hit({ title: series, episodeId: 'ep-01', episodeNumber: 1 })]);
    expect(hitBand(episodic!)).toBeNull();
  });
});

describe('the episodes of a series with a line', () => {
  it('lights the episodes that have one, in the title’s order, specials included', () => {
    const episodes = [{ id: 'ep-01' }, { id: 'ep-02' }, { id: 'sp-01' }];
    expect(episodesWithHits(episodes, [{ episodeId: 'ep-02' }, { episodeId: 'ep-02' }])).toEqual({
      total: 3,
      withSubtitles: 1,
      available: [false, true, false],
    });
  });

  it('has no map without episodes', () => {
    expect(episodesWithHits([], [{ episodeId: null }])).toBeNull();
  });
});

describe('the languages of a line', () => {
  const text = { zh: '那封信，你收到了吗？', ja: 'あの手紙、届きましたか。', en: 'Did you get that letter?' };

  it('shows the viewer’s own languages, the main one first', () => {
    expect(lineLanguages({ primary: 'zh', secondary: 'ja' }, { text, ranges: { zh: [[1, 3]] } })).toEqual(['zh', 'ja']);
    expect(lineLanguages({ primary: 'ja', secondary: null }, { text, ranges: { ja: [[0, 1]] } })).toEqual(['ja']);
  });

  it('leads with the language of the match when it is not one of them', () => {
    expect(lineLanguages({ primary: 'zh', secondary: 'ja' }, { text, ranges: { en: [[17, 23]] } })).toEqual([
      'en',
      'zh',
    ]);
  });

  it('falls back to Chinese over Japanese with subtitles turned off', () => {
    expect(lineLanguages({ primary: null, secondary: null }, { text, ranges: { zh: [[0, 1]] } })).toEqual(['zh', 'ja']);
  });

  it('shows what a line has when it has none of the wanted languages', () => {
    expect(lineLanguages({ primary: 'zh', secondary: null }, { text: { ja: 'はい。' }, ranges: {} })).toEqual(['ja']);
  });
});

describe('searching the subtitle library for a request', () => {
  const api = new MockApi({ kinds: ['live-action', 'animation'] });

  it('has nothing to search without a word', async () => {
    expect(
      await searchLines(api, { keywords: [], scope: [{ type: 'genre', value: '剧情' }], kind: 'live-action' }),
    ).toBe(null);
  });

  it('finds a line across the library and reports the library’s own count', async () => {
    const found = await searchLines(api, { keywords: ['好久不见'], scope: [], kind: 'live-action' });
    expect(found!.groups.length).toBeGreaterThan(1);
    expect(found!.total).toBe(found!.shown);
    expect(found!.more).toBe(false);
    expect(found!.groups.every((group) => group.title.kind === 'live-action')).toBe(true);
    expect(found!.groups.flatMap((group) => group.hits).every((h) => h.text.zh?.includes('好久不见'))).toBe(true);
    const counts = found!.groups.map((group) => group.hits.length);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it('looks only in the titles the rest of the request allows', async () => {
    const found = await searchLines(api, {
      keywords: ['好久不见'],
      scope: [{ type: 'person', value: '演员甲' }],
      kind: 'live-action',
    });
    expect(found!.groups.map((group) => group.title.id).sort()).toEqual(['JFX-209']);
    expect(found!.total).toBe(found!.shown);
  });

  it('takes a line that has any of several words', async () => {
    const one = await searchLines(api, { keywords: ['好久不见'], scope: [], kind: 'live-action' });
    const two = await searchLines(api, { keywords: ['好久不见', '对不起'], scope: [], kind: 'live-action' });
    expect(two!.shown).toBeGreaterThan(one!.shown);
  });

  it('answers with no groups when nothing says it', async () => {
    const found = await searchLines(api, { keywords: ['演员甲'], scope: [], kind: 'live-action' });
    expect(found).toEqual({ groups: [], shown: 0, total: 0, more: false });
  });

  it('names the episode of a line from an episodic title, and maps which episodes have one', async () => {
    const found = await searchLines(api, { keywords: ['好久不见'], scope: [], kind: 'animation' });
    const episodic = found!.groups.find((group) => group.title.episodeCount !== null);
    expect(episodic).toBeDefined();
    expect(episodic!.hits.every((h) => h.episodeId !== null && h.episodeNumber !== null)).toBe(true);
    expect(episodic!.episodes?.total).toBe(episodic!.title.episodeCount);
    expect(episodic!.episodes?.withSubtitles).toBe(new Set(episodic!.hits.map((h) => h.episodeId)).size);
    expect(found!.groups.filter((group) => group.title.episodeCount === null).every((g) => !g.episodes)).toBe(true);
  });

  it('finds nothing when the rest of the request allows no title', async () => {
    const found = await searchLines(api, {
      keywords: ['好久不见'],
      scope: [{ type: 'person', value: '没有这个人' }],
      kind: 'live-action',
    });
    expect(found).toEqual({ groups: [], shown: 0, total: 0, more: false });
  });
});
