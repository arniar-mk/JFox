import type { CSSProperties, ReactNode } from 'react';
import type { SubtitleSummary, TitleSummary } from '../data/types';
import { t } from '../i18n';
import { localizeContentText } from '../i18n/content';
import { formatClock, formatList, formatRuntime, titleDisplayLang, titleName } from '../i18n/format';
import { cx } from '../lib/cx';
import { useUserState } from '../state/UserStoreContext';
import { selectWatched } from '../state/userStore';
import { Cover, coverRatioFor } from './Cover';
import { TitleLink } from './TitleLink';
import styles from './TitleRow.module.css';
import { WatchProgress } from './WatchProgress';

export interface TitleListProps {
  children: ReactNode;
  /** Numbered list (a chart) or plain list. Default false. */
  ordered?: boolean;
  label?: string;
  labelledBy?: string;
  /**
   * Width of the column at the end of every row, px. Default 64, which fits a
   * runtime. Widen it when rows carry a `trailing` that is longer (a date: 84).
   */
  endWidth?: number;
  className?: string;
}

/** The list that holds `TitleRow`s. It sets up the container the rows adapt to. */
export function TitleList({ children, ordered, label, labelledBy, endWidth, className }: TitleListProps) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <List
      className={cx(styles.list, className)}
      aria-label={label}
      aria-labelledby={labelledBy}
      style={endWidth ? ({ '--end-w': `${endWidth}px` } as CSSProperties) : undefined}
    >
      {children}
    </List>
  );
}

export interface TitleRowProps {
  title: TitleSummary;
  /** Position in a chart. */
  rank?: number;
  /** The row is about this episode: its cover shows how far that one was watched, not the title. */
  episodeId?: string | null;
  /** The row says itself how far it was watched (the history): only the bar is drawn, not the words. */
  saysWatched?: boolean;
  /** Replaces the runtime at the end of the row: a date, "看到 00:42:48". */
  trailing?: ReactNode;
  /** Replaces the code under the name: an episode's label (`第 3 集`) for a row about one episode. */
  lead?: string;
  /** Replaces the cast column: a fact about the row (`新增 English 字幕`). Hidden where the cast would be. */
  detail?: ReactNode;
  /** The subtitles whose band the row draws, when not the title's own: an episode's. */
  subtitles?: SubtitleSummary | null;
  /**
   * Controls after the row (remove from history, a `MenuButton`). They sit
   * beside the link, not inside it, so they can be pressed on their own.
   */
  actions?: ReactNode;
  /** Where the row leads. Default: the title page. */
  to?: string;
  className?: string;
}

/**
 * A title as a row: rank, a small cover with how far it was watched, name and
 * code, cast, runtime. A narrow container leaves the cast out; on a phone the
 * name has two lines, and the runtime follows the code under it. Must be a
 * child of `TitleList`.
 */
export function TitleRow({
  title,
  rank,
  episodeId,
  saysWatched,
  trailing,
  lead: leadText,
  detail,
  actions,
  to,
  className,
}: TitleRowProps) {
  const name = titleName(title);
  const lead = leadText ?? title.code ?? (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null);
  const cast = detail ?? (title.cast.length > 0 ? formatList(title.cast.map((person) => localizeContentText(person))) : null);
  const end = trailing ?? (title.runtimeMinutes !== null ? formatRuntime(title.runtimeMinutes) : null);
  const watched = selectWatched(useUserState(), { titleId: title.id, episodeId });
  const code = [lead, watched?.completed && !saysWatched ? t('episode.watched') : null].filter(Boolean).join(' · ');
  return (
    <li className={cx(styles.item, className)}>
      <TitleLink title={title} to={to} className={cx(styles.row, rank === undefined && styles.unranked)}>
        {rank !== undefined && (
          <span className={cx(styles.rank, 'num')} aria-label={t('chart.rank', { n: rank })}>
            {rank}
          </span>
        )}
        <Cover
          cover={title.cover}
          seed={title.id}
          ratio={coverRatioFor(title.kind)}
          radius="xs"
          className={styles.cover}
        >
          {watched && !watched.completed && <WatchProgress size="sm" fraction={watched.fraction} />}
        </Cover>
        <span className={styles.main}>
          <span className={styles.name} lang={titleDisplayLang(title.name)}>
            {name}
          </span>
          {code && <span className={cx(styles.code, 'num')}>{code}</span>}
          {watched && !watched.completed && !saysWatched && (
            <span className="visually-hidden">
              {t('band.position', { time: formatClock(watched.positionMs) })}
            </span>
          )}
        </span>
        <span className={styles.cast}>{cast}</span>
        <span className={cx(styles.end, 'num')}>{end}</span>
      </TitleLink>
      {actions && <span className={styles.actions}>{actions}</span>}
    </li>
  );
}
