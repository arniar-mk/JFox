import { Button } from '../../components/Button';
import { coverRatioFor } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { SectionHeader } from '../../components/SectionHeader';
import { Grid } from '../../components/Shelf';
import { Skeleton } from '../../components/Skeleton';
import { TitleCard } from '../../components/TitleCard';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useToast } from '../../components/Toast';
import type { TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { titleName } from '../../i18n/format';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { getProgress, RESUME_MIN_MS, type Favourite } from '../../state/userStore';
import { useControlSize } from './controlSize';
import { keepFocusNear } from './focus';
import styles from './LibraryScreen.module.css';
import { rowEndWidth, RowSkeleton } from './rows';
import type { TitleLookup } from './useLibraryTitles';

/**
 * From this many on, the favourites are covers in a grid; fewer are rows,
 * like the history under them. One or two covers would leave the rest of
 * the grid's row empty (Home's shelves follow the same rule).
 */
const COVERS_FROM = 4;

export interface FavouritesProps {
  favourites: readonly Favourite[];
  titles: TitleLookup;
  id: string;
}

/**
 * 收藏: the saved titles, newest first: covers, or rows while there are few.
 * The bookmark takes a title out again; the toast puts it back where it was.
 */
export function Favourites({ favourites, titles, id }: FavouritesProps) {
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const size = useControlSize();
  const headingId = `${id}-title`;

  const remove = (title: TitleSummary, item: Element | null) => {
    // Its place among all the favourites (of every kind), so that "undo" puts it back there.
    const index = store.getState().favourites.findIndex((favourite) => favourite.titleId === title.id);
    if (index < 0) return;
    const entry = store.getState().favourites[index]!;
    keepFocusNear(item, () => document.getElementById(id)?.querySelector<HTMLElement>('a[href], button'));
    if (store.toggleFavourite(title)) return;
    toast({
      message: t('library.favourites.removed', { name: titleName(title) }),
      action: { label: t('action.undo'), onAction: () => store.restoreFavourite(entry, index) },
    });
  };

  /** Where a film stopped part-way, for the playhead on its band; `null` when it was not started or was finished. */
  const positionOf = (title: TitleSummary): number | null => {
    const progress = getProgress(state, { titleId: title.id });
    return progress && !progress.completed && progress.positionMs >= RESUME_MIN_MS ? progress.positionMs : null;
  };

  const unfavourite = (title: TitleSummary) => (
    <IconButton
      variant={favourites.length < COVERS_FROM ? 'plain' : 'glass'}
      size={size}
      icon="bookmarkFilled"
      label={t('library.unfavourite', { name: titleName(title) })}
      onClick={(event) => remove(title, event.currentTarget.closest('li'))}
    />
  );

  return (
    <section id={id} className={styles.section} aria-labelledby={headingId}>
      <SectionHeader id={headingId} title={t('library.favourites')} />
      {favourites.length === 0 ? (
        <EmptyState
          size="section"
          icon="bookmark"
          title={t('library.empty.favourites')}
          action={<Button href={href.find()}>{t('library.empty.action')}</Button>}
        />
      ) : favourites.length < COVERS_FROM ? (
        <TitleList labelledBy={headingId} endWidth={rowEndWidth()}>
          {favourites.map((favourite) => {
            const title = titles.get(favourite.titleId);
            if (!title) return <RowSkeleton key={favourite.titleId} />;
            const position = positionOf(title);
            return (
              <TitleRow
                key={favourite.titleId}
                title={title}
                positionMs={position}
                actions={
                  <span className={styles.rowActions}>
                    {titles.known(title.id) && (
                      <IconButton
                        variant="plain"
                        size={size}
                        icon="play"
                        label={position !== null ? t('action.resume') : t('action.play')}
                        href={href.play(title.id)}
                      />
                    )}
                    {unfavourite(title)}
                  </span>
                }
              />
            );
          })}
        </TitleList>
      ) : (
        <Grid labelledBy={headingId}>
          {favourites.map((favourite) => {
            const title = titles.get(favourite.titleId);
            if (!title) return <CardSkeleton key={favourite.titleId} />;
            return (
              <div key={favourite.titleId} className={styles.favourite}>
                <TitleCard title={title} positionMs={positionOf(title)} hideFavourite />
                {/* Over the cover's corner, beside the card's link and not inside it. */}
                <span className={styles.favouriteAction}>{unfavourite(title)}</span>
              </div>
            );
          })}
        </Grid>
      )}
    </section>
  );
}

function CardSkeleton() {
  const { kind } = useContentKind();
  return (
    <div role="status" aria-label={t('state.loading')}>
      <Skeleton ratio={coverRatioFor(kind)} radius="lg" />
      <Skeleton width="62%" height={14} className={styles.skeletonLine} />
      <Skeleton width="100%" height={12} className={styles.skeletonLine} />
    </div>
  );
}
