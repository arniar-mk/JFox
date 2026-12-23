import { describe, expect, it } from 'vitest';
import { getFixtureCatalog } from '../../data/fixtures/catalog';
import { buildStreams } from '../../data/fixtures/system';
import { buildUserSeed } from '../../data/fixtures/userSeed';
import { setNames } from '../../data/names';
import type { Stream, TitleDetail } from '../../data/types';
import { EMPTY_USER_STATE, type Progress, type UserState } from '../../state/userStore';
import {
  alignmentOf,
  bandFacts,
  creditNames,
  hasCredits,
  hasFacts,
  inPhrase,
  leadInDifference,
  nameLength,
  originalName,
  pickStream,
  pickTarget,
  swipeStep,
} from './model';
import { groupStreamsBySource, streamOptionLabel } from './StreamPicker';
import { setLocale } from '../../i18n';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

const NOW = Date.UTC(2026, 11, 14, 12);

function detail(id: string): TitleDetail {
  const record = getFixtureCatalog().records.get(id);
  if (!record) throw new Error(`No fixture title "${id}".`);
  return { ...record, similar: [] };
}

function played(titleId: string, episodeId: string | null, positionMs: number, completed: boolean): UserState {
  const entry: Progress = {
    titleId,
    episodeId,
    kind: 'animation',
    positionMs,
    durationMs: 24 * 60_000,
    completed,
    streamId: 'video-b:1080',
    updatedAt: NOW,
  };
  const key = episodeId ? `${titleId}#${episodeId}` : titleId;
  return { ...EMPTY_USER_STATE, progress: { [key]: entry }, history: [key] };
}

describe('the unit a title page plays', () => {
  it('is the film itself, from the start, for a viewer who has not seen it', () => {
    const target = pickTarget(detail('JFX-231'), EMPTY_USER_STATE);
    expect(target.ref).toEqual({ titleId: 'JFX-231', episodeId: null });
    expect(target.episode).toBeNull();
    expect(target.resumeMs).toBeNull();
    expect(target.watched).toBe(false);
    expect(target.durationMs).toBe(96 * 60_000);
  });

  it('continues the demo film where the seeded viewer stopped', () => {
    const target = pickTarget(detail('JFX-204'), buildUserSeed(NOW));
    expect(target.resumeMs).toBe(2_568_400);
    expect(target.progress?.streamId).toBe('video-a:1080');
  });

  it('starts a finished film again and says it was watched', () => {
    const target = pickTarget(detail('JFX-117'), buildUserSeed(NOW));
    expect(target.resumeMs).toBeNull();
    expect(target.watched).toBe(true);
  });

  it('does not offer to resume when the player would start over (记住播放位置 off)', () => {
    const seed = buildUserSeed(NOW);
    const state = { ...seed, preferences: { ...seed.preferences, rememberPosition: false } };
    const target = pickTarget(detail('JFX-204'), state);
    expect(target.resumeMs).toBeNull();
    expect(target.progress?.positionMs).toBe(2_568_400);
  });

  it('does not offer to resume a few seconds in', () => {
    const state = played('ani-kaze-no-machi', null, 12_000, false);
    expect(pickTarget(detail('ani-kaze-no-machi'), state).resumeMs).toBeNull();
  });

  it('still knows how long a film without subtitles is', () => {
    const target = pickTarget(detail('JFX-251'), EMPTY_USER_STATE);
    expect(target.subtitles).toBeNull();
    expect(target.durationMs).toBe(102 * 60_000);
  });
});

describe('the episode the page plays', () => {
  // Which episode comes next is the player's rule (chooseUnit, tested in screens/player/logic.test.ts):
  // the page only has to use it, so that its play button opens what the player would.
  const series = detail('ani-yoru-no-eki');

  it('is the first one for a new viewer', () => {
    expect(pickTarget(series, EMPTY_USER_STATE).ref).toEqual({ titleId: series.id, episodeId: 'ep-01' });
  });

  it('is the unfinished one most recently played, from where it stopped', () => {
    const target = pickTarget(series, buildUserSeed(NOW, { animation: true }));
    expect(target.episode?.id).toBe('ep-03');
    expect(target.resumeMs).toBe(551_200);
  });

  it('is the one the player would open after the last episode is finished', () => {
    const target = pickTarget(series, played(series.id, 'ep-12', 24 * 60_000, true));
    expect(target.episode?.id).toBe('ep-12');
    expect(target.watched).toBe(true);
    expect(target.resumeMs).toBeNull();
  });

  it('is nothing for a film', () => {
    expect(pickTarget(detail('JFX-204'), buildUserSeed(NOW)).episode).toBeNull();
  });

  it('takes a series of unnumbered specials', () => {
    const target = pickTarget(detail('ani-tsuki-no-yubin'), EMPTY_USER_STATE);
    expect(target.episode?.label).toBe('OVA 1');
    expect(target.subtitles).toBeNull();
    expect(target.durationMs).toBe(42 * 60_000);
  });
});

describe('how much room a name takes', () => {
  it('counts a Chinese or Japanese character as two others', () => {
    expect(nameLength('夜の駅')).toBe('line');
    expect(nameLength('一'.repeat(14))).toBe('line');
    expect(nameLength('一'.repeat(15))).toBe('short');
    expect(nameLength('a'.repeat(28))).toBe('line');
    expect(nameLength('a'.repeat(29))).toBe('short');
  });

  it('goes on to the names of real sources', () => {
    expect(nameLength('一'.repeat(55))).toBe('long');
    expect(nameLength('一'.repeat(111))).toBe('endless');
    expect(nameLength('a'.repeat(400))).toBe('endless');
  });
});

describe('what is known of a title', () => {
  it('tells who made it from when it came out and how long it is', () => {
    const known = detail('JFX-204');
    const bare: TitleDetail = { ...known, cast: [], series: null, studio: null, director: null, genres: [] };
    expect(hasCredits(known)).toBe(true);
    expect(hasCredits(bare)).toBe(false);
    expect(hasFacts(bare)).toBe(true);
    expect(hasFacts({ ...bare, releaseDate: null, runtimeMinutes: null })).toBe(false);
  });
});

describe('the band in figures', () => {
  it('counts stretches and rounds the share to a whole percent', () => {
    const minute = 60_000;
    expect(
      bandFacts({
        durationMs: 100 * minute,
        band: [
          [0, 10 * minute],
          [50 * minute, 56.4 * minute],
        ],
      }),
    ).toEqual({ percent: 16, stretches: 2 });
  });

  it('has nothing to say without a band', () => {
    expect(bandFacts(null)).toBeNull();
    expect(bandFacts({ durationMs: 60_000, band: [] })).toBeNull();
    expect(bandFacts({ durationMs: 0, band: [[0, 10]] })).toBeNull();
  });

  it('reads the demo film as mostly quiet', () => {
    const facts = bandFacts(detail('JFX-204').subtitles);
    expect(facts?.percent).toBeGreaterThan(5);
    expect(facts?.percent).toBeLessThan(40);
    expect(facts?.stretches).toBeGreaterThan(10);
  });
});

describe('alignment of a stream', () => {
  const [reference, , shifted] = buildStreams(true, 118 * 60_000);
  const [bare] = buildStreams(false, 118 * 60_000);
  const library = { origin: 'library' } as const;
  const local = { origin: 'local' } as const;

  it('says nothing for a unit without subtitles, whatever the viewer set', () => {
    expect(alignmentOf(bare!, null, null)).toEqual({ kind: 'none' });
    expect(alignmentOf(reference!, 500, null)).toEqual({ kind: 'none' });
  });

  it('tells the reference cut from an automatic offset', () => {
    expect(alignmentOf(reference!, null, library)).toEqual({ kind: 'reference' });
    expect(alignmentOf(shifted!, null, library)).toEqual({ kind: 'estimated', offsetMs: 2400 });
  });

  it('lets an offset set by hand replace the automatic one, zero included', () => {
    expect(alignmentOf(shifted!, 1500, library)).toEqual({ kind: 'manual', offsetMs: 1500 });
    expect(alignmentOf(reference!, 0, library)).toEqual({ kind: 'manual', offsetMs: 0 });
  });

  it('admits when subtitles exist but the stream is not aligned', () => {
    expect(alignmentOf(bare!, null, library)).toEqual({ kind: 'unknown' });
  });

  it('never claims an imported file is aligned, unless the viewer moved it', () => {
    expect(alignmentOf(reference!, null, local)).toEqual({ kind: 'local' });
    expect(alignmentOf(shifted!, null, local)).toEqual({ kind: 'local' });
    expect(alignmentOf(shifted!, -1000, local)).toEqual({ kind: 'manual', offsetMs: -1000 });
  });

  it('describes a different cut only when the offset is worth a word', () => {
    expect(leadInDifference(reference!, library)).toBeNull();
    expect(leadInDifference(shifted!, library)).toBe(2400);
    const estimated = (offsetMs: number) => ({ alignment: { state: 'estimated', offsetMs, confidence: 0.9 } }) as const;
    expect(leadInDifference(estimated(-40), library)).toBeNull();
    expect(leadInDifference(estimated(-900), library)).toBe(-900);
  });

  it('describes no cut without the library master to compare it with', () => {
    expect(leadInDifference(shifted!, local)).toBeNull();
    expect(leadInDifference(shifted!, null)).toBeNull();
  });
});

describe('the stream to start with', () => {
  const streams = buildStreams(true, null);

  it('is the one used last time while it is still offered', () => {
    expect(pickStream(streams, 'video-b:1080')?.id).toBe('video-b:1080');
  });

  it('is the first otherwise', () => {
    expect(pickStream(streams, 'video-c:1080')?.id).toBe('video-a:1080');
    expect(pickStream(streams, null)?.id).toBe('video-a:1080');
    expect(pickStream([], 'video-a:1080')).toBeNull();
  });
});

describe('wording', () => {
  it('spaces a Latin label inside a Chinese phrase and leaves a Chinese one alone', () => {
    expect(`播放${inPhrase('第 3 集', 'end')}`).toBe('播放第 3 集');
    expect(`播放${inPhrase('OVA 1', 'end')}`).toBe('播放 OVA 1');
    expect(`${inPhrase('OVA 1', 'start')}暂无字幕`).toBe('OVA 1 暂无字幕');
    expect(`${inPhrase('特别篇', 'start')}暂无字幕`).toBe('特别篇暂无字幕');
    expect(inPhrase('', 'end')).toBe('');
  });

  it('shows the Japanese name under the translated one, and not twice', () => {
    expect(originalName({ name: { zh: '雨夜的访客', ja: '雨の夜の訪問者' } }, '雨夜的访客')).toBe('雨の夜の訪問者');
    expect(originalName({ name: { ja: '雨の夜の訪問者' } }, '雨の夜の訪問者')).toBeNull();
    expect(originalName({ name: { zh: '雨夜的访客' } }, '雨夜的访客')).toBeNull();
  });

  it('finds no facts on the sparse title and some on every other', () => {
    expect(hasFacts(detail('ani-hoshikuzu'))).toBe(false);
    expect(hasFacts(detail('JFX-204'))).toBe(true);
    expect(hasFacts(detail('ani-yoru-no-eki'))).toBe(true);
  });
});

describe('the names in a title’s credits', () => {
  it('are more once another name of anybody or anything in them is known, and of nobody else', () => {
    const title: TitleDetail = {
      ...detail('JFX-204'),
      cast: ['山田花子', '佐藤'],
      series: '系列一',
      studio: '片商一',
      director: null,
      genres: ['剧情'],
    };
    const before = JSON.stringify(creditNames(title));
    try {
      for (const names of [
        { kind: 'person', names: ['佐藤', 'Sato'] },
        { kind: 'series', names: ['系列一', 'Series One'] },
        { kind: 'studio', names: ['片商一', 'Studio One'] },
        { kind: 'genre', names: ['剧情', 'Drama Test'] },
      ] as const) {
        setNames([names]);
        expect(creditNames(title).flat(), names.kind).toEqual(expect.arrayContaining([...names.names]));
        expect(JSON.stringify(creditNames(title)), names.kind).not.toBe(before);
      }
      setNames([{ kind: 'person', names: ['演员甲', 'Performer A'] }]);
      expect(JSON.stringify(creditNames(title))).toBe(before);
    } finally {
      setNames([]);
    }
  });
});

describe('multi-source stream grouping', () => {
  it('groups streams by source in order and formats edition labels', () => {
    const unknown = { state: 'unknown' as const, offsetMs: 0, confidence: null };
    const list: Stream[] = [
      { id: 'm1', sourceId: 'missav', sourceName: 'MissAV', quality: '1080p', edition: '中字', alignment: unknown, durationMs: null, playback: null },
      { id: 'j1', sourceId: 'jable', sourceName: 'JableTV', quality: '原画', alignment: unknown, durationMs: null, playback: null },
      { id: 'm2', sourceId: 'missav', sourceName: 'MissAV', quality: '720p', edition: '无码流出', alignment: unknown, durationMs: null, playback: null },
    ];
    const groups = groupStreamsBySource(list);
    expect(groups.map((g) => [g.sourceId, g.streams.map((s) => s.id)])).toEqual([
      ['missav', ['m1', 'm2']],
      ['jable', ['j1']],
    ]);
    expect(streamOptionLabel(list[0]!)).toBe('1080p · 中字');
    expect(streamOptionLabel(list[1]!)).toBe('原画');
    expect(streamOptionLabel(list[2]!)).toBe('720p · 无码流出');
  });
});

describe('swipeStep', () => {
  it('turns with a sideways swipe only', () => {
    expect(swipeStep(-80, 10)).toBe(1);
    expect(swipeStep(80, -10)).toBe(-1);
    expect(swipeStep(-20, 0)).toBe(0);
    expect(swipeStep(-60, 90)).toBe(0);
    expect(swipeStep(0, 0)).toBe(0);
  });
});
