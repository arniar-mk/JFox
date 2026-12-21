import { ApiError } from '../data/api';

/**
 * Whether a rejection says that the sources asked for their human check
 * (`needs-verification`): the screens then send the user to Sources instead
 * of offering to try again.
 */
export function needsVerification(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'needs-verification';
}
