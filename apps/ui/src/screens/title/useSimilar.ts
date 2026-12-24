import type { MoreProps } from '../../components/More';
import { useApi } from '../../data/ApiContext';
import type { Recommendation, TitleDetail } from '../../data/types';
import { useKept } from '../../lib/kept';
import { sameSources } from '../../lib/sourceState';
import { firstOfEach } from '../../lib/unique';

/** How many titles one press on 显示更多 asks for. */
const PAGE_SIZE = 12;

/** The similar titles once 显示更多 was pressed. */
interface SimilarPages {
  /** The sources that were on: with others the list is another one. */
  readonly sources: string | null;
  /** All of them so far. */
  readonly items: readonly Recommendation[];
  readonly cursor: string | undefined;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: boolean;
}

/**
 * The titles like this one, as far as 显示更多 took them; Back finds them all
 * again. The title comes with the first of them, and with others each time it
 * is read again: more is known by then. So from the first press on the list
 * stands by itself, and what is new comes at its end.
 *
 * `hidden`: titles the user hid. `sources`: those that are on (`sourceSet`).
 */
export function useSimilar(
  title: TitleDetail,
  hidden: readonly string[],
  sources: string | null,
): { readonly similar: readonly Recommendation[]; readonly more: MoreProps | null } {
  const api = useApi();
  const [kept, setPages] = useKept<SimilarPages | null>(`title.similar.${title.id}`, () => null);
  const pages = kept && sameSources(kept.sources, sources) ? kept : null;
  const items = pages?.items ?? title.similar;

  const loadMore = () => {
    if (!api.getMoreSimilar || pages?.loading) return;
    // An answer for sources that are no longer the ones on is not wanted.
    const settle = (change: Partial<SimilarPages>) =>
      setPages((now) => (now?.sources === sources ? { ...now, ...change, loading: false } : now));
    const cursor = pages?.cursor;
    setPages({ sources, items, cursor, hasMore: true, loading: true, error: false });
    api
      .getMoreSimilar({
        id: title.id,
        kind: title.kind,
        exclude: items.map((item) => item.title.id),
        hidden,
        limit: PAGE_SIZE,
        cursor,
      })
      .then(
        (page) => settle({ items: [...items, ...page.items], cursor: page.nextCursor, hasMore: page.hasMore }),
        () => settle({ error: true }),
      );
  };

  const hasMore = pages ? pages.hasMore : title.hasMoreSimilar === true;
  return {
    similar: firstOfEach(items, (item) => item.title.id).filter((item) => !hidden.includes(item.title.id)),
    more:
      hasMore && api.getMoreSimilar
        ? { loading: pages?.loading ?? false, failed: pages?.error ?? false, onMore: loadMore }
        : null,
  };
}
