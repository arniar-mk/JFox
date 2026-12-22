import type { TitleSummary } from '../data/types';
import { t } from '../i18n';
import { editionLabel } from '../i18n/content';
import { formatClock, formatRuntime, titleDisplayLang, titleName } from '../i18n/format';
import { cx } from '../lib/cx';
import { useUserState, useUserStore } from '../state/UserStoreContext';
import { isFavourite, selectWatched } from '../state/userStore';
import { Cover, coverRatioFor, type CoverRatio } from './Cover';
import { IconButton } from './IconButton';
import { Skeleton } from './Skeleton';
import styles from './TitleCard.module.css';
import { TitleLink } from './TitleLink';
import { useToast } from './Toast';
import { Tooltip } from './Tooltip';
import { WatchProgress } from './WatchProgress';

export interface TitleCardProps {
  title: TitleSummary;
  /** Why the card is here (the reason for a recommendation, who it is from): said on hover and to a screen reader. */
  note?: string;
  /** Replaces the line under the name (code, runtime, editions): what is left of it. */
  meta?: string;
  /** Where the card leads. Default: the title page. */
  to?: string;
  /** Shape of the cover. Default: by the title's kind (`coverRatioFor`). */
  coverRatio?: CoverRatio;
  /** The library provides its own remove action with undo. */
  hideFavourite?: boolean;
  className?: string;
}

function FavouriteButton({ title }: { title: TitleSummary }) {
  const store = useUserStore();
  const favourite = isFavourite(useUserState(), title.id);
  const toast = useToast();
  return (
    <span className={styles.favourite}>
      <IconButton
        size="sm"
        icon={favourite ? 'bookmarkFilled' : 'bookmark'}
        label={t(favourite ? 'action.unfavouriteTitle' : 'action.favouriteTitle', { name: titleName(title) })}
        pressed={favourite}
        onClick={() => toast(t(store.toggleFavourite(title) ? 'home.favourited' : 'home.unfavourited'))}
      />
    </span>
  );
}

/** The card while its title loads. */
export function TitleCardSkeleton({ ratio }: { ratio: CoverRatio }) {
  return (
    <div>
      <Skeleton ratio={ratio} radius="lg" />
      <Skeleton width="86%" height={14} className={styles.skeletonTitle} />
      <Skeleton width="52%" height={12} className={styles.skeletonLine} />
    </div>
  );
}

/**
 * A title as a cover with its name and one line under it. The cover stays
 * clear but for how far the title was watched and the button that keeps it;
 * a film watched to its end says so in the line.
 */
export function TitleCard({ title, note, meta: metaText, to, coverRatio, hideFavourite, className }: TitleCardProps) {
  const name = titleName(title);
  const lead = title.code ?? (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null);
  const watched = selectWatched(useUserState(), { titleId: title.id });
  const meta =
    metaText ??
    [
      // A title without a name goes by its code: said once.
      lead === name ? null : lead,
      title.runtimeMinutes !== null ? formatRuntime(title.runtimeMinutes) : null,
      watched?.completed ? t('episode.watched') : null,
      ...(title.editions ?? []).slice(0, 2).map((edition) => editionLabel(edition)),
    ]
      .filter(Boolean)
      .join(' · ');
  const hint = note ? `${name}\n${note}` : undefined;
  const link = (
    <TitleLink title={title} to={to} className={styles.card}>
      <div className={styles.thumb}>
        <Cover
          cover={title.cover}
          seed={title.id}
          ratio={coverRatio ?? coverRatioFor(title.kind)}
          className={styles.cover}
        />
        {watched && !watched.completed && <WatchProgress fraction={watched.fraction} />}
      </div>
      <div className={styles.name} lang={titleDisplayLang(title.name)} title={hint ? undefined : name}>
        {name}
      </div>
      {meta && <div className={cx(styles.meta, 'num')}>{meta}</div>}
      {watched && !watched.completed && (
        <span className="visually-hidden">{t('band.position', { time: formatClock(watched.positionMs) })}</span>
      )}
      {note && <span className="visually-hidden">{note}</span>}
    </TitleLink>
  );
  return (
    <div className={cx(styles.tile, className)}>
      {hint ? (
        <Tooltip className={styles.hint} label={hint}>
          {link}
        </Tooltip>
      ) : (
        link
      )}
      {!hideFavourite && <FavouriteButton title={title} />}
    </div>
  );
}
