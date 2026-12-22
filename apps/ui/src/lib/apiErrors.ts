import { ApiError } from '../data/api';

/**
 * Whether a rejection says that the sources asked for their human check
 * (`needs-verification`): the screens then send the user to Sources instead
 * of offering to try again.
 */
export function needsVerification(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'needs-verification';
}

/** Whether a request got no usable answer: the same request may do once the computer can be reached again. */
export function isUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'unavailable';
}
