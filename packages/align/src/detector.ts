import { cosSinTurns, log2 } from './dmath';
import { createFftPlan, fft } from './fft';
import { ACTIVITY_HOP_MS, type ActivityMap } from './types';

/*
 * The activity detector. It does not try to tell speech from everything
 * else; it marks, every 10 ms, sound in the speech band that stands out from
 * its surroundings and is not noise-like. That is enough: the publisher runs
 * the same rule over the reference audio, and two runs over the same sound
 * agree, whatever the sound is.
 *
 * Per frame: the samples are averaged down to about 8 kHz, a 16 ms Hann
 * window goes through a 128-point FFT, and two numbers are kept: the level
 * of the 300-3000 Hz band and its spectral flatness (geometric over
 * arithmetic mean of the power spectrum; 1 for noise, near 0 for a tone).
 *
 * Per decision: a frame is active when its level is `ACTIVITY_MARGIN_DB`
 * above the local floor (the 10th percentile of the level within
 * `ACTIVITY_CONTEXT_MS` on either side), above `ACTIVITY_GATE_DBFS`, and
 * its flatness is at most `ACTIVITY_FLATNESS_MAX`. Short gaps are then
 * closed and short runs dropped.
 *
 * Nothing depends on what lies further away than the context, so a cut or
 * an insertion changes the map only next to the edit, and the map of the
 * first minutes of a file is the beginning of the map of the whole file.
 */

/** Stored with a reference map: maps of different detector versions must not be compared. */
export const ACTIVITY_DETECTOR_VERSION = 1;
/** Lowest sample rate the detector accepts, Hz. */
export const ACTIVITY_MIN_SAMPLE_RATE = 8000;
/**
 * The rate the analysis runs at, Hz: samples are averaged in groups of
 * `ceil(sampleRate / 8000)`. Exactly this for 8, 16, 24, 32, 48 and 96 kHz;
 * 7350 Hz for 22.05 and 44.1 kHz. Feed 16 kHz mono when there is a choice.
 */
export const ACTIVITY_INTERNAL_RATE = 8000;
/** Analysis window, ms. */
export const ACTIVITY_WINDOW_MS = 16;
/** The band whose level and flatness are measured, Hz. */
export const ACTIVITY_BAND_HZ: readonly [low: number, high: number] = [300, 3000];
/** A frame must be this far above the local floor, dB. */
export const ACTIVITY_MARGIN_DB = 9;
/** A frame below this level is never active, dB relative to full scale. */
export const ACTIVITY_GATE_DBFS = -60;
/** Largest spectral flatness (0..1) of an active frame. White noise measures about 0.56. */
export const ACTIVITY_FLATNESS_MAX = 0.35;
/** The local floor is this percentile of the level around a frame. */
export const ACTIVITY_FLOOR_PERCENTILE = 0.1;
/** How far the floor looks to either side of a frame, ms. */
export const ACTIVITY_CONTEXT_MS = 10_000;
/** Single stray frames up to this long are dropped before gaps are closed, ms. */
export const ACTIVITY_BLIP_MS = 10;
/** Pauses up to this long inside activity are closed, ms. */
export const ACTIVITY_FILL_GAP_MS = 200;
/** Activity shorter than this is dropped, ms. */
export const ACTIVITY_MIN_RUN_MS = 100;

const FFT_SIZE = 128;
/** log2 units per decibel of power: 10·log10(x) = (10 / log2(10))·log2(x). */
const LOG2_PER_DB = 0.33219280948873623;
const LEVEL_MIN = -40;
const LEVEL_MAX = 4;
/** Histogram cells per log2 unit: 0.05 units, about 0.15 dB. */
const LEVEL_CELLS = 20;
const LEVEL_BINS = (LEVEL_MAX - LEVEL_MIN) * LEVEL_CELLS;
const POWER_FLOOR = 1e-12;
const BIN_FLOOR = 1e-30;

export interface ActivityDetector {
  /** The rate given at creation, Hz. */
  readonly sampleRate: number;
  /** Frames analysed so far. */
  readonly frameCount: number;
  /** Feeds the next samples: mono, -1..1, in chunks of any size. Non-finite samples read as silence. */
  push(samples: Float32Array): void;
  /**
   * The map of everything fed so far. Call it as often as needed; more audio
   * may still change the last `ACTIVITY_CONTEXT_MS` of it (and a little more
   * through gap closing), never what lies before.
   */
  snapshot(): ActivityMap;
}

/**
 * A detector for audio that arrives in pieces, so that hours of samples
 * never sit in memory at once. Splitting the same samples into different
 * chunks gives the same map, bit for bit.
 */
export function createActivityDetector(sampleRate: number): ActivityDetector {
  const rate = Number.isFinite(sampleRate) ? Math.max(ACTIVITY_MIN_SAMPLE_RATE, sampleRate) : ACTIVITY_MIN_SAMPLE_RATE;
  const decimation = Math.max(1, Math.ceil(rate / ACTIVITY_INTERNAL_RATE));
  const internalRate = rate / decimation;
  const windowLength = Math.min(FFT_SIZE, Math.max(8, Math.round((ACTIVITY_WINDOW_MS / 1000) * internalRate)));
  /** Samples of the internal rate per frame; not always whole. */
  const hop = (internalRate * ACTIVITY_HOP_MS) / 1000;

  const window = new Float64Array(windowLength);
  let windowEnergy = 0;
  const pair = new Float64Array(2);
  for (let n = 0; n < windowLength; n++) {
    cosSinTurns(n / windowLength, pair);
    window[n] = 0.5 - 0.5 * pair[0]!;
    windowEnergy += window[n]! * window[n]!;
  }
  const binHz = internalRate / FFT_SIZE;
  const lowBin = Math.max(1, Math.ceil(ACTIVITY_BAND_HZ[0] / binHz));
  const highBin = Math.min(FFT_SIZE / 2 - 1, Math.floor(Math.min(ACTIVITY_BAND_HZ[1], 0.45 * internalRate) / binHz));
  const bandBins = highBin - lowBin + 1;
  const powerScale = 2 / (FFT_SIZE * windowEnergy);

  const plan = createFftPlan(FFT_SIZE);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);

  // Averaging down.
  let groupSum = 0;
  let groupCount = 0;
  // Samples at the internal rate that a coming frame still needs.
  // The hop is at most 80 samples and the window at most 128: far below the buffer.
  const buffer = new Float64Array(4096);
  let buffered = 0;
  /** Index, in the internal stream, of `buffer[0]`. */
  let bufferStart = 0;
  let frameCount = 0;
  let nextFrameStart = 0;

  let levels = new Float32Array(1024);
  let flatness = new Float32Array(1024);

  const analyse = (offset: number) => {
    for (let n = 0; n < windowLength; n++) re[n] = buffer[offset + n]! * window[n]!;
    re.fill(0, windowLength);
    im.fill(0);
    fft(plan, re, im);
    let sum = 0;
    let logSum = 0;
    let product = 1;
    let held = 0;
    for (let k = lowBin; k <= highBin; k++) {
      const measured = re[k]! * re[k]! + im[k]! * im[k]!;
      // Floors by comparison, not by addition: doubling the volume then shifts every logarithm by a whole number.
      const power = measured > BIN_FLOOR ? measured : BIN_FLOOR;
      sum += power;
      product *= power;
      // Four factors at a time keep the product far from overflow and underflow.
      if (++held === 4) {
        logSum += log2(product);
        product = 1;
        held = 0;
      }
    }
    if (held > 0) logSum += log2(product);
    if (frameCount === levels.length) {
      const grownLevels = new Float32Array(levels.length * 2);
      grownLevels.set(levels);
      levels = grownLevels;
      const grownFlatness = new Float32Array(flatness.length * 2);
      grownFlatness.set(flatness);
      flatness = grownFlatness;
    }
    const bandPower = sum * powerScale;
    levels[frameCount] = log2(bandPower > POWER_FLOOR ? bandPower : POWER_FLOOR);
    // log2 of the flatness: mean of the logs minus the log of the mean. Never above 0.
    flatness[frameCount] = logSum / bandBins - log2(sum / bandBins);
    frameCount++;
    nextFrameStart = Math.floor(frameCount * hop);
  };

  const accept = (value: number) => {
    if (buffered === buffer.length) {
      // Drop what no coming frame needs.
      const keepFrom = nextFrameStart - bufferStart;
      buffer.copyWithin(0, keepFrom, buffered);
      buffered -= keepFrom;
      bufferStart = nextFrameStart;
    }
    buffer[buffered++] = value;
    while (bufferStart + buffered >= nextFrameStart + windowLength) analyse(nextFrameStart - bufferStart);
  };

  return {
    sampleRate: rate,
    get frameCount() {
      return frameCount;
    },
    push(samples) {
      if (decimation === 1) {
        for (let i = 0; i < samples.length; i++) {
          const sample = samples[i]!;
          accept(sample === sample && sample - sample === 0 ? sample : 0);
        }
        return;
      }
      for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]!;
        groupSum += sample === sample && sample - sample === 0 ? sample : 0;
        if (++groupCount === decimation) {
          accept(groupSum / decimation);
          groupSum = 0;
          groupCount = 0;
        }
      }
    },
    snapshot() {
      return { hopMs: ACTIVITY_HOP_MS, frames: decideActivity(levels, flatness, frameCount) };
    },
  };
}

/**
 * The activity map of a whole recording: mono samples in -1..1 at
 * `sampleRate` Hz (8000 or more). The same samples give the same map on
 * every engine. The map is up to one window shorter than the audio.
 */
export function activityFromPcm(samples: Float32Array, sampleRate: number): ActivityMap {
  const detector = createActivityDetector(sampleRate);
  detector.push(samples);
  return detector.snapshot();
}

const frames = (ms: number) => Math.round(ms / ACTIVITY_HOP_MS);

/**
 * From the two features of every frame to the map. `levels` is log2 of the
 * band power (0 is full scale), `flatness` log2 of the spectral flatness.
 */
export function decideActivity(levels: Float32Array, flatness: Float32Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  if (count === 0) return out;
  const reach = frames(ACTIVITY_CONTEXT_MS);
  const margin = ACTIVITY_MARGIN_DB * LOG2_PER_DB;
  const gate = ACTIVITY_GATE_DBFS * LOG2_PER_DB;
  const flatMax = log2(ACTIVITY_FLATNESS_MAX);

  const cell = (level: number) => {
    const index = Math.floor((level - LEVEL_MIN) * LEVEL_CELLS);
    return index < 0 ? 0 : index >= LEVEL_BINS ? LEVEL_BINS - 1 : index;
  };

  // The percentile over a sliding window, from a histogram and a pointer that follows the rank.
  const histogram = new Uint32Array(LEVEL_BINS);
  let inWindow = 0;
  /** Entries of the window in cells below `pointer`. */
  let below = 0;
  let pointer = 0;
  let windowEnd = 0;
  let windowStart = 0;
  for (let i = 0; i < count; i++) {
    const wantEnd = Math.min(count, i + reach + 1);
    const wantStart = Math.max(0, i - reach);
    while (windowEnd < wantEnd) {
      const c = cell(levels[windowEnd++]!);
      histogram[c] = histogram[c]! + 1;
      if (c < pointer) below++;
      inWindow++;
    }
    while (windowStart < wantStart) {
      const c = cell(levels[windowStart++]!);
      histogram[c] = histogram[c]! - 1;
      if (c < pointer) below--;
      inWindow--;
    }
    const rank = Math.floor(ACTIVITY_FLOOR_PERCENTILE * inWindow);
    while (below > rank) below -= histogram[--pointer]!;
    while (below + histogram[pointer]! <= rank) below += histogram[pointer++]!;
    const floor = LEVEL_MIN + pointer / LEVEL_CELLS;
    const level = levels[i]!;
    out[i] = level >= floor + margin && level >= gate && flatness[i]! <= flatMax ? 1 : 0;
  }

  dropRuns(out, 1, frames(ACTIVITY_BLIP_MS));
  dropRuns(out, 0, frames(ACTIVITY_FILL_GAP_MS));
  dropRuns(out, 1, frames(ACTIVITY_MIN_RUN_MS) - 1);
  return out;
}

/**
 * Flips every run of `value` that is at most `maxLength` frames long. A run
 * of zeros that touches either end of the map is not a gap and stays.
 */
function dropRuns(map: Uint8Array, value: 0 | 1, maxLength: number): void {
  if (maxLength <= 0) return;
  const n = map.length;
  let i = 0;
  while (i < n) {
    if (map[i] !== value) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < n && map[end] === value) end++;
    const inner = value === 1 || (i > 0 && end < n);
    if (inner && end - i <= maxLength) map.fill(value ^ 1, i, end);
    i = end;
  }
}
