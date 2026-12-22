import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { envelopeOf, errorFromAnswer, isMissingRoute, transportError } from './errors';

const envelope = (code: string, more: Record<string, unknown> = {}) => ({
  error: { code, messageKey: `errors.${code}`, retryable: false, requestId: 'req-7', operation: 'x', ...more },
});

describe('error mapping (spec §2.2)', () => {
  it('maps a JFox route’s NOT_FOUND to not-found, and the shell’s own NOT_FOUND to unavailable', () => {
    expect(errorFromAnswer(404, envelope('NOT_FOUND', { causeCategory: 'request' }))).toMatchObject({
      code: 'not-found',
      message: 'NOT_FOUND req-7',
    });
    expect(errorFromAnswer(404, envelope('NOT_FOUND', { causeCategory: 'not_found' })).code).toBe('unavailable');
    expect(errorFromAnswer(404, envelope('NOT_FOUND')).code).toBe('unavailable');
  });

  it('maps BAD_REQUEST and CONFLICT to invalid, VERIFICATION_REQUIRED to needs-verification', () => {
    expect(errorFromAnswer(400, envelope('BAD_REQUEST')).code).toBe('invalid');
    expect(errorFromAnswer(409, envelope('CONFLICT', { details: { reason: 'source-disabled' } })).code).toBe('invalid');
    expect(errorFromAnswer(409, envelope('VERIFICATION_REQUIRED')).code).toBe('needs-verification');
  });

  it('maps THROTTLED to throttled with the wait from details.retryAfterMs', () => {
    const throttled = errorFromAnswer(429, envelope('THROTTLED', { details: { retryAfterMs: 30_000 } }));
    expect(throttled).toMatchObject({ code: 'throttled', retryAfterMs: 30_000, message: 'THROTTLED req-7' });
    expect(errorFromAnswer(429, envelope('THROTTLED')).retryAfterMs).toBeNull();
    expect(errorFromAnswer(429, envelope('THROTTLED', { details: { retryAfterMs: -1 } })).retryAfterMs).toBeNull();
    expect(errorFromAnswer(429, envelope('THROTTLED', { details: { retryAfterMs: '30' } })).retryAfterMs).toBeNull();
  });

  it('maps every other code to unavailable, whatever the status', () => {
    const others: Array<[number, string]> = [
      [422, 'UNSUPPORTED'],
      [423, 'LOCKED'],
      [429, 'RATE_LIMITED'],
      [401, 'AUTH'],
      [500, 'INTERNAL'],
      [500, 'INTERNAL_ERROR'],
      [503, 'UNAVAILABLE'],
      [502, 'CLOUDFLARE'],
      [418, 'SOMETHING_NEW'],
    ];
    for (const [status, code] of others) {
      const error = errorFromAnswer(status, envelope(code));
      expect(error).toBeInstanceOf(ApiError);
      expect([code, error.code, error.message]).toEqual([code, 'unavailable', `${code} req-7`]);
    }
  });

  it('maps an error answer that is not upstream’s envelope to unavailable, by its status', () => {
    for (const body of [null, 'Not Found', {}, { error: 'x' }, { error: { code: '' } }, [envelope('CONFLICT')]]) {
      expect(errorFromAnswer(404, body)).toMatchObject({ code: 'unavailable', message: 'HTTP_404 -' });
    }
  });

  it('reads an envelope without a request id as "-"', () => {
    expect(envelopeOf({ error: { code: 'CONFLICT' } })).toEqual({
      code: 'CONFLICT',
      messageKey: '',
      retryable: false,
      requestId: '-',
    });
    expect(errorFromAnswer(409, { error: { code: 'CONFLICT' } }).message).toBe('CONFLICT -');
  });

  it('tells an address the backend does not serve from everything else that went wrong', () => {
    expect(isMissingRoute(errorFromAnswer(404, envelope('NOT_FOUND', { causeCategory: 'not_found' })))).toBe(true);
    expect(isMissingRoute(errorFromAnswer(404, 'Not Found'))).toBe(true);
    // What was asked for is not there, but the route is.
    expect(isMissingRoute(errorFromAnswer(404, envelope('NOT_FOUND', { causeCategory: 'request' })))).toBe(false);
    expect(isMissingRoute(errorFromAnswer(503, envelope('UNAVAILABLE')))).toBe(false);
    expect(isMissingRoute(transportError('NETWORK'))).toBe(false);
    expect(isMissingRoute(new Error('NOT_FOUND -'))).toBe(false);
  });

  it('names a request without a usable answer in the message', () => {
    expect(transportError('TIMEOUT')).toMatchObject({ code: 'unavailable', message: 'TIMEOUT -' });
    expect(transportError('BAD_RESPONSE', 'req-1').message).toBe('BAD_RESPONSE req-1');
  });
});
