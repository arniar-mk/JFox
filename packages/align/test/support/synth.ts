/*
 * Synthetic material for the tests: a seeded random generator, dialogue maps
 * that look like a film's (scenes that talk and scenes that do not), the
 * ways a second cut differs from the first, and speech-like audio for the
 * detector. Nothing here is recorded from anywhere.
 */

export interface Random {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform in [low, high). */
  range(low: number, high: number): number;
  /** Uniform integer in [low, high]. */
  int(low: number, high: number): number;
  chance(probability: number): boolean;
  /** Exponential with the given mean. */
  exponential(mean: number): number;
  /** Standard normal. */
  normal(): number;
  pick<T>(items: readonly T[]): T;
  /** An independent generator derived from this one. */
  fork(): Random;
}

/** sfc32, seeded through a splitmix-style mixer. The same seed gives the same sequence everywhere. */
export function createRandom(seed: number | string): Random {
  let h = 0x9e3779b9;
  const text = String(seed);
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x85ebca6b);
    h = (h << 13) | (h >>> 19);
  }
  const mix = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  let a = mix();
  let b = mix();
  let c = mix();
  let d = mix();
  const uint = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 12; i++) uint();
  const next = () => uint() / 4294967296;
  const random: Random = {
    next,
    range: (low, high) => low + (high - low) * next(),
    int: (low, high) => low + Math.floor((high - low + 1) * next()),
    chance: (probability) => next() < probability,
    exponential: (mean) => -mean * Math.log(1 - next()),
    normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()),
    pick: (items) => items[Math.floor(items.length * next())]!,
    fork: () => createRandom(`${uint()}:${uint()}`),
  };
  return random;
}

/** Frames per second of a map. */
export const FPS = 100;
export const seconds = (s: number) => Math.round(s * FPS);
export const minutes = (m: number) => Math.round(m * 60 * FPS);

export interface DialogueOptions {
  /** Length in frames. */
  readonly frames: number;
  /** Share of active frames to aim for, 0..1. */
  readonly density: number;
}

function drawDialogue(random: Random, frames: number, density: number): Uint8Array {
  const map = new Uint8Array(frames);
  let t = 0;
  while (t < frames) {
    // A scene: its own share of talk, sometimes none at all.
    const sceneEnd = Math.min(frames, t + seconds(random.range(30, 240)));
    const sceneDensity = Math.min(0.6, Math.max(0.01, density * Math.exp(0.7 * random.normal())));
    const meanSpeech = seconds(random.range(1.2, 2.6));
    const meanGap = (meanSpeech * (1 - sceneDensity)) / sceneDensity;
    while (t < sceneEnd) {
      t += seconds(0.2) + Math.round(random.exponential(meanGap));
      if (t >= sceneEnd) break;
      const length = Math.min(seconds(9), seconds(0.4) + Math.round(random.exponential(meanSpeech - seconds(0.4))));
      map.fill(1, t, Math.min(sceneEnd, t + length));
      t += length;
    }
    t = sceneEnd;
  }
  return map;
}

export function density(map: Uint8Array): number {
  let active = 0;
  for (let i = 0; i < map.length; i++) if (map[i]) active++;
  return map.length > 0 ? active / map.length : 0;
}

/** A film's worth of dialogue whose realised density is within a tenth of the one asked for. */
export function randomDialogue(random: Random, options: DialogueOptions): Uint8Array {
  let aim = options.density;
  let map = drawDialogue(random, options.frames, aim);
  for (let attempt = 0; attempt < 12; attempt++) {
    const got = density(map);
    if (got > 0 && Math.abs(got - options.density) <= options.density * 0.1) break;
    aim = Math.min(0.9, Math.max(0.005, got > 0 ? (aim * options.density) / got : aim * 2));
    map = drawDialogue(random, options.frames, aim);
  }
  return map;
}

/** What a reference frame became in the local cut. */
export interface TruthSegment {
  /** Reference frames `[from, to)`. */
  readonly from: number;
  readonly to: number;
  /** Local frame = reference frame + lag; `null`: not in the local cut. */
  readonly lag: number | null;
}

export interface LocalCut {
  readonly frames: Uint8Array;
  readonly truth: readonly TruthSegment[];
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The same film, starting `lag` frames later (positive: other material in front) or earlier (negative: its start is missing). */
export function shifted(reference: Uint8Array, lag: number, leadIn?: Uint8Array): LocalCut {
  if (lag >= 0) {
    const front = leadIn ?? new Uint8Array(lag);
    return {
      frames: concat(front.subarray(0, lag), reference),
      truth: [{ from: 0, to: reference.length, lag }],
    };
  }
  return {
    frames: reference.slice(-lag),
    truth: [
      { from: 0, to: -lag, lag: null },
      { from: -lag, to: reference.length, lag },
    ],
  };
}

/** Other material put into the film at reference frame `at`. */
export function withInsertion(reference: Uint8Array, at: number, inserted: Uint8Array): LocalCut {
  return {
    frames: concat(reference.subarray(0, at), inserted, reference.subarray(at)),
    truth: [
      { from: 0, to: at, lag: 0 },
      { from: at, to: reference.length, lag: inserted.length },
    ],
  };
}

/** Reference frames `[from, to)` cut out. */
export function withRemoval(reference: Uint8Array, from: number, to: number): LocalCut {
  return {
    frames: concat(reference.subarray(0, from), reference.subarray(to)),
    truth: [
      { from: 0, to: from, lag: 0 },
      { from, to, lag: null },
      { from: to, to: reference.length, lag: -(to - from) },
    ],
  };
}

/** Applies a further cut on top of one: for a file that is both shifted and edited. */
export function compose(first: LocalCut, second: (frames: Uint8Array) => LocalCut): LocalCut {
  const next = second(first.frames);
  const truth: TruthSegment[] = [];
  for (const a of first.truth) {
    if (a.lag === null) {
      truth.push(a);
      continue;
    }
    // Where this stretch sits in the intermediate cut, split by what the second cut did there.
    for (const b of next.truth) {
      const from = Math.max(a.from + a.lag, b.from);
      const to = Math.min(a.to + a.lag, b.to);
      if (to <= from) continue;
      truth.push({ from: from - a.lag, to: to - a.lag, lag: b.lag === null ? null : a.lag + b.lag });
    }
  }
  truth.sort((x, y) => x.from - y.from);
  return { frames: next.frames, truth };
}

/** Every frame flips with the given probability: a detector that errs at random. */
export function withNoise(random: Random, map: Uint8Array, probability: number): Uint8Array {
  const out = map.slice();
  for (let i = 0; i < out.length; i++) if (random.next() < probability) out[i] = out[i] ? 0 : 1;
  return out;
}

/** The true lag at a reference frame, `null` where it is missing, `undefined` outside the film. */
export function lagAt(truth: readonly TruthSegment[], frame: number): number | null | undefined {
  for (const segment of truth) if (frame >= segment.from && frame < segment.to) return segment.lag;
  return undefined;
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export interface VoiceOptions {
  /** Peak amplitude of the voice, 0..1. Default 0.12. */
  readonly level?: number;
  /** Amplitude of the steady background noise. Default 0.002. */
  readonly noise?: number;
}

/**
 * Something speech-like: over a quiet noise floor, a pitched buzz with a few
 * formant bumps and syllable rhythm wherever `intervals` (ms) say so. The
 * voices depend on the seed only, so the same seed gives the same sound at
 * every sample rate (the background noise differs).
 */
export function synthVoice(
  seed: string,
  sampleRate: number,
  durationMs: number,
  intervals: ReadonlyArray<readonly [number, number]>,
  options: VoiceOptions = {},
): Float32Array {
  const voices = createRandom(`${seed}:voices`);
  const background = createRandom(`${seed}:background`);
  const total = Math.round((durationMs / 1000) * sampleRate);
  const out = new Float32Array(total);
  const noise = options.noise ?? 0.002;
  if (noise > 0) for (let i = 0; i < total; i++) out[i] = noise * (background.next() * 2 - 1) * 1.7320508;
  const level = options.level ?? 0.12;
  for (const [startMs, endMs] of intervals) {
    const start = Math.round((startMs / 1000) * sampleRate);
    const end = Math.min(total, Math.round((endMs / 1000) * sampleRate));
    const pitch = voices.range(95, 230);
    const formants = [voices.range(400, 800), voices.range(1000, 1800), voices.range(2200, 2900)];
    const syllable = voices.range(3.5, 5.5);
    const harmonics: Array<{ step: number; gain: number }> = [];
    let gainSum = 0;
    for (let h = 1; h * pitch < 3400; h++) {
      const f = h * pitch;
      let gain = 0.02;
      for (const centre of formants) gain += Math.exp(-(((f - centre) / 160) ** 2));
      harmonics.push({ step: (2 * Math.PI * f) / sampleRate, gain });
      gainSum += gain;
    }
    const ramp = Math.round(0.012 * sampleRate);
    for (let i = start; i < end; i++) {
      const n = i - start;
      let value = 0;
      for (const harmonic of harmonics) value += harmonic.gain * Math.sin(harmonic.step * n);
      const edge = Math.min(1, n / ramp, (end - 1 - i) / ramp);
      const rhythm = 0.75 + 0.25 * Math.sin((2 * Math.PI * syllable * n) / sampleRate);
      out[i] = out[i]! + (level * edge * rhythm * value) / gainSum;
    }
  }
  return out;
}

/**
 * A buzz made with whole-number arithmetic only (a sawtooth, and noise from
 * the generator), so that its samples are the same bits on every engine:
 * the input of the detector's golden test.
 */
export function synthBuzz(
  seed: string,
  sampleRate: number,
  durationMs: number,
  intervals: ReadonlyArray<readonly [number, number]>,
): Float32Array {
  const random = createRandom(seed);
  const total = Math.round((durationMs / 1000) * sampleRate);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) out[i] = (random.next() * 2 - 1) / 256;
  for (const [startMs, endMs] of intervals) {
    const start = Math.round((startMs / 1000) * sampleRate);
    const end = Math.min(total, Math.round((endMs / 1000) * sampleRate));
    // 250 to 440 Hz: harmonics far enough apart for the detector's 62.5 Hz bins.
    const period = random.int(Math.floor(sampleRate / 440), Math.floor(sampleRate / 250));
    for (let i = start; i < end; i++) out[i] = out[i]! + (((i - start) % period) / period - 0.5) / 4;
  }
  return out;
}

/** White noise in a burst: loud, and not speech. */
export function addNoiseBurst(
  random: Random,
  samples: Float32Array,
  sampleRate: number,
  startMs: number,
  endMs: number,
  level: number,
): void {
  const start = Math.round((startMs / 1000) * sampleRate);
  const end = Math.min(samples.length, Math.round((endMs / 1000) * sampleRate));
  for (let i = start; i < end; i++) samples[i] = samples[i]! + level * (random.next() * 2 - 1);
}

// ---------------------------------------------------------------------------
// Harder kinds of disagreement, and scoring
// ---------------------------------------------------------------------------

/**
 * A second detector's opinion of the same sound: every edge moves by up to
 * `edgeFrames`, a share of the phrases is missed and as many are invented.
 */
export function withJitter(
  random: Random,
  map: Uint8Array,
  options: { readonly edgeFrames: number; readonly missed: number; readonly invented: number },
): Uint8Array {
  const out = new Uint8Array(map.length);
  let phrases = 0;
  let start = -1;
  for (let i = 0; i <= map.length; i++) {
    const active = i < map.length && map[i];
    if (active && start < 0) start = i;
    if (!active && start >= 0) {
      phrases++;
      if (!random.chance(options.missed)) {
        const from = start + random.int(-options.edgeFrames, options.edgeFrames);
        const to = i + random.int(-options.edgeFrames, options.edgeFrames);
        if (to > from) out.fill(1, Math.max(0, from), Math.min(map.length, to));
      }
      start = -1;
    }
  }
  const invented = Math.round(phrases * options.invented);
  for (let i = 0; i < invented && map.length > seconds(4); i++) {
    const from = random.int(0, map.length - seconds(4));
    out.fill(1, from, from + random.int(seconds(0.3), seconds(2.5)));
  }
  return out;
}

/** The same film played at another speed: `factor` above 1 is slower (longer). */
export function stretched(map: Uint8Array, factor: number): Uint8Array {
  const out = new Uint8Array(Math.floor(map.length * factor));
  for (let i = 0; i < out.length; i++) out[i] = map[Math.min(map.length - 1, Math.floor(i / factor))]!;
  return out;
}

export interface SegmentLike {
  readonly refStartMs: number;
  readonly refEndMs: number;
  readonly offsetMs: number | null;
}

export interface Score {
  /** Active reference frames that are in the analysed local audio. */
  readonly present: number;
  /** Of those: placed within the tolerance of where they truly are. */
  readonly placed: number;
  /** Of those: placed somewhere else. */
  readonly misplaced: number;
  /** Of those: declared missing. */
  readonly lost: number;
  /** Active reference frames that were cut out of the local file. */
  readonly removed: number;
  /** Of those: still given a place inside the analysed audio. */
  readonly kept: number;
}

/** Compares an alignment with the truth, frame by frame, over the reference's active frames. */
export function scoreSegments(
  reference: Uint8Array,
  truth: readonly TruthSegment[],
  segments: readonly SegmentLike[],
  localFrames: number,
  toleranceFrames = 5,
): Score {
  let present = 0;
  let placed = 0;
  let misplaced = 0;
  let lost = 0;
  let removed = 0;
  let kept = 0;
  let s = 0;
  let t = 0;
  for (let frame = 0; frame < reference.length; frame++) {
    if (!reference[frame]) continue;
    while (t < truth.length - 1 && frame >= truth[t]!.to) t++;
    while (s < segments.length - 1 && frame * 10 >= segments[s]!.refEndMs) s++;
    const trueLag = truth[t]!.lag;
    const offsetMs = segments.length > 0 ? segments[s]!.offsetMs : null;
    const lag = offsetMs === null ? null : offsetMs / 10;
    if (trueLag !== null && frame + trueLag >= 0 && frame + trueLag < localFrames) {
      present++;
      if (lag === null) lost++;
      else if (Math.abs(lag - trueLag) <= toleranceFrames) placed++;
      else misplaced++;
    } else if (trueLag === null) {
      removed++;
      if (lag !== null && frame + lag >= 0 && frame + lag < localFrames) kept++;
    }
  }
  return { present, placed, misplaced, lost, removed, kept };
}
