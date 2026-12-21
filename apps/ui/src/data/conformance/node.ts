/*
 * Entry of the suite for the desktop backend's runner
 * (desktop/app/test/conformance/run.mjs bundles it with esbuild): the cases,
 * and HttpApi with the ApiError class the cases check against, from one
 * bundle so that `instanceof` holds.
 */
export { ApiError } from '../api';
export { HttpApi, type HttpApiOptions, type EventStreamFactory, type FetchLike } from '../http';
export {
  conformanceCases,
  rejectsWith,
  type Check,
  type ConformanceCase,
  type ConformanceWorld,
  type PlaybackProbe,
} from './suite';
