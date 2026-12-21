import { ACTIVITY_HOP_MS, align, type ActivityMap, type Alignment } from '../../src/index';
import { now } from './env';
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
  type Random,
  type Score,
} from './synth';

/*
 * The films and cuts of the task: dialogue at 8-25% density over 60-180
 * minutes, offsets from -30 s to +120 s, an inserted intro, a removed
 * stretch. Shared by the scenario tests and the README report.
 */

export const asMap = (frames: Uint8Array): ActivityMap => ({ hopMs: ACTIVITY_HOP_MS, frames });

/** A film: 60 to 180 minutes, 8 to 25 percent dialogue. */
export function makeFilm(random: Random): Uint8Array {
  return randomDialogue(random, { frames: minutes(random.int(60, 180)), density: random.range(0.08, 0.25) });
}

/** Something that is not the film: a distributor's opening, a recap, an advert. With sound of its own. */
export function makeFiller(random: Random, minSeconds: number, maxSeconds: number): Uint8Array {
  return randomDialogue(random, {
    frames: seconds(random.int(minSeconds, maxSeconds)),
    density: random.range(0.05, 0.4),
  });
}

export type CutKind = 'offset' | 'intro' | 'insertion' | 'removal' | 'removal+offset' | 'insertion+removal';

export const CUT_KINDS: readonly CutKind[] = [
  'offset',
  'intro',
  'insertion',
  'removal',
  'removal+offset',
  'insertion+removal',
];

export function makeCut(random: Random, film: Uint8Array, kind: CutKind): LocalCut {
  const somewhere = (from: number, to: number) =>
    random.int(Math.floor(film.length * from), Math.floor(film.length * to));
  const offset = () => random.int(seconds(-30), seconds(120));
  const removal = (frames: Uint8Array, at: number) =>
    withRemoval(frames, at, Math.min(frames.length, at + seconds(random.int(10, 300))));
  switch (kind) {
    case 'offset':
      // Silence in front, or the start missing.
      return shifted(film, offset());
    case 'intro': {
      // Material of its own in front of the film.
      const intro = makeFiller(random, 5, 120);
      return shifted(film, intro.length, intro);
    }
    case 'insertion':
      return withInsertion(film, somewhere(0.05, 0.9), makeFiller(random, 10, 180));
    case 'removal':
      return removal(film, somewhere(0.05, 0.9));
    case 'removal+offset':
      return compose(removal(film, somewhere(0.05, 0.9)), (frames) => shifted(frames, offset()));
    case 'insertion+removal': {
      const insertAt = somewhere(0.05, 0.4);
      return compose(removal(film, somewhere(0.5, 0.9)), (frames) =>
        withInsertion(frames, insertAt, makeFiller(random, 10, 180)),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Different films made to look alike: the two set-ups of the review
// ---------------------------------------------------------------------------

/**
 * Two unrelated films of sparse dialogue, 100 minutes each: the case where a
 * few phrases fit somewhere by chance. `local` is the second film.
 */
export function sparseStrangers(seed: string, density: number): { reference: Uint8Array; local: Uint8Array } {
  const random = createRandom(seed);
  const reference = randomDialogue(random, { frames: minutes(100), density });
  const local = randomDialogue(random, { frames: minutes(100), density });
  return { reference, local };
}

/**
 * Two different films that open with the same material (a distributor's
 * ident) of `openingSeconds`: the reference is one of them, `local` the other.
 */
export function sharedOpening(seed: string, openingSeconds: number): { reference: Uint8Array; local: Uint8Array } {
  const random = createRandom(seed);
  const opening = makeFiller(random, openingSeconds, openingSeconds);
  return { reference: concat(opening, makeFilm(random)), local: concat(opening, makeFilm(random)) };
}

/**
 * The client loop of the README: align once a minute of decoded audio from
 * `fromMinutes` to `toMinutes` (or the end of the file), and stop at the
 * first 'apply'. That result and its minute, or `null` when nothing was applied.
 */
export function firstApply(
  reference: Uint8Array,
  local: Uint8Array,
  fromMinutes: number,
  toMinutes: number,
): { minute: number; result: Alignment } | null {
  for (let minute = fromMinutes; minute <= toMinutes; minute++) {
    const excerpt = local.subarray(0, minutes(minute));
    const result = align(asMap(reference), asMap(excerpt));
    if (result.decision.action === 'apply') return { minute, result };
    if (excerpt.length < minutes(minute)) break;
  }
  return null;
}

/** How much of the film (frames) lies inside the first `localFrames` of a cut. */
export function filmInside(cut: LocalCut, localFrames: number): number {
  let inside = 0;
  for (const segment of cut.truth) {
    if (segment.lag === null) continue;
    const from = Math.max(0, segment.from + segment.lag);
    const to = Math.min(localFrames, segment.to + segment.lag);
    if (to > from) inside += to - from;
  }
  return inside;
}

// ---------------------------------------------------------------------------
// One trial, measured
// ---------------------------------------------------------------------------

export interface TrialOptions {
  /** A cut of the film, or `'wrong'` for a different film altogether. */
  readonly kind: CutKind | 'wrong';
  /** Only this many minutes from the start of the local file are analysed; 0: all of it. */
  readonly firstMinutes?: number;
  /** Share of local frames flipped at random. */
  readonly noise?: number;
}

export interface TrialResult {
  readonly result: Alignment;
  readonly score: Score;
  /** Share of the film's speech inside the analysed audio that was put in its place (within 50 ms). 1 when there is none. */
  readonly placed: number;
  /** The offset of the first stretch of the film that is in the file, ms: what a single-offset answer should be. */
  readonly trueOffsetMs: number | null;
  /** Minutes of the film inside the analysed audio. */
  readonly filmMinutes: number;
  /** Time `align` took, ms. */
  readonly elapsedMs: number;
  readonly referenceMinutes: number;
}

/** Builds a film and a local file from the seed, aligns them, and compares with the truth. */
export function runTrial(seed: string, options: TrialOptions): TrialResult {
  const random = createRandom(seed);
  const film = makeFilm(random);
  const cut: LocalCut =
    options.kind === 'wrong'
      ? { frames: makeFilm(random), truth: [{ from: 0, to: film.length, lag: null }] }
      : makeCut(random, film, options.kind);
  let local = options.firstMinutes ? cut.frames.subarray(0, minutes(options.firstMinutes)) : cut.frames;
  if (options.noise) local = withNoise(random, local, options.noise);

  const started = now();
  const result = align(asMap(film), asMap(local));
  const elapsedMs = now() - started;

  const score = scoreSegments(film, cut.truth, result.segments, local.length);
  const first = cut.truth.find((segment) => segment.lag !== null);
  return {
    result,
    score,
    placed: score.present > 0 ? score.placed / score.present : 1,
    trueOffsetMs: first && first.lag !== null ? first.lag * ACTIVITY_HOP_MS : null,
    filmMinutes: filmInside(cut, local.length) / minutes(1),
    elapsedMs,
    referenceMinutes: film.length / minutes(1),
  };
}
