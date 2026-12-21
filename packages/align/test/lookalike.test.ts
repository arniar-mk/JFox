import { describe, expect, it } from 'vitest';
import { align } from '../src/index';
import { createRandom, minutes } from './support/synth';
import { asMap, firstApply, makeCut, makeFilm, sharedOpening, sparseStrangers } from './support/trials';

/*
 * A different film made to look like the one the subtitles are for: the two
 * set-ups in which the review got a wrong film applied. Sparse dialogue: a
 * few phrases of one film fit somewhere in the other by chance. A shared
 * opening: two films behind the same distributor's ident. The README tables
 * come from many more trials (see report.test.ts).
 */

const TIMEOUT = { timeout: 60_000 };

describe('a different film made to look alike', () => {
  it('never applies a film of sparse dialogue to another from its first five or ten minutes', TIMEOUT, () => {
    // The review's set-up (3%, five minutes: three of forty were applied) in full, ten trials of the others.
    for (const density of [0.02, 0.03, 0.04, 0.05]) {
      for (const firstMinutes of [5, 10]) {
        const trials = density === 0.03 && firstMinutes === 5 ? 40 : 10;
        for (let trial = 0; trial < trials; trial++) {
          const seed = `w-${density}-${firstMinutes}-${trial}`;
          const { reference, local } = sparseStrangers(seed, density);
          const result = align(asMap(reference), asMap(local.subarray(0, minutes(firstMinutes))));
          expect(result.decision.action, seed).not.toBe('apply');
        }
      }
    }
  });

  it('rejects the example of the review: two phrases that fit, where the reference speaks for 20 s more', () => {
    const { reference, local } = sparseStrangers('w-0.03-5-13', 0.03);
    const result = align(asMap(reference), asMap(local.subarray(0, minutes(5))));
    // The peak alone looks convincing.
    expect(result.global!.offsetMs).toBe(-74_880);
    expect(result.global!.confidence).toBeGreaterThan(0.45);
    expect(result.decision).toEqual({ action: 'reject', reason: 'contradicted' });
  });

  it(
    'rejects a different film that opens with the same minute, from 5 and 10 minutes and from the whole file',
    TIMEOUT,
    () => {
      for (let trial = 0; trial < 20; trial++) {
        const seed = `ident-filler-${trial}`;
        const { reference, local } = sharedOpening(seed, 60);
        for (const firstMinutes of [5, 10, 0]) {
          const excerpt = firstMinutes ? local.subarray(0, minutes(firstMinutes)) : local;
          const { decision } = align(asMap(reference), asMap(excerpt));
          const label = `${seed}, ${firstMinutes || 'all'} min`;
          expect(decision.action, label).not.toBe('apply');
          // From five minutes now and then a peak too weak to call (asked about); from ten, always rejected.
          if (firstMinutes !== 5) expect(decision.action, label).toBe('reject');
        }
      }
    },
  );
});

describe('the client loop of the README: once a minute from ten minutes on', () => {
  it(
    'never applies a film that shares even three minutes of its opening, and applies the film itself at once',
    TIMEOUT,
    () => {
      for (let trial = 0; trial < 8; trial++) {
        const { reference, local } = sharedOpening(`loop-open-180-${trial}`, 180);
        expect(firstApply(reference, local, 10, 15), `trial ${trial}`).toBeNull();
        // The same film behind an opening of its own.
        const random = createRandom(`loop-right-${trial}`);
        const film = makeFilm(random);
        const cut = makeCut(random, film, 'intro');
        const applied = firstApply(film, cut.frames, 10, 15);
        expect(applied?.minute).toBe(10);
        expect(applied?.result.segments.map((segment) => segment.offsetMs)).toEqual([cut.truth[0]!.lag! * 10]);
      }
    },
  );
});
