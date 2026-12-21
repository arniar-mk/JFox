import { describe, expect, it } from 'vitest';
import { ApiError } from '../data/api';
import { needsVerification } from './apiErrors';

describe('needsVerification', () => {
  it('is true for an ApiError with that code only', () => {
    expect(needsVerification(new ApiError('needs-verification'))).toBe(true);
    expect(needsVerification(new ApiError('unavailable'))).toBe(false);
    expect(needsVerification(new Error('needs-verification'))).toBe(false);
    expect(needsVerification(undefined)).toBe(false);
  });
});
