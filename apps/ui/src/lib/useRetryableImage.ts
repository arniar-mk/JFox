import { useCallback, useEffect, useState } from 'react';
import { canRetryImageUrl, IMAGE_RETRY_DELAYS_MS, imageRetryUrl } from './cover';

interface RetryState {
  readonly url: string | null;
  readonly attempt: number;
  readonly waiting: boolean;
  readonly failed: boolean;
}

const initialState = (url: string | null): RetryState => ({
  url,
  attempt: 0,
  waiting: false,
  failed: false,
});

export function useRetryableImage(url: string | null): { readonly src: string | null; readonly onError: () => void } {
  const [state, setState] = useState<RetryState>(() => initialState(url));
  const active = state.url === url ? state : initialState(url);

  useEffect(() => {
    if (!url || !active.waiting || active.attempt <= 0) return;
    const delay = IMAGE_RETRY_DELAYS_MS[active.attempt - 1];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => {
      setState((prev) => (prev.url === url && prev.attempt === active.attempt ? { ...prev, waiting: false } : prev));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [url, active.waiting, active.attempt]);

  const onError = useCallback(() => {
    if (!url) return;
    setState((prev) => {
      const current = prev.url === url ? prev : initialState(url);
      if (current.failed || current.waiting) return current;
      const nextAttempt = current.attempt + 1;
      if (!canRetryImageUrl(url) || nextAttempt > IMAGE_RETRY_DELAYS_MS.length) {
        return { url, attempt: current.attempt, waiting: false, failed: true };
      }
      return { url, attempt: nextAttempt, waiting: true, failed: false };
    });
  }, [url]);

  return {
    src: !url || active.failed || active.waiting ? null : imageRetryUrl(url, active.attempt),
    onError,
  };
}
