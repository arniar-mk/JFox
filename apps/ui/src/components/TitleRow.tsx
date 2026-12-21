import type { CSSProperties, ReactNode } from 'react';
import type { SubtitleSummary, TitleSummary } from '../data/types';
import { t } from '../i18n';
import { localizeContentText } from '../i18n/content';
import { formatList, formatRuntime, titleDisplayLang, titleName } from '../i18n/format';
import { cx } from '../lib/cx';
import { Link } from '../lib/navigation';
import { href } from '../lib/routes';
import { Cover, coverRatioFor } from './Cover';
import styles from './TitleRow.module.css';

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
  /** Draws a playhead on the band, ms. */
  positionMs?: number | null;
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
 * A title as a row: rank, a small portrait cover, name and code, cast,
 * dialogue band, runtime. In a narrow container the cast and band move under
 * the name. Must be a child of `TitleList`.
 */
export function TitleRow({
  title,
  rank,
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
  return (
    <li className={cx(styles.item, className)}>
      <Link to={to ?? href.title(title.id)} className={cx(styles.row, rank === undefined && styles.unranked)}>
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
        />
        <span className={styles.main}>
          <span className={styles.name} lang={titleDisplayLang(title.name)}>
            {name}
          </span>
          {lead && <span className={cx(styles.code, 'num')}>{lead}</span>}
        </span>
        <span className={styles.cast}>{cast}</span>
        <span className={cx(styles.end, 'num')}>{end}</span>
      </Link>
      {actions && <span className={styles.actions}>{actions}</span>}
    </li>
  );
}
