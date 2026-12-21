import { describe, expect, it } from 'vitest';
import { align, globalOffset } from '../src/index';
import { now } from './support/env';
import {
  compose,
  createRandom,
  minutes,
  randomDialogue,
  seconds,
  shifted,
  withNoise,
  withRemoval,
} from './support/synth';
import { asMap } from './support/trials';

/** The median time of several runs, ms, after one run to warm up. */
function median(run: () => void, runs = 5): number {
  run();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const started = now();
    run();
    times.push(now() - started);
  }
  return times.sort((a, b) => a - b)[runs >> 1]!;
}

describe('speed', () => {
  const random = createRandom('speed');
  const film = randomDialogue(random, { frames: minutes(120), density: 0.15 });
  const cut = compose(withRemoval(film, minutes(70), minutes(73)), (frames) => shifted(frames, seconds(41)));
  const local = withNoise(random, cut.frames, 0.1);

  // Measured: about 40 ms and 60 ms (README, "Speed"). The bounds leave room for a busy machine and are still "well under a second".
  it('finds the global offset of a two-hour film in well under a second', () => {
    const time = median(() => {
      expect(globalOffset(asMap(film), asMap(local))).not.toBeNull();
    });
    expect(time).toBeLessThan(400);
  });

  it('aligns a two-hour film piecewise, noise and a removed scene included, in well under a second', () => {
    let segments = 0;
    const time = median(() => {
      const result = align(asMap(film), asMap(local));
      segments = result.segments.length;
      expect(result.decision.action).toBe('apply');
    });
    expect(segments).toBe(3);
    expect(time).toBeLessThan(400);
  });

  it('stays fast for three hours against three hours', () => {
    const long = randomDialogue(random, { frames: minutes(180), density: 0.25 });
    const time = median(() => {
      expect(align(asMap(long), asMap(shifted(long, seconds(75)).frames)).decision.action).toBe('apply');
    }, 3);
    expect(time).toBeLessThan(800);
  });
});
