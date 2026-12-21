import { useCallback, useState } from 'react';
import { useApi, useWatched } from '../../data/ApiContext';
import type { SubtitleLibraryStatus } from '../../data/types';
import type { AsyncState } from '../../lib/hooks';

export type LibraryState = AsyncState<SubtitleLibraryStatus> & {
  reload: () => void;
  /** Starts a sync, or joins the one under way. Its progress and its end arrive through the status. */
  sync: () => void;
  /** A sync asked for here has not come back yet. */
  starting: boolean;
};

/** The subtitle library, read again whenever it changes. */
export function useLibrary(): LibraryState {
  const api = useApi();
  const status = useWatched('subtitle-library', (api) => api.getSubtitleLibrary(), []);
  const [starting, setStarting] = useState(false);
  const sync = useCallback(() => {
    setStarting(true);
    // A failed sync rejects; why it failed is in the status (`failure`), which the watch reads again.
    const done = () => setStarting(false);
    api.syncSubtitleLibrary().then(done, done);
  }, [api]);
  return { ...status, sync, starting };
}
