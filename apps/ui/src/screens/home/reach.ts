import type { Api } from '../../data/api';
import { watchReturn } from '../../lib/connection';
import { plays } from '../../lib/sourceState';

/** Home asks the sources again this long after they could not be reached. */
export const AGAIN_MS = 15_000;

/**
 * Whether the sources could not be reached when they gave Home nothing. The
 * empty answer (`getHomeFeed`, `getHomeShelves`) does not say so; the state of
 * the sources does, and it is as of that answer. `only`: the one source asked.
 */
export async function unreached(api: Pick<Api, 'getSources'>, only: string | null = null): Promise<boolean> {
  const sources = await api.getSources();
  return sources.some((source) => plays(source) && source.health === 'error' && (only === null || source.id === only));
}

/**
 * Has `retry` called in a while, or as soon as the page is used again:
 * nothing else asks the sources while Home stands there without them.
 * Returns how to stop it.
 */
export function tryAgain(retry: () => void): () => void {
  const timer = setTimeout(() => {
    if (!document.hidden) retry();
  }, AGAIN_MS);
  const stop = watchReturn(retry);
  return () => {
    clearTimeout(timer);
    stop();
  };
}
