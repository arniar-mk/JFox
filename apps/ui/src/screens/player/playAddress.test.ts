import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../data/http/transport';
import { ASK_LIMIT_MS, askPlayAddress } from './playAddress';

/** A body that never ends, as a film's does not for a while. */
const film = () => new ReadableStream({ pull: (controller) => controller.enqueue(new Uint8Array(1024)) });
const envelope = (code: string) =>
  JSON.stringify({ error: { code, messageKey: 'x', retryable: true, requestId: 'r1' } });

describe('askPlayAddress', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** What is the matter, by its code; `null` when nothing is. */
  const ask = async (fetch: FetchLike, signal = new AbortController().signal) =>
    (await askPlayAddress('/play/a', signal, fetch))?.code ?? null;

  it('says nothing is the matter with a stream that is there, and does not read it', async () => {
    let given: AbortSignal | null | undefined;
    const matter = await ask(async (url, init) => {
      given = init.signal;
      expect([url, init.method, init.headers]).toEqual(['/play/a', undefined, undefined]);
      return new Response(film());
    });
    expect(matter).toBeNull();
    expect(given?.aborted).toBe(true);
  });

  it('passes on what the backend answers instead', async () => {
    const answer = (status: number, body: string) => ask(async () => new Response(body, { status }));
    expect(await answer(409, envelope('VERIFICATION_REQUIRED'))).toBe('needs-verification');
    expect(await answer(503, envelope('SOURCE_UNAVAILABLE'))).toBe('unavailable');
    expect(await answer(502, '<html>')).toBe('unavailable');
  });

  it('takes no answer for one: a dead line, too long a wait, nobody waiting', async () => {
    const never: FetchLike = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        if (signal?.aborted) reject(new Error('aborted'));
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    expect(await ask(() => Promise.reject(new TypeError('x')))).toBe('unavailable');

    const late = ask(never);
    await vi.advanceTimersByTimeAsync(ASK_LIMIT_MS);
    expect(await late).toBe('unavailable');

    const leaving = new AbortController();
    const left = ask(never, leaving.signal);
    leaving.abort();
    expect(await left).toBe('unavailable');
    expect(await ask(never, leaving.signal)).toBe('unavailable');
  });
});
