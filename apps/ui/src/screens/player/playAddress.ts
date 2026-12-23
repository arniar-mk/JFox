import type { ApiError } from '../../data/api';
import { errorFromAnswer, transportError } from '../../data/http/errors';
import type { FetchLike } from '../../data/http/transport';

/** A play address that has not answered by then does not, ms. */
export const ASK_LIMIT_MS = 10_000;

/**
 * Asks a play address whether the stream is there: `null` when it is, else
 * what is the matter, which a media element does not say. A plain GET that is
 * let go once the answer has begun: many sites refuse HEAD, and a range of a
 * playlist is no playlist. Never rejects; `signal` ends it early.
 */
export async function askPlayAddress(
  url: string,
  signal: AbortSignal,
  fetch: FetchLike = window.fetch,
): Promise<ApiError | null> {
  const asking = new AbortController();
  const stop = () => asking.abort();
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop);
  const timer = setTimeout(stop, ASK_LIMIT_MS);
  try {
    const answer = await fetch(url, { signal: asking.signal });
    return answer.ok ? null : errorFromAnswer(answer.status, await answer.json().catch(() => null));
  } catch {
    return transportError('NETWORK');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    stop();
  }
}
