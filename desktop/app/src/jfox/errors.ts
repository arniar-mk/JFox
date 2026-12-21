// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Errors of JFox's own routes (spec M8 2.1, 2.2).
//
// A JFox route answers errors in upstream's envelope by throwing an error that upstream's
// error handler treats as public: it keeps the status, code, causeCategory and details
// as given. A JFox route never passes an upstream code through: what an inner call
// answered is read here (`upstreamFailure`) and the route decides with `outcomeOf`.
//
// This module does not import 'electron'.

/** The codes JFox's routes answer with (spec M8 2.1). */
export type JfoxCode = 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'VERIFICATION_REQUIRED' | 'UNSUPPORTED' | 'THROTTLED' | 'INTERNAL' | 'UNAVAILABLE';

const CAUSE: Record<JfoxCode, string> = {
  BAD_REQUEST: 'validation',
  // Every JFox NOT_FOUND carries 'request', which tells it apart from the allow-list's 'not_found'.
  NOT_FOUND: 'request',
  CONFLICT: 'conflict',
  VERIFICATION_REQUIRED: 'source',
  UNSUPPORTED: 'request',
  THROTTLED: 'request',
  INTERNAL: 'internal',
  UNAVAILABLE: 'source',
};
const RETRYABLE = new Set<JfoxCode>(['UNAVAILABLE', 'THROTTLED']);

export interface PublicError extends Error {
  statusCode: number;
  code: JfoxCode;
  publicError: true;
  retryable: boolean;
  causeCategory: string;
  details?: Record<string, unknown>;
}

export function jfoxError(statusCode: number, code: JfoxCode, message: string, options: { details?: Record<string, unknown> } = {}): PublicError {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    publicError: true as const,
    retryable: RETRYABLE.has(code),
    causeCategory: CAUSE[code],
    ...(options.details ? { details: options.details } : {}),
  });
}

export const badRequest = (message: string) => jfoxError(400, 'BAD_REQUEST', message);
export const notFound = (message: string) => jfoxError(404, 'NOT_FOUND', message);
export const conflict = (message: string, details?: Record<string, unknown>) => jfoxError(409, 'CONFLICT', message, details ? { details } : {});
export const internal = (message: string, details?: Record<string, unknown>) => jfoxError(500, 'INTERNAL', message, details ? { details } : {});
export const unavailable = (message: string, details?: Record<string, unknown>) => jfoxError(503, 'UNAVAILABLE', message, details ? { details } : {});
export const verificationRequired = (message: string, details?: Record<string, unknown>) => jfoxError(409, 'VERIFICATION_REQUIRED', message, details ? { details } : {});

/** What an upstream route answered when it refused: its envelope's code and causeCategory. */
export interface UpstreamFailure {
  readonly status: number;
  readonly code: string;
  readonly causeCategory: string | undefined;
  readonly verificationId?: string;
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The failure in an inner answer, or undefined for a 2xx. */
export function upstreamFailure(response: { status: number; json: unknown }): UpstreamFailure | undefined {
  if (response.status >= 200 && response.status < 300) return undefined;
  const error = record(record(response.json).error);
  const details = record(error.details);
  return {
    status: response.status,
    code: typeof error.code === 'string' ? error.code : 'HTTP_' + response.status,
    causeCategory: typeof error.causeCategory === 'string' ? error.causeCategory : undefined,
    ...(typeof details.verificationId === 'string' ? { verificationId: details.verificationId } : {}),
  };
}

/** Why a source's last check failed (the UI's SourceProblem). */
export type SourceProblem = 'unreachable' | 'timeout' | 'blocked' | 'outdated' | 'unsupported';

/**
 * What a source call's failure means (spec M8 2.2):
 *   verification  the site asks for a person (needs-verification)
 *   problem       the source is in error, with the problem shown
 *   skip          the source contributes nothing, its health is not touched
 *   defect        JFox built a wrong inner request (500 INTERNAL)
 *   capacity      an inner call's own rate-limit bucket refused it (503 UNAVAILABLE)
 */
export type Outcome =
  | { readonly kind: 'verification' }
  | { readonly kind: 'problem'; readonly problem: SourceProblem }
  | { readonly kind: 'skip' }
  | { readonly kind: 'defect' }
  | { readonly kind: 'capacity' };

/**
 * Maps an upstream failure of a source call to its outcome. `browserMode`: the source's
 * manifest declares a browser network, image or media mode, so UNSUPPORTED means the
 * browser transport JFox does not have yet (M6).
 */
export function outcomeOf(failure: Pick<UpstreamFailure, 'code' | 'causeCategory'>, browserMode: boolean): Outcome {
  switch (failure.code) {
    case 'CLOUDFLARE':
    case 'VERIFICATION_REQUIRED':
    case 'CONFIRM_REQUIRED':
    case 'LOGIN_REQUIRED':
      return { kind: 'verification' };
    case 'AUTH':
      // The allow-list's own refusal carries 'auth'; a site that wants a sign-in, 'source'.
      return failure.causeCategory === 'auth' ? { kind: 'defect' } : { kind: 'verification' };
    case 'UNSUPPORTED':
      return browserMode ? { kind: 'problem', problem: 'unsupported' } : { kind: 'skip' };
    case 'BLOCKED':
    case 'PRIVATE_ADDRESS':
      return { kind: 'problem', problem: 'blocked' };
    case 'RATE_LIMITED':
      // Upstream's own limiter answers with 'network'; a site that refused, with 'source'.
      return failure.causeCategory === 'network' ? { kind: 'capacity' } : { kind: 'problem', problem: 'blocked' };
    case 'NETWORK':
    case 'HTTP':
      return { kind: 'problem', problem: 'unreachable' };
    case 'TIMEOUT':
      return { kind: 'problem', problem: 'timeout' };
    case 'PARSE':
    case 'INCOMPATIBLE':
    case 'INVALID_MANIFEST':
      return { kind: 'problem', problem: 'outdated' };
    case 'NOT_FOUND':
      return failure.causeCategory === 'not_found' ? { kind: 'defect' } : { kind: 'skip' };
    case 'BAD_REQUEST':
      return { kind: 'defect' };
    default:
      // CONFIG (disabled, not installed, replaced during the call), CANCELLED, and anything
      // upstream answers that no row of the table names.
      return { kind: 'skip' };
  }
}
