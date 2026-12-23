import type { Api } from '../data/api';

export interface Attempt {
  readonly outcome: 'open' | 'wrong' | 'failed';
  /** How long the next attempt has to wait, ms. */
  readonly retryAfterMs: number;
}

/** Tries a passcode. It is wrong only if the backend says so: a request that failed says nothing about it. */
export async function tryPasscode(api: Pick<Api, 'unlockApp'>, passcode: string): Promise<Attempt> {
  try {
    const { locked, retryAfterMs } = await api.unlockApp(passcode);
    return { outcome: locked ? 'wrong' : 'open', retryAfterMs };
  } catch {
    return { outcome: 'failed', retryAfterMs: 0 };
  }
}
