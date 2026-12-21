import type { ReactNode } from 'react';
import { hasSubtitles, type TitleSummary } from '../data/types';
import { t } from '../i18n';
import { editionLabel, localizeContentText } from '../i18n/content';
import { formatList, formatRuntime, keepRefsTogether, titleDisplayLang, titleName } from '../i18n/format';
import { cx } from '../lib/cx';
import { Link } from '../lib/navigation';
import { href } from '../lib/routes';
import { useUserState, useUserStore } from '../state/UserStoreContext';
import { isFavourite } from '../state/userStore';
import { Cover, coverRatioFor, type CoverRatio } from './Cover';
import { IconButton } from './IconButton';
import { Skeleton } from './Skeleton';
import styles from './TitleCard.module.css';
import { useToast } from './Toast';
import { Tooltip } from './Tooltip';

export interface TitleCardProps {
  title: TitleSummary;
  /** One quiet line under the metadata: the reason for a recommendation, who it is from. */
  note?: ReactNode;
  /** Draws a playhead on the band, ms. For history and continue-watching lists. */
  positionMs?: number | null;
  /** Where the card leads. Default: the title page. */
  to?: string;
  /** Shape of the cover. Default: by the title's kind (`coverRatioFor`). */
  coverRatio?: CoverRatio;
  /** Home and Find keep the cover clear and put the code and runtime below the name. */
  variant?: 'default' | 'home';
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

/** Loading placeholder for the cards shared by Home and Find. */
export function HomeCardSkeleton({ ratio }: { ratio: CoverRatio }) {
  return (
    <div>
      <Skeleton ratio={ratio} radius="lg" />
      <Skeleton width="86%" height={14} className={styles.skeletonTitle} />
      <Skeleton width="52%" height={12} className={styles.skeletonLine} />
    </div>
  );
}

export function TitleCard({
  title,
  note,
  to,
  coverRatio,
  variant = 'default',
  hideFavourite,
  className,
}: TitleCardProps) {
  const name = titleName(title);
  const ratio = coverRatio ?? coverRatioFor(title.kind);
  const isLandscape = ratio === '16 / 9';
  const lead = title.code ?? (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null);
  const runtime = title.runtimeMinutes !== null ? formatRuntime(title.runtimeMinutes) : null;
  const lang = titleDisplayLang(title.name);
  const cover = <Cover cover={title.cover} seed={title.id} ratio={ratio} className={styles.cover} />;

  if (variant === 'home') {
    const meta = [lead === name ? null : lead, runtime].filter(Boolean).join(' · ');
    const hint = typeof note === 'string' && note ? `${name}\n${note}` : undefined;
    const link = (
      <Link to={to ?? href.title(title.id)} className={styles.card}>
        <div className={styles.thumb}>{cover}</div>
        <div className={cx(styles.name, styles.homeName)} lang={lang} title={hint ? undefined : name}>
          {name}
        </div>
        {meta && <div className={cx(styles.subline, styles.homeMeta, 'num')}>{meta}</div>}
        {note && <span className="visually-hidden">{note}</span>}
      </Link>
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

  const noSubtitles = !hasSubtitles(title);

  const fallbackMeta =
    title.cast.length > 0
      ? formatList(title.cast.slice(0, 2).map((person) => localizeContentText(person)))
      : title.series
        ? localizeContentText(title.series)
        : null;
  const subline = note ?? fallbackMeta;

  return (
    <div className={cx(styles.tile, className)}>
      <Link to={to ?? href.title(title.id)} className={styles.card}>
        <div className={styles.thumb}>
          {cover}
          {isLandscape && lead && <span className={cx(styles.badge, styles.codeBadge, 'num')}>{lead}</span>}
          {isLandscape && (
            <span className={styles.bottomBadges}>
              {title.editions?.slice(0, 2).map((edition) => (
                <span key={edition} className={cx(styles.badge, styles.editionBadge)}>
                  {editionLabel(edition)}
                </span>
              ))}
              {runtime && <span className={cx(styles.badge, styles.durationBadge, 'num')}>{runtime}</span>}
            </span>
          )}
        </div>
        <div className={cx(styles.name, isLandscape && styles.nameLandscape)} lang={lang}>
          {name}
        </div>
        {isLandscape && subline && (
          <div className={styles.subline} title={typeof subline === 'string' ? subline : undefined}>
            {typeof subline === 'string' ? keepRefsTogether(subline) : subline}
          </div>
        )}
        {!isLandscape && (lead || runtime) && (
          <div className={cx(styles.meta, 'num')}>
            {/* Without a code the runtime leads the line instead of hanging at its end. */}
            {lead && <span className={styles.clip}>{lead}</span>}
            {runtime && <span>{runtime}</span>}
          </div>
        )}
        {!isLandscape && (note || noSubtitles) && (
          <div className={styles.note}>
            {note && (
              <span className={styles.noteText} title={typeof note === 'string' ? note : undefined}>
                {/* The note wraps; a title named in it does not. */}
                {typeof note === 'string' ? keepRefsTogether(note) : note}
              </span>
            )}
            {noSubtitles && <span className={styles.state}>{t('band.none')}</span>}
          </div>
        )}
      </Link>
      {!hideFavourite && <FavouriteButton title={title} />}
    </div>
  );
}
