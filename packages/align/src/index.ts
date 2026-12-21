/*
 * @jfox/align: fitting a published subtitle to another cut of the same film
 * from two activity maps, without speech recognition. Everything a consumer
 * may import is exported from this file.
 */
export { ACTIVITY_HOP_MS, type ActivityInput, type ActivityMap, type Interval } from './types';
export {
  ACTIVITY_FORMAT_VERSION,
  MAX_ACTIVITY_FRAMES,
  activityDensity,
  activityDurationMs,
  activityFromIntervals,
  activityToIntervals,
  decodeActivity,
  encodeActivity,
  packActivity,
  unpackActivity,
} from './activity';
export {
  ACTIVITY_BAND_HZ,
  ACTIVITY_BLIP_MS,
  ACTIVITY_CONTEXT_MS,
  ACTIVITY_DETECTOR_VERSION,
  ACTIVITY_FILL_GAP_MS,
  ACTIVITY_FLATNESS_MAX,
  ACTIVITY_FLOOR_PERCENTILE,
  ACTIVITY_GATE_DBFS,
  ACTIVITY_INTERNAL_RATE,
  ACTIVITY_MARGIN_DB,
  ACTIVITY_MIN_RUN_MS,
  ACTIVITY_MIN_SAMPLE_RATE,
  ACTIVITY_WINDOW_MS,
  activityFromPcm,
  createActivityDetector,
  type ActivityDetector,
} from './detector';
export {
  CORRELATION_DECIMATION,
  CORRELATION_HIGHPASS_HZ,
  CORRELATION_LOWPASS_HZ,
  MAX_CANDIDATES,
  MIN_OVERLAP_MS,
  OVERLAP_FULL_WEIGHT,
  PEAK_EXCLUSION_MS,
  PSR_FLOOR,
  PSR_FULL,
  confidenceFromPsr,
  globalOffset,
  type GlobalOffset,
  type OffsetCandidate,
  type OffsetSearchOptions,
} from './correlate';
export {
  CANDIDATE_MIN_PSR,
  CELL_MIN_MATCH,
  CONFIRM_WINDOW_MS,
  JUDGE_MIN_LOCAL_MATCHED,
  JUDGE_MIN_MATCHED,
  JUDGE_MIN_SPEECH_MS,
  JUDGE_WINDOW_MS,
  MAX_OFFSETS,
  PHRASE_MAX_MS,
  PHRASE_MERGE_GAP_MS,
  RESIDUAL_FIRM_SPEECH_MS,
  RESIDUAL_MIN_CORRELATION,
  RESIDUAL_MIN_MS,
  RESIDUAL_MIN_PSR,
  RESIDUAL_ROUNDS,
  SPLIT_PENALTY_MS,
  alignPiecewise,
  type AlignmentSegment,
  type Fit,
  type PiecewiseAlignment,
  type PiecewiseOptions,
} from './piecewise';
export {
  AMBIGUOUS_RUNNER_UP,
  APPLY_MAX_SPLITS,
  APPLY_MIN_CONFIDENCE,
  APPLY_MIN_CORRELATION,
  APPLY_MIN_SPEECH_MS,
  ASK_MIN_CONFIDENCE,
  ASK_MIN_CORRELATION,
  CONTRADICTED_MAX_SHARE,
  align,
  countSplits,
  decideAlignment,
  type Alignment,
  type AlignmentAction,
  type AlignmentDecision,
  type AlignmentReason,
} from './decide';
export { alignBand, applyAlignment, toLocalTime, toReferenceTime, type AppliedCues, type ApplyOptions } from './apply';
export { fft, inverseFft, createFftPlan, nextPowerOfTwo, type FftPlan } from './fft';
