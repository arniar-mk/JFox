import { Skeleton } from '../../components/Skeleton';
import { useWatched } from '../../data/ApiContext';
import type { Episode } from '../../data/types';
import { useElementWidth } from '../../lib/hooks';
import styles from './rows.module.css';

/* What the two lists of the screen (最近更新, 已导入) share: both are `TitleRow`s about one film or one episode. */

/**
 * `TitleList` hides the `detail` column where it is this wide or narrower
 * (components/TitleRow.module.css), and the list reaches past its box by
 * the rows' padding on both sides.
 */
const DETAIL_HIDDEN_AT = 760;
const LIST_OVERHANG = 24;

/**
 * Whether the rows of a list placed in this element have no column for
 * `detail`. There the fact moves under the name (`rowLead`), so a phone
 * still says what happened. Attach the ref to the element around the list.
 */
export function useFoldedRows(): [(element: HTMLElement | null) => void, boolean] {
  const [ref, width] = useElementWidth<HTMLElement>();
  return [ref, width > 0 && width + LIST_OVERHANG <= DETAIL_HIDDEN_AT];
}

export const episodeKey = (titleId: string, episodeId: string) => `${titleId}#${episodeId}`;

const NO_EPISODES: ReadonlyMap<string, Episode> = new Map();

/**
 * The episodes of some titles, by `episodeKey`: an update or an import names
 * its episode by id only, and the episode has the label and its own band.
 * Read again when the library changes (a sync, an import).
 */
export function useEpisodes(titleIds: readonly string[]): ReadonlyMap<string, Episode> {
  const wanted = [...new Set(titleIds)].sort().join('\n');
  const found = useWatched(
    'subtitle-library',
    async (api) => {
      const episodes = new Map<string, Episode>();
      if (wanted === '') return episodes;
      const titles = await Promise.all(wanted.split('\n').map((id) => api.getTitle(id)));
      for (const title of titles) {
        if (!title) continue;
        for (const episode of title.episodes) episodes.set(episodeKey(title.id, episode.id), episode);
      }
      return episodes;
    },
    [wanted],
  );
  return found.status === 'ready' ? found.data : NO_EPISODES;
}

/** A row that is still loading, on a `TitleRow`'s measure. */
export function RowSkeleton() {
  return (
    <li className={styles.skeleton} aria-hidden="true">
      <Skeleton width={40} height={60} radius="xs" />
      <span className={styles.skeletonText}>
        <Skeleton width={132} height={14} />
        <Skeleton width={64} height={12} />
      </span>
    </li>
  );
}
