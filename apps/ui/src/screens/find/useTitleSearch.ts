import { useEffect } from 'react';
import { useApi } from '../../data/ApiContext';
import type { ContentKind, FilterToken, TitleSearchResult } from '../../data/types';
import { useAsync, type AsyncState } from '../../lib/hooks';
import { useKept } from '../../lib/kept';
import { sameSources, sourceSet } from '../../lib/sourceState';
import type { FindSort } from './request';

/** Titles asked for at a time. */
const PAGE_SIZE = 48;

const LOADING = { status: 'loading', data: undefined, error: undefined, refreshing: false } as const;
const ready = (data: TitleSearchResult, refreshing: boolean) =>
  ({ status: 'ready', data, error: undefined, refreshing }) as const;

/** The titles a search has shown, and the sources that were on: with others the list is another one. */
interface ShownTitles {
  readonly sources: string | null;
  readonly result: TitleSearchResult;
}

export interface TitleSearch {
  /** The last search's titles until this one is answered; `answered`: they are this one's. */
  readonly titles: AsyncState<TitleSearchResult>;
  readonly answered: boolean;
  readonly loadingMore: boolean;
  /** The titles after the ones shown could not be read. */
  readonly moreFailed: boolean;
  /** 显示更多, and 重试 where that failed. */
  readonly loadMore: () => void;
  readonly reload: () => void;
}

/**
 * The titles that match every token, as far as 显示更多 took them. `asked` is
 * another one whenever they are to be asked for again; its tokens are `null`
 * while the request is still being read.
 */
export function useTitleSearch(
  asked: { readonly tokens: readonly FilterToken[] | null },
  kind: ContentKind,
  sort: FindSort,
): TitleSearch {
  const api = useApi();
  const searchKey = JSON.stringify([asked.tokens, kind, sort]);
  // Back finds as many of them as were shown, at once: the sources take a while to answer again.
  const [pages, setPages] = useKept(`find.pages.${searchKey}`, () => 1);
  const [left, keep] = useKept<ShownTitles | null>(`find.titles.${searchKey}`, () => null);
  const search = useAsync(async () => {
    const { tokens } = asked;
    if (tokens === null) return null;
    const reading = api.getSources().then(sourceSet, () => null);
    // What the list shows stays where it is, and what is new comes after it, however the sources order it by now.
    const shown =
      left && sameSources(left.sources, await reading) ? left.result.titles.map((title) => title.id) : undefined;
    const result = await api.searchTitles({ tokens, kind, sort, limit: pages * PAGE_SIZE, shown });
    return { of: searchKey, sources: await reading, result };
    // `left` as it is when they are asked for; another one alone is no reason to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, asked, kind, sort, pages, searchKey]);
  const found = search.data;
  useEffect(() => {
    if (found?.of === searchKey && found.result.titles.length > 0) keep(found);
  }, [found, keep, searchKey]);
  const own = found?.of === searchKey ? found : left;
  let titles: AsyncState<TitleSearchResult> = LOADING;
  if (own) titles = ready(own.result, search.status === 'loading' || search.refreshing);
  else if (search.status === 'error') titles = search;
  else if (found) titles = ready(found.result, true);
  const loadingMore = titles.refreshing && titles.data.titles.length < pages * PAGE_SIZE;

  return {
    titles,
    answered: found?.of === searchKey,
    loadingMore,
    moreFailed: search.status === 'error' || (titles.status === 'ready' && titles.data.unanswered === true),
    loadMore: () => {
      if (search.status === 'error') search.reload();
      // While nothing is found, twice as far each time: what is looked for is rare.
      else if (!loadingMore) setPages((shown) => (titles.data?.total === 0 ? shown * 2 : shown + 1));
    },
    reload: search.reload,
  };
}
