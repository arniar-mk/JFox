import { useEffect, useMemo, useState } from 'react';
import { useApi } from '../../data/ApiContext';
import type { ContentKind, Episode, TitleSummary } from '../../data/types';
import { useAsync } from '../../lib/hooks';
import { useUserStore } from '../../state/UserStoreContext';
import { loadLibraryTitles, union, unknownTitle } from './libraryData';

const NO_EPISODES: readonly Episode[] = [];

export interface TitleLookup {
  /** `loading` until the first answer, `error` when the titles could not be read. */
  readonly status: 'loading' | 'ready' | 'error';
  /**
   * The title; a bare stand-in for one the catalogue does not know; `null`
   * while it is still being read.
   */
  get(id: string): TitleSummary | null;
  /** Whether the catalogue has the title: a stand-in can be removed, not opened or played. */
  known(id: string): boolean;
  /** Episodes of an episodic title that was asked for with them; empty otherwise. */
  episodes(id: string): readonly Episode[];
  reload(): void;
}

/**
 * The titles behind the ids the user keeps. The sections are drawn from the
 * user store, so a removal shows at once; this only supplies what a card or
 * a row needs to draw a title. An id once asked for stays loaded: taking a
 * title out and bringing it back with "undo" asks for nothing again.
 */
export function useLibraryTitles(
  ids: readonly string[],
  withEpisodes: readonly string[],
  kind: ContentKind,
): TitleLookup {
  const api = useApi();
  const [wanted, setWanted] = useState({ ids, withEpisodes });
  const grown = { ids: union(wanted.ids, ids), withEpisodes: union(wanted.withEpisodes, withEpisodes) };
  // The list only grows, and only when something new is asked for (state derived while rendering).
  if (grown.ids !== wanted.ids || grown.withEpisodes !== wanted.withEpisodes) setWanted(grown);

  const loaded = useAsync(() => loadLibraryTitles(api, wanted.ids, wanted.withEpisodes), [api, wanted]);
  const { status, data, refreshing, reload } = loaded;
  // Kept under an id the title has since left behind: the profile follows it to the title's own.
  const store = useUserStore();
  useEffect(() => {
    data?.moved.forEach((to, from) => store.rekeyTitle(from, to));
  }, [data, store]);

  return useMemo<TitleLookup>(
    () => ({
      status,
      get(id) {
        if (!data) return null;
        // Not in the answer: unknown to the catalogue, unless the answer that covers it is still on its way.
        return data.titles.get(id) ?? (refreshing ? null : unknownTitle(id, kind));
      },
      known: (id) => data?.titles.has(id) ?? false,
      episodes: (id) => data?.episodes.get(id) ?? NO_EPISODES,
      reload,
    }),
    [status, data, refreshing, reload, kind],
  );
}
