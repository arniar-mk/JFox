import { describe, expect, it } from 'vitest';
import {
  MIN_OVERLAP_MS,
  PEAK_EXCLUSION_MS,
  PSR_FLOOR,
  PSR_FULL,
  activityToIntervals,
  confidenceFromPsr,
  globalOffset,
} from '../src/index';
import { createRandom, minutes, randomDialogue, seconds, shifted, withNoise } from './support/synth';
import { asMap, makeFiller, makeFilm } from './support/trials';

const film = (seed: string, lengthMinutes = 30, density = 0.15) =>
  randomDialogue(createRandom(seed), { frames: minutes(lengthMinutes), density });

describe('globalOffset', () => {
  it('finds the offset of a file with silence in front, to the frame', () => {
    const reference = film('lead-in');
    const found = globalOffset(asMap(reference), asMap(shifted(reference, seconds(42.17)).frames));
    expect(found?.offsetMs).toBe(42_170);
    expect(found?.correlation).toBe(1);
    expect(found?.confidence).toBe(1);
    expect(found?.overlapMs).toBe(30 * 60_000);
  });

  it('is positive when the file starts later than the reference and negative when its start is missing', () => {
    const reference = film('sign');
    expect(globalOffset(asMap(reference), asMap(shifted(reference, 700).frames))?.offsetMs).toBe(7000);
    const late = globalOffset(asMap(reference), asMap(shifted(reference, -1234).frames));
    expect(late?.offsetMs).toBe(-12_340);
    expect(late?.overlapMs).toBe(30 * 60_000 - 12_340);
  });

  it('finds every offset from -30 s to +120 s on films of 60 to 180 minutes (property)', () => {
    const random = createRandom('offsets');
    for (let trial = 0; trial < 10; trial++) {
      const reference = makeFilm(random);
      const lag = trial === 0 ? seconds(-30) : trial === 1 ? seconds(120) : random.int(seconds(-30), seconds(120));
      // In front of the film: nothing, or something else with sound of its own.
      const front = random.chance(0.5) ? makeFiller(random, 120, 120) : undefined;
      const found = globalOffset(asMap(reference), asMap(shifted(reference, lag, front).frames));
      expect(found?.offsetMs).toBe(lag * 10);
      expect(found?.psr).toBeGreaterThan(50);
    }
  });

  it('takes intervals as well as maps, in either place', () => {
    const reference = film('forms');
    const local = shifted(reference, 2500).frames;
    const fromMaps = globalOffset(asMap(reference), asMap(local));
    const referenceIntervals = activityToIntervals(asMap(reference));
    const localIntervals = activityToIntervals(asMap(local));
    const options = { referenceDurationMs: reference.length * 10, localDurationMs: local.length * 10 };
    expect(globalOffset(referenceIntervals, asMap(local), options)).toEqual(fromMaps);
    expect(globalOffset(asMap(reference), localIntervals, options)).toEqual(fromMaps);
    expect(globalOffset(referenceIntervals, localIntervals, options)).toEqual(fromMaps);
    // Without the lengths the maps end with their last phrase: the offset is the same.
    expect(globalOffset(referenceIntervals, localIntervals)?.offsetMs).toBe(25_000);
  });

  it('survives one frame in ten being wrong', () => {
    const random = createRandom('noisy');
    const reference = film('noisy', 90, 0.12);
    const local = withNoise(random, shifted(reference, seconds(17.3)).frames, 0.1);
    const found = globalOffset(asMap(reference), asMap(local));
    expect(found?.offsetMs).toBe(17_300);
    expect(found?.psr).toBeGreaterThan(50);
    // Agreement is no longer perfect, and says so.
    expect(found?.correlation).toBeGreaterThan(0.5);
    expect(found?.correlation).toBeLessThan(0.9);
  });

  it('works from the first minutes of a file', () => {
    const reference = film('excerpt', 120, 0.18);
    const whole = shifted(reference, seconds(-21)).frames;
    let previous = 0;
    for (const length of [5, 10, 20, 60]) {
      const found = globalOffset(asMap(reference), asMap(whole.subarray(0, minutes(length))));
      expect(found?.offsetMs).toBe(-21_000);
      expect(found?.overlapMs).toBe(length * 60_000);
      // More audio, more certainty.
      expect(found!.psr).toBeGreaterThan(previous);
      previous = found!.psr;
    }
  });

  it('finds a short reference inside a long file, and the other way round', () => {
    const long = film('inside', 100);
    const part = long.slice(minutes(40), minutes(55));
    expect(globalOffset(asMap(part), asMap(long))?.offsetMs).toBe(40 * 60_000);
    expect(globalOffset(asMap(long), asMap(part))?.offsetMs).toBe(-40 * 60_000);
  });

  it('negates the offset when the two maps change places (property)', () => {
    const random = createRandom('swap');
    for (let trial = 0; trial < 6; trial++) {
      const reference = randomDialogue(random, {
        frames: minutes(random.int(8, 40)),
        density: random.range(0.08, 0.25),
      });
      const local = shifted(reference, random.int(-3000, 9000), makeFiller(random, 90, 90)).frames;
      const forward = globalOffset(asMap(reference), asMap(local));
      const backward = globalOffset(asMap(local), asMap(reference));
      expect(backward?.offsetMs).toBe(-forward!.offsetMs);
      expect(backward?.overlapMs).toBe(forward?.overlapMs);
      expect(backward!.correlation).toBeCloseTo(forward!.correlation, 12);
      expect(backward!.psr).toBeCloseTo(forward!.psr, 6);
    }
  });

  it('follows the file when it is shifted further (property)', () => {
    const reference = film('follow', 20);
    const random = createRandom('follow');
    for (let trial = 0; trial < 6; trial++) {
      const lag = random.int(0, 6000);
      const more = random.int(1, 3000);
      const first = globalOffset(asMap(reference), asMap(shifted(reference, lag).frames));
      const second = globalOffset(asMap(reference), asMap(shifted(reference, lag + more).frames));
      expect(second!.offsetMs - first!.offsetMs).toBe(more * 10);
    }
  });

  it('reports a runner-up that is elsewhere and weaker, and lists candidates strongest first', () => {
    const reference = film('runner-up', 60);
    const found = globalOffset(asMap(reference), asMap(shifted(reference, 900).frames))!;
    expect(found.runnerUp).not.toBeNull();
    expect(Math.abs(found.runnerUp!.offsetMs - found.offsetMs)).toBeGreaterThan(PEAK_EXCLUSION_MS - 100);
    expect(found.runnerUp!.psr).toBeLessThan(found.psr / 4);
    expect(found.candidates[0]).toEqual({
      offsetMs: found.offsetMs,
      psr: found.psr,
      correlation: found.correlation,
      overlapMs: found.overlapMs,
    });
    expect(found.candidates[1]).toEqual(found.runnerUp);
    for (let i = 1; i < found.candidates.length; i++) {
      expect(found.candidates[i]!.psr).toBeLessThanOrEqual(found.candidates[i - 1]!.psr);
      for (let j = 0; j < i; j++) {
        expect(Math.abs(found.candidates[i]!.offsetMs - found.candidates[j]!.offsetMs)).toBeGreaterThan(4000);
      }
    }
  });

  it('shows two peaks of like strength when the film is there twice', () => {
    const reference = film('twice', 20);
    const twice = new Uint8Array(reference.length * 2);
    twice.set(reference);
    twice.set(reference, reference.length);
    const found = globalOffset(asMap(reference), asMap(twice))!;
    expect([0, reference.length * 10]).toContain(found.offsetMs);
    expect([0, reference.length * 10]).toContain(found.runnerUp?.offsetMs);
    expect(found.runnerUp!.psr).toBeGreaterThan(found.psr * 0.95);
  });

  it('gives a peak no better than chance for another film', () => {
    const random = createRandom('unrelated');
    for (let trial = 0; trial < 6; trial++) {
      const found = globalOffset(asMap(makeFilm(random)), asMap(makeFilm(random)));
      expect(found).not.toBeNull();
      expect(found!.psr).toBeLessThan(PSR_FLOOR);
      expect(found!.confidence).toBe(0);
      expect(Math.abs(found!.correlation)).toBeLessThan(0.3);
    }
  });

  it('honours the limits of the search', () => {
    const reference = film('limits', 40);
    const local = asMap(shifted(reference, seconds(90)).frames);
    expect(globalOffset(asMap(reference), local, { minOffsetMs: 0, maxOffsetMs: 120_000 })?.offsetMs).toBe(90_000);
    const outside = globalOffset(asMap(reference), local, { minOffsetMs: -30_000, maxOffsetMs: 60_000 });
    expect(outside!.offsetMs).toBeLessThanOrEqual(60_000 + 50);
    expect(outside!.offsetMs).toBeGreaterThanOrEqual(-30_000 - 50);
    expect(outside!.confidence).toBeLessThan(0.1);
    expect(globalOffset(asMap(reference), local, { minOffsetMs: 10, maxOffsetMs: -10 })).toBeNull();
  });

  it('does not consider lags at which too little is shared', () => {
    const reference = film('overlap', 20);
    // A file that begins with the last 30 s of the film and goes on with something else:
    // the true lag shares less than MIN_OVERLAP_MS, so it is not a candidate.
    const ending = reference.slice(reference.length - seconds(30));
    const other = film('overlap-other', 19.5);
    const joined = new Uint8Array(ending.length + other.length);
    joined.set(ending);
    joined.set(other, ending.length);
    const found = globalOffset(asMap(reference), asMap(joined));
    expect(found!.overlapMs).toBeGreaterThanOrEqual(MIN_OVERLAP_MS);
    expect(found!.offsetMs).not.toBe(-(20 * 60_000 - 30_000));
    expect(found!.confidence).toBeLessThan(0.1);
    // A map shorter than twice the least overlap is compared over half its length instead.
    const tail = asMap(reference.slice(reference.length - seconds(40)));
    expect(globalOffset(asMap(reference), tail)?.offsetMs).toBe(-(20 * 60_000 - 40_000));
  });

  it('returns null when there is nothing to correlate', () => {
    const reference = asMap(film('nothing', 5));
    const silent = asMap(new Uint8Array(minutes(5)));
    const constant = asMap(new Uint8Array(minutes(5)).fill(1));
    const empty = asMap(new Uint8Array(0));
    expect(globalOffset(reference, silent)).toBeNull();
    expect(globalOffset(silent, reference)).toBeNull();
    expect(globalOffset(reference, constant)).toBeNull();
    expect(globalOffset(reference, empty)).toBeNull();
    expect(globalOffset(empty, empty)).toBeNull();
    expect(globalOffset([], [])).toBeNull();
  });

  it('handles tiny maps without failing', () => {
    const tiny = asMap(Uint8Array.from([0, 1, 1, 0, 0, 1, 0, 0]));
    const found = globalOffset(tiny, tiny);
    expect(found === null || Number.isFinite(found.offsetMs)).toBe(true);
    expect(() => globalOffset(asMap(Uint8Array.from([1, 0])), tiny)).not.toThrow();
  });

  it('accepts maps on another hop and frames that are not 0 or 1', () => {
    const reference = film('hop', 10);
    const coarse = new Uint8Array(reference.length / 4);
    for (let i = 0; i < coarse.length; i++) coarse[i] = reference[i * 4] ? 200 : 0;
    const found = globalOffset({ hopMs: 40, frames: coarse }, asMap(shifted(reference, 2000).frames));
    expect(Math.abs(found!.offsetMs - 20_000)).toBeLessThanOrEqual(40);
    const loud = reference.map((v) => v * 255);
    expect(globalOffset(asMap(loud), asMap(shifted(reference, 2000).frames))?.offsetMs).toBe(20_000);
  });

  it('gives the same answer every time', () => {
    const reference = film('repeat', 30);
    const local = asMap(withNoise(createRandom('repeat'), shifted(reference, 1111).frames, 0.1));
    expect(globalOffset(asMap(reference), local)).toEqual(globalOffset(asMap(reference), local));
  });
});

describe('confidenceFromPsr', () => {
  it('runs from 0 at the floor to 1 at the ceiling', () => {
    expect(confidenceFromPsr(PSR_FLOOR)).toBe(0);
    expect(confidenceFromPsr(PSR_FLOOR - 3)).toBe(0);
    expect(confidenceFromPsr(PSR_FULL)).toBe(1);
    expect(confidenceFromPsr(500)).toBe(1);
    expect(confidenceFromPsr((PSR_FLOOR + PSR_FULL) / 2)).toBeCloseTo(0.5, 12);
    expect(confidenceFromPsr(Number.NaN)).toBe(0);
  });
});
