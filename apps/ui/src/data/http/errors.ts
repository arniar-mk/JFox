import { ApiError } from '../api';
import type { ErrorEnvelope } from './wire';

/*
 * How an answer of the desktop backend becomes an `ApiError` (spec M8 §2.2).
 * A JFox route never passes an upstream code through: it answers with one of
 * its own, decided here by `error.code`. What is not a JFox answer at all (a
 * request that never got one, a body that is not the expected JSON) is
 * `unavailable`. The message is `<code> <requestId>`, so a failure seen in the
 * interface can be found in the backend's log.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `error` member of upstream's envelope, when `body` is one. */
export function envelopeOf(body: unknown): ErrorEnvelope['error'] | null {
  if (!isRecord(body) || !isRecord(body.error)) return null;
  const { code, requestId, causeCategory, details } = body.error;
  if (typeof code !== 'string' || code === '') return null;
  return {
    code,
    messageKey: typeof body.error.messageKey === 'string' ? body.error.messageKey : '',
    retryable: body.error.retryable === true,
    requestId: typeof requestId === 'string' && requestId !== '' ? requestId : '-',
    ...(typeof causeCategory === 'string' ? { causeCategory } : {}),
    ...(isRecord(details) ? { details } : {}),
  };
}

/** `details.retryAfterMs` of a `THROTTLED` answer, when it is a whole number of ms. */
function retryAfterOf(details: Readonly<Record<string, unknown>> | undefined): number | undefined {
  const value = details?.retryAfterMs;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** The error of an answer with a status of 400 or more. */
export function errorFromAnswer(status: number, body: unknown): ApiError {
  const error = envelopeOf(body);
  if (!error) return new ApiError('unavailable', `HTTP_${status} -`);
  const message = `${error.code} ${error.requestId}`;
  switch (error.code) {
    case 'NOT_FOUND':
      // Every JFox route's NOT_FOUND is about what was asked for; the shell's own (an address it
      // does not serve) means the client and the backend do not match.
      return new ApiError(error.causeCategory === 'request' ? 'not-found' : 'unavailable', message);
    case 'BAD_REQUEST':
    case 'CONFLICT':
      return new ApiError('invalid', message);
    case 'VERIFICATION_REQUIRED':
      return new ApiError('needs-verification', message);
    case 'THROTTLED': {
      const retryAfterMs = retryAfterOf(error.details);
      return new ApiError('throttled', message, retryAfterMs === undefined ? {} : { retryAfterMs });
    }
    default:
      return new ApiError('unavailable', message);
  }
}

/** Whether the backend does not serve the address at all: it is of another version than this interface. */
export const isMissingRoute = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'unavailable' && /^(NOT_FOUND|HTTP_404) /.test(error.message);

/** Why a request got no usable answer. */
export type TransportFailure = 'NETWORK' | 'TIMEOUT' | 'BAD_RESPONSE';

/** A request that got no answer in time, or an answer that is not what the route sends. */
export function transportError(failure: TransportFailure, requestId = '-'): ApiError {
  return new ApiError('unavailable', `${failure} ${requestId}`);
}
