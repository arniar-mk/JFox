import { describe, expect, it } from 'vitest';
import { APPLY_MIN_SPEECH_MS, PSR_FLOOR, align } from '../src/index';
import {
  createRandom,
  minutes,
  seconds,
  shifted,
  stretched,
  withJitter,
  withNoise,
  withRemoval,
} from './support/synth';
import { CUT_KINDS, asMap, makeFiller, makeFilm, runTrial } from './support/trials';

/*
 * The cases of the brief, on synthetic films of 60 to 180 minutes with 8 to
 * 25 percent dialogue. A few seeded trials of each here; the README table
 * comes from many more (see report.test.ts).
 */

const NOISE = [0, 0.1] as const;

describe('whole file', () => {
  it('applies any offset from -30 s to +120 s, exact to the frame, with or without noise', () => {
    for (let trial = 0; trial < 5; trial++) {
      for (const noise of NOISE) {
        const { result, trueOffsetMs, placed } = runTrial(`offset-${trial}`, { kind: 'offset', noise });
        expect(result.decision).toEqual({ action: 'apply', reason: 'confident' });
        expect(result.global?.offsetMs).toBe(trueOffsetMs);
        expect(result.segments.map((segment) => segment.offsetMs)).toEqual([trueOffsetMs]);
        expect(placed).toBe(1);
      }
    }
  });

  it('applies an inserted intro as one offset', () => {
    for (let trial = 0; trial < 3; trial++) {
      for (const noise of NOISE) {
        const { result, trueOffsetMs, placed } = runTrial(`intro-${trial}`, { kind: 'intro', noise });
        expect(result.decision.action).toBe('apply');
        expect(result.segments.map((segment) => segment.offsetMs)).toEqual([trueOffsetMs]);
        expect(placed).toBe(1);
      }
    }
  });

  it('finds a removed stretch and applies the two offsets around it', () => {
    for (let trial = 0; trial < 4; trial++) {
      for (const noise of NOISE) {
        const { result, score, placed } = runTrial(`removal-${trial}`, { kind: 'removal', noise });
        expect(result.decision.action).toBe('apply');
        const [before, removed, after] = result.segments;
        expect(result.segments).toHaveLength(3);
        expect(before!.offsetMs).toBe(0);
        expect(removed!.offsetMs).toBeNull();
        // The film jumps back by exactly what is missing.
        expect(after!.offsetMs).toBe(-(removed!.refEndMs - removed!.refStartMs));
        expect(placed).toBeGreaterThan(0.99);
        expect(score.misplaced / score.present).toBeLessThan(0.005);
      }
    }
  });

  it('handles every kind of cut', () => {
    for (const kind of CUT_KINDS) {
      for (const noise of NOISE) {
        const { result, placed, score } = runTrial(`kinds-${kind}`, { kind, noise });
        expect(result.decision.action).toBe('apply');
        expect(placed).toBeGreaterThan(0.99);
        expect(score.misplaced / score.present).toBeLessThan(0.005);
      }
    }
  });

  it('does not see a scene swapped for another of the same length: the offset holds, `matched` drops', () => {
    for (let trial = 0; trial < 3; trial++) {
      const random = createRandom(`swap-${trial}`);
      const film = makeFilm(random);
      const local = shifted(film, seconds(20)).frames.slice();
      local.set(makeFiller(random, 150, 150), minutes(40) + seconds(20));
      const result = align(asMap(film), asMap(local));
      expect(result.decision).toEqual({ action: 'apply', reason: 'confident' });
      expect(result.segments.map((segment) => segment.offsetMs)).toEqual([20_000]);
      expect(result.segments[0]!.matched).toBeLessThan(1);
      // Its minutes contradict the fit, and are far too few to matter.
      expect(result.contradictedMinutes).toBeLessThanOrEqual(3);
    }
  });

  it('rejects a different film', () => {
    for (let trial = 0; trial < 5; trial++) {
      for (const noise of NOISE) {
        const { result } = runTrial(`wrong-${trial}`, { kind: 'wrong', noise });
        expect(result.decision).toEqual({ action: 'reject', reason: 'no-match' });
        expect(result.global!.psr).toBeLessThan(PSR_FLOOR + 1);
      }
    }
  });
});

describe('only the first minutes of the local audio', () => {
  it('applies the right offset from 5, 10 and 20 minutes, unless the film has hardly spoken yet', () => {
    let applied = 0;
    for (const firstMinutes of [5, 10, 20]) {
      for (let trial = 0; trial < 3; trial++) {
        for (const noise of NOISE) {
          const outcome = runTrial(`first-${trial}`, { kind: 'offset', firstMinutes, noise });
          // An offset of two minutes leaves three minutes of film in the first five.
          expect(outcome.filmMinutes).toBeGreaterThanOrEqual(3);
          // Right in every case, whatever is then done with it.
          expect(outcome.result.global?.offsetMs).toBe(outcome.trueOffsetMs);
          const { decision, comparedSpeechMs, confirming } = outcome.result;
          if (decision.action === 'apply') {
            expect(decision.reason).toBe('confident');
            expect(outcome.placed).toBe(1);
            applied++;
          } else if (comparedSpeechMs < APPLY_MIN_SPEECH_MS) {
            // A film that opens with minutes of near silence: the offset is shown, not applied unasked.
            expect(decision).toEqual({ action: 'ask', reason: 'little-speech' });
          } else {
            // Or one that has spoken in one scene only: nothing outside it confirms the fit yet.
            expect(decision).toEqual({ action: 'ask', reason: 'one-stretch' });
            expect(confirming.matchedSpeechMs).toBeLessThan(APPLY_MIN_SPEECH_MS);
          }
        }
      }
    }
    expect(applied).toBeGreaterThanOrEqual(12);
  });

  it('from 2 minutes it applies only what is right, and seldom: with 90 s set aside, little is left to confirm', () => {
    let asked = 0;
    for (let trial = 0; trial < 8; trial++) {
      for (const noise of NOISE) {
        const outcome = runTrial(`two-${trial}`, { kind: 'offset', firstMinutes: 2, noise });
        const { action, reason } = outcome.result.decision;
        if (action === 'reject') continue;
        // What is applied, or offered to the user, is the right offset.
        expect(outcome.result.global?.offsetMs).toBe(outcome.trueOffsetMs);
        if (action === 'ask') asked++;
        if (action === 'ask' && outcome.result.comparedSpeechMs >= APPLY_MIN_SPEECH_MS) {
          expect(['one-stretch', 'weak-peak']).toContain(reason);
        }
      }
    }
    expect(asked).toBeGreaterThan(8);
  });

  it('rejects a different film from any length of excerpt', () => {
    for (const firstMinutes of [2, 5, 10, 20]) {
      for (let trial = 0; trial < 3; trial++) {
        for (const noise of NOISE) {
          const { result } = runTrial(`wrong-first-${trial}`, { kind: 'wrong', firstMinutes, noise });
          expect(result.decision.action).toBe('reject');
        }
      }
    }
  });
});

describe('a local map that disagrees in other ways than single frames', () => {
  it('copes with edges that wander, phrases that are missed and phrases that are invented', () => {
    const random = createRandom('jitter');
    for (let trial = 0; trial < 3; trial++) {
      const film = makeFilm(random);
      const cut = withRemoval(shifted(film, seconds(37.5)).frames, minutes(31), minutes(33));
      // Mild: 30 ms, one phrase in ten. Heavy: 100 ms, one phrase in four.
      for (const [edgeFrames, share, least] of [
        [3, 0.1, 0.8],
        [10, 0.25, 0.6],
      ] as const) {
        const local = withJitter(random, cut.frames, { edgeFrames, missed: share, invented: share });
        const result = align(asMap(film), asMap(local));
        expect(result.decision.action).toBe('apply');
        const present = result.segments.filter((segment) => segment.offsetMs !== null);
        expect(present).toHaveLength(2);
        expect(Math.abs(present[0]!.offsetMs! - 37_500)).toBeLessThanOrEqual(20);
        expect(Math.abs(present[1]!.offsetMs! - (37_500 - 120_000))).toBeLessThanOrEqual(20);
        expect(result.matched).toBeGreaterThan(least);
      }
    }
  });

  it('copes with the same from the first five minutes alone', () => {
    const random = createRandom('jitter-short');
    let applied = 0;
    for (let trial = 0; trial < 6; trial++) {
      const film = makeFilm(random);
      const whole = shifted(film, seconds(-12)).frames;
      const local = withJitter(random, whole.subarray(0, minutes(5)), { edgeFrames: 5, missed: 0.15, invented: 0.15 });
      const result = align(asMap(film), asMap(local));
      if (result.decision.action === 'reject') continue;
      expect(Math.abs(result.global!.offsetMs + 12_000)).toBeLessThanOrEqual(30);
      if (result.decision.action === 'apply') applied++;
    }
    expect(applied).toBeGreaterThanOrEqual(4);
  });

  it('copes with heavy disagreement in a ten-minute excerpt as well', () => {
    // One phrase in four missed and as many invented: a minute here and there contradicts the fit.
    const random = createRandom('jitter-ten');
    let applied = 0;
    for (let trial = 0; trial < 20; trial++) {
      const film = makeFilm(random);
      const whole = shifted(film, seconds(-12)).frames;
      const local = withJitter(random, whole.subarray(0, minutes(10)), {
        edgeFrames: 10,
        missed: 0.25,
        invented: 0.25,
      });
      const result = align(asMap(film), asMap(local));
      if (result.decision.action !== 'apply') continue;
      applied++;
      for (const segment of result.segments) expect(Math.abs(segment.offsetMs! + 12_000)).toBeLessThanOrEqual(30);
    }
    expect(applied).toBeGreaterThanOrEqual(18);
  });

  it('still finds the offset when a quarter of all frames are wrong, and stops applying before the fit is gone', () => {
    const random = createRandom('heavy-noise');
    const film = makeFilm(random);
    const cut = shifted(film, seconds(64)).frames;
    const quarter = align(asMap(film), asMap(withNoise(random, cut, 0.25)));
    expect(quarter.global?.offsetMs).toBe(64_000);
    expect(quarter.decision.action).toBe('apply');
    // At 45% the local map is nearly a coin toss: whatever is found is not applied unasked.
    const most = align(asMap(film), asMap(withNoise(random, cut, 0.45)));
    expect(most.decision.action).not.toBe('apply');
  });

  it('does not apply to a file whose speed differs by a tenth of a percent, the gap between 24 and 23.976 frames', () => {
    // The offset drifts by 3.6 s an hour: no single offset and no handful of them fits.
    const random = createRandom('drift');
    for (let trial = 0; trial < 3; trial++) {
      const film = makeFilm(random);
      const result = align(asMap(film), asMap(stretched(film, 1001 / 1000)));
      expect(result.decision.action).not.toBe('apply');
    }
  });
});
