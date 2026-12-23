import { expect, it } from 'vitest';
import { ApiError } from '../data/api';
import type { AppLockStatus } from '../data/types';
import { tryPasscode } from './unlock';

const LOCKED: AppLockStatus = { enabled: true, locked: true, length: 4, biometrics: false, retryAfterMs: 0 };
const answering = (answer: Partial<AppLockStatus>) => ({ unlockApp: async () => ({ ...LOCKED, ...answer }) });

it('takes a passcode for wrong only when the backend says so', async () => {
  expect((await tryPasscode(answering({ locked: false }), '1234')).outcome).toBe('open');
  expect(await tryPasscode(answering({}), '1234')).toEqual({ outcome: 'wrong', retryAfterMs: 0 });
  expect(await tryPasscode(answering({ retryAfterMs: 30_000 }), '1234')).toEqual({
    outcome: 'wrong',
    retryAfterMs: 30_000,
  });
  const silent = { unlockApp: () => Promise.reject(new ApiError('unavailable', 'NETWORK -')) };
  expect(await tryPasscode(silent, '1234')).toEqual({ outcome: 'failed', retryAfterMs: 0 });
});
