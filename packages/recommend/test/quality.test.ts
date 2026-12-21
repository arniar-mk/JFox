import { describe, expect, it } from 'vitest';
import { createRecommender, type SignalWeights } from '../src/index';
import { excludedIds, makeCatalogue, makeViewer, precisionAt, report } from './helpers';

/*
 * Does a ranking find what a viewer would want? There is no real viewing data
 * to test against, so the viewers are invented (see `makeViewer`): each has a
 * hidden taste, has acted on a little of it, and the test counts how many of
 * the first ten recommendations fall within the rest of it. This shows that
 * the machinery recovers a taste from few signals; it says nothing about real
 * people.
 */

const VIEWERS = 200;

function evaluate(size: number, known: number, signalWeights?: Partial<SignalWeights>) {
  const catalogue = makeCatalogue(11, size);
  const recommender = createRecommender(catalogue.titles);
  let recommended = 0;
  let popular = 0;
  let share = 0;
  for (let v = 0; v < VIEWERS; v++) {
    const viewer = makeViewer(1000 + v, catalogue, known);
    const { items } = recommender.recommend(viewer.signals, { popularity: catalogue.popularity, signalWeights });
    const out = excludedIds(viewer.signals);
    const listed = items.map((item) => item.id);
    recommended += precisionAt(listed, viewer.wanted, 10);
    popular += precisionAt(
      catalogue.popularity.filter((id) => !out.has(id)),
      viewer.wanted,
      10,
    );
    share += viewer.wanted.size / (size - out.size);
  }
  return { recommended: recommended / VIEWERS, popular: popular / VIEWERS, chance: share / VIEWERS };
}

describe('quality on invented viewers', () => {
  const rows: Array<Record<string, string | number>> = [];

  it('puts wanted titles in most of the first ten places, far more than a popularity ranking does', () => {
    for (const size of [1000, 2000, 5000]) {
      const result = evaluate(size, 9);
      rows.push({ titles: size, 'signals per viewer': '9 titles, 1 follow, 5 rejected', ...result });
      expect(result.recommended, `${size} titles`).toBeGreaterThan(0.55);
      expect(result.recommended, `${size} titles`).toBeGreaterThan(result.popular * 3);
      expect(result.recommended, `${size} titles`).toBeGreaterThan(result.chance * 3);
    }
  });

  it('already works with three liked titles and gets better with twenty', () => {
    const few = evaluate(2000, 3);
    const many = evaluate(2000, 20);
    rows.push({ titles: 2000, 'signals per viewer': '3 titles, 1 follow, 5 rejected', ...few });
    rows.push({ titles: 2000, 'signals per viewer': '20 titles, 1 follow, 5 rejected', ...many });
    expect(few.recommended).toBeGreaterThan(0.4);
    expect(many.recommended).toBeGreaterThan(few.recommended);
  });

  it('is helped by follows and by what was abandoned or hidden', () => {
    const all = evaluate(2000, 9);
    const noFollow = evaluate(2000, 9, { follow: 0 });
    const noRejections = evaluate(2000, 9, { abandoned: 0, hidden: 0 });
    rows.push({ titles: 2000, 'signals per viewer': 'the same, follows ignored', ...noFollow });
    rows.push({ titles: 2000, 'signals per viewer': 'the same, rejections ignored', ...noRejections });
    expect(all.recommended).toBeGreaterThan(noFollow.recommended);
    expect(all.recommended).toBeGreaterThan(noRejections.recommended);
    report(`Precision at 10, mean of ${VIEWERS} invented viewers`, rows);
  });
});
