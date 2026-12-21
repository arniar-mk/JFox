import { describe, expect, it } from 'vitest';
import {
  ABANDONED_AFTER_MS,
  ABANDONED_BELOW_SHARE,
  GLANCE_BELOW_MS,
  classifyHistory,
  createRecommender,
  type WatchEntry,
} from '../src/index';
import { TITLES } from './fixture';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = 1_800_000_000_000;

const entry = (titleId: string, minutes: number, daysAgo: number, extra: Partial<WatchEntry> = {}): WatchEntry => ({
  titleId,
  positionMs: minutes * MINUTE,
  durationMs: 120 * MINUTE,
  completed: false,
  updatedAt: NOW - daysAgo * DAY,
  ...extra,
});

describe('classifyHistory', () => {
  it('states its thresholds', () => {
    expect(ABANDONED_AFTER_MS).toBe(30 * DAY);
    expect(ABANDONED_BELOW_SHARE).toBe(0.5);
    expect(GLANCE_BELOW_MS).toBe(2 * MINUTE);
  });

  it('sorts a history into finished, in progress and abandoned', () => {
    const lists = classifyHistory(
      [
        entry('JFX-188', 118, 90, { completed: true }),
        entry('JFX-204', 43, 2),
        entry('JFX-295', 20, 45),
        entry('JFX-117', 100, 200),
        entry('JFX-260', 1, 60),
      ],
      NOW,
    );
    expect(lists).toEqual({
      finished: ['JFX-188'],
      // Watched two days ago; and watched long ago, but nearly to the end.
      inProgress: ['JFX-204', 'JFX-117'],
      // A sixth of it, six weeks ago.
      abandoned: ['JFX-295'],
    });
    // JFX-260 was opened for a minute two months ago: forgotten.
  });

  it('draws the lines where it says', () => {
    const one = (item: WatchEntry) => classifyHistory([item], NOW);
    // Thirty days exactly: no longer being watched.
    expect(one(entry('a', 20, 30)).abandoned).toEqual(['a']);
    expect(one(entry('a', 20, 29.99)).inProgress).toEqual(['a']);
    // Half of it exactly: not left early.
    expect(one(entry('a', 60, 40)).inProgress).toEqual(['a']);
    expect(one(entry('a', 59.9, 40)).abandoned).toEqual(['a']);
    // Two minutes exactly: more than a glance.
    expect(one(entry('a', 2, 40)).abandoned).toEqual(['a']);
    expect(one(entry('a', 1.99, 40))).toEqual({ finished: [], inProgress: [], abandoned: [] });
    // A glance from yesterday is still in progress.
    expect(one(entry('a', 1, 1)).inProgress).toEqual(['a']);
  });

  it('judges the episodes of one title together', () => {
    const lists = classifyHistory(
      [
        // One episode finished long ago, another left early: finished.
        entry('ani-natsu-no-oto', 24, 80, { durationMs: 24 * MINUTE, completed: true }),
        entry('ani-natsu-no-oto', 3, 70, { durationMs: 24 * MINUTE }),
        // The episode watched last decides: left early, long ago.
        entry('ani-yoru-no-eki', 20, 90, { durationMs: 24 * MINUTE }),
        entry('ani-yoru-no-eki', 4, 60, { durationMs: 24 * MINUTE }),
        // The episode watched last is recent.
        entry('ani-kaze-no-machi', 4, 60, { durationMs: 24 * MINUTE }),
        entry('ani-kaze-no-machi', 5, 3, { durationMs: 24 * MINUTE }),
      ],
      NOW,
    );
    expect(lists).toEqual({
      finished: ['ani-natsu-no-oto'],
      inProgress: ['ani-kaze-no-machi'],
      abandoned: ['ani-yoru-no-eki'],
    });
    // Whichever of the two episodes the history lists first.
    const early = entry('ani-natsu-no-oto', 3, 70, { durationMs: 24 * MINUTE });
    const done = entry('ani-natsu-no-oto', 24, 80, { durationMs: 24 * MINUTE, completed: true });
    expect(classifyHistory([early, done], NOW).finished).toEqual(['ani-natsu-no-oto']);
    expect(classifyHistory([done, early], NOW).finished).toEqual(['ani-natsu-no-oto']);
  });

  it('does not depend on the order of the entries of one title', () => {
    // On its own the first would be in progress (most of it watched), the second abandoned, the third a glance.
    const entries = [entry('a', 100, 90), entry('a', 4, 60), entry('a', 1, 75)];
    expect(classifyHistory([entries[0]!], NOW).inProgress).toEqual(['a']);
    expect(classifyHistory([entries[2]!], NOW)).toEqual({ finished: [], inProgress: [], abandoned: [] });
    // Together, the one watched last decides.
    const expected = { finished: [], inProgress: [], abandoned: ['a'] };
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      expect(
        classifyHistory(
          order.map((n) => entries[n]!),
          NOW,
        ),
      ).toEqual(expected);
    }
    // Two entries of the same moment: the one further in.
    const sameMoment = [entry('b', 4, 60), entry('b', 100, 60)];
    expect(classifyHistory(sameMoment, NOW).inProgress).toEqual(['b']);
    expect(classifyHistory([...sameMoment].reverse(), NOW).inProgress).toEqual(['b']);
  });

  it('takes other thresholds', () => {
    const history = [entry('a', 20, 10), entry('b', 70, 40), entry('c', 1, 40)];
    expect(classifyHistory(history, NOW)).toEqual({ finished: [], inProgress: ['a', 'b'], abandoned: [] });
    expect(classifyHistory(history, NOW, { abandonedAfterMs: 7 * DAY })).toMatchObject({ abandoned: ['a'] });
    expect(classifyHistory(history, NOW, { abandonedBelowShare: 0.75 })).toMatchObject({ abandoned: ['b'] });
    expect(classifyHistory(history, NOW, { glanceBelowMs: 0 })).toMatchObject({ abandoned: ['c'] });
    // Unusable thresholds are the defaults: not a number, not finite, or below 0.
    expect(
      classifyHistory(history, NOW, { abandonedAfterMs: NaN, abandonedBelowShare: -1, glanceBelowMs: Infinity }),
    ).toEqual(classifyHistory(history, NOW));
    expect(
      classifyHistory(history, NOW, { abandonedAfterMs: -DAY, abandonedBelowShare: -0.5, glanceBelowMs: -MINUTE }),
    ).toEqual(classifyHistory(history, NOW));
  });

  it('copes with entries that make no sense', () => {
    const lists = classifyHistory(
      [
        entry('no-length', 30, 60, { durationMs: 0 }),
        entry('nan', NaN, 60, { durationMs: NaN, updatedAt: NaN }),
        entry('future', 10, -5),
        entry('past-the-end', 500, 60),
        null as unknown as WatchEntry,
        { titleId: 7 } as unknown as WatchEntry,
      ],
      NOW,
    );
    // Without a length nothing says it was left early; a position that is not a number is a glance.
    expect(lists).toEqual({ finished: [], inProgress: ['no-length', 'future', 'past-the-end'], abandoned: [] });
    expect(classifyHistory([], NOW)).toEqual({ finished: [], inProgress: [], abandoned: [] });
  });

  it('accepts any iterable and leaves it alone', () => {
    const history = Object.freeze([Object.freeze(entry('a', 20, 90)), Object.freeze(entry('b', 5, 1))]);
    const fromMap = new Map(history.map((item) => [item.titleId, item]));
    expect(classifyHistory(fromMap.values(), NOW)).toEqual(classifyHistory(history, NOW));
  });

  it('feeds the recommender: an abandoned title counts against what it is made of', () => {
    const recommender = createRecommender(TITLES);
    const history = [entry('JFX-188', 118, 90, { completed: true }), entry('JFX-204', 15, 45), entry('JFX-117', 30, 1)];
    const lists = classifyHistory(history, NOW);
    expect(lists).toEqual({ finished: ['JFX-188'], inProgress: ['JFX-117'], abandoned: ['JFX-204'] });
    const { items } = recommender.recommend(lists, { limit: Infinity });
    const listed = items.map((item) => item.id);
    for (const id of ['JFX-188', 'JFX-204', 'JFX-117']) expect(listed).not.toContain(id);
    // JFX-162 has the genres of the abandoned title and one of the finished one's: on balance, against.
    expect(recommender.explain(lists, 'JFX-162')!.score).toBeLessThan(0);
    expect(listed).not.toContain('JFX-162');
    expect(listed[0]).toBe('JFX-215');
  });
});
