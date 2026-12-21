import { describe, expect, it } from 'vitest';
import {
  CONFIRM_WINDOW_MS,
  CONTRADICTED_MAX_SHARE,
  JUDGE_MIN_SPEECH_MS,
  JUDGE_WINDOW_MS,
  activityToIntervals,
  alignPiecewise,
  globalOffset,
  type AlignmentSegment,
} from '../src/index';
import {
  compose,
  concat,
  createRandom,
  minutes,
  randomDialogue,
  scoreSegments,
  seconds,
  shifted,
  withInsertion,
  withNoise,
  withRemoval,
  type LocalCut,
} from './support/synth';
import { CUT_KINDS, asMap, makeCut, makeFiller, makeFilm, sharedOpening } from './support/trials';

const film = (seed: string, lengthMinutes = 40, density = 0.16) =>
  randomDialogue(createRandom(seed), { frames: minutes(lengthMinutes), density });

/** Active frames of a map. */
const activeFrames = (frames: Uint8Array) => frames.reduce((sum, frame) => sum + (frame ? 1 : 0), 0);

/** Offsets in order, `null` for a removed stretch. */
const offsets = (segments: readonly AlignmentSegment[]) => segments.map((segment) => segment.offsetMs);

/** What every result must satisfy, whatever the input. */
function expectWellFormed(segments: readonly AlignmentSegment[], referenceMs: number): void {
  expect(segments.length).toBeGreaterThan(0);
  expect(segments[0]!.refStartMs).toBe(0);
  expect(segments[segments.length - 1]!.refEndMs).toBe(referenceMs);
  let localEnd = -Infinity;
  segments.forEach((segment, i) => {
    expect(segment.refEndMs).toBeGreaterThan(segment.refStartMs);
    if (i > 0) {
      expect(segment.refStartMs).toBe(segments[i - 1]!.refEndMs);
      // Two neighbours with the same offset would be one segment.
      expect(segment.offsetMs).not.toBe(segments[i - 1]!.offsetMs);
    }
    if (segment.offsetMs === null) {
      expect(segment.matched).toBeNull();
      return;
    }
    expect(Math.abs(segment.offsetMs) % 10).toBe(0);
    if (segment.matched !== null) {
      expect(segment.matched).toBeGreaterThanOrEqual(0);
      expect(segment.matched).toBeLessThanOrEqual(1);
    }
    // The order of the film is kept: no stretch lands before the end of the one before it.
    expect(segment.refStartMs + segment.offsetMs).toBeGreaterThanOrEqual(localEnd);
    localEnd = segment.refEndMs + segment.offsetMs;
  });
}

describe('alignPiecewise', () => {
  it('gives one segment for a file that differs by an offset only', () => {
    const reference = film('single');
    const result = alignPiecewise(asMap(reference), asMap(shifted(reference, seconds(12)).frames));
    expect(result.segments).toEqual([{ refStartMs: 0, refEndMs: 40 * 60_000, offsetMs: 12_000, matched: 1 }]);
    expect(result.correlation).toBe(1);
    expect(result.matched).toBe(1);
    expect(result.comparedMs).toBe(40 * 60_000);
    expect(result.global?.offsetMs).toBe(12_000);
  });

  it('treats an intro in front of the film as an offset, whatever sounds in it', () => {
    const reference = film('intro');
    const intro = makeFiller(createRandom('intro'), 75, 75);
    const result = alignPiecewise(asMap(reference), asMap(concat(intro, reference)));
    expect(offsets(result.segments)).toEqual([75_000]);
    expect(result.matched).toBe(1);
  });

  it('finds material inserted in the middle: two segments, the second later by its length', () => {
    const reference = film('insertion');
    const at = minutes(17.5);
    const cut = withInsertion(reference, at, makeFiller(createRandom('insertion'), 48, 48));
    const result = alignPiecewise(asMap(reference), asMap(cut.frames));
    expect(offsets(result.segments)).toEqual([0, 48_000]);
    // The film goes on after the insertion at a pause: the boundary is in the pause that holds the true point.
    const boundary = result.segments[1]!.refStartMs / 10;
    expect(reference.subarray(Math.min(at, boundary), Math.max(at, boundary)).every((frame) => frame === 0)).toBe(true);
    expect(result.matched).toBe(1);
    expectWellFormed(result.segments, reference.length * 10);
  });

  it('finds a removed stretch: a segment with no offset, exactly as long as what is missing', () => {
    const reference = film('removal');
    const from = minutes(22);
    const to = from + seconds(95);
    const cut = withRemoval(reference, from, to);
    const result = alignPiecewise(asMap(reference), asMap(cut.frames));
    expect(offsets(result.segments)).toEqual([0, null, -95_000]);
    const [before, removed, after] = result.segments;
    expect(removed!.refEndMs - removed!.refStartMs).toBe(95_000);
    expect(removed!.matched).toBeNull();
    // Placed to within the pauses around the cut.
    const score = scoreSegments(reference, cut.truth, result.segments, cut.frames.length);
    expect(score.placed).toBe(score.present);
    expect(score.kept).toBe(0);
    expect(before!.matched).toBe(1);
    expect(after!.matched).toBe(1);
    expectWellFormed(result.segments, reference.length * 10);
  });

  it('places an edit inside a phrase to the frame', () => {
    const reference = film('mid-phrase');
    // A spot in the middle of a phrase, and a length after which the film is silent.
    let at = -1;
    let length = 0;
    const all = (from: number, to: number, value: number) => reference.subarray(from, to).every((f) => f === value);
    for (let x = minutes(10); x < minutes(30) && at < 0; x++) {
      if (!all(x - 80, x + 80, 1)) continue;
      for (let d = seconds(20); d < seconds(60); d += 10) {
        if (all(x + d - 60, x + d + 60, 0)) {
          at = x;
          length = d;
          break;
        }
      }
    }
    expect(at).toBeGreaterThan(0);

    const removed = alignPiecewise(asMap(reference), asMap(withRemoval(reference, at, at + length).frames));
    expect(removed.segments.map((s) => [s.refStartMs, s.refEndMs, s.offsetMs])).toEqual([
      [0, at * 10, 0],
      [at * 10, (at + length) * 10, null],
      [(at + length) * 10, reference.length * 10, -length * 10],
    ]);

    // Thirty silent seconds put into the middle of the same phrase.
    const inserted = alignPiecewise(
      asMap(reference),
      asMap(withInsertion(reference, at, new Uint8Array(seconds(30))).frames),
    );
    expect(inserted.segments.map((s) => [s.refStartMs, s.refEndMs, s.offsetMs])).toEqual([
      [0, at * 10, 0],
      [at * 10, reference.length * 10, 30_000],
    ]);
  });

  it('handles an offset, an insertion and a removal in one file', () => {
    const reference = film('all', 60);
    const cut = compose(
      compose(withRemoval(reference, minutes(40), minutes(43)), (frames) =>
        withInsertion(frames, minutes(12), makeFiller(createRandom('all'), 30, 30)),
      ),
      (frames) => shifted(frames, seconds(-20)),
    );
    const result = alignPiecewise(asMap(reference), asMap(cut.frames));
    expect(offsets(result.segments)).toEqual([-20_000, 10_000, null, -170_000]);
    const score = scoreSegments(reference, cut.truth, result.segments, cut.frames.length);
    expect(score.placed / score.present).toBeGreaterThan(0.995);
    expect(score.misplaced).toBe(0);
    expectWellFormed(result.segments, reference.length * 10);
  });

  it('finds a short opening that the global search cannot see', () => {
    // Three minutes of film, a minute of something else, then 87 minutes of film: the
    // opening is 3% of the reference and leaves no peak of its own in the correlation.
    const reference = film('opening', 90);
    const cut = withInsertion(reference, minutes(3), makeFiller(createRandom('opening'), 60, 60));
    const global = globalOffset(asMap(reference), asMap(cut.frames))!;
    expect(global.offsetMs).toBe(60_000);
    expect(global.candidates.some((candidate) => candidate.offsetMs === 0)).toBe(false);
    const result = alignPiecewise(asMap(reference), asMap(cut.frames), { global });
    expect(offsets(result.segments)).toEqual([0, 60_000]);
    const score = scoreSegments(reference, cut.truth, result.segments, cut.frames.length);
    expect(score.placed / score.present).toBeGreaterThan(0.995);
  });

  it('finds a short ending after a cut near the end', () => {
    const reference = film('ending', 90);
    const cut = withRemoval(reference, minutes(85), minutes(86.5));
    const result = alignPiecewise(asMap(reference), asMap(cut.frames));
    expect(offsets(result.segments)).toEqual([0, null, -90_000]);
  });

  it('survives one frame in ten being wrong', () => {
    const reference = film('noisy', 70, 0.1);
    const cut = withRemoval(reference, minutes(30), minutes(32));
    const local = withNoise(createRandom('noisy'), cut.frames, 0.1);
    const result = alignPiecewise(asMap(reference), asMap(local));
    expect(offsets(result.segments)).toEqual([0, null, -120_000]);
    const score = scoreSegments(reference, cut.truth, result.segments, local.length);
    expect(score.placed / score.present).toBeGreaterThan(0.99);
    // Nine frames in ten of the speech are still found where they belong.
    expect(result.matched).toBeGreaterThan(0.87);
    expect(result.matched).toBeLessThan(0.93);
  });

  it('keeps the last offset for what lies beyond the analysed audio', () => {
    const reference = film('beyond', 60);
    const whole = shifted(reference, seconds(30)).frames;
    const result = alignPiecewise(asMap(reference), asMap(whole.subarray(0, minutes(10))));
    expect(offsets(result.segments)).toEqual([30_000]);
    expect(result.segments[0]!.refEndMs).toBe(60 * 60_000);
    expect(result.comparedMs).toBe(10 * 60_000 - 30_000);
    expect(result.comparedSpeechMs).toBeGreaterThan(20_000);
    expect(result.comparedSpeechMs).toBeLessThan(result.comparedMs);
  });

  it('measures the fit outside its strongest 90 s: all of it, less those 90 s, when everything fits', () => {
    const reference = film('confirming', 60);
    const whole = shifted(reference, seconds(30)).frames;
    const result = alignPiecewise(asMap(reference), asMap(whole.subarray(0, minutes(10))));
    const { confirming } = result;
    expect(confirming.comparedMs).toBe(result.comparedMs - CONFIRM_WINDOW_MS);
    expect(confirming.correlation).toBe(1);
    expect(confirming.matchedSpeechMs).toBe(confirming.referenceSpeechMs);
    expect(confirming.localSpeechMs).toBe(confirming.referenceSpeechMs);
    // What was set aside is the 90 s with the most speech in them.
    const window = CONFIRM_WINDOW_MS / 10;
    let inWindow = activeFrames(reference.subarray(0, window));
    let busiest = inWindow;
    for (let at = 1; at + window <= minutes(10) - seconds(30); at++) {
      inWindow += reference[at + window - 1]! - reference[at - 1]!;
      busiest = Math.max(busiest, inWindow);
    }
    expect(confirming.referenceSpeechMs).toBe(result.comparedSpeechMs - busiest * 10);
    expect(result.judgedMinutes).toBeGreaterThanOrEqual(5);
    expect(result.contradictedMinutes).toBe(0);
  });

  /** Frame at which a minute of local audio starts, and the speech of a map in a minute, ms. */
  const minuteStart = (minute: number) => minute * (JUDGE_WINDOW_MS / 10);
  const speechIn = (frames: Uint8Array, minute: number) =>
    activeFrames(frames.subarray(minuteStart(minute), minuteStart(minute + 1))) * 10;
  const busiestMinute = (frames: Uint8Array) => {
    let busiest = 5;
    for (let minute = 5; minute < 25; minute++)
      if (speechIn(frames, minute) > speechIn(frames, busiest)) busiest = minute;
    expect(speechIn(frames, busiest)).toBeGreaterThanOrEqual(JUDGE_MIN_SPEECH_MS);
    return busiest;
  };

  it('judges the fit minute by minute of local audio: where the reference speaks and the file does not', () => {
    const reference = film('minutes', 30);
    const busiest = busiestMinute(reference);
    // The file is silent for that minute, and otherwise the film itself.
    const local = reference.slice();
    local.fill(0, minuteStart(busiest), minuteStart(busiest + 1));
    const result = alignPiecewise(asMap(reference), asMap(local));
    expect(offsets(result.segments)).toEqual([0]);
    let judged = 0;
    for (let minute = 0; minute < 30; minute++) if (speechIn(reference, minute) >= JUDGE_MIN_SPEECH_MS) judged++;
    expect(result.judgedMinutes).toBe(judged);
    expect(result.contradictedMinutes).toBe(1);
  });

  it('judges it from the side of the file too: speech where the reference is silent, but not stray frames', () => {
    const film30 = film('minutes', 30);
    const busiest = busiestMinute(film30);
    // The reference is silent for that minute; the file has the film's speech there.
    const reference = film30.slice();
    reference.fill(0, minuteStart(busiest), minuteStart(busiest + 1));
    const result = alignPiecewise(asMap(reference), asMap(film30));
    expect(offsets(result.segments)).toEqual([0]);
    expect(result.contradictedMinutes).toBe(1);
    // Single frames scattered over that minute are not speech, however many: the detector never makes them.
    const scattered = reference.slice();
    for (let at = minuteStart(busiest); at < minuteStart(busiest + 1); at += 7) scattered[at] = 1;
    const quiet = alignPiecewise(asMap(reference), asMap(scattered));
    expect(offsets(quiet.segments)).toEqual([0]);
    expect(quiet.contradictedMinutes).toBe(0);
  });

  it('sees a different film behind a shared opening: nothing fits outside it, and the rest contradicts it', () => {
    const { reference, local } = sharedOpening('ident-filler-0', 60);
    const result = alignPiecewise(asMap(reference), asMap(local.subarray(0, minutes(5))));
    // Over the whole excerpt, the opening makes it look like a fit.
    expect(result.global!.offsetMs).toBe(0);
    expect(result.correlation).toBeGreaterThan(0.4);
    expect(result.confirming.correlation).toBeLessThan(0.1);
    expect(result.confirming.matchedSpeechMs).toBeLessThan(0.1 * result.confirming.referenceSpeechMs);
    expect(result.contradictedMinutes).toBeGreaterThan(CONTRADICTED_MAX_SHARE * result.judgedMinutes);
  });

  it('does not look for a cut that the analysed audio has not reached', () => {
    const reference = film('unreached', 60);
    const cut = withRemoval(reference, minutes(30), minutes(31));
    const result = alignPiecewise(asMap(reference), asMap(cut.frames.subarray(0, minutes(15))));
    expect(offsets(result.segments)).toEqual([0]);
  });

  it('takes intervals, and a global result computed before', () => {
    const reference = film('forms');
    const cut = withRemoval(reference, minutes(10), minutes(11));
    const fromMaps = alignPiecewise(asMap(reference), asMap(cut.frames));
    const options = { referenceDurationMs: reference.length * 10, localDurationMs: cut.frames.length * 10 };
    const fromIntervals = alignPiecewise(
      activityToIntervals(asMap(reference)),
      activityToIntervals(asMap(cut.frames)),
      options,
    );
    expect(fromIntervals).toEqual(fromMaps);
    const global = globalOffset(asMap(reference), asMap(cut.frames));
    expect(alignPiecewise(asMap(reference), asMap(cut.frames), { global })).toEqual(fromMaps);
  });

  it('never splits when splitting is made too dear, and the default penalty keeps noise from splitting', () => {
    const reference = film('penalty');
    const cut = withRemoval(reference, minutes(20), minutes(21));
    const dear = alignPiecewise(asMap(reference), asMap(cut.frames), { splitPenaltyMs: 1e9 });
    expect(dear.segments.length).toBe(1);
    // With nothing to pay, the same cut is still found; a clean file still gives one segment.
    const free = alignPiecewise(asMap(reference), asMap(cut.frames), { splitPenaltyMs: 0 });
    expect(offsets(free.segments)).toContain(-60_000);
    const noisy = withNoise(createRandom('penalty'), shifted(reference, 500).frames, 0.1);
    expect(offsets(alignPiecewise(asMap(reference), asMap(noisy)).segments)).toEqual([5000]);
  });

  it('gives no segments when there is nothing to correlate', () => {
    const reference = asMap(film('nothing', 5));
    const silent = asMap(new Uint8Array(minutes(5)));
    for (const result of [
      alignPiecewise(reference, silent),
      alignPiecewise(silent, reference),
      alignPiecewise([], []),
      alignPiecewise(reference, reference, { global: null }),
    ]) {
      expect(result.segments).toEqual([]);
      expect(result.global).toBeNull();
      expect(result.matched).toBe(0);
      expect(result.comparedMs).toBe(0);
      expect(result.confirming.comparedMs).toBe(0);
      expect(result.judgedMinutes).toBe(0);
    }
  });

  it('still answers for another film: one unconvincing segment', () => {
    const random = createRandom('other');
    const result = alignPiecewise(asMap(makeFilm(random)), asMap(makeFilm(random)));
    expect(result.global!.confidence).toBe(0);
    expect(result.correlation).toBeLessThan(0.3);
    expectWellFormed(result.segments, result.segments[result.segments.length - 1]!.refEndMs);
  });

  it('is well formed and places the film for every kind of cut (property)', () => {
    const random = createRandom('property');
    for (let trial = 0; trial < 12; trial++) {
      const reference = randomDialogue(random, {
        frames: minutes(random.int(25, 70)),
        density: random.range(0.08, 0.25),
      });
      const kind = CUT_KINDS[trial % CUT_KINDS.length]!;
      const cut: LocalCut = makeCut(random, reference, kind);
      const local = random.chance(0.5) ? withNoise(random, cut.frames, 0.1) : cut.frames;
      const result = alignPiecewise(asMap(reference), asMap(local));
      expectWellFormed(result.segments, reference.length * 10);
      const score = scoreSegments(reference, cut.truth, result.segments, local.length);
      expect(score.placed / score.present).toBeGreaterThan(0.98);
      expect(score.misplaced / score.present).toBeLessThan(0.01);
    }
  });

  it('gives the same answer every time', () => {
    const reference = film('repeat');
    const local = asMap(withNoise(createRandom('repeat'), withRemoval(reference, 50_000, 58_000).frames, 0.1));
    expect(alignPiecewise(asMap(reference), local)).toEqual(alignPiecewise(asMap(reference), local));
  });
});
