import type { ReactNode } from 'react';
import type { Episode } from '../data/types';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { formatEpisode, formatMonthDay, formatRuntime, localized } from '../i18n/format';
import { cx } from '../lib/cx';
import { Link } from '../lib/navigation';
import styles from './EpisodeRow.module.css';

export interface EpisodeListProps {
  children: ReactNode;
  label?: string;
  labelledBy?: string;
  className?: string;
}

/** The list that holds `EpisodeRow`s. It sets up the container the rows adapt to. */
export function EpisodeList({ children, label, labelledBy, className }: EpisodeListProps) {
  return (
    <ol className={cx(styles.list, className)} aria-label={label} aria-labelledby={labelledBy}>
      {children}
    </ol>
  );
}

export interface EpisodeRowProps {
  episode: Episode;
  /** Where the row leads: `href.play(titleId, { episode: episode.id })` (the player resumes it where it stopped). */
  to: string;
  /** Where the viewer is in this episode, from `getProgress(state, { titleId, episodeId })`. */
  progress?: { readonly positionMs: number; readonly completed: boolean } | null;
  /** The episode to continue with: its label is drawn in full white. */
  current?: boolean;
  /** Controls after the row, beside the link. */
  actions?: ReactNode;
  className?: string;
}

/**
 * One episode of an episodic work: its number (or a special's label), name,
 * its own dialogue band with the viewer's position, and its length. An
 * episode without subtitles shows the empty strip and 暂无字幕, like a film.
 * Must be a child of `EpisodeList`.
 */
export function EpisodeRow({ episode, to, progress, current, actions, className }: EpisodeRowProps) {
  const name = localized(episode.name);
  const watched = progress?.completed === true;
  return (
    <li className={cx(styles.item, className)}>
      <Link to={to} className={styles.row} aria-current={current ? 'true' : undefined}>
        <span className={cx(styles.label, 'num')}>
          {formatEpisode(episode)}
          {watched && (
            <span className={styles.watched} role="img" aria-label={t('episode.watched')}>
              <Icon name="check" size={13} />
            </span>
          )}
        </span>
        <span className={styles.main}>
          {name && <span className={styles.name}>{name}</span>}
          {episode.releaseDate && <span className={cx(styles.date, 'num')}>{formatMonthDay(episode.releaseDate)}</span>}
        </span>
        <span className={cx(styles.end, 'num')}>
          {episode.runtimeMinutes !== null ? formatRuntime(episode.runtimeMinutes) : null}
        </span>
      </Link>
      {actions && <span className={styles.actions}>{actions}</span>}
    </li>
  );
}
